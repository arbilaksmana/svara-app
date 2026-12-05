'use client';

/* Diadaptasi dari Motion Primitives `magnetic` (MIT, © ibelick, motion-primitives.com).
   Perubahan: hanya aktif di pointer halus yang mendukung hover dan saat pengguna tidak memilih
   kurangi gerakan; pegas dibuat lebih teredam; elemen dibungkus inline-block agar tata letak
   tombol tidak berubah. */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring, type SpringOptions } from 'motion/react';

const FINE_POINTER = '(hover: hover) and (pointer: fine)';
const SPRING_CONFIG: SpringOptions = { stiffness: 180, damping: 18, mass: 0.4 };

function subscribeFinePointer(onChange: () => void) {
  const query = window.matchMedia(FINE_POINTER);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export function Magnetic({
  children,
  intensity = 0.3,
  range = 80,
  springOptions = SPRING_CONFIG,
}: {
  children: ReactNode;
  intensity?: number;
  range?: number;
  springOptions?: SpringOptions;
}) {
  const [hovered, setHovered] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const finePointer = useSyncExternalStore(
    subscribeFinePointer,
    () => window.matchMedia(FINE_POINTER).matches,
    () => false,
  );
  const active = finePointer && !reduced;

  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const springX = useSpring(x, springOptions);
  const springY = useSpring(y, springOptions);

  useEffect(() => {
    if (!active) return;
    const onMove = (e: MouseEvent) => {
      const rect = ref.current?.getBoundingClientRect();
      if (!rect) return;
      const dx = e.clientX - (rect.left + rect.width / 2);
      const dy = e.clientY - (rect.top + rect.height / 2);
      const distance = Math.hypot(dx, dy);
      if (hovered && distance <= range) {
        const scale = 1 - distance / range;
        x.set(dx * intensity * scale);
        y.set(dy * intensity * scale);
      } else {
        x.set(0);
        y.set(0);
      }
    };
    document.addEventListener('mousemove', onMove);
    return () => document.removeEventListener('mousemove', onMove);
  }, [active, hovered, intensity, range, x, y]);

  return (
    <motion.div
      ref={ref}
      className="inline-block"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        x.set(0);
        y.set(0);
      }}
      style={active ? { x: springX, y: springY } : undefined}
    >
      {children}
    </motion.div>
  );
}
