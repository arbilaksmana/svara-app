'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { BrandMark } from './Brand';
import { PlainLink, PolicyLinks } from './ui';
import { useToast } from './Toast';
import { ROUTES, homeForRole, privacyRouteForOrganization } from '../lib/routes';
import { allowNavigation, confirmIfDirty, useNavigationGuard } from '../lib/navigation-guard';
import { signOut, useStore } from '../lib/store';
import { activeNavTo, navPath, type NavEntry } from '../lib/nav';
import { AdminShell, CreatorShell, OrgAdminShell } from './AdminSidebar';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { DeleteAccountDialog } from './DeleteAccountDialog';

type ShellKind = 'public' | 'creator' | 'admin' | 'respondent';
export type { NavEntry };

/** Halaman super admin yang memakai chrome dasbor baru (sidebar bergrup). */
const ADMIN_CHROME_PATHS = new Set<string>([
  ROUTES.admin,
  ROUTES.adminAccounts,
  ROUTES.adminAudit,
  ROUTES.adminIntegration,
  ROUTES.adminRequests,
  ROUTES.adminOrgMembers,
]);

/** Halaman ruang organisasi yang memakai chrome dasbor yang sama, dengan menu org_admin. */
const ORG_CHROME_PATHS = new Set<string>([
  ROUTES.adminOrg,
  ROUTES.adminOrgSummary,
  ROUTES.adminOrgMembers,
  ROUTES.adminOrgEvidence,
  ROUTES.adminOrgDataRequests,
  ROUTES.creatorOrg,
]);

/** Dokumen legal memakai chrome ruang kerja hanya bila sesinya sudah diketahui; tamu tetap publik. */
const LEGAL_CHROME_PATHS = new Set<string>([ROUTES.privacy, ROUTES.terms]);

/* Tamu memakai tautan bagian landing; anchor absolut agar tetap benar dari halaman lain. */
const GUEST_NAV: NavEntry[] = [
  { to: `${ROUTES.home}#kemampuan`, label: 'Kemampuan' },
  { to: `${ROUTES.home}#persetujuan`, label: 'Persetujuan' },
  { to: `${ROUTES.home}#alur`, label: 'Alur' },
  { to: `${ROUTES.home}#faq`, label: 'FAQ' },
];

/* Ruang organisasi: hanya org_admin yang melihat entri ini. */
const ORG_NAV: NavEntry[] = [
  { to: ROUTES.adminOrgSummary, label: 'Ringkasan' },
  { to: ROUTES.adminOrg, label: 'Organisasi' },
  { to: ROUTES.adminOrgMembers, label: 'Anggota' },
  { to: ROUTES.adminOrgEvidence, label: 'Bukti pendukung' },
  { to: ROUTES.adminOrgDataRequests, label: 'Permintaan data' },
  { to: ROUTES.creatorOrg, label: 'Daftar survei', aliases: [`${ROUTES.creator}/surveys`] },
];

const NAV: Record<ShellKind, NavEntry[]> = {
  public: GUEST_NAV,
  creator: [
    { to: ROUTES.creator, label: 'Daftar survei' },
  ],
  admin: [
    { to: ROUTES.admin, label: 'Ringkasan' },
    { to: ROUTES.adminAccounts, label: 'Akun & izin' },
    { to: ROUTES.adminAudit, label: 'Log audit' },
    { to: ROUTES.adminIntegration, label: 'Integrasi' },
    { to: ROUTES.adminRequests, label: 'Permintaan data' },
  ],
  respondent: [],
};

/* Sama dengan referensi: sudut atas rata menempel tepi, sudut bawah membulat. */
const OUTER = 'rounded-b-[18px] corner-squircle';
const INNER = 'rounded-[10px] corner-squircle';
const PRESS = 'transition-[transform,background-color,color] duration-150 ease-out';
const PRESS_LINK = `${PRESS} motion-safe:active:scale-[0.96]`;
const PRESS_BUTTON = `${PRESS} motion-safe:enabled:active:scale-[0.96]`;

