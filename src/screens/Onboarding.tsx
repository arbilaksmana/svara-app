'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { BrandMark } from '../components/Brand';
import { Shell } from '../components/Shell';
import { Banner, Button, ErrorSummary, Field, TextInput } from '../components/ui';
import { useToast } from '../components/Toast';
import { useScreenState } from '../lib/state';
import { ApiError } from '../lib/api';
import { dismissInviteOnboarding, redeemOrganizationInvite, useStore } from '../lib/store';
import { homeForRole, ROUTES, safeLoginNext } from '../lib/routes';

const INPUT_ID = 'onboarding-invite-code';

export function OnboardingPage() {
  const { state } = useScreenState('onboarding');
  const router = useRouter();
  const searchParams = useSearchParams();
  const notify = useToast();
  const { ready, session } = useStore();

  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'redeem' | 'dismiss' | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(() =>
    state === 'validation'
      ? 'Masukkan kode undangan organisasi.'
      : state === 'error'
        ? 'Kode undangan organisasi tidak berlaku.'
        : null,
  );
  const [bannerError, setBannerError] = useState<string | null>(() =>
    state === 'error' ? 'Kode undangan organisasi tidak berlaku.' : null,
  );
  const [joined, setJoined] = useState(state === 'success');
  const summaryRef = useRef<HTMLDivElement>(null);
  const bannerErrorRef = useRef<HTMLDivElement>(null);

  const nextParam = searchParams.get('next');
  const destination = safeLoginNext(nextParam, 'creator') ?? homeForRole('creator');

  useEffect(() => {
    if (!ready || !session) return;
    if (session.role !== 'creator' || session.organizationId) {
      router.replace(homeForRole(session.role));
    }
  }, [ready, session, router]);

  const summaryErrors = inlineError ? [{ id: INPUT_ID, message: inlineError }] : [];
  const isLoading = busy !== null || state === 'loading';

  function focusErrorSummary() {
    summaryRef.current?.focus();
  }

  return (
    <Shell kind="public" title="Bergabung ke organisasi" chromeless>
      <div className="grid flex-1 lg:h-dvh lg:flex-none lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:overflow-hidden">
        <div className="relative z-10 flex min-w-0 flex-col bg-n0 lg:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="relative flex flex-1 flex-col px-5 pb-6 pt-5 sm:px-8 lg:px-14 lg:pb-3 lg:pt-3">
            <Link
              href={ROUTES.home}
              className="absolute left-5 top-5 inline-flex min-h-[44px] items-center gap-2 text-body font-bold text-ink sm:left-8 lg:left-14"
            >
              <BrandMark className="size-6" />
              <span>Svara</span>
            </Link>

            <div className="mx-auto my-auto flex w-full max-w-[380px] flex-col gap-5 pt-14 lg:pt-0">
              <div className="flex flex-col gap-2 text-center">
                <h1 className="text-h2 font-bold text-ink wrap-break-word">Bergabung ke organisasi</h1>
                <p className="text-body-sm text-ink-muted">
                  Bila admin organisasi memberi kode undangan, masukkan di sini agar akun Anda tergabung. Jika belum punya, lewati saja—akun personal tetap bisa dipakai penuh.
                </p>
              </div>

              {joined && (
                <Banner tone="success" title="Berhasil bergabung ke organisasi">
                  Akun Anda kini tergabung ke organisasi. Anda akan diarahkan ke workspace.
                </Banner>
              )}

              {summaryErrors.length > 0 && (
                <ErrorSummary ref={summaryRef} title="Periksa kode undangan" errors={summaryErrors} />
              )}

              {bannerError && summaryErrors.length === 0 && (
                <div
                  ref={bannerErrorRef}
                  tabIndex={-1}
                  role="alert"
                  className="rounded-md border border-danger-fill bg-danger-soft p-4"
                >
                  <p className="text-body font-bold text-danger">Tidak dapat melanjutkan</p>
                  <p className="mt-1 text-body-sm text-ink">{bannerError}</p>
                </div>
              )}

              {state === 'loading' && (
                <Banner tone="neutral" title="Memeriksa kode undangan">
                  Tombol dinonaktifkan sementara.
                </Banner>
              )}

              <form
                className="flex flex-col gap-4"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  const trimmed = code.trim().toUpperCase();
                  if (!trimmed) {
                    flushSync(() => {
                      setBannerError(null);
                      setInlineError('Masukkan kode undangan organisasi.');
                    });
                    focusErrorSummary();
                    return;
                  }
                  setInlineError(null);
                  setBannerError(null);
                  setBusy('redeem');
                  void redeemOrganizationInvite(trimmed)
                    .then(() => {
                      setJoined(true);
                      notify('Berhasil bergabung ke organisasi.');
                      router.push(destination);
                    })
                    .catch((cause: unknown) => {
                      if (cause instanceof ApiError && cause.code === 'already_in_organization') {
                        router.replace(homeForRole('creator'));
                        return;
                      }
                      const message =
                        cause instanceof ApiError
                          ? cause.message
                          : 'Koneksi ke server gagal. Periksa koneksi lalu coba lagi.';
                      flushSync(() => {
                        if (cause instanceof ApiError && cause.status === 422) {
                          setInlineError(message);
                          setBannerError(message);
                        } else {
                          setInlineError(null);
                          setBannerError(message);
                        }
                      });
                      if (cause instanceof ApiError && cause.status === 422) {
                        focusErrorSummary();
                      } else {
                        bannerErrorRef.current?.focus();
                      }
                    })
                    .finally(() => setBusy(null));
                }}
              >
                <Field
                  id={INPUT_ID}
                  label="Kode undangan organisasi"
                  required
                  error={inlineError ?? undefined}
                  announceError={false}
                >
                  {(aria) => (
                    <TextInput
                      {...aria}
                      name="invite_code"
                      autoComplete="off"
                      value={code}
                      onChange={(event) => {
                        setCode(event.target.value.toUpperCase());
                        if (inlineError) setInlineError(null);
                        if (bannerError) setBannerError(null);
                      }}
                      placeholder="ORG-XXXX"
                    />
                  )}
                </Field>

                <Button
                  type="submit"
                  block
                  className="font-medium"
                  disabled={isLoading}
                  loading={busy === 'redeem' || state === 'loading'}
                >
                  Gabung
                </Button>
              </form>

              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={isLoading}
                  className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-sm px-2 text-body-sm font-normal text-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-50"
                  onClick={() => {
                    setInlineError(null);
                    setBannerError(null);
                    setBusy('dismiss');
                    void dismissInviteOnboarding()
                      .then(() => {
                        router.push(destination);
                      })
                      .catch((cause: unknown) => {
                        const message =
                          cause instanceof ApiError
                            ? cause.message
                            : 'Koneksi ke server gagal. Periksa koneksi lalu coba lagi.';
                        flushSync(() => {
                          setBannerError(message);
                        });
                        bannerErrorRef.current?.focus();
                      })
                      .finally(() => setBusy(null));
                  }}
                >
                  Lewati untuk sekarang
                </button>
              </div>
            </div>
          </div>
        </div>

        <div aria-hidden="true" className="relative hidden lg:block">
          {/* Foto: Declan Sun / Unsplash (lisensi Unsplash). */}
          <img
            src="/login-sky.jpg"
            alt=""
            width={1600}
            height={1200}
            decoding="async"
            className="absolute inset-3 h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] rounded-2xl object-cover"
          />
        </div>
      </div>
    </Shell>
  );
}
