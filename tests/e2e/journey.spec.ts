import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { payWithPayPalSandbox, tagLocalClient } from './helpers';
import { stagingAuthenticatorCode } from '../staff-authenticator.mjs';

const moderator = {
  email: process.env.DEMO_MODERATOR_EMAIL || '',
  password: process.env.DEMO_MODERATOR_PASSWORD || '',
  factor: process.env.DEMO_MODERATOR_TOTP_SECRET || '',
};

// Full integrated journey with REAL PayPal Sandbox payments:
// ask AI → real Channel3 products → compare → fund this → AI campaign draft (as a guest) → sign up with the
// draft preserved → submit (unverified email → moderator review) → moderator approves in the queue →
// supporter contributes (PayPal Sandbox) → verified progress → goal reached → creator approves
// a separate Sandbox purchase → receipt and audit history.

const supporter = { email: process.env.SANDBOX_SUPPORTER_EMAIL || '', password: process.env.SANDBOX_SUPPORTER_PASSWORD || '' };
const creatorBuyer = { email: process.env.SANDBOX_CREATOR_BUYER_EMAIL || process.env.SANDBOX_SUPPORTER_EMAIL || '', password: process.env.SANDBOX_CREATOR_BUYER_PASSWORD || process.env.SANDBOX_SUPPORTER_PASSWORD || '' };
const evidence = 'test-results/evidence';

test.skip(!supporter.email || !supporter.password, 'Sandbox buyer credentials not configured');
test.skip(!moderator.email || !moderator.password || !moderator.factor, 'An isolated moderator with an enrolled authenticator is required');

