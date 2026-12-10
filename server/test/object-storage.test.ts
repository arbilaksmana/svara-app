import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { createObjectStorage, storageConfigurationProblem } from '../storage.ts';
import { databaseUrl } from './test-db.ts';
import { startFakeS3, type FakeS3Server } from './fake-s3.ts';

const cleanup: Array<() => Promise<void>> = [];

after(async () => {
  for (const clean of cleanup.splice(0)) await clean();
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'svara-object-storage-test-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function bufferOf(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function s3Env(fake: FakeS3Server): NodeJS.ProcessEnv {
  return {
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: fake.url,
    S3_REGION: 'auto',
    S3_BUCKET: fake.bucket,
    S3_ACCESS_KEY_ID: 'test-access-key',
    S3_SECRET_ACCESS_KEY: 'test-secret-key',
    S3_FORCE_PATH_STYLE: 'true',
  };
}

test('konfigurasi storage: local default valid dan driver tidak dikenal ditolak', () => {
  assert.equal(storageConfigurationProblem({}), null);
  assert.equal(storageConfigurationProblem({ STORAGE_DRIVER: 'local' }), null);
  assert.match(storageConfigurationProblem({ STORAGE_DRIVER: 'ldap' }) ?? '', /STORAGE_DRIVER/);
});

test('konfigurasi storage produksi: s3 tanpa konfigurasi lengkap gagal tanpa membocorkan rahasia', () => {
  const secret = 'rahasia-sangat-rahasia';
  const problem = storageConfigurationProblem({
    NODE_ENV: 'production',
    STORAGE_DRIVER: 's3',
    S3_ACCESS_KEY_ID: 'akses-rahasia',
    S3_SECRET_ACCESS_KEY: secret,
  });
  assert.ok(problem, 'konfigurasi s3 parsial harus ditolak');
  for (const name of ['S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET']) assert.match(problem, new RegExp(name));
  assert.doesNotMatch(problem, new RegExp(secret));
  assert.doesNotMatch(problem, /akses-rahasia/);

  assert.equal(storageConfigurationProblem({
    NODE_ENV: 'production',
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: 'https://objects.example.invalid',
    S3_REGION: 'auto',
    S3_BUCKET: 'private-bucket',
    S3_ACCESS_KEY_ID: 'akses',
    S3_SECRET_ACCESS_KEY: 'secret',
    S3_FORCE_PATH_STYLE: 'true',
  }), null);
  assert.match(storageConfigurationProblem({
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: 'https://user:pass@objects.example.invalid',
    S3_REGION: 'auto',
    S3_BUCKET: 'private-bucket',
    S3_ACCESS_KEY_ID: 'akses',
    S3_SECRET_ACCESS_KEY: 'secret',
  }) ?? '', /S3_ENDPOINT/);
  assert.match(storageConfigurationProblem({
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: 'https://objects.example.invalid',
    S3_REGION: 'auto',
    S3_BUCKET: 'private-bucket',
    S3_ACCESS_KEY_ID: 'akses',
    S3_SECRET_ACCESS_KEY: 'secret',
    S3_FORCE_PATH_STYLE: 'kadang',
  }) ?? '', /S3_FORCE_PATH_STYLE/);
});

test('startup API dengan STORAGE_DRIVER=s3 produksi yang tidak lengkap berhenti tanpa mencetak rahasia', async () => {
  const secret = 'secret-yang-tidak-boleh-tampil';
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: databaseUrl,
      STORAGE_DRIVER: 's3',
      S3_ACCESS_KEY_ID: 'access-yang-tidak-boleh-tampil',
      S3_SECRET_ACCESS_KEY: secret,
      SEED_DEMO: '0',
      // Variabel wajib produksi lain dipenuhi agar kegagalan yang diuji benar-benar berasal dari konfigurasi S3.
      BETTER_AUTH_SECRET: `ci-${randomBytes(24).toString('hex')}`,
      APP_ORIGIN: 'https://api.example.org',
      PUBLIC_LINK_TOKEN_KEY: randomBytes(32).toString('base64'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += String(chunk); });
  child.stderr.on('data', (chunk) => { output += String(chunk); });
  const killer = setTimeout(() => child.kill(), 8000);
  const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
  clearTimeout(killer);
  assert.notEqual(code, 0, `server harus gagal start: ${output}`);
  assert.match(output, /S3_ENDPOINT/);
  assert.match(output, /S3_REGION/);
  assert.match(output, /S3_BUCKET/);
  assert.doesNotMatch(output, new RegExp(secret));
  assert.doesNotMatch(output, /access-yang-tidak-boleh-tampil/);
});

