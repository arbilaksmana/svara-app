/**
 * Ikon lokal untuk konsep yang tidak tersedia di runeicons (set dasar 221 ikon):
 * Building, FileCheck, spinner Loader, dan elipsis MoreHorizontal.
 * Path diambil persis dari Lucide (lisensi ISC, https://lucide.dev/license) sehingga
 * spesifikasi visual identik dengan runeicons: viewBox 24x24, fill none,
 * stroke currentColor, strokeWidth 2, linecap/linejoin round.
 * Signature sengaja sama dengan IconProps runeicons ({size}) agar bisa dibungkus withIconClass.
 */

function Base({
  size = 24,
  children,
}: {
  size?: number;
  children: React.ReactNode;
}) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {children}
      </g>
    </svg>
  );
}

/** lucide building-complex (alias building-2). */
export function BuildingLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <path d="M10 12h4" />
      <path d="M10 8h4" />
      <path d="M14 21v-3a2 2 0 0 0-4 0v3" />
      <path d="M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2" />
      <path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" />
    </Base>
  );
}

/** lucide file-check-corner (alias file-check-2). */
export function FileCheckLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <path d="M10.5 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v6" />
      <path d="M14 2v5a1 1 0 0 0 1 1h5" />
      <path d="m14 20 2 2 4-4" />
    </Base>
  );
}

/** lucide loader-circle (alias loader-2) — busur spinner, diputar via animate-spin. */
export function LoaderLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </Base>
  );
}

/** lucide ellipsis (alias more-horizontal) — tiga titik, fill tetap none+stroke sesuai aslinya. */
export function MoreHorizontalLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="5" cy="12" r="1" />
    </Base>
  );
}
