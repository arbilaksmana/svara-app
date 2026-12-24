'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FileText } from 'runeicons-react/icons/FileText';
import { ChartBar } from 'runeicons-react/icons/ChartBar';
import { Send } from 'runeicons-react/icons/Send';
import { Server } from 'runeicons-react/icons/Server';
import { Shell } from '../components/Shell';
import { withIconClass } from '../components/rune-icon';
import { AnimatedBeam } from '../components/magicui/animated-beam';
import { BEAM_COLORS, FlowNode } from '../components/flow-diagram';
import { Table as UiTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';

const FileTextIcon = withIconClass(FileText);
const ChartBarIcon = withIconClass(ChartBar);
const SendIcon = withIconClass(Send);
const ServerIcon = withIconClass(Server);

function InlineCode({ children }: { children: ReactNode }) {
  return <code className="rounded-md bg-n100 px-1.5 py-0.5 font-mono text-caption font-medium text-ink">{children}</code>;
}

/** Blok dapat digulir ke samping, jadi harus bisa difokus agar pengguna papan ketik dapat menggulirnya. */
function CodeBlock({ label, children }: { label: string; children: string }) {
  return (
    <pre tabIndex={0} role="region" aria-label={label} className="overflow-x-auto rounded-2xl bg-dark p-5 font-mono text-caption leading-relaxed text-n0 ring-1 ring-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">
      <code>{children}</code>
    </pre>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section data-doc-section={id} aria-labelledby={id} className="flex flex-col gap-5 border-t border-n200 pt-10">
      <h2 id={id} className="scroll-mt-28 wrap-break-word text-h2 font-semibold tracking-tight text-ink">{title}</h2>
      {children}
    </section>
  );
}

function SubSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h3 id={id} className="text-h3 font-semibold text-ink">{title}</h3>
      {children}
    </section>
  );
}

function EndpointHeading({ method, path, children }: { method: 'GET' | 'POST'; path: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-n200 bg-white p-5">
      <div className="flex flex-wrap items-center gap-3">
        <p
          className={
            'rounded-full px-2.5 py-0.5 font-mono text-caption font-semibold ' +
            (method === 'GET' ? 'bg-action-soft text-action' : 'bg-success-soft text-success-text')
          }
        >
          {method}
        </p>
        <h3 className="min-w-0 wrap-anywhere font-mono text-body font-semibold text-ink">{path}</h3>
      </div>
      <div className="max-w-[76ch] text-body-sm text-ink-muted">{children}</div>
    </div>
  );
}

