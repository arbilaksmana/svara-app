'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import { Check } from 'runeicons-react/icons/Check';
import { Lock } from 'runeicons-react/icons/Lock';
import { Eye } from 'runeicons-react/icons/Eye';
import { FileDown } from 'runeicons-react/icons/FileDown';
import { FileText } from 'runeicons-react/icons/FileText';
import { MessageSquareText } from 'runeicons-react/icons/MessageSquareText';
import { ShieldCheck } from 'runeicons-react/icons/ShieldCheck';
import { Users } from 'runeicons-react/icons/Users';
import { withIconClass } from '../components/rune-icon';
import { Tilt } from '../components/motion-primitives/tilt';
import { AnimatedNumber } from '../components/motion-primitives/animated-number';
import { Magnetic } from '../components/motion-primitives/magnetic';
import { TextEffect } from '../components/motion-primitives/text-effect';
import { LiquidGlassWindow } from '../components/LiquidGlassWindow';
import { AnimatedBeam } from '../components/magicui/animated-beam';
import { Shell } from '../components/Shell';
import { BrandMark } from '../components/Brand';
import { StateView } from '../components/StateView';
import { FeatureCarousel, type FeatureStep } from '../components/cultui/feature-carousel';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '../components/ui/accordion';
import { useScreenState } from '../lib/state';
import { ROUTES, homeForRole } from '../lib/routes';
import { STATUS_LABEL } from '../lib/labels';
import { useStore } from '../lib/store';

const CheckIcon = withIconClass(Check);
const LockIcon = withIconClass(Lock);
const EyeIcon = withIconClass(Eye);
const FileDownIcon = withIconClass(FileDown);
const FileTextIcon = withIconClass(FileText);
const MessageSquareTextIcon = withIconClass(MessageSquareText);
const ShieldCheckIcon = withIconClass(ShieldCheck);
const UsersIcon = withIconClass(Users);

const CAPABILITIES = [
  {
    title: 'Skala fleksibel dan isian singkat',
    photo: '50% 35%',
    detail: 'Jumlah opsi, label, dan nilai diatur per pertanyaan. Isian teks boleh wajib atau opsional.',
    Mock: ScaleMock,
  },
  {
    title: 'Versi terkunci saat terbit',
    photo: '15% 60%',
    detail: 'Publikasi membekukan konfigurasi. Formulir yang sudah terbuka tetap mengirim ke versinya.',
    Mock: VersionMock,
  },
  {
    title: 'Hasil per versi, opsi nol tetap tampil',
    photo: '85% 45%',
    detail: 'Frekuensi tiap pilihan, jumlah terjawab, dan jumlah dilewati. Penyebut nol tidak dibagi.',
    Mock: ResultsMock,
  },
  {
    title: 'Ekspor CSV tanpa token',
    photo: '50% 75%',
    detail: 'Satu berkas per versi berisi kode item, bukan nama. Token tidak pernah masuk ekspor.',
    Mock: CsvMock,
  },
];

/** Contoh label skala yang statis: bagian ini tidak bergantung pada data survei yang diganti bootstrap. */
const SCALE_5 = ['Sangat tidak setuju', 'Tidak setuju', 'Netral', 'Setuju', 'Sangat setuju'];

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
/* Jawaban contoh di luar pilihan pengunjung; pilihan pengunjung menambah satu ke opsinya. */
const DEMO_BASE = [2, 17, 27, 36, 45];

