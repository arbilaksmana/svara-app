import type { ReactNode } from 'react';
import type { RouteId } from '../lib/routes';
import type { StateCode } from '../lib/state';
import { useScreenState } from '../lib/state';
import {
  ActionLink,
  BlockedNotice,
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PermissionDenied,

} from './ui';

/**
 * Menangani state generik yang perlakuannya sama di semua layar.
 * State default, validation, no-answers, dan success diteruskan ke children
 * agar tiap halaman bisa menampilkan perlakuan spesifiknya.
 */
export function StateView({
  routeId,
  state,
  children,
  emptyTitle = 'Belum ada data',
  emptyDetail,
  emptyAction,
  permissionDetail = 'Akun ini tidak memiliki izin untuk objek yang diminta.',
  conflictTo,
  errorTitle,
  errorDetail,
  blockedHelp,
}: {
  routeId: RouteId;
  state: StateCode;
  children: ReactNode;
  emptyTitle?: string;
  emptyDetail?: ReactNode;
  emptyAction?: ReactNode;
  permissionDetail?: string;
  conflictTo?: string;
  errorTitle?: string;
  errorDetail?: string;
  /** Bantuan tambahan pada pemberitahuan tertutup, kedaluwarsa, atau dicabut, mis. kontak pengelola. */
  blockedHelp?: ReactNode;
}) {
  const { setState } = useScreenState(routeId);


  switch (state) {
    case 'loading':
      return <LoadingState />;

    case 'error':
      return (
        <ErrorState
          title={errorTitle ?? 'Data tidak dapat dimuat'}
          detail={errorDetail ?? 'Terjadi gangguan saat memuat data. Tidak ada data lama yang ditampilkan.'}
          action={
            <Button variant="secondary" onClick={() => setState('default')}>
              Muat ulang tampilan
            </Button>
          }
        />
      );

    case 'permission-denied':
      return <PermissionDenied detail={permissionDetail} />;

    case 'closed':
    case 'expired':
    case 'revoked':
      return <div className="flex flex-col gap-4"><BlockedNotice state={state}>{blockedHelp}</BlockedNotice>{children}</div>;

    case 'conflict':
      return (
        <div className="flex flex-col gap-4">
          <BlockedNotice state="conflict" />
          {children}
          {conflictTo && (
            <ActionLink to={conflictTo} variant="secondary">
              Pulihkan bukti yang sama
            </ActionLink>
          )}
        </div>
      );

    case 'empty':
      return (
        <EmptyState title={emptyTitle} action={emptyAction}>
          {emptyDetail ?? 'Belum ada entri. Gunakan tautan yang tersedia untuk memulai.'}
        </EmptyState>
      );

    case 'search-empty':
      return (
        <EmptyState
          title="Hasil pencarian kosong"
          action={
            <Button variant="secondary" onClick={() => setState('default')}>
              Hapus filter
            </Button>
          }
        >
          Tidak ada survei yang cocok dengan kata kunci. Ubah kata kunci atau hapus filter untuk melihat semua entri.
        </EmptyState>
      );

    case 'default':
    case 'validation':
    case 'no-answers':
    case 'success':
    default:
      return <>{children}</>;
  }
}

export function SuccessBanner({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="status" className="mb-4 rounded-md border border-success-soft bg-success-soft p-4">
      <p className="text-body font-bold text-success">{title}</p>
      <div className="mt-1 text-body-sm text-ink">{children}</div>
    </div>
  );
}

export function ValidationSummary({ items }: { items: string[] }) {
  return (
    <div role="alert" className="mb-4 rounded-md border border-danger-fill bg-danger-soft p-4">
      <p className="text-body font-bold text-danger">Perlu diperbaiki sebelum melanjutkan</p>
      <ul className="mt-2 flex list-inside list-disc flex-col gap-1 text-body-sm text-ink">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
      <p className="mt-2 text-caption text-ink-muted">Simpan draf untuk mempertahankan perubahan; meninggalkan halaman tanpa menyimpan akan membuang perubahan.</p>
    </div>
  );
}


