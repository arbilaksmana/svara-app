# Kontrak API integrasi mitra

**Partner preview — kontrak `/integration/v1` stabil, endpoint lain dapat berubah.**

Dokumen ini adalah acuan kontrak untuk API integrasi server-to-server Svara. Shape yang tertulis di sini adalah shape yang dikirim server; jangan bergantung pada field tambahan yang tidak terdokumentasi. Konsumen saat ini adalah mitra afiliasi seperti Modul 13 (LMS pengisi survei) dan Modul 15 (dashboard analitik), bukan integrator self-service publik.

Seluruh endpoint integrasi berada di bawah prefix:

```text
/api/v1/integration/v1
```

## Keputusan versioning

Endpoint integrasi lama tanpa segmen versi — misalnya `/api/v1/integration/survey-data`, `/api/v1/integration/surveys/{id}/invitations`, dan `/api/v1/integration/assignments/{id}/invitations` — **dipensiunkan**, bukan dipertahankan sebagai alias. Alasannya: integrasi belum pernah dipakai production dan tidak ada konsumen live yang perlu masa transisi; mempertahankan alias hanya menambah permukaan kontrak yang harus dijaga. Path lama menjawab `404 not_found` dengan bentuk kesalahan endpoint tidak ditemukan.

Konsumen baru hanya boleh memakai path yang memuat `/integration/v1` seperti didokumentasikan di bawah.

## Autentikasi, cakupan, dan permintaan kredensial

Semua endpoint memakai bearer token pada header:

```http
Authorization: Bearer <token-integrasi>
```

Token integrasi adalah kredensial server-to-server. Token bukan sesi pengelola dan tidak memerlukan header `X-Svara-Client`. Server hanya menyimpan SHA-256 token di `integration_token_scopes`. Simpan token di secret manager konsumen; jangan menaruhnya di kode sumber, log, atau browser.

Satu token memiliki tepat satu cakupan:

- `organization_id` — boleh mengakses survei milik organisasi itu; atau
- `survey_id` — boleh mengakses tepat satu survei itu.

Token boleh memiliki `expires_at`. Survei di luar cakupan dijawab **persis sama** dengan survei yang tidak ada: `404 not_found`. Pada endpoint daftar, survei di luar cakupan tidak muncul sama sekali. Kontrak ini sengaja membuat keberadaan survei lintas-cakupan tidak dapat dibedakan.

Kredensial tidak diterbitkan self-service. Mitra meminta kredensial kepada administrator Svara pada organisasi/deployment yang mengelola integrasi, dengan menyebutkan nama consumer, cakupan yang dibutuhkan, dan masa berlaku yang diminta. Super admin menerbitkan token dari seksi Kredensial integrasi di `/admin/integration`, atau menjalankan perintah berikut dari server yang memiliki akses database:

```bash
pnpm integration:issue -- --consumer modul-15-paud --organization org_smk --expires 2027-01-01T00:00:00Z
# atau cakupan satu survei:
pnpm integration:issue -- --consumer modul-13-becraft --survey s_demo1
```

`--consumer` wajib (1-120 karakter), dan tepat satu dari `--organization` atau `--survey` wajib dipilih. `--expires` opsional; tanggal `YYYY-MM-DD` berarti akhir hari itu WIB (23.59.59), sedangkan tanggal-waktu harus memiliki zona waktu dan berada di masa depan. Token mentah dicetak sekali; salin langsung ke secret manager konsumen.

Token dapat dicabut kapan saja dari `/admin/integration`; pencabutan berlaku seketika — permintaan berikutnya dengan token itu dijawab `401` dan tercatat dalam audit.

## Rate limit

- Pembacaan (`GET /integration/v1/surveys`, `GET /integration/v1/survey-data`, dan `GET /integration/v1/surveys/{id}/assignments/{assignmentId}`): 120 permintaan per 10 menit per token.
- Pembuatan/reissue undangan (`POST /integration/v1/surveys/{id}/invitations` dan `POST /integration/v1/assignments/{id}/invitations`): 120 permintaan per 10 menit per token, berbagi bucket yang sama.

