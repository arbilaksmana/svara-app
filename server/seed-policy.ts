import { placeholderSecretsProblem } from './placeholder-secrets.ts';

export interface SeedEnv {
  NODE_ENV?: string;
  SEED_DEMO?: string;
  SEED_PASSWORD?: string;
}

/**
 * Seed demo hanya boleh aktif secara eksplisit dan tidak pernah di production.
 * Nilai selain 0/1 ditolak agar salah konfigurasi tidak diam-diam menyalakan data demo.
 */
export function demoSeedEnabled(env: SeedEnv = process.env): boolean {
  const value = env.SEED_DEMO?.trim() ?? '';
  if (value === '' || value === '0') return false;
  if (value !== '1') {
    throw new Error('SEED_DEMO harus bernilai 0 atau 1.');
  }
  if (env.NODE_ENV === 'production') {
    throw new Error(
      'SEED_DEMO=1 ditolak saat NODE_ENV=production. Gunakan `pnpm admin:bootstrap` untuk membuat admin.',
    );
  }
  return true;
}

/**
 * Sandi akun demo tidak punya nilai bawaan: sandi yang tertulis di repo membuka akun super_admin demo
 * di setiap instalasi yang lupa mengisinya.
 */
export function demoSeedPassword(env: SeedEnv = process.env): string {
  const password = env.SEED_PASSWORD?.trim() ? env.SEED_PASSWORD : '';
  if (!password) {
    throw new Error('SEED_PASSWORD wajib diisi saat SEED_DEMO=1. Isi di .env atau shell dengan sandi pilihan Anda untuk akun demo.');
  }
  const placeholder = placeholderSecretsProblem({ SEED_PASSWORD: password });
  if (placeholder) throw new Error(placeholder);
  return password;
}
