import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { OnboardingPage } from '../../src/screens/Onboarding.tsx';
import { loginRedirectForOnboarding, postLoginDestination, ROUTES } from '../../src/lib/routes.ts';
import { beginGoogleSignIn, googleSignInCallbackUrl } from '../../src/lib/api.ts';

const unexpectedNavigation = () => {
  throw new Error('Render tidak boleh melakukan navigasi');
};
const router = {
  back: unexpectedNavigation,
  forward: unexpectedNavigation,
  refresh: unexpectedNavigation,
  hmrRefresh: unexpectedNavigation,
  push: unexpectedNavigation,
  replace: unexpectedNavigation,
  prefetch: unexpectedNavigation,
  bfcacheId: 'test',
};

function render(node: ReactNode, pathname: string = ROUTES.onboarding, search = ''): string {
  return renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(
        PathnameContext.Provider,
        { value: pathname },
        createElement(
          SearchParamsContext.Provider,
          { value: new URLSearchParams(search) },
          createElement(ToastProvider, null, node),
        ),
      ),
    ),
  );
}

function tagById(html: string, id: string): string {
  const tag = new RegExp(`<[a-z]+\\b[^>]*\\bid="${id}"[^>]*>`).exec(html)?.[0];
  assert.ok(tag, `Elemen #${id} harus dirender`);
  return tag;
}

function attr(tag: string, name: string): string | undefined {
  return new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
}

