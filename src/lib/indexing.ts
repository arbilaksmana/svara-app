import { ROUTES } from './routes';

type Env = Record<string, string | undefined>;

/**
 * Satu-satunya halaman yang boleh masuk mesin pencari. Halaman lain (tautan responden, ruang kerja, admin, auth,
 * dan rute baru yang lupa didaftarkan) otomatis mendapat `noindex` dari `src/proxy.ts`.
 */
export const INDEXABLE_PATHS: readonly string[] = [ROUTES.home, ROUTES.integrationDocs, ROUTES.privacy, ROUTES.terms];

/** Origin publik https pertama dari APP_ORIGIN; null bila situs ini tidak boleh diindeks (staging, lokal). */
export function indexableOrigin(env: Env = process.env): string | null {
  if (env.SVARA_NOINDEX?.trim() === '1') return null;
  for (const candidate of (env.APP_ORIGIN ?? '').split(',')) {
    try {
      const url = new URL(candidate.trim());
      if (url.protocol === 'https:') return url.origin;
    } catch {
      // Entri kosong atau bukan URL dilewati.
    }
  }
  return null;
}

export function mayIndex(pathname: string, env: Env = process.env): boolean {
  return INDEXABLE_PATHS.includes(pathname) && indexableOrigin(env) !== null;
}
