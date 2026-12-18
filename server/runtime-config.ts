/**
 * Validasi konfigurasi awal proses API. Setiap masalah dikembalikan sebagai pesan yang dapat langsung
 * dibaca operator; pesan tidak pernah memuat nilai variabel karena sebagian nilai adalah rahasia.
 *
 * Urutan yang dituju: rahasia terlarang (seed) → cookie/session → public link key → storage → auth.
 * DATABASE_URL divalidasi modul `db.ts` saat impor karena pool dibuat di sana.
 */

const SESSION_TTL_MIN = 1;
const SESSION_TTL_MAX = 168;

/**
 * PUBLIC_LINK_TOKEN_KEY wajib di produksi: tanpa kunci, tautan umum/undangan tidak dapat tampil ulang
 * dan undangan lewat email ditolak 503 (`server/routes/surveys.ts`). Kunci yang diisi tetapi salah
 * format juga ditolak agar tidak berubah menjadi kegagalan saat permintaan pertama.
 */
export function publicLinkKeyProblem(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.PUBLIC_LINK_TOKEN_KEY?.trim() ?? '';
  if (!raw) {
    return env.NODE_ENV === 'production'
      ? 'PUBLIC_LINK_TOKEN_KEY wajib diisi di produksi (32 byte base64). Tanpa kunci, tautan umum/undangan tidak dapat tampil ulang dan email undangan ditolak.'
      : null;
  }
  return Buffer.from(raw, 'base64').length === 32 ? null : 'PUBLIC_LINK_TOKEN_KEY harus berupa 32 byte dalam base64.';
}

/**
 * SESSION_TTL_HOURS di luar 1-168 diam-diam dipakai sebagai 8 jam oleh `server/auth.ts`; pada produksi
 * nilai yang diketik salah harus terlihat, bukan aktif dengan masa sesi lain.
 */
export function sessionTtlProblem(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.SESSION_TTL_HOURS?.trim() ?? '';
  if (!raw) return null;
  const value = Number(raw);
  if (Number.isFinite(value) && value >= SESSION_TTL_MIN && value <= SESSION_TTL_MAX) return null;
  return `SESSION_TTL_HOURS harus angka ${SESSION_TTL_MIN}-${SESSION_TTL_MAX}; nilai tidak valid ditolak.`;
}

/**
 * Peringatan saat email belum dikonfigurasi. Di produksi antrean berhenti tanpa mengirim apa pun
 * (`server/email-queue.ts` processEmailOutbox dengan sender mode disabled), jadi undangan, verifikasi,
 * reset sandi, dan notifikasi tidak pernah terkirim walau server tetap hidup.
 */
export function emailDisabledWarning(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NODE_ENV !== 'production') return null;
  const missing = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'].filter((name) => !(env[name]?.trim() ?? ''));
  if (missing.length === 0) return null;
  return `[email] email nonaktif: ${missing.join(', ')} kosong; antrean tidak dikirim (undangan, verifikasi, reset sandi, notifikasi).`;
}
