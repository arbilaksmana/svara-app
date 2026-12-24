"use client";

import { useRef, useState, type ReactNode } from "react";
import { Spinner } from "../../components/ui";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Skeleton } from "../../components/ui/skeleton";
import { StateLink } from "../../lib/state";
import { cn } from "../../lib/utils";
import { formatCount } from "../../lib/summary";
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import { Button as DashButton } from "../../components/ui/button";
import { StaleDataWarning } from "../../components/StaleDataWarning";
import { Plus } from "runeicons-react/icons/Plus";
import { Users } from "runeicons-react/icons/Users";
import { UserMinus } from "runeicons-react/icons/UserMinus";
import { withIconClass } from "../../components/rune-icon";
import { loadBootstrap, useStore, type AdminData } from "../../lib/store";

export const PlusIcon = withIconClass(Plus);
export const AccountsIcon = withIconClass(Users);
export const SuspendedAccountsIcon = withIconClass(UserMinus);

/**
 * Dialog modal bawaan browser: fokus terperangkap, Esc menutup, dan latar
 * `backdrop:` dari `showModal` — tanpa dependensi baru.
 */
export function FormDialog({
  open,
  title,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** Tombol aksi admin: varian lama dipetakan ke varian Button shadcn; `loading` = spinner + aria-busy. */
export function BusyButton({
  variant = "primary",
  loading = false,
  block = false,
  disabled,
  className,
  children,
  ...rest
}: Omit<React.ComponentProps<typeof DashButton>, "variant" | "children"> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  loading?: boolean;
  block?: boolean;
  children?: ReactNode;
}) {
  const mapped = variant === "primary" ? "default" : variant === "danger" ? "destructive" : variant;
  return (
    <DashButton
      {...rest}
      variant={mapped}
      disabled={disabled ?? loading}
      aria-busy={loading || undefined}
      className={cn(block && "w-full", className)}
    >
      {loading && <Spinner />}
      {children}
    </DashButton>
  );
}

/** Placeholder muat: Skeleton shadcn, tetap aria-busy + aria-live untuk pembaca layar. */
export function LoadingState({ label = "Memuat data contoh…", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div aria-busy="true" aria-live="polite" className="flex flex-col gap-3">
      <p className="text-body-sm text-ink-muted">{label}</p>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full rounded-md" />
      ))}
    </div>
  );
}

/** Galat layar: Alert shadcn varian danger. */
export function ErrorState({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return (
    <Alert variant="destructive" className="flex flex-col items-start gap-3">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="text-body-sm">
        <p>{detail}</p>
        {action}
      </AlertDescription>
    </Alert>
  );
}

/** Inisial dua huruf untuk avatar daftar akun. */
export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join("") || "?"
  );
}

/**
 * Kartu KPI: label, angka besar, dan ikon penanda (pola SectionCards block dashboard-01).
 * `to` membuat seluruh kartu menjadi tautan; tanpa `to` kartu tetap statis seperti sebelumnya.
 */
export function StatCard({
  label,
  value,
  icon,
  to,
  action,
}: {
  label: string;
  value: number;
  icon: ReactNode;
  to?: string;
  /** Kendali tambahan di bagian bawah kartu, mis. tombol "Lihat daftar" untuk kartu statistik. */
  action?: ReactNode;
}) {
  const card = (
    <Card className={`@container/card h-full ${to ? "transition-shadow hover:shadow-md" : ""}`}>
      <CardHeader className="@max-[220px]/card:gap-x-0 @max-[220px]/card:px-4">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
          {formatCount(value)}
        </CardTitle>
        <CardAction stack={false} className="@max-[220px]/card:hidden">
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground"
          >
            {icon}
          </span>
        </CardAction>
      </CardHeader>
      {action ? <CardFooter className="mt-auto pt-0 @max-[220px]/card:px-4">{action}</CardFooter> : null}
    </Card>
  );
  if (!to) return card;
  return (
    <StateLink
      to={to}
      className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      {card}
    </StateLink>
  );
}

