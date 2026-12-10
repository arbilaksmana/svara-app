const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/** Normalisasi sama dengan server: trim + lowercase; null berarti input bukan email yang aman/valid. */
export function normalizeRespondentEmail(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (value.length < 3 || value.length > 254 || !EMAIL_RE.test(value) || /[\r\n]/u.test(value)) return null;
  return value;
}

export function respondentEmailError(raw: string): string | null {
  if (!raw.trim()) return 'Email responden wajib diisi.';
  return normalizeRespondentEmail(raw) ? null : 'Gunakan format email yang valid, misalnya nama@domain.';
}
