import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';

// Impor dinamis: test-db.ts wajib menetapkan DATABASE_URL sebelum app/db dimuat.
const { get, run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { app } = await import('../app.ts');

let server: Server | undefined;
let unlockTestDatabase: (() => Promise<void>) | undefined;
let base = '';

async function login(email: string): Promise<string> {
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify({ email, password: 'SvaraDemo123!' }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return (response.headers.get('set-cookie') ?? '').split(';')[0]!;
}

async function exportCsv(cookie: string): Promise<Response> {
  return fetch(`${base}/org/audit/export`, { headers: { Cookie: cookie, 'X-Svara-Client': 'web' } });
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.SEED_DEMO = '1';
  unlockTestDatabase = await lockTestDatabase();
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
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    server.close((error) => (error ? reject(error) : resolve()));
    await promise;
  }
  await closeTestDatabase();
  await unlockTestDatabase?.();
});

test('ekspor CSV terlingkup organisasi dengan header, redaksi kode undangan, dan baris data', async () => {
  const cookie = await login('orgadmin@svara.local');
  // Baris audit berkode undangan untuk membuktikan redaksi ekspor identik dengan tampilan UI.
  await run(
    `INSERT INTO audit_logs (id, actor, action, object, outcome, at, organization_id)
     VALUES ('log_export_code', 'Maya Kusuma', 'Cabut undangan', 'ORG-ABC123', 'berhasil', '2026-11-20T01:00:00Z', 'org_smk')`,
  );
  const response = await exportCsv(cookie);
  assert.equal(response.status, 200, await response.clone().text());
  assert.match(response.headers.get('content-type') ?? '', /text\/csv; charset=utf-8/);
  assert.match(response.headers.get('content-disposition') ?? '', /attachment; filename="log-audit-organisasi\.csv"/);
  const text = await response.text();
  const lines = text.trim().split(/\r?\n/);
  assert.ok(lines[0]!.includes('waktu') && lines[0]!.includes('aktor') && lines[0]!.includes('tindakan') && lines[0]!.includes('objek') && lines[0]!.includes('hasil'), 'header CSV Indonesia');
  assert.ok(text.includes('ORG-***'), 'kode undangan direduksi seperti tampilan UI');
  assert.ok(!text.includes('ORG-ABC123'), 'kode undangan utuh tidak boleh keluar lewat ekspor');
  assert.ok(text.includes('Cabut undangan'), 'baris audit organisasi ikut diekspor');

  // Ekspor kedua wajib memuat baris aksi ekspor pertama — membuktikan lingkup dan pencatatan.
  const second = await exportCsv(cookie);
  assert.equal(second.status, 200);
  const secondText = await second.text();
  assert.ok(secondText.includes('Ekspor log audit organisasi'), 'aksi ekspor pertama tercatat dalam CSV');
  const auditResponse = await fetch(`${base}/org/audit?limit=10`, { headers: { Cookie: cookie, 'X-Svara-Client': 'web' } });
  const { data } = (await auditResponse.json()) as { data: { rows: Array<{ action: string; metadata?: string | null }> } };
  const listedExport = data.rows.find((row) => row.action === 'Ekspor log audit organisasi');
  assert.ok(listedExport, 'ekspor tercatat di audit organisasi');
  assert.match(listedExport.metadata ?? '', /"rows":\d+/, 'endpoint daftar membawa metadata untuk detail UI');
  // Jumlah baris tetap diverifikasi langsung dari audit_logs sebagai patokan isi metadata.
  const exportAudit = await get<{ metadata: string | null }>(
    `SELECT metadata FROM audit_logs WHERE action = 'Ekspor log audit organisasi' ORDER BY at DESC LIMIT 1`,
  );
  assert.match(exportAudit?.metadata ?? '', /"rows":\d+/, 'audit ekspor memuat jumlah baris');
});

test('peran selain org_admin dan anonim ditolak', async () => {
  assert.equal((await exportCsv('')).status, 401);
  const creatorCookie = await login('creator.a@svara.local');
  assert.equal((await exportCsv(creatorCookie)).status, 403);
});