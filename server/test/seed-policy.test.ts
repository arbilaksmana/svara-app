import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { accountCount, closeTestDatabase, databaseUrl, resetTestDatabase } from './test-db.ts';
import { demoSeedEnabled, demoSeedPassword } from '../seed-policy.ts';
import { placeholderSecretsProblem } from '../placeholder-secrets.ts';

const ROOT = resolve('.');
const INDEX = join(ROOT, 'server', 'index.ts');
const SEED = join(ROOT, 'server', 'seed.ts');
const BOOTSTRAP = join(ROOT, 'server', 'scripts', 'bootstrap-admin.ts');

beforeEach(async () => {
  await resetTestDatabase();
});

test.after(async () => {
  await closeTestDatabase();
});

function run(script: string, env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, ['--import', 'tsx', script], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl, ...env },
    encoding: 'utf8',
    timeout: 30_000,
  });
}

function waitForServer(child: ChildProcess): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  let output = '';
  const onData = (chunk: unknown) => {
    output += String(chunk);
    if (output.includes('Svara berjalan')) resolve();
  };
  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);
  child.once('exit', (code) => reject(new Error(`server berhenti (kode ${code}): ${output}`)));
  return promise;
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

test('seed demo hanya aktif dengan SEED_DEMO=1 dan ditolak di production', () => {
  assert.equal(demoSeedEnabled({ NODE_ENV: 'test' }), false);
  assert.equal(demoSeedEnabled({ NODE_ENV: 'test', SEED_DEMO: '0' }), false);
  assert.equal(demoSeedEnabled({ NODE_ENV: 'test', SEED_DEMO: '1' }), true);
  assert.throws(() => demoSeedEnabled({ NODE_ENV: 'test', SEED_DEMO: 'true' }), /SEED_DEMO/);
  assert.throws(() => demoSeedEnabled({ NODE_ENV: 'production', SEED_DEMO: '1' }), /production/);
});

test('L-07: nilai contoh .env.example ditolak saat API start', () => {
  assert.equal(placeholderSecretsProblem({ INTEGRATION_TOKEN: 'ubah-token-integrasi-lokal' }), null, 'INTEGRATION_TOKEN warisan diabaikan sejak SEC-12');
  assert.match(placeholderSecretsProblem({ SEED_PASSWORD: ' ubah-sandi-seed-lokal ' }) ?? '', /SEED_PASSWORD/);
  assert.equal(placeholderSecretsProblem({ INTEGRATION_TOKEN: 'tok-acak', SEED_PASSWORD: 'sandi-acak' }), null);
  assert.equal(placeholderSecretsProblem({ INTEGRATION_TOKEN: '', SEED_PASSWORD: undefined }), null);
  const result = run(INDEX, {
    NODE_ENV: 'test',
    PORT: '3197',
    INTEGRATION_TOKEN: 'ubah-token-integrasi-lokal',
    SEED_PASSWORD: 'ubah-sandi-seed-lokal',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SEED_PASSWORD masih berisi nilai contoh/);
  assert.doesNotMatch(result.stderr, /INTEGRATION_TOKEN masih berisi nilai contoh/);
});

test('CLI seed menolak berjalan tanpa SEED_DEMO=1', async () => {
  const result = run(SEED, { NODE_ENV: 'test', SEED_DEMO: '0' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SEED_DEMO=1/);
  assert.equal(await accountCount(), 0);
});

test('F4: seed tanpa SEED_PASSWORD berhenti dengan pesan jelas sebelum menyentuh data', async () => {
  for (const kosong of [undefined, '', '   ']) assert.throws(() => demoSeedPassword({ SEED_PASSWORD: kosong }), /SEED_PASSWORD wajib diisi/);
  assert.throws(() => demoSeedPassword({ SEED_PASSWORD: 'ubah-sandi-seed-lokal' }), /nilai contoh/);
  assert.equal(demoSeedPassword({ SEED_PASSWORD: 'TestPassword123!' }), 'TestPassword123!');

  const awal = run(SEED, { NODE_ENV: 'test', SEED_DEMO: '1', SEED_PASSWORD: 'TestPassword123!' });
  assert.equal(awal.status, 0, awal.stderr);
  const reset = spawnSync(process.execPath, ['--import', 'tsx', SEED, '--reset'], {
    cwd: ROOT,
    // String kosong, bukan unset: `.env` lokal tidak boleh mengisi balik variabel ini.
    env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: 'test', SEED_DEMO: '1', SEED_PASSWORD: '' },
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.notEqual(reset.status, 0);
  assert.match(reset.stderr, /\[seed\] SEED_PASSWORD wajib diisi/);
  assert.equal(await accountCount(), 7, 'reset yang ditolak tidak boleh menghapus data');

  const api = run(INDEX, { NODE_ENV: 'test', SEED_DEMO: '1', SEED_PASSWORD: '', PORT: '3196' });
  assert.notEqual(api.status, 0);
  assert.match(api.stderr, /SEED_PASSWORD wajib diisi/);
});

test('CLI seed memuat data demo saat diaktifkan eksplisit', async () => {
  const result = run(SEED, { NODE_ENV: 'test', SEED_DEMO: '1', SEED_PASSWORD: 'TestPassword123!' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await accountCount(), 7, 'seed demo termasuk akun org_admin dan personal sintetis');
});

test('server start tanpa SEED_DEMO tidak membuat akun demo', { timeout: 20_000 }, async () => {
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: 'test', PORT: '3198' };
  delete env.SEED_DEMO;
  const child = spawn(process.execPath, ['--import', 'tsx', INDEX], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await waitForServer(child);
    assert.equal(await accountCount(), 0);
  } finally {
    await stopServer(child);
  }
});

test('server menolak SEED_DEMO=1 di production', () => {
  const result = run(INDEX, { NODE_ENV: 'production', SEED_DEMO: '1', PORT: '3199' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SEED_DEMO=1 ditolak/);
});

test('bootstrap admin membuat super_admin sekali tanpa menimpa akun', async () => {
  const env = {
    NODE_ENV: 'test',
    BOOTSTRAP_ADMIN_EMAIL: 'root@example.org',
    BOOTSTRAP_ADMIN_NAME: 'Root Operator',
    BOOTSTRAP_ADMIN_PASSWORD: 'StrongPass123!',
  };
  const first = run(BOOTSTRAP, env);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /super_admin dibuat/);
  assert.equal(await accountCount(), 1);

  const second = run(BOOTSTRAP, env);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /sudah ada/);
  assert.equal(await accountCount(), 1);
});

test('bootstrap admin menolak kata sandi lemah', () => {
  const result = run(BOOTSTRAP, {
    NODE_ENV: 'test',
    BOOTSTRAP_ADMIN_EMAIL: 'root@example.org',
    BOOTSTRAP_ADMIN_PASSWORD: 'pendek',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /12-256 karakter/);
});
