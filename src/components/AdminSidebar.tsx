'use client';

import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ClipboardList } from 'runeicons-react/icons/ClipboardList';
import { FileText } from 'runeicons-react/icons/FileText';
import { Inbox } from 'runeicons-react/icons/Inbox';
import { LayoutGrid } from 'runeicons-react/icons/LayoutGrid';
import { Lock } from 'runeicons-react/icons/Lock';
import { Link2 } from 'runeicons-react/icons/Link2';
import { LogOut } from 'runeicons-react/icons/LogOut';
import { Shield } from 'runeicons-react/icons/Shield';
import { Trash2 } from 'runeicons-react/icons/Trash2';
import { Users } from 'runeicons-react/icons/Users';
import { ChevronDown } from 'runeicons-react/icons/ChevronDown';
import { withIconClass, type ClassIcon } from './rune-icon';
import { BuildingLocal, FileCheckLocal } from './icons-local';

const LayoutDashboard = withIconClass(LayoutGrid);
const UsersIcon = withIconClass(Users);
const FileTextIcon = withIconClass(FileText);
const Link2Icon = withIconClass(Link2);
const InboxIcon = withIconClass(Inbox);
const Building2 = withIconClass(BuildingLocal);
const FileCheck2 = withIconClass(FileCheckLocal);
const ClipboardListIcon = withIconClass(ClipboardList);
const ChevronsUpDown = withIconClass(ChevronDown);
const KeyRound = withIconClass(Lock);
const LogOutIcon = withIconClass(LogOut);
const ShieldIcon = withIconClass(Shield);
const Trash2Icon = withIconClass(Trash2);
import { BrandMark } from './Brand';
import { PolicyLinks } from './ui';
import { useToast } from './Toast';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { DeleteAccountDialog } from './DeleteAccountDialog';
import { ROUTES } from '../lib/routes';
import { ORG_PENDING_EVENT, type OrgPendingCounts } from '../lib/api';
import { activeNavTo, type NavEntry } from '../lib/nav';
import { allowNavigation, confirmIfDirty, useNavigationGuard } from '../lib/navigation-guard';
import { loadOrgPendingCounts, signOut, useStore } from '../lib/store';
import { Avatar, AvatarFallback } from './ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Separator } from './ui/separator';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from './ui/sidebar';

/**
 * Sidebar shadcn untuk ruang kerja super admin, admin organisasi, dan kreator.
 * Di layar kecil sidebar dibuka sebagai drawer.
 */

export type WorkspaceNavGroup = { label: string; items: Array<NavEntry & { icon: ClassIcon; badgeKey?: keyof OrgPendingCounts }> };

/** Grup legal dipakai ketiga ruang kerja agar dokumen tidak kembali ke chrome publik saat sudah masuk. */
function legalNavGroup(privacyHref: string): WorkspaceNavGroup {
  return {
    label: 'Informasi legal',
    items: [
      { to: privacyHref, label: 'Kebijakan privasi', icon: ShieldIcon },
      { to: ROUTES.terms, label: 'Ketentuan layanan', icon: FileTextIcon },
    ],
  };
}

const ADMIN_NAV_GROUPS: WorkspaceNavGroup[] = [
  {
    label: 'Platform',
    items: [{ to: ROUTES.admin, label: 'Ringkasan', icon: LayoutDashboard }],
  },
  {
    label: 'Operasional',
    items: [
      { to: ROUTES.adminAccounts, label: 'Akun & izin', icon: UsersIcon },
      { to: ROUTES.adminAudit, label: 'Log audit', icon: FileTextIcon },
      { to: ROUTES.adminIntegration, label: 'Integrasi', icon: Link2Icon },
      { to: ROUTES.adminRequests, label: 'Permintaan data', icon: InboxIcon },
    ],
  },
  legalNavGroup(ROUTES.privacy),
];

/** Navigasi ruang organisasi untuk org_admin: ringkasan, pengaturan, bukti pendukung, dan daftar survei. */
export const ORG_NAV_GROUPS: WorkspaceNavGroup[] = [
  {
    label: 'Organisasi',
    items: [
      { to: ROUTES.adminOrgSummary, label: 'Ringkasan', icon: LayoutDashboard },
      { to: ROUTES.adminOrg, label: 'Organisasi', icon: Building2 },
      { to: ROUTES.adminOrgMembers, label: 'Anggota', icon: UsersIcon },
      { to: ROUTES.adminOrgEvidence, label: 'Bukti pendukung', icon: FileCheck2, badgeKey: 'evidencePending' },
      { to: ROUTES.adminOrgDataRequests, label: 'Permintaan data', icon: InboxIcon, badgeKey: 'dataRequestsPending' },
    ],
  },
  {
    label: 'Survei',
    items: [{ to: ROUTES.creatorOrg, label: 'Daftar survei', icon: ClipboardListIcon, aliases: [`${ROUTES.creator}/surveys`] }],
  },
];