function HeroVisual() {
  const sceneRef = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState(3);
  const counts = DEMO_BASE.map((n, i) => n + (i === choice ? 1 : 0));
  const total = counts.reduce((sum, n) => sum + n, 0);
  const max = Math.max(...counts);
  const average = counts.reduce((sum, n, i) => sum + n * (i + 1), 0) / total;
  const agree = Math.round(((counts[3] + counts[4]) / total) * 100);
  const averageLabel = average.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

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
    <div ref={sceneRef} className="relative overflow-hidden">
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
        aria-hidden="true"
        className="absolute inset-0 h-full w-full object-cover object-bottom"
        style={{ transformOrigin: '50% 100%' }}
      />
      {/* Gradasi putih ala supaste: visual larut mulus ke section konten */}
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 z-10 h-56 bg-gradient-to-b from-transparent via-white/70 to-white sm:h-80 lg:h-96" />

      <div className="relative mx-auto max-w-[1240px] px-4 pb-32 pt-2 sm:px-6 sm:pb-48 sm:pt-4 lg:px-8 lg:pb-56 lg:pt-6">
        <div
          className="relative z-20 mx-auto max-w-[720px]"
          style={{ transform: 'translateY(calc(var(--py, 0) * -14px)) perspective(2400px) rotateX(6deg)', transformOrigin: '50% 0%' }}
        >
          <Tilt rotationFactor={3} springOptions={{ stiffness: 180, damping: 26 }} style={{ transformStyle: 'flat' }}>
            <LiquidGlassWindow radius={28}>
              {/* Satu kartu kaca ala contoh liquid-glass-react: teks putih langsung di atas kaca,
                  tanpa panel padat. Opsi sekaligus menjadi bar hasil, seperti polling. */}
              <div className="flex flex-col gap-5 rounded-[28px] bg-black/35 p-6 ring-1 ring-white/25 sm:p-8">
                <p id="hero-demo-question" className="text-h3 leading-snug font-semibold tracking-tight text-pretty text-white">
                  Materi perkuliahan disampaikan dengan jelas dan mudah dipahami.
                </p>
                <div role="radiogroup" aria-labelledby="hero-demo-question" className="flex flex-col gap-2">
                  {SCALE_5.map((label, i) => (
                    <label key={label} className="relative block">
                      <input
                        type="radio"
                        name="hero-demo"
                        value={i + 1}
                        checked={choice === i}
                        onChange={() => setChoice(i)}
                        className="peer sr-only"
                      />
                      <span className="relative flex min-h-11 cursor-pointer items-center gap-3 overflow-hidden rounded-full bg-black/10 px-4 text-body-sm font-medium text-white transition-colors duration-150 hover:bg-black/20 peer-checked:bg-white peer-checked:hover:bg-n100 peer-checked:font-semibold peer-checked:text-ink peer-checked:[text-shadow:none] peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-solid peer-focus-visible:outline-white">
                        <span
                          aria-hidden="true"
                          className={'absolute inset-y-0 left-0 rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none ' + (choice === i ? 'bg-action/15' : 'bg-white/15')}
                          style={{ width: `${(counts[i] / max) * 100}%` }}
                        />
                        <span className="relative flex-1">{label}</span>
                        {choice === i && <CheckIcon className="relative size-4 text-action" />}
                        <AnimatedNumber value={counts[i]} className="relative w-7 text-right font-mono tabular-nums" />
                      </span>
                    </label>
                  ))}
                </div>
                <p aria-hidden="true" className="text-center text-caption text-white/85">
                  <AnimatedNumber value={total} /> responden · rata-rata {averageLabel} · <AnimatedNumber value={agree} />% setuju
                </p>
                <p className="sr-only" aria-live="polite">
                  {`Jawaban Anda: ${SCALE_5[choice]}. Ringkasan K01: ${total} responden, rata-rata ${averageLabel}, ${agree}% setuju atau sangat setuju.`}
                </p>
              </div>
            </LiquidGlassWindow>
          </Tilt>
        </div>
      </div>
    </div>
  );
}

/* Potongan UI di showcase kemampuan: kartu kaca seperti kartu demo hero, di atas foto lanskap
   yang sama. Teks putih langsung di atas kaca; tint gelap menjaga kontras di atas foto.
   Opasitas transisi dipasang di kartu itu sendiri, bukan pembungkusnya, supaya backdrop-filter
   tetap melihat foto saat berganti. */
const GLASS_CARD =
  'w-full max-w-[420px] rounded-[22px] bg-black/35 p-5 text-white ring-1 ring-white/25 backdrop-blur-md backdrop-saturate-150 shadow-[0_12px_40px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.35)]';
const GLASS_ROW = 'flex min-h-10 items-center gap-3 rounded-full bg-black/10 px-4 text-body-sm';

type MockProps = { className?: string };

