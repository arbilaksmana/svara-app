import { randomBytes } from 'node:crypto';
import { closePool, get, nowIso, run } from '../db.ts';
import { sha256Hex } from '../http.ts';
import { migrate } from '../migrate.ts';

const USAGE =
  'Pemakaian: pnpm integration:issue -- --consumer <nama> (--organization <id-organisasi> | --survey <id-survei>) [--expires <YYYY-MM-DD atau ISO-8601>]';
const PLACEHOLDER_INTEGRATION_TOKEN = 'ubah-token-integrasi-lokal';
const FLAGS = new Set(['consumer', 'organization', 'survey', 'expires']);

function hasControlChars(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

export interface IntegrationIssueOptions {
  consumer: string;
  organizationId: string | null;
  surveyId: string | null;
  expiresAt: string | null;
}

function usageError(message: string): Error {
  return new Error(`${message}\n${USAGE}`);
}

function requiredText(value: string | undefined, label: string, maxLength: number): string {
  const text = value?.trim() ?? '';
  if (!text) throw usageError(`${label} wajib diisi.`);
  if (text.length > maxLength || hasControlChars(text)) {
    throw usageError(`${label} harus 1-${maxLength} karakter tanpa karakter kontrol.`);
  }
  return text;
}

function optionalText(value: string | undefined, label: string, maxLength: number): string | null {
  if (value === undefined || value.trim() === '') return null;
  return requiredText(value, label, maxLength);
}

export function integrationIssueExpiresAt(raw: string | undefined, now = Date.now()): string | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  let at: number;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const midnight = new Date(Date.UTC(year, month - 1, day));
    const real =
      midnight.getUTCFullYear() === year && midnight.getUTCMonth() === month - 1 && midnight.getUTCDate() === day;
    if (!real) throw usageError('--expires harus tanggal YYYY-MM-DD yang sah atau tanggal-waktu ISO-8601 dengan zona waktu.');
    at = Date.parse(`${value}T23:59:59.000+07:00`);
  } else {
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
      throw usageError('--expires harus tanggal YYYY-MM-DD atau tanggal-waktu ISO-8601 dengan zona waktu.');
    }
    at = Date.parse(value);
  }
  if (!Number.isFinite(at)) throw usageError('--expires harus tanggal YYYY-MM-DD yang sah atau tanggal-waktu ISO-8601 dengan zona waktu.');
  if (at <= now) throw usageError('--expires harus di masa depan; kosongkan bila token tidak kedaluwarsa.');
  return new Date(at).toISOString();
}

export function integrationIssueOptionsFromArgs(argv: string[]): IntegrationIssueOptions {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--') continue;
    if (!arg.startsWith('--')) throw usageError(`Argumen tidak dikenal: ${arg}`);
    const equals = arg.indexOf('=');
    const name = arg.slice(2, equals >= 0 ? equals : undefined);
    if (!FLAGS.has(name)) throw usageError(`Opsi tidak dikenal: --${name}`);
    let value: string;
    if (equals >= 0) {
      value = arg.slice(equals + 1);
    } else {
      i += 1;
      const next = argv[i];
      if (next === undefined || next.startsWith('--')) throw usageError(`Opsi --${name} membutuhkan nilai.`);
      value = next;
    }
    if (values.has(name)) throw usageError(`Opsi --${name} hanya boleh diberikan sekali.`);
    values.set(name, value);
  }

  const consumer = requiredText(values.get('consumer'), '--consumer', 120);
  const organizationId = optionalText(values.get('organization'), '--organization', 200);
  const surveyId = optionalText(values.get('survey'), '--survey', 200);
  if ((organizationId === null) === (surveyId === null)) {
    throw usageError('Pilih tepat satu cakupan: --organization atau --survey.');
  }
  return {
    consumer,
    organizationId,
    surveyId,
    expiresAt: integrationIssueExpiresAt(values.get('expires')),
  };
}

/** Pagar placeholder L-07; dipakai juga bila implementasi penerbitan nanti menerima token luar. */
export function integrationTokenPlaceholderProblem(token: string): string | null {
  const normalized = token.trim().toLowerCase();
  if (normalized.startsWith(PLACEHOLDER_INTEGRATION_TOKEN)) {
    return 'Token integrasi tidak boleh memakai atau menurunkan nilai contoh ubah-token-integrasi-lokal.';
  }
  return null;
}

export async function issueIntegrationToken(options: IntegrationIssueOptions): Promise<{ token: string }> {
  if (options.organizationId) {
    const organization = await get<{ id: string }>('SELECT id FROM organizations WHERE id = ?', options.organizationId);
    if (!organization) throw new Error(`Organisasi cakupan tidak ditemukan: ${options.organizationId}`);
  }
  if (options.surveyId) {
    const survey = await get<{ id: string }>('SELECT id FROM surveys WHERE id = ?', options.surveyId);
    if (!survey) throw new Error(`Survei cakupan tidak ditemukan: ${options.surveyId}`);
  }

  const token = randomBytes(32).toString('base64url');
  const placeholderProblem = integrationTokenPlaceholderProblem(token);
  if (placeholderProblem) throw new Error(placeholderProblem);
  await run(
    `INSERT INTO integration_token_scopes (token_hash, organization_id, survey_id, expires_at, created_at, consumer)
     VALUES (?, ?, ?, ?, ?, ?)`,
    sha256Hex(token),
    options.organizationId,
    options.surveyId,
    options.expiresAt,
    nowIso(),
    options.consumer,
  );
  return { token };
}

async function main(): Promise<void> {
  const options = integrationIssueOptionsFromArgs(process.argv.slice(2));
  await migrate();
  const { token } = await issueIntegrationToken(options);
  const scope = options.organizationId ? `organisasi ${options.organizationId}` : `survei ${options.surveyId}`;
  console.log(`[integrasi] token untuk consumer "${options.consumer}" dibuat dengan cakupan ${scope}.`);
  console.log('[integrasi] token mentah di bawah ini TIDAK DISIMPAN dan hanya dicetak sekali; salin sekarang ke secret manager:');
  console.log(token);
}

const invokedScript = process.argv[1]?.replace(/\\/g, '/') ?? '';
if (invokedScript.endsWith('/server/scripts/integration-issue.ts') || invokedScript.endsWith('/integration-issue.ts')) {
  try {
    await main();
  } catch (error) {
    console.error(`[integrasi] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}
