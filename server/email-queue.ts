import { get, nowIso, run, withTx } from './db.ts';
import { newId } from './http.ts';
import { decryptLinkToken } from './link-token-crypto.ts';
import { absoluteAppUrl, ACCOUNT_DELETION_URL_PLACEHOLDER, createMailSender, EXPORT_ARTIFACT_URL_PLACEHOLDER, INVITATION_URL_PLACEHOLDER, mailerConfig, recipientEmailOrNull, type MailSender } from './mailer.ts';

export type EmailOutboxStatus = 'queued' | 'sending' | 'sent' | 'logged' | 'failed';

export interface EnqueueEmailInput {
  recipientEmail: string;
  subject: string;
  text: string;
  html: string;
  kind?: 'generic' | 'response_notification' | 'invitation' | 'auth' | 'export_artifact' | 'account_deletion' | 'data_request_outcome' | 'data_request_rejected';
  surveyId?: string | null;
  invitationId?: string | null;
  responseId?: string | null;
  exportArtifactId?: string | null;
  accountDeletionRequestId?: string | null;
  maxAttempts?: number;
  nextAttemptAt?: string | null;
}

export interface ProcessEmailOptions {
  sender?: MailSender;
  now?: Date;
  dailyLimit?: number;
  batchSize?: number;
}

export interface ProcessEmailOutcome {
  sent: number;
  logged: number;
  retried: number;
  failed: number;
  deferred: number;
  processed: number;
}

interface OutboxRow {
  id: string;
  recipient_email: string;
  subject: string;
  text_body: string;
  html_body: string;
  attempts: number;
  max_attempts: number;
  kind: string;
  invitation_id: string | null;
  export_artifact_id: string | null;
  account_deletion_request_id: string | null;
}

const CLAIM_MS = 2 * 60 * 1000;
const WORKER_INTERVAL_MS = 15_000;
const AUTH_EMAIL_REDACTED_BODY = '[Isi email autentikasi dihapus setelah pemrosesan.]';

export function retryBackoffMs(attempt: number): number {
  const minutes = Math.min(60, 2 ** Math.max(0, attempt - 1));
  return minutes * 60_000;
}

function assertHeaderSafe(value: string, field: string): void {
  if (/[\r\n]/u.test(value)) throw new Error(`${field} tidak boleh mengandung baris baru.`);
}

