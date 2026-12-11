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
process.env.EXPORT_FILES_DIR = 'server/test/.tmp-export-files';

const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');

let server: Server | undefined;
let base = '';
let cookie = '';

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

async function scalar<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query(sql, params);
    return result.rows[0] as T | undefined;
  } finally {
    await client.end();
  }
}

async function createPublishedSurvey(title: string, ownerScope: 'individual' | 'organization' = 'individual'): Promise<{ surveyId: string; token: string }> {
  const created = await req('/surveys', { cookie, body: { title, owner_scope: ownerScope } });
  assert.equal(created.status, 201, created.text);
  const survey = data<any>(created).survey;
  const saved = await req(`/surveys/${survey.id}`, {
    cookie,
    method: 'PUT',
    body: {
      title,
      purpose: 'Menguji artifact ekspor',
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

async function submitOne(token: string, email: string, key: string, text = 'Jawaban artifact.'): Promise<void> {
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
      answers: [{ question_code: 'Q01', text }],
    },
  });
  assert.equal(submitted.status, 201, submitted.text);
}

function downloadLinkFrom(text: string): { id: string; token: string; url: string } {
  const match = /(https?:\/\/\S+\/api\/v1\/export-artifacts\/([A-Za-z0-9_-]+)\/download\?token=([A-Za-z0-9_-]+))/u.exec(text);
  assert.ok(match, `tautan unduh tidak ditemukan dalam email: ${text}`);
  return { url: match[1]!, id: match[2]!, token: match[3]! };
}

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
  const login = await req('/auth/login', { body: { email: 'creator.a@svara.local', password: 'SvaraDemo123!' } });
  assert.equal(login.status, 200, login.text);
  cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]!;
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

