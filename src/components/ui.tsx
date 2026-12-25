'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, MouseEvent, ReactNode, Ref, TextareaHTMLAttributes } from 'react';
import Link from 'next/link';
import { cn } from '../lib/utils';
import { Eye } from 'runeicons-react/icons/Eye';
import { EyeOff } from 'runeicons-react/icons/EyeOff';
import { Check } from 'runeicons-react/icons/Check';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { StateLink } from '../lib/state';
import { allowNavigation, useNavigationGuard } from '../lib/navigation-guard';

/* ---------- Tipografi ---------- */

export function PageTitle({ children, kicker }: { children: ReactNode; kicker?: string }) {
  return (
    <div className="flex flex-col gap-1">
      {kicker && <p className="font-mono text-caption font-bold tracking-mono text-n600">{kicker}</p>}
      <h1 className="text-h1 font-bold text-ink">{children}</h1>
    </div>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-h3 font-bold text-ink">{children}</h2>;
}

export function Label({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  const className = 'font-mono text-caption font-bold tracking-mono text-n600';
  return htmlFor
    ? <label htmlFor={htmlFor} className={className}>{children}</label>
    : <p className={className}>{children}</p>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <p className="text-body-sm text-ink-muted">{children}</p>;
}

/* ---------- Surface ---------- */

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-lg border border-n200 bg-n0 p-4 sm:p-6 ${className}`}>{children}</div>;
}

export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-md border border-n200 bg-n100 p-4 ${className}`}>{children}</div>;
}

export function Divider() {
  return <hr className="border-0 border-t border-n200" />;
}

/* ---------- Badge status ---------- */

type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-n100 text-ink border-n400',
  info: 'bg-action-soft text-action border-action-subtle',
  success: 'bg-success-soft text-success border-success-soft',
  warning: 'bg-warning-soft text-ink border-warning-soft',
  danger: 'bg-danger-soft text-danger border-danger-soft',
};

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: BadgeTone }) {
  return (
    <span className={`inline-flex min-h-[24px] items-center rounded-sm border px-2 text-caption font-bold ${BADGE_TONES[tone]}`}>
      {children}
    </span>
  );
}

/* ---------- Banner notifikasi ---------- */

type BannerTone = 'info' | 'success' | 'warning' | 'danger' | 'neutral';

const BANNER_TONES: Record<BannerTone, string> = {
  info: 'bg-action-soft border-action-subtle',
  success: 'bg-success-soft border-success-soft',
  warning: 'bg-warning-soft border-warning-soft',
  danger: 'bg-danger-soft border-danger-soft',
  neutral: 'bg-n100 border-n200',
};

export function Banner({
  tone = 'info',
  title,
  children,
}: {
  tone?: BannerTone;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className={`rounded-md border p-4 ${BANNER_TONES[tone]}`} role="status">
      <p className="text-body font-bold text-ink">{title}</p>
      <div className="mt-1 text-body-sm text-ink">{children}</div>
    </div>
  );
}

/* ---------- Button ---------- */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonWeight = 'bold' | 'medium';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'border border-transparent bg-primary text-primary-foreground hover:bg-primary/90',
  secondary: 'border border-border bg-background text-action hover:bg-accent hover:text-action',
  ghost: 'border border-transparent bg-transparent text-n700 hover:bg-accent',
  danger: 'border border-transparent bg-destructive text-white hover:bg-destructive/90',
};

const BUTTON_WEIGHTS: Record<ButtonWeight, string> = {
  bold: 'font-bold',
  medium: 'font-medium',
};

const DISABLED = 'disabled:pointer-events-none disabled:opacity-50';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /** Weight 500 hanya untuk aksi yang disetujui owner (auth dan alur responden); bawaan tetap 700. */
  weight?: ButtonWeight;
  loading?: boolean;
  block?: boolean;
}

