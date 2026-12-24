import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, mock, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';
process.env.PUBLIC_LINK_TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');

const { app } = await import('../app.ts');
const { all, get, run } = await import('../db.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { rateLimit, resetRateLimits } = await import('../security.ts');

/** Satu kelas penuh; semua permintaan tes ini datang dari satu alamat, 127.0.0.1. */
const CLASS_SIZE = 60;
const ADDRESS = '127.0.0.1';
const TEXT = { title: 'Survei kelas', purpose: 'Menilai kelas.', object_label: 'kelas', instructions: 'Isi dengan jujur.' };

interface Reply { status: number; text: string; json: Record<string, unknown>; headers: Headers }
interface Respondent { consentId: string; versionId: string; cookie: string }

let server: Server;
let base = '';
let creator = '';

async function request(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { Accept: 'application/json', 'X-Svara-Client': 'web', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, json: JSON.parse(text) as Record<string, unknown>, headers: response.headers };
}

async function manage<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await request(path, method, body, { Cookie: creator });
  assert.ok(response.status < 400, `${method} ${path}: ${response.status} ${response.text}`);
  return response.json.data as T;
}

async function publishSurvey(label: string, id?: string): Promise<{ id: string; token: string }> {
  const surveyId = id ?? (await manage<{ survey: { id: string } }>('/surveys', 'POST', { title: TEXT.title, owner_scope: 'individual' })).survey.id;
  await manage(`/surveys/${surveyId}`, 'PUT', {
    ...TEXT, questions: [{ code: 'Q01', type: 'short_text', required: true, section: 'Bagian 1', label, options: [] }],
  });
  const published = await manage<{ publicLink: { token: string } }>(`/surveys/${surveyId}/publish`, 'POST');
  return { id: surveyId, token: published.publicLink.token };
}

/** 20 permintaan sekaligus: serentak seperti kelas, tanpa menghabiskan sambungan database tes. */
async function together<T, R>(items: T[], work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += 20) {
    results.push(...await Promise.all(items.slice(start, start + 20).map((item, offset) => work(item, start + offset))));
  }
  return results;
}

const tally = (replies: Reply[]) => replies.reduce<Record<string, number>>((count, { status, json }) => {
  const key = `${status}${json.code ? ` ${String(json.code)}` : ''}`;
  return { ...count, [key]: (count[key] ?? 0) + 1 };
}, {});

const introVersion = async (token: string) =>
  ((await request(`/public/surveys/${token}`)).json.data as { consent_version: string }).consent_version;
const consentTo = (token: string, versionId: string) =>
  request(`/public/surveys/${token}/consent`, 'POST', { version_id: versionId, respondent_click: true, eligibility: true });
const respondentOf = (reply: Reply, versionId: string): Respondent => ({
  consentId: (reply.json.data as { consent_id: string }).consent_id, versionId, cookie: reply.headers.get('set-cookie')!.split(';')[0]!,
});
const submit = (token: string, respondent: Respondent, key: string, versionId = respondent.versionId) =>
  request(`/public/surveys/${token}/responses`, 'POST', {
    consent_id: respondent.consentId, version_id: versionId, respondent_name: 'Peserta Uji', respondent_email: 'peserta@example.test',
    answers: [{ question_code: 'Q01', text: 'Baik' }],
  }, { Cookie: respondent.cookie, 'Idempotency-Key': key });

before(async () => {
  await resetTestDatabase();
  await seedDemoIfEmpty();
  server = app.listen(0, ADDRESS);
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://${ADDRESS}:${address.port}/api/v1`;
  const login = await request('/auth/login', 'POST', { email: 'creator.a@svara.local', password: 'SvaraDemo123!' });
  assert.equal(login.status, 200, login.text);
  creator = login.headers.get('set-cookie')!.split(';')[0]!;
});

beforeEach(() => resetRateLimits());

after(async () => {
  const closed = Promise.withResolvers<void>();
  server.close((error) => (error ? closed.reject(error) : closed.resolve()));
  await closed.promise;
  await closeTestDatabase();
});