function GlassCard({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div aria-hidden="true" className={GLASS_CARD + ' ' + className}>{children}</div>;
}

function ScaleMock({ className }: MockProps) {
  return (
    <GlassCard className={'flex flex-col gap-4 ' + className}>
      <p className="text-body-sm font-semibold">Materi pelatihan disampaikan dengan jelas.</p>
      <div className="grid grid-cols-5 gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <span
            key={n}
            className={'flex h-10 items-center justify-center rounded-full text-body-sm font-semibold tabular-nums ' + (n === 4 ? 'bg-white text-ink' : 'bg-black/10')}
          >
            {n}
          </span>
        ))}
      </div>
      <div className="flex flex-col gap-2 border-t border-white/15 pt-4">
        <p className="flex items-center justify-between gap-2 text-body-sm font-semibold">
          Saran untuk pengajar
          <span className="rounded-full bg-black/15 px-2 py-0.5 text-caption font-medium">Opsional</span>
        </p>
        <span className="block rounded-full bg-black/10 px-4 py-2.5 text-body-sm ring-1 ring-white/20">Tulis jawaban singkat</span>
      </div>
    </GlassCard>
  );
}

const VERSIONS = [
  { v: STATUS_LABEL.draft, meta: 'Bisa diubah', live: false, locked: false },
  { v: 'v3', meta: STATUS_LABEL.published + ' · 128 jawaban', live: true, locked: true },
  { v: 'v2', meta: STATUS_LABEL.archived + ' · 96 jawaban', live: false, locked: true },
  { v: 'v1', meta: STATUS_LABEL.archived + ' · 41 jawaban', live: false, locked: true },
];

function VersionMock({ className }: MockProps) {
  return (
    <GlassCard className={'flex flex-col gap-2 ' + className}>
      {VERSIONS.map((row) => (
        <span key={row.v} className={GLASS_ROW + (row.live ? ' bg-white font-semibold text-ink' : '')}>
          <span className="min-w-9 font-mono font-semibold">{row.v}</span>
          <span className="flex-1">{row.meta}</span>
          {row.locked && <LockIcon className={'size-4 shrink-0 ' + (row.live ? 'text-action' : '')} />}
        </span>
      ))}
    </GlassCard>
  );
}

const DISTRIBUTION = [
  { label: 'Sangat setuju', n: 50 },
  { label: 'Setuju', n: 45 },
  { label: 'Netral', n: 20 },
  { label: 'Tidak setuju', n: 9 },
  { label: 'Sangat tidak setuju', n: 0 },
];
const ANSWERED = DISTRIBUTION.reduce((sum, row) => sum + row.n, 0);
const DISTRIBUTION_MAX = Math.max(...DISTRIBUTION.map((row) => row.n));

function ResultsMock({ className }: MockProps) {
  return (
    <GlassCard className={'flex flex-col gap-2 ' + className}>
      {DISTRIBUTION.map((row) => (
        <span key={row.label} className={GLASS_ROW + ' relative overflow-hidden'}>
          <span className="absolute inset-y-0 left-0 rounded-full bg-white/10" style={{ width: `${(row.n / DISTRIBUTION_MAX) * 100}%` }} />
          <span className="relative flex-1">{row.label}</span>
          <span className="relative font-mono tabular-nums">{row.n}</span>
        </span>
      ))}
      <p className="mt-1 text-center text-caption">{ANSWERED} terjawab · 4 dilewati</p>
    </GlassCard>
  );
}

const CSV_COLUMNS = ['response_id', 'versi', 'K01', 'K02'];
const CSV_ROWS = [
  ['r_8f21', '3', '4', '5'],
  ['r_8f22', '3', '5', '4'],
  ['r_8f23', '3', '2', '3'],
  ['r_8f24', '3', '4', '4'],
];
const CSV_GRID = 'grid grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))] gap-x-3 px-4';

function CsvMock({ className }: MockProps) {
  return (
    <GlassCard className={'flex flex-col gap-3 ' + className}>
      <p className="flex items-center justify-between gap-3 text-body-sm">
        <span className="truncate font-mono font-semibold">pelatihan-guru_v3.csv</span>
        <span className="shrink-0 rounded-full bg-white px-2.5 py-0.5 text-caption font-semibold text-ink">Tanpa token</span>
      </p>
      <div className="overflow-hidden rounded-2xl bg-black/10 font-mono text-caption">
        <div className={CSV_GRID + ' py-2 font-semibold'}>
          {CSV_COLUMNS.map((column) => <span key={column} className="truncate">{column}</span>)}
        </div>
        {CSV_ROWS.map((row) => (
          <div key={row[0]} className={CSV_GRID + ' border-t border-white/15 py-2'}>
            {row.map((cell, i) => <span key={CSV_COLUMNS[i]}>{cell}</span>)}
          </div>
        ))}
      </div>
      <p className="text-center text-caption">128 baris · satu berkas per versi</p>
    </GlassCard>
  );
}