/**
 * Akun, grant, organisasi, log audit, dan event integrasi hanya berasal dari bootstrap server. Sebelum
 * bootstrap berhasil layar menampilkan keadaan memuat; bila gagal, galat dengan "Coba lagi". Fixture klien
 * tidak pernah dirender, dan kontrol aksi baru ada setelah data server tersedia.
 */
export function AdminDataGate({
  subject,
  children,
}: {
  subject: string;
  children: (data: AdminData) => ReactNode;
}) {
  const { admin, error } = useStore();
  if (admin) return <><StaleDataWarning />{children(admin)}</>;
  if (error) {
    return (
      <ErrorState
        title={`${subject} gagal dimuat`}
        detail={`${error} Tidak ada data yang ditampilkan sampai data berhasil dimuat.`}
        action={
          <BusyButton variant="secondary" onClick={() => void loadBootstrap()}>
            Coba lagi
          </BusyButton>
        }
      />
    );
  }
  return <LoadingState label={`Memuat ${subject.toLowerCase()}…`} rows={4} />;
}

/** Kendali halaman ringkas untuk daftar kartu (sejajar dengan pagination DataTable). */
export function PaginationControls({
  pageIndex,
  pageCount,
  onPageIndexChange,
  label,
}: {
  pageIndex: number;
  pageCount: number;
  onPageIndexChange: (index: number) => void;
  label: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
      <p className="text-caption tabular-nums text-muted-foreground" aria-live="polite">
        {label}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <DashButton
          variant="outline"
          size="sm"
          onClick={() => onPageIndexChange(pageIndex - 1)}
          disabled={pageIndex === 0}
        >
          Sebelumnya
        </DashButton>
        <DashButton
          variant="outline"
          size="sm"
          onClick={() => onPageIndexChange(pageIndex + 1)}
          disabled={pageIndex >= pageCount - 1}
        >
          Berikutnya
        </DashButton>
      </div>
    </div>
  );
}

const CARD_PAGE_SIZE = 10;

/**
 * Daftar kartu ponsel berhalaman, pasangan tabel desktop. `resetKey` berisi pencarian dan filter:
 * mengubahnya mengembalikan daftar ke halaman pertama.
 */
export function PagedCards<T>({
  items,
  resetKey = "",
  label,
  empty,
  children,
}: {
  items: T[];
  resetKey?: string;
  label: string;
  empty?: ReactNode;
  children: (item: T) => ReactNode;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const [position, setPosition] = useState({ key: resetKey, index: 0 });
  const pageCount = Math.max(1, Math.ceil(items.length / CARD_PAGE_SIZE));
  // Data dapat menyusut setelah aksi, jadi halaman tidak boleh melewati halaman terakhir.
  const page = position.key === resetKey ? Math.min(position.index, pageCount - 1) : 0;
  const start = page * CARD_PAGE_SIZE;
  const rows = items.slice(start, start + CARD_PAGE_SIZE);

  function goTo(index: number) {
    setPosition({ key: resetKey, index });
    listRef.current?.focus({ preventScroll: true });
    listRef.current?.scrollIntoView({ block: "start" });
  }

  return (
    <div className="flex flex-col gap-3 lg:hidden">
      <ul ref={listRef} tabIndex={-1} aria-label={label} className="flex scroll-mt-4 flex-col gap-3 outline-none">
        {rows.map(children)}
        {items.length === 0 ? empty : null}
      </ul>
      {pageCount > 1 && (
        <PaginationControls
          pageIndex={page}
          pageCount={pageCount}
          onPageIndexChange={goTo}
          label={`${formatCount(start + 1)}–${formatCount(start + rows.length)} dari ${formatCount(items.length)}`}
        />
      )}
    </div>
  );
}

/** Satu sel profil organisasi: label kecil di atas nilai. */
export function ProfileField({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-body-sm text-foreground">{children}</dd>
    </div>
  );
}