/* Tabel dokumentasi memakai komponen Table shadcn/ui dengan token warna Svara. */
function Table({ label, head, rows }: { label: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-n200 bg-white">
      <UiTable scrollRegionLabel={label} className="min-w-[560px] text-body-sm">
        <TableHeader className="bg-n50">
          <TableRow className="border-n200 hover:bg-transparent">
            {head.map((cell) => (
              <TableHead key={cell} scope="col" className="h-11 px-4 font-semibold text-ink">
                {cell}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={index} className="border-n200 hover:bg-n50">
              {row.map((cell, cellIndex) => (
                <TableCell key={cellIndex} className="whitespace-normal px-4 py-3 align-top text-ink-muted">
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </UiTable>
    </div>
  );
}

/* Diagram alur integrasi (Magic UI Animated Beam), sebahasa dengan diagram Persetujuan di landing. */
function IntegrationFlow() {
  const containerRef = useRef<HTMLDivElement>(null);
  const partner = useRef<HTMLSpanElement>(null);
  const hub = useRef<HTMLSpanElement>(null);
  const invite = useRef<HTMLSpanElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const data = useRef<HTMLSpanElement>(null);
  return (
    <div
      ref={containerRef}
      role="img"
      aria-label="Alur integrasi: server mitra memanggil Svara /integration/v1 dengan bearer token untuk membuat undangan peserta, membaca status penugasan, dan membaca data survei dalam cakupan."
      className="relative flex flex-col gap-10 rounded-3xl border border-n200 bg-white px-8 py-10 lg:flex-row lg:items-center lg:justify-between lg:gap-6 lg:px-14 lg:py-14"
    >
      <div aria-hidden="true" className="contents">
        <FlowNode nodeRef={partner} Icon={ServerIcon} label="Server mitra" caption="Bearer token" chain />
        <FlowNode nodeRef={hub} hub label="/integration/v1" caption="Cakupan token" chain />
        <div className="flex flex-col gap-6 ps-24 lg:gap-5 lg:ps-0">
          <FlowNode nodeRef={invite} Icon={SendIcon} label="Undangan peserta" />
          <FlowNode nodeRef={status} Icon={FileTextIcon} label="Status penugasan" />
          <FlowNode nodeRef={data} Icon={ChartBarIcon} label="Data survei" />
        </div>
        <AnimatedBeam containerRef={containerRef} fromRef={partner} toRef={hub} {...BEAM_COLORS} />
        <AnimatedBeam containerRef={containerRef} fromRef={hub} toRef={invite} {...BEAM_COLORS} />
        <AnimatedBeam containerRef={containerRef} fromRef={hub} toRef={status} {...BEAM_COLORS} />
        <AnimatedBeam containerRef={containerRef} fromRef={hub} toRef={data} {...BEAM_COLORS} />
      </div>
    </div>
  );
}

const TOC = [
  ['akses', 'Akses dan kredensial'],
  ['versioning', 'Versioning'],
  ['rate-limit', 'Rate limit dan polling'],
  ['discovery', 'Discovery survei'],
  ['undangan', 'Undangan peserta'],
  ['reissue', 'Reissue undangan'],
  ['status', 'Status assignment'],
  ['data', 'Baca data survei'],
  ['kesalahan', 'Bentuk kesalahan'],
] as const;

/* Daftar isi menandai bagian yang sedang dibaca (scroll-spy dari event scroll, sama seperti navbar landing). */
function DocsToc() {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    const update = () => {
      const line = window.innerHeight * 0.3;
      let found: string | null = null;
      document.querySelectorAll<HTMLElement>('[data-doc-section]').forEach((el) => {
        if (el.getBoundingClientRect().top <= line) found = el.dataset.docSection ?? null;
      });
      setActive(found);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return (
    <nav aria-label="Daftar isi dokumentasi integrasi" className="lg:sticky lg:top-28 lg:self-start">
      <p className="font-mono text-caption font-semibold tracking-mono text-ink-muted">ISI DOKUMEN</p>
      <ul className="mt-3 grid gap-0.5 border-s border-n200 sm:grid-cols-2 lg:grid-cols-1">
        {TOC.map(([id, label]) => (
          <li key={id}>
            <a
              href={`#${id}`}
              aria-current={active === id ? 'location' : undefined}
              className={
                '-ms-px flex min-h-10 items-center border-s-2 ps-4 text-body-sm no-underline transition-colors duration-150 ' +
                (active === id ? 'border-action font-semibold text-ink' : 'border-transparent text-ink-muted hover:text-ink')
              }
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const DISCOVERY_RESPONSE = `{
  "data": [
    {
      "id": "s_demo4",
      "title": "Evaluasi layanan semester lalu",
      "status": "archived",
      "active_version_id": null,
      "active_version_number": null
    },
    {
      "id": "s_demo2",
      "title": "Kepuasan layanan perpustakaan",
      "status": "published",
      "active_version_id": "v_demo2_1",
      "active_version_number": 1
    },
    {
      "id": "s_demo1",
      "title": "Pengalaman penggunaan alat bantu tugas",
      "status": "published",
      "active_version_id": "v_demo1_1",
      "active_version_number": 1
    }
  ]
}`;

const CREATE_REQUEST = `{
  "participant_ref": "peserta-001:modul-13",
  "label": "Kelas A · 01",
  "expires_at": "2027-01-01T00:00:00Z"
}`;

const CREATE_RESPONSE = `{
  "data": {
    "assignment_id": "a_9f34ddc0a256f5a1",
    "invitation_id": "inv_2dc5f7cf2ac59c8d",
    "version_id": "v_demo1_1",
    "code": "UND-7F4A-91C2-K8QM",
    "token": "rT7sOcW4X0Jz0y6Jr0p8nK3m",
    "url": "/s/rT7sOcW4X0Jz0y6Jr0p8nK3m",
    "expires_at": "2027-01-01T00:00:00.000Z"
  }
}`;

const CONFLICT_RESPONSE = `{
  "error": "Peserta sudah memiliki penugasan untuk survei ini.",
  "code": "assignment_exists",
  "assignment_id": "a_9f34ddc0a256f5a1",
  "invitation_id": "inv_2dc5f7cf2ac59c8d",
  "invitation_status": "active"
}`;

const REISSUE_RESPONSE = `{
  "data": {
    "assignment_id": "a_9f34ddc0a256f5a1",
    "invitation_id": "inv_74d4a4ad2b4b1d62",
    "version_id": "v_demo1_1",
    "code": "UND-19C4-A77E-5XHT",
    "token": "m0h3i9N1o0S2yq8Jr7sL0pWd",
    "url": "/s/m0h3i9N1o0S2yq8Jr7sL0pWd",
    "expires_at": "2027-02-01T16:59:59.000Z"
  }
}`;

const STATUS_RESPONSE = `{
  "data": {
    "assignment_id": "a_9f34ddc0a256f5a1",
    "survey_id": "s_demo1",
    "participant_ref": "peserta-001:modul-13",
    "label": "Kelas A · 01",
    "version_id": "v_demo1_1",
    "answered_version_id": "v_demo1_2",
    "invitation_status": "used",
    "submitted": true,
    "submitted_at": "2026-11-20T08:30:00.000Z",
    "response_id": "r_0d91aa7efdb62d39"
  }
}`;

const SURVEY_DATA_RESPONSE = `{
  "schema_version": 2,
  "survey_id": "s_demo1",
  "survey_version": 1,
  "survey_version_status": "published",
  "collection_modes": ["standalone", "integrated"],
  "identity_sources": ["local", "partner"],
  "columns": [
    "response_id",
    "respondent_id",
    "submitted_at",
    "assignment_id",
    "version_id",
    "question_code",
    "value",
    "option_id",
    "skipped"
  ],
  "free_text_included": true,
  "pagination": {
    "limit": 500,
    "offset": 0,
    "total": 3
  },
  "data": [
    {
      "response_id": "r_0d91aa7efdb62d39",
      "respondent_id": "p_548d5091a62d",
      "submitted_at": "2026-11-20T08:30:00.000Z",
      "assignment_id": "a_9f34ddc0a256f5a1",
      "version_id": "v_demo1_1",
      "question_code": "AD01",
      "value": 4,
      "option_id": "q_ad01_opt4",
      "skipped": false
    },
    {
      "response_id": "r_0d91aa7efdb62d39",
      "respondent_id": "p_548d5091a62d",
      "submitted_at": "2026-11-20T08:30:00.000Z",
      "assignment_id": "a_9f34ddc0a256f5a1",
      "version_id": "v_demo1_1",
      "question_code": "K02",
      "value": "Perlu panduan singkat.",
      "option_id": null,
      "skipped": false
    },
    {
      "response_id": "r_0d91aa7efdb62d39",
      "respondent_id": "p_548d5091a62d",
      "submitted_at": "2026-11-20T08:30:00.000Z",
      "assignment_id": "a_9f34ddc0a256f5a1",
      "version_id": "v_demo1_1",
      "question_code": "TS01",
      "value": null,
      "option_id": null,
      "skipped": true
    }
  ]
}`;

export function IntegrationDocsPage() {
  return (
    <Shell kind="public" title="Integrasi API untuk mitra" hideHeading>
      <div className="flex flex-col gap-10 pb-16 lg:gap-14">
        <header className="flex flex-col items-start gap-4">
          <p className="rounded-full bg-action-soft px-3 py-1 text-caption font-semibold text-action">Partner preview</p>
          <h1 className="wrap-break-word text-balance text-[clamp(1.85rem,3.8vw,3rem)] font-bold leading-[1.08] tracking-[-0.03em] text-ink">
            Integrasi API untuk mitra
          </h1>
          <p className="max-w-[70ch] text-pretty text-body text-ink-muted">
            Kontrak server-to-server untuk sistem afiliasi yang membuat undangan, membaca status penugasan, dan mengambil data survei
            dalam cakupan yang diberikan administrator.
          </p>
          <p className="max-w-[72ch] text-body-sm text-ink-muted">
            Kontrak <InlineCode>/integration/v1</InlineCode> stabil; endpoint lain dapat berubah. Integrasi ini untuk mitra afiliasi,
            bukan API self-service publik.
          </p>
        </header>

        <IntegrationFlow />

        <div className="grid gap-10 lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-14">
          <DocsToc />
          <div className="flex min-w-0 max-w-[860px] flex-col gap-10">

            <Section id="akses" title="Akses server-to-server dan kredensial">
              <p className="max-w-[76ch] text-body text-ink-muted">
                Semua endpoint memakai bearer token dan dipanggil dari server mitra. Token bukan sesi pengelola, tidak memerlukan
                header <InlineCode>X-Svara-Client</InlineCode>, dan tidak boleh dipakai dari browser. Server Svara hanya menyimpan SHA-256 token.
              </p>
              <CodeBlock label="Contoh header otorisasi">{`Authorization: Bearer <token-integrasi>`}</CodeBlock>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-2xl border border-n200 bg-white p-5">
                  <p className="text-body font-semibold text-ink">Cakupan organisasi</p>
                  <p className="mt-1 text-body-sm text-ink-muted">Token dengan <InlineCode>organization_id</InlineCode> dapat mengakses semua survei milik organisasi itu.</p>
                </div>
                <div className="rounded-2xl border border-n200 bg-white p-5">
                  <p className="text-body font-semibold text-ink">Cakupan satu survei</p>
                  <p className="mt-1 text-body-sm text-ink-muted">Token dengan <InlineCode>survey_id</InlineCode> hanya dapat mengakses survei tersebut.</p>
                </div>
              </div>
              <p className="max-w-[76ch] text-body text-ink-muted">
                Survei di luar cakupan dijawab persis seperti survei yang tidak ada. Pada endpoint daftar, survei itu tidak muncul sama sekali.
                Token dapat memiliki <InlineCode>expires_at</InlineCode>.
              </p>
              <SubSection id="minta-kredensial" title="Cara meminta kredensial">
                <p className="max-w-[76ch] text-body text-ink-muted">
                  Kredensial tidak diterbitkan self-service. Mitra meminta kepada administrator Svara pada organisasi atau deployment yang
                  mengelola integrasi, dengan menyebutkan nama consumer, cakupan yang dibutuhkan, dan masa berlaku yang diminta. Super admin
                  menerbitkan token dari seksi Kredensial integrasi di <InlineCode>/admin/integration</InlineCode>, atau menjalankan
                  perintah berikut dari server yang memiliki akses database:
                </p>
                <CodeBlock label="Perintah penerbitan token">{`pnpm integration:issue -- --consumer modul-15-paud --organization org_smk --expires 2027-01-01T00:00:00Z
# atau cakupan satu survei:
pnpm integration:issue -- --consumer modul-13-becraft --survey s_demo1`}</CodeBlock>
                <p className="max-w-[76ch] text-body-sm text-ink-muted">
                  Token mentah dicetak sekali. Salin langsung ke secret manager konsumen; jangan menaruhnya di kode sumber, log, atau browser.
                  Token dapat dicabut kapan saja dari <InlineCode>/admin/integration</InlineCode>; pencabutan berlaku seketika.
                </p>
              </SubSection>
            </Section>

            <Section id="versioning" title="Versioning /integration/v1">
              <p className="max-w-[76ch] text-body text-ink-muted">
                Seluruh endpoint integrasi berada di bawah prefix <InlineCode>/api/v1/integration/v1</InlineCode>. Endpoint lama tanpa segmen
                versi dipensiunkan, bukan dipertahankan sebagai alias, karena integrasi belum pernah dipakai production dan tidak ada konsumen
                live yang memerlukan masa transisi. Path lama menjawab <InlineCode>404 not_found</InlineCode>.
              </p>
              <Table
                label="Path aktif dan path lama"
                head={['Status', 'Path']}
                rows={[
                  ['Aktif', <InlineCode key="new">/api/v1/integration/v1/…</InlineCode>],
                  ['Dipensiunkan', <InlineCode key="old">/api/v1/integration/survey-data</InlineCode>],
                  ['Dipensiunkan', <InlineCode key="old2">/api/v1/integration/surveys/…</InlineCode>],
                  ['Dipensiunkan', <InlineCode key="old3">/api/v1/integration/assignments/…</InlineCode>],
                ]}
              />
            </Section>

            <Section id="rate-limit" title="Rate limit dan polling">
              <Table
                label="Batas permintaan per kelompok"
                head={['Kelompok', 'Endpoint', 'Batas']}
                rows={[
                  ['Pembacaan', 'GET /integration/v1/surveys, GET /integration/v1/survey-data, GET /integration/v1/surveys/{id}/assignments/{assignmentId}', '120 permintaan per 10 menit per token'],
                  ['Pembuatan/reissue undangan', 'POST /integration/v1/surveys/{id}/invitations, POST /integration/v1/assignments/{id}/invitations', '120 permintaan per 10 menit per token, berbagi bucket yang sama'],
                ]}
              />
              <p className="max-w-[76ch] text-body text-ink-muted">
                Permintaan berikutnya ditolak <InlineCode>429 rate_limited</InlineCode>. Webhook belum tersedia pada partner preview ini;
                konsumen memakai polling secukupnya. Respons <InlineCode>200</InlineCode> dengan <InlineCode>data: []</InlineCode> adalah keadaan normal,
                bukan kegagalan.
              </p>
            </Section>

            <Section id="discovery" title="1. Discovery survei dalam cakupan">
              <EndpointHeading method="GET" path="/api/v1/integration/v1/surveys">
                Token bercakupan organisasi melihat semua survei organisasi itu; token bercakupan survei hanya melihat survei tersebut.
                Tidak ada parameter untuk memilih survei lintas-cakupan.
              </EndpointHeading>
              <CodeBlock label="Permintaan daftar survei">{`GET /api/v1/integration/v1/surveys
Authorization: Bearer <token-integrasi>`}</CodeBlock>
              <p className="text-body-sm font-semibold text-ink">Respons 200</p>
              <CodeBlock label="Respons daftar survei">{DISCOVERY_RESPONSE}</CodeBlock>
              <Table
                label="Field respons daftar survei"
                head={['Field', 'Tipe', 'Arti']}
                rows={[
                  [<InlineCode key="id">id</InlineCode>, 'string', 'ID survei yang dipakai pada endpoint lain.'],
                  [<InlineCode key="title">title</InlineCode>, 'string', 'Judul survei.'],
                  [<InlineCode key="status">status</InlineCode>, 'string', 'Status survei apa adanya, misalnya draft, published, closed, atau archived.'],
                  [<InlineCode key="avid">active_version_id</InlineCode>, 'string atau null', 'ID versi yang saat ini berstatus published; null bila tidak ada versi aktif.'],
                  [<InlineCode key="avn">active_version_number</InlineCode>, 'number atau null', 'Nomor versi yang sama; null bila tidak ada versi aktif.'],
                ]}
              />
              <p className="max-w-[76ch] text-body-sm text-ink-muted">
                <InlineCode>active_version_*</InlineCode> adalah versi terbit terbaru yang masih berstatus <InlineCode>published</InlineCode>, bukan draf
                <InlineCode>current_version_id</InlineCode> dan bukan versi yang sudah ditutup. Daftar diurutkan menurut judul case-insensitive lalu ID survei.
              </p>
            </Section>

            <Section id="undangan" title="2. Buat undangan peserta">
              <EndpointHeading method="POST" path="/api/v1/integration/v1/surveys/{survey_id}/invitations">
                Membuat assignment dan undangan individual untuk satu peserta pada versi terbit terbaru.
              </EndpointHeading>
              <CodeBlock label="Permintaan buat undangan">{`POST /api/v1/integration/v1/surveys/{survey_id}/invitations
Content-Type: application/json
Authorization: Bearer <token-integrasi>`}</CodeBlock>
              <p className="text-body-sm font-semibold text-ink">Badan</p>
              <CodeBlock label="Badan permintaan buat undangan">{CREATE_REQUEST}</CodeBlock>
              <ul className="list-inside list-disc text-body-sm text-ink-muted">
                <li><InlineCode>participant_ref</InlineCode> wajib, maksimal 200 karakter, unik per survei.</li>
                <li><InlineCode>label</InlineCode> wajib, maksimal 200 karakter.</li>
                <li><InlineCode>expires_at</InlineCode> opsional: tanggal (berlaku sampai 23.59 WIB hari itu) atau tanggal-waktu ISO-8601 berzona waktu, harus di masa depan.</li>
              </ul>
              <p className="text-body-sm font-semibold text-ink">Respons 201</p>
              <CodeBlock label="Respons buat undangan">{CREATE_RESPONSE}</CodeBlock>
              <p className="max-w-[76ch] text-body-sm text-ink-muted">
                Token mentah hanya muncul pada respons ini; server hanya menyimpan hash-nya. Bila participant_ref sudah memiliki assignment,
                respons 409 adalah:
              </p>
              <CodeBlock label="Respons penugasan sudah ada">{CONFLICT_RESPONSE}</CodeBlock>
            </Section>

            <Section id="reissue" title="3. Reissue undangan assignment">
              <EndpointHeading method="POST" path="/api/v1/integration/v1/assignments/{assignment_id}/invitations">
                Mencabut undangan aktif lama dan menerbitkan token baru untuk assignment yang sama.
              </EndpointHeading>
              <CodeBlock label="Permintaan undangan ulang">{`POST /api/v1/integration/v1/assignments/{assignment_id}/invitations
Content-Type: application/json
Authorization: Bearer <token-integrasi>

{
  "expires_at": "2027-02-01"
}`}</CodeBlock>
              <p className="text-body-sm font-semibold text-ink">Respons 201</p>
              <CodeBlock label="Respons undangan ulang">{REISSUE_RESPONSE}</CodeBlock>
              <p className="max-w-[76ch] text-body-sm text-ink-muted">
                <InlineCode>version_id</InlineCode> tetap versi yang tercatat pada assignment. Assignment yang sudah memiliki respons final ditolak
                <InlineCode>409 already_submitted</InlineCode>.
              </p>
            </Section>

            <Section id="status" title="4. Status satu assignment">
              <EndpointHeading method="GET" path="/api/v1/integration/v1/surveys/{survey_id}/assignments/{assignment_id}">
                Membaca status undangan dan bukti respons final untuk satu assignment.
              </EndpointHeading>
              <CodeBlock label="Permintaan status penugasan">{`GET /api/v1/integration/v1/surveys/{survey_id}/assignments/{assignment_id}
Authorization: Bearer <token-integrasi>`}</CodeBlock>
              <p className="text-body-sm font-semibold text-ink">Respons 200</p>
              <CodeBlock label="Respons status penugasan">{STATUS_RESPONSE}</CodeBlock>
              <ul className="list-inside list-disc text-body-sm text-ink-muted">
                <li><InlineCode>version_id</InlineCode>: versi yang tercatat pada assignment saat undangan dibuat.</li>
                <li><InlineCode>answered_version_id</InlineCode>: versi yang benar-benar dijawab; null sebelum submit.</li>
                <li><InlineCode>invitation_status</InlineCode>: active, used, revoked, expired, atau none.</li>
                <li><InlineCode>submitted</InlineCode>: bukti ada respons final; jangan menyimpulkan status hanya dari version_id.</li>
              </ul>
            </Section>

            <Section id="data" title="5. Baca data survei">
              <EndpointHeading method="GET" path="/api/v1/integration/v1/survey-data?survey_id=s_demo1&version=1&limit=500&offset=0">
                Membaca jawaban dalam format long: satu objek untuk satu jawaban pada satu pertanyaan.
              </EndpointHeading>
              <CodeBlock label="Permintaan data survei">{`GET /api/v1/integration/v1/survey-data?survey_id=s_demo1&version=1&limit=500&offset=0
Authorization: Bearer <token-integrasi>`}</CodeBlock>
              <Table
                label="Parameter permintaan data survei"
                head={['Parameter', 'Wajib', 'Arti']}
                rows={[
                  [<InlineCode key="sid">survey_id</InlineCode>, 'ya', 'ID survei. Di luar cakupan dijawab 404 not_found yang sama dengan survei tidak ada.'],
                  [<InlineCode key="ver">version</InlineCode>, 'tidak', 'Nomor versi atau ID versi. Hanya versi yang pernah terbit dapat dibaca.'],
                  [<InlineCode key="aid">assignment_id</InlineCode>, 'tidak', 'Memfilter jawaban pada assignment itu; assignment survei lain menghasilkan 200 dengan data kosong.'],
                  [<InlineCode key="lim">limit</InlineCode>, 'tidak', 'Jumlah maksimum baris jawaban per halaman. Default 100, maksimum 500.'],
                  [<InlineCode key="off">offset</InlineCode>, 'tidak', 'Offset baris jawaban, default 0; nilai tidak valid dianggap 0.'],
                ]}
              />
              <p className="text-body-sm font-semibold text-ink">Respons 200</p>
              <CodeBlock label="Respons data survei">{SURVEY_DATA_RESPONSE}</CodeBlock>
              <SubSection id="kontrak-data" title="Kontrak schema_version 2">
                <p className="max-w-[76ch] text-body text-ink-muted">
                  <InlineCode>schema_version</InlineCode> adalah 2. Tiga jawaban pada satu respons muncul sebagai tiga baris dengan
                  <InlineCode>response_id</InlineCode> yang sama. Kelompokkan berdasarkan <InlineCode>response_id</InlineCode>; satu halaman dapat memotong
                  respons di tengah jawaban.
                </p>
                <Table
                  label="Field baris data survei"
                  head={['Field', 'Tipe', 'Arti']}
                  rows={[
                    [<InlineCode key="rid">response_id</InlineCode>, 'string', 'ID respons final.'],
                    [<InlineCode key="respondent">respondent_id</InlineCode>, 'string', 'ID responden internal/terpadu.'],
                    [<InlineCode key="submitted">submitted_at</InlineCode>, 'string', 'Waktu submit ISO-8601 UTC.'],
                    [<InlineCode key="assignment">assignment_id</InlineCode>, 'string atau null', 'Assignment undangan; null untuk tautan umum.'],
                    [<InlineCode key="version">version_id</InlineCode>, 'string', 'Versi yang benar-benar dijawab baris ini.'],
                    [<InlineCode key="qcode">question_code</InlineCode>, 'string', 'Kode pertanyaan pada versi survei.'],
                    [<InlineCode key="value">value</InlineCode>, 'number, string, atau null', 'Angka untuk pertanyaan beropsi; string untuk short_text; null bila tidak dijawab.'],
                    [<InlineCode key="option">option_id</InlineCode>, 'string atau null', 'ID opsi yang dipilih; null untuk teks bebas atau jawaban kosong.'],
                    [<InlineCode key="skipped">skipped</InlineCode>, 'boolean', 'true bila pertanyaan tidak dijawab.'],
                  ]}
                />
                <p className="max-w-[76ch] text-body text-ink-muted">
                  Teks bebas disertakan sebagai string pada <InlineCode>value</InlineCode> dan <InlineCode>free_text_included</InlineCode> selalu true.
                  Teks bebas dapat memuat data pribadi yang ditulis responden, jadi konsumen wajib memperlakukannya sebagai data terbatas.
                </p>
              </SubSection>
              <SubSection id="versi-paginasi" title="Versi, data kosong, dan paginasi">
                <ul className="list-inside list-disc text-body-sm text-ink-muted">
                  <li>Tanpa filter, server memakai versi terbit terbaru yang pernah diterbitkan, termasuk versi yang kini closed.</li>
                  <li><InlineCode>data[].version_id</InlineCode> adalah kunci pengelompokan versi yang benar setelah republish.</li>
                  <li>Pada jalur assignment, filter version yang tidak cocok menghasilkan 200 dengan data kosong, bukan 404.</li>
                  <li><InlineCode>pagination.total</InlineCode> menghitung baris jawaban long, bukan jumlah respons.</li>
                  <li>Baris diurutkan menurut submitted_at, response_id, lalu question_code; naikkan offset sampai offset ≥ total.</li>
                </ul>
              </SubSection>
            </Section>

            <Section id="kesalahan" title="Bentuk kesalahan umum">
              <CodeBlock label="Contoh respons kesalahan">{`{
  "error": "Survei tidak ditemukan untuk cakupan layanan.",
  "code": "not_found"
}`}</CodeBlock>
              <Table
                label="Daftar kode kesalahan"
                head={['Status', 'Code', 'Arti']}
                rows={[
                  ['401', <InlineCode key="e401">unauthenticated_service</InlineCode>, 'Bearer tidak ada atau tidak dikenal.'],
                  ['403', <InlineCode key="e403">forbidden_service_scope</InlineCode>, 'Token kedaluwarsa atau baris cakupannya tidak sah.'],
                  ['404', <InlineCode key="e404">not_found</InlineCode>, 'Survei/assignment tidak ada atau di luar cakupan.'],
                  ['404', <InlineCode key="e404v">version_not_found</InlineCode>, 'Versi tidak ada, masih draf, atau tidak pernah terbit.'],
                  ['409', <InlineCode key="e409a">no_published_version</InlineCode>, 'Undangan diminta sebelum survei memiliki versi terbit.'],
                  ['409', <InlineCode key="e409arsip">survey_archived</InlineCode>, 'Undangan diminta atau diterbitkan ulang saat survei diarsipkan.'],
                  ['409', <InlineCode key="e409b">assignment_exists</InlineCode>, 'participant_ref sudah memiliki assignment pada survei itu.'],
                  ['409', <InlineCode key="e409c">already_submitted</InlineCode>, 'Reissue diminta untuk assignment yang sudah memiliki respons final.'],
                  ['422', <InlineCode key="e422">validation_error</InlineCode>, 'Badan atau query tidak valid.'],
                  ['429', <InlineCode key="e429">rate_limited</InlineCode>, 'Kuota token habis.'],
                ]}
              />
              <p className="max-w-[76ch] text-body-sm text-ink-muted">
                Setiap pembacaan survey-data yang berhasil dicatat pada audit dengan nama consumer token sebagai actor; jawaban dan token tidak
                disalin ke audit. Event outbound <InlineCode>survey.submitted</InlineCode> hanya jejak observabilitas integrasi dan bukan bagian kontrak pembacaan ini.
              </p>
            </Section>
          </div>
        </div>
      </div>
    </Shell>
  );
}
