import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { mkdtemp, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { app } from '../app.ts';
import { closePool, get } from '../db.ts';
import { seedDemoIfEmpty } from '../seed-data.ts';
import { orgPrivacyPath } from '../org-privacy.ts';
import { resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';
process.env.ORG_PRIVACY_DIR = await mkdtemp(join(tmpdir(), 'svara-org-privacy-test-'));

let server: Server;
let origin: string;

function pdf(size: number): Buffer {
  const body = Buffer.alloc(size, 65);
  Buffer.from('%PDF-1.4' + String.fromCharCode(10)).copy(body, 0);
  Buffer.from('%%EOF').copy(body, size - 5);
  return body;
}

async function request(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
  const binary = Buffer.isBuffer(body);
  const response = await fetch(`${origin}/api/v1${path}`, {
    method,
    headers: { 'X-Svara-Client': 'web', ...(binary ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : binary ? new Uint8Array(body) : JSON.stringify(body),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const json = (() => { try { return JSON.parse(bytes.toString('utf8')) as { code?: string; error?: string; data?: any } } catch { return {} as never } })();
  return { status: response.status, json, bytes, headers: response.headers };
}

async function login(): Promise<string> {
  const response = await request('/auth/login', 'POST', { email: 'orgadmin@svara.local', password: 'SvaraDemo123!' });
  assert.equal(response.status, 200, JSON.stringify(response.json));
  return response.headers.get('set-cookie')!.split(';')[0]!;
}

before(async () => {
  await resetTestDatabase();
  assert.equal(await seedDemoIfEmpty(), true);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  origin = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  server.close();
  await once(server, 'close');
  await closePool();
  await rm(process.env.ORG_PRIVACY_DIR!, { recursive: true, force: true });
});

test('dokumen privasi organisasi: raw PDF, versi/hash, kontak scoped, dan file hilang eksplisit', async () => {
  const cookie = await login();
  const wrong = await request('/org/privacy/file', 'PUT', pdf(256), { Cookie: cookie, 'Content-Type': 'text/plain' });
  assert.equal(wrong.status, 422);

  const smallPdf = pdf(2048);
  const small = await request('/org/privacy/file?file_name=kebijakan.pdf', 'PUT', smallPdf, { Cookie: cookie, 'Content-Type': 'application/pdf' });
  assert.equal(small.status, 201, JSON.stringify(small.json));
  const first = small.json.data!.profile.privacy_document;
  assert.equal(first.version, 1);
  assert.equal(first.kind, 'file');
  assert.equal(first.file_available, true);
  assert.match(first.sha256, /^[a-f0-9]{64}$/);

  const largePdf = pdf(1024 * 1024 + 128);
  const large = await request('/org/privacy/file?file_name=besar.pdf', 'PUT', largePdf, { Cookie: cookie, 'Content-Type': 'application/pdf' });
  assert.equal(large.status, 201, 'PDF >1 MB tidak boleh terkena batas JSON 512 KB');
  const active = large.json.data!.profile.privacy_document;
  assert.equal(active.version, 2);
  assert.notEqual(active.sha256, first.sha256, 'unggahan baru adalah versi/hash baru');

  const download = await request('/org/privacy/file', 'GET', undefined, { Cookie: cookie });
  assert.equal(download.status, 200);
  assert.deepEqual(download.bytes, largePdf);

  const org = await get<{ data_request_contact: string | null }>('SELECT data_request_contact FROM organizations WHERE id = ?', 'org_smk');
  const meta = await request('/public/org-privacy/org_smk');
  assert.equal(meta.status, 200);
  assert.equal(meta.json.data!.data_request_contact, org!.data_request_contact, 'kontak harus milik organisasi ini');
  assert.equal(meta.json.data!.version, 2);
  assert.equal(meta.json.data!.file_available, true);

  await unlink(orgPrivacyPath('org_smk', active.id));
  const missing = await request('/public/org-privacy/org_smk/file');
  assert.equal(missing.status, 404);
  assert.equal(missing.json.code, 'privacy_file_missing');
  const missingMeta = await request('/public/org-privacy/org_smk');
  assert.equal(missingMeta.json.data!.file_available, false);

  const text = await request('/org/privacy', 'PUT', { mode: 'text', text: 'Kebijakan privasi organisasi versi teks.' }, { Cookie: cookie });
  assert.equal(text.status, 200, JSON.stringify(text.json));
  assert.equal(text.json.data!.profile.privacy_document.version, 3);
  const publicText = await request('/public/org-privacy/org_smk');
  assert.equal(publicText.json.data!.type, 'text');
  assert.match(publicText.json.data!.text, /versi teks/);

  const rows = await get<{ c: number }>('SELECT COUNT(*)::int AS c FROM organization_privacy_documents WHERE organization_id = ?', 'org_smk');
  assert.equal(rows!.c, 3, 'versi dokumen lama tidak ditimpa');
});

test('versi notice baru immutable, langsung aktif, dan selector profil dapat menyimpan versi katalog', async () => {
  const cookie = await login();
  const body = {
    purpose: 'Tujuan baru', data_categories: 'Data baru', module15_usage: 'Modul baru',
    retention_text: 'Retensi baru', recipients: 'Penerima baru', contact: 'privacy@smk.example',
    rights: 'Hak baru', child_data_text: 'Anak baru', cross_border_text: 'Lintas negara baru',
  };
  const created = await request('/org/notices', 'POST', body, { Cookie: cookie });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const version = created.json.data!.notice.version;
  assert.equal(version, '1.3');

  const org = await get<{ notice_version: string }>('SELECT notice_version FROM organizations WHERE id = ?', 'org_smk');
  assert.equal(org!.notice_version, version, 'versi baru langsung aktif');

  const saved = await request('/org/profile', 'PUT', { notice_version: '1.2' }, { Cookie: cookie });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  const reread = await get<{ notice_version: string }>('SELECT notice_version FROM organizations WHERE id = ?', 'org_smk');
  assert.equal(reread!.notice_version, '1.2', 'pilihan selector versi katalog benar-benar tersimpan');
});
