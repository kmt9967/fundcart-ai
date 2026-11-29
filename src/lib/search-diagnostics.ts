import 'server-only';
import type { Locale } from '@/i18n';

type CatalogFailure = 'catalog_auth' | 'catalog_limit' | 'catalog_credits' | 'catalog_invalid' | 'catalog_request' | 'catalog_unavailable';
export type DatabaseFailure = 'database_schema' | 'database_unavailable';
type SearchFailure = CatalogFailure | DatabaseFailure | 'search_configuration';

export class CatalogSearchError extends Error {
  constructor(public readonly code: CatalogFailure, public readonly status?: number) {
    super(code);
  }
}

export function searchDiagnostic(stage: string, code: SearchFailure | 'cache_unavailable' | 'cache_invalid', status?: number) {
  if (process.env.NODE_ENV === 'development') {
    console.warn('[FundCart search]', { stage, code, ...(status ? { status } : {}) });
  }
}

export function databaseFailure(error: unknown): DatabaseFailure {
  const code = (error as { code?: string } | null)?.code;
  return code && ['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205'].includes(code)
    ? 'database_schema' : 'database_unavailable';
}

const messages: Record<SearchFailure, Record<Locale, string>> = {
  search_configuration: {
    en: 'Product search is missing server configuration.',
    ur: 'پروڈکٹ تلاش کے لیے سرور کی ترتیب نامکمل ہے۔',
    es: 'Falta la configuración del servidor para buscar productos.',
    fr: 'La configuration du serveur de recherche est incomplète.',
  },
  database_schema: {
    en: 'The shopping database setup is incomplete. Apply the project migrations to your development database and try again.',
    ur: 'شاپنگ ڈیٹابیس کی ترتیب نامکمل ہے۔ مقامی ڈیٹابیس کی مائیگریشنز چلائیں اور دوبارہ کوشش کریں۔',
    es: 'Faltan migraciones en la base de datos de compras. Aplícalas en tu base de desarrollo y vuelve a intentarlo.',
    fr: 'La base de données de recherche est incomplète. Appliquez les migrations à votre base de développement, puis réessayez.',
  },
  database_unavailable: {
    en: 'The shopping database is unavailable. Check your development database connection and try again.',
    ur: 'شاپنگ ڈیٹابیس دستیاب نہیں۔ مقامی ڈیٹابیس کا کنکشن دیکھیں اور دوبارہ کوشش کریں۔',
    es: 'La base de datos de compras no está disponible. Comprueba tu conexión y vuelve a intentarlo.',
    fr: 'La base de données de recherche est indisponible. Vérifiez votre connexion, puis réessayez.',
  },
  catalog_auth: {
    en: 'The catalog provider rejected the server credentials. Check your Channel3 development API key.',
    ur: 'کیٹلاگ نے سرور کی اسناد مسترد کیں۔ Channel3 کی ڈویلپمنٹ کلید چیک کریں۔',
    es: 'El catálogo rechazó las credenciales. Comprueba la clave de desarrollo de Channel3.',
    fr: 'Le catalogue a refusé les identifiants. Vérifiez la clé de développement Channel3.',
  },
  catalog_limit: {
    en: 'The catalog is receiving too many requests. Wait a moment, then search again.',
    ur: 'کیٹلاگ کو بہت زیادہ درخواستیں موصول ہو رہی ہیں۔ کچھ دیر بعد تلاش کریں۔',
    es: 'El catálogo recibe demasiadas solicitudes. Espera un momento y vuelve a buscar.',
    fr: 'Le catalogue reçoit trop de demandes. Patientez un instant, puis relancez la recherche.',
  },
  catalog_credits: {
    en: 'Catalog search credits are exhausted. Check the Channel3 account quota before retrying.',
    ur: 'کیٹلاگ تلاش کے کریڈٹس ختم ہو گئے ہیں۔ دوبارہ کوشش سے پہلے Channel3 کا کوٹہ دیکھیں۔',
    es: 'Se agotaron los créditos de búsqueda. Comprueba la cuota de Channel3.',
    fr: 'Les crédits de recherche sont épuisés. Vérifiez le quota Channel3.',
  },
  catalog_invalid: {
    en: 'The catalog returned an unexpected response. Try again shortly.',
    ur: 'کیٹلاگ سے غیر متوقع جواب ملا۔ کچھ دیر بعد دوبارہ کوشش کریں۔',
    es: 'El catálogo devolvió una respuesta inesperada. Inténtalo de nuevo en breve.',
    fr: 'Le catalogue a renvoyé une réponse inattendue. Réessayez dans un instant.',
  },
  catalog_request: {
    en: 'The catalog could not process this search. Try simpler terms or fewer filters.',
    ur: 'کیٹلاگ اس تلاش پر کارروائی نہیں کر سکا۔ آسان الفاظ یا کم فلٹر استعمال کریں۔',
    es: 'El catálogo no pudo procesar la búsqueda. Prueba con términos más sencillos o menos filtros.',
    fr: 'Le catalogue n’a pas pu traiter la recherche. Essayez des termes plus simples ou moins de filtres.',
  },
  catalog_unavailable: {
    en: 'The product catalog is temporarily unavailable. Try again shortly.',
    ur: 'پروڈکٹ کیٹلاگ عارضی طور پر دستیاب نہیں۔ کچھ دیر بعد دوبارہ کوشش کریں۔',
    es: 'El catálogo no está disponible temporalmente. Inténtalo de nuevo en breve.',
    fr: 'Le catalogue est temporairement indisponible. Réessayez dans un instant.',
  },
};

export function searchFailureMessage(locale: Locale, code: SearchFailure) {
  if (process.env.NODE_ENV !== 'development' &&
      (code === 'search_configuration' || code === 'catalog_auth' || code.startsWith('database_'))) {
    return messages.catalog_unavailable[locale];
  }
  return messages[code][locale];
}
