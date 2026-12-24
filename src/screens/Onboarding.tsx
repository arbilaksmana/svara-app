'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { BrandMark } from '../components/Brand';
import { Shell } from '../components/Shell';
import { Banner, Button, ErrorSummary, Field, TextInput } from '../components/ui';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { useToast } from '../components/Toast';
import { useScreenState } from '../lib/state';
import { ApiError } from '../lib/api';
import {
  createOrganizationSelfService,
  dismissInviteOnboarding,
  redeemOrganizationInvite,
  useStore,
} from '../lib/store';
import { homeForRole, ROUTES, safeLoginNext } from '../lib/routes';
import { ORGANIZATION_TYPE_LABEL, ORGANIZATION_TYPES } from '../lib/labels';
import type { OrganizationType } from '../lib/types';

const INVITE_INPUT_ID = 'onboarding-invite-code';
const ORG_NAME_INPUT_ID = 'onboarding-org-name';
const ORG_TYPE_INPUT_ID = 'onboarding-org-type';

interface CreateFieldErrors {
  name?: string;
  type?: string;
}

function createFieldErrorsFromApi(cause: ApiError): CreateFieldErrors {
  const details = cause.details;
  if (!details || typeof details !== 'object') return {};
  const container = (details as { fields?: unknown }).fields;
  if (container && typeof container === 'object') {
    const raw = container as { name?: unknown; type?: unknown };
    return {
      ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
      ...(typeof raw.type === 'string' ? { type: raw.type } : {}),
    };
  }
  const field = (details as { field?: unknown }).field;
  if (field === 'name') return { name: cause.message };
  if (field === 'type' || field === 'organization_type') return { type: cause.message };
  return {};
}

