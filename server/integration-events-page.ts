import { all } from './db.ts';
import { fail } from './http.ts';

export interface IntegrationEventRecord {
  id: string;
  event_id: string;
  type: string;
  target: string;
  status: string;
  attempts: number;
  at: string;
  simulated: number;
  response_id: string | null;
  last_error: string | null;
  payload: string | null;
}

export interface IntegrationEventPage {
  events: IntegrationEventRecord[];
  next_cursor: string | null;
  has_more: boolean;
}

function normalizeIso(value: string): string {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value;
}

function encodeCursor(at: string, id: string): string {
  return Buffer.from(JSON.stringify({ at, id }), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): { at: string; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { at?: unknown; id?: unknown };
    if (typeof parsed.at !== 'string' || typeof parsed.id !== 'string' || !parsed.id || !Number.isFinite(Date.parse(parsed.at))) {
      throw new Error('invalid cursor shape');
    }
    return { at: new Date(Date.parse(parsed.at)).toISOString(), id: parsed.id };
  } catch {
    fail(422, 'invalid_cursor', 'Cursor pagination integrasi tidak valid.');
  }
}

export function normalizeIntegrationEvent<T extends IntegrationEventRecord>(row: T): T {
  return { ...row, at: normalizeIso(row.at) };
}

/** Halaman event dengan ordering deterministik `(at, id)` descending. Timestamp dinormalisasi ke UTC pada cursor/output. */
export async function integrationEventsPage(limit: number, cursor?: string): Promise<IntegrationEventPage> {
  const decoded = cursor === undefined ? null : decodeCursor(cursor);
  const params: Array<string | number> = [];
  const where = decoded
    ? `WHERE at::timestamptz < ?::timestamptz OR (at::timestamptz = ?::timestamptz AND id < ?)`
    : '';
  if (decoded) params.push(decoded.at, decoded.at, decoded.id);
  const rows = await all<IntegrationEventRecord>(
    `SELECT * FROM integration_events ${where}
      ORDER BY at::timestamptz DESC, id DESC
      LIMIT ${limit + 1}`,
    ...params,
  );
  const hasMore = rows.length > limit;
  const events = rows.slice(0, limit).map(normalizeIntegrationEvent);
  const last = events.at(-1);
  return {
    events,
    next_cursor: hasMore && last ? encodeCursor(last.at, last.id) : null,
    has_more: hasMore,
  };
}
