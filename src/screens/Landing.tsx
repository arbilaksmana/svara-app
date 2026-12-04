'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { SlidersHorizontal } from 'runeicons-react/icons/SlidersHorizontal';
import { Check } from 'runeicons-react/icons/Check';
import { Inbox } from 'runeicons-react/icons/Inbox';
import { ClipboardList } from 'runeicons-react/icons/ClipboardList';
import { Lock } from 'runeicons-react/icons/Lock';
import { ChartBar } from 'runeicons-react/icons/ChartBar';
import { FileDown } from 'runeicons-react/icons/FileDown';
import { withIconClass } from '../components/rune-icon';
import { Shell } from '../components/Shell';
import { TextLink } from '../components/ui';
import { StateView } from '../components/StateView';
import { useScreenState } from '../lib/state';
import { ROUTES, homeForRole } from '../lib/routes';
import { useStore } from '../lib/store';

const SlidersIcon = withIconClass(SlidersHorizontal);
const CheckIcon = withIconClass(Check);
const InboxIcon = withIconClass(Inbox);
const ClipboardIcon = withIconClass(ClipboardList);
const LockIcon = withIconClass(Lock);
const ChartBarIcon = withIconClass(ChartBar);
const FileDownIcon = withIconClass(FileDown);

const CAPABILITIES = [
  {
    icon: SlidersIcon,
    title: 'Skala fleksibel dan isian singkat',
    detail: 'Jumlah opsi, label, dan nilai diatur per pertanyaan. Isian teks boleh wajib atau opsional.',
    to: () => ROUTES.creatorEdit('s_demo1'),
    action: 'Buka editor',
  },
  {
    icon: LockIcon,
    title: 'Versi terkunci saat terbit',
    detail: 'Publikasi membekukan konfigurasi. Formulir yang sudah terbuka tetap mengirim ke versinya.',
    to: () => ROUTES.creatorHistory('s_demo1'),
    action: 'Lihat riwayat versi',
  },
  {
    icon: ChartBarIcon,
    title: 'Hasil per versi, opsi nol tetap tampil',
    detail: 'Frekuensi tiap pilihan, jumlah terjawab, dan jumlah dilewati. Penyebut nol tidak dibagi.',
    to: () => ROUTES.creatorResults('s_demo1'),
    action: 'Lihat contoh hasil',
  },
  {
    icon: FileDownIcon,
    title: 'Ekspor CSV tanpa token',
    detail: 'Satu berkas per versi berisi kode item, bukan nama. Token tidak pernah masuk ekspor.',
    to: () => ROUTES.creatorResults('s_demo1'),
    action: 'Buka ekspor',
  },
];

const FLOW = [
  { step: 'Susun', detail: 'Judul, tujuan, bagian, kode item, dan urutan.', to: () => ROUTES.creatorEdit('s_demo1') },
  { step: 'Terbitkan', detail: 'Validasi item, lalu bekukan menjadi versi tetap.', to: () => ROUTES.creatorPublish('s_demo1') },
  { step: 'Bagikan', detail: 'Tautan umum atau undangan individual per peserta.', to: () => ROUTES.creatorShare('s_demo1') },
  { step: 'Baca hasil', detail: 'Ringkasan per versi, lalu unduh CSV sesuai izin.', to: () => ROUTES.creatorResults('s_demo1') },
];

/** Contoh label skala yang statis: bagian ini tidak bergantung pada data survei yang diganti bootstrap. */
const SCALE_5 = ['Sangat tidak setuju', 'Tidak setuju', 'Netral', 'Setuju', 'Sangat setuju'];
const SCALE_4 = ['Tidak sesuai', 'Kurang sesuai', 'Sesuai', 'Sangat sesuai'];

const FAQ = [
  {
    q: 'Apa bedanya draf dan versi terbit?',
    a: 'Draf masih bisa diubah kapan saja tanpa memengaruhi jawaban. Publikasi membekukan konfigurasi menjadi versi tetap dengan nomor sendiri.',
  },
  {
    q: 'Formulir sudah terbuka, lalu versi baru terbit. Jawaban masuk ke mana?',
    a: 'Ke versi yang sedang dibuka. Formulir tidak dipindahkan diam-diam ke versi baru; kiriman baru ke versi lama ditolak setelah versi itu ditutup.',
  },
  {
    q: 'Apakah tautan umum menjamin satu respons per orang?',
    a: 'Tidak. Tautan umum mencegah jawaban ganda dari kiriman yang sama, tetapi tidak memastikan satu orang hanya mengisi sekali. Batas satu respons per peserta hanya berlaku pada undangan individual.',
  },
  {
    q: 'Siapa yang bisa melihat jawaban individual?',
    a: 'Izin baca jawaban individual, izin ekspor, dan izin teks bebas diberikan terpisah per akun dan per survei.',
  },
];

