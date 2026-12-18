'use client';

/* Diadaptasi dari Motion Primitives `animated-number` (MIT, © ibelick, motion-primitives.com).
   Perubahan: komponen motion tidak dibuat ulang tiap render, angka diformat locale id-ID
   (sama di server dan klien), dan angka biasa dirender sampai frame animasi terbukti
   berjalan — di browser tertanam yang tidak menjalankan requestAnimationFrame atau saat
   pengguna memilih kurangi gerakan, nilai tetap selalu benar tanpa animasi. */
import { useEffect, useState } from 'react';
import { motion, useReducedMotion, useSpring, useTransform, type SpringOptions } from 'motion/react';
import { cn } from '@/lib/utils';

const format = (n: number) => Math.round(n).toLocaleString('id-ID');

export function AnimatedNumber({
  value,
  className,
  springOptions,
}: {
  value: number;
  className?: string;
  springOptions?: SpringOptions;
}) {
  const reduced = useReducedMotion();
  const [framesRun, setFramesRun] = useState(false);
  const spring = useSpring(value, springOptions);
  const display = useTransform(spring, format);
  const animate = framesRun && !reduced;

  useEffect(() => {
    const id = window.requestAnimationFrame(() => setFramesRun(true));
    return () => window.cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (animate) spring.set(value);
    else spring.jump(value);
  }, [animate, spring, value]);

  return animate ? (
    <motion.span className={cn('tabular-nums', className)}>{display}</motion.span>
  ) : (
    <span className={cn('tabular-nums', className)}>{format(value)}</span>
  );
}