/* Panggung foto untuk kartu kaca: foto lanskap milik owner, posisi potongan berbeda per kemampuan. */
function PhotoStage({ position = '50% 50%', className = '', children }: { position?: string; className?: string; children: ReactNode }) {
  return (
    <div className={'relative isolate flex items-center justify-center overflow-hidden ' + className}>
      <img src="/scene-far.webp" alt="" width={1600} height={1034} aria-hidden="true" className="absolute inset-0 -z-10 h-full w-full object-cover" style={{ objectPosition: position }} />
      {children}
    </div>
  );
}

/* Persetujuan sebagai diagram alur (Magic UI Animated Beam): data peserta baru mengalir
   setelah pemberitahuan dan persetujuan, lalu hanya sampai ke izin yang diberikan. */
const BEAM_COLORS = {
  pathColor: '#919191',
  pathOpacity: 0.35,
  gradientStartColor: '#0064d2',
  gradientStopColor: '#5baaff',
  duration: 3,
  ease: 'easeInOut',
} as const;

function FlowNode({
  nodeRef,
  Icon,
  label,
  caption,
  blocked = false,
  hub = false,
  chain = false,
}: {
  nodeRef: RefObject<HTMLSpanElement | null>;
  Icon?: typeof UsersIcon;
  label: string;
  caption?: string;
  blocked?: boolean;
  hub?: boolean;
  chain?: boolean;
}) {
  return (
    <div className={'relative z-10 flex items-center gap-3 ' + (chain ? 'lg:flex-col lg:text-center' : '') + (chain && !hub ? ' ms-2 lg:ms-0' : '')}>
      <span
        ref={nodeRef}
        className={
          'flex shrink-0 items-center justify-center rounded-full bg-white ' +
          (hub ? 'size-16 shadow-overlay ring-1 ring-n200' : 'size-12 ') +
          (blocked ? 'border-2 border-dashed border-n400 text-n600' : hub ? '' : 'shadow-raised ring-1 ring-n200 text-ink')
        }
      >
        {hub ? <BrandMark className="size-9" /> : Icon && <Icon className="size-5" />}
      </span>
      <span className={'flex flex-col ' + (chain ? 'lg:min-h-10' : '')}>
        <span className={'text-body-sm font-semibold ' + (blocked ? 'text-ink-muted line-through' : 'text-ink')}>{label}</span>
        {caption && <span className="text-caption text-ink-muted">{caption}</span>}
      </span>
    </div>
  );
}

function ConsentFlow() {
  const containerRef = useRef<HTMLDivElement>(null);
  const participant = useRef<HTMLSpanElement>(null);
  const notice = useRef<HTMLSpanElement>(null);
  const consent = useRef<HTMLSpanElement>(null);
  const hub = useRef<HTMLSpanElement>(null);
  const read = useRef<HTMLSpanElement>(null);
  const exportRef = useRef<HTMLSpanElement>(null);
  const freeText = useRef<HTMLSpanElement>(null);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label="Alur data: peserta membaca pemberitahuan, menyetujui bila survei mewajibkan, lalu Svara membuka data ke tim hanya sesuai izin. Baca jawaban dan ekspor diizinkan, teks bebas tidak."
      className="relative mx-auto mt-10 flex max-w-[960px] flex-col gap-10 rounded-2xl border border-n200 bg-white px-8 py-10 lg:mt-14 lg:flex-row lg:items-center lg:justify-between lg:gap-4 lg:px-12 lg:py-16"
    >
      <div aria-hidden="true" className="contents">
        <FlowNode nodeRef={participant} Icon={UsersIcon} label="Peserta" chain />
        <FlowNode nodeRef={notice} Icon={FileTextIcon} label="Pemberitahuan" caption="Dibaca dulu" chain />
        <FlowNode nodeRef={consent} Icon={ShieldCheckIcon} label="Persetujuan" caption="Bila diwajibkan" chain />
        <FlowNode nodeRef={hub} hub label="Svara" chain />
        <div className="flex flex-col gap-6 ps-24 lg:gap-5 lg:ps-0">
          <FlowNode nodeRef={read} Icon={EyeIcon} label="Baca jawaban" />
          <FlowNode nodeRef={exportRef} Icon={FileDownIcon} label="Ekspor" />
          <FlowNode nodeRef={freeText} Icon={MessageSquareTextIcon} label="Teks bebas" caption="Tidak diizinkan" blocked />
        </div>
        <AnimatedBeam containerRef={containerRef} fromRef={participant} toRef={notice} {...BEAM_COLORS} />
        <AnimatedBeam containerRef={containerRef} fromRef={notice} toRef={consent} {...BEAM_COLORS} />
        <AnimatedBeam containerRef={containerRef} fromRef={consent} toRef={hub} {...BEAM_COLORS} />
        <AnimatedBeam containerRef={containerRef} fromRef={hub} toRef={read} {...BEAM_COLORS} />
        <AnimatedBeam containerRef={containerRef} fromRef={hub} toRef={exportRef} {...BEAM_COLORS} />
      </div>
    </div>
  );
}

