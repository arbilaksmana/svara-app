'use client';

/* Diadaptasi dari Cult UI `feature-carousel` (MIT, © Jordan Gilliam, cult-ui.com).
   Dipertahankan: panggung visual dengan sorotan yang mengikuti kursor, deskripsi langkah yang
   berganti, indikator progres, dan putar otomatis yang diulang dari awal setelah pilihan manual.
   Perubahan: gambar tangkapan layar diganti visual dari pemanggil; daftar langkah dipindah ke
   samping panggung dengan garis progres vertikal yang menyambung antar langkah; panggung bisa diberi latar (`backdrop`);
   langkah adalah tombol sungguhan
   (bisa dipilih dengan keyboard, termasuk langkah yang belum dilewati); putar otomatis bisa dijeda
   (WCAG 2.2.2), berhenti saat kursor atau fokus berada di komponen, dan tidak berjalan bila pengguna
   memilih kurangi gerakan; animasi masuk memakai CSS (tw-animate-css) agar tidak bergantung pada
   requestAnimationFrame; putar otomatis hanya berjalan saat terlihat di layar; log debug dan
   dependensi react-wrap-balancer dihapus. */

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Pause } from 'runeicons-react/icons/Pause';
import { Play } from 'runeicons-react/icons/Play';

import { withIconClass } from '@/components/rune-icon';
import { cn } from '@/lib/utils';

const PauseIcon = withIconClass(Pause);
const PlayIcon = withIconClass(Play);

export interface FeatureStep {
  id: string;
  name: string;
  description: string;
  visual: ReactNode;
}

const INTERVAL_MS = 4500;

