import { randomBytes, scrypt, timingSafeEqual, type BinaryLike } from 'node:crypto';
import { promisify } from 'node:util';

/**
 * scrypt async berjalan di threadpool libuv sehingga hashing tidak memblokir event loop.
 * Format persisten Svara: `scrypt$<salt hex>$<hash hex>`; Better Auth memakai verifier
 * kustom ini untuk sandi lama dan hash baru sehingga formatnya konsisten.
 */
const scryptAsync = promisify(scrypt) as (password: BinaryLike, salt: BinaryLike, keylen: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const hash = (await scryptAsync(password, salt, 64)).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = await scryptAsync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

/** Batas atas panjang sandi; login menolak sandi lebih panjang sebelum hashing. */
export const PASSWORD_MAX_LENGTH = 256;

/** Aturan sandi akun baru dan bootstrap; pesan dipakai langsung oleh API/UI. */
export function passwordPolicyError(password: string): string | null {
  if (password.length < 12 || password.length > PASSWORD_MAX_LENGTH) {
    return 'Kata sandi harus 12-256 karakter.';
  }
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(password)).length;
  if (classes < 3) {
    return 'Kata sandi harus memakai minimal 3 dari: huruf kecil, huruf besar, angka, simbol.';
  }
  return null;
}
