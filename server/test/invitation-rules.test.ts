import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { after, before, beforeEach, mock, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';
process.env.PUBLIC_LINK_TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');

// Pasang sebelum rute dimuat: setiap byte acak pembuat kode bisa dipaksa berulang untuk menguji tabrakan.
const realRandomBytes = crypto.randomBytes;
let repeatedCodeDraws = 0;
mock.method(crypto, 'randomBytes', ((size: number) => {
  const stack = new Error().stack ?? '';
  const drawsCode = [4, 9, 12].includes(size) && /invitation-codes|routes[\\/](surveys|integration|org)\.ts/.test(stack) && !/encryptLinkToken/.test(stack);
  if (drawsCode && repeatedCodeDraws > 0) {
    repeatedCodeDraws -= 1;
    return Buffer.alloc(size, 7);
  }
  return realRandomBytes(size);
}) as typeof crypto.randomBytes);
syncBuiltinESMExports();

const { app } = await import('../app.ts');
const { get, run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { resetRateLimits } = await import('../security.ts');

/** 12 huruf/angka tanpa I, L, O, U: 60 bit, dikelompokkan empat-empat agar mudah diketik di HP. */
const SURVEY_CODE = /^UND(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;
const ORGANIZATION_CODE = /^ORG(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;
const FUTURE_DATE = '2099-12-31';

let server: Server;
let base = '';
let creator = '';
let orgAdmin = '';
let superAdmin = '';
let serviceToken = '';
let participant = 0;

type Invitation = { id: string; code: string; status: string; expires_at: string | null; recipient_email?: string | null };
type Created = { invitation: Invitation; token: string; url: string };
type ServiceCreated = { assignment_id: string; invitation_id: string; code: string; url: string; expires_at: string | null };

async function request(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = { Cookie: creator }) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { Accept: 'application/json', 'X-Svara-Client': 'web', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, json: JSON.parse(text) as Record<string, unknown>, headers: response.headers };
}

async function data<T>(path: string, method = 'GET', body?: unknown, headers?: Record<string, string>): Promise<T> {
  const response = await request(path, method, body, headers);
  assert.ok(response.status < 400, `${method} ${path}: ${response.status} ${response.text}`);
  return response.json.data as T;
}

async function login(email: string): Promise<string> {
  const response = await request('/auth/login', 'POST', { email, password: 'SvaraDemo123!' }, {});
  assert.equal(response.status, 200, response.text);
  return response.headers.get('set-cookie')!.split(';')[0]!;
}

const service = () => ({ Authorization: `Bearer ${serviceToken}` });
const invite = (body: Record<string, unknown> = {}) => data<Created>('/surveys/s_demo1/invitations', 'POST', { label: 'Peserta', ...body });
const serviceInvite = (body: Record<string, unknown> = {}) =>
  data<ServiceCreated>('/integration/v1/surveys/s_demo1/invitations', 'POST', { participant_ref: `peserta-${participant += 1}`, label: 'Peserta', ...body }, service());
const organizationInvite = () => data<{ invitation: Invitation }>('/org/invitations', 'POST', undefined, { Cookie: orgAdmin });
const resolveCode = (code: string) => request('/public/invitations/resolve', 'POST', { code }, {});

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
  creator = await login('creator.a@svara.local');
  orgAdmin = await login('orgadmin@svara.local');
  superAdmin = await login('admin@svara.local');
  const issued = await data<{ token: string }>('/admin/integration/tokens', 'POST', { consumer: 'uji-kode', survey_id: 's_demo1' }, { Cookie: superAdmin });
  serviceToken = issued.token;
});

beforeEach(() => {
  resetRateLimits();
  repeatedCodeDraws = 0;
});

after(async () => {
  mock.restoreAll();
  syncBuiltinESMExports();
  const closed = Promise.withResolvers<void>();
  server.close((error) => (error ? closed.reject(error) : closed.resolve()));
  await closed.promise;
  await closeTestDatabase();
});

test('KODE-01: semua pembuat kode memakai 60 bit tanpa huruf yang mirip angka', async () => {
  const created = await invite();
  const reissued = await data<Created>(`/invitations/${created.invitation.id}/reissue`, 'POST');
  const fromService = await serviceInvite();
  const reissuedByService = await data<ServiceCreated>(`/integration/v1/assignments/${fromService.assignment_id}/invitations`, 'POST', {}, service());
  const forOrganization = await organizationInvite();

  for (const code of [created.invitation.code, reissued.invitation.code, fromService.code, reissuedByService.code]) assert.match(code, SURVEY_CODE);
  assert.match(forOrganization.invitation.code, ORGANIZATION_CODE);
});

test('KODE-02: kode baru diterima dalam bentuk yang wajar diketik di HP', async () => {
  const { invitation, url } = await invite();
  const body = invitation.code.slice(4);
  const typed = [
    invitation.code,
    invitation.code.toLowerCase(),
    invitation.code.replaceAll('-', ' '),
    invitation.code.replaceAll('-', ''),
    ` ${body} `,
    invitation.code.replaceAll('0', 'O').replaceAll('1', 'l'),
    invitation.code.replaceAll('-', '–'),
  ];
  for (const code of typed) {
    const opened = await resolveCode(code);
    assert.equal(opened.status, 200, `${code}: ${opened.text}`);
    assert.deepEqual(opened.json.data, { url });
  }
  const wrong = await resolveCode(`${invitation.code.slice(0, -1)}${invitation.code.endsWith('A') ? 'B' : 'A'}`);
  assert.equal(wrong.status, 404);
});

test('KODE-03: kode lama yang sudah dibagikan tetap membuka undangannya', async () => {
  const { invitation, url } = await invite();
  for (const [code, ...alsoTyped] of [['UND-7F4A91C2', 'und 7f4a91c2', '7F4A91C2'], ['UND-01-LAMA'], ['UND-KODEOLIL']]) {
    await run('UPDATE invitations SET code = ? WHERE id = ?', code, invitation.id);
    for (const typed of [code!, code!.toLowerCase(), ...alsoTyped]) {
      const opened = await resolveCode(typed);
      assert.equal(opened.status, 200, `${typed}: ${opened.text}`);
      assert.deepEqual(opened.json.data, { url });
    }
  }
});

test('KODE-04: kode yang bertabrakan dicoba ulang di setiap pembuat kode', async () => {
  const target = await invite();
  const serviceTarget = await serviceInvite();
  const makers: Array<[string, () => Promise<string>]> = [
    ['undangan', async () => (await invite()).invitation.code],
    ['terbit ulang', async () => (await data<Created>(`/invitations/${target.invitation.id}/reissue`, 'POST')).invitation.code],
    ['integrasi', async () => (await serviceInvite()).code],
    ['terbit ulang integrasi', async () => (await data<ServiceCreated>(`/integration/v1/assignments/${serviceTarget.assignment_id}/invitations`, 'POST', {}, service())).code],
  ];
  repeatedCodeDraws = 1;
  const taken = (await invite()).invitation.code;
  for (const [name, make] of makers) {
    repeatedCodeDraws = 2;
    assert.notEqual(await make(), taken, name);
    assert.equal(repeatedCodeDraws, 0, `${name} harus benar-benar bertabrakan`);
  }

  repeatedCodeDraws = 1;
  const organizationTaken = (await organizationInvite()).invitation.code;
  repeatedCodeDraws = 2;
  assert.notEqual((await organizationInvite()).invitation.code, organizationTaken);

  const active = await get<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM invitations WHERE assignment_id = ? AND status = 'active'",
    serviceTarget.assignment_id,
  );
  assert.equal(active?.count, 1, 'percobaan yang gagal tidak meninggalkan undangan aktif kedua');
});

