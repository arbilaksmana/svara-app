'use client';

/* Diadaptasi dari Motion Primitives `text-effect` (MIT, © ibelick, motion-primitives.com),
   preset `fade-in-blur` per kata. Perubahan: animasi memakai CSS (tw-animate-css), bukan
   motion, karena requestAnimationFrame tidak selalu berjalan di browser tertanam dan teks
   tidak boleh tertahan tersembunyi. Teks tampil utuh di HTML awal; animasi hanya disiapkan
   bila elemen masih di bawah layar saat dimuat dan pengguna tidak memilih kurangi gerakan,
   lalu diputar saat elemen masuk layar (dicek dari event scroll). */
import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

type Phase = 'static' | 'armed' | 'play';

export function TextEffect({
  children,
  className,
  delay = 0,
  stagger = 0.06,
}: {
  children: string;
  className?: string;
  delay?: number;
  stagger?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [phase, setPhase] = useState<Phase>('static');

  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const threshold = () => window.innerHeight * 0.85;
    if (el.getBoundingClientRect().top < threshold()) return;
    setPhase('armed');
    const onScroll = () => {
      if (el.getBoundingClientRect().top < threshold()) {
        setPhase('play');
        window.removeEventListener('scroll', onScroll);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const words = children.split(/(\s+)/);
  let index = 0;
  return (
    <span ref={ref} className={className}>
      {words.map((word, i) => {
        if (/^\s+$/.test(word)) return word;
        const order = index++;
        return (
          <span
            key={i}
            className={cn(
              'inline-block',
              phase === 'armed' && 'opacity-0',
              phase === 'play' && 'animate-in fade-in blur-in-6 slide-in-from-bottom-2 duration-500 fill-mode-both',
            )}
            style={phase === 'play' ? { animationDelay: `${delay + order * stagger}s` } : undefined}
          >
            {word}
          </span>
        );
      })}
    </span>
  );
}
