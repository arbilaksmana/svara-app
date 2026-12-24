'use client';

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandMark } from './Brand';
import { navPath } from '../lib/nav';
import { ROUTES } from '../lib/routes';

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

/**
 * Bingkai alur responden: tanpa navigasi, sesi, atau dialog akun. Dipisah dari `Shell` agar formulir
 * yang dibuka responden tidak ikut mengunduh sidebar dan menu ruang kerja.
 */
export function RespondentShell({
  children,
  title,
  subtitle,
  hideHeading = false,
  hideFooter = false,
  hideProgress = false,
  privacyHref = ROUTES.privacy,
}: {
  children: ReactNode;
  title: string;
  subtitle?: string;
  /** Halaman yang menyediakan judulnya sendiri agar tidak ada dua h1. */
  hideHeading?: boolean;
  /** Halaman yang menyediakan tautan legal sendiri dapat menyembunyikan footer. */
  hideFooter?: boolean;
  /** Halaman galat: penanda langkah pengisian tidak ditampilkan karena tidak ada progres yang berjalan. */
  hideProgress?: boolean;
  /** Default /privacy; alur responden dapat meneruskan konteks organisasinya. */
  privacyHref?: string;
}) {
  const pathname = usePathname() ?? '';
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <a
        href="#konten-utama"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-[60] focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-md focus:bg-action focus:px-4 focus:py-2 focus:text-n0"
      >
        Lewati ke konten utama
      </a>

      <RespondentHeader pathname={pathname} hideProgress={hideProgress} />

      <div className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-6 px-4 py-6 lg:flex-row lg:px-6 lg:py-8">
        <main id="konten-utama" ref={mainRef} tabIndex={-1} className="mx-auto w-full max-w-[720px] min-w-0 flex-1 focus:outline-none">
          {!hideHeading && (
            <div className="mb-6 flex flex-col gap-2">
              <h1 className="text-h1 font-bold text-ink wrap-break-word">{title}</h1>
              {subtitle && <p className="max-w-[70ch] text-body text-ink-muted">{subtitle}</p>}
            </div>
          )}
          {children}
        </main>
      </div>

      {!hideFooter && (
        <footer className="mt-auto px-4 lg:px-6">
          <div className="mx-auto flex w-full max-w-[720px] flex-col gap-2 border-t border-n200 py-5 text-caption text-ink-muted sm:flex-row sm:items-center sm:justify-between">
            <p>Diselenggarakan dengan <span className="font-medium text-ink">Svara</span></p>
            <nav aria-label="Tautan kebijakan" className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Link href={privacyHref} className="inline-flex min-h-[44px] items-center font-medium text-ink-muted underline decoration-1 underline-offset-4 hover:text-ink sm:min-h-0">
                Kebijakan privasi
              </Link>
              <Link href={ROUTES.terms} className="inline-flex min-h-[44px] items-center font-medium text-ink-muted underline decoration-1 underline-offset-4 hover:text-ink sm:min-h-0">
                Ketentuan layanan
              </Link>
            </nav>
          </div>
        </footer>
      )}
    </div>
  );
}
