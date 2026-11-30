<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Catatan proyek penting

### Routing permintaan data publik — pemilih organisasi (selesai 29 Nov 2026)
- `GET /api/v1/public/organizations` sengaja hanya mengembalikan `id` + `name`; jangan tambahkan kontak/metadata pengendali.
- Formulir `/privacy` umum punya pemilih organisasi opsional. Pilihan pemohon menjadi `organization_id`; pilihan awal "Tidak tahu" berarti NULL/platform-level.
- Halaman privasi organisasi (`/privacy?org=...`) yang dokumennya aktif tetap merouting otomatis ke organisasi itu tanpa menampilkan pemilih.
- Alternatif yang ditolak pengguna: pelacak menampilkan org, transfer manual super admin, dan panduan yang mengandalkan ingatan tautan responden.

### Harness database test (wajib)
- `server/test/test-db.ts` harus menjadi impor project pertama di setiap test server yang memakai database. `server/db.ts` membuat pool saat modulnya dievaluasi; impor server sebelum `test-db.ts` dapat mengarahkan reset ke database dev.
- `resetTestDatabase`/`resetAndAttachTestDatabase` sekarang punya pagar `current_database()`; jangan dilemahkan.
- Bila database dev kosong/ter-reset, pulihkan data demo dengan `SEED_DEMO=1 npm run db:seed`.

### Keputusan produk organisasi (ditetapkan pengguna)
- org_admin boleh mengeluarkan anggota creator atau org_admin lain dari organisasi; suspend saja belum cukup. Yang dimaksud adalah mencabut keanggotaan/`organization_id`, bukan menghapus atau menonaktifkan akun sepenuhnya. org_admin yang dikeluarkan otomatis turun menjadi creator individual karena org_admin harus terikat organisasi. Survei individual tetap milik anggota; survei organisasi tetap milik organisasi; grant akses anggota ke survei organisasi ikut dicabut.
- org_admin boleh mengangkat creator aktif yang sudah menjadi anggota organisasinya menjadi org_admin. org_admin juga boleh menurunkan org_admin lain menjadi creator serta menonaktifkan/mengaktifkan org_admin lain dalam organisasi yang sama. Self-action dilarang: org_admin tidak dapat menurunkan, menonaktifkan, atau mengeluarkan akunnya sendiri. Karena actor selalu tersisa, aturan itu sekaligus menjadi perlindungan admin terakhir tanpa hitungan tambahan. Survei individual yang sudah dimiliki tetap milik/dapat dikelola akun yang dipromosikan/diturunkan, tetapi org_admin tidak bisa membuat survei baru sebagai creator.
- Survei individual tidak boleh ditransfer menjadi survei organisasi. Bila ingin menjadi survei organisasi, harus dibuat baru dalam lingkup organisasi.
- org_admin tidak membuat survei organisasi dari nol; survei organisasi dibuat oleh creator anggota organisasi dengan `owner_scope=organization`.

### Sisa rencana besar lain
- E — infrastruktur email (arah: Brevo gratis 300/hari; menunggu akun + domain, urusan luar worktree)
