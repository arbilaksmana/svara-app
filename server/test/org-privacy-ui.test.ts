import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime.js';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime.js';
import { ToastProvider } from '../../src/components/Toast.tsx';
import { DataRequestOrganizationControl, PrivacyPage } from '../../src/screens/Public.tsx';
import { FormPage, IntroView, ReceiptView } from '../../src/screens/Respondent.tsx';
import type { ConsentPayload, PublicContextData } from '../../src/lib/api.ts';
import type { PublicOrgPrivacy } from '../../src/lib/types.ts';

const unexpectedNavigation = () => { throw new Error('Render tidak boleh melakukan navigasi'); };
const router = {
  back: unexpectedNavigation, forward: unexpectedNavigation, refresh: unexpectedNavigation,
  hmrRefresh: unexpectedNavigation, push: unexpectedNavigation, replace: unexpectedNavigation,
  prefetch: unexpectedNavigation, bfcacheId: 'test',
};

function render(node: ReactNode, pathname = '/', search = ''): string {
  return renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: pathname },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams(search) },
          createElement(ToastProvider, null, node)))),
  );
}

function orgPrivacy(overrides: Partial<PublicOrgPrivacy>): PublicOrgPrivacy {
  return {
    organization_id: 'org_smk',
    organization_name: 'SMK Nusantara',
    type: 'text',
    version: 7,
    text: 'Dokumen privasi teks milik SMK Nusantara.',
    file_name: null,
    file_mime: null,
    sha256: 'a'.repeat(64),
    file_size: null,
    updated_at: '2026-11-20T02:00:00.000Z',
    file_available: null,
    data_request_contact: 'privasi@smk.test',
    ...overrides,
  };
}

test('SSR /privacy?org menampilkan dokumen teks, nama organisasi, dan kontak scoped organisasi', () => {
  const html = render(
    createElement(PrivacyPage, { initialOrgPrivacy: orgPrivacy({}) }),
    '/privacy',
    'org=org_smk',
  );
  assert.match(html, /Kebijakan privasi SMK Nusantara/);
  assert.match(html, /Dokumen privasi teks milik SMK Nusantara\./);
  assert.match(html, /href="#legal-org-document"/, 'TOC harus menaut ke dokumen organisasi yang dirender');
  assert.match(html, /data-legal-section="legal-org-document"/, 'Dokumen organisasi harus menjadi target scroll-spy');
  assert.match(html, /privasi@smk\.test/);
  assert.doesNotMatch(html, /Kanal kontak pengendali belum ditetapkan/);
});


test('SSR /privacy?org memakai organisasi sebagai konteks tetap form permintaan dan menyediakan tracker', () => {
  const html = render(
    createElement(PrivacyPage, { initialOrgPrivacy: orgPrivacy({}) }),
    '/privacy',
    'org=org_smk',
  );
  assert.match(html, /Permintaan ini ditujukan kepada/);
  assert.match(html, /SMK Nusantara/);
  assert.match(html, /Lacak status permintaan/);
  assert.match(html, /TD-XXXX-XXXX/);
  assert.doesNotMatch(html, /Organisasi tujuan/, 'konteks fixed tidak menampilkan pemilih organisasi');
});

test('SSR /privacy?org dengan dokumen none tidak fixed-route dan memakai kontrol organisasi generik', () => {
  const html = render(
    createElement(PrivacyPage, {
      initialOrgPrivacy: orgPrivacy({ type: 'none', version: null, text: null, sha256: null }),
    }),
    '/privacy',
    'org=org_smk',
  );
  assert.doesNotMatch(html, /data-testid="fixed-org-context"/, 'dokumen none tidak boleh mengklaim tujuan tetap');
  assert.doesNotMatch(html, /Permintaan ini ditujukan kepada/);
  assert.match(html, /Organisasi tujuan/, 'kontrol routing generik tetap tampil');
  assert.match(html, /Memuat daftar organisasi/);
});

