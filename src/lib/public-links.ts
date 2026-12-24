import { resolvePublicLinkTokenLinkId, type StoredPublicLinkToken } from './public-link-token';

export const CONTINUABLE_CLOSE_REASONS = ['superseded', 'closed'] as const;

type LinkLike = {
  status: string;
  closed_reason?: string | null;
  expires_at: string | null;
};

type VersionLike = {
  id: string;
  status: string;
  number: number;
};

type SurveyLike = {
  status: string;
  current_version_id: string | null;
};

export interface PublicLinkEffectiveState {
  active: boolean;
  remapped: boolean;
  continuable: boolean;
  label: 'Aktif' | 'Tidak aktif';
  detail: string | null;
}

export function publicLinkExpired(link: Pick<LinkLike, 'status' | 'expires_at'>, now = Date.now()): boolean {
  return link.status === 'expired' || (link.expires_at !== null && Date.parse(link.expires_at) < now);
}

export function continuablePublicLinkClose(reason: string | null | undefined): boolean {
  return CONTINUABLE_CLOSE_REASONS.some((item) => item === reason);
}

/**
 * Status yang dilihat creator harus mengikuti resolvePublicContext: tautan 'closed' hanya aktif lagi
 * bila alasan penutupannya continuable, versi acuannya sudah tidak terbit, survei sedang terbit, dan
 * memang ada versi terbit yang lebih baru. Arsip, pencabutan, dan kedaluwarsa tidak pernah di-remap.
 */
export function publicLinkEffectiveState({
  link,
  version,
  survey,
  latestPublishedVersion,
}: {
  link: LinkLike;
  version: VersionLike | undefined;
  survey: SurveyLike | undefined;
  latestPublishedVersion: VersionLike | undefined;
}): PublicLinkEffectiveState {
  const expired = publicLinkExpired(link);
  const continuable = link.status === 'closed' && continuablePublicLinkClose(link.closed_reason) && !expired;
  const remapped = Boolean(
    continuable &&
      version &&
      survey &&
      latestPublishedVersion &&
      version.status !== 'published' &&
      survey.status === 'published' &&
      survey.current_version_id !== version.id &&
      latestPublishedVersion.number > version.number,
  );
  if (remapped) {
    return { active: true, remapped: true, continuable, label: 'Aktif', detail: 'Diarahkan ke versi terbit terbaru' };
  }
  if (continuable) {
    return {
      active: false,
      remapped: false,
      continuable,
      label: 'Tidak aktif',
      detail: 'Tautan aktif lagi saat versi baru diterbitkan.',
    };
  }
  const active = Boolean(
    !expired &&
      link.status === 'active' &&
      version?.status === 'published' &&
      survey?.status === 'published',
  );
  return {
    active,
    remapped: false,
    continuable,
    label: active ? 'Aktif' : 'Tidak aktif',
    detail: active ? null : 'Tautan nonaktif tidak menerima jawaban.',
  };
}

/**
 * Tautan umum yang harus dibagikan creator: tautan aktif milik versi terbit terbaru, atau tautan aktif lain.
 * `token` null berarti tautannya berlaku tetapi alamatnya tidak lagi diketahui browser ini.
 */
export function canonicalPublicLink<Link extends LinkLike & { id: string; version_id: string; token?: string | null }>({
  links,
  versions,
  survey,
  latestPublishedVersion,
  stored,
}: {
  links: readonly Link[];
  versions: readonly VersionLike[];
  survey: SurveyLike | undefined;
  latestPublishedVersion: VersionLike | undefined;
  stored: StoredPublicLinkToken | null;
}): { link: Link; state: PublicLinkEffectiveState; token: string | null } | null {
  const active = links
    .map((link) => ({
      link,
      state: publicLinkEffectiveState({ link, version: versions.find((version) => version.id === link.version_id), survey, latestPublishedVersion }),
    }))
    .filter(({ state }) => state.active);
  const canonical = active.find(({ link }) => link.version_id === latestPublishedVersion?.id) ?? active[0];
  if (!canonical) return null;
  // Token tersimpan hanya milik satu baris: baris dengan id yang tersimpan, atau baris versi terbit
  // terbaru untuk token tanpa id (publish / nilai sessionStorage lawas).
  const storedIsCanonical = resolvePublicLinkTokenLinkId(stored, links, latestPublishedVersion?.id) === canonical.link.id;
  return { ...canonical, token: canonical.link.token || (storedIsCanonical && stored ? stored.token : null) };
}
