import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';
import { app } from '../app.ts';
import { all, get, run } from '../db.ts';
import { seedDemoIfEmpty } from '../seed-data.ts';
import { createMailSender, mailerConfig, type EmailMessage } from '../mailer.ts';
import { enqueueEmail, processEmailOutbox, retryBackoffMs } from '../email-queue.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';
process.env.APP_ORIGIN = 'http://127.0.0.1:3000';

let server: Server;
let base: string;

interface Result {
  status: number;
  json: { code?: string; error?: string; data?: unknown };
  headers: Headers;
  text: string;
}

async function request(path: string, options: { method?: string; body?: unknown; cookie?: string; idempotencyKey?: string } = {}): Promise<Result> {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Svara-Client': 'web' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const json = (text ? JSON.parse(text) : {}) as Result['json'];
  return { status: response.status, json, headers: response.headers, text };
}

async function login(email: string): Promise<string> {
  const result = await request('/auth/login', { method: 'POST', body: { email, password: 'SvaraDemo123!' } });
  assert.equal(result.status, 200, result.text);
  const cookie = result.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  return cookie;
}

async function submitPublic(idempotencyKey: string, freeText: string): Promise<Result> {
  const token = 'pl_demoTautanPrps01';
  const intro = await request(`/public/surveys/${token}`);
  assert.equal(intro.status, 200, intro.text);
  const consentVersion = (intro.json.data as Record<string, unknown>).consent_version;
  assert.ok(typeof consentVersion === 'string');
  const consent = await request(`/public/surveys/${token}/consent`, {
    method: 'POST',
    body: { version_id: consentVersion, respondent_click: true, eligibility: true },
  });
  assert.equal(consent.status, 201, consent.text);
  const respondentCookie = consent.headers.get('set-cookie')?.split(';')[0];
  assert.ok(respondentCookie);
  const consentId = (consent.json.data as Record<string, unknown>).consent_id;
  return request(`/public/surveys/${token}/responses`, {
    method: 'POST',
    cookie: respondentCookie,
    idempotencyKey,
    body: {
      consent_id: consentId,
      respondent_name: 'Peserta Uji',
      respondent_email: 'responden-email@example.test',
      answers: [
        { question_code: 'P01', text: '4' },
        { question_code: 'P02', text: '3' },
        { question_code: 'K01', text: freeText },
      ],
    },
  });
}

function message(): EmailMessage {
  return {
    to: 'penerima@example.org',
    subject: 'Subjek uji',
    text: 'Isi teks uji dengan token rahasiaabcdef123456',
    html: '<p>Isi HTML uji dengan token rahasiaabcdef123456</p>',
  };
}

function fakeSender(send: (mail: EmailMessage) => Promise<void> | void): { mode: 'smtp'; send: (mail: EmailMessage) => Promise<{ mode: 'smtp'; messageId: string | null }>; close: () => void } {
  return {
    mode: 'smtp',
    async send(mail) {
      await send(mail);
      return { mode: 'smtp', messageId: 'uji-message-id' };
    },
    close() {},
  };
}

before(async () => {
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
});

test('enqueueEmail menyimpan antrean persisten dan worker mengirimnya sekali', async () => {
  const id = await enqueueEmail({
    recipientEmail: 'pertama@example.org',
    subject: 'Antrean uji',
    text: 'Teks aman',
    html: '<p>Teks aman</p>',
  });
  const queued = await get<{ status: string; attempts: number; next_attempt_at: string }>(
    'SELECT status, attempts, next_attempt_at FROM email_outbox WHERE id = ?',
    id,
  );
  assert.equal(queued?.status, 'queued');
  assert.equal(queued?.attempts, 0);
  assert.ok(queued.next_attempt_at);

  const sent: EmailMessage[] = [];
  const outcome = await processEmailOutbox({ sender: fakeSender((mail) => { sent.push(mail); }), batchSize: 10 });
  assert.equal(outcome.sent, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.to, 'pertama@example.org');
  const done = await get<{ status: string; attempts: number; sent_at: string | null }>(
    'SELECT status, attempts, sent_at FROM email_outbox WHERE id = ?',
    id,
  );
  assert.deepEqual([done?.status, done?.attempts, Boolean(done?.sent_at)], ['sent', 1, true]);
});