test('KELAS-01: 60 responden di satu alamat menyetujui, membuka formulir, lalu mengirim ulang setelah survei diperbarui', async () => {
  const { id, token } = await publishSurvey('Bagaimana kelas ini?');
  const versionId = await introVersion(token);
  const pupils = Array.from({ length: CLASS_SIZE }, (_, index) => index);

  const consents = await together(pupils, () => consentTo(token, versionId));
  assert.deepEqual(tally(consents), { 201: CLASS_SIZE });
  const respondents = consents.map((reply) => respondentOf(reply, versionId));
  const forms = await together(respondents, (respondent) =>
    request(`/public/surveys/${token}/form?consent_id=${respondent.consentId}`, 'GET', undefined, { Cookie: respondent.cookie }));
  assert.deepEqual(tally(forms), { 200: CLASS_SIZE });

  await publishSurvey('Bagaimana kelas ini menurut Anda?', id);
  const refused = await together(respondents, (respondent, index) => submit(token, respondent, `kelas-pertama-${index}`));
  assert.deepEqual(tally(refused), { '409 survey_updated': CLASS_SIZE });

  const latest = await introVersion(token);
  const accepted = await together(respondents, (respondent, index) => submit(token, respondent, `kelas-kedua-${index}`, latest));
  assert.deepEqual(tally(accepted), { 201: CLASS_SIZE });
  const stored = await get<{ count: number }>('SELECT COUNT(*)::int AS count FROM responses WHERE survey_id = ?', id);
  assert.equal(stored?.count, CLASS_SIZE);
});

test('KELAS-02: satu persetujuan yang mengirim terus-menerus dibatasi tanpa menahan teman sekelasnya', async () => {
  const { id, token } = await publishSurvey('Apa kendala Anda?');
  const versionId = await introVersion(token);
  const [noisy, classmate] = (await Promise.all([1, 2].map(() => consentTo(token, versionId)))).map((reply) => respondentOf(reply, versionId));
  await publishSurvey('Apa kendala terbesar Anda?', id);

  const attempts = await together(Array.from({ length: 700 }, (_, index) => index), (index) => submit(token, noisy!, `berulang-${index}`));
  assert.deepEqual(tally(attempts), { '409 survey_updated': 20, '429 rate_limited': 680 });
  const accepted = await submit(token, classmate!, 'teman-sekelas', await introVersion(token));
  assert.equal(accepted.status, 201, accepted.text);
});

test('KELAS-03: satu alamat dan satu tautan tetap punya batas', async () => {
  const { id, token } = await publishSurvey('Apa saran Anda?');
  const versionId = await introVersion(token);
  const consents = await together(Array.from({ length: 201 }, (_, index) => index), () => consentTo(token, versionId));
  assert.deepEqual(tally(consents), { 201: 200, '429 rate_limited': 1 });

  const forged = { consentId: 'c_palsu', versionId, cookie: 'svara_respondent=palsu' };
  for (let index = 0; index < 595; index += 1) rateLimit({ key: `submit:${ADDRESS}`, limit: 600, windowMs: 600_000 });
  const submissions: Reply[] = [];
  for (let index = 0; index < 6; index += 1) submissions.push(await submit(token, { ...forged, consentId: `c_palsu_${index}` }, `palsu-palsu-${index}`));
  assert.deepEqual(tally(submissions), { '409 consent_context_mismatch': 5, '429 rate_limited': 1 });

  // Undangan hanya untuk satu orang, jadi batasnya lebih ketat daripada tautan umum.
  const { token: invitation } = await manage<{ token: string }>(`/surveys/${id}/invitations`, 'POST', { label: 'Satu orang' });
  const single = await together(Array.from({ length: 31 }, (_, index) => index), () => consentTo(invitation, versionId));
  assert.deepEqual(tally(single), { 201: 30, '429 rate_limited': 1 });
});

