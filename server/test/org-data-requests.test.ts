import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';

// Impor dinamis: test-db.ts wajib menetapkan DATABASE_URL sebelum app/db dimuat.
const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { all } = await import('../db.ts');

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

async function submitRequest(body: Record<string, unknown>): Promise<{ status: number; id?: string }> {
  const response = await fetch(`${base}/data-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as { data?: { id?: string } };
  return { status: response.status, id: payload.data?.id };
}

async function orgRequests(cookie: string): Promise<Response> {
  return fetch(`${base}/org/data-requests`, { headers: { Cookie: cookie, 'X-Svara-Client': 'web' } });
}

async function patchRequest(cookie: string, id: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${base}/org/data-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Svara-Client': 'web' },
    body: JSON.stringify(body),
  });
}

interface RequestRow {
  id: string;
  type: string;
  status: string;
  organization_id: string | null;
  response_channel?: string | null;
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

test('permintaan dengan organization_id valid tertaut ke organisasi dan tampil di antrean org_admin', async () => {
  const submitted = await submitRequest({ type: 'access', contact: 'pemohon@contoh.id', organization_id: 'org_smk' });
  assert.equal(submitted.status, 201);
  assert.ok(submitted.id);
  const cookie = await login('orgadmin@svara.local');
  const list = await orgRequests(cookie);
  assert.equal(list.status, 200);
  const { data } = (await list.json()) as { data: RequestRow[] };
  const row = data.find((entry) => entry.id === submitted.id);
  assert.ok(row, 'permintaan tertaut wajib tampil di antrean organisasinya');
  assert.equal(row.organization_id, 'org_smk');
  assert.equal(row.status, 'pending');
});

test('organization_id tidak dikenal dibuang ke platform-level dan tidak tampil di antrean organisasi mana pun', async () => {
  const submitted = await submitRequest({ type: 'access', contact: 'anon@contoh.id', organization_id: 'org_fiktif' });
  assert.equal(submitted.status, 201, 'permintaan responden tidak boleh ditolak karena konteks tidak dikenal');
  const cookie = await login('orgadmin@svara.local');
  const list = await orgRequests(cookie);
  const { data } = (await list.json()) as { data: RequestRow[] };
  assert.ok(!data.some((entry) => entry.id === submitted.id), 'permintaan platform-level bukan milik organisasi');
});

test('permintaan milik organisasi lain tidak tampil dan tidak dapat ditindaklanjuti (404, bukan bocor)', async () => {
  const submitted = await submitRequest({ type: 'deletion', contact: 'warga@contoh.id', organization_id: 'org_perpus' });
  assert.equal(submitted.status, 201);
  const cookie = await login('orgadmin@svara.local');
  const list = await orgRequests(cookie);
  const { data } = (await list.json()) as { data: RequestRow[] };
  assert.ok(!data.some((entry) => entry.id === submitted.id), 'permintaan org_perpus tidak boleh masuk lingkup org_smk');
  const patch = await patchRequest(cookie, submitted.id!, { status: 'in_progress', outcome_note: '' });
  assert.equal(patch.status, 404, 'menindaklanjuti permintaan organisasi lain terbaca tidak ditemukan');
});

test('status handled wajib mencatat kanal balasan; dengan kanal, jejak balasan tersimpan', async () => {
  const submitted = await submitRequest({ type: 'correction', contact: 'siswa@contoh.id', organization_id: 'org_smk' });
  assert.equal(submitted.status, 201);
  const cookie = await login('orgadmin@svara.local');

  const withoutChannel = await patchRequest(cookie, submitted.id!, { status: 'handled', outcome_note: 'selesai' });
  assert.equal(withoutChannel.status, 422);
  const payload = (await withoutChannel.json()) as { code?: string };
  assert.equal(payload.code, 'response_evidence_required');

  const withChannel = await patchRequest(cookie, submitted.id!, {
    status: 'handled',
    outcome_note: 'Salinan data dikirim.',
    response_channel: 'email',
  });
  assert.equal(withChannel.status, 200, await withChannel.clone().text());
  const list = await orgRequests(cookie);
  const { data } = (await list.json()) as { data: RequestRow[] };
  const row = data.find((entry) => entry.id === submitted.id);
  assert.equal(row?.status, 'handled');
  assert.equal(row?.response_channel, 'email');
});

test('penolakan lewat org_admin juga mengantrekan email pemberitahuan ke pemohon', async () => {
  const cookie = await login('orgadmin@svara.local');
  const recipient = `org-ditolak-${Date.now()}@contoh.id`;
  const submitted = await submitRequest({ type: 'deletion', contact: recipient, organization_id: 'org_smk' });
  assert.equal(submitted.status, 201);
  const patched = await patchRequest(cookie, submitted.id!, { status: 'rejected', outcome_note: 'Data masih dalam masa retensi.' });
  assert.equal(patched.status, 200, await patched.clone().text());
  const row = ((await patched.json()) as { data: { status: string; rejection_notified?: boolean } }).data;
  assert.equal(row.status, 'rejected');
  assert.equal(row.rejection_notified, true, 'kontak email harus diberi tahu');
  const outbox = await all<{ kind: string; recipient_email: string; text_body: string }>(
    'SELECT kind, recipient_email, text_body FROM email_outbox WHERE kind = ? AND recipient_email = ?',
    'data_request_rejected',
    recipient,
  );
  assert.equal(outbox.length, 1, 'org_admin menolak = satu email pemberitahuan');
  assert.match(outbox[0]!.text_body, /Data masih dalam masa retensi/);

  // Kontak non-email: status tetap ditolak, pemberitahuan dicatat gagal di audit.
  const byPhone = await submitRequest({ type: 'access', contact: `0812-${Date.now() % 10000}`, organization_id: 'org_smk' });
  assert.equal(byPhone.status, 201);
  const phonePatch = await patchRequest(cookie, byPhone.id!, { status: 'rejected', outcome_note: 'Tidak dapat diverifikasi.' });
  assert.equal(phonePatch.status, 200, await phonePatch.clone().text());
  assert.equal(((await phonePatch.json()) as { data: { rejection_notified?: boolean } }).data.rejection_notified, false);
  const audits = await all<{ metadata: string | null }>(
    "SELECT metadata FROM audit_logs WHERE action = 'Pemberitahuan permintaan data tidak terkirim' AND object = ?",
    byPhone.id!,
  );
  assert.equal(audits.length, 1);
  assert.match(audits[0]!.metadata ?? '', /contact_not_email/);
});

test('hitungan pending terlingkup organisasi dan bergerak mengikuti tindak lanjut', async () => {
  const cookie = await login('orgadmin@svara.local');
  const counts = async () => {
    const response = await fetch(`${base}/org/pending-counts`, { headers: { Cookie: cookie, 'X-Svara-Client': 'web' } });
    assert.equal(response.status, 200);
    return ((await response.json()) as { data: { evidencePending: number; dataRequestsPending: number } }).data;
  };
  const beforeCounts = await counts();
  const submitted = await submitRequest({ type: 'access', contact: 'hitung@contoh.id', organization_id: 'org_smk' });
  assert.equal(submitted.status, 201);
  const afterSubmit = await counts();
  assert.equal(afterSubmit.dataRequestsPending, beforeCounts.dataRequestsPending + 1, 'permintaan baru menambah hitungan pending');
  const patch = await patchRequest(cookie, submitted.id!, { status: 'in_progress', outcome_note: '' });
  assert.equal(patch.status, 200);
  const afterHandle = await counts();
  assert.equal(afterHandle.dataRequestsPending, beforeCounts.dataRequestsPending, 'status di luar pending mengurangi hitungan');
  // Lingkup: permintaan org_perpus tidak ikut menghitung walaupun berstatus pending.
  const foreign = await submitRequest({ type: 'access', contact: 'asing@contoh.id', organization_id: 'org_perpus' });
  assert.equal(foreign.status, 201);
  const afterForeign = await counts();
  assert.equal(afterForeign.dataRequestsPending, beforeCounts.dataRequestsPending, 'permintaan organisasi lain tidak masuk hitungan');
});


test('audit tindak lanjut atomic-safe: memuat status/kanal tetapi bukan kontak atau catatan pemohon', async () => {
  const secretContact = 'rahasia.pemohon@contoh.id';
  const secretNote = 'catatan identitas yang tidak boleh masuk audit';
  const submitted = await submitRequest({ type: 'access', contact: secretContact, note: secretNote, organization_id: 'org_smk' });
  assert.equal(submitted.status, 201);
  const cookie = await login('orgadmin@svara.local');
  const patch = await patchRequest(cookie, submitted.id!, {
    status: 'handled',
    outcome_note: 'Sudah dibalas melalui email.',
    response_channel: 'email',
  });
  assert.equal(patch.status, 200, await patch.clone().text());
  const audits = await all<{ metadata: string | null }>(
    "SELECT metadata FROM audit_logs WHERE action = 'Tangani permintaan data' AND object = ? ORDER BY at DESC, id DESC",
    submitted.id!,
  );
  assert.equal(audits.length, 1, 'satu tindak lanjut sukses = satu jejak audit');
  const metadata = audits[0]?.metadata ?? '';
  assert.match(metadata, /handled/);
  assert.match(metadata, /email/);
  assert.ok(!metadata.includes(secretContact), 'contact pemohon tidak masuk metadata audit');
  assert.doesNotMatch(metadata, /catatan identitas/u);
});

test('peran selain org_admin dan anonim ditolak', async () => {
  const anon = await orgRequests('');
  assert.equal(anon.status, 401);
  const creatorCookie = await login('creator.a@svara.local');
  const asCreator = await orgRequests(creatorCookie);
  assert.equal(asCreator.status, 403, 'creator bukan pengendali; antrean permintaan data milik org_admin');
});