const CREATOR_NAV_GROUPS: WorkspaceNavGroup[] = [
  {
    label: 'Survei',
    items: [{ to: ROUTES.creator, label: 'Daftar survei', icon: ClipboardListIcon }],
  },
];

function NavMenu({ pathname, groups, label, badges }: { pathname: string; groups: WorkspaceNavGroup[]; label: string; badges?: Partial<OrgPendingCounts> }) {
  const guard = useNavigationGuard();
  const activeTo = activeNavTo(groups.flatMap((group) => group.items), pathname);
  return (
    <nav aria-label={label} className="flex flex-col gap-2">
      {groups.map((group) => (
        <SidebarGroup key={group.label}>
          <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {group.items.map((item) => {
                const active = item.to === activeTo;
                const badgeCount = item.badgeKey ? badges?.[item.badgeKey] ?? 0 : 0;
                return (
                  <SidebarMenuItem key={item.to}>
                    <SidebarMenuButton
                      asChild
                      isActive={active}
                      tooltip={item.label}
                      className={`${active ? 'font-semibold' : ''} ${badgeCount > 0 ? 'pr-8' : ''}`.trim() || undefined}
                    >
                      <Link
                        href={item.to}
                        aria-current={active ? 'page' : undefined}
                        onClick={(event) => {
                          if (!allowNavigation(event, guard)) event.preventDefault();
                        }}
                      >
                        <item.icon className="size-4" aria-hidden="true" />
                        {item.label}
                      </Link>
                    </SidebarMenuButton>
                    {badgeCount > 0 && (
                      <SidebarMenuBadge
                        className="bg-amber-100 font-bold text-amber-900 dark:bg-amber-500/15 dark:text-amber-400"
                      >
                        {badgeCount}<span className="sr-only"> menunggu</span>
                      </SidebarMenuBadge>
                    )}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ))}
    </nav>
  );
}

function NavUser() {
  const router = useRouter();
  const notify = useToast();
  const { session } = useStore();
  const guard = useNavigationGuard();
  const [passwordDialog, setPasswordDialog] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(false);
  if (!session) return null;
  // Super admin tidak memiliki penghapusan akun mandiri; server juga menolaknya.
  const canDeleteAccount = session.role !== 'admin';

  const initials = session.name
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg">
              <span className="sr-only">Menu akun </span>
              <Avatar aria-hidden="true" className="size-8 rounded-lg">
                <AvatarFallback className="rounded-lg">{initials}</AvatarFallback>
              </Avatar>
              <span className="grid flex-1 text-start text-sm leading-tight">
                <span className="truncate font-medium">{session.name}</span>{' '}
                <span className="truncate text-xs text-muted-foreground">{session.email}</span>
              </span>
              <ChevronsUpDown className="ms-auto size-4" aria-hidden="true" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="w-64">
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-1 py-1.5 text-start text-sm">
                <Avatar className="size-8 rounded-lg">
                  <AvatarFallback className="rounded-lg">{initials}</AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-start text-sm leading-tight">
                  <span className="truncate font-medium">{session.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{session.email}</span>
                </div>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setPasswordDialog(true)}>
              <KeyRound className="size-4" aria-hidden="true" />
              Ganti kata sandi
            </DropdownMenuItem>
            {canDeleteAccount && (
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleteDialog(true)}>
                <Trash2Icon className="size-4" aria-hidden="true" />
                Hapus akun
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                if (!confirmIfDirty(guard)) return;
                void signOut().finally(() => {
                  notify('Anda telah keluar.');
                  router.push(ROUTES.home);
                });
              }}
            >
              <LogOutIcon className="size-4" aria-hidden="true" />
              Keluar
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ChangePasswordDialog open={passwordDialog} onClose={() => setPasswordDialog(false)} />
        {canDeleteAccount && <DeleteAccountDialog open={deleteDialog} onClose={() => setDeleteDialog(false)} />}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function Wordmark({ label, homeTo }: { label: string; homeTo: string }) {
  const guard = useNavigationGuard();
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton asChild size="lg" className="data-[slot=sidebar-menu-button]:p-1.5!">
          <Link
            href={homeTo}
            onClick={(event) => {
              if (!allowNavigation(event, guard)) event.preventDefault();
            }}
          >
            <BrandMark className="size-8 shrink-0" />
            <span className="grid flex-1 text-start text-base leading-tight">
              <span className="truncate font-semibold">Svara</span>{' '}
              <span className="truncate text-xs text-muted-foreground">{label}</span>
            </span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function crumbFor(groups: WorkspaceNavGroup[], pathname: string, fallback: string): string {
  const items = groups.flatMap((group) => group.items);
  const entry = items.find((item) => item.to === activeNavTo(items, pathname));
  return entry?.label ?? fallback;
}

export function AdminShell({
  pathname,
  title,
  subtitle,
  hideHeading,
  mainRef,
  navGroups = ADMIN_NAV_GROUPS,
  navBadges,
  navLabel = 'Navigasi admin',
  brandLabel = 'Super admin',
  homeTo = ROUTES.admin,
  crumbFallback = 'Admin',
  bottomInset = false,
  privacyHref,
  children,
}: {
  pathname: string;
  title: string;
  subtitle?: string;
  hideHeading?: boolean;
  mainRef: RefObject<HTMLElement | null>;
  /** Grup navigasi sidebar; bawaan menu super admin. */
  navGroups?: WorkspaceNavGroup[];
  navBadges?: Partial<OrgPendingCounts>;
  navLabel?: string;
  brandLabel?: string;
  homeTo?: string;
  crumbFallback?: string;
  bottomInset?: boolean;
  /** URL privasi untuk tautan legal, termasuk konteks organisasi bila tersedia. */
  privacyHref?: string;
  children: ReactNode;
}) {
  const pageLabel = crumbFor(navGroups, pathname, crumbFallback);

  return (
    <SidebarProvider
      style={
        {
          '--sidebar-width': 'calc(var(--spacing) * 72)',
          '--header-height': 'calc(var(--spacing) * 12)',
        } as CSSProperties
      }
      className="bg-background text-foreground"
    >
      <a
        href="#konten-utama"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-[60] focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        Lewati ke konten utama
      </a>

      <Sidebar variant="inset" collapsible="offcanvas">
        <aside aria-label="Menu samping" className="flex min-h-0 w-full flex-1 flex-col">
          <SidebarHeader>
            <Wordmark label={brandLabel} homeTo={homeTo} />
          </SidebarHeader>
          <SidebarContent>
            <NavMenu pathname={pathname} groups={navGroups} label={navLabel} badges={navBadges} />
          </SidebarContent>
          <SidebarFooter>
            <NavUser />
          </SidebarFooter>
        </aside>
      </Sidebar>

      <SidebarInset>
        <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b">
          <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6">
            <SidebarTrigger className="-ms-1" />
            <Separator orientation="vertical" className="mx-2 data-[orientation=vertical]:h-4" />
            {hideHeading ? (
              <p className="min-w-0 truncate text-base font-medium wrap-anywhere">{pageLabel}</p>
            ) : (
              <h1 className="min-w-0 truncate text-base font-medium wrap-anywhere">{title}</h1>
            )}
          </div>
        </header>

        <main id="konten-utama" ref={mainRef} tabIndex={-1} className={`flex-1 focus:outline-none ${bottomInset ? 'pb-24 lg:pb-0' : ''}`}>
          <div className="@container/main flex flex-1 flex-col gap-2">
            <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6 px-4 lg:px-6">
              {!hideHeading && subtitle && (
                <p className="max-w-[70ch] text-sm text-muted-foreground">{subtitle}</p>
              )}
              {children}
            </div>
          </div>
        </main>
        {privacyHref ? (
          <footer className="border-t border-border">
            <div className="px-4 py-4 lg:px-6">
              <PolicyLinks privacyHref={privacyHref} />
            </div>
          </footer>
        ) : null}
      </SidebarInset>
    </SidebarProvider>
  );
}

type AdminShellProps = Parameters<typeof AdminShell>[0];

export function CreatorShell({ privacyHref = ROUTES.privacy, ...props }: AdminShellProps) {
  return (
    <AdminShell
      {...props}
      navGroups={[...CREATOR_NAV_GROUPS, legalNavGroup(privacyHref)]}
      navLabel="Navigasi pembuat survei"
      brandLabel="Pembuat survei"
      homeTo={ROUTES.creator}
      crumbFallback="Survei"
    />
  );
}

export function OrgAdminShell(props: AdminShellProps) {
  const { orgPendingCounts } = useStore();

  useEffect(() => {
    void loadOrgPendingCounts();
  }, [props.pathname]);

  useEffect(() => {
    const listener = () => {
      void loadOrgPendingCounts();
    };
    window.addEventListener(ORG_PENDING_EVENT, listener);
    return () => window.removeEventListener(ORG_PENDING_EVENT, listener);
  }, []);

  return (
    <AdminShell
      {...props}
      navGroups={[...ORG_NAV_GROUPS, legalNavGroup(props.privacyHref ?? ROUTES.privacy)]}
      navBadges={orgPendingCounts ?? undefined}
      navLabel="Navigasi organisasi"
      brandLabel="Admin organisasi"
      homeTo={ROUTES.adminOrg}
      crumbFallback="Organisasi"
    />
  );
}