Permintaan berikutnya ditolak `429 rate_limited`.

Webhook belum tersedia pada partner preview ini. Konsumen membaca perubahan dengan polling endpoint status/data secukupnya dan wajib memperlakukan `200` dengan `data: []` sebagai keadaan normal, bukan kegagalan.

## Bentuk kesalahan umum

Kesalahan umum memakai objek:

```json
{
  "error": "Survei tidak ditemukan untuk cakupan layanan.",
  "code": "not_found"
}
```

`details` dapat hadir pada kesalahan validasi. Kode yang dipakai endpoint integrasi:

| Status | code | Arti |
| --- | --- | --- |
| 401 | `unauthenticated_service` | Bearer tidak ada atau tidak dikenal. |
| 403 | `forbidden_service_scope` | Token kedaluwarsa atau baris cakupannya tidak sah. |
| 404 | `not_found` | Survei/assignment tidak ada atau di luar cakupan. Untuk survei, bentuknya sengaja tak terbedakan. |
| 404 | `version_not_found` | Versi yang diminta tidak ada, masih draf, atau tidak pernah terbit. |
| 409 | `no_published_version` | Undangan diminta sebelum survei memiliki versi terbit. |
| 409 | `survey_archived` | Undangan diminta atau diterbitkan ulang saat survei diarsipkan. |
| 409 | `assignment_exists` | `participant_ref` sudah memiliki assignment pada survei itu. |
| 409 | `already_submitted` | Reissue diminta untuk assignment yang sudah memiliki respons final. |
| 422 | `validation_error` | Badan/query tidak valid. |
| 429 | `rate_limited` | Kuota token habis. |

## 1. Discovery survei dalam cakupan

```http
GET /api/v1/integration/v1/surveys
Authorization: Bearer <token-integrasi>
```

Endpoint ini me-list survei yang terlihat oleh token. Token bercakupan organisasi melihat semua survei organisasi itu; token bercakupan survei hanya melihat survei tersebut. Survei di luar cakupan tidak terlihat sama sekali dan tidak ada parameter untuk memilih survei lintas-cakupan.

Respons `200`:

```json
{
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
}
```

Setiap baris memiliki tepat field:

| Field | Tipe | Arti |
| --- | --- | --- |
| `id` | string | ID survei yang dipakai pada endpoint lain. |
| `title` | string | Judul pada versi terbit terakhir. Bila survei belum pernah terbit, judul drafnya. |
| `status` | string | Status survei apa adanya, misalnya `draft`, `published`, `closed`, atau `archived`. |
| `active_version_id` | string atau null | ID versi yang saat ini berstatus `published`; null bila tidak ada versi aktif. |
| `active_version_number` | number atau null | Nomor versi yang sama; null bila tidak ada versi aktif. |

`active_version_*` adalah versi terbit terbaru yang masih berstatus `published`, bukan draf `current_version_id` dan bukan versi yang sudah ditutup. Daftar diurutkan menurut judul case-insensitive lalu ID survei.

## 2. Buat undangan peserta

```http
POST /api/v1/integration/v1/surveys/{survey_id}/invitations
Content-Type: application/json
Authorization: Bearer <token-integrasi>
```

Badan:

```json
{
  "participant_ref": "peserta-001:modul-13",
  "label": "Kelas A · 01",
  "expires_at": "2027-01-01T00:00:00Z"
}
```

- `participant_ref` wajib, string maksimal 200 karakter. Nilai ini unik per survei.
- `label` wajib, string maksimal 200 karakter.
- `expires_at` opsional: tanggal `YYYY-MM-DD` (akhir hari itu WIB, 23.59.59) atau tanggal-waktu ISO-8601 dengan zona waktu; harus di masa depan.

Respons `201`:

```json
{
  "data": {
    "assignment_id": "a_9f34ddc0a256f5a1",
    "invitation_id": "inv_2dc5f7cf2ac59c8d",
    "version_id": "v_demo1_1",
    "code": "UND-7F4A-91C2-K8QM",
    "token": "rT7sOcW4X0Jz0y6Jr0p8nK3m",
    "url": "/s/rT7sOcW4X0Jz0y6Jr0p8nK3m",
    "expires_at": "2027-01-01T00:00:00.000Z"
  }
}
```

`token` mentah hanya muncul pada respons ini; server hanya menyimpan hash-nya (dan ciphertext terpisah untuk pengelola/email). `url` bertoken inilah satu-satunya jalur publik undangan. `invitation_id` adalah referensi integrasi/internal, bukan kredensial: membuka `/s/<invitation_id>` dijawab `404 token_not_found` generik yang sama dengan token tak dikenal. `version_id` adalah versi terbit terbaru saat undangan dibuat; saat dibuka kemudian, undangan tetap diarahkan ke versi terbit terbaru.

Bila `participant_ref` sudah memiliki assignment pada survei itu, respons `409` adalah:

```json
{
  "error": "Peserta sudah memiliki penugasan untuk survei ini.",
  "code": "assignment_exists",
  "assignment_id": "a_9f34ddc0a256f5a1",
  "invitation_id": "inv_2dc5f7cf2ac59c8d",
  "invitation_status": "active"
}
```

Balasan konflik ini tidak memuat token. Gunakan endpoint reissue bila tautan baru diperlukan.

## 3. Reissue undangan assignment

```http
POST /api/v1/integration/v1/assignments/{assignment_id}/invitations
Content-Type: application/json
Authorization: Bearer <token-integrasi>
```

Badan boleh kosong atau:

```json
{
  "expires_at": "2027-02-01"
}
```

Respons `201` memakai shape yang sama dengan pembuatan undangan:

```json
{
  "data": {
    "assignment_id": "a_9f34ddc0a256f5a1",
    "invitation_id": "inv_74d4a4ad2b4b1d62",
    "version_id": "v_demo1_1",
    "code": "UND-19C4-A77E-5XHT",
    "token": "m0h3i9N1o0S2yq8Jr7sL0pWd",
    "url": "/s/m0h3i9N1o0S2yq8Jr7sL0pWd",
    "expires_at": "2027-02-01T16:59:59.000Z"
  }
}
```

Reissue mencabut undangan aktif lama pada assignment yang sama. `version_id` tetap versi yang tercatat pada assignment, bukan versi terbit terbaru saat reissue. Assignment yang sudah memiliki respons final ditolak `409 already_submitted`.

Mengarsipkan survei mencabut semua undangan yang belum terpakai (`invitation_status` = `revoked`). Undangan itu tidak hidup lagi setelah survei diterbitkan ulang; terbitkan ulang undangannya setelah survei terbit. Selama survei masih diarsipkan, reissue ditolak `409 survey_archived`.

## 4. Status satu assignment

```http
GET /api/v1/integration/v1/surveys/{survey_id}/assignments/{assignment_id}
Authorization: Bearer <token-integrasi>
```

Respons `200`:

```json
{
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
}
```

Arti field:

- `version_id`: versi yang tercatat pada assignment saat undangan dibuat.
- `answered_version_id`: versi yang benar-benar dijawab pada respons final; `null` sebelum submit. Karena tautan dapat mengikuti versi terbit terbaru, nilai ini boleh berbeda dari `version_id`.
- `invitation_status`: `active`, `used`, `revoked`, `expired`, atau `none` bila assignment tidak memiliki undangan.
- `submitted`: bukti ada respons final. Jangan menyimpulkan status kiriman hanya dari `version_id`.
- `submitted_at` dan `response_id`: `null` sebelum submit.

## 5. Baca data survei