/** Fungsi kirim generik: migrasi Better Auth dapat mengantrekan verifikasi/lupa sandi lewat API yang sama. */
export async function enqueueEmail(input: EnqueueEmailInput): Promise<string> {
  const recipient = recipientEmailOrNull(input.recipientEmail);
  if (!recipient) throw new Error('recipientEmail bukan alamat email yang valid.');
  const subject = input.subject.trim();
  if (!subject || subject.length > 200) throw new Error('subject email wajib 1-200 karakter.');
  assertHeaderSafe(subject, 'subject email');
  assertHeaderSafe(recipient, 'recipientEmail');
  if (!input.text.trim()) throw new Error('text email wajib diisi.');
  if (!input.html.trim()) throw new Error('html email wajib diisi.');
  const id = newId('em');
  const now = nowIso();
  await run(
    `INSERT INTO email_outbox (id, kind, recipient_email, subject, text_body, html_body, status, attempts, max_attempts,
       next_attempt_at, created_at, updated_at, survey_id, invitation_id, response_id, export_artifact_id,
       account_deletion_request_id)
     VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.kind ?? 'generic',
    recipient,
    subject,
    input.text,
    input.html,
    Math.min(10, Math.max(1, Math.floor(input.maxAttempts ?? 5))),
    input.nextAttemptAt ?? now,
    now,
    now,
    input.surveyId ?? null,
    input.invitationId ?? null,
    input.responseId ?? null,
    input.exportArtifactId ?? null,
    input.accountDeletionRequestId ?? null,
  );
  return id;
}

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function nextUtcDay(date: Date): string {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)).toISOString();
}

function plusMs(date: Date, ms: number): string {
  return new Date(date.getTime() + ms).toISOString();
}

type Claim = { row: OutboxRow } | { quota: true } | null;

async function claimNext(now: Date, dailyLimit: number): Promise<Claim> {
  const iso = now.toISOString();
  return withTx(async () => {
    const row = await get<OutboxRow>(
      `SELECT id, recipient_email, subject, text_body, html_body, attempts, max_attempts, kind, invitation_id,
              export_artifact_id, account_deletion_request_id
         FROM email_outbox
        WHERE (status = 'queued' AND next_attempt_at IS NOT NULL AND next_attempt_at <= ?)
           OR (status = 'sending' AND claim_expires_at IS NOT NULL AND claim_expires_at <= ?)
        ORDER BY created_at, id
        LIMIT 1
        FOR UPDATE`,
      iso,
      iso,
    );
    if (!row) return null;
    const day = utcDay(now);
    await run('INSERT INTO email_daily_usage (day, attempt_count) VALUES (?, 0) ON CONFLICT (day) DO NOTHING', day);
    const usage = await get<{ attempt_count: number }>('SELECT attempt_count FROM email_daily_usage WHERE day = ? FOR UPDATE', day);
    if ((usage?.attempt_count ?? 0) >= dailyLimit) {
      await run(
        "UPDATE email_outbox SET status = 'queued', next_attempt_at = ?, claim_expires_at = NULL, updated_at = ? WHERE id = ?",
        nextUtcDay(now),
        iso,
        row.id,
      );
      return { quota: true };
    }
    await run('UPDATE email_daily_usage SET attempt_count = attempt_count + 1 WHERE day = ?', day);
    await run(
      "UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, last_attempt_at = ?, claim_expires_at = ?, updated_at = ? WHERE id = ?",
      iso,
      plusMs(now, CLAIM_MS),
      iso,
      row.id,
    );
    return { row: { ...row, attempts: row.attempts + 1 } };
  });
}

function sanitizeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  let clean = raw.replace(/\s+/gu, ' ').slice(0, 300);
  for (const secret of [process.env.SMTP_PASS, process.env.SMTP_USER]) {
    if (secret && secret.length >= 3) clean = clean.split(secret).join('[redacted]');
  }
  clean = clean.replace(/[A-Za-z0-9_-]{24}/gu, '[token]');
  return clean || 'pengiriman gagal';
}

class PermanentEmailError extends Error {}

/** Token undangan/artifact tidak disimpan dalam body antrean; buka ciphertext tepat sebelum SMTP send. */
async function materializeEmail(row: OutboxRow): Promise<{ subject: string; text: string; html: string }> {
  if (row.kind === 'invitation') {
    if (!row.invitation_id) throw new PermanentEmailError('Undangan email tidak memiliki referensi undangan.');
    const invitation = await get<{ status: string; token_ciphertext: string | null }>(
      'SELECT status, token_ciphertext FROM invitations WHERE id = ?',
      row.invitation_id,
    );
    if (!invitation || invitation.status !== 'active' || !invitation.token_ciphertext) {
      throw new PermanentEmailError('Undangan tidak aktif atau tidak memiliki tautan tersimpan.');
    }
    const token = decryptLinkToken(invitation.token_ciphertext);
    if (!token) throw new Error('Tautan undangan tidak dapat dibuka dengan kunci konfigurasi saat ini.');
    const url = absoluteAppUrl(`/s/${token}`);
    return {
      subject: row.subject,
      text: row.text_body.replaceAll(INVITATION_URL_PLACEHOLDER, url),
      html: row.html_body.replaceAll(INVITATION_URL_PLACEHOLDER, url),
    };
  }
  if (row.kind === 'account_deletion') {
    if (!row.account_deletion_request_id) throw new PermanentEmailError('Email hapus akun tidak memiliki referensi permintaan.');
    const request = await get<{ status: string; expires_at: string; token_ciphertext: string }>(
      'SELECT status, expires_at, token_ciphertext FROM account_deletion_requests WHERE id = ?',
      row.account_deletion_request_id,
    );
    if (!request || request.status !== 'pending') {
      throw new PermanentEmailError('Permintaan hapus akun sudah dibatalkan atau dipakai.');
    }
    const expiresAt = Date.parse(request.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      throw new PermanentEmailError('Permintaan hapus akun sudah kedaluwarsa.');
    }
    const token = decryptLinkToken(request.token_ciphertext);
    if (!token) throw new Error('Token hapus akun tidak dapat dibuka dengan kunci konfigurasi saat ini.');
    const url = absoluteAppUrl(`/akun/hapus/konfirmasi?token=${encodeURIComponent(token)}`);
    return {
      subject: row.subject,
      text: row.text_body.replaceAll(ACCOUNT_DELETION_URL_PLACEHOLDER, url),
      html: row.html_body.replaceAll(ACCOUNT_DELETION_URL_PLACEHOLDER, url),
    };
  }
  if (row.kind === 'export_artifact') {
    if (!row.export_artifact_id) throw new PermanentEmailError('Email artifact ekspor tidak memiliki referensi artifact.');
    const artifact = await get<{ token_ciphertext: string }>(
      'SELECT token_ciphertext FROM export_artifacts WHERE id = ?',
      row.export_artifact_id,
    );
    if (!artifact) throw new PermanentEmailError('Artifact ekspor sudah tidak tersedia.');
    const token = decryptLinkToken(artifact.token_ciphertext);
    if (!token) throw new Error('Token artifact ekspor tidak dapat dibuka dengan kunci konfigurasi saat ini.');
    const url = absoluteAppUrl(`/api/v1/export-artifacts/${encodeURIComponent(row.export_artifact_id)}/download?token=${encodeURIComponent(token)}`);
    return {
      subject: row.subject,
      text: row.text_body.replaceAll(EXPORT_ARTIFACT_URL_PLACEHOLDER, url),
      html: row.html_body.replaceAll(EXPORT_ARTIFACT_URL_PLACEHOLDER, url),
    };
  }
  return { subject: row.subject, text: row.text_body, html: row.html_body };
}

async function finishSuccess(row: OutboxRow, mode: 'smtp' | 'log', now: Date): Promise<void> {
  const iso = now.toISOString();
  const redact = row.kind === 'auth';
  await run(
    `UPDATE email_outbox
        SET status = ?, sent_at = ?, next_attempt_at = NULL, claim_expires_at = NULL, last_error = NULL, updated_at = ?, text_body = ?, html_body = ?
      WHERE id = ?`,
    mode === 'log' ? 'logged' : 'sent',
    iso,
    iso,
    redact ? AUTH_EMAIL_REDACTED_BODY : row.text_body,
    redact ? AUTH_EMAIL_REDACTED_BODY : row.html_body,
    row.id,
  );
}

async function finishFailure(row: OutboxRow, error: unknown, now: Date): Promise<'retried' | 'failed'> {
  const iso = now.toISOString();
  const terminal = row.attempts >= row.max_attempts || error instanceof PermanentEmailError;
  const redact = terminal && row.kind === 'auth';
  await run(
    `UPDATE email_outbox
        SET status = ?, next_attempt_at = ?, claim_expires_at = NULL, last_error = ?, updated_at = ?, text_body = ?, html_body = ?
      WHERE id = ?`,
    terminal ? 'failed' : 'queued',
    terminal ? null : plusMs(now, retryBackoffMs(row.attempts)),
    sanitizeError(error),
    iso,
    redact ? AUTH_EMAIL_REDACTED_BODY : row.text_body,
    redact ? AUTH_EMAIL_REDACTED_BODY : row.html_body,
    row.id,
  );
  return terminal ? 'failed' : 'retried';
}

/** Proses antrean secara berurutan. Kuota dihitung per percobaan SMTP pada hari UTC, konservatif saat retry/restart. */
export async function processEmailOutbox(options: ProcessEmailOptions = {}): Promise<ProcessEmailOutcome> {
  const sender = options.sender ?? createMailSender();
  const outcome: ProcessEmailOutcome = { sent: 0, logged: 0, retried: 0, failed: 0, deferred: 0, processed: 0 };
  if (sender.mode === 'disabled') return outcome;
  const now = options.now ?? new Date();
  const dailyLimit = options.dailyLimit ?? mailerConfig().dailyLimit;
  const batchSize = Math.min(100, Math.max(1, Math.floor(options.batchSize ?? 25)));
  try {
    for (let index = 0; index < batchSize; index += 1) {
      const claim = await claimNext(now, dailyLimit);
      if (!claim) break;
      if ('quota' in claim) {
        outcome.deferred += 1;
        break;
      }
      outcome.processed += 1;
      try {
        const content = await materializeEmail(claim.row);
        const result = await sender.send({
          to: claim.row.recipient_email,
          subject: content.subject,
          text: content.text,
          html: content.html,
        });
        await finishSuccess(claim.row, result.mode, now);
        if (result.mode === 'log') outcome.logged += 1;
        else outcome.sent += 1;
      } catch (error) {
        const failure = await finishFailure(claim.row, error, now);
        if (failure === 'failed') outcome.failed += 1;
        else outcome.retried += 1;
      }
    }
  } finally {
    sender.close();
  }
  return outcome;
}

let workerTimer: ReturnType<typeof setInterval> | null = null;
let workerRun: Promise<void> | null = null;

function workerIntervalMs(): number {
  const parsed = Number(process.env.EMAIL_WORKER_INTERVAL_MS);
  return Number.isFinite(parsed) ? Math.min(300_000, Math.max(1_000, Math.floor(parsed))) : WORKER_INTERVAL_MS;
}

function emailWorkerTick(): void {
  if (workerRun) return;
  workerRun = processEmailOutbox()
    .then(() => undefined)
    .catch((error) => console.error('[email] worker gagal', error instanceof Error ? error.message : error))
    .finally(() => {
      workerRun = null;
    });
}

/** Worker berjalan di proses API; timer tidak menahan proses dan antrean tetap persisten bila restart. */
export function startEmailWorker(): void {
  if (workerTimer) return;
  workerTimer = setInterval(emailWorkerTick, workerIntervalMs());
  workerTimer.unref();
  emailWorkerTick();
}

export async function stopEmailWorker(): Promise<void> {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = null;
  if (workerRun) await workerRun;
}