/* Showcase menempel ala Apple (desktop): teks kemampuan di kiri, satu panel UI di kanan menempel
   dan berganti mengikuti poin yang sedang dibaca. Poin aktif dipilih dari event scroll, bukan
   IntersectionObserver/rAF yang tidak berjalan di browser tertanam. Di layar kecil tiap poin
   tampil sebagai kartu dengan potongan UI-nya sendiri. */
function CapabilityShowcase() {
  const listRef = useRef<HTMLOListElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const update = () => {
      const steps = listRef.current?.querySelectorAll<HTMLElement>('[data-cap-step]');
      if (!steps || !desktop.matches) return;
      const mid = window.innerHeight / 2;
      let best = 0;
      let bestDistance = Infinity;
      steps.forEach((step, i) => {
        const r = step.getBoundingClientRect();
        const distance = Math.abs(r.top + r.height / 2 - mid);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = i;
        }
      });
      setActive(best);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    desktop.addEventListener('change', update);
    return () => {
      window.removeEventListener('scroll', update);
      desktop.removeEventListener('change', update);
    };
  }, []);

  return (
    <div className="mt-10 lg:mt-6 lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
      <ol ref={listRef} className="flex flex-col gap-4 lg:gap-0">
        {CAPABILITIES.map(({ title, detail, photo, Mock }, i) => (
          <li
            key={title}
            data-cap-step=""
            className="flex flex-col overflow-hidden rounded-xl bg-n100 lg:min-h-[44vh] lg:justify-center lg:overflow-visible lg:rounded-none lg:bg-transparent"
          >
            <div
              className={
                'flex flex-col gap-2 p-6 transition-colors duration-300 lg:border-s-2 lg:py-1 lg:ps-6 lg:pe-0 ' +
                (active === i ? 'lg:border-action' : 'lg:border-n200')
              }
            >
              <h3
                className={
                  'wrap-break-word text-h3 font-semibold text-ink transition-colors duration-300 lg:text-h2 lg:tracking-tight ' +
                  (active === i ? '' : 'lg:text-ink-muted')
                }
              >
                {title}
              </h3>
              <p className="max-w-[46ch] text-body-sm text-ink-muted lg:text-body">{detail}</p>
            </div>
            <PhotoStage position={photo} className="px-4 py-8 lg:hidden">
              <Mock />
            </PhotoStage>
          </li>
        ))}
      </ol>
      <div aria-hidden="true" data-cap-stage="" className="hidden lg:block">
        <PhotoStage className="sticky top-[calc(50vh-220px)] h-[440px] rounded-2xl px-10">
          {CAPABILITIES.map(({ title, Mock }, i) => (
            <Mock
              key={title}
              className={
                'absolute transition-[opacity,translate] duration-500 ease-out motion-reduce:transition-none ' +
                (active === i ? 'opacity-100' : 'invisible translate-y-3 opacity-0')
              }
            />
          ))}
        </PhotoStage>
      </div>
    </div>
  );
}

