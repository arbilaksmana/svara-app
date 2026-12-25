/**
 * Dialog "Terbitkan ulang" di halaman Bagikan, dijalankan pada DOM sungguhan (jsdom).
 * Tes lain merender HTML statis; galat server dan perpindahan fokus hanya terlihat setelah tombol ditekan.
 */
import { createRequire } from 'node:module';
import { after, afterEach, beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { BootstrapData } from '../../src/lib/api.ts';
import type { Invitation } from '../../src/lib/types.ts';

type Dom = { window: Window & typeof globalThis };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => Dom;
};

const { window } = new JSDOM('<!doctype html><html lang="id"><body><div id="akar"></div></body></html>', {
  url: 'http://localhost:3000/creator/surveys/s_ulang/share',
  pretendToBeVisual: true,
});
// Radix dan React membaca DOM saat dimuat, jadi semua ini harus ada sebelum impor di bawah.
// `fetch` dan `Response` tetap milik Node.
const NODE_ONLY = new Set(['fetch', 'Response', 'Request', 'Headers', 'AbortController', 'AbortSignal', 'performance', 'crypto', 'console']);
for (const name of Object.getOwnPropertyNames(window)) {
  const fromDom = /^(?:Event|CustomEvent|EventTarget|navigator)$/u.test(name);
  if ((name in globalThis && !fromDom) || NODE_ONLY.has(name)) continue;
  Object.defineProperty(globalThis, name, { value: window[name as keyof typeof window], configurable: true, writable: true });
}
class NoResizeObserver { observe() {} unobserve() {} disconnect() {} }
Object.assign(globalThis, { window, ResizeObserver: NoResizeObserver, IS_REACT_ACT_ENVIRONMENT: true });
Object.assign(window, {
  ResizeObserver: NoResizeObserver,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
window.HTMLElement.prototype.scrollIntoView = () => {};
window.scrollTo = () => {};

const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { AppRouterContext } = await import('next/dist/shared/lib/app-router-context.shared-runtime.js');
const { PathnameContext, SearchParamsContext } = await import('next/dist/shared/lib/hooks-client-context.shared-runtime.js');
const { ToastProvider } = await import('../../src/components/Toast.tsx');
const { SharePage } = await import('../../src/screens/CreatorData.tsx');
const store = await import('../../src/lib/store.ts');
const { surveys, versions } = await import('../../src/lib/fixtures/surveys.ts');

const noNavigation = () => { throw new Error('Dialog tidak boleh berpindah halaman'); };
const router = {
  back: noNavigation, forward: noNavigation, refresh: noNavigation, hmrRefresh: noNavigation,
  push: noNavigation, replace: noNavigation, prefetch: () => {}, bfcacheId: 'tes',
};

const REVOKED: Invitation = {
  id: 'inv_lama', assignment_id: 'asg_ulang', survey_id: 's_ulang', version_id: 'v_ulang', code: 'UND-LAMA', status: 'revoked',
  expires_at: null, used_at: null, revoked_at: '2026-11-20T03:00:00Z', revoked_reason: null, token_hash: '',
};
const FRESH: Invitation = { ...REVOKED, id: 'inv_baru', code: 'UND-BARU', status: 'active', revoked_at: null, token: 'tok_undangan_baru' };

function payload(invitations: Invitation[]): BootstrapData {
  return {
    account: { id: 'u_pemilik', display_name: 'Pemilik Survei', email: 'pemilik@svara.local', role: 'creator', status: 'active', organization_id: 'org_smk' },
    surveys: [{ ...surveys[0]!, id: 's_ulang', owner_id: 'u_pemilik', status: 'published', current_version_id: 'v_ulang' }],
    versions: [{ ...versions[0]!, id: 'v_ulang', survey_id: 's_ulang', status: 'published', published_at: '2026-11-03T03:00:00Z', question_ids: [] }],
    assignments: [{ id: 'asg_ulang', survey_id: 's_ulang', version_id: 'v_ulang', label: 'Kelas A', participant_ref: 'P-01' }],
    invitations, profiles: [], notices: [], surveyProfiles: {}, questions: [], options: [], publicLinks: [], settings: {}, grants: [],
    accounts: [], organizations: [], auditLogs: [], integrationEvents: [], dataRequests: [], serverTime: '2026-12-07T00:00:00Z',
  };
}

/** Server tiruan: hanya batas jaringan yang diganti, selebihnya kode layar yang sebenarnya. */
async function openShare(t: TestContext, reissue: () => Response, invitation = REVOKED): Promise<void> {
  let current = [invitation];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (init?.method === 'POST') {
      assert.match(String(input), /\/invitations\/inv_lama\/reissue$/u);
      const response = reissue();
      if (response.ok) current = [FRESH, invitation];
      return response;
    }
    return Response.json({ data: payload(current) });
  });
  await store.refreshBootstrap();
  await act(async () => root.render(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: '/creator/surveys/s_ulang/share' },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ToastProvider, null, createElement(SharePage, { id: 's_ulang' }))))),
  ));
}

const refuse = (status: number, code: string, error: string) => () => Response.json({ code, error }, { status });

