'use client';

/* Node dan warna diagram alur berbasis Magic UI Animated Beam, dipakai bersama oleh landing
   (Persetujuan) dan halaman integrasi supaya kedua diagram sebahasa. */
import type { ComponentType, RefObject } from 'react';

import { BrandMark } from './Brand';

export const BEAM_COLORS = {
  pathColor: '#919191',
  pathOpacity: 0.35,
  gradientStartColor: '#0064d2',
  gradientStopColor: '#5baaff',
  duration: 3,
  ease: 'easeInOut',
} as const;

export function FlowNode({
  nodeRef,
  Icon,
  label,
  caption,
  blocked = false,
  hub = false,
  chain = false,
}: {
  nodeRef: RefObject<HTMLSpanElement | null>;
  Icon?: ComponentType<{ className?: string }>;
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