test('KELAS-04: satu kelas menukar kode undangan, sedangkan tebakan salah tetap dibatasi', async () => {
  const { id } = await publishSurvey('Apa harapan Anda?');
  const codes = (await together(Array.from({ length: CLASS_SIZE }, (_, index) => index), (index) =>
    manage<{ invitation: { code: string } }>(`/surveys/${id}/invitations`, 'POST', { label: `Peserta ${index}` }))).map((created) => created.invitation.code);
  const resolveCode = (code: string) => request('/public/invitations/resolve', 'POST', { code });
  assert.deepEqual(tally(await together(codes, resolveCode)), { 200: CLASS_SIZE });
  const guesses = await together(Array.from({ length: 41 }, (_, index) => index), (index) => resolveCode(`UND-0000-0000-${1000 + index}`));
  assert.deepEqual(tally(guesses), { '404 invitation_not_found': 40, '429 rate_limited': 1 });
});

test('KEBIJAKAN-01: halaman kebijakan dibatasi per alamat dan cukup untuk satu sekolah', async () => {
  const replies = await together(Array.from({ length: 301 }, (_, index) => index), () => request('/public/policy'));
  assert.deepEqual(tally(replies), { 200: 300, '429 rate_limited': 1 });
});

test('PESAN-01: penolakan formulir memakai kalimat untuk responden, rinciannya di log server', async () => {
  const warn = mock.method(console, 'warn', () => undefined);
  const error = mock.method(console, 'error', () => undefined);
  try {
    const { id, token } = await publishSurvey('Apa pendapat Anda?');
    const versionId = await introVersion(token);
    const respondent = respondentOf(await consentTo(token, versionId), versionId);

    const withoutKey = await request(`/public/surveys/${token}/responses`, 'POST', {});
    assert.equal(withoutKey.json.code, 'idempotency_key_required');
    const receiptWithoutKey = await request(`/public/surveys/${token}/receipt/r_tidak_ada`);
    assert.equal(receiptWithoutKey.json.code, 'idempotency_key_required');
    assert.match(String(warn.mock.calls.at(-1)?.arguments[0]), /Idempotency-Key/);

    const messages = [withoutKey, receiptWithoutKey];
    const link = (await all<{ id: string }>('SELECT id FROM public_links WHERE survey_id = ?', id))[0]!;
    const openForm = () => request(`/public/surveys/${token}/form?consent_id=${respondent.consentId}`, 'GET', undefined, { Cookie: respondent.cookie });
    await run("UPDATE public_links SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", link.id);
    const expired = [await consentTo(token, versionId), await openForm()];
    assert.deepEqual(expired.map((reply) => reply.json.code), ['submission_expired', 'submission_expired']);
    await run('UPDATE public_links SET expires_at = NULL WHERE id = ?', link.id);
    await manage(`/surveys/${id}/close`, 'POST');
    const closed = [await consentTo(token, versionId), await openForm()];
    assert.deepEqual(closed.map((reply) => reply.json.code), ['submission_closed', 'submission_closed']);
    messages.push(...expired, ...closed);

    const key = process.env.PUBLIC_LINK_TOKEN_KEY;
    // Di luar produksi kunci yang kosong diganti kunci pengembangan, jadi keadaan ini hanya muncul di produksi.
    delete process.env.PUBLIC_LINK_TOKEN_KEY;
    process.env.NODE_ENV = 'production';
    try {
      const email = await request('/surveys/s_demo1/invitations', 'POST', { label: 'Peserta', recipient_email: 'peserta@example.test' }, { Cookie: creator });
      assert.equal(email.json.code, 'email_token_unavailable');
      assert.match(String(error.mock.calls.at(-1)?.arguments[0]), /PUBLIC_LINK_TOKEN_KEY/);
      messages.push(email);
    } finally {
      process.env.PUBLIC_LINK_TOKEN_KEY = key;
      process.env.NODE_ENV = 'test';
    }

    for (const { json } of messages) {
      assert.doesNotMatch(String(json.error), /Idempotency|Header|PUBLIC_LINK|expired|closed|revoked|used\b/i, String(json.error));
      assert.match(String(json.error), /^[A-Z].*\.$/);
    }
  } finally {
    mock.restoreAll();
  }
});
