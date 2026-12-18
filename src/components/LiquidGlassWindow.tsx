'use client';

import LiquidGlass from 'liquid-glass-react';
import { useSyncExternalStore, type ReactNode } from 'react';

const subscribeNothing = () => () => {};

/* Jendela berbahan liquid glass (liquid-glass-react, MIT © rdev). Library membaca `navigator`
   saat render, jadi HTML server dan render pertama memakai kaca CSS; sesudah hidrasi library
   mengambil alih. Lapisan tepinya disusun ulang oleh `.lg-window` di globals.css agar menumpuk
   di atas jendela (bawaannya diposisikan untuk elemen fixed di tengah layar). Lebar jendela
   = lebar kontainer lewat `100cqw`, sehingga ukuran yang diukur library selalu tepat. */
export function LiquidGlassWindow({ children, radius = 20 }: { children: ReactNode; radius?: number }) {
  const client = useSyncExternalStore(subscribeNothing, () => true, () => false);

  if (!client) {
    return (
      <div
        className="relative overflow-hidden backdrop-blur-md backdrop-saturate-150 [box-shadow:0_12px_40px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.5)]"
        style={{ borderRadius: radius }}
      >
        {children}
      </div>
    );
  }

  return (
    <div className="lg-window relative [container-type:inline-size]">
      {/* Blur 4 + 0,25 x 32 = 12px dan saturasi 150%: sama dengan backdrop-blur-md + backdrop-saturate-150
          pada kartu kaca lain di landing (GlassCard) dan pada fallback CSS di atas. */}
      <LiquidGlass
        cornerRadius={radius}
        padding="0"
        elasticity={0}
        displacementScale={48}
        blurAmount={0.25}
        saturation={150}
        aberrationIntensity={1.5}
      >
        <div className="font-sans text-base leading-normal text-white" style={{ width: '100cqw' }}>
          {children}
        </div>
      </LiquidGlass>
    </div>
  );
}