test('end-to-end: shop → fund → contribute → goal → approve purchase', async ({ browser }) => {
  fs.mkdirSync(evidence, { recursive: true });
  const creator = await browser.newContext(); // starts as a guest, signs up before submitting
  await tagLocalClient(creator, '198.51.100.21');
  const page = await creator.newPage();

  // 1-3. Ask the AI and get real products.
  await page.goto('/assistant');
  await page.getByLabel('Your request').fill('I need a laptop for university under $700');
  await page.getByLabel('I already have (optional)').fill('200');
  await page.getByRole('button', { name: 'Find options' }).click();
  await expect(page.locator('article').first()).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/Live data: Channel3/)).toBeVisible();
  await page.screenshot({ path: `${evidence}/01-assistant-results.png`, fullPage: true });

  // 4. Compare two products.
  const compare = page.getByRole('checkbox', { name: 'Compare' });
  await compare.nth(0).check(); await compare.nth(1).check();
  await expect(page.getByText('Side-by-side comparison')).toBeVisible();

  // 5-6. Choose the cheapest card with a gap and create a campaign.
  await page.getByRole('link', { name: 'Fund this' }).first().click();
  await expect(page.getByRole('heading', { name: 'Fund the gap together' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Your first name').fill('Maya');
  await page.getByLabel('Why do you need it?').fill('I am starting my computer science degree and my old laptop cannot run the course software.');
  await page.locator('#need').selectOption('education');
  await page.getByRole('button', { name: /Draft my campaign with AI/ }).click();
  await expect(page.getByLabel('Campaign title')).not.toHaveValue('', { timeout: 60_000 });
  const goalText = await page.getByTestId('goal').innerText();
  await expect(page.getByTestId('base-gap')).toBeVisible();
  await expect(page.getByTestId('buffer')).toBeVisible();
  await page.screenshot({ path: `${evidence}/02-campaign-builder.png`, fullPage: true });

  await page.locator('#campaign-story').getByRole('button', { name: 'Continue' }).click();

  // Guests can draft but not publish: sign up, and the draft comes back.
  await expect(page.getByRole('button', { name: 'Publish campaign' })).toHaveCount(0);
  await page.getByTestId('login-to-publish').click();
  await expect(page.getByTestId('draft-kept')).toBeVisible();
  await page.getByRole('tab', { name: 'Create account' }).click();
  await page.getByLabel('Email').fill(`qa-e2e-${crypto.randomBytes(4).toString('hex')}@fundcart-test.example`);
  await page.getByLabel('Password').fill(crypto.randomBytes(18).toString('base64url'));
  await page.locator('form').getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Fund the gap together' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('draft-restored')).toBeVisible();
  await expect(page.locator('#campaign-review')).toBeVisible();
  await expect(page.getByTestId('review-note')).toBeVisible(); // email not verified -> moderator review
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await page.waitForURL(/\/c\/[a-z0-9-]+/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Campaign status' })).toBeVisible();
  const campaignUrl = page.url().replace(/\/status$/, '');
  await page.goto(campaignUrl);
  await expect(page.getByTestId('owner-review-note')).toBeVisible();
  const slug = campaignUrl.split('/c/')[1];
  {
    // A real moderator (staff review account) signs in and approves in the moderation queue.
    const modCtx = await browser.newContext();
    await tagLocalClient(modCtx, '198.51.100.23');
    const mp = await modCtx.newPage();
    await mp.goto('/account');
    await mp.getByLabel('Email').fill(moderator.email);
    await mp.getByLabel('Password').fill(moderator.password);
    await mp.locator('form').getByRole('button', { name: 'Sign in' }).click();
    await mp.waitForLoadState('networkidle');
    await mp.goto('/admin/moderation');
    await mp.getByLabel('Account password').fill(moderator.password);
    await mp.getByRole('button', { name: 'Continue' }).click();
    await mp.getByLabel('Authenticator code').fill(stagingAuthenticatorCode(moderator.factor));
    await mp.getByRole('button', { name: 'Verify', exact: true }).click();
    const item = mp.locator(`[data-testid="queue-item"][data-slug="${slug}"]`);
    await expect(item).toBeVisible({ timeout: 30_000 });
    await mp.screenshot({ path: `${evidence}/02b-moderation-queue.png`, fullPage: true });
    await item.locator('a').first().click();
    await mp.getByTestId('mod-approve').click();
    await expect(mp.getByRole('status')).toBeVisible();
    await mp.goto('/admin/moderation');
    await expect(item).toHaveCount(0, { timeout: 30_000 });
    await modCtx.close();
  }

  // 7-9. A different person (new context) opens the public campaign and contributes the full goal.
  const sup = await browser.newContext();
  await tagLocalClient(sup, '198.51.100.22');
  const sp = await sup.newPage();
  await sp.goto(campaignUrl);
  const goalCents = Math.round(parseFloat(goalText.replace(/[$,]/g, '')) * 100);
  await sp.getByLabel('Amount (USD)').fill((goalCents / 100).toFixed(2));
  await sp.getByLabel('Your name').fill('Sam');
  await sp.getByLabel('Message (optional)').fill('Good luck with your degree!');
  // Optional private email for a receipt; only used after PayPal verifies the capture.
  // The field is shown only when a receipt email provider is configured; otherwise no email is collected.
  const receiptEmail = sp.getByLabel('Email for your receipt (optional)');
  if (process.env.RESEND_API_KEY) await receiptEmail.fill('e2e.supporter@fundcart-demo.example');
  else await expect(receiptEmail).toHaveCount(0);
  await payWithPayPalSandbox(sp, supporter);
  await expect(sp.getByText('Thank you — contribution verified')).toBeVisible({ timeout: 90_000 });
  const captureId = await sp.locator('dt:has-text("Capture") + dd').innerText();
  await sp.screenshot({ path: `${evidence}/03-contribution-verified.png`, fullPage: true });

  // 10. Goal reached with verified funds.
  await page.goto(campaignUrl);
  await expect(page.getByText('Goal reached').first()).toBeVisible();

  // 11. Creator approves a separate purchase.
  await page.goto(`${campaignUrl}/manage`);
  await expect(page.getByRole('heading', { name: 'Approve your purchase' })).toBeVisible();
  await page.screenshot({ path: `${evidence}/04-dashboard-goal-reached.png`, fullPage: true });
  await page.getByRole('checkbox', { name: /I approve a separate PayPal Sandbox payment/ }).check();
  await payWithPayPalSandbox(page, creatorBuyer);
  await expect(page.getByText('Purchase completed ✓')).toBeVisible({ timeout: 90_000 });

  // 12. History shows both payments with PayPal references.
  await page.reload();
  await expect(page.getByText('order.captured').first()).toBeVisible();
  await expect(page.getByText('campaign.goal_reached')).toBeVisible();
  // Receipt handled only after the verified capture. With no email provider configured no email is
  // collected at all, so there is nothing to send or report.
  if (process.env.RESEND_API_KEY) await expect(page.getByText(/receipt\.(sent|failed)/)).toBeVisible();
  await page.screenshot({ path: `${evidence}/05-dashboard-history.png`, fullPage: true });

  fs.writeFileSync(`${evidence}/journey.json`, JSON.stringify({ campaignUrl, goalCents, contributionCaptureId: captureId, at: new Date().toISOString() }, null, 2));
});
