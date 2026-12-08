'use client';

import { useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { ColumnDef } from '@tanstack/react-table';
import { FilePlus as FilePlusRune } from 'runeicons-react/icons/FilePlus';
import { Trash2 as Trash2Rune } from 'runeicons-react/icons/Trash2';
import { Copy } from 'runeicons-react/icons/Copy';
import { ChartLine } from 'runeicons-react/icons/ChartLine';
import { Pencil } from 'runeicons-react/icons/Pencil';
import { Plus } from 'runeicons-react/icons/Plus';
import { Shell } from '../components/Shell';
import { EmptyState } from '../components/ui';
import { StateView, SuccessBanner } from '../components/StateView';
import { DataTable } from '../components/data-table';
import { BusyButton } from '../components/BusyButton';
import { Button as UiButton } from '../components/ui/button';
import { Badge as UiBadge } from '../components/ui/badge';
import { Card as UiCard, CardContent as UiCardContent, CardDescription as UiCardDescription, CardHeader as UiCardHeader, CardTitle as UiCardTitle } from '../components/ui/card';
import { Label as UiLabel } from '../components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { TooltipProvider } from '../components/ui/tooltip';
import { withIconClass } from '../components/rune-icon';
import { CreatorActionLink, CreatorBanner, CreatorCard, CreatorConfirmDialog, IconActionButton, IconActionLink } from './creator-ui';
import { useScreenState } from '../lib/state';
import { ROUTES } from '../lib/routes';
import { findSurvey, surveys, versionsFor } from '../lib/fixtures/surveys';
import { formatWIB } from '../lib/summary';
import { STATUS_LABEL } from '../lib/labels';
import { useToast } from '../components/Toast';
import type { SurveyScope } from '../lib/api';
import {
  canDuplicateAs,
  canManageAs,
  createSurvey,
  duplicateVersion,
  useStore,
  deleteDraftSurvey,
} from '../lib/store';

const STATUS_VARIANT = {
  draft: 'secondary',
  published: 'success',
  closed: 'warning',
  archived: 'outline',
} as const;

const CopyIcon = withIconClass(Copy);
const ChartLineIcon = withIconClass(ChartLine);
const PencilIcon = withIconClass(Pencil);
const PlusIcon = withIconClass(Plus);
const FilePlus = withIconClass(FilePlusRune);
const Trash2 = withIconClass(Trash2Rune);

export function inaccessibleSurveySubtitle(survey: unknown): string {
  return survey ? 'Akses hanya baca.' : 'Survei tidak ditemukan.';
}

export function MissingSurvey() {
  const { revision } = useStore();
  void revision;
  const pathname = usePathname() ?? '';
  const surveyId = pathname.match(/^\/creator\/surveys\/([^/]+)/)?.[1];
  const survey = surveyId ? findSurvey(surveyId) : undefined;
  if (survey) {
    return (
      <CreatorCard>
        <h2 className="text-h2 font-bold text-ink">Akses hanya baca</h2>
        <p className="mt-2 text-body text-ink-muted">Anda hanya memiliki akses baca ke survei ini.</p>
        <div className="mt-4"><CreatorActionLink to={ROUTES.creatorResults(survey.id)}>Buka hasil survei</CreatorActionLink></div>
      </CreatorCard>
    );
  }
  return (
    <CreatorCard>
      <h2 className="text-h2 font-bold text-ink">Survei tidak ditemukan</h2>
      <p className="mt-2 text-body text-ink-muted">Survei ini tidak ada dalam cakupan akun Anda.</p>
      <div className="mt-4"><CreatorActionLink to={ROUTES.creator}>Kembali ke daftar survei</CreatorActionLink></div>
    </CreatorCard>
  );
}

/* ---------------- Daftar survei ---------------- */

/** Draf dapat dihapus permanen hanya bila survei tidak pernah punya versi terbit. */
export function surveyNeverPublished(versionList: ReadonlyArray<{ published_at?: string | null }>): boolean {
  return versionList.every((version) => !version.published_at);
}

function ActionSlot() {
  return <span aria-hidden="true" className="size-11 shrink-0" />;
}

export function CreatorListPage() {
  const { state, link } = useScreenState('creator-list');
  const router = useRouter();
  const notify = useToast();
  const { revision, session } = useStore();
  void revision;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'aktif' | 'semua' | 'draft' | 'published' | 'closed' | 'archived'>('aktif');
  const [scopeChoice, setScopeChoice] = useState<SurveyScope | null>(null);
  const [busy, setBusy] = useState(false);
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const canCreate = session?.serverRole === 'creator';
  const scope: SurveyScope = scopeChoice ?? (session?.organizationId ? 'organization' : 'individual');
  const scopeHint =
    scope === 'organization'
      ? 'Lingkup organisasi: admin organisasi ikut mengelola dan melihat hasil.'
      : 'Lingkup individu: hanya Anda yang mengelola; admin organisasi tidak melihatnya.';
  const visible = surveys;
  const rows = visible.filter((s) => {
    if (filter === 'semua') return true;
    if (filter === 'aktif') return s.status !== 'archived';
    return s.status === filter;
  });
  const listEmptyMessage =
    filter === 'aktif' && visible.some((s) => s.status === 'archived') && rows.length === 0
      ? 'Semua survei disembunyikan sebagai arsip. Pilih filter Arsip untuk melihatnya.'
      : 'Tidak ada survei yang cocok.';
  const [deleteTarget, setDeleteTarget] = useState<(typeof visible)[number] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const listFocusRef = useRef<HTMLDivElement | null>(null);
  const hasSearchMatch = rows.some((s) => query.trim() === '' || s.title.toLowerCase().includes(query.trim().toLowerCase()));

  const anyManageable = rows.some((s) => canManageAs(session, s));
  const anyDeletable = rows.some((s) => canManageAs(session, s) && surveyNeverPublished(versionsFor(s.id)));
  const columns: ColumnDef<(typeof visible)[number]>[] = [
    {
      accessorKey: 'title',
      header: 'Judul',
      enableHiding: false,
      cell: ({ row }) => {
        const s = row.original;
        const canManage = canManageAs(session, s);
        return (
          <div className="flex min-w-56 flex-col gap-1 whitespace-normal wrap-anywhere">
            <span className="font-bold text-foreground">{s.title}</span>
            <span className="text-caption text-muted-foreground">
              {canCreate && !canManage ? 'Diberikan akses · ' : ''}
              {s.organization_id ? 'Lingkup organisasi' : 'Lingkup individu'}
            </span>
          </div>
        );
      },
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <UiBadge variant={STATUS_VARIANT[row.original.status]}>{STATUS_LABEL[row.original.status]}</UiBadge>,
    },
    {
      id: 'versions',
      accessorFn: (s) => versionsFor(s.id).length,
      header: 'Versi',
      cell: ({ row }) => `${versionsFor(row.original.id).length} versi`,
    },
    {
      accessorKey: 'updated_at',
      header: 'Diperbarui',
      cell: ({ row }) => formatWIB(row.original.updated_at),
    },
    {
      id: 'actions',
      header: 'Aksi',
      meta: { className: 'w-px text-center sticky right-0 z-10 border-l border-border bg-card sm:static sm:border-l-0' },
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => {
        const s = row.original;
        const canManage = canManageAs(session, s);
        const canDuplicate = canDuplicateAs(session, s);
        return (
          <div className="flex items-center justify-center gap-1">
            {canManage ? <IconActionLink to={link(ROUTES.creatorSusun(s.id))} label="Buka Susun" icon={PencilIcon} /> : anyManageable && <ActionSlot />}
            <IconActionLink to={link(ROUTES.creatorResults(s.id))} label="Lihat hasil" icon={ChartLineIcon} />
            {canDuplicate ? (
              <IconActionButton
                label="Salin survei"
                icon={CopyIcon}
                loading={duplicating === s.id}
                disabled={duplicating !== null || state === 'closed'}
                onClick={() => {
                  setDuplicating(s.id);
                  void duplicateVersion(s.id)
                    .then((newId) => {
                      notify('Survei disalin tanpa respons, undangan, atau izin khusus.');
                      router.push(link(ROUTES.creatorSusun(newId)));
                    })
                    .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Survei gagal disalin.', 'danger'))
                    .finally(() => setDuplicating(null));
                }}
              />
            ) : anyManageable && <ActionSlot />}
            {canManage && surveyNeverPublished(versionsFor(s.id)) ? (
              <IconActionButton
                label={`Hapus draf ${s.title}`}
                icon={Trash2}
                danger
                disabled={deleting || duplicating !== null}
                onClick={() => setDeleteTarget(s)}
              />
            ) : anyDeletable && <ActionSlot />}
          </div>
        );
      },
    },
  ];

  return (
    <Shell kind="creator" title="Daftar survei">
      <StateView
        routeId="creator-list"
        state={state}
        emptyTitle="Belum memiliki survei"
        emptyDetail="Buat draf pertama untuk mulai menyusun pertanyaan dan skala."
        emptyAction={<CreatorActionLink to={ROUTES.creatorSusun('s_demo1')}>Buka Susun</CreatorActionLink>}
        permissionDetail="Daftar survei milik creator lain tidak dapat dibaca."
      >
        <div className="flex flex-col gap-5">
          {state === 'success' && (
            <SuccessBanner title="Draf tersimpan">
              <CreatorActionLink to={ROUTES.creatorSusun('s_demo1')} variant="secondary">Buka Susun</CreatorActionLink>
            </SuccessBanner>
          )}
          {state === 'closed' && <CreatorBanner tone="warning" title="Ada versi yang ditutup">Survei dengan versi tertutup masih dapat dibaca riwayatnya.</CreatorBanner>}

          <UiCard className="@container/create-survey gap-0 overflow-hidden py-0">
            <UiCardHeader className="flex items-start gap-3 border-s-4 border-s-primary px-4 py-5 @md/create-survey:items-center @md/create-survey:px-6">
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <FilePlus aria-hidden="true" className="size-5" />
              </span>
              <div className="min-w-0 space-y-1.5">
                <UiCardTitle className="text-lg leading-tight">
                  <h2>Buat survei baru</h2>
                </UiCardTitle>
                <UiCardDescription>
                  Draf selalu dimulai sebagai versi baru sebelum dapat diterbitkan.
                </UiCardDescription>
              </div>
            </UiCardHeader>
            <UiCardContent className={`border-t border-border bg-muted/35 px-4 py-4 @md/create-survey:px-6 ${
              session?.organizationId
                ? 'grid min-w-0 gap-x-4 gap-y-2 @md/create-survey:grid-cols-[minmax(0,1fr)_auto] @md/create-survey:items-center @3xl/create-survey:grid-cols-[minmax(12rem,17rem)_minmax(0,1fr)_auto]'
                : 'flex justify-end'
            }`}>
              {session?.organizationId && (
                <>
                  <UiLabel htmlFor="new-survey-scope" className="@md/create-survey:col-start-1 @md/create-survey:row-start-1">
                    Lingkup
                  </UiLabel>
                  <Select value={scope} onValueChange={(value) => setScopeChoice(value as SurveyScope)}>
                    <SelectTrigger
                      id="new-survey-scope"
                      aria-describedby="new-survey-scope-hint"
                      className="min-w-0 bg-background @md/create-survey:col-start-1 @md/create-survey:row-start-2"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start" className="rounded-lg">
                      <SelectItem value="organization">Organisasi</SelectItem>
                      <SelectItem value="individual">Individu</SelectItem>
                    </SelectContent>
                  </Select>
                  <p
                    id="new-survey-scope-hint"
                    className="max-w-[46ch] text-sm leading-snug text-muted-foreground @md/create-survey:col-span-2 @md/create-survey:row-start-3 @3xl/create-survey:col-span-1 @3xl/create-survey:col-start-2 @3xl/create-survey:row-start-2 @3xl/create-survey:border-s @3xl/create-survey:border-border @3xl/create-survey:ps-4"
                  >
                    {scopeHint}
                  </p>
                </>
              )}
              <BusyButton
                className="w-full text-wrap @md/create-survey:col-start-2 @md/create-survey:row-start-2 @md/create-survey:w-auto @3xl/create-survey:col-start-3"
                disabled={busy || !canCreate || state === 'closed'}
                loading={busy}
                onClick={() => {
                  setBusy(true);
                  void createSurvey(scope)
                    .then((newId) => {
                      notify('Draf baru dibuat.');
                      router.push(link(ROUTES.creatorSusun(newId)));
                    })
                    .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Draf gagal dibuat.', 'danger'))
                    .finally(() => setBusy(false));
                }}
              >
                <PlusIcon aria-hidden="true" className="size-4" />
                {canCreate ? 'Buat draf baru' : 'Hanya creator dapat membuat survei'}
              </BusyButton>
            </UiCardContent>
          </UiCard>

          {rows.length === 0 ? (
            <EmptyState
              title={
                visible.length === 0
                  ? 'Belum memiliki survei'
                  : filter === 'aktif' && visible.every((s) => s.status === 'archived')
                    ? 'Semua survei tersembunyi sebagai arsip'
                    : 'Tidak ada survei pada status ini'
              }
            >
              {visible.length === 0
                ? 'Buat draf pertama untuk mulai menyusun pertanyaan dan skala.'
                : filter === 'aktif' && visible.every((s) => s.status === 'archived')
                  ? 'Pilih filter Arsip untuk melihatnya.'
                  : 'Ubah filter status untuk melihat survei lain.'}
            </EmptyState>
          ) : query.trim() !== '' && !hasSearchMatch ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/40 p-6">
              <p className="text-h3 font-bold text-foreground">Hasil pencarian kosong</p>
              <p className="mt-1 text-body-sm text-muted-foreground">Tidak ada survei yang cocok dengan “{query}”.</p>
              <UiButton type="button" variant="outline" className="mt-3" onClick={() => setQuery('')}>
                Hapus kata kunci
              </UiButton>
            </div>
          ) : (
            <TooltipProvider>
              <DataTable
                columns={columns}
                data={rows}
                caption="Daftar survei yang dapat Anda kelola atau baca"
                emptyMessage={listEmptyMessage}
                title="Survei"
                compact
                filter={query}
                onFilterChange={setQuery}
                filterPlaceholder="Cari judul…"
                filterText={(s) => s.title}
                toolbarExtra={(
                  <Select value={filter} onValueChange={(value) => setFilter(value as typeof filter)}>
                    <SelectTrigger aria-label="Filter status" className="h-11 w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="aktif">Aktif</SelectItem>
                      <SelectItem value="draft">Draf</SelectItem>
                      <SelectItem value="published">Terbit</SelectItem>
                      <SelectItem value="closed">Ditutup</SelectItem>
                      <SelectItem value="archived">Arsip</SelectItem>
                      <SelectItem value="semua">Semua</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </TooltipProvider>
          )}
          <div ref={listFocusRef} tabIndex={-1} aria-label="Daftar survei" className="outline-none" />
          <CreatorConfirmDialog
            open={deleteTarget !== null}
            tone="danger"
            busy={deleting}
            title={deleteTarget ? `Hapus draf “${deleteTarget.title}”?` : 'Hapus draf?'}
            detail="Draf dan semua pertanyaannya dihapus permanen dan tidak dapat dipulihkan."
            confirmLabel="Hapus draf"
            cancelLabel="Batal"
            onClose={() => setDeleteTarget(null)}
            onConfirm={() => {
              if (!deleteTarget) return;
              setDeleting(true);
              void deleteDraftSurvey(deleteTarget.id)
                .then(() => {
                  notify('Draf dihapus.');
                  setDeleteTarget(null);
                  window.setTimeout(() => listFocusRef.current?.focus(), 0);
                })
                .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Draf gagal dihapus.', 'danger'))
                .finally(() => setDeleting(false));
            }}
          />
        </div>
      </StateView>
    </Shell>
  );
}