```http
GET /api/v1/integration/v1/survey-data?survey_id=s_demo1&version=1&limit=500&offset=0
Authorization: Bearer <token-integrasi>
```

Query:

| Parameter | Wajib | Arti |
| --- | --- | --- |
| `survey_id` | ya | ID survei. Di luar cakupan dijawab `404 not_found` yang sama dengan survei tidak ada. |
| `version` | tidak | Nomor versi (`1`) atau ID versi (`v_demo1_1`). Hanya versi yang pernah terbit dapat dibaca; draf ditolak `404 version_not_found`. |
| `assignment_id` | tidak | Memfilter jawaban pada assignment itu. Assignment yang bukan milik `survey_id` menghasilkan `200` dengan `data: []`, bukan 404. |
| `limit` | tidak | Jumlah maksimum **baris jawaban** per halaman. Default 100, maksimum 500. |
| `offset` | tidak | Offset baris jawaban, default 0; nilai tidak valid dianggap 0. |

### Shape respons `200`

```json
{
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
}
```

### Kontrak `schema_version` 2

`schema_version` adalah **2**. Versi 1 adalah kontrak simulasi yang bersarang per respons dan tidak menyertakan teks bebas. Nomor dinaikkan karena perubahan ini tidak kompatibel: konsumen lama tidak dapat membaca shape baru tanpa perubahan. Respons v2 tidak memiliki field `simulated` maupun `label`; pembacaan endpoint ini adalah integrasi nyata.

### Format long per pertanyaan

`data` adalah format long: **satu objek untuk satu jawaban pada satu pertanyaan**, bukan satu objek respons yang memuat array jawaban. Tiga jawaban pada satu respons muncul sebagai tiga baris dengan `response_id` yang sama. Kelompokkan berdasarkan `response_id`; jangan menganggap satu halaman selalu memuat respons utuh karena batas halaman dapat memotong di tengah jawaban satu respons.

Setiap baris memiliki tepat field yang tercantum pada `columns`:

| Field | Tipe | Arti |
| --- | --- | --- |
| `response_id` | string | ID respons final. |
| `respondent_id` | string | ID responden internal/terpadu yang tersimpan pada respons. |
| `submitted_at` | string | Waktu submit ISO-8601 UTC. |
| `assignment_id` | string atau null | Assignment undangan; null untuk kiriman tautan umum. |
| `version_id` | string | Versi yang benar-benar dijawab baris ini. Gunakan nilai ini untuk pengelompokan versi. |
| `question_code` | string | Kode pertanyaan pada versi survei. |
| `value` | number, string, atau null | Angka untuk pertanyaan beropsi; string untuk pertanyaan `short_text`; null bila tidak dijawab. |
| `option_id` | string atau null | ID opsi yang dipilih untuk pertanyaan beropsi; null untuk teks bebas atau jawaban kosong. |
| `skipped` | boolean | true bila pertanyaan tidak dijawab. |

Teks bebas **disertakan** sebagai string pada `value`; tidak ada field `text` terpisah. `free_text_included` selalu `true` pada kontrak ini. Teks bebas dapat memuat data pribadi yang ditulis responden, jadi konsumen wajib memperlakukannya sebagai data terbatas.

`collection_modes` dan `identity_sources` di tingkat atas adalah daftar nilai yang dikenal kontrak (`standalone`/`integrated` dan `local`/`partner`). Keduanya bukan nilai per baris pada schema v2.

### Versi, filter assignment, dan arti `data: []`

