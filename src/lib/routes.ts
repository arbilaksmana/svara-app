/** Satu sumber untuk semua tautan. Tidak ada hardcoded href di komponen. */

export const ROUTE_IDS = [
  'home',
  'login',
  'register',
  'onboarding',
  'forgot-password',
  'reset-password',
  'resend-verification',
  'creator-list',
  'creator-susun',
  'creator-edit',
  'creator-preview',
  'creator-publish',
  'creator-share',
  'creator-results',
  'creator-settings',
  'creator-history',
  'respondent-code',
  'respondent-intro',
  'respondent-form',
  'respondent-review',
  'respondent-receipt',
  'admin-summary',
  'admin-accounts',
  'admin-audit',
  'admin-integration',
  'admin-requests',
  'admin-org',
  'admin-org-summary',
  'admin-org-members',
  'admin-org-evidence',
  'admin-org-data-requests',
  'privacy',
  'terms',
  'integration-docs',
  'notfound',
] as const;

export type RouteId = (typeof ROUTE_IDS)[number];

export const SURVEY_IDS = ['s_demo1', 's_demo2'] as const;
export type SurveyId = (typeof SURVEY_IDS)[number];

export const DEMO_TOKENS = ['link-umum-demo', 'link-umum-perpus', 'undangan-demo', 'undangan-perpus'] as const;

export const ROUTES = {
  home: '/',
  login: '/auth/login',
  register: '/auth/register',
  onboarding: '/onboarding',
  forgotPassword: '/auth/forgot-password',
  resetPassword: '/auth/reset-password',
  resendVerification: '/auth/resend-verification',
  creator: '/creator',
  /** Daftar survei lingkup organisasi untuk org_admin, memakai chrome dasbor yang sama. */
  creatorOrg: '/creator/org',
  creatorSusun: (id: string) => `/creator/surveys/${id}/susun`,
  creatorEdit: (id: string) => `/creator/surveys/${id}/edit`,
  creatorPreview: (id: string) => `/creator/surveys/${id}/preview`,
  creatorPublish: (id: string) => `/creator/surveys/${id}/publish`,
  creatorShare: (id: string) => `/creator/surveys/${id}/share`,
  creatorResults: (id: string) => `/creator/surveys/${id}/results`,
  creatorSettings: (id: string) => `/creator/surveys/${id}/settings`,
  creatorHistory: (id: string) => `/creator/surveys/${id}/history`,
  respondentCode: '/s',
  respondentIntro: (token: string) => `/s/${token}`,
  respondentForm: (token: string) => `/s/${token}/form`,
  respondentReview: (token: string) => `/s/${token}/review`,
  respondentReceipt: (token: string) => `/s/${token}/receipt`,
  admin: '/admin',
  adminAccounts: '/admin/accounts',
  adminAudit: '/admin/audit',
  adminIntegration: '/admin/integration',
  adminRequests: '/admin/requests',
  adminOrg: '/admin/org',
  /** Ringkasan statistik organisasi sendiri untuk org_admin. */
  adminOrgSummary: '/admin/org/ringkasan',
  adminOrgMembers: '/admin/org/anggota',
  adminOrgEvidence: '/admin/org/evidence',
  adminOrgDataRequests: '/admin/org/permintaan-data',
  /** Tautan konfirmasi hapus akun dari email; token dibaca dari query. */
  accountDeletionConfirm: '/akun/hapus/konfirmasi',
  privacy: '/privacy',
  terms: '/terms',
  integrationDocs: '/integration',
} as const;

/**
 * Rumah per peran; satu-satunya peta "sesudah masuk mendarat di mana". `org_admin` mengelola
 * organisasinya di `/admin/org` dan survei organisasinya di `/creator/org` (tautan sidebar).
 */
export type HomeRole = 'super_admin' | 'admin' | 'org_admin' | 'creator';

export function homeForRole(role: HomeRole | null | undefined): string {
  if (role === 'admin' || role === 'super_admin') return ROUTES.admin;
  if (role === 'org_admin') return ROUTES.adminOrg;
  return ROUTES.creator;
}

export type OnboardingSearchParams = Record<string, string | string[] | undefined>;

/** Rekonstruksi path `/onboarding` beserta query-nya dari searchParams Next.js. */
export function onboardingPathWithSearch(searchParams: OnboardingSearchParams): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === 'string') query.append(key, value);
    else if (Array.isArray(value)) for (const item of value) query.append(key, item);
  }
  const serialized = query.toString();
  return serialized ? `${ROUTES.onboarding}?${serialized}` : ROUTES.onboarding;
}