export function Button({
  variant = 'primary',
  weight = 'bold',
  loading = false,
  block = false,
  disabled,
  children,
  className = '',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={rest.type ?? 'button'}
      disabled={disabled || loading}
      aria-busy={loading}
      className={cn(
        'inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 whitespace-normal rounded-md px-5 py-2 text-center text-body outline-none transition-all duration-fast focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
        BUTTON_WEIGHTS[weight],
        BUTTON_VARIANTS[variant],
        DISABLED,
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
    />
  );
}

/* ---------- Link bertindak sebagai tombol ---------- */

export function ActionLink({
  to,
  children,
  variant = 'primary',
  weight = 'bold',
  disabled = false,
  disabledReason,
  block = false,
  className = '',
  onClick,
  ariaCurrent,
}: {
  to: string;
  children: ReactNode;
  variant?: ButtonVariant;
  /** Weight 500 hanya untuk aksi yang disetujui owner (auth dan alur responden); bawaan tetap 700. */
  weight?: ButtonWeight;
  disabled?: boolean;
  disabledReason?: string;
  block?: boolean;
  className?: string;
  onClick?: () => void;
  ariaCurrent?: 'page';
}) {
  const cls = cn(
    'inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 whitespace-normal rounded-md px-5 py-2 text-center text-body no-underline outline-none transition-all duration-fast focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
    BUTTON_WEIGHTS[weight],
    BUTTON_VARIANTS[variant],
    block && 'w-full',
    className,
  );
  if (disabled) {
    return (
      <span
        aria-disabled="true"
        title={disabledReason}
        className={cn(cls, 'pointer-events-none opacity-50')}
      >
        {children}
      </span>
    );
  }
  return (
    <StateLink to={to} className={cls} onClick={onClick} ariaCurrent={ariaCurrent}>
      {children}
    </StateLink>
  );
}

export function TextLink({ to, children, className = '' }: { to: string; children: ReactNode; className?: string }) {
  return (
    <StateLink to={to} className={cn('inline-flex min-h-[24px] items-center text-body-sm font-bold text-action underline decoration-1 underline-offset-4 hover:text-action-hover', className)}>
      {children}
    </StateLink>
  );
}

/** Tautan ke rute absolut yang tidak perlu membawa state (mis. ke halaman kebijakan). */
export function PlainLink({
  to,
  children,
  className = '',
  onClick,
}: {
  to: string;
  children: ReactNode;
  className?: string;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const guard = useNavigationGuard();
  return (
    <Link
      href={to}
      onClick={(event) => {
        if (!allowNavigation(event, guard)) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      className={cn('inline-flex min-h-[24px] items-center text-body-sm font-bold text-action underline decoration-1 underline-offset-4 hover:text-action-hover', className)}
    >
      {children}
    </Link>
  );
}

/* ---------- Form ---------- */

interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /** Kelas tambahan label; dipakai bila kontrol sudah dinamai oleh legend pertanyaan di sekitarnya. */
  labelClassName?: string;
  /** Galat diumumkan sebagai alert. Matikan bila formulir sudah memakai ErrorSummary agar tidak ada banyak alert serentak. */
  announceError?: boolean;
  /** Elemen kecil di ujung kanan baris label, mis. tautan "Lupa kata sandi?". */
  labelExtra?: ReactNode;
  children: (aria: { 'aria-describedby': string | undefined; 'aria-invalid': boolean; 'aria-required': true | undefined; id: string }) => ReactNode;
}

export function Field({ id, label, hint, error, required, labelClassName, announceError = true, labelExtra, children }: FieldProps) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(' ') || undefined;
  const labelEl = (
    <label htmlFor={id} className={cn('text-body-sm font-bold text-ink', labelClassName)}>
      {label}
      {required && <span className="text-danger"> *</span>}
      {required && <span className="sr-only"> (wajib)</span>}
    </label>
  );
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {labelExtra ? (
        <div className="flex items-center justify-between gap-3">
          {labelEl}
          {labelExtra}
        </div>
      ) : (
        labelEl
      )}
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': Boolean(error), 'aria-required': required || undefined })}
      {hint && <p id={`${id}-hint`} className="text-caption text-ink-muted">{hint}</p>}
      {error && <p id={`${id}-error`} role={announceError ? 'alert' : undefined} className="text-caption font-bold text-danger">{error}</p>}
    </div>
  );
}

/** Satu ringkasan galat per formulir: satu alert yang menerima fokus, tiap butir menautkan ke kontrolnya. */
export function ErrorSummary({
  title,
  errors,
  ref,
}: {
  title: string;
  errors: Array<{ id: string; message: string }>;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} tabIndex={-1} role="alert" className="rounded-md border border-danger-fill bg-danger-soft p-4">
      <p className="text-body font-bold text-danger">{title}</p>
      <ul className="mt-2 flex list-inside list-disc flex-col gap-1 text-body-sm text-ink">
        {errors.map((error) => (
          <li key={error.id}>
            <a
              href={`#${error.id}`}
              onClick={(event) => {
                event.preventDefault();
                document.getElementById(error.id)?.focus();
              }}
              className="text-ink underline decoration-1 underline-offset-4 hover:text-danger"
            >
              {error.message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <Input {...props} className={cn('min-h-[52px]', props.className)} />;
}

export function PasswordInput({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative flex items-center">
      <Input
        {...props}
        type={visible ? 'text' : 'password'}
        className={cn('min-h-[52px] pr-12', className)}
      />
      <button
        type="button"
        disabled={props.disabled}
        aria-label={visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
        aria-pressed={visible}
        onClick={() => setVisible((prev) => !prev)}
        className="absolute right-1 inline-flex size-11 cursor-pointer items-center justify-center rounded-md text-ink-muted outline-none transition-colors hover:text-ink focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
      >
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  );
}

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <Textarea {...props} className={cn('min-h-24', props.className)} />;
}

export function Checkbox({
  id,
  label,
  checked,
  onChange,
  disabled,
  invalid,
  describedBy,
}: {
  id: string;
  label: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}) {
  return (
    <label
      htmlFor={id}
      className={`flex min-h-11 items-center gap-3 ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={cn(
          'grid size-5 shrink-0 place-content-center rounded-[4px] border border-input transition-colors peer-focus-visible:border-ring peer-focus-visible:outline-3 peer-focus-visible:outline-solid peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring',
          checked && 'border-primary bg-primary text-primary-foreground',
          invalid && 'border-destructive',
        )}
      >
        {checked && <Check size={16} />}
      </span>
      <span className={`py-2.5 text-body-sm font-normal ${disabled ? 'text-muted-foreground' : 'text-ink'}`}>{label}</span>
    </label>
  );
}

/* ---------- State umum ---------- */

export function EmptyState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-n200 bg-n50 p-6">
      <p className="text-h3 font-bold text-ink">{title}</p>
      <div className="text-body-sm text-ink-muted">{children}</div>
      {action}
    </div>
  );
}

export function ErrorState({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-md border border-danger-fill bg-danger-soft p-4">
      <p className="text-body font-bold text-danger">{title}</p>
      <p className="text-body-sm text-ink">{detail}</p>
      {action}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  detail,
  confirmLabel = 'Hapus',
  cancelLabel = 'Batal',
  tone = 'danger',
  busy = false,
  onConfirm,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  detail: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  /** Isian tambahan di dalam dialog, mis. catatan keputusan. */
  children?: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const detailId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={detailId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
      className="m-auto max-h-[90dvh] w-[min(92vw,32rem)] overflow-y-auto overscroll-contain rounded-lg border border-n200 bg-n0 p-0 text-ink shadow-overlay backdrop:bg-[rgba(23,25,24,0.5)]"
    >
      <div className="p-5">
        <h2 id={titleId} className="text-h3 font-bold text-ink">{title}</h2>
        <p id={detailId} className="mt-2 text-body-sm text-ink-muted">{detail}</p>
        {children && <div className="mt-4">{children}</div>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>{cancelLabel}</Button>
          <Button variant={tone} onClick={onConfirm} loading={busy}>{confirmLabel}</Button>
        </div>
      </div>
    </dialog>
  );
}

export function LoadingState({ label = 'Memuat data contoh…', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div aria-busy="true" aria-live="polite" className="flex flex-col gap-3">
      <p className="text-body-sm text-ink-muted">{label}</p>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-12 animate-pulse rounded-md bg-n100 motion-reduce:animate-none" />
      ))}
    </div>
  );
}

export function PermissionDenied({ detail }: { detail: string }) {
  return (
    <Banner tone="danger" title="Akses ditolak">
      {detail} Peran super admin tidak otomatis memberi akses ke jawaban individual.
      <div className="mt-2"><PlainLink to="/admin/audit">Lihat log operasional</PlainLink></div>
    </Banner>
  );
}

export function BlockedNotice({ state, children }: { state: 'closed' | 'expired' | 'revoked' | 'conflict'; children?: ReactNode }) {
  const copy: Record<typeof state, { title: string; detail: string }> = {
    closed: {
      title: 'Versi ini sudah ditutup',
      detail: 'Pengiriman baru untuk versi ini tidak diterima. Riwayat tetap dapat dibaca sesuai retensi. Tombol kirim dinonaktifkan.',
    },
    expired: {
      title: 'Tautan sudah kedaluwarsa',
      detail: 'Masa berlaku tautan ini sudah habis. Minta tautan baru dari pembuat survei.',
    },
    revoked: {
      title: 'Undangan tidak berlaku lagi',
      detail: 'Undangan ini sudah dicabut. Minta undangan baru dari pembuat survei.',
    },
    conflict: {
      title: 'Jawaban sudah pernah dikirim',
      detail: 'Jawaban ini pernah dikirim dengan isi yang berbeda, jadi pengiriman kedua tidak diterima. Buka bukti pengiriman untuk melihat jawaban yang sudah tersimpan.',
    },
  };
  return (
    <Banner tone="danger" title={copy[state].title}>
      {copy[state].detail}
      {children}
    </Banner>
  );
}

/* ---------- Tabel ---------- */

/**
 * Petunjuk geser mengikuti fakta, bukan tebakan breakpoint: satu tabel bisa muat di lebar yang
 * membuat tabel lain menggeser (704px muat, 684px tidak), jadi lebar viewport tidak cukup.
 */
function useOverflowX<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => setOverflows(node.scrollWidth > node.clientWidth + 1);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, overflows] as const;
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  const minWidth = head.length >= 6
    ? 'min-w-[44rem]'
    : head.length >= 5
      ? 'min-w-[40rem]'
      : head.length >= 4
        ? 'min-w-[34rem]'
        : '';
  const [viewportRef, overflows] = useOverflowX<HTMLDivElement>();
  return (
    <div className="min-w-0">
      {overflows && <p className="mb-2 text-caption text-ink-muted">Geser tabel ke samping untuk melihat semua kolom.</p>}
      <div
        ref={minWidth ? viewportRef : undefined}
        className="-mx-4 overflow-x-auto overscroll-x-contain px-4 sm:mx-0 sm:px-0"
        tabIndex={minWidth ? 0 : undefined}
        role={minWidth ? 'region' : undefined}
        aria-label={minWidth ? 'Tabel data yang dapat digeser' : undefined}
        onKeyDown={minWidth ? (event) => {
          if (event.target !== event.currentTarget || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
          event.preventDefault();
          event.currentTarget.scrollLeft += event.key === 'ArrowRight' ? 80 : -80;
        } : undefined}
      >
        <table className={`w-full table-auto border-collapse text-left text-body-sm ${minWidth}`}>
          <thead>
            <tr className="border-b border-n200">
              {head.map((h) => (
                <th key={h} scope="col" className="break-words py-2 pe-2 font-bold text-ink-muted last:pe-0">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  );
}

export function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <td className={`border-b border-n100 py-3 pr-4 align-top text-ink ${className}`}>{children}</td>;
}

export function Th({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <th scope="row" className={`border-b border-n100 py-3 pr-4 text-left font-bold text-ink ${className}`}>{children}</th>;
}

/* ---------- Tautan kebijakan ---------- */

export function PolicyLinks({ className = '', privacyHref = '/privacy' }: { className?: string; privacyHref?: string }) {
  return (
    <p className={`flex flex-wrap items-center gap-x-4 text-body-sm text-ink-muted ${className}`}>
      <PlainLink to={privacyHref} className="min-h-[44px]">Kebijakan privasi</PlainLink>
      <PlainLink to="/terms" className="min-h-[44px]">Ketentuan layanan</PlainLink>
    </p>
  );
}

/**
 * UIX-08: kanal permintaan data yang dapat dipakai. Email menjadi `mailto:`, URL menjadi tautan biasa;
 * nilai lain (mis. nomor telepon) tetap teks supaya tidak menyesatkan pembaca layar.
 */
export function ContactChannel({ contact, empty = 'Belum ditetapkan pengendali.' }: { contact: string | null; empty?: string }) {
  const value = contact?.trim() ?? '';
  if (!value) return <span className="text-ink-muted">{empty}</span>;
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  const href = email ? `mailto:${value}` : /^https?:\/\//.test(value) ? value : null;
  if (!href) return <>{value}</>;
  return (
    <a href={href} className="break-words underline underline-offset-2 hover:text-ink">
      {value}
    </a>
  );
}

/** Daftar kode item ditampilkan dalam mono, motif identitas produk. */
export function Code({ children }: { children: ReactNode }) {
  return <span className="font-mono text-caption font-bold tracking-mono text-n700">{children}</span>;
}
