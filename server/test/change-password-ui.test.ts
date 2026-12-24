import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import {
  ChangePasswordForm,
  changePasswordClientError,
  INITIAL_CHANGE_PASSWORD_FORM,
  type ChangePasswordFormHandlers,
  type ChangePasswordFormState,
} from '../../src/components/ChangePasswordDialog.tsx';
import { Shell } from '../../src/components/Shell.tsx';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { refreshBootstrap } from '../../src/lib/store.ts';
import { ROUTES } from '../../src/lib/routes.ts';
import type { BootstrapData } from '../../src/lib/api.ts';

const unexpectedNavigation = () => { throw new Error('Render tidak boleh melakukan navigasi'); };
const router = {
  back: unexpectedNavigation, forward: unexpectedNavigation, refresh: unexpectedNavigation,
  hmrRefresh: unexpectedNavigation, push: unexpectedNavigation, replace: unexpectedNavigation,
  prefetch: unexpectedNavigation, bfcacheId: 'test',
};

function render(node: ReactNode, pathname: string = ROUTES.creator): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ToastProvider, null, node)))),
  );
}

async function signInAs(role: 'creator' | 'super_admin' | 'org_admin', mock: TestContext['mock'], pathname: string): Promise<string> {
  const data: BootstrapData = {
    account: {
      id: 'u_uji', display_name: 'Akun Uji', email: 'uji@svara.local', role, status: 'active',
      organization_id: role === 'org_admin' ? 'org_contoh' : null,
    },
    surveys: [], versions: [], profiles: [], notices: [], surveyProfiles: {}, questions: [], options: [], invitations: [],
    publicLinks: [], assignments: [], settings: {}, grants: [], accounts: [], organizations: [], auditLogs: [],
    integrationEvents: [], dataRequests: [], serverTime: '2026-11-21T00:00:00Z',
  };
  mock.method(globalThis, 'fetch', async () => Response.json({ data }));
  await refreshBootstrap();
  return pathname;
}

function form(state: Partial<ChangePasswordFormState> = {}, handlers: Partial<ChangePasswordFormHandlers> = {}, forced = false): string {
  return renderToStaticMarkup(
    createElement(ChangePasswordForm, {
      state: { ...INITIAL_CHANGE_PASSWORD_FORM, ...state },
      forced,
      handlers: {
        onCurrent: () => {}, onNext: () => {}, onConfirm: () => {}, onSubmit: () => {}, onCancel: () => {},
        ...handlers,
      },
    }),
  );
}

/** Nama tombol berasal dari isinya: keterangan tersembunyi, lalu nama akun yang terlihat. */
const ACCOUNT_MENU = /<button[^>]*><span class="sr-only">Menu akun <\/span>(?:(?!<\/button>)[\s\S])*Akun Uji/u;

test('dialog ganti sandi tersedia di menu akun sidebar admin dan organisasi', async (t) => {
  const adminHtml = render(createElement(Shell, { kind: 'admin', title: 'Ringkasan', children: 'isi' }),
    await signInAs('super_admin', t.mock, ROUTES.admin));
  assert.match(adminHtml, ACCOUNT_MENU, 'super admin memakai dropdown akun sidebar');

  const orgHtml = render(createElement(Shell, { kind: 'admin', title: 'Organisasi', children: 'isi' }),
    await signInAs('org_admin', t.mock, ROUTES.adminOrg));
  assert.match(orgHtml, ACCOUNT_MENU, 'org_admin memakai dropdown akun sidebar yang sama');
});