- Tanpa `version` dan `assignment_id`, server memakai versi terbit terbaru yang pernah diterbitkan, termasuk versi yang kini `closed` asalkan pernah `published`.
- `survey_version` dan `survey_version_status` adalah ringkasan versi hasil resolusi permintaan. Pada jalur `assignment_id`, keduanya mengikuti versi respons bila respons sudah ada, atau versi assignment bila belum ada respons.
- `data[].version_id` adalah versi aktual baris jawaban dan merupakan kunci pengelompokan yang benar setelah republish.
- Bila `assignment_id` juga dikirim dengan `version`, `version` menjadi filter tambahan. Versi yang tidak cocok — termasuk nomor/ID yang tidak resolve pada jalur assignment — menghasilkan `200` dengan `data: []` dan `pagination.total: 0`; `404 version_not_found` pada jalur ini hanya berlaku bila `assignment_id` tidak dikirim.
- `data: []` berarti tidak ada baris pada filter itu. Ini bukan galat, bukan bukti survei tidak ada, dan bukan alasan memperlakukan polling sebagai kegagalan.

### Satu tautan dan pembaruan versi

Satu survei memiliki satu tautan umum aktif. Tautan itu tidak berubah saat versi baru diterbitkan dan selalu membuka versi terbit terbaru. Rotasi "Ganti tautan" tetap tersedia sebagai tindakan keamanan: token lama yang dirotasi berhenti berlaku dan token penggantinya menjadi satu-satunya tautan umum aktif. Undangan khusus tetap dibuat per peserta, bersifat sekali pakai untuk respons final, dan juga membuka versi terbit terbaru saat diisi. Hash tetap dipakai untuk pencocokan; di server token juga disimpan sebagai ciphertext AES-256-GCM agar pengelola survei dapat melihat tautan aktif, sedangkan respons integrasi tidak berubah dan reissue tetap menjadi cara mendapatkan tautan pengganti.

Tidak ada masa tenggang untuk mengirim ke versi yang sudah digantikan. Submit atau review yang masih menyatakan versi lama ditolak `409 survey_updated` dengan `details.latest_version_id` dan `details.latest_version_number`; klien harus memuat versi terbaru, membawa jawaban yang masih cocok menurut kode pertanyaan, lalu meminta responden memeriksa ulang. Tutup survei manual dan arsip tetap menghasilkan `409 submission_closed` seperti biasa.

Persetujuan responden dapat dipakai lintas versi pada survei dan jalur akses yang sama hanya bila `notice_version` serta kebutuhan bukti persetujuan tidak berubah. Bila salah satu berubah, form/review/submit menghasilkan `409 consent_renewal_required` dan responden wajib menyetujui pemberitahuan terbaru. Consent tetap terikat pada survei dan tautan/undangan asalnya serta tetap sekali pakai pada submit final.

`answered_version_id` dan kolom `version_id` pada respons tetap menunjuk versi yang benar-benar dijawab. Nilai ini tetap sah untuk analisis longitudinal atau pengelompokan versi; tampilan bawaan aplikasi menggabungkan semua versi menurut kode pertanyaan, sedangkan parameter `version=<id>` pada API hasil tetap didukung untuk integrasi yang memerlukan satu versi.

**Panduan Modul 13:** bila pertanyaan tiap milestone berbeda, gunakan satu survei per milestone. Bila survei yang sama memang dipakai berulang, `participant_ref` wajib memuat identitas milestone (misalnya `siswa:event:milestone`) karena assignment unik per survei dan `participant_ref` yang sama tidak dapat menerima undangan kedua untuk milestone berikutnya.

### Paginasi

`pagination.total` menghitung **baris jawaban long** pada filter yang sama, bukan jumlah respons. Baris diurutkan deterministik menurut `(submitted_at, response_id, question_code)`. Ambil halaman berikutnya dengan menaikkan `offset` sampai `offset >= total`.

### Audit dan event

Setiap pembacaan yang berhasil dicatat pada audit sebagai `Ambil data survei` dengan nama consumer token sebagai actor; jawaban dan token tidak disalin ke audit. Server juga menulis `integration_events` bertipe `survey-data.read` dengan `simulated = 0` karena pembacaan ini integrasi nyata.

Event outbound `survey.submitted` ke Modul 13 tetap berstatus simulasi (`simulated = 1`) dan bukan bagian kontrak pembacaan ini.
