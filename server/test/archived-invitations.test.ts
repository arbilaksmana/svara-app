import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { Client } from 'pg';
import { closeTestDatabase, databaseUrl, resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';
process.env.PUBLIC_LINK_TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');

const { app } = await import('../app.ts');
const { all, get, run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { resetRateLimits } = await import('../security.ts');

type Invitation = { id: string; code: string; status: string; assignment_id: string; expires_at: string | null; revoked_reason?: string | null; token?: string | null };
type Created = { invitation: Invitation; token: string };
type ServiceCreated = { assignment_id: string; invitation_id: string; code: string; token: string };
type Context = { state: string; canSubmit: boolean; consent_version: string; questions: unknown[]; version: { number: number } };
type Session = { cookie: string; consentId: string };

let server: Server;
let base = '';
let creator = '';
let superAdmin = '';
let participant = 0;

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

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/v1`;
  creator = await login('creator.a@svara.local');
  superAdmin = await login('admin@svara.local');
});

beforeEach(() => resetRateLimits());

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => { server.close((error) => error ? reject(error) : resolve()); });
  await closeTestDatabase();
});

/** Satu survei terbit dengan jalur pembuat dan jalur integrasi yang dibatasi ke survei itu. */
async function publishedSurvey() {
  const id = (await data<{ survey: { id: string } }>('/surveys', 'POST', { title: 'Survei kelas' })).survey.id;
  const publish = async () => {
    await data(`/surveys/${id}`, 'PUT', {
      title: 'Survei kelas', purpose: 'Memahami suasana kelas', object_label: 'Siswa', instructions: '',
      questions: [{
        code: 'Q1', type: 'single_choice', required: true, section: 'Bagian 1', label: `Apakah kelas nyaman? ${Math.random()}`,
        hint: null, group_code: null, dimension_code: null, direction: null,
        options: [{ label: 'Tidak', value: 0 }, { label: 'Ya', value: 1 }],
      }],
    });
    return data<{ version: { id: string; number: number } }>(`/surveys/${id}/publish`, 'POST');
  };
  await publish();
  const issued = await data<{ token: string }>('/admin/integration/tokens', 'POST', { consumer: 'uji-arsip', survey_id: id }, { Cookie: superAdmin });
  const service = { Authorization: `Bearer ${issued.token}` };
  return {
    id,
    publish,
    service,
    act: (action: 'archive' | 'restore' | 'close') => data(`/surveys/${id}/${action}`, 'POST'),
    invite: (body: Record<string, unknown> = {}) => data<Created>(`/surveys/${id}/invitations`, 'POST', { label: 'Peserta', ...body }),
    serviceInvite: () => data<ServiceCreated>(`/integration/v1/surveys/${id}/invitations`, 'POST', { participant_ref: `arsip-${participant += 1}`, label: 'Peserta' }, service),
    serviceStatus: async (assignmentId: string) =>
      (await data<{ invitation_status: string }>(`/integration/v1/surveys/${id}/assignments/${assignmentId}`, 'GET', undefined, service)).invitation_status,
    shared: async (invitationId: string) =>
      (await data<{ invitations: Invitation[] }>('/bootstrap')).invitations.find((row) => row.id === invitationId)!,
  };
}

const open = (token: string) => data<Context>(`/public/surveys/${token}`, 'GET', undefined, {});
const resolveCode = (code: string) => request('/public/invitations/resolve', 'POST', { code }, {});

async function consent(token: string): Promise<{ status: number; session: Session | null }> {
  const response = await request(`/public/surveys/${token}/consent`, 'POST', {
    version_id: (await open(token)).consent_version, respondent_click: true, eligibility: true, guardian_evidence_ref: 'Wali uji sintetis',
  }, {});
  if (response.status >= 300) return { status: response.status, session: null };
  const consentId = (response.json.data as { consent_id: string }).consent_id;
  return { status: response.status, session: { cookie: response.headers.get('set-cookie')!.split(';')[0]!, consentId } };
}

const submit = (token: string, session: Session, key: string) => request(`/public/surveys/${token}/responses`, 'POST', {
  consent_id: session.consentId, respondent_name: 'Peserta Uji', respondent_email: 'peserta@contoh.test',
  answers: [{ question_code: 'Q1', text: '1' }],
}, { Cookie: session.cookie, 'Idempotency-Key': key });

async function assertWorks(token: string, key: string): Promise<void> {
  const { session } = await consent(token);
  assert.ok(session, 'undangan baru bisa disetujui');
  const sent = await submit(token, session, key);
  assert.equal(sent.status, 201, sent.text);
}

for (const restored of [true, false]) {
  test(`ARSIP-01: undangan sebelum arsip tetap mati setelah terbit lagi ${restored ? 'lewat' : 'tanpa'} Pulihkan`, async () => {
    const survey = await publishedSurvey();
    const mine = await survey.invite();
    const fromService = await survey.serviceInvite();
    const agreed = (await consent(mine.token)).session!;

    await survey.act('archive');
    if (restored) await survey.act('restore');
    await survey.publish();

    for (const [name, token, code] of [['pembuat', mine.token, mine.invitation.code], ['integrasi', fromService.token, fromService.code]] as const) {
      const context = await open(token);
      assert.equal(context.state, 'revoked', name);
      assert.equal(context.canSubmit, false, name);
      assert.deepEqual(context.questions, [], name);
      const resolved = await resolveCode(code);
      assert.equal(resolved.status, 409, `${name}: ${resolved.text}`);
      assert.equal(resolved.json.code, 'invitation_inactive', name);
      assert.equal((await consent(token)).status, 409, `${name}: persetujuan ditolak`);
    }
    const late = await submit(mine.token, agreed, `arsip-lama-${restored}`);
    assert.equal(late.status, 409, late.text);
    assert.deepEqual(await all('SELECT id FROM responses WHERE survey_id = ?', survey.id), []);
    assert.equal(await survey.serviceStatus(fromService.assignment_id), 'revoked');

    const fresh = await survey.invite();
    assert.equal((await resolveCode(fresh.invitation.code)).status, 200);
    await assertWorks(fresh.token, `arsip-baru-${restored}`);
    await assertWorks((await survey.serviceInvite()).token, `arsip-baru-layanan-${restored}`);
  });
}

test('ARSIP-02: undangan terpakai, jawaban, dan bukti kirimnya tidak berubah', async () => {
  const survey = await publishedSurvey();
  const { invitation, token } = await survey.invite();
  const { session } = await consent(token);
  const sent = await submit(token, session!, 'arsip-terpakai');
  assert.equal(sent.status, 201, sent.text);
  const stored = () => Promise.all([
    get('SELECT status, used_at, revoked_at, token_hash FROM invitations WHERE id = ?', invitation.id),
    all('SELECT * FROM responses WHERE survey_id = ?', survey.id),
  ]);
  const beforeArchive = await stored();

  await survey.act('archive');
  await survey.publish();

  assert.deepEqual(await stored(), beforeArchive);
  assert.equal((await open(token)).state, 'used');
  const again = await submit(token, session!, 'arsip-terpakai');
  assert.equal(again.status, 200, again.text);
  assert.deepEqual(again.json.data, sent.json.data, 'kiriman ulang mendapat bukti yang sama');
});

test('ARSIP-03: tutup survei lalu terbit lagi tetap membuka undangan lama', async () => {
  const survey = await publishedSurvey();
  const { token } = await survey.invite();
  await survey.act('close');
  assert.equal((await open(token)).state, 'closed');
  await survey.publish();
  assert.equal((await open(token)).version.number, 2);
  await assertWorks(token, 'tutup-lama');
});

test('ARSIP-04: Bagikan memberi alasan arsip dan undangan bisa diterbitkan ulang setelah survei terbit lagi', async () => {
  const survey = await publishedSurvey();
  const { invitation } = await survey.invite({ expires_at: '2099-12-31' });
  const fromService = await survey.serviceInvite();
  await survey.act('archive');

  const dead = await survey.shared(invitation.id);
  assert.deepEqual([dead.status, dead.revoked_reason, dead.token], ['revoked', 'survey_archived', null]);
  const refused = await request(`/invitations/${invitation.id}/reissue`, 'POST');
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.json.code, 'survey_archived');
  const refusedService = await request(`/integration/v1/assignments/${fromService.assignment_id}/invitations`, 'POST', {}, survey.service);
  assert.equal(refusedService.status, 409, refusedService.text);
  assert.equal(refusedService.json.code, 'survey_archived');

  await survey.publish();
  const next = await data<Created>(`/invitations/${invitation.id}/reissue`, 'POST');
  const nextService = await data<ServiceCreated>(`/integration/v1/assignments/${fromService.assignment_id}/invitations`, 'POST', {}, survey.service);
  const shown = await survey.shared(next.invitation.id);
  assert.deepEqual([shown.status, shown.token, shown.expires_at], ['active', next.token, dead.expires_at]);
  assert.equal((await survey.shared(nextService.invitation_id)).status, 'active');
  assert.equal((await survey.shared(invitation.id)).revoked_reason, 'survey_archived', 'alasan undangan lama tidak tertimpa');
  await assertWorks(next.token, 'arsip-terbit-ulang');
  await assertWorks(nextService.token, 'arsip-terbit-ulang-layanan');
});

test('ARSIP-05: undangan yang lebih dulu kedaluwarsa atau dicabut mempertahankan alasannya', async () => {
  const survey = await publishedSurvey();
  const lapsed = await survey.invite();
  const revoked = await survey.invite();
  await run('UPDATE invitations SET expires_at = ? WHERE id = ?', new Date(Date.now() - 60_000).toISOString(), lapsed.invitation.id);
  await data(`/invitations/${revoked.invitation.id}/revoke`, 'POST');
  await survey.act('archive');
  assert.equal((await survey.shared(lapsed.invitation.id)).status, 'expired');
  const shown = await survey.shared(revoked.invitation.id);
  assert.deepEqual([shown.status, shown.revoked_reason], ['revoked', null]);
});

test('ARSIP-06: arsip yang bersamaan dengan kiriman tidak menimbulkan galat atau undangan hidup', async () => {
  const survey = await publishedSurvey();
  const people = await Promise.all(Array.from({ length: 12 }, async () => {
    const { token, invitation } = await survey.invite();
    return { token, invitation, session: (await consent(token)).session! };
  }));
  const [archived, ...sent] = await Promise.all([
    request(`/surveys/${survey.id}/archive`, 'POST'),
    ...people.map(({ token, session }, index) => submit(token, session, `arsip-balapan-${index}`)),
    ...people.map(({ invitation }) => request(`/invitations/${invitation.id}/reissue`, 'POST')),
  ]);
  assert.equal(archived.status, 200, archived.text);
  for (const response of sent) assert.ok([201, 409].includes(response.status), `${response.status} ${response.text}`);
  assert.deepEqual(await all("SELECT id FROM invitations WHERE survey_id = ? AND status = 'active'", survey.id), []);
});

test('ARSIP-07: kiriman menunggu arsip tanpa menahan baris undangan, jadi keduanya tidak saling mengunci', async () => {
  const survey = await publishedSurvey();
  const { token, invitation } = await survey.invite();
  const { session } = await consent(token);
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("SET lock_timeout = '1s'");
    await client.query('BEGIN');
    await client.query('SELECT id FROM surveys WHERE id = $1 FOR NO KEY UPDATE', [survey.id]);
    const sending = submit(token, session!, 'arsip-urutan-kunci');
    for (let attempt = 0; ; attempt += 1) {
      const waiting = await client.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
      if (waiting.rowCount) break;
      assert.ok(attempt < 200, 'kiriman harus menunggu kunci survei');
      await new Promise((done) => setTimeout(done, 10));
    }
    await client.query("UPDATE invitations SET status = 'revoked' WHERE id = $1", [invitation.id]);
    await client.query('COMMIT');
    const refused = await sending;
    assert.equal(refused.status, 409, refused.text);
    assert.equal(refused.json.code, 'invitation_inactive');
  } finally {
    await client.end();
  }
});
