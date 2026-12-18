'use client';

/* Diadaptasi dari Motion Primitives `tilt` (MIT, © ibelick, motion-primitives.com).
   Perubahan: hanya aktif di pointer halus yang mendukung hover dan saat pengguna tidak
   memilih kurangi gerakan; di luar itu elemen diam tanpa transformasi. */
import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type MotionStyle,
  type SpringOptions,
} from 'motion/react';

const FINE_POINTER = '(hover: hover) and (pointer: fine)';

function subscribeFinePointer(onChange: () => void) {
  const query = window.matchMedia(FINE_POINTER);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export function Tilt({
  children,
  className,
  style,
  rotationFactor = 15,
  springOptions,
}: {
  children: ReactNode;
  className?: string;
  style?: MotionStyle;
  rotationFactor?: number;
  springOptions?: SpringOptions;
}) {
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
  const rotateX = useTransform(useSpring(y, springOptions), [-0.5, 0.5], [-rotationFactor, rotationFactor]);
  const rotateY = useTransform(useSpring(x, springOptions), [-0.5, 0.5], [rotationFactor, -rotationFactor]);
  const transform = useMotionTemplate`perspective(1000px) rotateX(${rotateX}deg) rotateY(${rotateY}deg)`;

  return (
    <motion.div
      ref={ref}
      className={className}
      style={{ transformStyle: 'preserve-3d', ...style, transform: active ? transform : undefined }}
      onMouseMove={
        active
          ? (event) => {
              const rect = ref.current?.getBoundingClientRect();
              if (!rect) return;
              x.set((event.clientX - rect.left) / rect.width - 0.5);
              y.set((event.clientY - rect.top) / rect.height - 0.5);
            }
          : undefined
      }
      onMouseLeave={
        active
          ? () => {
              x.set(0);
              y.set(0);
            }
          : undefined
      }
    >
      {children}
    </motion.div>
  );
}