test('workspace creator menempatkan menu akun di footer sidebar, pengunjung tidak melihat aksi akun', async (t) => {
  await signInAs('creator', t.mock, ROUTES.creator);
  for (const pathname of [ROUTES.creator, ROUTES.creatorEdit('s_demo1')]) {
    const creatorHtml = render(createElement(Shell, { kind: 'creator', title: 'Daftar survei', children: 'isi' }), pathname);
    assert.match(creatorHtml, /aria-label="Navigasi pembuat survei"/);
    assert.match(creatorHtml, /<a\b(?=[^>]*\bhref="\/creator")(?=[^>]*\baria-current="page")[^>]*>/);
    assert.match(creatorHtml.slice(creatorHtml.indexOf('data-sidebar="footer"')), ACCOUNT_MENU);
    assert.doesNotMatch(creatorHtml, /Ganti kata sandi|>Keluar<\/button>/);
  }

  const guestHtml = render(createElement(Shell, { kind: 'public', title: 'Beranda', children: 'isi' }), ROUTES.home);
  assert.doesNotMatch(guestHtml, /Ganti kata sandi/, 'pengunjung tidak melihat aksi akun');
});

test('formulir memakai tiga kolom sandi berlabel, hint kebijakan, dan tombol batal/simpan', () => {
  const html = form();
  for (const id of ['cp-current', 'cp-next', 'cp-confirm']) {
    assert.match(html, new RegExp(`<label[^>]*for="${id}"`), `kolom ${id} harus berlabel`);
    assert.match(html, new RegExp(`<input[^>]*id="${id}"`), `input ${id} tertaut ke label`);
    assert.match(html, new RegExp(`<input[^>]*id="${id}"[^>]*type="password"`), `kolom ${id} bertipe password`);
    assert.match(html, new RegExp(`<input[^>]*id="${id}"[^>]*aria-required="true"`), `kolom ${id} menandai wajib`);
  }
  assert.match(html, /Minimal 12 karakter; gunakan minimal 3 dari huruf kecil, huruf besar, angka, atau simbol\./, 'kebijakan sandi tampil sebagai hint');
  assert.match(html, />Batal<\/button>/);
  assert.match(html, />Simpan kata sandi<\/button>/);
  assert.doesNotMatch(html, /Gagal menyimpan/, 'tanpa galat, banner tidak dirender');
});

test('galat umum server ditampilkan apa adanya lewat banner', () => {
  const html = form({ error: { id: null, message: 'Terlalu banyak percobaan. Coba lagi nanti.' } });
  assert.match(html, /role="status"/);
  assert.match(html, /Gagal menyimpan/);
  assert.match(html, /Terlalu banyak percobaan\. Coba lagi nanti\./);
});

test('saat mengirim, tombol simpan sibuk dan batal tidak bisa ditekan', () => {
  const html = form({ current: 'lama', next: 'SandiBaru!2026kuat', confirm: 'SandiBaru!2026kuat', busy: true });
  const submit = html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? '';
  assert.match(submit, /aria-busy="true"/, 'tombol simpan menandai sibuk');
  assert.match(submit, /\sdisabled(?:="")?(?=\s|>)/, 'tombol simpan nonaktif saat mengirim');
  assert.match(html, /<button[^>]*type="button"[^>]*disabled(?:="")?[^>]*>Batal<\/button>/, 'batal nonaktif selama mengirim');
});

test('mode forced tidak menyediakan jalan batal sebelum sandi baru tersimpan', () => {
  const html = form({}, {}, true);
  assert.doesNotMatch(html, />Batal<\/button>/, 'mode forced tidak boleh bisa dibatalkan');
  assert.match(html, />Simpan kata sandi<\/button>/, 'satu-satunya aksi adalah menyimpan sandi baru');
});

test('mismatch konfirmasi dan sandi kosong ditolak di klien sebelum kirim', () => {
  assert.equal(changePasswordClientError({ current: '', next: '', confirm: '' })?.message, 'Kata sandi saat ini wajib diisi.');
  assert.equal(
    changePasswordClientError({ current: 'lama', next: 'SandiBaru!2026kuat', confirm: 'SandiBaru!2026kuat-beda' })?.message,
    'Ulangi kata sandi baru tidak cocok.',
  );
  assert.equal(changePasswordClientError({ current: 'lama', next: 'SandiBaru!2026kuat', confirm: 'SandiBaru!2026kuat' }), null);
});
