# Asal dan lisensi aset

Catatan ini memuat setiap gambar, ikon, dan font yang ada di repo atau ikut dikirim ke browser. Dasarnya riwayat git, komentar kode, dan berkas lisensi paket. Aset yang asalnya tidak bisa dibuktikan ditandai **belum diketahui**; catatan ini tidak menebak. Terakhir diperiksa 25 Desember 2026.

Berkas ini bukan lisensi untuk kode Svara. Repo belum memiliki berkas LICENSE.

## Gambar

| Berkas | Dipakai di | Asal | Lisensi | Bukti |
| --- | --- | --- | --- | --- |
| `public/scene-far.webp` | Landing | Milik pemilik repo, diolah dari `scene-src/far-master.jpg` | Milik owner, bebas dipakai | Komentar di `src/screens/Landing.tsx`: "milik owner, bebas dipakai — dikonfirmasi 4 Des 2026" |
| `scene-src/far-master.jpg` | Sumber `scene-far.webp`; tidak dikirim ke browser | Milik pemilik repo | Milik owner, bebas dipakai | Komentar yang sama menyebut berkas ini |
| `public/scene-hills.webp` | Landing | **Belum diketahui** | **Belum diketahui** | Masuk lewat `d26f01f` (#53). Pesan commit hanya menyebut sumbernya ada di `scene-src/` |
| `scene-src/front-master.jpg` | Diduga sumber `scene-hills.webp`; tidak dikirim ke browser | **Belum diketahui** | **Belum diketahui** | Masuk lewat `d26f01f` (#53) tanpa keterangan asal |
| `public/scene-edu.webp` | Gambar survei contoh (`src/lib/api.ts`) | **Belum diketahui** | **Belum diketahui** | Masuk lewat `d26f01f` (#53) tanpa keterangan asal |
| `public/scene-lecture.webp` | Tidak dirujuk kode | **Belum diketahui** | **Belum diketahui** | Masuk lewat `d26f01f` (#53) tanpa keterangan asal |
| `public/scene-student.webp` | Tidak dirujuk kode | **Belum diketahui** | **Belum diketahui** | Masuk lewat `d26f01f` (#53) tanpa keterangan asal |
| `public/login-sky.jpg` | Masuk, daftar, onboarding | **Belum diketahui** | **Belum diketahui** | Masuk lewat `3d94d23` tanpa keterangan asal |
| `public/favicon.svg` | Ikon tab dan logo (`src/components/Brand.tsx`) | **Belum diketahui** siapa pembuatnya | **Belum diketahui** | Masuk lewat `970b5b3`, diganti di `e09d917` sebagai identitas produk; pembuat dan alatnya tidak dicatat |
| `docs/qa-uiux/*`, `docs/test-evidence/**` | Dokumentasi | Tangkapan layar aplikasi Svara sendiri | Mengikuti repo, termasuk gambar di dalamnya | Isi dan nama berkas |

Metadata di dalam berkas gambar tidak memuat nama pembuat, kamera, atau lisensi.

## Ikon

| Sumber | Dipakai di | Lisensi | Bukti |
| --- | --- | --- | --- |
| `runeicons-react` 0.1.1 | Hampir semua ikon antarmuka | Apache-2.0 | `LICENSE` di dalam paket |
| Lucide | Path yang disalin ke `src/components/icons-local.tsx` | ISC | Komentar kepala berkas itu |
| SVG sebaris di `src/components/Shell.tsx`, `src/screens/Register.tsx`, `src/screens/Respondent.tsx` | Lekuk navbar, ikon menu, panah, dan centang bukti | **Belum diketahui** apakah digambar sendiri atau disalin | Tidak ada komentar asal |

## Font

| Font | Berkas | Lisensi | Bukti |
| --- | --- | --- | --- |
| Geist Sans dan Geist Mono | Paket `geist` 1.10.0 | SIL Open Font License 1.1 | `LICENSE.txt` di dalam paket |
| Instrument Serif (400 normal dan italic) | `src/assets/fonts/instrument-serif-*.woff2` | SIL Open Font License | `DESIGN.md` dan komentar `src/app/layout.tsx`; alamat unduhan tidak dicatat |

SIL OFL meminta teks lisensinya disertakan bersama font. Teks itu belum ada di samping berkas Instrument Serif.

## Kode tampilan yang disalin

| Sumber | Berkas | Lisensi menurut komentar kode |
| --- | --- | --- |
| Motion Primitives, © ibelick | `src/components/motion-primitives/*` | MIT |
| Magic UI, © Dillion Verma | `src/components/magicui/animated-beam.tsx` | MIT |
| Cult UI, © Jordan Gilliam | `src/components/cultui/feature-carousel.tsx` | MIT |
| shadcn/ui | `src/components/ui/*` | MIT (deskripsi PR #53) |

## Yang perlu dilengkapi pemilik repo

1. Asal dan izin pakai `scene-hills.webp` beserta `front-master.jpg`, `scene-edu.webp`, `login-sky.jpg`, dan `favicon.svg`. Keempatnya tampil di situs publik.
2. Keputusan untuk `scene-lecture.webp` dan `scene-student.webp`, yang tidak dipakai kode tetapi tetap bisa dibuka lewat alamatnya.
3. Salinan teks SIL OFL untuk Instrument Serif.

Saat menambah aset, tulis barisnya di sini dalam commit yang sama.
