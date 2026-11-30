import { randomInt } from 'node:crypto';
import { nowIso, run } from './db.ts';
import { newId, sha256Hex } from './http.ts';

/** Kolom yang aman dikirim ke layar admin; hash pelacakan tidak pernah ikut. */
export const DATA_REQUEST_COLUMNS = `id, type, contact, note, status, created_at, updated_at,
  handled_by, outcome_note, responded_at, responded_by, response_channel, organization_id, anonymized_at`;

/** Alfabet tanpa karakter ambigu (0/O, 1/I/L); 31^8 kemungkinan untuk bagian acak. */
const TRACKING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const TRACKING_PATTERN = /^TD-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/u;
const TRACKING_INSERT_ATTEMPTS = 5;

export function normalizeTrackingCode(value: string): string {
  return value.trim().toUpperCase();
}

export function trackingCodeHash(value: string): string {
  return sha256Hex(normalizeTrackingCode(value));
}

/** Format manusiawi TD-XXXX-XXXX. randomInt menghindari bias modulo pada alfabet 31 karakter. */
export function newTrackingCode(): string {
  let out = '';
  for (let index = 0; index < 8; index += 1) {
    if (index === 4) out += '-';
    out += TRACKING_ALPHABET[randomInt(TRACKING_ALPHABET.length)];
  }
  return `TD-${out}`;
}

export function validTrackingCodeShape(value: string): boolean {
  return TRACKING_PATTERN.test(normalizeTrackingCode(value));
}

interface CreateDataRequestInput {
  type: string;
  contact: string;
  note: string | null;
  organizationId: string | null;
}

export interface CreatedDataRequest {
  id: string;
  type: string;
  status: 'pending';
  created_at: string;
  tracking_code: string;
}

function uniqueTrackingCollision(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; constraint?: unknown; message?: unknown };
  return record.code === '23505' && (
    record.constraint === 'ux_data_requests_tracking_hash' ||
    (typeof record.message === 'string' && record.message.includes('ux_data_requests_tracking_hash'))
  );
}

/**
 * Satu-satunya jalur pembuatan permintaan publik. Plaintext kode hanya ada di nilai balik;
 * database menyimpan SHA-256 dari bentuk uppercase. Collision index unik diulang dengan kode baru.
 */
export async function createDataRequest(
  input: CreateDataRequestInput,
  generateCode: () => string = newTrackingCode,
): Promise<CreatedDataRequest> {
  const id = newId('dr');
  const at = nowIso();
  let lastError: unknown;
  for (let attempt = 0; attempt < TRACKING_INSERT_ATTEMPTS; attempt += 1) {
    const trackingCode = normalizeTrackingCode(generateCode());
    try {
      await run(
        `INSERT INTO data_requests (id, type, contact, note, status, created_at, updated_at, organization_id, tracking_code_hash)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
        id,
        input.type,
        input.contact,
        input.note,
        at,
        at,
        input.organizationId,
        trackingCodeHash(trackingCode),
      );
      return { id, type: input.type, status: 'pending', created_at: at, tracking_code: trackingCode };
    } catch (error) {
      if (!uniqueTrackingCollision(error)) throw error;
      lastError = error;
    }
  }
  throw lastError;
}
