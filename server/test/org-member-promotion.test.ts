import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, lockTestDatabase, resetTestDatabase } from './test-db.ts';

// Impor dinamis: test-db.ts wajib menetapkan DATABASE_URL sebelum app/db dimuat.
const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { get, run } = await import('../db.ts');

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

async function api(
  path: string,
  options: { method?: string; cookie?: string; body?: unknown } = {},
): Promise<{ status: number; json: Record<string, unknown> | null; text: string }> {
  const headers: Record<string, string> = { 'X-Svara-Client': 'web', Accept: 'application/json' };
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

async function promoteMember(cookie: string, id: string) {
  return api(`/org/members/${encodeURIComponent(id)}/promote`, { method: 'POST', cookie });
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

test('penolakan promosi member: creator, organisasi lain, non-creator, suspended, dan akun tidak dikenal', async () => {
  const orgAdmin = await login('orgadmin@svara.local');
  const creator = await login('creator.a@svara.local');

  const byCreator = await promoteMember(creator, 'u_petugas');
  assert.equal(byCreator.status, 403);
  assert.equal(byCreator.json?.code, 'forbidden_role');

  const crossOrg = await promoteMember(orgAdmin, 'u_creator_b');
  assert.equal(crossOrg.status, 404, 'anggota organisasi lain tidak boleh terlihat');

  const nonCreator = await promoteMember(orgAdmin, 'u_orgadmin');
  assert.equal(nonCreator.status, 403);
  assert.equal(nonCreator.json?.code, 'forbidden_member_role');

  await run("UPDATE accounts SET status = 'suspended' WHERE id = 'u_petugas'");
  const suspended = await promoteMember(orgAdmin, 'u_petugas');
  assert.equal(suspended.status, 409);
  assert.equal(suspended.json?.code, 'invalid_member_status');
  await run("UPDATE accounts SET status = 'active' WHERE id = 'u_petugas'");

  const missing = await promoteMember(orgAdmin, 'u_tidak_ada');
  assert.equal(missing.status, 404);

  const unchanged = await get<{ role: string; status: string; organization_id: string | null }>(
    'SELECT role, status, organization_id FROM accounts WHERE id = ?',
    'u_petugas',
  );
  assert.deepEqual(unchanged, { role: 'creator', status: 'active', organization_id: 'org_smk' });
});

test('promosi creator menjadi org_admin berlaku pada sesi berikutnya dan survei individual tetap miliknya', async () => {
  const orgAdmin = await login('orgadmin@svara.local');
  const creator = await login('creator.a@svara.local');

  const beforeOrgMembers = await api('/org/members', { cookie: creator });
  assert.equal(beforeOrgMembers.status, 403, 'creator belum memiliki akses admin organisasi sebelum promosi');

  const individualCreated = await api('/surveys', {
    method: 'POST',
    cookie: creator,
    body: { title: 'Survei individual sebelum promosi', owner_scope: 'individual' },
  });
  assert.equal(individualCreated.status, 201, individualCreated.text);
  const individualId = (individualCreated.json as { data: { survey: { id: string } } }).data.survey.id;

  const promoted = await promoteMember(orgAdmin, 'u_creator_a');
  assert.equal(promoted.status, 200, promoted.text);
  const promotedMember = (promoted.json as {
    data: { member: { id: string; role: string; status: string; email: string; display_name: string } };
  }).data.member;
  assert.equal(promotedMember.id, 'u_creator_a');
  assert.equal(promotedMember.role, 'org_admin');
  assert.equal(promotedMember.status, 'active');
  assert.equal(promotedMember.email, 'creator.a@svara.local');
  assert.equal(promotedMember.display_name, 'Andi Pratama');

  const account = await get<{ role: string; status: string; organization_id: string | null }>(
    'SELECT role, status, organization_id FROM accounts WHERE id = ?',
    'u_creator_a',
  );
  assert.deepEqual(account, { role: 'org_admin', status: 'active', organization_id: 'org_smk' });

  const afterOrgMembers = await api('/org/members', { cookie: creator });
  assert.equal(afterOrgMembers.status, 200, 'sesi lama membaca role baru pada permintaan berikutnya');

  // Daftar org_admin main berlingkup organisasi saja (accessibleSurveys); survei individual
  // tetap milik dan dapat dikelola pemiliknya lewat detail, bukan lewat daftar organisasi.
  const surveys = await api('/surveys', { cookie: creator });
  assert.equal(surveys.status, 200);
  const visible = (surveys.json as { data: Array<{ id: string }> }).data.map((survey) => survey.id);
  assert.ok(visible.includes('s_demo1'), 'survei organisasi tetap terlihat setelah promosi');

  const individualDetail = await api(`/surveys/${individualId}`, { cookie: creator });
  assert.equal(individualDetail.status, 200, 'survei individual tetap dapat dikelola pemiliknya');

  const createAfterPromotion = await api('/surveys', {
    method: 'POST',
    cookie: creator,
    body: { title: 'Survei baru setelah promosi', owner_scope: 'individual' },
  });
  assert.equal(createAfterPromotion.status, 403, 'org_admin tidak lagi membuat survei baru sebagai creator');
  assert.equal(createAfterPromotion.json?.code, 'forbidden_role');

  const again = await promoteMember(orgAdmin, 'u_creator_a');
  assert.equal(again.status, 403, 'promosi tidak idempoten sebagai aksi creator-only');
  assert.equal(again.json?.code, 'forbidden_member_role');

  const audit = await get<{ action: string; object: string; outcome: string; organization_id: string | null }>(
    `SELECT action, object, outcome, organization_id FROM audit_logs
      WHERE action = 'Promosikan anggota organisasi' AND object = 'u_creator_a'
      ORDER BY at DESC LIMIT 1`,
  );
  assert.deepEqual(audit, {
    action: 'Promosikan anggota organisasi',
    object: 'u_creator_a',
    outcome: 'berhasil',
    organization_id: 'org_smk',
  });
});