test('email auth mengirim tautan lengkap tetapi body diredaksi setelah sent atau gagal permanen', async () => {
  const token = 'token-auth-rahasia-1234567890';
  const url = `http://127.0.0.1:3000/api/auth/verify-email?token=${token}&callbackURL=%2F`;
  const sentId = await enqueueEmail({
    kind: 'auth',
    recipientEmail: 'auth-success@example.org',
    subject: 'Verifikasi email akun Svara',
    text: `Buka tautan verifikasi: ${url}`,
    html: `<p><a href="${url}">Verifikasi email</a></p>`,
  });
  const sent: EmailMessage[] = [];
  const success = await processEmailOutbox({ sender: fakeSender((mail) => { sent.push(mail); }), batchSize: 1 });
  assert.equal(success.sent, 1);
  assert.ok(sent[0]?.text.includes(token), 'sender tetap menerima tautan lengkap');
  const sentRow = await get<{ status: string; kind: string; text_body: string; html_body: string }>(
    'SELECT status, kind, text_body, html_body FROM email_outbox WHERE id = ?',
    sentId,
  );
  assert.deepEqual([sentRow?.status, sentRow?.kind], ['sent', 'auth']);
  assert.equal(sentRow?.text_body.includes(token), false, 'text_body terkirim tidak boleh menyimpan token');
  assert.equal(sentRow?.html_body.includes(token), false, 'html_body terkirim tidak boleh menyimpan token');
  assert.match(sentRow?.text_body ?? '', /dihapus setelah pemrosesan/);

  const failedId = await enqueueEmail({
    kind: 'auth',
    recipientEmail: 'auth-failed@example.org',
    subject: 'Atur ulang kata sandi Svara',
    text: `Buka tautan atur ulang: ${url}`,
    html: `<p><a href="${url}">Atur ulang</a></p>`,
    maxAttempts: 1,
  });
  const failed = await processEmailOutbox({ sender: fakeSender(() => { throw new Error('SMTP down'); }), batchSize: 1 });
  assert.equal(failed.failed, 1);
  const failedRow = await get<{ status: string; text_body: string; html_body: string }>(
    'SELECT status, text_body, html_body FROM email_outbox WHERE id = ?',
    failedId,
  );
  assert.equal(failedRow?.status, 'failed');
  assert.equal(failedRow?.text_body.includes(token), false, 'text_body gagal permanen tidak boleh menyimpan token');
  assert.equal(failedRow?.html_body.includes(token), false, 'html_body gagal permanen tidak boleh menyimpan token');
  const withToken = await get<{ count: number }>(
    "SELECT count(*)::int AS count FROM email_outbox WHERE kind = 'auth' AND (text_body LIKE '%token=%' OR html_body LIKE '%token=%')",
  );
  assert.equal(withToken?.count, 0, 'tidak ada body email auth terminal/queued yang diproses menyimpan token=');
});

test('batas harian menunda antrean berikutnya ke hari UTC berikutnya tanpa menghilangkannya', async () => {
  const first = await enqueueEmail({ recipientEmail: 'kuota1@example.org', subject: 'Kuota 1', text: 'Satu', html: '<p>Satu</p>' });
  const second = await enqueueEmail({ recipientEmail: 'kuota2@example.org', subject: 'Kuota 2', text: 'Dua', html: '<p>Dua</p>' });

  const now = new Date('2099-12-08T10:00:00.000Z');

  const outcome = await processEmailOutbox({ sender: fakeSender(() => {}), now, dailyLimit: 1, batchSize: 10 });
  assert.equal(outcome.sent, 1);
  assert.equal(outcome.deferred, 1);
  const rows = await all<{ id: string; status: string; attempts: number; next_attempt_at: string | null }>(
    'SELECT id, status, attempts, next_attempt_at FROM email_outbox WHERE id IN (?, ?) ORDER BY created_at, id',
    first,
    second,
  );
  assert.deepEqual(rows.map((row) => row.status).sort(), ['queued', 'sent']);
  const deferred = rows.find((row) => row.status === 'queued');
  assert.equal(deferred?.status, 'queued');
  assert.equal(deferred?.attempts, 0);

  assert.ok(deferred?.next_attempt_at?.startsWith('2099-12-09T00:00:00'), `ditunda ke hari berikutnya: ${deferred?.next_attempt_at}`);

});