test('KODE-05: kode organisasi baru dan lama bisa dipakai bergabung', async () => {
  const redeem = async (code: string) => {
    await run("UPDATE accounts SET organization_id = NULL WHERE email = 'personal@svara.local'");
    return request('/auth/organization-invite/redeem', 'POST', { code }, { Cookie: await login('personal@svara.local') });
  };
  const fresh = await organizationInvite();
  const joined = await redeem(fresh.invitation.code.toLowerCase().replaceAll('-', ' '));
  assert.equal(joined.status, 200, joined.text);

  const old = await organizationInvite();
  await run('UPDATE organization_invitations SET code = ? WHERE id = ?', 'ORG-AB_1-OILU2Q9', old.invitation.id);
  const joinedWithOld = await redeem('org-ab_1-oilu2q9');
  assert.equal(joinedWithOld.status, 200, joinedWithOld.text);
});

test('ULANG-01: undangan yang diterbitkan ulang tetap mencatat email penerima', async () => {
  const { invitation } = await invite({ recipient_email: 'peserta@contoh.test', expires_at: FUTURE_DATE });
  const reissued = await data<Created>(`/invitations/${invitation.id}/reissue`, 'POST');
  assert.equal(reissued.invitation.recipient_email, 'peserta@contoh.test');
  assert.equal(reissued.invitation.expires_at, invitation.expires_at);
  const stored = await get<{ recipient_email: string | null }>('SELECT recipient_email FROM invitations WHERE id = ?', reissued.invitation.id);
  assert.equal(stored?.recipient_email, 'peserta@contoh.test');
});

