'use client';

import { lazy, Suspense, useEffect, useState } from 'react';
import {
  ChevronDown,
  Download,
  Inbox,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';

import { PageNote } from '@/components/common/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { AdminPage } from '@/features/mailbox/components/admin/admin-page';
import { DeleteMailboxDialog } from '@/features/mailbox/components/admin/delete-mailbox-dialog';
import { ExternalConnections } from '@/features/mailbox/components/admin/external-connections-admin';
import { RenameMailboxDialog } from '@/features/mailbox/components/admin/rename-mailbox-dialog';
import {
  MailPageHeader,
  OrganizationLostState,
  useMailOrganizationId,
} from '@/features/mailbox/components/mail-organization';
import { EmptyState, ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { useOrganizationPeople, useUserNames } from '@/features/mailbox/components/mailbox-people';
import {
  useExportMailboxes,
  useMailboxDirectory,
} from '@/features/mailbox/hooks/use-mailbox-admin';
import type {
  MailboxDirectoryEntry,
  MailboxDirectoryFilters,
  MailboxType,
} from '@/features/mailbox/types';
import { isOrganizationLost, resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

// The create, import, and members surfaces load when first opened, not with the table.
const CreateSharedMailboxDialog = lazy(async () => ({
  default: (await import('@/features/mailbox/components/admin/create-shared-mailbox-dialog'))
    .CreateSharedMailboxDialog,
}));
const ImportMailboxesDialog = lazy(async () => ({
  default: (await import('@/features/mailbox/components/admin/import-mailboxes-dialog'))
    .ImportMailboxesDialog,
}));
const MailboxMembersDrawer = lazy(async () => ({
  default: (await import('@/features/mailbox/components/admin/mailbox-members-drawer'))
    .MailboxMembersDrawer,
}));

/** How long typing pauses before the search runs. */
const SEARCH_DEBOUNCE_MS = 300;

type Dialog =
  | { kind: 'create' }
  | { kind: 'import' }
  | { kind: 'rename' | 'members' | 'delete'; mailbox: MailboxDirectoryEntry }
  | null;
type DialogKind = NonNullable<Dialog>['kind'];

/**
 * Every address the team owns: the 24-hour send total, a searchable, cursor-paged table, and
 * create, rename, members, delete, import, and export; then the outside accounts connected to the
 * team. Owners and admins only; the API remains the authority for every change.
 */
export function SharedMailboxesAdmin() {
  const t = useT('mailbox');
  return (
    <AdminPage title={t('admin.title')} description={t('admin.description')}>
      {() => (
        <>
          <Mailboxes />
          <ExternalConnections />
        </>
      )}
    </AdminPage>
  );
}

function useDebounced(value: string, delay: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

const ANY_TYPE = 'any';

function Mailboxes() {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const [search, setSearch] = useState('');
  const query = useDebounced(search.trim(), SEARCH_DEBOUNCE_MS);
  const [type, setType] = useState<MailboxType | null>(null);
  const people = useOrganizationPeople(organizationId, true);
  const nameOf = useUserNames(people.items);
  // Cursors of the pages before the current one; the first page has none.
  const [cursors, setCursors] = useState<string[]>([]);
  const [searched, setSearched] = useState(query);
  const [dialog, setDialog] = useState<Dialog>(null);
  // A lazy surface stays mounted once opened, so closing it keeps its exit animation.
  const [opened, setOpened] = useState<ReadonlySet<DialogKind>>(() => new Set());
  if (dialog && !opened.has(dialog.kind)) setOpened(new Set(opened).add(dialog.kind));
  const exportMailboxes = useExportMailboxes(organizationId);

  // A new search starts again at the first page.
  if (searched !== query) {
    setSearched(query);
    setCursors([]);
  }
  const filtering = query !== '' || type !== null;

  const filters: MailboxDirectoryFilters = {
    ...(type ? { type } : {}),
    ...(query === '' ? {} : { q: query }),
  };
  const cursor = cursors.at(-1);
  const directory = useMailboxDirectory(organizationId, filters, cursor);
  const meta = directory.data?.meta;
  const items = directory.data?.items ?? [];

  const runExport = async (exported: MailboxType) => {
    try {
      await exportMailboxes.mutateAsync(exported);
      toast.success(t('admin.exported'));
    } catch (failure) {
      toast.error(t(resolveMailboxErrorKey(failure)));
    }
  };

  if (isOrganizationLost(directory.error)) return <OrganizationLostState />;

  return (
    <>
      <MailPageHeader title={t('admin.title')} description={t('admin.description')}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              icon={<Download className="size-4" />}
              loading={exportMailboxes.isPending}
            >
              {t('admin.export')}
              <ChevronDown className="size-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void runExport('shared')}>
              {t('admin.exportShared')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void runExport('personal')}>
              {t('admin.exportPersonal')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          type="button"
          size="sm"
          variant="outline"
          icon={<Upload className="size-4" />}
          onClick={() => setDialog({ kind: 'import' })}
        >
          {t('admin.import')}
        </Button>
        <Button
          type="button"
          size="sm"
          icon={<Plus className="size-4" />}
          onClick={() => setDialog({ kind: 'create' })}
        >
          {t('admin.create')}
        </Button>
      </MailPageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label={t('admin.search')}
          placeholder={t('admin.search')}
          className="w-full sm:w-80"
          value={search}
          onChange={event => setSearch(event.target.value)}
        />
        <Select
          value={type ?? ANY_TYPE}
          onValueChange={next => {
            setType(next === ANY_TYPE ? null : (next as MailboxType));
            setCursors([]);
          }}
        >
          <SelectTrigger aria-label={t('admin.columns.type')} className="w-full sm:w-auto">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY_TYPE}>{t('admin.anyType')}</SelectItem>
            <SelectItem value="shared">{t('admin.types.shared')}</SelectItem>
            <SelectItem value="personal">{t('admin.types.personal')}</SelectItem>
          </SelectContent>
        </Select>
        <p
          className="text-[13px] text-text-muted tabular-nums sm:ml-auto"
          title={t('admin.quotaHint')}
        >
          {meta
            ? t('admin.quota', { sent: meta.sent_last_24h, limit: meta.daily_send_limit })
            : null}
        </p>
      </div>

      {directory.isPending ? (
        <Skeleton className="h-48 w-full" aria-hidden="true" />
      ) : directory.error || !directory.data ? (
        <ErrorAlert
          message={t(resolveMailboxErrorKey(directory.error))}
          retryLabel={t('actions.retry')}
          onRetry={() => void directory.refetch()}
        />
      ) : items.length === 0 && cursors.length === 0 ? (
        <EmptyState
          icon={<Inbox className="size-5" aria-hidden="true" />}
          title={filtering ? t('admin.noMatches') : t('admin.emptyTitle')}
          description={filtering ? undefined : t('admin.empty')}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('admin.columns.name')}</TableHead>
              <TableHead>{t('admin.columns.type')}</TableHead>
              <TableHead>{t('admin.columns.members')}</TableHead>
              <TableHead className="text-right">{t('admin.columns.sent')}</TableHead>
              <TableHead>
                <span className="sr-only">{t('admin.columns.actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(mailbox => (
              <MailboxRow
                key={mailbox.id}
                mailbox={mailbox}
                owner={mailbox.owner_user_id === null ? null : nameOf(mailbox.owner_user_id)}
                onAction={kind => setDialog({ kind, mailbox })}
              />
            ))}
          </TableBody>
        </Table>
      )}

      {/* One page needs no pager. */}
      {cursors.length > 0 || meta?.has_more ? (
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={cursors.length === 0}
            onClick={() => setCursors(previous => previous.slice(0, -1))}
          >
            {t('admin.previous')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!meta?.has_more || !meta.next_cursor || directory.isFetching}
            onClick={() => {
              const next = meta?.next_cursor;
              if (next) setCursors(previous => [...previous, next]);
            }}
          >
            {t('admin.next')}
          </Button>
        </div>
      ) : null}

      <PageNote>{t('admin.note')}</PageNote>

      {opened.has('create') ? (
        <Suspense fallback={null}>
          <CreateSharedMailboxDialog
            open={dialog?.kind === 'create'}
            onClose={() => setDialog(null)}
          />
        </Suspense>
      ) : null}
      {opened.has('import') ? (
        <Suspense fallback={null}>
          <ImportMailboxesDialog open={dialog?.kind === 'import'} onClose={() => setDialog(null)} />
        </Suspense>
      ) : null}
      {opened.has('members') ? (
        <Suspense fallback={null}>
          <MailboxMembersDrawer
            mailbox={dialog?.kind === 'members' ? dialog.mailbox : null}
            onClose={() => setDialog(null)}
          />
        </Suspense>
      ) : null}
      <RenameMailboxDialog
        mailbox={dialog?.kind === 'rename' ? dialog.mailbox : null}
        onClose={() => setDialog(null)}
      />
      <DeleteMailboxDialog
        mailbox={dialog?.kind === 'delete' ? dialog.mailbox : null}
        onClose={() => setDialog(null)}
        onDeleted={() => {
          // The page may now be empty; going back keeps the table useful.
          if (items.length === 1) setCursors(previous => previous.slice(0, -1));
        }}
      />
    </>
  );
}

function MailboxRow({
  mailbox,
  owner,
  onAction,
}: {
  mailbox: MailboxDirectoryEntry;
  /** The one person a personal mailbox belongs to. */
  owner: string | null;
  onAction: (kind: 'rename' | 'members' | 'delete') => void;
}) {
  const t = useT('mailbox');
  return (
    <TableRow>
      <TableCell>
        <p className="font-medium text-text-main">
          {mailbox.display_name === '' ? (
            <span className="font-normal text-text-muted">{t('admin.noName')}</span>
          ) : (
            mailbox.display_name
          )}
        </p>
        <p className="text-[13px] text-text-muted">{mailbox.address}</p>
      </TableCell>
      <TableCell className="text-text-subtle">{t(`admin.types.${mailbox.type}`)}</TableCell>
      <TableCell className="text-text-subtle">
        {mailbox.awaiting_handover ? (
          <Badge variant="warning">{t('admin.needsPerson')}</Badge>
        ) : mailbox.type === 'personal' ? (
          owner
        ) : (
          t('admin.memberCount', { count: mailbox.member_count })
        )}
      </TableCell>
      <TableCell className="text-right tabular-nums">{mailbox.sent_last_24h}</TableCell>
      <TableCell className="text-right">
        <div className="flex items-center justify-end gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            icon={<Pencil className="size-3.5" />}
            aria-label={t('admin.editNameOf', { address: mailbox.address })}
            onClick={() => onAction('rename')}
          >
            {t('admin.editName')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                isIcon
                noScale
                aria-label={t('admin.moreActions', { address: mailbox.address })}
                title={t('admin.moreActions', { address: mailbox.address })}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {mailbox.type === 'shared' ? (
                <DropdownMenuItem onSelect={() => onAction('members')}>
                  <Users />
                  {t('admin.manageMembers')}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem variant="destructive" onSelect={() => onAction('delete')}>
                <Trash2 />
                {t('admin.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </TableCell>
    </TableRow>
  );
}
