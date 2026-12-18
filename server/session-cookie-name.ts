/** Nama cookie dibatasi karakter token sederhana agar aman dipakai di header dan mudah dikenali operator. */
const SESSION_COOKIE_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u;

/**
 * Nama cookie sesi. Default tetap `svara_session`; instance lokal paralel wajib memakai nama unik
 * karena browser tidak memisahkan cookie berdasarkan port.
 */
export function sessionCookieName(env: { SESSION_COOKIE_NAME?: string | undefined } = process.env): string {
  const value = env.SESSION_COOKIE_NAME?.trim();
  if (!value) return 'svara_session';
  if (!SESSION_COOKIE_NAME_PATTERN.test(value)) {
    throw new Error('SESSION_COOKIE_NAME hanya boleh berisi 1-64 karakter huruf ASCII, angka, garis bawah, atau strip.');
  }
  return value;
}