test('ULANG-02: undangan yang sudah lewat batas perlu tanggal baru', async () => {
  const { invitation } = await invite({ expires_at: FUTURE_DATE });
  await run('UPDATE invitations SET expires_at = ? WHERE id = ?', '2020-01-01T16:59:59.000Z', invitation.id);
  const refused = await request(`/invitations/${invitation.id}/reissue`, 'POST');
  assert.equal(refused.status, 422, refused.text);
  assert.equal((refused.json.details as { field: string }).field, 'expires_at');
  const untouched = await get<{ status: string }>('SELECT status FROM invitations WHERE id = ?', invitation.id);
  assert.equal(untouched?.status, 'active', 'penolakan tidak mencabut undangan lama');

  const reissued = await data<Created>(`/invitations/${invitation.id}/reissue`, 'POST', { expires_at: FUTURE_DATE });
  assert.equal(reissued.invitation.expires_at, '2099-12-31T16:59:59.000Z');
});

test('WAKTU-01: tanggal tanpa jam berlaku sampai akhir hari WIB di semua jalur', async () => {
  const endOfDay = '2099-12-31T16:59:59.000Z';
  assert.equal((await invite({ expires_at: FUTURE_DATE })).invitation.expires_at, endOfDay);
  assert.equal((await serviceInvite({ expires_at: FUTURE_DATE })).expires_at, endOfDay);
  const issued = await data<{ credential: { expires_at: string } }>(
    '/admin/integration/tokens', 'POST', { consumer: 'uji-tanggal', survey_id: 's_demo1', expires_at: FUTURE_DATE }, { Cookie: superAdmin },
  );
  assert.equal(issued.credential.expires_at, endOfDay);
  const { integrationIssueExpiresAt } = await import('../scripts/integration-issue.ts');
  assert.equal(integrationIssueExpiresAt(FUTURE_DATE), endOfDay);
});

test('WAKTU-02: izin akses berzona disimpan dalam UTC dan hilang dari daftar tepat saat habis', async () => {
  const account = await get<{ id: string }>("SELECT id FROM accounts WHERE email = 'creator.b@svara.local'");
  const grant = { survey_id: 's_demo1', can_read_individual: false, can_export: false, can_read_free_text: false, purpose: 'Uji batas waktu' };
  const viewer = await login('creator.b@svara.local');
  const seesSurvey = async () => (await data<Array<{ id: string }>>('/surveys', 'GET', undefined, { Cookie: viewer })).some((survey) => survey.id === 's_demo1');

  const at = Date.now() + 1500;
  const wib = `${new Date(at + 7 * 3600_000).toISOString().slice(0, -1)}+07:00`;
  await data(`/admin/grants/${account!.id}`, 'PUT', { grants: [{ ...grant, expires_at: wib }] }, { Cookie: superAdmin });
  const stored = await get<{ expires_at: string }>('SELECT expires_at FROM access_grants WHERE account_id = ? AND survey_id = ?', account!.id, 's_demo1');
  assert.equal(stored?.expires_at, new Date(at).toISOString());
  assert.equal(await seesSurvey(), true, 'izin yang masih berlaku menampilkan survei');
  await new Promise((done) => setTimeout(done, at - Date.now() + 50));
  assert.equal(await seesSurvey(), false, 'izin yang habis tidak menyisakan judul survei');
});

test('WAKTU-03: layar menyebut tanggal yang dipilih untuk batas baru maupun lama', async () => {
  const { deadlineIsEndOfDay, formatDeadline } = await import('../../src/lib/summary.ts');
  for (const iso of ['2026-12-31T16:59:59.000Z', '2026-12-31T23:59:59.000Z']) {
    assert.equal(formatDeadline(iso), '31 Desember 2026 (akhir hari)');
    assert.equal(deadlineIsEndOfDay(iso), true);
  }
  assert.match(formatDeadline('2026-12-31T03:00:00.000Z'), /31 Desember 2026.*10\.00 WIB/);
});
