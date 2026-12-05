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
