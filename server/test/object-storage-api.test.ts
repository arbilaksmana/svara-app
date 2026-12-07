import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { after, before, test } from 'node:test';
import { Client } from 'pg';
import { closeTestDatabase, databaseUrl, resetTestDatabase } from './test-db.ts';
import { startFakeS3, type FakeS3Server } from './fake-s3.ts';

/**
 * Uji HTTP end-to-end driver s3: API berjalan sebagai proses anak dengan STORAGE_DRIVER=s3
 * melawan server S3 tiruan in-process. Cakupan: unggah bukti wali, unduh/pratinjau, otorisasi,
 * pembersihan berkas yatim, dan dokumen privasi organisasi. Driver local diuji suite lama.
 */
const PORT = 3194;
const BASE = `http://127.0.0.1:${PORT}/api/v1`;
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/Q842iQAAAABJRU5ErkJggg==',
  'base64',
);
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'latin1');

let server: ChildProcess | undefined;
let fake: FakeS3Server;
let stopping = false;

interface Result {
  status: number;
  json: Record<string, unknown> | null;
  text: string;
  bytes: Uint8Array;
  headers: Headers;
}

async function call(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    rawBody?: Buffer;
    rawContentType?: string;
    cookie?: string;
  } = {},
): Promise<Result> {
  const headers = new Headers({ 'X-Svara-Client': 'web', Accept: 'application/json' });
  if (options.cookie) headers.set('Cookie', options.cookie);
  let body: string | undefined;
  if (options.rawBody !== undefined) {
    headers.set('Content-Type', options.rawContentType ?? 'application/octet-stream');
  } else if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }
  const response = await fetch(`${BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.rawBody !== undefined ? new Uint8Array(options.rawBody) : body,
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text, bytes, headers: response.headers };
}

function data<T = Record<string, unknown>>(result: Result): T {
  assert.equal(result.status < 400, true, result.text);
  return (result.json as { data: T }).data;
}

async function login(email: string): Promise<string> {
  const result = await call('/auth/login', { method: 'POST', body: { email, password: 'SvaraDemo123!' } });
  assert.equal(result.status, 200, `login ${email}: ${result.text}`);
  return (result.headers.get('set-cookie') ?? '').split(';')[0]!;
}

function errorCode(result: Result): string {
  const code = result.json && typeof result.json.code === 'string' ? result.json.code : undefined;
  assert.ok(code, `respons tanpa kode galat: ${result.text}`);
  return code;
}

async function waitForServer(child: ChildProcess): Promise<void> {
  let ready!: () => void;
  const signal = new Promise<void>((resolveSignal) => {
    ready = resolveSignal;
  });
  let output = '';
  const onData = (chunk: unknown) => {
    output += String(chunk);
    if (output.includes('Svara berjalan')) ready();
  };
  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);
  child.once('exit', (code) => {
    if (!stopping) throw new Error(`server uji berhenti (kode ${code}): ${output}`);
  });
  await signal;
}

before(async () => {
  await resetTestDatabase();
  fake = await startFakeS3('svara-api-s3-test');
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      DATABASE_URL: databaseUrl,
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: fake.url,
      S3_REGION: 'auto',
      S3_BUCKET: fake.bucket,
      S3_ACCESS_KEY_ID: 'uji-access-key',
      S3_SECRET_ACCESS_KEY: 'uji-secret-key',
      S3_FORCE_PATH_STYLE: 'true',
      COOKIE_SECURE: '0',
      ENABLE_HSTS: '0',
      NODE_ENV: 'test',
      SEED_DEMO: '1',
      SEED_PASSWORD: 'SvaraDemo123!',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForServer(server);
});

after(async () => {
  stopping = true;
  server?.kill();
  await fake.close();
  await closeTestDatabase();
});

async function freshGuardianToken(label: string): Promise<string> {
  const creator = await login('creator.a@svara.local');
  const created = await call('/surveys/s_demo1/invitations', {
    method: 'POST',
    cookie: creator,
    body: { label, expires_at: '2027-01-01' },
  });
  return data<{ token: string }>(created).token;
}

async function consentVersionFor(token: string): Promise<string> {
  return data<{ consent_version: string }>(await call(`/public/surveys/${token}`)).consent_version;
}

function consentBody(version: string): Record<string, unknown> {
  return {
    version_id: version,
    respondent_click: true,
    eligibility: true,
    guardian_evidence_file: PNG_BYTES.toString('base64'),
    guardian_evidence_mime: 'image/png',
    guardian_evidence_name: 'surat-wali.png',
  };
}

test('driver s3: unggah bukti wali menulis objek bucket dan unduhan ber-sesi mengalirkan byte identik', async () => {
  const token = await freshGuardianToken('Bukti wali s3');
  const version = await consentVersionFor(token);
  const created = await call(`/public/surveys/${token}/consent`, { method: 'POST', body: consentBody(version) });
  assert.equal(created.status, 201, created.text);
  const consent = data<{ consent_id: string; guardian_evidence_status: string }>(created);
  assert.equal(consent.guardian_evidence_status, 'self_attested');

  const key = `guardian-evidence/${consent.consent_id}.bin`;
  const object = fake.objects.get(key);
  assert.ok(object, 'objek bukti harus ada di bucket');
  assert.deepEqual(object.body, PNG_BYTES, 'byte di bucket identik dengan unggahan');
  assert.equal(object.contentType, 'image/png');

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const row = await client.query<{ guardian_evidence_file: string; guardian_evidence_size: number }>(
      'SELECT guardian_evidence_file, guardian_evidence_size FROM consent_records WHERE id = $1',
      [consent.consent_id],
    );
    assert.equal(row.rows[0]?.guardian_evidence_file, 'surat-wali.png');
    assert.equal(row.rows[0]?.guardian_evidence_size, PNG_BYTES.length);
  } finally {
    await client.end();
  }

  const orgAdmin = await login('orgadmin@svara.local');
  const download = await call(`/org/guardian-evidence/${consent.consent_id}/file`, { cookie: orgAdmin });
  assert.equal(download.status, 200, download.text);
  assert.equal(download.headers.get('content-type'), 'image/png');
  assert.match(download.headers.get('content-disposition') ?? '', /attachment|inline/);
  assert.equal(Buffer.compare(Buffer.from(download.bytes), PNG_BYTES), 0, 'unduhan identik dengan unggahan');
});

test('driver s3: otorisasi unduhan bukti tetap persis — anonim 401, peran lain 403, organisasi lain 404', async () => {
  const token = await freshGuardianToken('Bukti wali otorisasi s3');
  const version = await consentVersionFor(token);
  const created = await call(`/public/surveys/${token}/consent`, { method: 'POST', body: consentBody(version) });
  assert.equal(created.status, 201, created.text);
  const consentId = data<{ consent_id: string }>(created).consent_id;

  assert.equal((await call(`/org/guardian-evidence/${consentId}/file`)).status, 401);
  const creator = await login('creator.a@svara.local');
  const forbidden = await call(`/org/guardian-evidence/${consentId}/file`, { cookie: creator });
  assert.equal(forbidden.status, 403);
  assert.equal(errorCode(forbidden), 'forbidden_role');

  // Lintas organisasi (404, bukan 403) diuji pada suite local api.test.ts SEC-04(c); lapisan
  // otorisasi berjalan sebelum adapter sehingga perilakunya tidak bergantung driver.
  const orgAdmin = await login('orgadmin@svara.local');
  const missing = await call('/org/guardian-evidence/c_tidakada123/file', { cookie: orgAdmin });
  assert.equal(missing.status, 404);
});

test('driver s3: kegagalan transaksi consent tidak meninggalkan objek yatim di bucket', async () => {
  const token = await freshGuardianToken('Bukti wali yatim s3');
  const before = new Set(fake.objects.keys());
  const stale = Buffer.from('v_versi_tidak_cocok', 'utf8').toString('base64url');
  const failed = await call(`/public/surveys/${token}/consent`, { method: 'POST', body: consentBody(stale) });
  assert.equal(failed.status, 409, failed.text);
  assert.equal(errorCode(failed), 'notice_changed');
  const leaked = [...fake.objects.keys()].filter((key) => !before.has(key));
  assert.deepEqual(leaked, [], 'tidak boleh ada objek baru di bucket setelah kegagalan');
});

test('driver s3: unggah, unduh, dan publik dokumen privasi organisasi mengalir lewat API dengan byte identik', async () => {
  const orgAdmin = await login('orgadmin@svara.local');
  const upload = await call('/org/privacy/file?file_name=kebijakan-s3.pdf', {
    method: 'PUT',
    cookie: orgAdmin,
    rawBody: PDF_BYTES,
    rawContentType: 'application/pdf',
  });
  assert.equal(upload.status, 201, upload.text);

  const keys = [...fake.objects.keys()].filter((key) => key.startsWith('org-privacy/org_smk/'));
  assert.equal(keys.length, 1, 'satu objek versi dokumen di bucket');
  assert.deepEqual(fake.objects.get(keys[0]!)?.body, PDF_BYTES);
  assert.equal(fake.objects.get(keys[0]!)?.contentType, 'application/pdf');

  const download = await call('/org/privacy/file', { cookie: orgAdmin });
  assert.equal(download.status, 200, download.text);
  assert.equal(download.headers.get('content-type'), 'application/pdf');
  assert.match(download.headers.get('content-disposition') ?? '', /attachment/);
  assert.equal(Buffer.compare(Buffer.from(download.bytes), PDF_BYTES), 0);

  const publicDownload = await call('/public/org-privacy/org_smk/file');
  assert.equal(publicDownload.status, 200, publicDownload.text);
  assert.equal(Buffer.compare(Buffer.from(publicDownload.bytes), PDF_BYTES), 0);
});