test('retry memakai backoff, membersihkan galat setelah berhasil, dan tidak membocorkan rahasia SMTP', async () => {
  process.env.SMTP_PASS = 'rahasia-smtp-uji';
  const id = await enqueueEmail({ recipientEmail: 'retry@example.org', subject: 'Retry', text: 'Coba', html: '<p>Coba</p>' });
  const before = Date.now();
  const first = await processEmailOutbox({
    sender: fakeSender(() => { throw new Error('EAUTH rahasia-smtp-uji ditolak'); }),
    batchSize: 1,
  });
  assert.equal(first.retried, 1);
  const retrying = await get<{ status: string; attempts: number; next_attempt_at: string | null; last_error: string | null }>(
    'SELECT status, attempts, next_attempt_at, last_error FROM email_outbox WHERE id = ?',
    id,
  );
  assert.equal(retrying?.status, 'queued');
  assert.equal(retrying?.attempts, 1);
  assert.ok(Date.parse(retrying?.next_attempt_at ?? '') >= before + retryBackoffMs(1) - 1000);
  assert.ok(!retrying?.last_error?.includes('rahasia-smtp-uji'), 'last_error tidak memuat SMTP_PASS');

  await run('UPDATE email_outbox SET next_attempt_at = ? WHERE id = ?', new Date(0).toISOString(), id);
  const second = await processEmailOutbox({ sender: fakeSender(() => {}), batchSize: 1 });
  assert.equal(second.sent, 1);
  const done = await get<{ status: string; attempts: number; last_error: string | null }>(
    'SELECT status, attempts, last_error FROM email_outbox WHERE id = ?',
    id,
  );
  assert.deepEqual([done?.status, done?.attempts, done?.last_error], ['sent', 2, null]);
  delete process.env.SMTP_PASS;
});

test('klaim sending yang kedaluwarsa diproses ulang setelah restart', async () => {
  const id = await enqueueEmail({ recipientEmail: 'restart@example.org', subject: 'Restart', text: 'Coba', html: '<p>Coba</p>' });
  await run(
    "UPDATE email_outbox SET status = 'sending', attempts = 1, claim_expires_at = ? WHERE id = ?",
    new Date(Date.now() - 60_000).toISOString(),
    id,
  );
  const outcome = await processEmailOutbox({ sender: fakeSender(() => {}), batchSize: 1 });
  assert.equal(outcome.sent, 1);
  const row = await get<{ status: string; attempts: number }>('SELECT status, attempts FROM email_outbox WHERE id = ?', id);
  assert.deepEqual([row?.status, row?.attempts], ['sent', 2]);
});

