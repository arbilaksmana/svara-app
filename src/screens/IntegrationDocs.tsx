import type { ReactNode } from 'react';
import { Shell } from '../components/Shell';

function InlineCode({ children }: { children: ReactNode }) {
  return <code className="rounded-sm bg-n100 px-1 py-0.5 font-mono text-caption font-bold text-n700">{children}</code>;
}

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-md border border-n200 bg-dark p-4 text-caption leading-relaxed text-n0">
      <code>{children}</code>
    </pre>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex scroll-mt-24 flex-col gap-4 border-t border-n200 pt-6">
      <h2 id={id} className="text-h2 font-bold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function SubSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h3 id={id} className="text-h3 font-bold text-ink">{title}</h3>
      {children}
    </section>
  );
}

function EndpointHeading({ method, path, children }: { method: 'GET' | 'POST'; path: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="font-mono text-caption font-bold tracking-mono text-action">{method}</p>
      <h3 className="break-all font-mono text-body font-bold text-ink">{path}</h3>
      <div className="max-w-[76ch] text-body-sm text-ink-muted">{children}</div>
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-n200">
      <table className="w-full min-w-[560px] border-collapse text-left text-body-sm">
        <thead className="bg-n100">
          <tr>
            {head.map((cell) => <th key={cell} scope="col" className="border-b border-n200 px-3 py-2 font-bold text-ink">{cell}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className={index > 0 ? 'border-t border-n200' : ''}>
              {row.map((cell, cellIndex) => <td key={cellIndex} className="align-top px-3 py-2 text-ink-muted">{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
    "code": "UND-7F4A91C2",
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
    "code": "UND-19C4A77E",
    "token": "m0h3i9N1o0S2yq8Jr7sL0pWd",
    "url": "/s/m0h3i9N1o0S2yq8Jr7sL0pWd",
    "expires_at": "2027-02-01T23:59:59.000Z"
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
  "identity_sources": ["local", "module_13"],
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
    <Shell
      kind="public"
      title="Integrasi API untuk mitra"
      subtitle="Kontrak server-to-server untuk sistem afiliasi yang membuat undangan, membaca status penugasan, dan mengambil data survei dalam cakupan yang diberikan administrator."
    >
      <div className="flex max-w-[980px] flex-col gap-8 pb-8">
        <div className="rounded-md border border-action-subtle bg-action-soft p-4">
          <p className="text-body font-bold text-action">Partner preview</p>
          <p className="mt-1 max-w-[72ch] text-body-sm text-ink">
            Kontrak <InlineCode>/integration/v1</InlineCode> stabil; endpoint lain dapat berubah. Integrasi ini untuk mitra afiliasi,
            bukan API self-service publik.
          </p>
        </div>

        <nav aria-label="Daftar isi dokumentasi integrasi" className="rounded-md border border-n200 bg-n50 p-4">
          <p className="font-mono text-caption font-bold tracking-mono text-n600">ISI DOKUMEN</p>
          <ul className="mt-2 grid gap-1 text-body-sm font-bold text-action sm:grid-cols-2">
            {[
              ['#akses', 'Akses dan kredensial'],
              ['#versioning', 'Versioning'],
              ['#rate-limit', 'Rate limit dan polling'],
              ['#discovery', 'Discovery survei'],
              ['#undangan', 'Undangan peserta'],
              ['#data', 'Baca data survei'],
              ['#kesalahan', 'Bentuk kesalahan'],
            ].map(([href, label]) => (
              <li key={href}><a className="underline decoration-1 underline-offset-4 hover:text-action-hover" href={href}>{label}</a></li>
            ))}
          </ul>
        </nav>

        <Section id="akses" title="Akses server-to-server dan kredensial">
          <p className="max-w-[76ch] text-body text-ink-muted">
            Semua endpoint memakai bearer token dan dipanggil dari server mitra. Token bukan sesi pengelola, tidak memerlukan
            header <InlineCode>X-Svara-Client</InlineCode>, dan tidak boleh dipakai dari browser. Server Svara hanya menyimpan SHA-256 token.
          </p>
          <CodeBlock>{`Authorization: Bearer <token-integrasi>`}</CodeBlock>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-md border border-n200 p-4">
              <p className="text-body font-bold text-ink">Cakupan organisasi</p>
              <p className="mt-1 text-body-sm text-ink-muted">Token dengan <InlineCode>organization_id</InlineCode> dapat mengakses semua survei milik organisasi itu.</p>
            </div>
            <div className="rounded-md border border-n200 p-4">
              <p className="text-body font-bold text-ink">Cakupan satu survei</p>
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
            <CodeBlock>{`pnpm integration:issue -- --consumer modul-15-paud --organization org_smk --expires 2027-01-01T00:00:00Z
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
          <CodeBlock>{`GET /api/v1/integration/v1/surveys
Authorization: Bearer <token-integrasi>`}</CodeBlock>
          <p className="text-body-sm font-bold text-ink">Respons 200</p>
          <CodeBlock>{DISCOVERY_RESPONSE}</CodeBlock>
          <Table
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
          <CodeBlock>{`POST /api/v1/integration/v1/surveys/{survey_id}/invitations
Content-Type: application/json
Authorization: Bearer <token-integrasi>`}</CodeBlock>
          <p className="text-body-sm font-bold text-ink">Badan</p>
          <CodeBlock>{CREATE_REQUEST}</CodeBlock>
          <ul className="list-inside list-disc text-body-sm text-ink-muted">
            <li><InlineCode>participant_ref</InlineCode> wajib, maksimal 200 karakter, unik per survei.</li>
            <li><InlineCode>label</InlineCode> wajib, maksimal 200 karakter.</li>
            <li><InlineCode>expires_at</InlineCode> opsional: tanggal atau tanggal-waktu ISO-8601 berzona waktu, harus di masa depan.</li>
          </ul>
          <p className="text-body-sm font-bold text-ink">Respons 201</p>
          <CodeBlock>{CREATE_RESPONSE}</CodeBlock>
          <p className="max-w-[76ch] text-body-sm text-ink-muted">
            Token mentah hanya muncul pada respons ini; server hanya menyimpan hash-nya. Bila participant_ref sudah memiliki assignment,
            respons 409 adalah:
          </p>
          <CodeBlock>{CONFLICT_RESPONSE}</CodeBlock>
        </Section>

        <Section id="reissue" title="3. Reissue undangan assignment">
          <EndpointHeading method="POST" path="/api/v1/integration/v1/assignments/{assignment_id}/invitations">
            Mencabut undangan aktif lama dan menerbitkan token baru untuk assignment yang sama.
          </EndpointHeading>
          <CodeBlock>{`POST /api/v1/integration/v1/assignments/{assignment_id}/invitations
Content-Type: application/json
Authorization: Bearer <token-integrasi>

{
  "expires_at": "2027-02-01"
}`}</CodeBlock>
          <p className="text-body-sm font-bold text-ink">Respons 201</p>
          <CodeBlock>{REISSUE_RESPONSE}</CodeBlock>
          <p className="max-w-[76ch] text-body-sm text-ink-muted">
            <InlineCode>version_id</InlineCode> tetap versi yang tercatat pada assignment. Assignment yang sudah memiliki respons final ditolak
            <InlineCode>409 already_submitted</InlineCode>.
          </p>
        </Section>

        <Section id="status" title="4. Status satu assignment">
          <EndpointHeading method="GET" path="/api/v1/integration/v1/surveys/{survey_id}/assignments/{assignment_id}">
            Membaca status undangan dan bukti respons final untuk satu assignment.
          </EndpointHeading>
          <CodeBlock>{`GET /api/v1/integration/v1/surveys/{survey_id}/assignments/{assignment_id}
Authorization: Bearer <token-integrasi>`}</CodeBlock>
          <p className="text-body-sm font-bold text-ink">Respons 200</p>
          <CodeBlock>{STATUS_RESPONSE}</CodeBlock>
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
          <CodeBlock>{`GET /api/v1/integration/v1/survey-data?survey_id=s_demo1&version=1&limit=500&offset=0
Authorization: Bearer <token-integrasi>`}</CodeBlock>
          <Table
            head={['Parameter', 'Wajib', 'Arti']}
            rows={[
              [<InlineCode key="sid">survey_id</InlineCode>, 'ya', 'ID survei. Di luar cakupan dijawab 404 not_found yang sama dengan survei tidak ada.'],
              [<InlineCode key="ver">version</InlineCode>, 'tidak', 'Nomor versi atau ID versi. Hanya versi yang pernah terbit dapat dibaca.'],
              [<InlineCode key="aid">assignment_id</InlineCode>, 'tidak', 'Memfilter jawaban pada assignment itu; assignment survei lain menghasilkan 200 dengan data kosong.'],
              [<InlineCode key="lim">limit</InlineCode>, 'tidak', 'Jumlah maksimum baris jawaban per halaman. Default 100, maksimum 500.'],
              [<InlineCode key="off">offset</InlineCode>, 'tidak', 'Offset baris jawaban, default 0; nilai tidak valid dianggap 0.'],
            ]}
          />
          <p className="text-body-sm font-bold text-ink">Respons 200</p>
          <CodeBlock>{SURVEY_DATA_RESPONSE}</CodeBlock>
          <SubSection id="kontrak-data" title="Kontrak schema_version 2">
            <p className="max-w-[76ch] text-body text-ink-muted">
              <InlineCode>schema_version</InlineCode> adalah 2. Tiga jawaban pada satu respons muncul sebagai tiga baris dengan
              <InlineCode>response_id</InlineCode> yang sama. Kelompokkan berdasarkan <InlineCode>response_id</InlineCode>; satu halaman dapat memotong
              respons di tengah jawaban.
            </p>
            <Table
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
          <CodeBlock>{`{
  "error": "Survei tidak ditemukan untuk cakupan layanan.",
  "code": "not_found"
}`}</CodeBlock>
          <Table
            head={['Status', 'Code', 'Arti']}
            rows={[
              ['401', <InlineCode key="e401">unauthenticated_service</InlineCode>, 'Bearer tidak ada atau tidak dikenal.'],
              ['403', <InlineCode key="e403">forbidden_service_scope</InlineCode>, 'Token kedaluwarsa atau baris cakupannya tidak sah.'],
              ['404', <InlineCode key="e404">not_found</InlineCode>, 'Survei/assignment tidak ada atau di luar cakupan.'],
              ['404', <InlineCode key="e404v">version_not_found</InlineCode>, 'Versi tidak ada, masih draf, atau tidak pernah terbit.'],
              ['409', <InlineCode key="e409a">no_published_version</InlineCode>, 'Undangan diminta sebelum survei memiliki versi terbit.'],
              ['409', <InlineCode key="e409b">assignment_exists</InlineCode>, 'participant_ref sudah memiliki assignment pada survei itu.'],
              ['409', <InlineCode key="e409c">already_submitted</InlineCode>, 'Reissue diminta untuk assignment yang sudah memiliki respons final.'],
              ['422', <InlineCode key="e422">validation_error</InlineCode>, 'Badan atau query tidak valid.'],
              ['429', <InlineCode key="e429">rate_limited</InlineCode>, 'Kuota token habis.'],
            ]}
          />
          <p className="max-w-[76ch] text-body-sm text-ink-muted">
            Setiap pembacaan survey-data yang berhasil dicatat pada audit dengan nama consumer token sebagai actor; jawaban dan token tidak
            disalin ke audit. Event outbound <InlineCode>survey.submitted</InlineCode> ke Modul 13 tetap simulasi dan bukan bagian kontrak pembacaan.
          </p>
        </Section>
      </div>
    </Shell>
  );
}
