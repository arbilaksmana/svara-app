import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fail } from './http.ts';

/**
 * Dokumen kebijakan privasi organisasi disimpan di disk, bukan basis data — pola yang sama
 * dengan bukti wali. Nama berkas di disk diturunkan dari ID organisasi, bukan nama kiriman;
 * nama asli hanya dicatat untuk ditampilkan.
 */
export const ORG_PRIVACY_MAX_BYTES = 10 * 1024 * 1024;
export const ORG_PRIVACY_MAX_TEXT = 20000;

export function orgPrivacyDir(): string {
  const configured = process.env.ORG_PRIVACY_DIR?.trim();
  return resolve(configured || './var/org-privacy');
}

/** ID organisasi berasal dari sesi atau URL; hanya bentuk ID biasa yang boleh menjadi path. */
export function orgPrivacyPath(organizationId: string): string {
  if (!/^[A-Za-z0-9_]+$/u.test(organizationId)) fail(404, 'org_not_found', 'Organisasi tidak ditemukan.');
  return resolve(orgPrivacyDir(), `${organizationId}.pdf`);
}

export function sniffPdf(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.toString('latin1', 0, 5) === '%PDF-';
}

/** Dekode berkas base64 dari JSON — pola yang sama dengan unggahan bukti wali. */
export function decodeOrgPrivacyFile(raw: unknown, declaredName: unknown): { buffer: Buffer; fileName: string | null } {
  if (typeof raw !== 'string' || raw.trim() === '') {
    fail(422, 'validation_error', 'Berkas kebijakan wajib diisi.', { field: 'file' });
  }
  const payload = (raw as string).trim().replace(/^data:[^,]*,/u, '').replace(/\s+/gu, '');
  let buffer: Buffer;
  try {
    buffer = Buffer.from(payload, 'base64');
  } catch {
    fail(422, 'validation_error', 'Berkas kebijakan bukan base64 yang sah.', { field: 'file' });
  }
  if (buffer.length === 0) fail(422, 'validation_error', 'Berkas kebijakan kosong.', { field: 'file' });
  if (buffer.length > ORG_PRIVACY_MAX_BYTES) {
    fail(422, 'validation_error', 'Berkas kebijakan maksimal 10 MB.', { field: 'file' });
  }
  if (!sniffPdf(buffer)) {
    fail(422, 'validation_error', 'Berkas kebijakan harus PDF.', { field: 'file' });
  }
  const base = typeof declaredName === 'string' ? (declaredName.split(/[\\/]/u).pop() ?? '') : '';
  const cleaned = Array.from(base)
    .filter((char) => char.charCodeAt(0) > 0x1f && char.charCodeAt(0) !== 0x7f)
    .join('')
    .slice(0, 120);
  return { buffer, fileName: cleaned || null };
}

export async function writeOrgPrivacyFile(organizationId: string, buffer: Buffer): Promise<void> {
  await mkdir(orgPrivacyDir(), { recursive: true, mode: 0o700 });
  await writeFile(orgPrivacyPath(organizationId), buffer, { mode: 0o600 });
}

export async function readOrgPrivacyFile(organizationId: string): Promise<Buffer | null> {
  try {
    return await readFile(orgPrivacyPath(organizationId));
  } catch {
    return null;
  }
}

export async function deleteOrgPrivacyFile(organizationId: string): Promise<void> {
  try {
    await unlink(orgPrivacyPath(organizationId));
  } catch {
    // Berkas memang tidak ada; metadata tetap dibersihkan pemanggil.
  }
}
