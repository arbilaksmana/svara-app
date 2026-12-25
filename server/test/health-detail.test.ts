/** S-02: `/health` tetap ringan; `/health/detail` memeriksa database, storage, disk, dan antrean email di balik token. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';
import { startFakeS3 } from './fake-s3.ts';
import { recordQueries } from './query-log.ts';

const { app } = await import('../app.ts');
const { run } = await import('../db.ts');
const { healthTokenWarning, resetHealthCache } = await import('../health.ts');

const TOKEN = 'token-pemantauan-uji-0123456789abcdef';
const root = mkdtempSync(join(tmpdir(), 'svara-health-'));
const AREA_ENV = { GUARDIAN_EVIDENCE_DIR: 'bukti', ORG_PRIVACY_DIR: 'privasi', SURVEY_IMAGES_DIR: 'gambar', EXPORT_FILES_DIR: 'ekspor' };
let server: Server;
let base = '';

interface Detail { status: number; body: { code?: string; data?: { ok: boolean; checks: Record<string, string> } }; text: string }

async function detail(token: string | null = TOKEN): Promise<Detail> {
  const response = await fetch(`${base}/health/detail`, { headers: token === null ? {} : { Authorization: `Bearer ${token}` } });
  const text = await response.text();
  return { status: response.status, body: JSON.parse(text) as Detail['body'], text };
}

before(async () => {
  await resetTestDatabase();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

beforeEach(async () => {
  process.env.HEALTH_CHECK_TOKEN = TOKEN;
  process.env.HEALTH_DISK_MIN_FREE_PERCENT = '0';
  process.env.STORAGE_DRIVER = 'local';
  for (const [name, folder] of Object.entries(AREA_ENV)) process.env[name] = join(root, folder);
  await run('DELETE FROM email_outbox');
  resetHealthCache();
});

after(async () => {
  server.close();
  server.closeAllConnections();
  await closeTestDatabase();
  rmSync(root, { recursive: true, force: true });
});

async function email(id: string, status: string, ageMs: number): Promise<void> {
  const at = new Date(Date.now() - ageMs).toISOString();
  await run(
    `INSERT INTO email_outbox (id, kind, recipient_email, subject, text_body, html_body, status, next_attempt_at, created_at, updated_at)
     VALUES (?, 'generic', 'uji@example.org', 'Uji', 'isi', '<p>isi</p>', ?, ?, ?, ?)`,
    id, status, status === 'queued' ? at : null, at, at,
  );
}

test('tanpa token yang cocok jawabannya sama dengan alamat yang tidak ada dan tidak menjalankan pemeriksaan', async () => {
  const unknown = await fetch(`${base}/health/tidak-ada`);
  const expected = await unknown.text();
  const { queries } = await recordQueries(async () => {
    for (const token of [null, '', 'salah', `${TOKEN}x`]) {
      const result = await detail(token);
      assert.equal(result.status, unknown.status);
      assert.equal(result.text, expected);
    }
    process.env.HEALTH_CHECK_TOKEN = 'pendek';
    assert.equal((await detail('pendek')).status, unknown.status, 'token pendek dianggap tidak diisi');
    delete process.env.HEALTH_CHECK_TOKEN;
    assert.equal((await detail('')).status, unknown.status, 'fitur mati tanpa token');
  });
  assert.equal(JSON.stringify(queries).includes('email_outbox'), false);
  assert.match(healthTokenWarning({ HEALTH_CHECK_TOKEN: 'pendek' }) ?? '', /HEALTH_CHECK_TOKEN/);
  assert.doesNotMatch(healthTokenWarning({ HEALTH_CHECK_TOKEN: 'pendek' }) ?? '', /pendek;/);
  assert.equal(healthTokenWarning({}), null);
});

test('semua sehat: 200, hanya status per bagian, dan berkas uji dibersihkan', async () => {
  const result = await detail();
  assert.equal(result.status, 200, result.text);
  assert.deepEqual(result.body.data?.checks, { database: 'ok', storage: 'ok', disk: 'ok', email: 'ok' });
  for (const folder of Object.values(AREA_ENV)) assert.deepEqual(readdirSync(join(root, folder)), []);
});

test('hasil dipakai ulang sehingga banyak permintaan hanya satu kali menyentuh storage', async () => {
  const s3 = await startFakeS3();
  const puts: string[] = [];
  const set = s3.objects.set.bind(s3.objects);
  s3.objects.set = (key, value) => { puts.push(key); return set(key, value); };
  Object.assign(process.env, {
    STORAGE_DRIVER: 's3', S3_ENDPOINT: s3.url, S3_REGION: 'us-east-1', S3_BUCKET: s3.bucket,
    S3_ACCESS_KEY_ID: 'uji', S3_SECRET_ACCESS_KEY: 'uji-rahasia', S3_FORCE_PATH_STYLE: '1',
  });
  try {
    const results = await Promise.all(Array.from({ length: 20 }, () => detail()));
    for (const result of results) assert.equal(result.status, 200, result.text);
    assert.equal(puts.length, 1);
    assert.equal(s3.objects.size, 0, 'objek uji dihapus');
  } finally {
    await s3.close();
  }
  resetHealthCache();
  const down = await detail();
  assert.equal(down.status, 503);
  assert.equal(down.body.data?.checks.storage, 'gagal');
  assert.doesNotMatch(down.text, /127\.0\.0\.1|ECONN|bucket|uji-rahasia/i, 'detail galat tidak keluar ke respons');
});

test('storage tidak bisa ditulis atau disk hampir penuh: 503, sedangkan /health tetap 200', async () => {
  const file = join(root, 'bukan-direktori');
  writeFileSync(file, 'x');
  process.env.SURVEY_IMAGES_DIR = file;
  process.env.HEALTH_DISK_MIN_FREE_PERCENT = '100';
  const result = await detail();
  assert.equal(result.status, 503);
  assert.equal(result.body.code, 'unhealthy');
  assert.deepEqual(result.body.data?.checks, { database: 'ok', storage: 'gagal', disk: 'gagal', email: 'ok' });

  const light = await fetch(`${base}/health`);
  assert.equal(light.status, 200);
  assert.deepEqual(await light.json(), { data: { ok: true } });
});

test('antrean email: gagal berulang atau tertahan lebih dari satu jam dilaporkan, gangguan kecil tidak', async () => {
  const HOUR = 3_600_000;
  for (let index = 0; index < 4; index += 1) await email(`em_gagal_${index}`, 'failed', HOUR);
  await email('em_gagal_lama', 'failed', 25 * HOUR);
  await email('em_baru', 'queued', HOUR / 2);
  await email('em_terkirim', 'sent', 5 * HOUR);
  assert.equal((await detail()).body.data?.checks.email, 'ok');

  await email('em_gagal_5', 'failed', HOUR);
  resetHealthCache();
  assert.equal((await detail()).body.data?.checks.email, 'gagal');

  await run('DELETE FROM email_outbox');
  await email('em_tertahan', 'queued', 2 * HOUR);
  resetHealthCache();
  assert.equal((await detail()).body.data?.checks.email, 'gagal');
});