test('ekspor survei individu membuat artifact bertoken dan email tautan aman', async () => {
  const survey = await createPublishedSurvey('Uji artifact individu');
  await submitOne(survey.token, 'artifact@example.test', 'artifact-submit-01');

  const exported = await req(`/surveys/${survey.surveyId}/export?recipient=Uji%20artifact&purpose=Verifikasi%20produk`, { cookie });
  assert.equal(exported.status, 200, exported.text);
  assert.equal(exported.headers.get('x-svara-export-email'), 'queued');

  const queuedMail = await scalar<{ recipient_email: string; subject: string; text_body: string; html_body: string; kind: string }>(
    `SELECT recipient_email, subject, text_body, html_body, kind FROM email_outbox
      WHERE recipient_email = 'creator.a@svara.local' AND subject ILIKE '%Tautan unduh ekspor%'
      ORDER BY created_at DESC LIMIT 1`,
  );
  assert.ok(queuedMail, 'email artifact harus diantrekan');
  assert.equal(queuedMail.kind, 'export_artifact');
  assert.equal(queuedMail.text_body.includes('artifact@example.test'), false, 'body email tidak boleh memuat data responden');
  assert.equal(queuedMail.text_body.includes('Jawaban artifact.'), false, 'body email tidak boleh memuat isi jawaban');
  assert.match(queuedMail.text_body, /\{\{EXPORT_ARTIFACT_URL\}\}/u, 'antrean hanya boleh memuat placeholder URL');

  const sentMessages: Array<{ subject: string; text: string; html: string }> = [];
  const { processEmailOutbox } = await import('../email-queue.ts');
  await processEmailOutbox({
    sender: {
      mode: 'smtp',
      async send(message) {
        sentMessages.push(message);
        return { mode: 'smtp', messageId: 'test-message' };
      },
      close() {},
    },
  });
  const sentMail = sentMessages.find((message) => message.subject === queuedMail.subject);
  assert.ok(sentMail, 'worker email harus mengirim artifact yang diantrekan');
  assert.equal(sentMail.text.includes('artifact@example.test'), false, 'email terkirim tidak boleh memuat data responden');
  assert.equal(sentMail.text.includes('Jawaban artifact.'), false, 'email terkirim tidak boleh memuat isi jawaban');
  const link = downloadLinkFrom(sentMail.text);
  assert.equal(queuedMail.text_body.includes(link.token), false, 'plaintext token tidak boleh disimpan di body antrean');
  assert.equal(queuedMail.html_body.includes(link.token), false, 'plaintext token tidak boleh disimpan di HTML antrean');

  const artifact = await scalar<{ token_hash: string; token_ciphertext: string; storage_key: string; survey_id: string; purpose: string; expires_at: string }>(
    'SELECT token_hash, token_ciphertext, storage_key, survey_id, purpose, expires_at FROM export_artifacts WHERE id = $1',
    [link.id],
  );
  assert.ok(artifact, 'metadata artifact harus ada');
  assert.equal(artifact.survey_id, survey.surveyId);
  assert.equal(artifact.purpose, 'survey_export');
  assert.match(artifact.storage_key, /^export-files\//u);
  assert.notEqual(artifact.token_hash, link.token, 'plaintext token tidak boleh disimpan');
  assert.equal(Object.values(artifact).includes(link.token), false, 'tidak ada kolom artifact yang memuat plaintext token');

  const wrong = await req(`/export-artifacts/${link.id}/download?token=token-salah`);
  assert.equal(wrong.status, 404, wrong.text);
  const correct = await req(`/export-artifacts/${link.id}/download?token=${encodeURIComponent(link.token)}`);
  assert.equal(correct.status, 200, correct.text);
  assert.match(correct.headers.get('content-type') ?? '', /text\/csv/u);
  assert.match(correct.headers.get('content-disposition') ?? '', /attachment; filename="hasil-/u);
  assert.equal(correct.headers.get('cache-control'), 'no-store');
  assert.equal(correct.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(correct.text.includes('artifact@example.test'), correct.text);
  assert.equal((correct.headers.get('content-disposition') ?? '').includes(artifact.storage_key), false);

  await scalar('UPDATE export_artifacts SET expires_at = $1 WHERE id = $2', ['2000-01-01T00:00:00Z', link.id]);
  const expired = await req(`/export-artifacts/${link.id}/download?token=${encodeURIComponent(link.token)}`);
  assert.equal(expired.status, 410, expired.text);
  assert.equal(expired.json.code, 'export_artifact_expired');

  const { cleanupExpiredExportArtifacts } = await import('../export-artifacts.ts');
  const cleaned = await cleanupExpiredExportArtifacts();
  assert.equal(cleaned.artifacts, 1);
  assert.equal(cleaned.filesFailed, 0);
  const remaining = await scalar<{ count: number }>('SELECT COUNT(*)::int AS count FROM export_artifacts WHERE id = $1', [link.id]);
  assert.equal(remaining?.count, 0);
});

test('ekspor survei organisasi tidak memakai jalur email artifact individu', async () => {
  const survey = await createPublishedSurvey('Uji artifact organisasi', 'organization');
  await submitOne(survey.token, 'org-artifact@example.test', 'artifact-submit-org');

  const exported = await req(`/surveys/${survey.surveyId}/export?recipient=Uji%20organisasi&purpose=Verifikasi%20produk`, { cookie });
  assert.equal(exported.status, 200, exported.text);
  assert.equal(exported.headers.get('x-svara-export-email'), 'not_applicable');

  const artifacts = await scalar<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM export_artifacts WHERE survey_id = $1',
    [survey.surveyId],
  );
  assert.equal(artifacts?.count, 0);
  const mail = await scalar<{ id: string }>(
    `SELECT id FROM email_outbox WHERE recipient_email = 'creator.a@svara.local' AND subject ILIKE '%Tautan unduh ekspor%' AND survey_id = $1`,
    [survey.surveyId],
  );
  assert.equal(mail, undefined);
});

test('artifact yang melewati batas ukuran email tidak dibuat, unduhan langsung tetap berhasil', async () => {
  const previous = process.env.EXPORT_ARTIFACT_MAX_BYTES;
  // Nilai di bawah batas minimum 64 KB akan dijepit, jadi batas diuji pada nilai minimum itu.
  process.env.EXPORT_ARTIFACT_MAX_BYTES = String(64 * 1024);
  try {
    const survey = await createPublishedSurvey('Uji artifact melebihi batas');
    const largeAnswer = 'x'.repeat(4500);
    for (let index = 0; index < 18; index += 1) {
      await submitOne(survey.token, `besar-${index}@example.test`, `artifact-besar-${index}`, largeAnswer);
    }
    const exported = await req(`/surveys/${survey.surveyId}/export?recipient=Uji%20batas&purpose=Verifikasi%20produk`, { cookie });
    assert.equal(exported.status, 200, exported.text);
    assert.ok(exported.text.length > 64 * 1024, 'CSV uji harus melewati batas artifact email');

    const artifacts = await scalar<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM export_artifacts WHERE survey_id = $1',
      [survey.surveyId],
    );
    assert.equal(artifacts?.count, 0, 'artifact tidak boleh dibuat saat melewati batas');
    const mail = await scalar<{ id: string }>(
      `SELECT id FROM email_outbox WHERE kind = 'export_artifact' AND survey_id = $1`,
      [survey.surveyId],
    );
    assert.equal(mail, undefined, 'email artifact tidak boleh diantrekan saat melewati batas');
  } finally {
    if (previous === undefined) delete process.env.EXPORT_ARTIFACT_MAX_BYTES;
    else process.env.EXPORT_ARTIFACT_MAX_BYTES = previous;
  }
});
