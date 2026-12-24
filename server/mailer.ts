import nodemailer from 'nodemailer';

export const INVITATION_URL_PLACEHOLDER = '{{INVITATION_URL}}';
export const EXPORT_ARTIFACT_URL_PLACEHOLDER = '{{EXPORT_ARTIFACT_URL}}';
export const ACCOUNT_DELETION_URL_PLACEHOLDER = '{{ACCOUNT_DELETION_URL}}';

/** Pesan lengkap yang disimpan antrean dan diserahkan ke driver pengirim. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendResult {
  mode: 'smtp' | 'log';
  messageId: string | null;
}

export interface MailSender {
  mode: 'smtp' | 'log' | 'disabled';
  send(message: EmailMessage): Promise<SendResult>;
  close(): void;
}

export interface MailerConfig {
  mode: 'smtp' | 'log' | 'disabled';
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  dailyLimit: number;
  missing: string[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function intEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

export function recipientEmailOrNull(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  if (value.length > 254 || value.length < 3 || !EMAIL_RE.test(value) || /[\r\n]/u.test(value)) return null;
  return value;
}

/** Konfigurasi SMTP dibaca ulang setiap pemanggilan agar test dan deployment tidak menyimpan rahasia di modul. */
export function mailerConfig(env: NodeJS.ProcessEnv = process.env): MailerConfig {
  const host = env.SMTP_HOST?.trim() ?? '';
  const user = env.SMTP_USER?.trim() ?? '';
  const pass = env.SMTP_PASS ?? '';
  const from = env.SMTP_FROM?.trim() ?? '';
  const missing: string[] = [];
  if (!host) missing.push('SMTP_HOST');
  if (!user) missing.push('SMTP_USER');
  if (!pass) missing.push('SMTP_PASS');
  if (!from) missing.push('SMTP_FROM');
  const configured = missing.length === 0;
  const production = env.NODE_ENV === 'production';
  return {
    mode: configured ? 'smtp' : production ? 'disabled' : 'log',
    host,
    port: intEnv(env.SMTP_PORT, 587, 1, 65_535),
    user,
    pass,
    from,
    dailyLimit: intEnv(env.EMAIL_DAILY_LIMIT, 100, 1, 10_000),
    missing,
  };
}