export function FeatureCarousel({
  steps,
  backdrop,
  className,
}: {
  steps: readonly FeatureStep[];
  /** Latar panggung visual (misalnya foto); tanpa ini panggung memakai pola titik. */
  backdrop?: ReactNode;
  className?: string;
}) {
  const [current, setCurrent] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [cycle, setCycle] = useState(0);
  const [inView, setInView] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const running = inView && !paused && !hovering && !reduceMotion;

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduceMotion(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  // Putar otomatis hanya saat komponen terlihat; dicek dari event scroll karena
  // IntersectionObserver tidak selalu berjalan di browser tertanam.
  useEffect(() => {
    const check = () => {
      const r = rootRef.current?.getBoundingClientRect();
      setInView(!!r && r.bottom > 0 && r.top < window.innerHeight);
    };
    check();
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    return () => {
      window.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  }, []);

  // Waktu yang sudah berjalan di langkah aktif disimpan saat dijeda, supaya timer dan garis
  // progres (animasi CSS yang ikut dijeda) melanjutkan dari titik yang sama, bukan mulai ulang.
  const elapsedRef = useRef(0);
  const stepKeyRef = useRef('');
  useEffect(() => {
    const key = `${current}-${cycle}`;
    if (stepKeyRef.current !== key) {
      stepKeyRef.current = key;
      elapsedRef.current = 0;
    }
    if (!running) return;
    const startedAt = performance.now();
    const timer = setTimeout(
      () => setCurrent((n) => (n + 1) % steps.length),
      Math.max(0, INTERVAL_MS - elapsedRef.current),
    );
    return () => {
      clearTimeout(timer);
      elapsedRef.current += performance.now() - startedAt;
    };
  }, [running, current, cycle, steps.length]);

  const select = useCallback((index: number) => {
    setCurrent(index);
    setCycle((n) => n + 1);
  }, []);

  function handleMouseMove({ clientX, clientY }: MouseEvent) {
    const el = cardRef.current;
    if (!el) return;
    const { left, top } = el.getBoundingClientRect();
    el.style.setProperty('--x', `${clientX - left}px`);
    el.style.setProperty('--y', `${clientY - top}px`);
  }

  const step = steps[current];

  return (
    <div
      ref={rootRef}
      className={cn('grid overflow-hidden rounded-3xl border border-n200 bg-white lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]', className)}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocus={() => setHovering(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHovering(false);
      }}
    >
      <div className="flex flex-col gap-4 p-4 sm:p-6 lg:justify-center lg:p-8">
        {/* Garis progres vertikal yang menyambung antar langkah: langkah yang lewat terisi penuh,
            langkah aktif terisi sepanjang satu interval putar otomatis, sisanya kosong. */}
        <ol className="flex flex-col">
          {steps.map((s, i) => {
            const isCurrent = i === current;
            const filled = i < current || (isCurrent && reduceMotion);
            return (
              <li key={s.id} className="relative ps-5">
                <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 overflow-hidden bg-n200">
                  {filled && <span className="absolute inset-0 bg-action" />}
                  {isCurrent && !reduceMotion && (
                    <span
                      key={`bar-${current}-${cycle}`}
                      className="absolute inset-0 origin-top bg-action"
                      style={{
                        animation: `feature-carousel-progress ${INTERVAL_MS}ms linear forwards`,
                        animationPlayState: running ? 'running' : 'paused',
                      }}
                    />
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => select(i)}
                  aria-current={isCurrent ? 'step' : undefined}
                  className={cn(
                    'my-0.5 flex w-full flex-col items-start rounded-2xl px-4 py-3 text-left transition-colors duration-200 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-[var(--focus-ring,var(--color-action))]',
                    isCurrent ? 'bg-n100' : 'hover:bg-n50',
                  )}
                >
                  <span className="text-h3 font-semibold text-ink">{`${i + 1}. ${s.name}`}</span>
                  {/* Deskripsi membuka saat gilirannya lewat transisi tinggi (grid-rows) dan tetap
                      terbuka untuk langkah yang sudah lewat: hanya langkah di bawah garis yang
                      berubah tinggi, jadi ujung garis progres tidak pernah mundur. */}
                  <span
                    className={cn(
                      'grid w-full transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
                      i <= current ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
                    )}
                  >
                    <span className="overflow-hidden">
                      <span className="block pt-1 text-body-sm text-ink-muted">{s.description}</span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {!reduceMotion && (
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="flex min-h-11 w-fit items-center gap-2 rounded-full px-4 text-body-sm font-medium text-ink-muted transition-colors duration-200 hover:bg-n50 hover:text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-[var(--focus-ring,var(--color-action))]"
          >
            {paused ? <PlayIcon className="size-4" /> : <PauseIcon className="size-4" />}
            {paused ? 'Putar otomatis' : 'Jeda putar otomatis'}
          </button>
        )}
      </div>

      <div
        ref={cardRef}
        onMouseMove={handleMouseMove}
        aria-hidden="true"
        className="group relative isolate flex min-h-[360px] items-center justify-center overflow-hidden border-t border-n200 bg-n100 p-6 sm:p-10 lg:min-h-[480px] lg:border-t-0 lg:border-s"
        style={backdrop ? undefined : { backgroundImage: 'radial-gradient(rgba(49, 49, 49, 0.12) 1px, transparent 1px)', backgroundSize: '18px 18px' }}
      >
        {backdrop ?? (
          <div
            className="pointer-events-none absolute inset-0 -z-10 opacity-0 transition-opacity duration-300 group-hover:opacity-100 motion-reduce:hidden"
            style={{ background: 'radial-gradient(500px circle at var(--x, 50%) var(--y, 50%), rgba(0, 100, 210, 0.10), transparent 60%)' }}
          />
        )}
        {/* Tanpa animasi di pembungkus: opasitas leluhur memutus backdrop-filter visual berkaca.
            Visual dipasang ulang per langkah dan menganimasikan dirinya sendiri. */}
        <div key={`visual-${step.id}`} className="flex w-full justify-center">
          {step.visual}
        </div>
      </div>
    </div>
  );
}
