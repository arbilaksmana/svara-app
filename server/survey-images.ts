import { createHash, randomBytes } from 'node:crypto';
import { all, get, nowIso, run } from './db.ts';
import { fail, newId } from './http.ts';
import { objectStorage, storageObjectKey } from './storage.ts';

export const SURVEY_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const SURVEY_IMAGE_TYPES = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

export interface SurveyImageRow {
  id: string;
  survey_id: string;
  version_id: string;
  owner_type: 'question' | 'section' | 'survey';
  owner_key: string;
  storage_key: string;
  mime_type: string;
  size_bytes: number;
  width: number;
  height: number;
  alt_text: string | null;
  sha256: string;
  created_at: string;
  updated_at: string;
}

function u16le(bytes: Buffer, offset: number): number { return bytes.readUInt16LE(offset); }
function u16be(bytes: Buffer, offset: number): number { return bytes.readUInt16BE(offset); }
function u24le(bytes: Buffer, offset: number): number { return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16); }

function jpegDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1]!;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    if (offset + 4 > bytes.length) return null;
    const length = u16be(bytes, offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) return null;
    const sof = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker);
    if (sof && length >= 7) return { height: u16be(bytes, offset + 5), width: u16be(bytes, offset + 7) };
    offset += 2 + length;
  }
  return null;
}

function webpDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = bytes.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && bytes.length >= 30) return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
  if (chunk === 'VP8 ' && bytes.length >= 30) {
    return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
  }
  if (chunk === 'VP8L' && bytes.length >= 25) {
    const b0 = bytes[21]!, b1 = bytes[22]!, b2 = bytes[23]!, b3 = bytes[24]!;
    return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
  }
  return null;
}

/** Validasi magic bytes dan dimensi intrinsik. MIME klient hanya petunjuk; isi berkas menentukan hasil. */
export function inspectSurveyImage(bytes: Buffer): { mimeType: string; width: number; height: number } | null {
  let mimeType: string | null = null;
  let dimensions: { width: number; height: number } | null = null;
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    mimeType = 'image/png';
    dimensions = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  } else if (bytes.length >= 10 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) {
    mimeType = 'image/gif';
    dimensions = { width: u16le(bytes, 6), height: u16le(bytes, 8) };
  } else if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    mimeType = 'image/jpeg';
    dimensions = jpegDimensions(bytes);
  } else if (bytes.length >= 30 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    mimeType = 'image/webp';
    dimensions = webpDimensions(bytes);
  }
  if (!mimeType || !dimensions || dimensions.width < 1 || dimensions.height < 1 || dimensions.width > 20_000 || dimensions.height > 20_000) return null;
  return { mimeType, ...dimensions };
}

export async function imagesForVersion(versionId: string): Promise<SurveyImageRow[]> {
  return all<SurveyImageRow>('SELECT * FROM survey_images WHERE version_id = ? ORDER BY owner_type, owner_key', versionId);
}

export async function imagesForVersions(versionIds: string[]): Promise<SurveyImageRow[]> {
  if (versionIds.length === 0) return [];
  return all<SurveyImageRow>(
    `SELECT * FROM survey_images WHERE version_id IN (${versionIds.map(() => '?').join(',')}) ORDER BY version_id, owner_type, owner_key`,
    ...versionIds,
  );
}

export function publicImageShape(row: SurveyImageRow) {
  return {
    id: row.id,
    version_id: row.version_id,
    owner_type: row.owner_type,
    owner_key: row.owner_key,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
    width: row.width,
    height: row.height,
    alt_text: row.alt_text,
    sha256: row.sha256,
  };
}

/**
 * Buang gambar draf yang pertanyaan atau bagiannya sudah tidak ada; banner tidak bergantung pada keduanya.
 * Mengembalikan storage key yang dilepas agar pemanggil membersihkan berkasnya sesudah transaksi selesai.
 */