/* Visual alur kerja untuk FeatureCarousel (Cult UI): satu kartu survei yang sama berubah di tiap
   langkah, dari draf, terkunci saat terbit, dibagikan, sampai hasilnya terbaca. Kartu memakai kaca
   di atas foto lanskap, sebahasa dengan showcase kemampuan. */
const SURVEY_ITEMS = [
  ['K01', 'Materi disampaikan dengan jelas', 'Skala 5'],
  ['K02', 'Contoh soal membantu', 'Skala 5'],
  ['K03', 'Saran untuk pengajar', 'Isian singkat'],
];
const RESULT_BARS = [50, 45, 20, 9, 0];

type SurveyStage = 'draft' | 'published' | 'shared' | 'results';

function SurveyObject({ stage }: { stage: SurveyStage }) {
  const locked = stage !== 'draft';
  return (
    <GlassCard className="flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-500 motion-reduce:animate-none sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span className="text-caption">LPMPP Unisma</span>
          <span className="wrap-break-word text-body font-semibold tracking-tight">Evaluasi Dosen Ganjil 25</span>
        </div>
        {locked ? (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-caption font-semibold text-ink">
            <LockIcon className="size-3 text-action" />
            {STATUS_LABEL.published} · v3
          </span>
        ) : (
          <span className="shrink-0 rounded-full bg-black/15 px-2.5 py-1 text-caption font-semibold">{STATUS_LABEL.draft}</span>
        )}
      </div>

      {(stage === 'draft' || stage === 'published') && (
        <ul className="flex flex-col gap-1.5">
          {SURVEY_ITEMS.map(([code, label, kind]) => (
            <li key={code} className={GLASS_ROW + ' text-caption'}>
              <span className="font-mono font-semibold">{code}</span>
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {locked ? <LockIcon className="size-3.5 shrink-0" /> : <span className="shrink-0">{kind}</span>}
            </li>
          ))}
          {stage === 'draft' && (
            <li className="flex min-h-10 items-center justify-center rounded-full border border-dashed border-white/60 px-4 text-caption font-semibold">
              + Tambah item
            </li>
          )}
        </ul>
      )}

      {stage === 'shared' && (
        <div className="flex flex-col gap-1.5">
          <p className={GLASS_ROW + ' pe-1.5 text-caption'}>
            <span className="min-w-0 flex-1 truncate font-mono">/s/evaluasi-dosen-v3</span>
            <span className="rounded-full bg-white px-3 py-1.5 font-semibold text-ink">Salin</span>
          </p>
          <p className={GLASS_ROW + ' justify-between text-caption'}>
            <span>Undangan individual</span>
            <span className="font-semibold">42 peserta</span>
          </p>
          <p className="flex items-baseline justify-between gap-3 px-1 pt-2">
            <span className="text-caption">Respons masuk</span>
            <span className="font-mono text-h2 font-semibold">128</span>
          </p>
        </div>
      )}

      {stage === 'results' && (
        <div className="flex flex-col gap-3">
          <div className="flex h-24 items-end gap-2">
            {RESULT_BARS.map((n, i) => (
              <span key={i} className="flex flex-1 flex-col items-center gap-1">
                <span className="w-full rounded-t-md bg-white" style={{ height: `${Math.max((n / 50) * 72, 2)}px` }} />
                <span className="font-mono text-caption">{n}</span>
              </span>
            ))}
          </div>
          <p className={GLASS_ROW + ' pe-1.5 text-caption'}>
            <span className="min-w-0 flex-1 truncate font-mono">evaluasi-dosen_v3.csv</span>
            <span className="rounded-full bg-white px-3 py-1.5 font-semibold text-ink">Unduh</span>
          </p>
        </div>
      )}
    </GlassCard>
  );
}

