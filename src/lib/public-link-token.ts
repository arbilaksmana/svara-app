const keyFor = (surveyId: string) => `svara.public-link-token.${surveyId}`;

/**
 * Token yang diingat di sessionStorage beserta baris public_links pemiliknya.
 * `linkId` null berarti pemilik tidak diketahui (token dari publish atau nilai lawas
 * berformat string polos) dan dipetakan ke baris versi terbit terbaru saat dibaca.
 */
export interface StoredPublicLinkToken {
  linkId: string | null;
  token: string;
}

/** Nilai lawas adalah token string polos; nilai baru adalah JSON { linkId, token }. */
export function parseStoredPublicLinkToken(value: string | null): StoredPublicLinkToken | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && typeof (parsed as { token?: unknown }).token === 'string') {
      const record = parsed as { linkId?: unknown; token: string };
      if (!record.token) return null;
      return { linkId: typeof record.linkId === 'string' ? record.linkId : null, token: record.token };
    }
  } catch {
    // Bukan JSON: nilai lawas berformat token string polos.
  }
  return { linkId: null, token: value };
}

/**
 * Baris public_links pemilik token yang diingat. Id yang cocok selalu menang; token tanpa id
 * (publish atau nilai lawas) milik baris versi terbit terbaru. Id yang tidak lagi ada di daftar
 * tidak dipaksakan ke baris lain agar token tidak tampil pada tautan yang salah.
 */
export function resolvePublicLinkTokenLinkId(
  stored: StoredPublicLinkToken | null,
  links: ReadonlyArray<{ id: string; version_id: string }>,
  latestPublishedVersionId: string | null | undefined,
): string | null {
  if (!stored) return null;
  if (stored.linkId) return links.some((link) => link.id === stored.linkId) ? stored.linkId : null;
  if (!latestPublishedVersionId) return null;
  return links.find((link) => link.version_id === latestPublishedVersionId)?.id ?? null;
}

export function rememberPublicLinkToken(surveyId: string, token: string, linkId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const stored: StoredPublicLinkToken = { linkId: linkId ?? null, token };
    window.sessionStorage.setItem(keyFor(surveyId), JSON.stringify(stored));
  } catch {
    // sessionStorage dapat ditolak pada mode privat; tombol cetak ulang tetap menjadi jalur cadangan.
  }
}

export function readPublicLinkToken(surveyId: string): StoredPublicLinkToken | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseStoredPublicLinkToken(window.sessionStorage.getItem(keyFor(surveyId)));
  } catch {
    return null;
  }
}

export function absoluteRespondentUrl(token: string): string {
  const path = `/s/${token}`;
  return typeof window === 'undefined' ? path : `${window.location.origin}${path}`;
}
