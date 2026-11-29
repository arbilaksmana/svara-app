<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Rencana disetujui pengguna (sesi berikutnya)

### Routing permintaan data publik — pemilih organisasi (disetujui 29 Nov 2026)
Masalah: responden yang lupa konteks surveinya mengirim permintaan dari `/privacy` umum,
sehingga permintaan nyasar ke super admin padahal datanya di organisasi.

Keputusan implementasi:
1. Formulir permintaan publik mendapat pemilih organisasi opsional (nama org memang
   sudah informasi publik — tampil di halaman survei responden). Endpoint publik
   daftar nama organisasi saja, tanpa data lain.
2. Pilihan pemohon menjadi `organization_id` (infrastruktur sudah ada sejak migrasi 028).
3. Pilihan "tidak tahu / tidak terkait organisasi" tetap platform-level — residu kecil,
   super admin cukup membalas template klarifikasi (tidak ada pemantauan rutin).
4. Alternatif yang DITOLAK pengguna: pelacak menampilkan org (buka data ke publik),
   super admin mengalihkan manual (tidak efisien), panduan teks mengandalkan ingatan
   responden (responden lupa tautan).

### Sisa rencana besar lain
- E — infrastruktur email (arah: Brevo gratis 300/hari; menunggu akun + domain, urusan luar worktree)
- F — org_admin cadangan (tiga opsi keamanan di meja, belum diputuskan)
