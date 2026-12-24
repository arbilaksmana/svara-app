import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { ChangePasswordForm, INITIAL_CHANGE_PASSWORD_FORM, changePasswordClientError } from '../../src/components/ChangePasswordDialog.tsx';
import { ResetPasswordPage, resetPasswordClientError } from '../../src/screens/AuthRecovery.tsx';
import { LoginPage } from '../../src/screens/Public.tsx';
import { ApiError } from '../../src/lib/api.ts';
import { emailError, formErrorFrom } from '../../src/lib/form-error.ts';

const router = { back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {}, bfcacheId: 'test' };

function render(node: ReactNode, pathname: string, query = ''): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams(query) },
          createElement(ToastProvider, null, node)))),
  );
}
const reset = (query: string) => render(createElement(ResetPasswordPage), '/auth/reset-password', query);
const login = (query: string) => render(createElement(LoginPage), '/auth/login', query);

/* ---------------- T3 ---------------- */

test('T3: tautan reset yang kedaluwarsa atau sudah dipakai menjelaskan keadaannya dan menawarkan tautan baru', () => {
  const html = reset('error=INVALID_TOKEN');
  assert.match(html, /sudah kedaluwarsa atau pernah dipakai/u);
  assert.match(html, /href="\/auth\/login\?forgot=1"[^>]*>[^<]*Minta tautan baru/u);
  assert.doesNotMatch(html, /Tautan tidak lengkap/u);
  assert.doesNotMatch(html, /type="password"/u, 'formulir yang pasti gagal tidak ditampilkan');
});

test('T3: alamat tanpa token disebut tidak lengkap dan tetap punya jalan keluar', () => {
  const html = reset('');
  assert.match(html, /Tautan tidak lengkap/u);
  assert.match(html, /href="\/auth\/login\?forgot=1"/u);
  assert.doesNotMatch(html, /type="password"/u);
});

test('T3: token yang ada tetap menampilkan formulir', () => {
  const html = reset('token=uji');
  assert.equal((html.match(/type="password"/gu) ?? []).length, 2);
  assert.doesNotMatch(html, /kedaluwarsa|tidak lengkap/u);
});

/* ---------------- T4 ---------------- */

test('T4: tautan verifikasi yang dibuka lagi menyatakan email sudah terverifikasi', () => {
  const html = login('verified=1&error=EMAIL_ALREADY_VERIFIED');
  assert.match(html, /role="status"[^>]*>[^<]*sudah terverifikasi/u);
  assert.doesNotMatch(html, /tidak berlaku|Kirim ulang verifikasi/u);
});

test('T4: tautan verifikasi kedaluwarsa dan rusak dibedakan tanpa menyebut akun', () => {
  const expired = login('verified=1&error=TOKEN_EXPIRED');
  assert.match(expired, /Tautan verifikasi sudah kedaluwarsa/u);
  const broken = login('verified=1&error=INVALID_TOKEN');
  assert.match(broken, /Tautan verifikasi tidak berlaku/u);
  for (const html of [expired, broken]) {
    assert.match(html, /Kirim ulang verifikasi email/u);
    assert.doesNotMatch(html, /terdaftar|tidak ditemukan/u);
  }
  assert.equal(login('verified=1&error=USER_NOT_FOUND'), broken, 'kode lain tidak boleh membocorkan keberadaan akun');
});

/* ---------------- T12 ---------------- */

test('T12: email kosong dan salah format mendapat pesan yang berbeda', () => {
  assert.equal(emailError('  '), 'Email wajib diisi.');
  assert.equal(emailError('nama@'), 'Format email belum benar. Contoh: nama@sekolah.id.');
  assert.equal(emailError(' Nama@Sekolah.id '), null);
});

test('T12: galat server diarahkan ke isian yang salah, sisanya tetap umum', () => {
  const fields = { weak_password: 'baru', invalid_current_password: 'lama' };
  assert.deepEqual(formErrorFrom(new ApiError(422, { code: 'weak_password', error: 'Terlalu lemah.' }), fields, 'Gagal.'), { id: 'baru', message: 'Terlalu lemah.' });
  assert.deepEqual(formErrorFrom(new ApiError(429, { code: 'rate_limited', error: 'Tunggu.' }), fields, 'Gagal.'), { id: null, message: 'Tunggu.' });
  assert.deepEqual(formErrorFrom(new TypeError('x'), fields, 'Gagal.'), { id: null, message: 'Gagal.' });
});

test('T12: reset kata sandi menunjuk isian yang harus diperbaiki', () => {
  assert.equal(resetPasswordClientError('pendek', 'pendek')?.id, 'reset-password');
  assert.equal(resetPasswordClientError('SandiBaru!2026kuat', 'beda')?.id, 'reset-confirmation');
  assert.equal(resetPasswordClientError('SandiBaru!2026kuat', 'SandiBaru!2026kuat'), null);
});

test('T12: ganti kata sandi menandai isian yang salah, bukan hanya spanduk', () => {
  const html = renderToStaticMarkup(createElement(ChangePasswordForm, {
    state: { ...INITIAL_CHANGE_PASSWORD_FORM, error: { id: 'cp-current', message: 'Kata sandi saat ini tidak cocok.' } },
    handlers: { onCurrent() {}, onNext() {}, onConfirm() {}, onSubmit() {}, onCancel() {} },
  }));
  const input = (id: string) => new RegExp(`<input[^>]*id="${id}"[^>]*>`, 'u').exec(html)![0];
  assert.match(input('cp-current'), /aria-invalid="true"/u);
  assert.match(input('cp-current'), /aria-describedby="cp-current-error"/u);
  assert.match(input('cp-next'), /aria-invalid="false"/u);
  assert.doesNotMatch(html, /Gagal menyimpan/u, 'galat isian tidak diulang di spanduk');
  assert.equal(changePasswordClientError({ current: 'lama', next: 'a', confirm: 'b' })?.id, 'cp-confirm');
});