let root: ReturnType<typeof createRoot>;
beforeEach(() => { root = createRoot(document.getElementById('akar')!); });
afterEach(async () => { await act(async () => root.unmount()); });
after(() => window.close());

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const trigger = () => document.querySelector<HTMLButtonElement>('[aria-label="Terbitkan ulang undangan UND-LAMA"]');
const inDialog = (name: string) => {
  const button = Array.from(dialog()!.querySelectorAll('button')).find((item) => item.textContent === name);
  assert.ok(button, `tombol "${name}" harus ada di dialog`);
  return button;
};
/**
 * Radix memindahkan fokus lewat `setTimeout(0)` yang baru dipasang saat dialog dilepas, dan React melepasnya di akhir
 * `act`. Jeda di dalam `act` yang sama bisa selesai sebelum timer itu berjalan, jadi tunggu sekali lagi sesudahnya.
 */
async function settle(action: () => void): Promise<void> {
  const wait = () => new Promise((resolve) => setTimeout(resolve, 20));
  await act(async () => { action(); await wait(); });
  await act(async () => { await wait(); });
}
/** Seperti pengguna: tombol mendapat fokus, lalu ditekan. */
async function press(button: HTMLElement): Promise<void> {
  await settle(() => { button.focus(); button.click(); });
}
async function escape(): Promise<void> {
  await settle(() => {
    document.activeElement!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
}
const focused = () => {
  const node = document.activeElement as HTMLElement;
  return node.id || node.getAttribute('aria-label') || node.textContent || node.tagName;
};

test('penolakan server tampil sebagai peringatan di dalam dialog, dan dialog tetap terbuka', async (t) => {
  await openShare(t, refuse(409, 'survey_closed', 'Survei sudah ditutup.'));
  await press(trigger()!);
  await press(inDialog('Terbitkan ulang'));

  const alert = dialog()?.querySelector('[role="alert"]');
  assert.ok(alert, 'peringatan dibacakan pembaca layar karena berada di dalam dialog dengan role="alert"');
  assert.match(alert.textContent!, /Undangan belum diterbitkan ulang.*Survei sudah ditutup\./u);
  assert.equal(alert.closest('[aria-hidden="true"], [inert]'), null, 'peringatan tidak disembunyikan dari pembaca layar');
  assert.ok(dialog()!.contains(document.activeElement), 'fokus tetap di dalam dialog agar bisa mencoba lagi');
  assert.equal(inDialog('Terbitkan ulang').disabled, false, 'bisa dicoba lagi');

  await press(inDialog('Batal'));
  assert.equal(dialog(), null);
  assert.equal(focused(), 'Terbitkan ulang undangan UND-LAMA', 'fokus kembali ke tombol yang membuka dialog');
});

test('tanggal yang ditolak server ditandai pada isiannya dan isian itu mendapat fokus', async (t) => {
  await openShare(t, refuse(422, 'validation_error', 'Batas waktu undangan ini sudah lewat. Pilih tanggal baru.'));
  await press(trigger()!);
  await press(inDialog('Terbitkan ulang'));

  const date = dialog()!.querySelector<HTMLInputElement>('input[type="date"]')!;
  assert.equal(date.getAttribute('aria-invalid'), 'true');
  const description = date.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)?.textContent).join(' ');
  assert.match(description, /Batas waktu undangan ini sudah lewat\. Pilih tanggal baru\./u, 'pesan terbaca bersama isian tanggal');
  assert.equal(document.activeElement, date);
});

test('undangan yang batas waktunya lewat meminta tanggal sebelum menghubungi server', async (t) => {
  await openShare(t, () => assert.fail('server tidak boleh dipanggil tanpa tanggal'), { ...REVOKED, expires_at: '2026-11-19T16:59:59Z' });
  await press(trigger()!);
  const date = dialog()!.querySelector<HTMLInputElement>('input[type="date"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(date, '');
    date.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  await press(inDialog('Terbitkan ulang'));

  assert.equal(document.getElementById(`${date.id}-error`)?.textContent, 'Pilih tanggal baru.');
  assert.equal(document.activeElement, date);
});

test('Escape menutup dialog dan mengembalikan fokus ke tombol di baris undangan', async (t) => {
  await openShare(t, () => assert.fail('menutup dialog tidak boleh memanggil server'));
  await press(trigger()!);
  assert.ok(dialog()!.contains(document.activeElement), 'fokus masuk ke dialog saat dibuka');
  await escape();

  assert.equal(dialog(), null);
  assert.equal(focused(), 'Terbitkan ulang undangan UND-LAMA');
});

test('setelah berhasil, fokus berpindah ke tautan undangan yang baru', async (t) => {
  await openShare(t, () => Response.json({ data: { invitation: FRESH, token: 'tok_undangan_baru', url: '/s/tok_undangan_baru' } }, { status: 201 }));
  await press(trigger()!);
  await press(inDialog('Terbitkan ulang'));

  assert.equal(dialog(), null);
  assert.equal(trigger(), null, 'tombol lama hilang, jadi fokus tidak bisa kembali ke sana');
  const target = document.activeElement!;
  assert.match(target.textContent!, /^Undangan UND-BARU dibuat/u);
  assert.ok(target.querySelector('a[href$="/s/tok_undangan_baru"]'), 'tautan barunya ada di tempat fokus mendarat');
});