test('driver tanpa konfigurasi di test tidak mengirim dan tidak mencatat isi atau token', async () => {
  for (const key of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']) delete process.env[key];
  const sender = createMailSender();
  assert.equal(sender.mode, 'log');
  const logs: string[] = [];
  const original = console.info;
  console.info = (...parts: unknown[]) => logs.push(parts.map(String).join(' '));
  try {
    const result = await sender.send(message());
    assert.equal(result.mode, 'log');
  } finally {
    console.info = original;
  }
  const combined = logs.join('\n');
  assert.ok(combined.includes('tidak dikirim'));
  assert.ok(!combined.includes('rahasiaabcdef123456'), 'log tidak memuat isi/token email');
  assert.ok(!combined.includes('Isi HTML uji'), 'log tidak memuat HTML email');
});

test('SMTP parsial di produksi berhenti gagal-tertutup: mode disabled, tanpa koneksi, antrean tidak berubah', async () => {
  const partial = { NODE_ENV: 'production', SMTP_HOST: 'smtp.contoh.test', SMTP_USER: 'resend', SMTP_PASS: '', SMTP_FROM: '' };
  assert.equal(mailerConfig(partial).mode, 'disabled');
  assert.deepEqual(mailerConfig(partial).missing, ['SMTP_PASS', 'SMTP_FROM']);
  assert.equal(mailerConfig({ NODE_ENV: 'production', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' }).mode, 'disabled');
  assert.equal(mailerConfig({ SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' }).mode, 'log', 'dev tetap driver log');
  const sender = createMailSender(partial);
  assert.equal(sender.mode, 'disabled');
  await assert.rejects(() => sender.send(message()), /SMTP_PASS, SMTP_FROM/);

  const subject = 'Uji produksi';
  await enqueueEmail({ kind: 'generic', recipientEmail: 'tujuan@contoh.test', subject, text: 'isi', html: '<p>isi</p>' });
  await run('UPDATE email_outbox SET next_attempt_at = ? WHERE subject = ?', '2099-01-01T00:00:00.000Z', subject);
  const outcome = await processEmailOutbox({ sender });
  assert.deepEqual(outcome, { sent: 0, logged: 0, retried: 0, failed: 0, deferred: 0, processed: 0 });
  const kept = await all<{ status: string }>('SELECT status FROM email_outbox WHERE subject = ?', subject);
  assert.deepEqual(kept, [{ status: 'queued' }], 'antrean tetap tersimpan untuk dikirim setelah SMTP diperbaiki');
});

test('respons baru mengantrekan notifikasi ringkas ke pemilik dan menghormati pengaturan nonaktif', async () => {
  const secret = 'ISI BEBAS YANG TIDAK BOLEH MASUK EMAIL';
  const created = await submitPublic(`email-notify-${Date.now()}-1`, secret);
  assert.equal(created.status, 201, created.text);
  const notification = await get<{ recipient_email: string; text_body: string; html_body: string; kind: string; response_id: string | null }>(
    "SELECT recipient_email, text_body, html_body, kind, response_id FROM email_outbox WHERE kind = 'response_notification' ORDER BY created_at DESC, id DESC LIMIT 1",
  );
  assert.equal(notification?.recipient_email, 'creator.a@svara.local');
  assert.ok(notification?.response_id);
  assert.match(notification?.text_body ?? '', /satu respons baru/i);
  assert.match(notification?.text_body ?? '', /berhenti berlangganan/i);
  assert.ok(!notification?.text_body.includes(secret), 'teks notifikasi tidak memuat jawaban teks bebas');
  assert.ok(!notification?.html_body.includes(secret), 'HTML notifikasi tidak memuat jawaban teks bebas');

  await run('UPDATE survey_settings SET response_notifications = 0 WHERE survey_id = ?', 's_demo2');
  const beforeCount = await get<{ count: number }>("SELECT COUNT(*)::int AS count FROM email_outbox WHERE kind = 'response_notification'");
  const second = await submitPublic(`email-notify-${Date.now()}-2`, 'isian kedua');
  assert.equal(second.status, 201, second.text);
  const afterCount = await get<{ count: number }>("SELECT COUNT(*)::int AS count FROM email_outbox WHERE kind = 'response_notification'");
  assert.equal(afterCount?.count, beforeCount?.count, 'tidak ada email baru saat notifikasi survei dimatikan');
  await run('UPDATE survey_settings SET response_notifications = 1 WHERE survey_id = ?', 's_demo2');
});

test('transisi handled mengantrekan tepat satu email balasan ke kontak pemohon', async () => {
  const cookie = await login('admin@svara.local');
  const recipient = `hasil-${Date.now()}@example.org`;
  const requesterNote = 'Mohon hapus data saya.';
  const created = await request('/data-requests', {
    method: 'POST',
    body: { type: 'deletion', contact: recipient, note: requesterNote, organization_id: 'org_smk' },
  });
  assert.equal(created.status, 201, created.text);
  const id = (created.json.data as { id: string }).id;
  const outcomeNote = 'Data operasional sudah dihapus dan salinan konfirmasi ini dikirim ke pemohon.';
  const patched = await request(`/admin/data-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    cookie,
    body: { status: 'handled', outcome_note: outcomeNote, response_channel: 'email' },
  });
  assert.equal(patched.status, 200, patched.text);

  const outbox = await all<{ kind: string; recipient_email: string; subject: string; text_body: string; html_body: string }>(
    'SELECT kind, recipient_email, subject, text_body, html_body FROM email_outbox WHERE kind = ? AND recipient_email = ?',
    'data_request_outcome',
    recipient,
  );
  assert.equal(outbox.length, 1, 'transisi ke handled mengantrekan tepat satu email');
  const mail = outbox[0]!;
  assert.equal(mail.recipient_email, recipient);
  assert.match(mail.subject, /Permintaan penghapusan data selesai ditangani/);
  assert.ok(mail.text_body.includes('Permintaan penghapusan data'), 'email memuat jenis permintaan manusiawi');
  assert.ok(mail.text_body.includes(outcomeNote), 'email memuat catatan hasil sebagai isi balasan');
  assert.ok(mail.text_body.includes('SMK Nusantara (contoh)'), 'email memuat identitas organisasi');
  assert.ok(mail.text_body.includes('Svara (contoh)'), 'email memuat identitas platform');
  assert.ok(!mail.text_body.includes(requesterNote), 'catatan awal pemohon tidak ikut dalam email');
  assert.ok(!mail.html_body.includes(requesterNote), 'catatan awal pemohon tidak ikut dalam HTML email');

  const savedAgain = await request(`/admin/data-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    cookie,
    body: { status: 'handled', outcome_note: outcomeNote, response_channel: 'email' },
  });
  assert.equal(savedAgain.status, 200, savedAgain.text);
  const afterSaveAgain = await all<{ id: string }>(
    'SELECT id FROM email_outbox WHERE kind = ? AND recipient_email = ?',
    'data_request_outcome',
    recipient,
  );
  assert.equal(afterSaveAgain.length, 1, 'simpan ulang status handled tidak mengantrekan email kedua');
});

test('kontak bukan email valid menolak status handled dengan 422 tanpa antrean email', async () => {
  const cookie = await login('admin@svara.local');
  const beforeCount = await get<{ count: number }>("SELECT COUNT(*)::int AS count FROM email_outbox WHERE kind = 'data_request_outcome'");
  const created = await request('/data-requests', {
    method: 'POST',
    body: { type: 'access', contact: '0812-0000-1111', note: 'Minta salinan data.' },
  });
  assert.equal(created.status, 201, created.text);
  const id = (created.json.data as { id: string }).id;
  const patched = await request(`/admin/data-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    cookie,
    body: { status: 'handled', outcome_note: 'Salinan data sudah disiapkan.', response_channel: 'email' },
  });
  assert.equal(patched.status, 422, patched.text);
  assert.equal(patched.json.code, 'validation_error');
  assert.match(patched.json.error ?? '', /alamat email yang valid.*bukti balasan email/);
  const stored = await get<{ status: string }>('SELECT status FROM data_requests WHERE id = ?', id);
  assert.equal(stored?.status, 'pending', 'validasi gagal tidak menyimpan status handled');
  const afterCount = await get<{ count: number }>("SELECT COUNT(*)::int AS count FROM email_outbox WHERE kind = 'data_request_outcome'");
  assert.equal(afterCount?.count, beforeCount?.count, 'validasi gagal tidak mengantrekan email');
});

test('penolakan mengantrekan email pemberitahuan ke kontak pemohon', async () => {
  const cookie = await login('admin@svara.local');
  const recipient = `ditolak-${Date.now()}@example.org`;
  const created = await request('/data-requests', {
    method: 'POST',
    body: { type: 'deletion', contact: recipient, note: 'Mohon hapus data saya.', organization_id: 'org_smk' },
  });
  assert.equal(created.status, 201, created.text);
  const id = (created.json.data as { id: string }).id;
  const patched = await request(`/admin/data-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    cookie,
    body: { status: 'rejected', outcome_note: 'Data masih dalam masa retensi.' },
  });
  assert.equal(patched.status, 200, patched.text);
  assert.equal((patched.json.data as { rejection_notified?: boolean }).rejection_notified, true);
  const outbox = await all<{ kind: string; subject: string; text_body: string }>(
    'SELECT kind, subject, text_body FROM email_outbox WHERE kind = ? AND recipient_email = ?',
    'data_request_rejected',
    recipient,
  );
  assert.equal(outbox.length, 1, 'satu penolakan = satu email');
  assert.match(outbox[0]!.subject, /tidak dapat dipenuhi/);
  assert.match(outbox[0]!.text_body, /Data masih dalam masa retensi/);
  assert.ok(!outbox[0]!.text_body.includes('Mohon hapus data saya'), 'catatan awal pemohon tidak ikut');

  // Simpan ulang status yang sama bukan transisi baru; tidak ada email kedua.
  await request(`/admin/data-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    cookie,
    body: { status: 'rejected', outcome_note: 'Data masih dalam masa retensi.' },
  });
  const again = await all<{ id: string }>('SELECT id FROM email_outbox WHERE kind = ? AND recipient_email = ?', 'data_request_rejected', recipient);
  assert.equal(again.length, 1, 'penolakan berulang tidak menggandakan email');
});

test('undangan dengan email menyimpan placeholder, mendekripsi tautan asli saat kirim, dan tidak menyimpan token mentah', async () => {
  const cookie = await login('creator.a@svara.local');
  const created = await request('/surveys/s_demo2/invitations', {
    method: 'POST',
    cookie,
    body: { label: 'Peserta email', expires_at: '2099-01-01', recipient_email: 'peserta.undangan@example.org' },
  });
  assert.equal(created.status, 201, created.text);
  const payload = created.json.data as {
    token: string;
    invitation: { id: string; recipient_email?: string | null; email_status?: string | null };
  };
  assert.equal(payload.invitation.recipient_email, 'peserta.undangan@example.org');
  assert.equal(payload.invitation.email_status, 'queued');

  const queued = await get<{ recipient_email: string; text_body: string; html_body: string; status: string }>(
    "SELECT recipient_email, text_body, html_body, status FROM email_outbox WHERE invitation_id = ? AND kind = 'invitation'",
    payload.invitation.id,
  );
  assert.equal(queued?.recipient_email, 'peserta.undangan@example.org');
  assert.equal(queued?.status, 'queued');
  assert.ok(queued?.text_body.includes('{{INVITATION_URL}}'), 'body antrean memakai placeholder tautan');
  assert.ok(!queued?.text_body.includes(payload.token), 'teks email tidak memuat token mentah');
  assert.ok(!queued?.html_body.includes(payload.token), 'HTML email tidak memuat token mentah');

  const boot = await request('/bootstrap', { cookie });
  assert.equal(boot.status, 200, boot.text);
  const invitations = (boot.json.data as { invitations: Array<Record<string, unknown>> }).invitations;
  const row = invitations.find((invitation) => invitation.id === payload.invitation.id);
  assert.equal(row?.email_status, 'queued');
  assert.equal(row?.recipient_email, 'peserta.undangan@example.org');
  assert.equal(row?.token, payload.token, 'bootstrap pengelola membuka ciphertext token undangan');

  const sent: EmailMessage[] = [];
  const outcome = await processEmailOutbox({ sender: fakeSender((mail) => { sent.push(mail); }), batchSize: 20 });
  assert.ok(outcome.sent >= 1);
  const invitationMail = sent.find((mail) => mail.to === 'peserta.undangan@example.org');
  assert.ok(invitationMail);
  assert.ok(invitationMail.text.includes(`/s/${payload.token}`), 'email terkirim memakai tautan token asli');
  assert.ok(invitationMail.html.includes(`/s/${payload.token}`), 'HTML terkirim memakai tautan token asli');
  const bootAfter = await request('/bootstrap', { cookie });
  const invitationsAfter = (bootAfter.json.data as { invitations: Array<Record<string, unknown>> }).invitations;
  assert.equal(invitationsAfter.find((invitation) => invitation.id === payload.invitation.id)?.email_status, 'sent');
});

test('kunci token salah membuat email undangan retry dan tetap terkirim setelah konfigurasi diperbaiki', async () => {
  const cookie = await login('creator.a@svara.local');
  const recipient = `kunci-salah-${Date.now()}@example.org`;
  const created = await request('/surveys/s_demo2/invitations', {
    method: 'POST',
    cookie,
    body: { label: 'Peserta kunci salah', expires_at: '2099-01-01', recipient_email: recipient },
  });
  assert.equal(created.status, 201, created.text);
  const payload = created.json.data as { token: string; invitation: { id: string } };

  const originalKey = process.env.PUBLIC_LINK_TOKEN_KEY;
  process.env.PUBLIC_LINK_TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');
  try {
    await processEmailOutbox({ sender: fakeSender(() => {}), batchSize: 100 });
  } finally {
    if (originalKey === undefined) delete process.env.PUBLIC_LINK_TOKEN_KEY;
    else process.env.PUBLIC_LINK_TOKEN_KEY = originalKey;
  }

  const retried = await get<{ status: string; last_error: string | null; next_attempt_at: string | null }>(
    'SELECT status, last_error, next_attempt_at FROM email_outbox WHERE invitation_id = ?',
    payload.invitation.id,
  );
  assert.equal(retried?.status, 'queued', 'kunci salah bukan kegagalan permanen');
  assert.match(retried?.last_error ?? '', /kunci konfigurasi/u);
  assert.ok(retried?.next_attempt_at, 'percobaan berikutnya tetap dijadwalkan');

  const sent: EmailMessage[] = [];
  const future = new Date(Date.now() + 2 * 60_000);
  await processEmailOutbox({ sender: fakeSender((mail) => { sent.push(mail); }), now: future, batchSize: 100 });
  const mail = sent.find((item) => item.to === recipient);
  assert.ok(mail);
  assert.ok(mail.text.includes(`/s/${payload.token}`));
  const finished = await get<{ status: string }>('SELECT status FROM email_outbox WHERE invitation_id = ?', payload.invitation.id);
  assert.equal(finished?.status, 'sent');
});
