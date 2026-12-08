import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Token tautan umum disimpan terenkripsi (AES-256-GCM) agar pengelola survei bisa melihat tautannya
 * lagi tanpa menerbitkan ulang. Pencocokan `/s/:token` tetap memakai `token_hash`; ciphertext hanya
 * dibuka untuk payload pengelola, pengiriman email undangan, dan penukaran kode undangan yang sah.
 * ID undangan tidak pernah menjadi fallback publik. Undangan individual memakai jalur yang sama atas keputusan owner.
 *
 * Kunci: `PUBLIC_LINK_TOKEN_KEY` (32 byte, base64). Tanpa kunci di produksi, ciphertext tidak ditulis
 * dan tautan kembali hanya tampil sekali saat diterbitkan. Di luar produksi dipakai kunci pengembangan.
 */
const DEV_KEY = createHash('sha256').update('svara-dev-public-link-token-key').digest();
let warned = false;

function linkTokenKey(): Buffer | null {
  const raw = process.env.PUBLIC_LINK_TOKEN_KEY?.trim();
  if (raw) {
    const key = Buffer.from(raw, 'base64');
    if (key.length === 32) return key;
    throw new Error('PUBLIC_LINK_TOKEN_KEY harus berupa 32 byte dalam base64.');
  }
  if (process.env.NODE_ENV === 'production') {
    if (!warned) {
      warned = true;
      console.warn('[config] PUBLIC_LINK_TOKEN_KEY tidak diset; tautan hanya ditampilkan sekali saat diterbitkan.');
    }
    return null;
  }
  return DEV_KEY;
}

export function encryptLinkToken(token: string): string | null {
  const key = linkTokenKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join(':');
}

export function decryptLinkToken(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const key = linkTokenKey();
  if (!key) return null;
  const [version, iv, tag, body] = stored.split(':');
  if (version !== 'v1' || !iv || !tag || !body) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