test('SSR /privacy?org menahan form selama status dokumen organisasi belum termuat', () => {
  const html = render(createElement(PrivacyPage), '/privacy', 'org=org_smk');
  assert.match(html, /Memeriksa konteks organisasi/);
  assert.doesNotMatch(html, /data-testid="fixed-org-context"/);
  assert.doesNotMatch(html, /Organisasi tujuan/, 'picker tidak boleh flash sebelum status dokumen diketahui');
});

test('SSR /privacy generik menampilkan picker loading, bukan klaim fallback platform, sampai daftar organisasi selesai', () => {
  const html = render(createElement(PrivacyPage), '/privacy');
  assert.match(html, /Memuat daftar organisasi/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /<button[^>]*disabled[^>]*>Kirim permintaan<\/button>/, 'submit ikut diblokir selama routing organisasi belum pasti');
  assert.doesNotMatch(html, /Permintaan akan diteruskan ke pengelola platform/, 'loading tidak boleh mengklaim fallback platform-level');
  assert.match(html, /Lacak status permintaan/);
  assert.match(html, /role="status"/);
  assert.match(html, /aria-live="polite"/);
});

test('kontrol organisasi membedakan loading, daftar kosong/gagal, dan daftar tersedia', () => {
  const noop = () => { };
  const loading = render(createElement(DataRequestOrganizationControl, {
    organizations: null,
    organizationId: '',
    onOrganizationChange: noop,
  }));
  assert.match(loading, /Memuat daftar organisasi/);
  assert.match(loading, /aria-busy="true"/);
  assert.doesNotMatch(loading, /Permintaan akan diteruskan ke pengelola platform/);

  const empty = render(createElement(DataRequestOrganizationControl, {
    organizations: [],
    organizationId: '',
    onOrganizationChange: noop,
  }));
  assert.match(empty, /Permintaan akan diteruskan ke pengelola platform/);
  assert.doesNotMatch(empty, /Memuat daftar organisasi/);
  assert.doesNotMatch(empty, /<select/, 'fallback empty/unavailable tidak menyajikan picker palsu');

  const available = render(createElement(DataRequestOrganizationControl, {
    organizations: [{ id: 'org_smk', name: 'SMK Nusantara' }],
    organizationId: '',
    onOrganizationChange: noop,
  }));
  assert.match(available, /SMK Nusantara/);
  assert.match(available, /Platform Svara \/ tidak yakin/);
  assert.doesNotMatch(available, /Memuat daftar organisasi/);
  assert.doesNotMatch(available, /Permintaan akan diteruskan ke pengelola platform/);
});

test('SSR /privacy?org dokumen PDF memberi tautan tab baru, bukan iframe', () => {
  const html = render(
    createElement(PrivacyPage, {
      initialOrgPrivacy: orgPrivacy({
        type: 'file', text: null, file_name: 'kebijakan.pdf', file_mime: 'application/pdf', file_size: 2048, file_available: true,
      }),
    }),
    '/privacy',
    'org=org_smk',
  );
  assert.match(html, /href="\/api\/v1\/public\/org-privacy\/org_smk\/file"/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /Buka PDF kebijakan privasi/);
  assert.doesNotMatch(html, /<iframe\b/i);
});

const RECEIPT_CTX: PublicContextData = {
  kind: 'public',
  isPublicLink: true,
  state: 'active',
  canSubmit: true,
  guardianRequired: false,
  survey: {
    title: 'Survei Organisasi', purpose: 'Uji', object_label: 'Siswa', instructions: '', organization_id: 'org_smk',
  },
  version: { number: 1, notice_version: '1.2', identity_gender_enabled: false, identity_age_enabled: false },
  consent_version: 'djE',
  questions: [],
  options: [],
  profile: {
    id: 'org_smk', organization_name: 'SMK Nusantara', organization_type: 'school',
    policy_url: '/privacy', terms_url: '/terms', retention_days: 180, data_request_contact: 'privasi@smk.test',
    cross_border_transfer: false, notice_version: '1.2', synthetic_placeholder: false,
  },
  notice: {
    id: 'n1', profile_id: 'org_smk', version: '1.2', effective_date: '2026-11-01', purpose: 'Uji', data_categories: 'Jawaban',
    module15_usage: 'Tidak ada', retention_text: '180 hari', recipients: 'Pengelola', contact: 'privasi@smk.test', rights: 'Akses',
    child_data_text: 'Tidak', cross_border_text: 'Tidak', synthetic_placeholder: false,
  },
  invitation: null,
};

