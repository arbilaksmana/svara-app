/* eslint-disable @typescript-eslint/no-explicit-any -- respons uji sengaja dinamis mengikuti amplop API. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { Client } from 'pg';
import { closeTestDatabase, databaseUrl, resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';
process.env.EXPORT_FILES_DIR = 'server/test/.tmp-account-deletion-files';

const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');

let server: Server | undefined;
let base = '';

interface Result {
  status: number;
  json: any;
  text: string;
  headers: Headers;
}

async function req(path: string, options: { method?: string; body?: unknown; cookie?: string; idempotencyKey?: string } = {}): Promise<Result> {
  const hasBody = options.body !== undefined;
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? (hasBody ? 'POST' : 'GET'),
    headers: {
      Accept: 'application/json',
      'X-Svara-Client': 'web',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
      ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
    },
    body: hasBody ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

function data<T>(result: Result): T {
  assert.ok(result.status < 400, result.text);
  return result.json.data as T;
}

async function sql<T = any>(query: string, params: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query(query, params);
    return result.rows as T[];
  } finally {
    await client.end();
  }
}

async function scalar<T = any>(query: string, params: unknown[] = []): Promise<T | undefined> {
  return (await sql<T>(query, params))[0];
}

async function login(email: string): Promise<string> {
  const result = await req('/auth/login', { body: { email, password: 'SvaraDemo123!' } });
  assert.equal(result.status, 200, result.text);
  return (result.headers.get('set-cookie') ?? '').split(';')[0]!;
}

async function createPublishedSurvey(cookie: string, title: string, ownerScope: 'individual' | 'organization'): Promise<{ surveyId: string; token: string }> {
  const created = await req('/surveys', { cookie, body: { title, owner_scope: ownerScope } });
  assert.equal(created.status, 201, created.text);
  const survey = data<any>(created).survey;
  const saved = await req(`/surveys/${survey.id}`, {
    cookie,
    method: 'PUT',
    body: {
      title,
      purpose: 'Menguji penghapusan akun',
      object_label: 'Responden',
      instructions: 'Isi dengan jujur.',
      questions: [{
        code: 'Q01',
        type: 'short_text',
        required: true,
        section: 'Bagian 1',
        section_key: 'sec_main',
        label: 'Tanggapan',
        hint: null,
        group_code: null,
        dimension_code: null,
        direction: null,
        options: [],
      }],
    },
  });
  assert.equal(saved.status, 200, saved.text);
  const published = await req(`/surveys/${survey.id}/publish`, { cookie, method: 'POST' });
  assert.equal(published.status, 200, published.text);
  return { surveyId: survey.id, token: published.json.data.publicLink.token };
}

async function submitOne(token: string, email: string, answer: string, key: string): Promise<void> {
  const intro = data<any>(await req(`/public/surveys/${token}`));
  const consent = await req(`/public/surveys/${token}/consent`, {
    body: { version_id: intro.consent_version, respondent_click: true, eligibility: true },
  });
  assert.equal(consent.status, 201, consent.text);
  const respondentCookie = (consent.headers.get('set-cookie') ?? '').split(';')[0]!;
  const submitted = await req(`/public/surveys/${token}/responses`, {
    cookie: respondentCookie,
    idempotencyKey: key,
    body: {
      consent_id: consent.json.data.consent_id,
      respondent_email: email,
      respondent_name: 'Peserta Uji',
      answers: [{ question_code: 'Q01', text: answer }],
    },
  });
  assert.equal(submitted.status, 201, submitted.text);
}

async function processEmails(): Promise<Array<{ subject: string; text: string; html: string }>> {
  const sent: Array<{ subject: string; text: string; html: string }> = [];
  const { processEmailOutbox } = await import('../email-queue.ts');
  await processEmailOutbox({
    sender: {
      mode: 'smtp',
      async send(message) {
        sent.push(message);
        return { mode: 'smtp', messageId: `test-${sent.length}` };
      },
      close() {},
    },
  });
  return sent;
}

function deletionTokenFrom(text: string): string {
  const match = /\/akun\/hapus\/konfirmasi\?token=([A-Za-z0-9_-]+)/u.exec(text);
  assert.ok(match, `tautan konfirmasi hapus akun tidak ditemukan: ${text}`);
  return match[1]!;
}

function downloadLinkFrom(text: string): { id: string; token: string } {
  const match = /\/api\/v1\/export-artifacts\/([A-Za-z0-9_-]+)\/download\?token=([A-Za-z0-9_-]+)/u.exec(text);
  assert.ok(match, `tautan unduh artifact tidak ditemukan: ${text}`);
  return { id: match[1]!, token: match[2]! };
}

async function createDeletionRequest(cookie: string, mode: 'delete_now' | 'export_first'): Promise<Result> {
  return req('/account/deletion/request', {
    cookie,
    body: { mode, current_password: 'SvaraDemo123!' },
  });
}

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

after(async () => {
  if (server) {
    const closed = Promise.withResolvers<void>();
    server.close((error) => error ? closed.reject(error) : closed.resolve());
    server.closeAllConnections();
    await closed.promise;
  }
  await closeTestDatabase();
});

test('super admin tidak dapat menghapus akun dari layanan mandiri', async () => {
  const cookie = await login('admin@svara.local');
  const summary = data<any>(await req('/account/deletion/summary', { cookie }));
  assert.equal(summary.can_delete, false);
  assert.equal(summary.reason, 'super_admin');

  const attempted = await createDeletionRequest(cookie, 'delete_now');
  assert.equal(attempted.status, 403, attempted.text);
  assert.equal(attempted.json.code, 'super_admin_delete_forbidden');
  const request = await scalar<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM account_deletion_requests WHERE account_id = $1',
    ['u_admin'],
  );
  assert.equal(request?.count, 0);
});

test('survei organisasi tanpa admin pengganti menolak, lalu dialihkan saat admin lain tersedia', async () => {
  // Hanya kreator yang boleh membuat survei; kepemilikan organisasi dipindahkan ke org_admin
  // untuk menguji jalur realokasi saat akun org_admin dihapus.
  const creatorCookie = await login('creator.a@svara.local');
  const survey = await createPublishedSurvey(creatorCookie, 'Survei organisasi untuk hapus akun', 'organization');
  await sql("UPDATE surveys SET owner_id = 'u_orgadmin' WHERE id = $1", [survey.surveyId]);
  const cookie = await login('orgadmin@svara.local');

  const blockedSummary = data<any>(await req('/account/deletion/summary', { cookie }));
  assert.equal(blockedSummary.organization_surveys, 1);
  assert.equal(blockedSummary.can_delete, false);
  assert.equal(blockedSummary.blockers[0].organization_id, 'org_smk');

  const blocked = await createDeletionRequest(cookie, 'delete_now');
  assert.equal(blocked.status, 409, blocked.text);
  assert.equal(blocked.json.code, 'account_deletion_blocked');
  assert.equal(blocked.json.details.blockers[0].organization_id, 'org_smk');

  await sql("UPDATE accounts SET role = 'org_admin' WHERE id = 'u_creator_a'");

  const requested = await createDeletionRequest(cookie, 'delete_now');
  assert.equal(requested.status, 202, requested.text);
  assert.equal(requested.json.data.email_masked, 'o***@svara.local');
  assert.equal(requested.json.data.mode, 'delete_now');

  const sent = await processEmails();
  const deletionMail = sent.find((message) => message.subject === 'Konfirmasi penghapusan akun Svara');
  assert.ok(deletionMail, 'email konfirmasi hapus akun harus terkirim');
  const token = deletionTokenFrom(deletionMail.text);

  const preview = data<any>(await req(`/account/deletion/confirm?token=${encodeURIComponent(token)}`));
  assert.equal(preview.email_masked, 'o***@svara.local');

  const confirmed = data<any>(await req('/account/deletion/confirm', { body: { token } }));
  assert.equal(confirmed.surveys_reassigned, 1);
  assert.equal(confirmed.surveys_deleted, 0);
  assert.equal(confirmed.export_artifacts, 0);

  const reassigned = await scalar<{ owner_id: string }>('SELECT owner_id FROM surveys WHERE id = $1', [survey.surveyId]);
  assert.equal(reassigned?.owner_id, 'u_creator_a', 'survei organisasi harus dialihkan ke admin aktif lain');
  const account = await scalar<{ count: number }>("SELECT COUNT(*)::int AS count FROM accounts WHERE id = 'u_orgadmin'");
  assert.equal(account?.count, 0);
  const event = await scalar<{ metadata: string }>(
    "SELECT metadata FROM audit_logs WHERE action = 'Hapus akun' AND actor = 'sistem' ORDER BY at DESC LIMIT 1",
  );
  assert.ok(event, 'peristiwa hapus akun harus tercatat');
  const metadata = JSON.parse(event.metadata) as { surveys_reassigned: number };
  assert.equal(metadata.surveys_reassigned, 1);
});

test('hapus akun individu: token sekali pakai, ekspor bertahan, dan data pribadi hilang', async () => {
  const cookie = await login('personal@svara.local');
  const survey = await createPublishedSurvey(cookie, 'Survei individu untuk hapus akun', 'individual');
  await submitOne(survey.token, 'responden-hapus@example.test', 'Jawaban yang harus diekspor.', 'account-delete-submit-01');

  const initial = data<any>(await req('/account/deletion/summary', { cookie }));
  assert.equal(initial.individual_surveys, 1);
  assert.equal(initial.organization_surveys, 0);
  assert.equal(initial.responses, 1);
  assert.equal(initial.can_delete, true);

  const first = await createDeletionRequest(cookie, 'export_first');
  assert.equal(first.status, 202, first.text);
  const firstRequest = await scalar<{ id: string; status: string; token_hash: string; token_ciphertext: string }>(
    'SELECT id, status, token_hash, token_ciphertext FROM account_deletion_requests WHERE id = $1',
    [first.json.data.request_id],
  );
  assert.ok(firstRequest);
  assert.equal(firstRequest.status, 'pending');
  assert.match(firstRequest.token_ciphertext, /^v1:/u);

  const firstMail = (await processEmails()).find((message) => message.subject === 'Konfirmasi penghapusan akun Svara');
  assert.ok(firstMail, 'email permintaan pertama harus terkirim');
  const firstToken = deletionTokenFrom(firstMail.text);
  assert.notEqual(firstRequest.token_hash, firstToken, 'token mentah tidak boleh disimpan');
  assert.equal(Object.values(firstRequest).includes(firstToken), false, 'tidak ada kolom request yang memuat token mentah');

  const queued = await scalar<{ text_body: string; html_body: string }>(
    `SELECT text_body, html_body FROM email_outbox WHERE account_deletion_request_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [firstRequest.id],
  );
  // Email pertama sudah terkirim; antrean baru hanya boleh memuat placeholder URL.
  assert.equal(queued?.text_body.includes(firstToken) ?? false, false);
  assert.equal(queued?.html_body.includes(firstToken) ?? false, false);

  const preview = data<any>(await req(`/account/deletion/confirm?token=${encodeURIComponent(firstToken)}`));
  assert.equal(preview.email_masked, 'p***@svara.local');
  assert.equal(preview.mode, 'export_first');

  const second = await createDeletionRequest(cookie, 'delete_now');
  assert.equal(second.status, 202, second.text);
  const cancelled = await scalar<{ status: string }>(
    'SELECT status FROM account_deletion_requests WHERE id = $1',
    [firstRequest.id],
  );
  assert.equal(cancelled?.status, 'cancelled');

  const stale = await req(`/account/deletion/confirm?token=${encodeURIComponent(firstToken)}`);
  assert.equal(stale.status, 404, stale.text);
  assert.equal(stale.json.code, 'deletion_request_invalid');

  const secondMail = (await processEmails()).find((message) => message.subject === 'Konfirmasi penghapusan akun Svara');
  assert.ok(secondMail, 'email permintaan kedua harus terkirim');
  const secondToken = deletionTokenFrom(secondMail.text);

  await sql("UPDATE account_deletion_requests SET expires_at = '2000-01-01T00:00:00Z' WHERE id = $1", [second.json.data.request_id]);
  const expired = await req(`/account/deletion/confirm?token=${encodeURIComponent(secondToken)}`);
  assert.equal(expired.status, 404, expired.text);

  const { cleanupExpiredAccountDeletionRequests } = await import('../account-deletion.ts');
  const cleaned = await cleanupExpiredAccountDeletionRequests();
  assert.ok(cleaned.requests >= 1, 'permintaan kedaluwarsa harus dibersihkan');
  assert.ok(cleaned.emails >= 1, 'email permintaan kedaluwarsa harus dibersihkan');

  const third = await createDeletionRequest(cookie, 'export_first');
  assert.equal(third.status, 202, third.text);
  const thirdToken = deletionTokenFrom(
    (await processEmails()).find((message) => message.subject === 'Konfirmasi penghapusan akun Svara')!.text,
  );

  const piiMetadata = {
    ringkasan: 'Raka Pradana memakai personal@svara.local untuk survei s_scrub',
    bersarang: {
      nama: 'Raka Pradana',
      kontak: 'email personal@svara.local',
      survei: 's_scrub',
    },
    daftar: ['personal@svara.local; Raka Pradana', 'konteks-tetap'],
    jumlah: 7,
  };
  const nonJsonMetadata = 'bukan-json personal@svara.local Raka Pradana';
  const neutralMetadata = '  {"survei":"s_scrub","jumlah":7}  ';
  await sql(
    `INSERT INTO audit_logs (id, actor, action, object, outcome, at, metadata, account_id, organization_id)
     VALUES
       ('audit_scrub_pii', 'u_personal', 'Uji', 'akun', 'berhasil', '2026-11-01T00:00:00.000Z', $1, 'u_personal', NULL),
       ('audit_scrub_nonjson', 'u_personal', 'Uji', 'akun', 'berhasil', '2026-11-01T00:00:01.000Z', $2, 'u_personal', NULL),
       ('audit_scrub_neutral', 'u_personal', 'Uji', 'akun', 'berhasil', '2026-11-01T00:00:02.000Z', $3, 'u_personal', NULL)`,
    [JSON.stringify(piiMetadata), nonJsonMetadata, neutralMetadata],
  );

  const confirmed = data<any>(await req('/account/deletion/confirm', { body: { token: thirdToken } }));
  assert.equal(confirmed.surveys_deleted, 1);
  assert.equal(confirmed.responses_deleted, 1);
  assert.equal(confirmed.export_artifacts, 1);

  const exportMail = (await processEmails()).find((message) => message.subject.startsWith('Salinan data sebelum penghapusan akun:'));
  assert.ok(exportMail, 'email ekspor sebelum hapus harus terkirim');
  assert.equal(exportMail.text.includes('Jawaban yang harus diekspor.'), false, 'email ekspor tidak boleh memuat isi jawaban');
  const download = downloadLinkFrom(exportMail.text);

  const artifact = await scalar<{
    token_hash: string;
    token_ciphertext: string;
    storage_key: string;
    purpose: string;
    deletion_request_id: string;
    created_at: string;
    expires_at: string;
  }>(
    'SELECT token_hash, token_ciphertext, storage_key, purpose, deletion_request_id, created_at, expires_at FROM export_artifacts WHERE id = $1',
    [download.id],
  );
  assert.ok(artifact, 'artifact ekspor harus bertahan setelah akun dihapus');
  assert.equal(artifact.purpose, 'account_deletion');
  assert.equal(artifact.deletion_request_id, third.json.data.request_id);
  assert.notEqual(artifact.token_hash, download.token);
  assert.match(artifact.storage_key, /^export-files\//u);
  const ttlMs = Date.parse(artifact.expires_at) - Date.parse(artifact.created_at);
  assert.ok(ttlMs >= 29 * 24 * 60 * 60 * 1000, 'artifact hapus akun harus berlaku sekitar 30 hari');

  const downloaded = await req(`/export-artifacts/${download.id}/download?token=${encodeURIComponent(download.token)}`);
  assert.equal(downloaded.status, 200, downloaded.text);
  assert.ok(downloaded.text.includes('responden-hapus@example.test'), downloaded.text);
  assert.ok(downloaded.text.includes('Jawaban yang harus diekspor.'), downloaded.text);

  const account = await scalar<{ count: number }>("SELECT COUNT(*)::int AS count FROM accounts WHERE id = 'u_personal'");
  assert.equal(account?.count, 0);
  const surveys = await scalar<{ count: number }>("SELECT COUNT(*)::int AS count FROM surveys WHERE owner_id = 'u_personal'");
  assert.equal(surveys?.count, 0);
  const responses = await scalar<{ count: number }>('SELECT COUNT(*)::int AS count FROM responses WHERE survey_id = $1', [survey.surveyId]);
  assert.equal(responses?.count, 0);
  const respondents = await scalar<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM respondents WHERE email = 'responden-hapus@example.test'",
  );
  assert.equal(respondents?.count, 0);
  const sessions = await scalar<{ count: number }>("SELECT COUNT(*)::int AS count FROM session WHERE user_id = 'u_personal'");
  assert.equal(sessions?.count, 0);
  const grants = await scalar<{ count: number }>("SELECT COUNT(*)::int AS count FROM access_grants WHERE account_id = 'u_personal'");
  assert.equal(grants?.count, 0);
  const verification = await scalar<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM verification WHERE lower(identifier) = 'personal@svara.local'",
  );
  assert.equal(verification?.count, 0);
  const retainedAudit = await scalar<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM audit_logs WHERE account_id = 'u_personal' OR actor = 'u_personal'",
  );
  assert.equal(retainedAudit?.count, 0, 'baris audit tidak boleh lagi menunjuk akun yang dihapus');
  const anonymized = await scalar<{ count: number }>("SELECT COUNT(*)::int AS count FROM audit_logs WHERE actor = 'akun-dihapus'");
  assert.ok((anonymized?.count ?? 0) > 0, 'aktor audit harus dianonimkan');

  const scrubbed = await scalar<{ metadata: string }>("SELECT metadata FROM audit_logs WHERE id = 'audit_scrub_pii'");
  assert.ok(scrubbed, 'baris audit ber-PII harus tetap ada');
  const scrubbedMetadata = JSON.parse(scrubbed.metadata) as {
    ringkasan: string;
    bersarang: { nama: string; kontak: string; survei: string };
    daftar: string[];
    jumlah: number;
  };
  assert.deepEqual(scrubbedMetadata, {
    ringkasan: '[dihapus] memakai [dihapus] untuk survei s_scrub',
    bersarang: { nama: '[dihapus]', kontak: 'email [dihapus]', survei: 's_scrub' },
    daftar: ['[dihapus]; [dihapus]', 'konteks-tetap'],
    jumlah: 7,
  }, 'semua substring email/nama diganti tanpa merusak konteks non-PII');
  assert.equal((await scalar<{ metadata: string }>("SELECT metadata FROM audit_logs WHERE id = 'audit_scrub_nonjson'"))?.metadata, nonJsonMetadata,
    'metadata non-JSON dibiarkan utuh');
  assert.equal((await scalar<{ metadata: string }>("SELECT metadata FROM audit_logs WHERE id = 'audit_scrub_neutral'"))?.metadata, neutralMetadata,
    'metadata JSON tanpa PII tidak ditulis ulang');

  const relogin = await req('/auth/login', { body: { email: 'personal@svara.local', password: 'SvaraDemo123!' } });
  assert.equal(relogin.status, 401, relogin.text);
});