function textById(html: string, id: string): string {
  const match = new RegExp(`<(\\w+)\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
  assert.ok(match, `Elemen #${id} harus dirender`);
  return match[2]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function buttonByText(html: string, text: string): string {
  for (const match of html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)) {
    if (match[0].includes(text)) return match[0];
  }
  assert.fail(`Tombol "${text}" harus dirender`);
}

test('loginRedirectForOnboarding membawa URL onboarding lengkap termasuk query nested', () => {
  assert.equal(loginRedirectForOnboarding({}), `${ROUTES.login}?next=%2Fonboarding`);
  assert.equal(
    loginRedirectForOnboarding({ next: '/creator/surveys/s_demo1/edit' }),
    `${ROUTES.login}?next=%2Fonboarding%3Fnext%3D%252Fcreator%252Fsurveys%252Fs_demo1%252Fedit`,
  );
  // Parameter non-next dan multi-nilai tetap dipertahankan dalam bentuk query yang sah.
  const redirect = loginRedirectForOnboarding({ next: '/creator', state: ['success', 'final'], flow: 'create' });
  const outerNext = new URL(redirect, 'https://svara.test').searchParams.get('next');
  assert.ok(outerNext?.startsWith(`${ROUTES.onboarding}?`));
  const inner = new URL(outerNext ?? '/', 'https://svara.test');
  assert.equal(inner.searchParams.get('next'), '/creator');
  assert.deepEqual(inner.searchParams.getAll('state'), ['success', 'final']);
  assert.equal(inner.searchParams.get('flow'), 'create');
});

test('postLoginDestination: creator tanpa organisasi dan belum dismiss diarahkan ke /onboarding', () => {
  assert.equal(
    postLoginDestination({ role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null }),
    ROUTES.onboarding,
  );
  assert.equal(
    postLoginDestination(
      { role: 'creator', organization_id: null, invite_onboarding_dismissed_at: null },
      '/creator/surveys/s_demo1/edit',
    ),
    '/onboarding?next=%2Fcreator%2Fsurveys%2Fs_demo1%2Fedit',
  );
  // next tidak sah atau mengarah ke /onboarding polos tidak boleh ikut terbawa (cegah loop & open redirect)
  assert.equal(
    postLoginDestination({ role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null }, '/onboarding'),
    ROUTES.onboarding,
  );
  assert.equal(
    postLoginDestination({ role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null }, '//evil.com'),
    ROUTES.onboarding,
  );
  // Namun /onboarding yang membawa next sah (bentuk yang dibuat redirect login) harus membuka nested next itu.
  assert.equal(
    postLoginDestination(
      { role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null },
      '/onboarding?next=%2Fcreator%2Fsurveys%2Fs_demo1%2Fedit',
    ),
    '/onboarding?next=%2Fcreator%2Fsurveys%2Fs_demo1%2Fedit',
  );
  assert.equal(
    postLoginDestination(
      { role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null },
      '/onboarding?next=%2F%2Fevil.com',
    ),
    ROUTES.onboarding,
    'nested next jahat tetap ditolak oleh safeLoginNext',
  );
});

test('postLoginDestination: creator yang sudah dismiss atau sudah berorganisasi langsung ke next atau /creator', () => {
  assert.equal(
    postLoginDestination({
      role: 'creator',
      organizationId: null,
      inviteOnboardingDismissedAt: '2026-12-09T00:00:00.000Z',
    }),
    ROUTES.creator,
  );
  assert.equal(
    postLoginDestination(
      {
        role: 'creator',
        organizationId: null,
        inviteOnboardingDismissedAt: '2026-12-09T00:00:00.000Z',
      },
      '/creator/surveys/s_demo1/results',
    ),
    '/creator/surveys/s_demo1/results',
  );
  assert.equal(
    postLoginDestination({
      role: 'creator',
      organizationId: 'org_sma',
      inviteOnboardingDismissedAt: null,
    }),
    ROUTES.creator,
  );
  assert.equal(
    postLoginDestination(
      {
        role: 'creator',
        organization_id: 'org_sma',
        invite_onboarding_dismissed_at: null,
      },
      '/creator/surveys/s_demo1/edit',
    ),
    '/creator/surveys/s_demo1/edit',
  );
  assert.equal(
    postLoginDestination(
      {
        role: 'creator',
        organizationId: null,
        inviteOnboardingDismissedAt: '2026-12-09T00:00:00.000Z',
      },
      '/onboarding?next=%2Fcreator%2Fsurveys%2Fs_demo1%2Fresults',
    ),
    '/creator/surveys/s_demo1/results',
    'creator yang tidak perlu onboarding lagi membuka nested next secara langsung',
  );
});

test('postLoginDestination: org_admin, super_admin, dan admin tidak pernah diarahkan ke /onboarding', () => {
  assert.equal(
    postLoginDestination({ role: 'org_admin', organizationId: null, inviteOnboardingDismissedAt: null }),
    ROUTES.adminOrg,
  );
  assert.equal(
    postLoginDestination({ role: 'org_admin', organizationId: 'org_sma', inviteOnboardingDismissedAt: null }, '/creator/org'),
    '/creator/org',
  );
  assert.equal(
    postLoginDestination({ role: 'super_admin', organizationId: null, inviteOnboardingDismissedAt: null }),
    ROUTES.admin,
  );
  assert.equal(
    postLoginDestination({ role: 'admin', organizationId: null, inviteOnboardingDismissedAt: null }, '/admin/accounts'),
    '/admin/accounts',
  );
});

test('OnboardingPage: merender label input terlihat, tombol Gabung, dan aksi Lewati untuk sekarang minimal 44px', () => {
  const html = render(createElement(OnboardingPage));
  assert.match(html, /<h1\b[^>]*>Bergabung atau buat organisasi<\/h1>/);

  const label = /(<label\b[^>]*\bfor="onboarding-invite-code"[^>]*>)([\s\S]*?)<\/label>/.exec(html);
  assert.ok(label, 'Label untuk #onboarding-invite-code wajib ada');
  assert.match(label[2]!, /Kode undangan organisasi/);
  assert.doesNotMatch(label[1]!, /\bsr-only\b/, 'Label input onboarding harus terlihat, bukan sr-only');

  const input = tagById(html, 'onboarding-invite-code');
  assert.equal(attr(input, 'placeholder'), 'ORG-XXXX-XXXX-XXXX');
  assert.equal(attr(input, 'aria-invalid'), 'false');

  assert.match(html, /<button\b[^>]*type="submit"[^>]*>[\s\S]*?Gabung[\s\S]*?<\/button>/);
  const skip = /<button\b[^>]*type="button"[^>]*>Lewati untuk sekarang<\/button>/.exec(html)?.[0];
  assert.ok(skip, 'Tombol Lewati untuk sekarang wajib dirender');
  assert.match(skip, /min-h-\[44px\]/, 'Aksi Lewati untuk sekarang harus memiliki target sentuh minimal 44px');
  assert.match(skip, /font-normal/, 'Aksi Lewati untuk sekarang memakai font reguler');
});

test('OnboardingPage: jalur buat organisasi terender dengan label terlihat dan kontrol minimal 44px', () => {
  const html = render(createElement(OnboardingPage));
  assert.match(html, /<h2\b[^>]*>Punya kode undangan<\/h2>/);
  assert.match(html, /<h2\b[^>]*>Buat organisasi baru<\/h2>/);
  assert.match(html, />atau</, 'Pemisah "atau" antara dua jalur harus terlihat');

  const nameLabel = /(<label\b[^>]*\bfor="onboarding-org-name"[^>]*>)([\s\S]*?)<\/label>/.exec(html);
  assert.ok(nameLabel, 'Label untuk #onboarding-org-name wajib ada');
  assert.match(nameLabel[2]!, /Nama organisasi/);
  assert.doesNotMatch(nameLabel[1]!, /\bsr-only\b/, 'Label nama organisasi harus terlihat, bukan sr-only');
  const nameInput = tagById(html, 'onboarding-org-name');
  assert.equal(attr(nameInput, 'placeholder'), 'Nama organisasi Anda');
  assert.equal(attr(nameInput, 'aria-invalid'), 'false');
  assert.match(nameInput, /min-h-\[52px\]/);

  const typeLabel = /(<label\b[^>]*\bfor="onboarding-org-type"[^>]*>)([\s\S]*?)<\/label>/.exec(html);
  assert.ok(typeLabel, 'Label untuk #onboarding-org-type wajib ada');
  assert.match(typeLabel[2]!, /Tipe organisasi/);
  assert.doesNotMatch(typeLabel[1]!, /\bsr-only\b/, 'Label tipe organisasi harus terlihat, bukan sr-only');
  const typeTrigger = tagById(html, 'onboarding-org-type');
  assert.equal(attr(typeTrigger, 'role'), 'combobox');
  assert.equal(attr(typeTrigger, 'aria-invalid'), 'false');
  assert.match(typeTrigger, /min-h-\[52px\]/, 'Trigger select harus memenuhi target sentuh minimal 44px');
  assert.match(html, /Pilih tipe organisasi/);

  const submit = buttonByText(html, 'Buat organisasi');
  assert.match(submit, /type="submit"/);
  assert.match(submit, /min-h-\[44px\]/);
});

test('OnboardingPage: state validation/error jalur buat organisasi terhubung ke isiannya dalam satu ringkasan role=alert', () => {
  for (const [state, inputId, expectedMessage] of [
    ['validation', 'onboarding-org-name', 'Nama organisasi wajib diisi.'],
    ['error', 'onboarding-org-type', 'Tipe organisasi tidak valid.'],
  ] as const) {
    const html = render(createElement(OnboardingPage), ROUTES.onboarding, `state=${state}&flow=create`);
    const alerts = [...html.matchAll(/<(\w+)\b[^>]*\brole="alert"[^>]*>[\s\S]*?<\/\1>/g)].map(([el]) => el);
    assert.equal(alerts.length, 1, `state=${state} jalur create harus memiliki tepat satu role=alert, ditemukan ${alerts.length}`);
    assert.equal(attr(alerts[0]!, 'tabindex'), '-1');
    assert.ok(alerts[0]!.includes(expectedMessage), `Ringkasan harus memuat "${expectedMessage}"`);
    assert.match(alerts[0]!, new RegExp(`href="#${inputId}"`), 'Ringkasan menautkan ke isian jalur create');

    const input = tagById(html, inputId);
    assert.equal(attr(input, 'aria-invalid'), 'true');
    const described = (attr(input, 'aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    const errorId = described.find((ref) => textById(html, ref).includes(expectedMessage));
    assert.ok(errorId, `aria-describedby ${inputId} harus menunjuk galat inline "${expectedMessage}"`);
    assert.notEqual(attr(tagById(html, errorId), 'role'), 'alert', 'Galat inline tidak boleh menggandakan role=alert');
  }
});

test('OnboardingPage: state success/loading jalur buat organisasi menampilkan banner dan menonaktifkan submit', () => {
  const successHtml = render(createElement(OnboardingPage), ROUTES.onboarding, 'state=success&flow=create');
  assert.match(successHtml, /Organisasi berhasil dibuat/);
  assert.match(successHtml, /role="status"/);

  const loadingHtml = render(createElement(OnboardingPage), ROUTES.onboarding, 'state=loading&flow=create');
  const createSubmit = buttonByText(loadingHtml, 'Buat organisasi');
  assert.match(createSubmit, /\bdisabled\b/, 'Tombol Buat organisasi dinonaktifkan saat state=loading');
  assert.equal(attr(createSubmit, 'aria-busy'), 'true');
});

test('OnboardingPage: state error dan validation merender galat inline terhubung ke input dan satu ringkasan role=alert yang dapat difokus', () => {
  for (const [state, expectedMessage] of [
    ['validation', 'Masukkan kode undangan organisasi.'],
    ['error', 'Kode undangan organisasi tidak berlaku.'],
  ] as const) {
    const html = render(createElement(OnboardingPage), ROUTES.onboarding, `state=${state}`);
    const alerts = [...html.matchAll(/<(\w+)\b[^>]*\brole="alert"[^>]*>[\s\S]*?<\/\1>/g)].map(([el]) => el);
    assert.equal(alerts.length, 1, `state=${state} harus memiliki tepat satu role=alert, ditemukan ${alerts.length}`);
    assert.equal(attr(alerts[0]!, 'tabindex'), '-1', 'Ringkasan galat harus menerima fokus terprogram');
    assert.ok(alerts[0]!.includes(expectedMessage), `Ringkasan harus memuat "${expectedMessage}"`);
    assert.match(alerts[0]!, /href="#onboarding-invite-code"/, 'Ringkasan menautkan ke input');

    const input = tagById(html, 'onboarding-invite-code');
    assert.equal(attr(input, 'aria-invalid'), 'true');
    const described = (attr(input, 'aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    const errorId = described.find((ref) => textById(html, ref).includes(expectedMessage));
    assert.ok(errorId, `aria-describedby input harus menunjuk galat inline "${expectedMessage}"`);
    assert.notEqual(attr(tagById(html, errorId), 'role'), 'alert', 'Galat inline tidak boleh menggandakan role=alert');
  }
});

test('OnboardingPage: state success menampilkan banner berhasil dan state loading menonaktifkan tombol', () => {
  const successHtml = render(createElement(OnboardingPage), ROUTES.onboarding, 'state=success');
  assert.match(successHtml, /Berhasil bergabung ke organisasi/);
  assert.match(successHtml, /role="status"/);

  const loadingHtml = render(createElement(OnboardingPage), ROUTES.onboarding, 'state=loading');
  const submitBtn = /<button\b[^>]*type="submit"[^>]*>/.exec(loadingHtml)?.[0] ?? '';
  assert.match(submitBtn, /\bdisabled\b/, 'Tombol Gabung dinonaktifkan saat state=loading');
});

test('googleSignInCallbackUrl: next dibawa sebagai query gerbang root agar alur Google setara login email', () => {
  assert.equal(googleSignInCallbackUrl(null), '/');
  assert.equal(googleSignInCallbackUrl(undefined), '/');
  assert.equal(googleSignInCallbackUrl(''), '/');
  assert.equal(googleSignInCallbackUrl('   '), '/');
  assert.equal(googleSignInCallbackUrl('/creator/surveys/s_demo1/edit'), '/?next=%2Fcreator%2Fsurveys%2Fs_demo1%2Fedit');
  // nilai jahat tetap ter-encode utuh; penolakan open redirect terjadi di safeLoginNext saat konsumsi
  assert.equal(googleSignInCallbackUrl('//evil.com'), '/?next=%2F%2Fevil.com');
  // gerbang root meneruskan next persis seperti login email: creator baru singgah onboarding, lainnya langsung
  const next = decodeURIComponent(googleSignInCallbackUrl('/creator/org').split('next=')[1]!);
  assert.equal(postLoginDestination({ role: 'org_admin', organizationId: 'org_sma' }, next), '/creator/org');
  assert.equal(
    postLoginDestination({ role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null }, next),
    ROUTES.onboarding,
    '/creator/org khusus org_admin tidak boleh dibawa sebagai next creator',
  );
});

test('beginGoogleSignIn mengirim errorCallbackURL login yang membawa next sama', async (t) => {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_input: string | URL | Request, init: RequestInit = {}) => {
    bodies.push(typeof init.body === 'string' ? JSON.parse(init.body) : null);
    return Response.json({ url: 'https://accounts.google.example/oauth' });
  });

  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const assigned: string[] = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: {
        search: '?next=%2Fcreator%2Fsurveys%2Fs_demo1%2Fedit',
        assign: (url: string) => assigned.push(url),
      },
    },
  });
  try {
    await beginGoogleSignIn();
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }

  assert.deepEqual(assigned, ['https://accounts.google.example/oauth']);
  assert.equal(bodies.length, 1);
  assert.deepEqual(bodies[0], {
    provider: 'google',
    callbackURL: '/?next=%2Fcreator%2Fsurveys%2Fs_demo1%2Fedit',
    errorCallbackURL: '/auth/login?next=%2Fcreator%2Fsurveys%2Fs_demo1%2Fedit',
  });
});

test('contoh kode di layar responden sama dengan bentuk kode yang dibuat server', async () => {
  const { RespondentCodePage } = await import('../../src/screens/RespondentCode.tsx');
  const html = render(createElement(RespondentCodePage), ROUTES.respondentCode);
  assert.equal(attr(tagById(html, 'respondent-code'), 'placeholder'), 'UND-XXXX-XXXX-XXXX');
  assert.match(html, /Contoh format: UND-XXXX-XXXX-XXXX\./);
});