const FLOW_STEPS: FeatureStep[] = [
  { id: 'susun', name: 'Susun', description: 'Judul, tujuan, bagian, kode item, dan urutan pertanyaan dalam satu draf.', visual: <SurveyObject stage="draft" /> },
  { id: 'terbitkan', name: 'Terbitkan', description: 'Item divalidasi, lalu dibekukan menjadi versi tetap yang tidak berubah lagi.', visual: <SurveyObject stage="published" /> },
  { id: 'bagikan', name: 'Bagikan', description: 'Kirim tautan umum, atau undangan individual untuk tiap peserta.', visual: <SurveyObject stage="shared" /> },
  { id: 'hasil', name: 'Baca hasil', description: 'Ringkasan per versi langsung tersedia, lalu unduh CSV sesuai izin.', visual: <SurveyObject stage="results" /> },
];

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

  const FOOTER_GROUPS = [
    {
      id: 'produk',
      title: 'Produk',
      links: [
        { label: 'Kemampuan', href: '#kemampuan' },
        { label: 'Persetujuan', href: '#persetujuan' },
        { label: 'Alur kerja', href: '#alur' },
        { label: 'Pertanyaan umum', href: '#faq' },
      ],
    },
    {
      id: 'mulai',
      title: 'Mulai',
      links: [
        { label: primaryCta.label, href: primaryCta.href },
        { label: 'Lihat contoh formulir', href: ROUTES.respondentIntro('link-umum-demo') },
        { label: 'Punya kode undangan?', href: ROUTES.respondentCode },
      ],
    },
    {
      id: 'dokumen',
      title: 'Dokumen',
      links: [
        { label: 'Kebijakan privasi', href: ROUTES.privacy },
        { label: 'Ketentuan layanan', href: ROUTES.terms },
        { label: 'Dokumentasi integrasi', href: ROUTES.integrationDocs },
      ],
    },
  ];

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
              milik owner, bebas dipakai — dikonfirmasi 4 Des 2026). */}
          <img
            src="/scene-far.webp"
            alt=""
            width={1600}
            height={1034}
            aria-hidden="true"
            className="absolute inset-0 h-full w-full object-cover"
          />
          {/* Scrim gelap di area teks: langit foto terang membuat teks putih gagal kontras tanpa ini */}
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[66%] bg-gradient-to-b from-dark/65 via-dark/60 via-55% to-transparent" />
          <div className={`relative ${CONTAINER} flex flex-col items-center pb-8 pt-24 text-center lg:pb-10 lg:pt-36`}>
            <h1
              id="hero-title"
              className="wrap-anywhere mt-6 text-[clamp(2.6rem,6.4vw,4.9rem)] font-bold leading-[1.04] tracking-[-0.04em] text-white"
            >
              Susun instrumen sekali.
              <span className="mt-1 block font-serif font-normal italic tracking-[-0.02em] text-white/85">Terbitkan per versi.</span>
            </h1>
            <p className="mt-5 max-w-[46ch] text-pretty text-[1.05rem] leading-[1.5] text-white">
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
            <CapabilityShowcase />
          </div>
        </section>

        {/* Jalur data dan persetujuan */}
        <section id="persetujuan" aria-labelledby="persetujuan-title" className={`bg-n50 ${SECTION_PAD}`}>
          <div className={CONTAINER}>
            <div className="flex flex-col items-center gap-3 text-center">
              <h2 id="persetujuan-title" className={H2}>Persetujuan sebelum jawaban</h2>
              <p className="max-w-[52ch] text-body text-balance text-ink-muted">Peserta tahu datanya dipakai untuk apa, dan tim hanya melihat yang diizinkan.</p>
            </div>
            <ConsentFlow />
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
              <p className="max-w-[58ch] text-pretty text-body text-ink-muted">Empat langkah yang sama untuk setiap survei, dari draf pertama sampai berkas ekspor.</p>
            </div>
            <FeatureCarousel
              steps={FLOW_STEPS}
              backdrop={<img src="/scene-far.webp" alt="" width={1600} height={1034} className="absolute inset-0 -z-10 h-full w-full object-cover" style={{ objectPosition: '35% 55%' }} />}
              className="mt-10 lg:mt-14"
            />
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" aria-labelledby="faq-title" className={`bg-n50 ${SECTION_PAD}`}>
          <div className={CONTAINER + ' grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16'}>
            <h2 id="faq-title" className={H2 + ' text-balance'}>Pertanyaan yang sering muncul</h2>
            <Accordion type="single" collapsible defaultValue={FAQ[0].q} className="border-t border-n200">
              {FAQ.map((item) => (
                <AccordionItem key={item.q} value={item.q} className="border-n200 last:border-b">
                  <AccordionTrigger className="min-h-14 items-center py-4 text-body font-semibold text-ink hover:no-underline">
                    <span className="text-pretty">{item.q}</span>
                  </AccordionTrigger>
                  <AccordionContent className="max-w-[62ch] pb-5 pe-12 text-pretty text-body-sm text-ink-muted">{item.a}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </section>

        {/* Penutup terang, sepasang dengan hero: judul dua nada, dua tombol yang sama gayanya dengan
            hero, lalu pita lanskap yang turun ke footer gelap */}
        <section aria-labelledby="penutup-title" className="bg-white">
          <div className={`${CONTAINER} flex flex-col items-center pt-20 text-center lg:pt-32`}>
            <h2 id="penutup-title" className={H2 + ' text-balance'}>
              <TextEffect>Mulai dari satu draf.</TextEffect>{' '}
              <TextEffect className="text-ink-muted" delay={0.24}>Terbitkan saat siap.</TextEffect>
            </h2>
            <p className="mt-4 max-w-[52ch] text-pretty text-body text-ink-muted">
              Masuk sebagai pengelola untuk membuat draf, atau buka contoh formulir untuk melihat alur responden.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Magnetic>
                <Link
                  href={primaryCta.href}
                  className="inline-flex min-h-[48px] items-center justify-center rounded-full bg-dark px-6 text-body font-semibold text-n0 no-underline transition-[transform,background-color] duration-150 ease-out hover:bg-n800 motion-safe:active:scale-[0.97]"
                >
                  {primaryCta.label}
                </Link>
              </Magnetic>
              <Link
                href={ROUTES.respondentIntro('link-umum-demo')}
                className="inline-flex min-h-[48px] items-center justify-center rounded-full border border-n200 bg-white px-6 text-body font-semibold text-ink no-underline transition-[transform,background-color] duration-150 ease-out hover:bg-n100 motion-safe:active:scale-[0.97]"
              >
                Lihat contoh formulir
              </Link>
            </div>
          </div>
          <div aria-hidden="true" className="relative mt-16 h-56 overflow-hidden sm:h-72 lg:mt-20 lg:h-96">
            <img src="/scene-far.webp" alt="" width={1600} height={1034} className="absolute inset-0 h-full w-full object-cover object-[50%_62%]" />
            <div className="absolute inset-x-0 top-0 h-2/3 bg-gradient-to-b from-white via-white/70 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-b from-transparent to-dark" />
          </div>
        </section>

        <div className="bg-dark [--focus-ring:var(--color-n0)]">
          <footer className="pt-16 lg:pt-20">
            <div className={CONTAINER}>
              <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
                <div className="flex flex-col gap-3">
                  <p className="flex items-center gap-2.5 text-body font-bold text-white">
                    <BrandMark className="size-8" />
                    Svara
                  </p>
                  <p className="max-w-[32ch] text-body-sm text-n400">Instrumen berskala dan isian singkat, dikelola per versi.</p>
                </div>
                {FOOTER_GROUPS.map((group) => (
                  <nav key={group.title} aria-labelledby={`footer-${group.id}`} className="flex flex-col gap-3">
                    <p id={`footer-${group.id}`} className="text-body-sm font-semibold text-white">{group.title}</p>
                    <ul className="flex flex-col gap-1">
                      {group.links.map((link) => (
                        <li key={link.label}>
                          <Link href={link.href} className="inline-flex min-h-[32px] items-center text-body-sm text-n400 no-underline transition-colors duration-150 hover:text-white">
                            {link.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </nav>
                ))}
              </div>
              <p className="mt-12 border-t border-white/10 pt-6 text-caption text-n400">© {new Date().getFullYear()} Svara</p>
            </div>
            {/* Wordmark raksasa ala Superhuman/Glyphs: diisi foto lanskap hero, terpotong di tepi bawah halaman */}
            <div aria-hidden="true" className="mt-8 overflow-hidden">
              <p
                className="-mb-[0.06em] select-none bg-cover bg-center bg-clip-text text-center text-[clamp(7rem,30vw,28rem)] font-bold leading-[0.8] tracking-[-0.06em] text-transparent"
                style={{ backgroundImage: 'url(/scene-far.webp)' }}
              >
                Svara
              </p>
            </div>
          </footer>
        </div>
      </StateView>
    </Shell>
  );
}
