/**
 * Ikon lokal untuk konsep yang tidak tersedia di runeicons (set dasar 221 ikon):
 * Building, FileCheck, spinner Loader, elipsis MoreHorizontal, serta Circle, ListChecks,
 * ListOrdered, dan TextCursorInput untuk editor survei, serta Upload, DoorOpen, dan Ticket untuk alur responden.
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

/** lucide circle. */
export function CircleLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <circle cx="12" cy="12" r="10" />
    </Base>
  );
}

/** lucide list-checks. */
export function ListChecksLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <path d="M13 5h8" />
      <path d="M13 12h8" />
      <path d="M13 19h8" />
      <path d="m3 17 2 2 4-4" />
      <path d="m3 7 2 2 4-4" />
    </Base>
  );
}

/** lucide list-ordered. */
export function ListOrderedLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <path d="M11 5h10" />
      <path d="M11 12h10" />
      <path d="M11 19h10" />
      <path d="M4 4h1v5" />
      <path d="M4 9h2" />
      <path d="M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02" />
    </Base>
  );
}

/** lucide text-cursor-input. */
export function TextCursorInputLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <path d="M12 20h-1a2 2 0 0 1-2-2 2 2 0 0 1-2 2H6" />
      <path d="M13 8h7a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-7" />
      <path d="M5 16H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h1" />
      <path d="M6 4h1a2 2 0 0 1 2 2 2 2 0 0 1 2-2h1" />
      <path d="M9 6v12" />
    </Base>
  );
}

/** lucide upload. */
export function UploadLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <path d="M12 3v12" />
      <path d="m17 8-5-5-5 5" />
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    </Base>
  );
}

/** lucide door-open. */
export function DoorOpenLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <path d="M10 21H2" />
      <path d="M10 3H7a2 2 0 0 0-2 2v16" />
      <path d="M14 12h.01" />
      <path d="M19 21V5a2 2 0 0 0-1.675-1.974l-6.163-1.013A1 1 0 0 0 10 3v18a1 1 0 0 0 1.124.992z" />
      <path d="M22 21h-3" />
    </Base>
  );
}

/** lucide ticket. */
export function TicketLocal({ size = 24 }: { size?: number }) {
  return (
    <Base size={size}>
      <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z" />
      <path d="M13 5v2" />
      <path d="M13 17v2" />
      <path d="M13 11v2" />
    </Base>
  );
}

/** Logo Google "G" resmi (4 warna), untuk tombol masuk/daftar dengan Google. */
export function GoogleLogo({ size = 18 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
    </svg>
  );
}
