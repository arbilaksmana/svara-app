import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { OnboardingPage } from '../../src/screens/Onboarding.tsx';
import { postLoginDestination, ROUTES } from '../../src/lib/routes.ts';
import { googleSignInCallbackUrl } from '../../src/lib/api.ts';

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

function render(node: ReactNode, pathname = ROUTES.onboarding, search = ''): string {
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
  // next tidak sah atau mengarah ke /onboarding sendiri tidak boleh ikut terbawa (cegah loop & open redirect)
  assert.equal(
    postLoginDestination({ role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null }, '/onboarding'),
    ROUTES.onboarding,
  );
  assert.equal(
    postLoginDestination({ role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null }, '//evil.com'),
    ROUTES.onboarding,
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
  assert.match(html, /<h1\b[^>]*>Bergabung ke organisasi<\/h1>/);

  const label = /(<label\b[^>]*\bfor="onboarding-invite-code"[^>]*>)([\s\S]*?)<\/label>/.exec(html);
  assert.ok(label, 'Label untuk #onboarding-invite-code wajib ada');
  assert.match(label[2]!, /Kode undangan organisasi/);
  assert.doesNotMatch(label[1]!, /\bsr-only\b/, 'Label input onboarding harus terlihat, bukan sr-only');

  const input = tagById(html, 'onboarding-invite-code');
  assert.equal(attr(input, 'placeholder'), 'ORG-XXXX');
  assert.equal(attr(input, 'aria-invalid'), 'false');

  assert.match(html, /<button\b[^>]*type="submit"[^>]*>[\s\S]*?Gabung[\s\S]*?<\/button>/);
  const skip = /<button\b[^>]*type="button"[^>]*>Lewati untuk sekarang<\/button>/.exec(html)?.[0];
  assert.ok(skip, 'Tombol Lewati untuk sekarang wajib dirender');
  assert.match(skip, /min-h-\[44px\]/, 'Aksi Lewati untuk sekarang harus memiliki target sentuh minimal 44px');
  assert.match(skip, /font-normal/, 'Aksi Lewati untuk sekarang memakai font reguler');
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
    '/onboarding?next=%2Fcreator%2Forg',
  );
});