export function OnboardingPage() {
  const { state } = useScreenState('onboarding');
  const router = useRouter();
  const searchParams = useSearchParams();
  const notify = useToast();
  const { ready, session } = useStore();
  // `flow=create` hanya melengkapi matriks ?state= nonproduksi agar kedua jalur dapat diuji statis.
  const createPreview = searchParams.get('flow') === 'create';

  const [code, setCode] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [organizationType, setOrganizationType] = useState<OrganizationType | ''>('');
  const [busy, setBusy] = useState<'redeem' | 'dismiss' | 'create' | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(() => {
    if (createPreview) return null;
    return state === 'validation'
      ? 'Masukkan kode undangan organisasi.'
      : state === 'error'
        ? 'Kode undangan organisasi tidak berlaku.'
        : null;
  });
  const [createErrors, setCreateErrors] = useState<CreateFieldErrors>(() => {
    if (!createPreview) return {};
    if (state === 'validation') return { name: 'Nama organisasi wajib diisi.' };
    if (state === 'error') return { type: 'Tipe organisasi tidak valid.' };
    return {};
  });
  const [bannerError, setBannerError] = useState<string | null>(() => {
    if (state !== 'error') return null;
    return createPreview ? 'Tipe organisasi tidak valid.' : 'Kode undangan organisasi tidak berlaku.';
  });
  const [joined, setJoined] = useState(state === 'success' && !createPreview);
  const [created, setCreated] = useState(state === 'success' && createPreview);
  const summaryRef = useRef<HTMLDivElement>(null);
  const bannerErrorRef = useRef<HTMLDivElement>(null);

  const nextParam = searchParams.get('next');
  const destination = safeLoginNext(nextParam, 'creator') ?? homeForRole('creator');
  const createDestination = safeLoginNext(nextParam, 'org_admin') ?? homeForRole('org_admin');

  useEffect(() => {
    if (!ready || !session) return;
    if (session.role !== 'creator' || session.organizationId) {
      router.replace(homeForRole(session.role));
    }
  }, [ready, session, router]);

  const createSummaryErrors = [
    ...(createErrors.name ? [{ id: ORG_NAME_INPUT_ID, message: createErrors.name }] : []),
    ...(createErrors.type ? [{ id: ORG_TYPE_INPUT_ID, message: createErrors.type }] : []),
  ];
  const summaryErrors = [
    ...(inlineError ? [{ id: INVITE_INPUT_ID, message: inlineError }] : []),
    ...createSummaryErrors,
  ];
  const summaryTitle = inlineError && createSummaryErrors.length === 0
    ? 'Periksa kode undangan'
    : createSummaryErrors.length > 0 && !inlineError
      ? 'Periksa isian organisasi'
      : 'Periksa isian onboarding';
  const isLoading = busy !== null || state === 'loading';

  function focusErrorSummary() {
    summaryRef.current?.focus();
  }

  function clearCreateErrors() {
    setCreateErrors((current) => (current.name || current.type ? {} : current));
  }

  function clearFeedback() {
    setInlineError(null);
    clearCreateErrors();
    setBannerError(null);
  }

  return (
    <Shell kind="public" title="Bergabung atau buat organisasi" chromeless>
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
                <h1 className="text-h2 font-bold text-ink wrap-break-word">Bergabung atau buat organisasi</h1>
                <p className="text-body-sm text-ink-muted">
                  Masukkan kode undangan untuk bergabung ke organisasi yang sudah ada, atau buat organisasi baru yang Anda kelola.
                </p>
              </div>

              {joined && (
                <Banner tone="success" title="Berhasil bergabung ke organisasi">
                  Akun Anda kini tergabung ke organisasi. Anda akan diarahkan ke ruang kerja.
                </Banner>
              )}

              {created && (
                <Banner tone="success" title="Organisasi berhasil dibuat">
                  Anda kini menjadi admin organisasi. Anda akan diarahkan ke halaman organisasi.
                </Banner>
              )}

              {summaryErrors.length > 0 && (
                <ErrorSummary ref={summaryRef} title={summaryTitle} errors={summaryErrors} />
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
                <Banner tone="neutral" title={createPreview ? 'Membuat organisasi' : 'Memeriksa kode undangan'}>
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
                      setCreateErrors({});
                      setBannerError(null);
                      setInlineError('Masukkan kode undangan organisasi.');
                    });
                    focusErrorSummary();
                    return;
                  }
                  clearFeedback();
                  setBusy('redeem');
                  void redeemOrganizationInvite(trimmed)
                    .then(() => {
                      setJoined(true);
                      setCreated(false);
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
                          setCreateErrors({});
                          setBannerError(message);
                        } else {
                          setInlineError(null);
                          setCreateErrors({});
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
                <h2 className="text-body font-bold text-ink">Punya kode undangan</h2>
                <Field
                  id={INVITE_INPUT_ID}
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
                      placeholder="ORG-XXXX-XXXX-XXXX"
                    />
                  )}
                </Field>

                <Button
                  type="submit"
                  block
                  className="font-medium"
                  disabled={isLoading}
                  loading={busy === 'redeem' || (state === 'loading' && !createPreview)}
                >
                  Gabung
                </Button>
              </form>

              <div className="flex items-center gap-3" aria-hidden="true">
                <span className="h-px flex-1 bg-n200" />
                <span className="text-caption font-bold text-ink-muted">atau</span>
                <span className="h-px flex-1 bg-n200" />
              </div>

              <form
                className="flex flex-col gap-4"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  const trimmedName = organizationName.trim();
                  const errors: CreateFieldErrors = {};
                  if (!trimmedName) errors.name = 'Nama organisasi wajib diisi.';
                  else if (trimmedName.length > 200) errors.name = 'Nama organisasi maksimal 200 karakter.';
                  if (!organizationType) errors.type = 'Tipe organisasi wajib dipilih.';
                  if (errors.name || errors.type) {
                    flushSync(() => {
                      setInlineError(null);
                      setBannerError(null);
                      setCreateErrors(errors);
                    });
                    focusErrorSummary();
                    return;
                  }
                  clearFeedback();
                  setBusy('create');
                  void createOrganizationSelfService({
                    name: trimmedName,
                    type: organizationType as OrganizationType,
                  })
                    .then(() => {
                      setCreated(true);
                      setJoined(false);
                      notify('Organisasi berhasil dibuat.');
                      router.push(createDestination);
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
                      const fieldErrors = cause instanceof ApiError && cause.status === 422
                        ? createFieldErrorsFromApi(cause)
                        : {};
                      const hasFieldErrors = Boolean(fieldErrors.name || fieldErrors.type);
                      flushSync(() => {
                        setInlineError(null);
                        setCreateErrors(fieldErrors);
                        setBannerError(message);
                      });
                      if (hasFieldErrors) {
                        focusErrorSummary();
                      } else {
                        bannerErrorRef.current?.focus();
                      }
                    })
                    .finally(() => setBusy(null));
                }}
              >
                <div className="flex flex-col gap-1">
                  <h2 className="text-body font-bold text-ink">Buat organisasi baru</h2>
                  <p className="text-body-sm text-ink-muted">Anda akan menjadi admin organisasi baru ini.</p>
                </div>

                <Field
                  id={ORG_NAME_INPUT_ID}
                  label="Nama organisasi"
                  required
                  error={createErrors.name}
                  announceError={false}
                >
                  {(aria) => (
                    <TextInput
                      {...aria}
                      name="organization_name"
                      autoComplete="organization"
                      value={organizationName}
                      onChange={(event) => {
                        setOrganizationName(event.target.value);
                        if (createErrors.name) setCreateErrors((current) => ({ ...current, name: undefined }));
                        if (bannerError) setBannerError(null);
                      }}
                      placeholder="Nama organisasi Anda"
                    />
                  )}
                </Field>

                <Field
                  id={ORG_TYPE_INPUT_ID}
                  label="Tipe organisasi"
                  required
                  error={createErrors.type}
                  announceError={false}
                >
                  {(aria) => (
                    <Select
                      value={organizationType}
                      onValueChange={(value) => {
                        setOrganizationType(value as OrganizationType);
                        if (createErrors.type) setCreateErrors((current) => ({ ...current, type: undefined }));
                        if (bannerError) setBannerError(null);
                      }}
                      disabled={isLoading}
                    >
                      <SelectTrigger
                        {...aria}
                        aria-label="Tipe organisasi"
                        className="min-h-[52px] w-full"
                      >
                        <SelectValue placeholder="Pilih tipe organisasi">
                          {organizationType ? ORGANIZATION_TYPE_LABEL[organizationType] : undefined}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {ORGANIZATION_TYPES.map((value) => (
                          <SelectItem key={value} value={value}>
                            {ORGANIZATION_TYPE_LABEL[value]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>

                <Button
                  type="submit"
                  block
                  weight="medium"
                  disabled={isLoading}
                  loading={busy === 'create' || (state === 'loading' && createPreview)}
                >
                  Buat organisasi
                </Button>
              </form>

              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={isLoading}
                  className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-sm px-2 text-body-sm font-normal text-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-50"
                  onClick={() => {
                    clearFeedback();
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
