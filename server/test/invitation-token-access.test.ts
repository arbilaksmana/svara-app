import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';

const { app } = await import('../app.ts');
const { run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');

interface Result {
  status: number;
  json: { data?: unknown; code?: string; error?: string } & Record<string, unknown>;
  text: string;
  headers: Headers;
}

let server: Server;
let base = '';
let creator = '';
let counter = 0;

async function request(path: string, method = 'GET', body?: unknown, cookie?: string): Promise<Result> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'X-Svara-Client': 'web', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const json = text ? (JSON.parse(text) as Result['json']) : {};
  return { status: response.status, json, text, headers: response.headers };
}

async function createInvitation() {
  counter += 1;
  const created = await request(`/surveys/s_demo1/invitations`, 'POST', { label: `Peserta token ${counter}`, expires_at: '2099-01-01' }, creator);
  assert.equal(created.status, 201, created.text);
  return created.json.data as { invitation: { id: string; code: string }; token: string };
}

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
  const login = await request('/auth/login', 'POST', { email: 'creator.a@svara.local', password: 'SvaraDemo123!' });
  assert.equal(login.status, 200, login.text);
  creator = login.headers.get('set-cookie')!.split(';')[0]!;
});

after(async () => {
  const closed = Promise.withResolvers<void>();
  server.close((error) => error ? closed.reject(error) : closed.resolve());
  server.closeAllConnections();
  await closed.promise;
  await closeTestDatabase();
});

test('ID undangan tanpa token tidak membuka konteks publik dan tidak dapat dibedakan dari token tak dikenal', async () => {
  const invitation = await createInvitation();
  const unknownId = 'inv_0000000000000000';

  const byId = await request(`/public/surveys/${invitation.invitation.id}`);
  const unknown = await request(`/public/surveys/${unknownId}`);
  assert.equal(byId.status, 404);
  assert.equal(byId.json.code, 'token_not_found');
  assert.equal(byId.text, unknown.text, 'ID undangan yang ada dan ID tak dikenal harus mendapat respons generik yang sama');

  const consentById = await request(`/public/surveys/${invitation.invitation.id}/consent`, 'POST', {
    version_id: 'apapun', respondent_click: true, eligibility: true,
  });
  const consentUnknown = await request(`/public/surveys/${unknownId}/consent`, 'POST', {
    version_id: 'apapun', respondent_click: true, eligibility: true,
  });
  assert.equal(consentById.status, 404);
  assert.equal(consentById.text, consentUnknown.text, 'consent lewat ID juga generik');
});

test('penukaran kode mengembalikan URL bertoken panjang, bukan jalur ID undangan', async () => {
  const invitation = await createInvitation();
  const resolved = await request('/public/invitations/resolve', 'POST', { code: invitation.invitation.code });
  assert.equal(resolved.status, 200, resolved.text);
  const payload = resolved.json.data as { url?: string };
  assert.equal(payload.url, `/s/${invitation.token}`);
  assert.match(payload.url.replace(/^\/s\//u, ''), /^[A-Za-z0-9_-]{24}$/u, 'URL membawa token undangan 24 karakter');
  assert.equal(payload.url.includes(invitation.invitation.id), false, 'URL tidak memakai ID undangan');

  const opened = await request(`/public/surveys/${invitation.token}`);
  assert.equal(opened.status, 200, opened.text);
  assert.equal((opened.json.data as { kind?: string }).kind, 'invitation');
});

test('undangan aktif tanpa ciphertext tidak jatuh ke jalur ID; pembuat survei harus menerbitkan ulang', async () => {
  const invitation = await createInvitation();
  await run('UPDATE invitations SET token_ciphertext = NULL WHERE id = ?', invitation.invitation.id);

  const resolved = await request('/public/invitations/resolve', 'POST', { code: invitation.invitation.code });
  assert.equal(resolved.status, 409);
  assert.equal(resolved.json.code, 'invitation_unavailable');
  assert.equal(resolved.json.error, 'Tautan undangan tidak tersedia. Minta pembuat survei menerbitkan ulang undangan.');
  assert.equal((resolved.json.data as { url?: string } | undefined)?.url, undefined);

  const byId = await request(`/public/surveys/${invitation.invitation.id}`);
  assert.equal(byId.status, 404);
  assert.equal(byId.json.code, 'token_not_found');
});