/* Deretan tautan desktop mulai sm; nav panjang (admin, ±880px) baru muat mulai 60rem, di bawahnya memakai menu ringkas. */
const DESKTOP_NAV = {
  short: { fit: 'sm:w-fit', gap: 'sm:gap-5', row: 'sm:w-auto sm:justify-start', block: 'sm:block', flex: 'sm:flex', inlineFlex: 'sm:inline-flex', hidden: 'sm:hidden' },
  long: { fit: 'min-[60rem]:w-fit', gap: 'min-[60rem]:gap-5', row: 'min-[60rem]:w-auto min-[60rem]:justify-start', block: 'min-[60rem]:block', flex: 'min-[60rem]:flex', inlineFlex: 'min-[60rem]:inline-flex', hidden: 'min-[60rem]:hidden' },
};

function Wordmark({ to }: { to: string }) {
  const guard = useNavigationGuard();
  const brand = (
    <>
      <BrandMark />
      <span className="hidden sm:inline">Svara</span>
    </>
  );
  return (
    <Link
      href={to}
      onClick={(event) => { if (!allowNavigation(event, guard)) event.preventDefault(); }}
      aria-label="Svara"
      className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 px-2 text-body font-semibold text-n0 no-underline ${INNER} ${PRESS_LINK}`}
    >
      {brand}
    </Link>
  );
}

function NavItem({ to, label, active }: NavEntry & { active: boolean }) {
  const guard = useNavigationGuard();
  return (
    <Link
      href={to}
      onClick={(event) => { if (!allowNavigation(event, guard)) event.preventDefault(); }}
      aria-current={active ? (to.includes('#') ? 'location' : 'page') : undefined}
      className={`inline-flex min-h-[44px] shrink-0 items-center rounded-full px-2.5 text-body-sm font-normal ${PRESS_LINK} ${
        active ? 'text-n0 underline decoration-2 underline-offset-4' : 'text-n400 no-underline hover:text-n0'
      }`}
    >
      {label}
    </Link>
  );
}

const RESPONDENT_STEPS = [
  { label: 'Pengantar', to: ROUTES.respondentIntro },
  { label: 'Formulir', to: ROUTES.respondentForm },
  { label: 'Tinjau', to: ROUTES.respondentReview },
  { label: 'Bukti', to: ROUTES.respondentReceipt },
];

function RespondentHeader({ pathname, hideProgress = false }: { pathname: string; hideProgress?: boolean }) {
  const path = navPath(pathname);
  const token = path.split('/')[2];
  const activeIndex = token ? RESPONDENT_STEPS.findIndex(({ to }) => to(token) === path) : -1;

  return (
    <header className="sticky top-0 z-[var(--z-nav)] border-b border-n200 bg-canvas px-4 lg:px-6">
      <div className="mx-auto flex min-h-14 w-full max-w-[720px] items-center justify-between gap-3 py-2">
        <span className="inline-flex shrink-0 items-center gap-2 text-body font-semibold text-ink">
          <BrandMark />
          Svara
        </span>
        {activeIndex >= 0 && !hideProgress && (
          <ol aria-label="Progres pengisian" className="flex items-center text-body-sm">
            {RESPONDENT_STEPS.map(({ label }, index) => {
              const isActive = index === activeIndex;
              const isDone = index < activeIndex;
              const isReached = isActive || isDone;
              return (
                <li
                  key={label}
                  aria-current={isActive ? 'step' : undefined}
                  className={isActive
                    ? 'flex items-center font-medium text-action'
                    : isDone
                      ? 'hidden items-center font-medium text-action sm:flex'
                      : 'hidden items-center text-ink-muted sm:flex'}
                >
                  {index > 0 && (
                    <span
                      aria-hidden="true"
                      className={`mx-2.5 hidden h-0.5 w-6 rounded-full sm:block ${isReached ? 'bg-action' : 'bg-n200'}`}
                    />
                  )}
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={isActive
                        ? 'hidden size-6 place-items-center rounded-full bg-action text-caption font-semibold text-n0 sm:grid'
                        : isDone
                          ? 'grid size-6 place-items-center rounded-full bg-action text-caption font-semibold text-n0'
                          : 'grid size-6 place-items-center rounded-full bg-n100 text-caption font-semibold text-n600'}
                    >
                      {isDone ? '✓' : index + 1}
                    </span>
                    <span>
                      {isActive && <span className="sm:hidden">{index + 1} dari {RESPONDENT_STEPS.length} · </span>}
                      {label}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {activeIndex >= 0 && !hideProgress && (
        <div aria-hidden="true" className="mx-auto h-1 w-full max-w-[720px] overflow-hidden rounded-full bg-n100 sm:hidden">
          <div
            className="h-full rounded-full bg-action transition-[width] duration-200"
            style={{ width: `${((activeIndex + 1) / RESPONDENT_STEPS.length) * 100}%` }}
          />
        </div>
      )}
    </header>
  );
}

function PillNavbar({ nav, activePath, guestOnly = false, guestActions = true, homeTo, workspaceAccount = false, overlay = false }: { nav: NavEntry[]; activePath: string; guestOnly?: boolean; guestActions?: boolean; homeTo: string; workspaceAccount?: boolean; overlay?: boolean }) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const notify = useToast();
  const { session } = useStore();
  const guard = useNavigationGuard();
  // Di landing, pengguna dianggap belum masuk walau stor masih menyimpan sesi.
  const current = guestOnly ? null : session;
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordDialog, setPasswordDialog] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  const bp = DESKTOP_NAV[nav.length > GUEST_NAV.length ? 'long' : 'short'];

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (menuRef.current?.contains(document.activeElement)) menuButtonRef.current?.focus();
      setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  function handleSignOut() {
    if (!confirmIfDirty(guard)) return;
    setMenuOpen(false);
    void signOut().finally(() => {
      notify('Anda telah keluar.');
      router.push(ROUTES.home);
    });
  }

  return (
    <header className={`sticky top-0 z-[var(--z-nav)] ${overlay ? '-mb-[52px]' : ''}`}>
      <div className={`relative mx-auto w-[calc(100%-3.5rem)] ${bp.fit}`}>
        <div className={`relative flex items-center gap-3 bg-dark px-2 py-1 ${bp.gap} ${OUTER}`}>
          {/* Fillet cekung, path diambil dari SVG nav referensi (20x20 per sudut). */}
          {([-1, 1] as const).map((side) => (
            <span
              key={side}
              aria-hidden="true"
              className={`pointer-events-none absolute top-0 size-[20px] ${side === -1 ? '-start-[20px]' : '-end-[20px]'}`}
            >
              <svg viewBox="0 0 20 20" className={`size-full ${side === -1 ? '-scale-x-100' : ''}`} fill="var(--color-dark)">
                <path d="M 0 0 L 20 0 C 8.954 0 0 8.954 0 20 Z" />
              </svg>
            </span>
          ))}
          <div className={`flex w-full min-w-0 items-center justify-between gap-5 ${bp.row}`}>
            <Wordmark to={homeTo} />

          {/* Desktop: deretan tautan seperti referensi. Alur responden tanpa tautan tidak merender nav kosong. */}
          {nav.length > 0 && (
            <nav aria-label="Navigasi utama" className={`hidden ${bp.block}`}>
              <ul className="flex items-center gap-1">
                {nav.map((item) => (
                  <li key={item.to}>
                    <NavItem {...item} active={activePath === item.to} />
                  </li>
                ))}
              </ul>
            </nav>
          )}

            {/* Mobile: satu pemicu menu, jadi tidak ada tautan yang terpotong. */}
            {(nav.length > 0 || current || guestActions) && (
              <button
                ref={menuButtonRef}
                type="button"
                aria-expanded={menuOpen}
                aria-controls="pill-menu"
                aria-label={menuOpen ? 'Tutup menu' : 'Buka menu'}
                onClick={() => setMenuOpen((v) => !v)}
                className={`inline-flex size-11 items-center justify-center rounded-full text-n400 ${bp.hidden} ${PRESS_BUTTON} hover:text-n0`}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  className="size-5"
                >
                  {menuOpen ? (
                    <>
                      <path d="M5 5l10 10" />
                      <path d="M15 5 5 15" />
                    </>
                  ) : (
                    <>
                      <path d="M3 6h14" />
                      <path d="M3 10h14" />
                      <path d="M3 14h14" />
                    </>
                  )}
                </svg>
              </button>
            )}
          </div>

          {current ? (
            <div className={`hidden shrink-0 items-center gap-1 ${bp.flex}`}>
              {workspaceAccount && (
                <button
                  type="button"
                  onClick={() => setPasswordDialog(true)}
                  className={`inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[18px] corner-squircle px-4 text-body-sm font-semibold text-n0 ${PRESS_BUTTON} hover:text-n200`}
                >
                  Ganti kata sandi
                </button>
              )}
              {workspaceAccount && current.role !== 'admin' && (
                <button
                  type="button"
                  onClick={() => setDeleteDialog(true)}
                  className={`inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[18px] corner-squircle px-4 text-body-sm font-semibold text-n200 ${PRESS_BUTTON} hover:text-n0`}
                >
                  Hapus akun
                </button>
              )}
              <button
                type="button"
                onClick={handleSignOut}
                className={`inline-flex min-h-[44px] min-w-[88px] shrink-0 items-center justify-center rounded-[18px] corner-squircle bg-n0 px-5 text-body-sm font-semibold text-ink ${PRESS_BUTTON} hover:bg-n100`}
              >
                Keluar
              </button>
            </div>
          ) : guestActions ? (
            <Link
              href={ROUTES.login}
              className={`hidden min-h-[44px] min-w-[88px] shrink-0 items-center justify-center rounded-[18px] corner-squircle bg-n0 px-5 text-body-sm font-semibold text-ink no-underline hover:bg-n100 ${bp.inlineFlex} ${PRESS_LINK}`}
            >
              Masuk
            </Link>
          ) : null}
        </div>

        {menuOpen && (
          <nav
            ref={menuRef}
            id="pill-menu"
            aria-label="Navigasi seluler"
            className={`absolute left-1/2 top-full mt-2 w-[calc(100vw-2rem)] max-w-[24rem] -translate-x-1/2 border border-n200 bg-n0 p-1.5 shadow-overlay ${bp.hidden} rounded-[16px] corner-squircle`}
          >
            <ul className="flex flex-col gap-1">
              {nav.map((item) => (
                <li key={item.to}>
                  <Link
                    href={item.to}
                    onClick={(event) => {
                      if (!allowNavigation(event, guard)) return;
                      setMenuOpen(false);
                    }}
                    aria-current={activePath === item.to ? (item.to.includes('#') ? 'location' : 'page') : undefined}
                    className={`flex min-h-[44px] items-center px-3 text-body-sm font-normal no-underline ${INNER} transition-colors duration-150 ease-out ${
                      activePath === item.to ? 'bg-action-soft text-action' : 'text-ink hover:bg-n100'
                    }`}
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
            {(current || guestActions) && (
              <div className="mt-1 border-t border-n200 pt-1">
                {current ? (
                  <>
                    {workspaceAccount && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          setPasswordDialog(true);
                        }}
                        className="flex min-h-[44px] w-full items-center justify-center rounded-[10px] px-3 text-body-sm font-semibold text-ink hover:bg-n100"
                      >
                        Ganti kata sandi
                      </button>
                    )}
                    {workspaceAccount && current.role !== 'admin' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          setDeleteDialog(true);
                        }}
                        className="flex min-h-[44px] w-full items-center justify-center rounded-[10px] px-3 text-body-sm font-semibold text-danger hover:bg-danger-soft"
                      >
                        Hapus akun
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="flex min-h-[44px] w-full items-center justify-center rounded-[10px] bg-dark px-3 text-body-sm font-semibold text-n0"
                    >
                      Keluar
                    </button>
                  </>
                ) : (
                  <Link
                    href={ROUTES.login}
                    onClick={(event) => {
                      if (!allowNavigation(event, guard)) {
                        event.preventDefault();
                        return;
                      }
                      setMenuOpen(false);
                    }}
                    className="flex min-h-[44px] items-center justify-center rounded-[10px] bg-dark px-3 text-body-sm font-semibold text-n0 no-underline"
                  >
                    Masuk
                  </Link>
                )}
              </div>
            )}
          </nav>
        )}
        <ChangePasswordDialog open={passwordDialog} onClose={() => setPasswordDialog(false)} />
        {current && current.role !== 'admin' && (
          <DeleteAccountDialog open={deleteDialog} onClose={() => setDeleteDialog(false)} />
        )}
      </div>
    </header>
  );
}

/** Landing: tautan nav tamu menandai section yang sedang dibaca (scroll-spy), bukan selalu tautan
    pertama. Dihitung dari event scroll karena IntersectionObserver tidak selalu berjalan di browser
    tertanam. Di atas section pertama (hero) tidak ada tautan yang aktif. */
function useLandingSection(enabled: boolean, entries: NavEntry[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const targets = entries.map((entry) => entry.to).filter((to) => to.includes('#'));
    const update = () => {
      const line = window.innerHeight * 0.35;
      let found: string | null = null;
      for (const to of targets) {
        const rect = document.getElementById(to.split('#')[1])?.getBoundingClientRect();
        if (rect && rect.top <= line && rect.bottom > line) found = to;
      }
      setActive(found);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [enabled, entries]);
  return enabled ? active : null;
}

export function Shell({
  kind,
  children,
  title,
  subtitle,
  hideHeading = false,
  hideFooter = false,
  hideProgress = false,
  guestOnly = false,
  chromeless = false,
  bottomInset = false,
  privacyHref,
  fullBleed = false,
}: {
  kind: ShellKind;
  children: ReactNode;
  title: string;
  subtitle?: string;
  /** Halaman yang menyediakan judulnya sendiri (mis. landing) agar tidak ada dua h1. */
  hideHeading?: boolean;
  /** Halaman yang menyediakan tautan legal sendiri dapat menyembunyikan footer umum. */
  hideFooter?: boolean;
  /** Halaman galat responden: penanda langkah pengisian tidak ditampilkan karena tidak ada progres yang berjalan. */
  hideProgress?: boolean;
  /** Landing: konten memakai lebar penuh dan menyediakan footernya sendiri (hero full-bleed, footer hitam). */
  fullBleed?: boolean;
  /** Landing: navbar selalu tampil seperti pengunjung yang belum masuk. */
  guestOnly?: boolean;
  /** Halaman yang mengatur layout sendiri (mis. login): tanpa navbar dan footer. */
  chromeless?: boolean;
  /** Beri ruang bawah di footer saat halaman memiliki action bar tetap di mobile. */
  bottomInset?: boolean;
  /** Default /privacy; ruang org_admin otomatis membawa ?org= dan alur responden dapat meneruskan konteksnya sendiri. */
  privacyHref?: string;
}) {
  const pathname = usePathname() ?? '';
  const { session, ready } = useStore();
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);
  const inWorkspace = kind === 'creator' || kind === 'admin';
  // Tamu melihat tautan bagian landing; pengguna masuk melihat menu sesuai perannya.
  const activeSession = guestOnly || kind === 'respondent' ? null : session;
  const homeTo = !activeSession ? ROUTES.home : homeForRole(activeSession.role);
  const isOrgAdmin = activeSession?.role === 'org_admin';
  const orgPrivacyHref = inWorkspace && isOrgAdmin && activeSession.organizationId
    ? privacyRouteForOrganization(activeSession.organizationId)
    : undefined;
  const effectivePrivacyHref = privacyHref ?? orgPrivacyHref ?? ROUTES.privacy;
  // Ruang kerja hanya diisi setelah sesi klien dikenal; tamu tidak pernah melihat nav tamu di sana.
  // Alur responden selalu minimal: tanpa tautan marketing agar pengisian tidak terputus.
  const topNav = kind === 'respondent'
    ? []
    : activeSession
      ? isOrgAdmin
        ? ORG_NAV
        : activeSession.role === 'admin'
          ? NAV.admin
          : NAV.creator
      : inWorkspace
        ? []
        : GUEST_NAV;
  // Sidebar: org_admin melihat ruang organisasi (profil, bukti pendukung) dan daftar survei
  // organisasinya, meski halaman dirender sebagai admin.
  const sectionNav = session?.role === 'org_admin' && inWorkspace ? ORG_NAV : NAV[kind];
  const sidebarActiveTo = activeNavTo(sectionNav, pathname);
  const activePath = kind === 'respondent' ? ROUTES.home : sidebarActiveTo ?? pathname;
  const landingSpy = topNav === GUEST_NAV && navPath(pathname) === navPath(ROUTES.home);
  const landingSection = useLandingSection(landingSpy, GUEST_NAV);
  // Tautan tamu semuanya menuju section landing: di halaman publik lain tidak ada yang aktif.
  const navActivePath = topNav === GUEST_NAV ? landingSection ?? '' : activePath;
  // Chrome baru untuk seluruh halaman super admin: peran 'admin' (super_admin sudah dinormalisasi
  // di store) DAN path salah satu halaman platform/operasional. org_admin memakai chrome yang sama
  // pada halaman organisasi dengan navigasi sendiri.
  // Hanya `session` (hasil bootstrap), bukan `activeSession` (memakai sesi mock saat request
  // /auth/me awal masih berjalan): sidebar tidak boleh berganti bentuk setelah bootstrap selesai.
  // Selama bootstrap belum selesai (`ready` false) chrome admin langsung dipakai agar sidebar tidak
  // berkedip pill lama lebih dulu; peran diverifikasi begitu sesi tersedia.
  const workspacePath = navPath(pathname);
  const isLegalChrome = LEGAL_CHROME_PATHS.has(workspacePath);
  const usesAdminChrome = Boolean(
    kind === 'admin' &&
      (ADMIN_CHROME_PATHS.has(workspacePath) || isLegalChrome) &&
      (!ready || session?.role === 'admin'),
  );
  // Ruang organisasi memakai chrome dasbor yang sama, dengan menu org_admin dan label peran.
  // Path khusus org (/admin/org*, /creator/org) boleh optimistis selama bootstrap karena server memang
  // menjaganya untuk org_admin; detail survei menunggu sesi agar creator tidak melihat chrome org.
  const usesOrgChrome = Boolean(
    (kind === 'creator' || kind === 'admin') &&
      ((ORG_CHROME_PATHS.has(workspacePath) && (!ready || session?.role === 'org_admin')) ||
        (isLegalChrome && session?.role === 'org_admin') ||
        (ready && session?.role === 'org_admin' && workspacePath.startsWith(`${ROUTES.creator}/surveys/`))),
  );

  if (!chromeless && kind === 'creator' && !usesOrgChrome && (!ready || session?.role === 'creator')) {
    return (
      <CreatorShell
        pathname={pathname}
        title={title}
        subtitle={subtitle}
        hideHeading={hideHeading}
        mainRef={mainRef}
        bottomInset={bottomInset}
        privacyHref={effectivePrivacyHref}
      >
        {children}
      </CreatorShell>
    );
  }

  if (!chromeless && (usesAdminChrome || usesOrgChrome)) {
    return usesOrgChrome ? (
      <OrgAdminShell
        pathname={pathname}
        title={title}
        subtitle={subtitle}
        hideHeading={hideHeading}
        mainRef={mainRef}
        privacyHref={orgPrivacyHref}
      >
        {children}
      </OrgAdminShell>
    ) : (
      <AdminShell
        pathname={pathname}
        title={title}
        subtitle={subtitle}
        hideHeading={hideHeading}
        mainRef={mainRef}
      >
        {children}
      </AdminShell>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <a
        href="#konten-utama"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-[60] focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-md focus:bg-action focus:px-4 focus:py-2 focus:text-n0"
      >
        Lewati ke konten utama
      </a>

      {!chromeless && (
        kind === 'respondent' ? <RespondentHeader pathname={pathname} hideProgress={hideProgress} /> : (
          <PillNavbar
            nav={topNav}
            activePath={navActivePath}
            guestOnly={guestOnly}
            guestActions={!inWorkspace}
            homeTo={homeTo}
            workspaceAccount={inWorkspace && Boolean(activeSession)}
            overlay={fullBleed}
          />
        )
      )}

      {chromeless || fullBleed ? (
        <main id="konten-utama" ref={mainRef} tabIndex={-1} className="flex flex-1 flex-col focus:outline-none">
          {children}
        </main>
      ) : (
      <div className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-6 px-4 py-6 lg:flex-row lg:px-6 lg:py-8">
        {inWorkspace && (
          <aside aria-label="Navigasi bagian" className="shrink-0 lg:w-48">
            <p className="mb-3 hidden font-mono text-annotation tracking-mono text-n600 lg:block">WORKSPACE</p>
            <nav className="flex flex-row flex-wrap gap-2 lg:flex-col">
              {sectionNav.map((item) => (
                <PlainLink
                  key={item.to}
                  to={item.to}
                  aria-current={item.to === sidebarActiveTo ? 'page' : undefined}
                  className={`min-h-[44px] shrink-0 rounded-sm px-3 py-2 text-body-sm font-bold no-underline ${
                    item.to === sidebarActiveTo ? 'bg-n100 text-action' : 'text-n600 hover:bg-n50'
                  }`}
                >
                  {item.label}
                </PlainLink>
              ))}
            </nav>
            {session && (
              <div className="mt-6 hidden lg:block">
                <p className="font-mono text-annotation tracking-mono text-n600">AKUN</p>
                <p className="mt-1 text-body-sm font-bold text-ink">{session.name}</p>
                <p className="text-caption text-ink-muted">{session.email}</p>
              </div>
            )}
          </aside>
        )}

        <main
          id="konten-utama"
          ref={mainRef}
          tabIndex={-1}
          className={kind === 'respondent'
            ? 'mx-auto w-full max-w-[720px] min-w-0 flex-1 focus:outline-none'
            : 'min-w-0 flex-1 focus:outline-none'}
        >
          {!hideHeading && (
            <div className="mb-6 flex flex-col gap-2">
              <h1 className="text-h1 font-bold text-ink wrap-break-word">{title}</h1>
              {subtitle && <p className="max-w-[70ch] text-body text-ink-muted">{subtitle}</p>}
            </div>
          )}
          {children}
        </main>
      </div>
      )}

      {!chromeless && !hideFooter && !fullBleed && (
      kind === 'respondent' ? (
        <footer className="mt-auto px-4 lg:px-6">
          <div className={`mx-auto flex w-full max-w-[720px] flex-col gap-2 border-t border-n200 text-caption text-ink-muted sm:flex-row sm:items-center sm:justify-between ${bottomInset ? 'pt-5 pb-24 lg:pb-6' : 'py-5'}`}>
            <p>Diselenggarakan dengan <span className="font-medium text-ink">Svara</span></p>
            <nav aria-label="Tautan kebijakan" className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Link href={effectivePrivacyHref} className="inline-flex min-h-[44px] items-center font-medium text-ink-muted underline decoration-1 underline-offset-4 hover:text-ink sm:min-h-0">
                Kebijakan privasi
              </Link>
              <Link href={ROUTES.terms} className="inline-flex min-h-[44px] items-center font-medium text-ink-muted underline decoration-1 underline-offset-4 hover:text-ink sm:min-h-0">
                Ketentuan layanan
              </Link>
            </nav>
          </div>
        </footer>
      ) : (
        <footer className="border-t border-n200 bg-n50">
          <div className={`mx-auto flex max-w-[1200px] flex-col gap-2 px-4 lg:flex-row lg:items-center lg:justify-between lg:px-6 ${bottomInset ? 'pt-6 pb-24 lg:pb-6' : 'py-6'}`}>
            <div>
              <p className="text-body-sm font-bold text-ink">Svara</p>
              <p className="text-caption text-ink-muted">Instrumen berskala dan isian singkat, dikelola per versi.</p>
            </div>
            <PolicyLinks privacyHref={effectivePrivacyHref} />
          </div>
        </footer>
      )
      )}
    </div>
  );
}