const CONSENT: ConsentPayload = {
  consent_id: 'c_org', respondent_click: true, basis: 'self', notice_version: '1.2',
  guardian_evidence_status: 'not_required', guardian_evidence_ref: null,
};

const orgHref = 'href="/privacy?org=org_smk"';
const countMatches = (html: string, pattern: string) => html.split(pattern).length - 1;

test('SSR pengantar menampilkan satu tautan privasi yang sesuai dengan organisasi survei', () => {
  const html = render(createElement(IntroView, {
    token: 'pl_org', ctx: RECEIPT_CTX, attempt: 'none', onChoose: () => { }, reload: () => { },
  }), '/s/pl_org');
  assert.equal(countMatches(html, orgHref), 1, 'Pengantar menautkan dokumen privasi organisasi tepat sekali');
  assert.equal(countMatches(html, 'href="/terms"'), 1, 'Ketentuan layanan ditampilkan tepat sekali');
  assert.doesNotMatch(html, /href="\/privacy"/, 'Pengantar tidak menautkan dokumen privasi generik');
});

test('SSR formulir menyediakan navigasi ke pengantar tanpa mengulang tautan legal', () => {
  const html = render(createElement(FormPage, {
    token: 'pl_org', initialContext: RECEIPT_CTX, initialConsent: CONSENT,
  }), '/s/pl_org/form');
  // navigasi utama formulir wajib berada di landmark nav berlabel (tautan keluar sengaja
  // dipisah di bawah kartu sesuai redesign, tetapi tetap harus ada dan dapat ditab)
  const navigation = html.match(/<nav[^>]*aria-label="Navigasi formulir"[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? '';
  assert.match(navigation, /href="\/s\/pl_org"[^>]*>[\s\S]*?Kembali ke pengantar/);
  assert.match(html, /href="\/"[^>]*>[\s\S]*?Tinggalkan formulir/);
  assert.doesNotMatch(html, /href="\/(?:privacy|terms)(?:[?"#])/);
});

test('bukti survei personal menampilkan tautan privasi generik sekali', () => {
  const personalCtx: PublicContextData = {
    ...RECEIPT_CTX,
    survey: { ...RECEIPT_CTX.survey, organization_id: null },
  };
  const html = render(createElement(ReceiptView, { token: 'pl_personal', ctx: personalCtx, stored: null }), '/s/pl_personal/receipt');
  assert.equal(countMatches(html, 'href="/privacy"'), 1);
  assert.equal(countMatches(html, 'href="/terms"'), 1);
  assert.doesNotMatch(html, /privacy\?org=/);
});

test('receipt survei organisasi membawa query org pada tautan kebijakan privasi', () => {
  const html = render(createElement(ReceiptView, { token: 'pl_org', ctx: RECEIPT_CTX, stored: null }), '/s/pl_org/receipt');
  assert.equal(countMatches(html, 'href="/privacy?org=org_smk"'), 1);
  assert.doesNotMatch(html, /href="\/privacy"/, 'termasuk tautan footer shell, tidak boleh bocor ke dokumen generik');
});

test('file sumber fitur privasi organisasi valid UTF-8', async () => {
  const files = [
    'src/screens/Public.tsx',
    'src/screens/OrgDataRequests.tsx',
    'src/screens/OrgPrivacyNoticePanel.tsx',
    'src/screens/Org.tsx',
    'src/screens/Respondent.tsx',
    'src/lib/api.ts',
    'src/lib/types.ts',
    'server/org-privacy.ts',
    'server/routes/org.ts',
    'server/routes/public.ts',
    'server/test/org-privacy-notice.test.ts',
  ];
  for (const file of files) {
    const bytes = await readFile(file);
    assert.doesNotThrow(
      () => new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      `${file} harus valid UTF-8`,
    );
  }
});