/** Redirect tamu dari `/onboarding` ke login tanpa membuang nested `next` dan query lain. */
export function loginRedirectForOnboarding(searchParams: OnboardingSearchParams): string {
  return `${ROUTES.login}?next=${encodeURIComponent(onboardingPathWithSearch(searchParams))}`;
}

/**
 * Tujuan `next` sesudah login. Hanya path relatif satu garis miring (menolak "//host", skema,
 * dan backslash) dengan panjang wajar, dan harus berada di area kerja peran akun yang masuk;
 * selain itu pemanggil jatuh ke homeForRole sehingga tidak ada open redirect.
 */
export function safeLoginNext(next: string | null | undefined, role: 'super_admin' | 'admin' | 'org_admin' | 'creator'): string | null {
  if (!next || next.length > 200) return null;
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  // Kanonikalisasi dulu: parser URL menormalkan segmen titik (termasuk varian terenkode %2e),
  // sehingga '/creator/../admin' tidak bisa kabur dari area peran hanya karena prefix mentah cocok.
  let url: URL;
  try {
    url = new URL(next, 'https://svara.invalid');
  } catch {
    return null;
  }
  const pathOnly = url.pathname;
  // `/creator/org` adalah permukaan daftar survei organisasi untuk org_admin. Creator anggota
  // organisasi tetap bekerja di `/creator` personalnya, jadi next ke permukaan itu ditolak.
  if (role === 'creator' && (pathOnly === ROUTES.creatorOrg || pathOnly.startsWith(`${ROUTES.creatorOrg}/`))) return null;
  const prefixes: readonly string[] =
    role === 'super_admin' || role === 'admin' ? ['/admin'] : role === 'org_admin' ? ['/admin/org', '/creator'] : ['/creator'];
  return prefixes.some((prefix) => pathOnly === prefix || pathOnly.startsWith(`${prefix}/`)) ? `${pathOnly}${url.search}${url.hash}` : null;
}

export interface PostLoginAccount {
  role: HomeRole;
  organizationId?: string | null;
  organization_id?: string | null;
  inviteOnboardingDismissedAt?: string | null;
  invite_onboarding_dismissed_at?: string | null;
}

/**
 * Buka satu lapisan `/onboarding?next=...` yang memang dibuat alur login onboarding.
 * Nested next tetap divalidasi penuh lewat safeLoginNext; `/onboarding` polos atau nested
 * berlapis/open redirect tidak menghasilkan apa pun sehingga pemanggil jatuh ke rumah peran.
 */
function safeNextInsideOnboarding(next: string | null | undefined, role: HomeRole): string | null {
  if (!next || next.length > 200 || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  let url: URL;
  try {
    url = new URL(next, 'https://svara.invalid');
  } catch {
    return null;
  }
  if (url.pathname !== ROUTES.onboarding) return null;
  return safeLoginNext(url.searchParams.get('next'), role);
}

/**
 * Tujuan sesudah masuk untuk semua jalur autentikasi (email maupun Google).
 * Creator tanpa organisasi yang belum melewati onboarding diarahkan ke `/onboarding`
 * sambil membawa `?next=` yang sah; peran lain langsung ke tujuan kerjanya.
 */
export function postLoginDestination(account: PostLoginAccount, next?: string | null): string {
  const safeNext = safeLoginNext(next, account.role) ?? safeNextInsideOnboarding(next, account.role);
  const organizationId = account.organizationId ?? account.organization_id ?? null;
  const dismissedAt = account.inviteOnboardingDismissedAt ?? account.invite_onboarding_dismissed_at ?? null;
  if (account.role === 'creator' && !organizationId && !dismissedAt) {
    return safeNext ? `${ROUTES.onboarding}?next=${encodeURIComponent(safeNext)}` : ROUTES.onboarding;
  }
  return safeNext ?? homeForRole(account.role);
}

/** Simpan ?state= saat berpindah halaman agar satu skenario bisa diikuti. */
export function withState(to: string, state: string | null): string {
  if (!state || state === 'default') return to;
  const [path, hash] = to.split('#', 2);
  const query = `${path}${path.includes('?') ? '&' : '?'}state=${encodeURIComponent(state)}`;
  return hash ? `${query}#${hash}` : query;
}

/** Tautan privasi yang membawa konteks organisasi; dokumen tidak aktif tetap jatuh ke picker generik di /privacy. */
export function privacyRouteForOrganization(organizationId: string): string {
  return `${ROUTES.privacy}?org=${encodeURIComponent(organizationId)}`;
}