export async function removeOrphanDraftImages(versionId: string): Promise<string[]> {
  const rows = await all<{ storage_key: string }>(
    `DELETE FROM survey_images i
      USING survey_versions v
      WHERE i.version_id = ? AND v.id = i.version_id AND v.status = 'draft' AND (
        (i.owner_type = 'question' AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.version_id = i.version_id AND q.code = i.owner_key))
        OR (i.owner_type = 'section' AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.version_id = i.version_id AND q.section_key = i.owner_key))
      )
      RETURNING i.storage_key`,
    versionId,
  );
  return rows.map((row) => row.storage_key);
}

/**
 * Salin metadata gambar lintas versi. Object storage immutable per unggahan, jadi key boleh dipakai bersama.
 * Pertanyaan versi tujuan harus sudah ditulis: hanya gambar milik pertanyaan dan bagian itu yang dipertahankan.
 */
export async function copySurveyImages(sourceVersionId: string, targetVersionId: string, surveyId: string): Promise<void> {
  await run('DELETE FROM survey_images WHERE version_id = ?', targetVersionId);
  const rows = await imagesForVersion(sourceVersionId);
  const now = nowIso();
  for (const row of rows) {
    await run(
      `INSERT INTO survey_images (id, survey_id, version_id, owner_type, owner_key, storage_key, mime_type, size_bytes, width, height, alt_text, sha256, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newId('img'), surveyId, targetVersionId, row.owner_type, row.owner_key, row.storage_key,
      row.mime_type, row.size_bytes, row.width, row.height, row.alt_text, row.sha256, now, now,
    );
  }
  await removeOrphanDraftImages(targetVersionId);
}

/** Hapus object hanya setelah tidak ada versi lain yang memakai key yang sama. */
export async function deleteUnreferencedImageObjects(storageKeys: string[]): Promise<void> {
  for (const key of [...new Set(storageKeys)]) {
    const row = await get<{ count: number }>('SELECT COUNT(*) AS count FROM survey_images WHERE storage_key = ?', key);
    if ((row?.count ?? 0) === 0) await objectStorage().delete(key);
  }
}

/**
 * Cleanup object yatim adalah best-effort agar respons mutasi tidak bergantung pada outage storage,
 * tetapi kegagalannya harus terlihat operator. Hanya kode galat dan ID object yang dicatat: pesan
 * error adapter dapat memuat path lokal, endpoint, atau detail credential chain.
 */
export async function cleanupUnreferencedImageObjects(storageKeys: string[]): Promise<void> {
  try {
    await deleteUnreferencedImageObjects(storageKeys);
  } catch (error) {
    const candidate = error && typeof error === 'object' ? error as { code?: unknown; name?: unknown } : {};
    const code = typeof candidate.code === 'string' && candidate.code ? candidate.code : typeof candidate.name === 'string' && candidate.name ? candidate.name : 'unknown';
    const ids = [...new Set(storageKeys)].join(',');
    console.error(`[survey-images] cleanup object yatim gagal error_code=${code} object_ids=${ids}`);
  }
}

export function validateImageUpload(bytes: Buffer): { mimeType: string; width: number; height: number; sha256: string } {
  if (bytes.length === 0) fail(422, 'validation_error', 'Berkas gambar kosong.', { field: 'file' });
  if (bytes.length > SURVEY_IMAGE_MAX_BYTES) fail(422, 'image_too_large', 'Gambar maksimal 5 MB.', { field: 'file', max: SURVEY_IMAGE_MAX_BYTES });
  const inspected = inspectSurveyImage(bytes);
  if (!inspected) fail(422, 'invalid_image', 'Gambar harus JPG, PNG, WebP, atau GIF yang valid.', { field: 'file' });
  return { ...inspected, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export function imageObjectKey(imageId: string, mimeType: string): string {
  return storageObjectKey('survey-images', `${imageId}.${SURVEY_IMAGE_TYPES.get(mimeType) ?? 'bin'}`);
}

export function newImageId(): string {
  return `img_${randomBytes(9).toString('base64url')}`;
}
