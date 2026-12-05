const keyFor = (surveyId: string) => `svara.public-link-token.${surveyId}`;

export function rememberPublicLinkToken(surveyId: string, token: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(keyFor(surveyId), token);
  } catch {
    // sessionStorage dapat ditolak pada mode privat; tombol cetak ulang tetap menjadi jalur cadangan.
  }
}

export function readPublicLinkToken(surveyId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(keyFor(surveyId));
  } catch {
    return null;
  }
}

export function absoluteRespondentUrl(token: string): string {
  const path = `/s/${token}`;
  return typeof window === 'undefined' ? path : `${window.location.origin}${path}`;
}