/* Lebar konten mengikuti referensi: 1040px diukur dari landing acuan. */
const CONTAINER = 'mx-auto w-full max-w-[1040px] px-5 lg:px-8';
const H2 = 'wrap-anywhere text-[clamp(1.85rem,3.8vw,3rem)] leading-[1.08] font-bold tracking-[-0.03em] text-ink';
const SECTION_PAD = 'py-16 lg:py-24';

/**
 * Visual produk di hero berupa wireframe: bentuk-bentuk abstrak dan kosakata antarmuka
 * (label skala memang bagian produk), bukan data survei rekaan. Sengaja tanpa angka,
 * nama survei, maupun status — pengunjung tidak boleh membaca ilustrasi sebagai data nyata.
 */
/* Foto scene: Alpe di Siusi / Seiser Alm CC0 Wikimedia Commons (bebas atribusi);
 * foto thumbnail: CC-BY via Openverse/Flickr. Parallax zoom membesar saat scroll,
 * hormati prefers-reduced-motion (listener tidak dipasang sama sekali di bawahnya).
 */
function HeroVisual() {
  const sceneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const update = () => {
      const el = sceneRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const progress = Math.max(-1, Math.min(1, (r.top + r.height / 2 - window.innerHeight / 2) / window.innerHeight));
      el.style.setProperty('--py', progress.toFixed(4));
      // Parallax 3 lapis (permintaan owner): langit (hero bg) diam; pemandangan jauh
      // bergeser sedikit; bukit depan bergeser lebih jauh + zoom membesar saat scroll.
      // Ditulis langsung (bukan via var) — tiap penulisan memaksa invalidasi repaint
      const far = el.querySelector<HTMLElement>('[data-wall-far]');
      if (far) far.style.transform = `translateY(${(progress * -8).toFixed(1)}px) scale(${(1.02 - progress * 0.02).toFixed(4)})`;
      const wall = el.querySelector<HTMLElement>('[data-wall]');
      if (wall) wall.style.transform = `translateY(${(progress * -22).toFixed(1)}px) scale(${(1.06 - progress * 0.07).toFixed(4)})`;
    };
    // Update langsung di handler — bukan rAF: rAF tidak berjalan sama sekali di
    // compositor tertentu, dan event scroll memang sudah seirama frame secara alami
    const onScroll = () => update();
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  return (
    <div
      ref={sceneRef}
      aria-hidden="true"
      className="relative overflow-hidden"
    >
      {/* Layer depan bukit (fade putih bawah dibakar ke file). Layer tengah +
          langit disediakan background hero penuh. Parallax gerak+zoom via JS di
          handler scroll. JANGAN tambah decoding="async" — berpacu dengan
          compositor, gambar tidak pernah terpaint (bug lama). */}
      <img
        src="/scene-hills.webp"
        alt=""
        width={1600}
        height={780}
        data-wall=""
        className="absolute inset-0 h-full w-full object-cover object-bottom"
        style={{ transformOrigin: '50% 100%' }}
      />
      {/* Gradasi putih ala supaste: visual larut mulus ke section konten */}
      <div className="absolute inset-x-0 bottom-0 h-48 bg-gradient-to-b from-transparent to-white sm:h-64" />

      {/* Jendela-jendela kaca di atas wallpaper */}
      <div className="relative mx-auto flex max-w-[1200px] items-start justify-center gap-4 px-4 pb-32 pt-2 sm:px-6 sm:pb-48 sm:pt-4 lg:gap-8 lg:px-8 lg:pb-56 lg:pt-6">
        {/* Jendela utama: browser glassmorphism */}
        <div
          className="relative min-w-0 flex-1 overflow-hidden rounded-3xl bg-white/25 shadow-2xl ring-1 ring-white/60 backdrop-blur-xl backdrop-saturate-200 [box-shadow:inset_0_1px_0_rgba(255,255,255,0.75),inset_0_-1px_0_rgba(0,0,0,0.08),inset_0_0_24px_rgba(255,255,255,0.18),0_24px_60px_-12px_rgba(0,20,60,0.45)]"
          style={{ transform: 'translateY(calc(var(--py, 0) * -14px))' }}
        >
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[inherit] [background:linear-gradient(135deg,rgba(255,255,255,0.28)_0%,rgba(255,255,255,0.06)_28%,transparent_46%)]" />
          {/* Chrome browser */}
          <div className="flex items-center gap-3 border-b border-black/5 bg-white/15 px-4 py-2.5">
            <div className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-[#ff5f57]" />
              <span className="size-2.5 rounded-full bg-[#febc2e]" />
              <span className="size-2.5 rounded-full bg-[#28c840]" />
            </div>
            <div className="mx-auto flex h-6 w-48 items-center justify-center gap-1.5 rounded-md bg-white/40 ring-1 ring-black/5">
              <LockIcon className="size-2.5 text-n400" />
              <span className="h-1.5 w-24 rounded-full bg-n200" />
            </div>
            <span className="flex w-10 justify-end text-n400">
              <InboxIcon className="size-3.5" />
            </span>
          </div>

          <div className="flex">
            {/* Sidebar workspace */}
            <div className="hidden w-44 shrink-0 flex-col gap-1 border-r border-black/5 bg-white/20 p-2.5 sm:flex lg:w-52">
              <div className="mb-1.5 flex items-center gap-2 px-1.5">
                <span className="flex size-4 items-center justify-center rounded-sm bg-action text-white">
                  <ClipboardIcon className="size-3" />
                </span>
                <span className="text-[11px] font-bold tracking-tight text-n900">LPMPP Unisma</span>
              </div>
              {([
                ['Evaluasi Dosen Ganjil 25', 'v3', '24 soal · 128 jawaban', true],
                ['Survei Layanan Akademik', 'v2', '18 soal · 342 jawaban', false],
                ['Kepuasan Alumni 2024', 'v1', '31 soal · 96 jawaban', false],
                ['Tracer Study Teknik', 'v1', '27 soal · 54 jawaban', false],
              ] as const).map(([title, v, meta, active]) => (
                <div
                  key={title}
                  className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${active ? 'bg-white/70 shadow-sm ring-1 ring-black/5' : ''}`}
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`truncate text-[10.5px] leading-tight ${active ? 'font-semibold text-n900' : 'font-medium text-n500'}`}>{title}</span>
                      <span className={`shrink-0 rounded-sm px-1 py-px font-mono text-[8.5px] font-bold ${active ? 'bg-action-soft text-action' : 'bg-black/5 text-n400'}`}>{v}</span>
                    </div>
                    <span className="text-[9px] leading-tight text-n400">{meta}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Panel utama: formulir + ringkasan */}
            <div className="grid min-w-0 flex-1 sm:grid-cols-2">
              <div className="flex flex-col gap-3 p-4 lg:p-5">
                <div className="flex items-center gap-2">
                  <span className="rounded-sm bg-action-soft px-1.5 py-0.5 font-mono text-annotation font-bold text-action">K01</span>
                  <span className="text-[9.5px] font-medium uppercase tracking-wide text-n400">Skala 5 · wajib</span>
                </div>
                <p className="text-[13px] font-semibold leading-snug tracking-tight text-n900">
                  Materi perkuliahan disampaikan dengan jelas dan mudah dipahami.
                </p>
                <div className="flex flex-col gap-1.5">
                  {SCALE_5.map((label, i) => (
                    <span
                      key={label}
                      className={`inline-flex min-h-[28px] items-center justify-between rounded-md border px-3 text-[11px] ${
                        i === 3 ? 'border-action bg-white/85 font-bold text-action' : 'border-black/10 bg-white/60 font-medium text-n600'
                      }`}
                    >
                      {label}
                      {i === 3 && <CheckIcon className="size-3 text-action" />}
                    </span>
                  ))}
                </div>
                <span className="mt-0.5 inline-flex h-8 w-32 items-center justify-center rounded-full bg-action text-[11px] font-semibold text-white">
                  Kirim jawaban
                </span>
              </div>
              <div className="flex flex-col gap-3.5 border-t border-black/5 bg-white/25 p-4 sm:border-t-0 sm:border-s lg:p-5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold tracking-tight text-n900">Ringkasan K01</span>
                  <span className="rounded-sm bg-white/50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-n500 ring-1 ring-black/5">v3</span>
                </div>
                <div className="flex flex-col gap-2">
                  {([
                    ['SS', 88, '45'], ['S', 72, '37'], ['N', 54, '28'], ['TS', 33, '17'], ['STS', 4, '2'],
                  ] as const).map(([lb, w, n]) => (
                    <div key={lb} className="flex items-center gap-2">
                      <span className="w-6 text-[9.5px] font-semibold text-n500">{lb}</span>
                      <span className="relative h-3 flex-1 overflow-hidden rounded-sm bg-black/10">
                        <span className="absolute inset-y-0 left-0 rounded-sm bg-gradient-to-r from-action to-action-light" style={{ width: `${w}%` }} />
                      </span>
                      <span className="w-6 text-right font-mono text-[9.5px] text-n400">{n}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-0.5 flex items-center justify-between border-t border-black/5 pt-2.5">
                  <span className="text-[9.5px] text-n500">128 responden · rata-rata 4.1</span>
                  <span className="text-[9.5px] font-semibold text-success-text">92% positif</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Panel samping ala iOS: kaca lebih transparan, lapis parallax tercepat */}
        <div
          className="relative hidden w-52 shrink-0 flex-col gap-3 overflow-hidden rounded-2xl bg-white/20 p-4 ring-1 ring-white/60 backdrop-blur-xl backdrop-saturate-200 md:flex lg:w-60 [box-shadow:inset_0_1px_0_rgba(255,255,255,0.75),inset_0_-1px_0_rgba(0,0,0,0.08),inset_0_0_20px_rgba(255,255,255,0.18),0_18px_44px_-10px_rgba(0,20,60,0.4)]"
          style={{ transform: 'translateY(calc(var(--py, 0) * -30px)) translateX(-8px)' }}
        >
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[inherit] [background:linear-gradient(135deg,rgba(255,255,255,0.28)_0%,rgba(255,255,255,0.06)_28%,transparent_46%)]" />
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <ChartBarIcon className="size-3.5 text-action" />
              <span className="text-[11px] font-bold tracking-tight text-n800">Kepuasan Layanan</span>
            </span>
            <span className="rounded-sm bg-action px-1.5 py-0.5 font-mono text-[9px] font-bold text-white">v3</span>
          </div>
          <div className="flex flex-col gap-2">
            {([
              ['K01 Kejelasan', 76], ['K04 Kecepatan', 58], ['K07 Keramahan', 41],
            ] as const).map(([lb, w]) => (
              <div key={lb} className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-[9.5px] font-medium text-n600">{lb}</span>
                  <span className="font-mono text-[9px] text-n400">{w}%</span>
                </div>
                <span className="relative h-2 overflow-hidden rounded-full bg-white/60">
                  <span className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-action to-action-light" style={{ width: `${w}%` }} />
                </span>
              </div>
            ))}
          </div>
          <div className="mt-1 flex items-center gap-2 rounded-lg bg-white/60 p-2 ring-1 ring-black/5">
            <span className="flex size-5 items-center justify-center rounded-full bg-success-soft text-success-text">
              <CheckIcon className="size-3" />
            </span>
            <span className="flex flex-col">
              <span className="text-[10px] font-semibold leading-tight text-n800">128 tanggapan masuk</span>
              <span className="text-[9px] leading-tight text-n400">Terakhir 2 menit lalu</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function HomePage() {
  const { state } = useScreenState('home');
  const { session } = useStore();

  // Tautan navbar tamu memakai hash; gulir manual saat hash berubah.
  useEffect(() => {
    const scrollToHash = () => {
      const hash = window.location.hash;
      if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
    };
    scrollToHash();
    window.addEventListener('hashchange', scrollToHash);
    return () => window.removeEventListener('hashchange', scrollToHash);
  }, []);

  const primaryCta = {
    href: session ? homeForRole(session.role) : ROUTES.login,
    label: session ? 'Buka workspace' : 'Masuk sebagai pengelola',
  };

  return (
    <Shell kind="public" title="Svara" hideHeading fullBleed>
      <StateView
        routeId="home"
        state={state}
        emptyTitle="Belum ada survei untuk ditampilkan"
        emptyDetail="Mulai dari draf baru untuk membuat instrumen pertama Anda."
      >
        {/* Hero: foto punggung berlapis sebagai background penuh — langitnya
            sekaligus menjadi langit hero; tipe besar putih dengan aksen serif italic */}
        <section aria-labelledby="hero-title" className="relative bg-action-hover">
          {/* Foto punggung biru berlapis (master owner: scene-src/far-master.jpg,
              lisensi belum tercatat). */}
          <img
            src="/scene-far.webp"
            alt=""
            width={1600}
            height={1034}
            aria-hidden="true"
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className={`relative ${CONTAINER} flex flex-col items-center pb-8 pt-24 text-center lg:pb-10 lg:pt-36`}>
            <h1
              id="hero-title"
              className="wrap-anywhere mt-6 text-[clamp(2.6rem,6.4vw,4.9rem)] font-bold leading-[1.04] tracking-[-0.04em] text-white"
            >
              Susun instrumen sekali.
              <span className="mt-1 block font-serif font-normal italic tracking-[-0.02em]">Terbitkan per versi.</span>
            </h1>
            <p className="mt-5 max-w-[46ch] text-[1.05rem] leading-[1.5] text-white/85">
              Kelola pertanyaan berskala dan isian singkat, bekukan menjadi versi, kirim tautan atau undangan,
              lalu baca ringkasan per versi — tanpa mengubah kode untuk tiap topik.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                href={primaryCta.href}
                className="inline-flex min-h-[48px] items-center justify-center rounded-full bg-dark px-6 text-body font-semibold text-n0 no-underline transition-[transform,background-color] duration-150 ease-out hover:bg-n800 motion-safe:active:scale-[0.97]"
              >
                {primaryCta.label}
              </Link>
              <Link
                href={ROUTES.respondentIntro('link-umum-demo')}
                className="inline-flex min-h-[48px] items-center justify-center rounded-full bg-white px-6 text-body font-semibold text-ink no-underline transition-[transform,background-color] duration-150 ease-out hover:bg-n100 motion-safe:active:scale-[0.97]"
              >
                Lihat contoh formulir
              </Link>
            </div>
            <p className="mt-5 flex flex-wrap items-center justify-center gap-x-5 text-body-sm text-white">
              <Link href={ROUTES.respondentCode} className="underline decoration-white/40 underline-offset-4 hover:text-white">
                Punya kode undangan?
              </Link>
              <Link href={ROUTES.integrationDocs} className="underline decoration-white/40 underline-offset-4 hover:text-white">
                Dokumentasi integrasi
              </Link>
            </p>
          </div>
          {/* Visual produk: lanskap nyaris full-bleed ala supaste, masuk ke bagian putih di bawahnya */}
          <div className="relative w-full translate-y-8 lg:translate-y-12">
            <HeroVisual />
          </div>
        </section>

        {/* Kemampuan inti */}
        <section id="kemampuan" aria-labelledby="kemampuan-title" className={`bg-white ${SECTION_PAD} pt-20 lg:pt-32`}>
          <div className={CONTAINER}>
            <div className="flex flex-col items-center gap-3 text-center">
              <h2 id="kemampuan-title" className={H2}>Yang membedakan dari formulir biasa</h2>
              <p className="max-w-[58ch] text-body text-ink-muted">
                Empat hal yang dipakai setiap hari oleh pengelola survei.
              </p>
            </div>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:mt-14 lg:gap-5">
              {CAPABILITIES.map((item, i) => (
                <div key={item.title} className="flex flex-col gap-3 rounded-[20px] bg-n100 p-6 lg:p-8">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex size-11 items-center justify-center rounded-xl bg-action-soft text-action">
                      <item.icon className="size-5" />
                    </span>
                    <span className="font-mono text-caption font-bold tracking-mono text-n600">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <p className="text-[1.15rem] font-bold leading-snug text-ink">{item.title}</p>
                  <p className="text-body-sm text-ink-muted">{item.detail}</p>
                  <p className="mt-auto pt-1"><TextLink to={item.to()}>{item.action}</TextLink></p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Jalur data dan persetujuan */}
        <section id="persetujuan" aria-labelledby="persetujuan-title" className={`bg-n50 ${SECTION_PAD}`}>
          <div className={CONTAINER}>
            <div className="flex flex-col items-center gap-3 text-center">
              <h2 id="persetujuan-title" className={H2}>Persetujuan mengikuti kebutuhan survei</h2>
              <p className="max-w-[62ch] text-body text-ink-muted">
                Pemberitahuan dibaca dari profil organisasi atau platform pemilik survei; kebutuhan bukti pendukung
                ditetapkan per survei. Tidak ada asumsi sektor di dalam kode.
              </p>
            </div>
            <div className="mt-10 grid gap-4 sm:grid-cols-3 lg:mt-14 lg:gap-5">
              <div className="flex flex-col gap-2 rounded-[20px] bg-white p-6 lg:p-7">
                <p className="text-[1.05rem] font-bold leading-snug text-ink">Pemberitahuan sebelum item pertama</p>
                <p className="text-body-sm text-ink-muted">
                  Tujuan, jenis data, penerima, retensi, kontak, dan hak peserta tampil sebelum pengisian.
                </p>
              </div>
              <div className="flex flex-col gap-2 rounded-[20px] bg-white p-6 lg:p-7">
                <p className="text-[1.05rem] font-bold leading-snug text-ink">Persetujuan sesuai kebutuhan survei</p>
                <p className="text-body-sm text-ink-muted">
                  Bila survei organisasi mewajibkan bukti pendukung, kiriman ditolak sampai pernyataan persetujuan dan
                  referensi buktinya diisi. Referensi dan berkas dicatat apa adanya, tidak diverifikasi aplikasi.
                </p>
              </div>
              <div className="flex flex-col gap-2 rounded-[20px] bg-white p-6 lg:p-7">
                <p className="text-[1.05rem] font-bold leading-snug text-ink">Izin dibaca terpisah</p>
                <p className="text-body-sm text-ink-muted">
                  Baca jawaban individual, ekspor, dan teks bebas adalah tiga izin berbeda.
                </p>
              </div>
            </div>
            <p className="mt-6 text-center text-caption text-ink-muted">
              Nilai retensi, kontak, dan pengendali ditetapkan organisasi. Halaman ini tidak mengklaim sertifikasi apa pun.
            </p>
          </div>
        </section>

        {/* Alur kerja */}
        <section id="alur" aria-labelledby="alur-title" className={`bg-white ${SECTION_PAD}`}>
          <div className={CONTAINER}>
            <div className="flex flex-col items-center gap-3 text-center">
              <h2 id="alur-title" className={H2}>Dari instrumen kosong ke hasil terbaca</h2>
            </div>
            <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:mt-14 lg:grid-cols-4 lg:gap-5">
              {FLOW.map((f, i) => (
                <li key={f.step} className="flex flex-col gap-2 rounded-[20px] bg-n100 p-6">
                  <span className="font-mono text-caption font-bold tracking-mono text-n600">
                    LANGKAH {i + 1}
                  </span>
                  <p className="text-[1.05rem] font-bold leading-snug text-ink">{f.step}</p>
                  <p className="text-body-sm text-ink-muted">{f.detail}</p>
                  <p className="mt-auto pt-1"><TextLink to={f.to()}>Coba di aplikasi</TextLink></p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Dua bentuk skala */}
        <section id="contoh" aria-labelledby="contoh-title" className={`bg-n50 ${SECTION_PAD}`}>
          <div className={CONTAINER}>
            <div className="flex flex-col items-center gap-3 text-center">
              <h2 id="contoh-title" className={H2}>Satu aplikasi, dua bentuk skala</h2>
              <p className="max-w-[62ch] text-body text-ink-muted">
                Jumlah titik dan label diatur per pertanyaan. Skala 5 titik menyediakan jawaban tengah, skala 4 titik
                memaksa peserta memilih arah.
              </p>
            </div>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:mt-14 lg:gap-5">
              <div className="flex flex-col gap-4 rounded-[20px] bg-white p-6 lg:p-8">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-n100 px-3 py-1 text-caption font-bold text-n600">Skala 5 titik</span>
                </div>
                <p className="text-[1.15rem] font-bold leading-snug text-ink">Dengan titik tengah</p>
                <ul className="flex flex-col gap-1.5">
                  {SCALE_5.map((label) => (
                    <li
                      key={label}
                      className="inline-flex min-h-[36px] items-center rounded-md border border-n200 px-3 text-body-sm text-n600"
                    >
                      {label}
                    </li>
                  ))}
                </ul>
                <p className="text-body-sm text-ink-muted">Satu jawaban wajib per item. Nilai dan label disimpan bersama.</p>
              </div>
              <div className="flex flex-col gap-4 rounded-[20px] bg-white p-6 lg:p-8">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-n100 px-3 py-1 text-caption font-bold text-n600">Skala 4 titik</span>
                </div>
                <p className="text-[1.15rem] font-bold leading-snug text-ink">Tanpa titik tengah</p>
                <ul className="flex flex-col gap-1.5">
                  {SCALE_4.map((label) => (
                    <li
                      key={label}
                      className="inline-flex min-h-[36px] items-center rounded-md border border-n200 px-3 text-body-sm text-n600"
                    >
                      {label}
                    </li>
                  ))}
                </ul>
                <p className="text-body-sm text-ink-muted">Cocok bila jawaban netral tidak diinginkan. Item tetap boleh dilewati.</p>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" aria-labelledby="faq-title" className={`bg-white ${SECTION_PAD}`}>
          <div className={CONTAINER}>
            <div className="flex flex-col items-center gap-3 text-center">
              <h2 id="faq-title" className={H2}>Pertanyaan yang sering muncul</h2>
            </div>
            <div className="mx-auto mt-8 flex max-w-[720px] flex-col lg:mt-12">
              {FAQ.map((item, i) => (
                <details key={item.q} className={`group py-4 ${i > 0 ? 'border-t border-n200' : ''}`}>
                  <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-4 text-body font-bold text-ink">
                    {item.q}
                    <span aria-hidden="true" className="font-mono text-caption text-n400 group-open:hidden">+</span>
                    <span aria-hidden="true" className="hidden font-mono text-caption text-n400 group-open:inline">−</span>
                  </summary>
                  <p className="mt-2 max-w-[70ch] text-body-sm text-ink-muted">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Penutup + footer hitam menyatu, seperti referensi */}
        <section aria-labelledby="penutup-title" className="bg-dark">
          <div className={`${CONTAINER} flex flex-col items-center gap-5 py-16 text-center lg:py-24`}>
            <h2 id="penutup-title" className="wrap-anywhere text-[clamp(1.85rem,3.8vw,3rem)] font-bold leading-[1.08] tracking-[-0.03em] text-white">
              Siap menyusun
              <span className="font-serif font-normal italic"> instrumen pertama?</span>
            </h2>
            <p className="max-w-[56ch] text-body text-n400">
              Masuk sebagai pengelola untuk membuat draf, atau isi contoh formulir lebih dulu untuk melihat alur responden.
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
              <Link
                href={primaryCta.href}
                className="inline-flex min-h-[48px] items-center justify-center rounded-full bg-n0 px-6 text-body font-semibold text-ink no-underline transition-[transform,background-color] duration-150 ease-out hover:bg-n100 motion-safe:active:scale-[0.97]"
              >
                {primaryCta.label}
              </Link>
              <Link
                href={ROUTES.respondentIntro('link-umum-demo')}
                className="inline-flex min-h-[48px] items-center justify-center rounded-full border border-white/25 px-6 text-body font-semibold text-white no-underline transition-[transform,background-color] duration-150 ease-out hover:bg-white/10 motion-safe:active:scale-[0.97]"
              >
                Isi contoh formulir
              </Link>
            </div>
          </div>
          <footer className="border-t border-white/10">
            <div className={`${CONTAINER} flex flex-col gap-4 py-8 lg:flex-row lg:items-center lg:justify-between`}>
              <div>
                <p className="text-body-sm font-bold text-white">Svara</p>
                <p className="text-caption text-n400">Instrumen berskala dan isian singkat, dikelola per versi.</p>
              </div>
              <p className="flex flex-wrap items-center gap-x-5 text-body-sm">
                <Link href={ROUTES.privacy} className="min-h-[44px] inline-flex items-center text-n400 underline decoration-white/20 underline-offset-4 hover:text-white">
                  Kebijakan privasi
                </Link>
                <Link href={ROUTES.terms} className="min-h-[44px] inline-flex items-center text-n400 underline decoration-white/20 underline-offset-4 hover:text-white">
                  Ketentuan layanan
                </Link>
                <Link href={ROUTES.integrationDocs} className="min-h-[44px] inline-flex items-center text-n400 underline decoration-white/20 underline-offset-4 hover:text-white">
                  Dokumentasi integrasi
                </Link>
              </p>
            </div>
          </footer>
        </section>
      </StateView>
    </Shell>
  );
}