test('driver local mempertahankan put/get(stream)/delete/exists dan menolak traversal', async () => {
  const root = await tempDir();
  const storage = createObjectStorage({
    STORAGE_DRIVER: 'local',
    GUARDIAN_EVIDENCE_DIR: join(root, 'guardian'),
    ORG_PRIVACY_DIR: join(root, 'privacy'),
  });
  const key = 'guardian-evidence/c_lokal123.bin';
  await storage.put(key, Buffer.from('bukti-lokal'), { contentType: 'image/png' });
  assert.equal(await storage.exists(key), true);
  assert.deepEqual(await readFile(join(root, 'guardian', 'c_lokal123.bin')), Buffer.from('bukti-lokal'));

  const object = await storage.get(key);
  assert.ok(object);
  assert.equal(object.size, Buffer.byteLength('bukti-lokal'));
  assert.deepEqual(await bufferOf(object.body), Buffer.from('bukti-lokal'));

  await storage.delete(key);
  assert.equal(await storage.exists(key), false);
  assert.equal(await storage.get(key), null);
  await assert.rejects(() => storage.exists('guardian-evidence/../c_luar.bin'), /path|key|traversal/i);
});

test('driver s3 mendukung put/get(stream)/delete/exists dan create-once ke server S3-compatible', async () => {
  const fake = await startFakeS3();
  cleanup.push(fake.close);
  const storage = createObjectStorage(s3Env(fake));
  const key = 'org-privacy/org_uji/opd_abcd1234.pdf';
  const pdf = Buffer.from('%PDF-1.4\nbody\n%%EOF\n', 'latin1');

  await storage.put(key, pdf, { contentType: 'application/pdf', overwrite: false });
  assert.deepEqual(fake.objects.get(key)?.body, pdf);
  await assert.rejects(
    () => storage.put(key, Buffer.from('timpa'), { contentType: 'application/pdf', overwrite: false }),
    /Precondition|412|precondition/i,
    'overwrite=false tidak boleh menimpa objek lama',
  );
  assert.deepEqual(fake.objects.get(key)?.body, pdf);

  assert.equal(await storage.exists(key), true);
  const object = await storage.get(key);
  assert.ok(object);
  assert.equal(object.size, pdf.length);
  assert.equal(object.contentType, 'application/pdf');
  assert.deepEqual(await bufferOf(object.body), pdf);

  await storage.delete(key);
  assert.equal(await storage.exists(key), false);
  assert.equal(await storage.get(key), null);
});

test('migrasi local ke s3 idempoten, melaporkan jumlah, dan tidak menghapus sumber', async () => {
  const root = await tempDir();
  const guardianDir = join(root, 'guardian');
  const privacyDir = join(root, 'privacy');
  await mkdir(guardianDir, { recursive: true });
  await mkdir(join(privacyDir, 'org_uji'), { recursive: true });
  const evidence = Buffer.from('evidence-lama');
  const pdf = Buffer.from('%PDF-1.4\nlama\n%%EOF\n', 'latin1');
  await writeFile(join(guardianDir, 'c_lama123.bin'), evidence);
  await writeFile(join(privacyDir, 'org_uji', 'opd_lama123.pdf'), pdf);

  const fake = await startFakeS3('svara-migration-test');
  cleanup.push(fake.close);
  const env = {
    ...s3Env(fake),
    GUARDIAN_EVIDENCE_DIR: guardianDir,
    ORG_PRIVACY_DIR: privacyDir,
  };
  const { migrateLocalStorageToS3 } = await import('../scripts/storage-migrate.ts');
  const first = await migrateLocalStorageToS3(env);
  assert.deepEqual(first, { copied: 2, skipped: 0, failed: 0, bytes: evidence.length + pdf.length });
  assert.deepEqual(fake.objects.get('guardian-evidence/c_lama123.bin')?.body, evidence);
  assert.deepEqual(fake.objects.get('org-privacy/org_uji/opd_lama123.pdf')?.body, pdf);

  const second = await migrateLocalStorageToS3(env);
  assert.deepEqual(second, { copied: 0, skipped: 2, failed: 0, bytes: 0 });
  assert.deepEqual(await readFile(join(guardianDir, 'c_lama123.bin')), evidence, 'sumber bukti tidak dihapus');
  assert.deepEqual(await readFile(join(privacyDir, 'org_uji', 'opd_lama123.pdf')), pdf, 'sumber privasi tidak dihapus');
});