/** Driver email. Mode log sengaja tidak menulis isi/subjek/penerima agar token dan data personal tidak masuk log. */
export function createMailSender(env: NodeJS.ProcessEnv = process.env): MailSender {
  const config = mailerConfig(env);
  if (config.mode === 'disabled') {
    return {
      mode: 'disabled',
      async send() {
        throw new Error(`SMTP belum dikonfigurasi (${config.missing.join(', ')}).`);
      },
      close() {},
    };
  }
  if (config.mode === 'log') {
    return {
      mode: 'log',
      async send() {
        console.info('[email] driver log aktif: email tidak dikirim ke penerima');
        return { mode: 'log', messageId: null };
      },
      close() {},
    };
  }
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    requireTLS: config.port !== 465,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    mode: 'smtp',
    async send(message) {
      const info = await transporter.sendMail({
        from: config.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      return { mode: 'smtp', messageId: typeof info.messageId === 'string' ? info.messageId : null };
    },
    close() {
      transporter.close();
    },
  };
}

/** Origin web pertama yang valid; APP_ORIGIN deployment boleh berisi beberapa origin dipisah koma. */
export function appOrigin(env: NodeJS.ProcessEnv = process.env): string {
  for (const candidate of (env.APP_ORIGIN ?? '').split(',')) {
    const value = candidate.trim().replace(/\/+$/u, '');
    if (/^https?:\/\/[^\s/]+(?::\d+)?$/u.test(value)) return value;
  }
  return 'http://127.0.0.1:3000';
}

export function absoluteAppUrl(path: string, env: NodeJS.ProcessEnv = process.env): string {
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${appOrigin(env)}${suffix}`;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function jakartaTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(date)} WIB`;
}

function htmlShell(title: string, bodyHtml: string, footerHtml: string): string {
  return `<!doctype html>
<html lang="id">
  <body style="margin:0;padding:24px;background:#f7f7f7;font-family:Arial,Helvetica,sans-serif;color:#313131;line-height:1.5">
    <main style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #dcdcdc;border-radius:12px;padding:24px">
      <h1 style="margin:0 0 16px;font-size:22px;line-height:1.25;color:#313131">${escapeHtml(title)}</h1>
      ${bodyHtml}
      <hr style="border:0;border-top:1px solid #dcdcdc;margin:24px 0 16px">
      <div style="font-size:12px;color:#747474">${footerHtml}</div>
    </main>
  </body>
</html>`;
}

function button(url: string, label: string): string {
  return `<p style="margin:20px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#0064d2;color:#ffffff;text-decoration:none;border-radius:8px;padding:10px 18px;font-weight:700">${escapeHtml(label)}</a></p>`;
}

type AuthLinkInput = { url: string; validForSeconds: number; now?: Date };

function linkValidity({ validForSeconds, now = new Date() }: AuthLinkInput): string {
  const minutes = Math.round(validForSeconds / 60);
  const duration = minutes % 60 === 0 ? `${minutes / 60} jam` : `${minutes} menit`;
  return `Tautan ini berlaku ${duration}, sampai ${jakartaTime(new Date(now.getTime() + validForSeconds * 1000).toISOString())}.`;
}

function authLinkEmail(input: AuthLinkInput, copy: {
  subject: string;
  title: string;
  intro: string;
  action: string;
  ignore: string;
  reason: string;
}): { subject: string; text: string; html: string } {
  const validity = linkValidity(input);
  const text = `Halo,

${copy.intro}

${copy.action}: ${input.url}

${validity}

${copy.ignore}`;
  const body = `
      <p style="margin:0 0 12px">Halo,</p>
      <p style="margin:0 0 12px">${escapeHtml(copy.intro)}</p>
      ${button(input.url, copy.action)}
      <p style="margin:0 0 12px">${escapeHtml(validity)}</p>
      <p style="margin:0">${escapeHtml(copy.ignore)}</p>`;
  return { subject: copy.subject, text, html: htmlShell(copy.title, body, escapeHtml(copy.reason)) };
}

export function verificationEmail(input: AuthLinkInput): { subject: string; text: string; html: string } {
  return authLinkEmail(input, {
    subject: 'Verifikasi email akun Svara',
    title: 'Verifikasi email Anda',
    intro: 'Buka tautan di bawah untuk memastikan alamat email akun Svara ini milik Anda.',
    action: 'Verifikasi email',
    ignore: 'Bila Anda tidak membuat akun Svara, abaikan email ini.',
    reason: 'Email ini dikirim karena alamat ini dipakai untuk akun Svara yang belum diverifikasi.',
  });
}

export function resetPasswordEmail(input: AuthLinkInput): { subject: string; text: string; html: string } {
  return authLinkEmail(input, {
    subject: 'Atur ulang kata sandi Svara',
    title: 'Atur ulang kata sandi',
    intro: 'Buka tautan di bawah untuk membuat kata sandi baru bagi akun Svara Anda.',
    action: 'Atur ulang kata sandi',
    ignore: 'Bila Anda tidak memintanya, abaikan email ini. Kata sandi Anda tidak berubah.',
    reason: 'Email ini dikirim karena ada permintaan mengatur ulang kata sandi untuk alamat ini.',
  });
}

export function responseNotificationEmail(input: {
  ownerName: string;
  surveyTitle: string;
  surveyId: string;
  submittedAt: string;
  env?: NodeJS.ProcessEnv;
}): { subject: string; text: string; html: string } {
  const env = input.env ?? process.env;
  const resultsUrl = absoluteAppUrl(`/creator/surveys/${input.surveyId}/results`, env);
  const settingsUrl = absoluteAppUrl(`/creator/surveys/${input.surveyId}/settings`, env);
  const subject = `Respons baru: ${input.surveyTitle}`.slice(0, 200);
  const when = jakartaTime(input.submittedAt);
  const text = `Halo ${input.ownerName},

Survei "${input.surveyTitle}" menerima satu respons baru pada ${when}.

Lihat ringkasan hasil: ${resultsUrl}

Email ini sengaja tidak memuat isi jawaban.

Anda menerima email ini karena notifikasi respons aktif untuk survei tersebut. Untuk berhenti berlangganan notifikasi survei ini, buka ${settingsUrl} lalu matikan "Kirim notifikasi respons baru".`;
  const footer = `Anda menerima email ini karena notifikasi respons aktif untuk survei ini. <a href="${escapeHtml(settingsUrl)}" style="color:#0064d2">Berhenti berlangganan notifikasi survei ini</a>.`;
  const body = `
      <p style="margin:0 0 12px">Halo ${escapeHtml(input.ownerName)},</p>
      <p style="margin:0 0 12px">Survei <strong>${escapeHtml(input.surveyTitle)}</strong> menerima satu respons baru pada ${escapeHtml(when)}.</p>
      <p style="margin:0 0 12px">Email ini sengaja tidak memuat isi jawaban.</p>
      ${button(resultsUrl, 'Lihat ringkasan hasil')}`;
  return { subject, text, html: htmlShell('Respons baru diterima', body, footer) };
}

export function dataRequestOutcomeEmail(input: {
  typeLabel: string;
  outcomeNote: string | null;
  responderName: string;
}): { subject: string; text: string; html: string } {
  const typeLabel = input.typeLabel.replace(/\s+/gu, ' ').trim() || 'data';
  const responderName = input.responderName.replace(/\s+/gu, ' ').trim() || 'Svara';
  const note = input.outcomeNote?.trim() || 'Pengelola tidak menambahkan catatan hasil.';
  const subject = `Permintaan ${typeLabel} selesai ditangani`.slice(0, 200);
  const text = `Halo,

Permintaan ${typeLabel} yang Anda kirim telah selesai ditangani.

${note}

Salam,
Tim ${responderName}`;
  const footer = 'Anda menerima email ini karena alamat ini dicantumkan sebagai kontak pada permintaan data di Svara.';
  const body = `
      <p style="margin:0 0 12px">Halo,</p>
      <p style="margin:0 0 12px">Permintaan <strong>${escapeHtml(typeLabel)}</strong> yang Anda kirim telah <strong>selesai ditangani</strong>.</p>
      <p style="margin:0 0 12px;white-space:pre-line">${escapeHtml(note)}</p>
      <p style="margin:0">Salam,<br>Tim ${escapeHtml(responderName)}</p>`;
  return { subject, text, html: htmlShell('Permintaan data selesai ditangani', body, footer) };
}

export function dataRequestRejectionEmail(input: {
  typeLabel: string;
  outcomeNote: string | null;
  responderName: string;
}): { subject: string; text: string; html: string } {
  const typeLabel = input.typeLabel.replace(/\s+/gu, ' ').trim() || 'data';
  const responderName = input.responderName.replace(/\s+/gu, ' ').trim() || 'Svara';
  const note = input.outcomeNote?.trim() || 'Pengelola tidak menambahkan catatan alasan.';
  const subject = `Permintaan ${typeLabel} tidak dapat dipenuhi`.slice(0, 200);
  const text = `Halo,

Permintaan ${typeLabel} yang Anda kirim tidak dapat dipenuhi.

${note}

Anda dapat menghubungi pengendali data melalui kanal kontak yang tercantum pada kebijakan privasi.

Salam,
Tim ${responderName}`;
  const footer = 'Anda menerima email ini karena alamat ini dicantumkan sebagai kontak pada permintaan data di Svara.';
  const body = `
      <p style="margin:0 0 12px">Halo,</p>
      <p style="margin:0 0 12px">Permintaan <strong>${escapeHtml(typeLabel)}</strong> yang Anda kirim <strong>tidak dapat dipenuhi</strong>.</p>
      <p style="margin:0 0 12px;white-space:pre-line">${escapeHtml(note)}</p>
      <p style="margin:0 0 12px">Anda dapat menghubungi pengendali data melalui kanal kontak yang tercantum pada kebijakan privasi.</p>
      <p style="margin:0">Salam,<br>Tim ${escapeHtml(responderName)}</p>`;
  return { subject, text, html: htmlShell('Permintaan data tidak dapat dipenuhi', body, footer) };
}

export function invitationEmail(input: {
  surveyTitle: string;
  label: string;
  invitationId: string;
  invitationUrl: string;
  code: string;
  expiresAt: string | null;
  env?: NodeJS.ProcessEnv;
}): { subject: string; text: string; html: string } {
  // SEC-10: tidak ada fallback ID undangan; pemanggil wajib memberi URL bertoken/placeholder.
  const url = input.invitationUrl;
  const subject = `Undangan survei: ${input.surveyTitle}`.slice(0, 200);
  const expiry = input.expiresAt ? `Tautan ini berlaku sampai ${jakartaTime(input.expiresAt)}.` : 'Tautan ini tidak memiliki batas waktu.';
  const text = `Halo,

Anda diundang mengisi survei "${input.surveyTitle}" untuk penugasan "${input.label}".

Buka undangan: ${url}
Kode undangan: ${input.code}
${expiry}

Satu undangan hanya dapat dipakai untuk satu respons final.`;
  const footer = 'Email ini dikirim karena pengelola survei memasukkan alamat Anda sebagai penerima undangan khusus.';
  const body = `
      <p style="margin:0 0 12px">Halo,</p>
      <p style="margin:0 0 12px">Anda diundang mengisi survei <strong>${escapeHtml(input.surveyTitle)}</strong> untuk penugasan <strong>${escapeHtml(input.label)}</strong>.</p>
      ${button(url, 'Buka undangan')}
      <p style="margin:0 0 8px">Kode undangan: <strong>${escapeHtml(input.code)}</strong></p>
      <p style="margin:0 0 12px">${escapeHtml(expiry)}</p>
      <p style="margin:0">Satu undangan hanya dapat dipakai untuk satu respons final.</p>`;
  return { subject, text, html: htmlShell('Undangan survei', body, footer) };
}

/**
 * Tautan konfirmasi hapus akun. Token mentah tidak pernah masuk body antrean: template hanya memuat
 * placeholder dan worker email menggantinya tepat sebelum pengiriman. Email ini tidak memuat nama
 * responden, judul survei, atau isi jawaban.
 */
export function accountDeletionEmail(input: {
  mode: 'delete_now' | 'export_first';
  expiresAt: string;
  deletionUrl: string;
}): { subject: string; text: string; html: string } {
  const modeLabel = input.mode === 'export_first' ? 'Ekspor data lalu hapus akun' : 'Hapus akun sekarang';
  const expires = jakartaTime(input.expiresAt);
  const subject = 'Konfirmasi penghapusan akun Svara';
  const text = `Halo,

Kami menerima permintaan untuk menghapus akun Svara yang memakai alamat email ini.

Mode: ${modeLabel}
Tautan berlaku sampai: ${expires}

Konfirmasi penghapusan: ${input.deletionUrl}

Setelah dikonfirmasi:
- Survei individu milik akun ini beserta respons dan data respondennya dihapus.
- Survei organisasi dialihkan ke admin organisasi lain yang aktif; bila tidak ada admin lain, penghapusan ditolak.
- Bila Anda memilih ekspor lebih dulu, tautan unduhan CSV tetap berlaku sampai masa berlakunya berakhir.

Jika Anda tidak meminta penghapusan, abaikan email ini. Akun tidak berubah tanpa konfirmasi dari tautan di atas.`;
  const footer = 'Email ini dikirim karena ada permintaan penghapusan akun dari sesi yang masuk ke akun ini.';
  const body = `
      <p style="margin:0 0 12px">Halo,</p>
      <p style="margin:0 0 12px">Kami menerima permintaan untuk menghapus akun Svara yang memakai alamat email ini.</p>
      <p style="margin:0 0 12px"><strong>Mode:</strong> ${escapeHtml(modeLabel)}<br><strong>Tautan berlaku sampai:</strong> ${escapeHtml(expires)}</p>
      ${button(input.deletionUrl, 'Konfirmasi penghapusan')}
      <p style="margin:0 0 8px">Setelah dikonfirmasi:</p>
      <ul style="margin:0 0 12px;padding-inline-start:20px">
        <li>Survei individu milik akun ini beserta respons dan data respondennya dihapus.</li>
        <li>Survei organisasi dialihkan ke admin organisasi lain yang aktif; bila tidak ada admin lain, penghapusan ditolak.</li>
        <li>Bila Anda memilih ekspor lebih dulu, tautan unduhan CSV tetap berlaku sampai masa berlakunya berakhir.</li>
      </ul>
      <p style="margin:0">Jika Anda tidak meminta penghapusan, abaikan email ini. Akun tidak berubah tanpa konfirmasi dari tautan di atas.</p>`;
  return { subject, text, html: htmlShell('Konfirmasi penghapusan akun', body, footer) };
}
