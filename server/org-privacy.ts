import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fail } from './http.ts';

/**
 * Dokumen kebijakan privasi organisasi disimpan di disk, bukan basis data — pola yang sama
 * dengan bukti wali, tetapi path memakai ID dokumen berversi sehingga unggahan baru tidak pernah
 * menimpa berkas versi sebelumnya. Direktori default `./var/org-privacy` wajib dipetakan ke
 * volume persisten pada deployment container; lihat ORG_PRIVACY_DIR di .env.example/compose.
 */
export const ORG_PRIVACY_MAX_BYTES = 10 * 1024 * 1024;
export const ORG_PRIVACY_MAX_TEXT = 20000;

export function orgPrivacyDir(): string {
  const configured = process.env.ORG_PRIVACY_DIR?.trim();
  return resolve(configured || './var/org-privacy');
}

function safePathId(value: string): boolean {
  return /^[A-Za-z0-9_]+$/u.test(value);
}

/** ID organisasi/dokumen berasal dari DB atau server; validasi tetap menjaga path traversal. */
export function orgPrivacyPath(organizationId: string, documentId: string): string {
  if (!safePathId(organizationId) || !safePathId(documentId)) {
    fail(404, 'privacy_file_not_found', 'Berkas kebijakan tidak ditemukan.');
  }
  return resolve(orgPrivacyDir(), organizationId, `${documentId}.pdf`);
}

export function orgPrivacyHash(buffer: Buffer | string): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Validasi isi PDF. Deklarasi MIME klien tidak pernah cukup: header `%PDF-` dan penanda `%%EOF`
 * dekat akhir berkas sama-sama wajib. Batas ukuran juga ditegakkan parser raw pada route.
 */
export function validateOrgPrivacyPdf(buffer: Buffer): void {
  if (buffer.length === 0) fail(422, 'validation_error', 'Berkas kebijakan kosong.', { field: 'file' });
  if (buffer.length > ORG_PRIVACY_MAX_BYTES) {
    fail(422, 'validation_error', 'Berkas kebijakan maksimal 10 MB.', { field: 'file' });
  }
  if (buffer.length < 5 || buffer.toString('latin1', 0, 5) !== '%PDF-') {
    fail(422, 'validation_error', 'Isi berkas kebijakan bukan PDF yang sah.', { field: 'file' });
  }
  const tail = buffer.toString('latin1', Math.max(0, buffer.length - 1024));
  if (!tail.includes('%%EOF')) {
    fail(422, 'validation_error', 'Berkas PDF kebijakan tidak lengkap.', { field: 'file' });
  }
}

export function sanitizeOrgPrivacyFileName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const base = raw.split(String.fromCharCode(92)).pop()?.split('/').pop() ?? '';
  const cleaned = Array.from(base)
    .filter((char) => char.charCodeAt(0) > 0x1f && char.charCodeAt(0) !== 0x7f)
    .join('')
    .trim()
    .slice(0, 160);
  return cleaned || null;
}

export async function writeOrgPrivacyFile(organizationId: string, documentId: string, buffer: Buffer): Promise<void> {
  const path = orgPrivacyPath(organizationId, documentId);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, buffer, { mode: 0o600, flag: 'wx' });
}

export async function readOrgPrivacyFile(organizationId: string, documentId: string): Promise<Buffer | null> {
  try {
    return await readFile(orgPrivacyPath(organizationId, documentId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function orgPrivacyFileExists(organizationId: string, documentId: string): Promise<boolean> {
  try {
    return (await stat(orgPrivacyPath(organizationId, documentId))).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Pembersihan best-effort untuk berkas yang sudah ditulis sebelum transaksi metadata gagal. */
export async function removeOrgPrivacyFileIfPresent(organizationId: string, documentId: string): Promise<void> {
  try {
    await unlink(orgPrivacyPath(organizationId, documentId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
