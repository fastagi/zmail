'use client';

import { useState, type ReactNode } from 'react';
import { useLocale } from 'next-intl';
import { AlertCircle, MoreHorizontal, RefreshCw, UserMinus } from 'lucide-react';
import { toast } from 'sonner';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import { useIsMobile } from '@/hooks/use-mobile';
import { MemberFeatureToggles } from '@/features/organization/components/member-feature-toggles';
import { RoleBadge } from '@/features/organization/components/role-badge';
import {
  useOrganizationMembers,
  useRemoveOrganizationMember,
  useUpdateOrganizationMember,
  useUpdateOrganizationMemberFeatures,
} from '@/features/organization/hooks/use-organizations';
import type {
  OrganizationContext,
  OrganizationInvitationRole,
  OrganizationMember,
} from '@/features/organization/types';
import { formatOrganizationDate } from '@/features/organization/utils/format-organization-date';
import { resolveOrganizationErrorKey } from '@/features/organization/utils/organization-error';
import { useT } from '@/i18n';

export function OrganizationMembers({
  context,
  memberMailboxes,
}: {
  context: OrganizationContext;
  /** The mailboxes a member has to themselves, when the mailbox feature is on. */
  memberMailboxes?: (member: OrganizationMember) => ReactNode;
}) {
  const t = useT('organization');
  const common = useT('common');
  const locale = useLocale();
  const query = useOrganizationMembers(context.organization_id);
  const roleMutation = useUpdateOrganizationMember(context.organization_id);
  const isMobile = useIsMobile();
  const roleControl = (member: OrganizationMember) =>
    canChangeRole(context, member) ? (
      <Select
        value={member.role}
        disabled={roleMutation.isPending && roleMutation.variables?.memberId === member.id}
        onValueChange={role => {
          roleMutation.reset();
          roleMutation.mutate(
            {
              memberId: member.id,
              input: { role: role as OrganizationInvitationRole },
            },
            {
              onSuccess: () => toast.success(t('roleUpdateSuccess')),
            }
          );
        }}
      >
        <SelectTrigger size="sm" aria-label={`${t('changeRole')}: ${member.username}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="member">{t('roles.member')}</SelectItem>
          <SelectItem value="admin">{t('roles.admin')}</SelectItem>
        </SelectContent>
      </Select>
    ) : (
      <RoleBadge role={member.role} />
    );
  const featureMutation = useUpdateOrganizationMemberFeatures(context.organization_id);
  const removeMutation = useRemoveOrganizationMember(context.organization_id);
  const [removing, setRemoving] = useState<OrganizationMember>();

  const closeRemoval = () => {
    setRemoving(undefined);
    removeMutation.reset();
  };
  const confirmRemoval = () => {
    if (!removing) return;
    removeMutation.mutate(removing.id, {
      onSuccess: () => {
        toast.success(t('removeMemberSuccess'));
        closeRemoval();
      },
    });
  };

  return (
    <section className="space-y-4" aria-label={t('membersTitle')}>
      {roleMutation.error ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" className="size-4" />
          <AlertDescription>{t(resolveOrganizationErrorKey(roleMutation.error))}</AlertDescription>
        </Alert>
      ) : null}
      {query.isPending ? <MemberTableSkeleton /> : null}
      {query.error ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" className="size-4" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{t(resolveOrganizationErrorKey(query.error))}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              icon={<RefreshCw className="size-3.5" />}
              onClick={() => query.refetch()}
            >
              {t('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {query.data?.items.length === 0 ? (
        <div className="border border-dashed border-border-main px-4 py-10 text-center text-sm text-text-muted">
          {t('noMembers')}
        </div>
      ) : null}
      {query.data && query.data.items.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('member')}</TableHead>
              {isMobile ? null : <TableHead>{t('role')}</TableHead>}
              {memberMailboxes && !isMobile ? (
                <TableHead>{t('team.ownMailboxes')}</TableHead>
              ) : null}
              <TableHead className="hidden sm:table-cell">{t('featuresColumn')}</TableHead>
              <TableHead className="hidden 2xl:table-cell">{t('joinedAt')}</TableHead>
              <TableHead className="w-14 text-right">
                <span className="sr-only">{t('actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.data.items.map(member => (
              <TableRow key={member.id}>
                <TableCell>
                  <div className="flex min-w-40 items-center gap-3 sm:min-w-52">
                    <Avatar>
                      {member.avatar ? (
                        <AvatarImage src={member.avatar} alt={member.nickname || member.username} />
                      ) : null}
                      <AvatarFallback className="text-xs font-medium">
                        {memberInitials(member)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">
                          {member.nickname || member.username}
                        </span>
                        {member.id === context.membership_id ? (
                          <span className="text-xs text-muted-foreground">{t('you')}</span>
                        ) : null}
                      </div>
                      {isGeneratedUsername(member.username) ? null : (
                        <p className="truncate text-xs text-muted-foreground">@{member.username}</p>
                      )}
                      {isMobile ? memberMailboxes?.(member) : null}
                    </div>
                  </div>
                  {isMobile ? <div className="mt-2">{roleControl(member)}</div> : null}
                  <MemberFeatureToggles
                    context={context}
                    member={member}
                    mutation={featureMutation}
                    className="mt-2 sm:hidden"
                  />
                </TableCell>
                {isMobile ? null : <TableCell>{roleControl(member)}</TableCell>}
                {memberMailboxes && !isMobile ? (
                  <TableCell className="max-w-60">{memberMailboxes(member)}</TableCell>
                ) : null}
                <TableCell className="hidden sm:table-cell">
                  <MemberFeatureToggles
                    context={context}
                    member={member}
                    mutation={featureMutation}
                    className="min-w-56"
                  />
                </TableCell>
                <TableCell className="hidden text-sm text-muted-foreground 2xl:table-cell">
                  {formatOrganizationDate(member.joined_at, locale)}
                </TableCell>
                <TableCell className="text-right">
                  {canRemove(context, member) ? (
                    <MemberActions member={member} onRemove={() => setRemoving(member)} />
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}

      <RemoveMemberDialog
        member={removing}
        error={removeMutation.error}
        loading={removeMutation.isPending}
        onClose={closeRemoval}
        onConfirm={confirmRemoval}
        commonCancel={common('cancel')}
      />
    </section>
  );
}

function MemberActions({ member, onRemove }: { member: OrganizationMember; onRemove: () => void }) {
  const t = useT('organization');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          isIcon
          noScale
          title={t('actions')}
          aria-label={`${t('actions')}: ${member.username}`}
        >
          <MoreHorizontal className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem variant="destructive" onSelect={onRemove}>
          <UserMinus />
          {t('removeMember')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RemoveMemberDialog({
  member,
  commonCancel,
  error,
  loading,
  onClose,
  onConfirm,
}: {
  member?: OrganizationMember;
  commonCancel: string;
  error: unknown;
  loading: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const t = useT('organization');
  return (
    <Dialog
      open={Boolean(member)}
      onOpenChange={open => {
        if (!open && !loading) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('removeMemberTitle')}</DialogTitle>
          <DialogDescription>{t('removeMemberDescription')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{t(resolveOrganizationErrorKey(error))}</AlertDescription>
            </Alert>
          ) : null}
          <p className="text-sm font-medium">{member?.nickname || member?.username}</p>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={loading}>
              {commonCancel}
            </Button>
          </DialogClose>
          <Button type="button" variant="destructive" loading={loading} onClick={onConfirm}>
            {t('removeMember')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Owners remove anyone but themselves; admins remove members. Leaving is a team setting. */
function canRemove(context: OrganizationContext, member: OrganizationMember): boolean {
  if (member.id === context.membership_id) return false;
  return (
    (context.role === 'owner' && member.role !== 'owner') ||
    (context.role === 'admin' && member.role === 'member')
  );
}

function canChangeRole(context: OrganizationContext, member: OrganizationMember): boolean {
  return context.role === 'owner' && member.id !== context.membership_id && member.role !== 'owner';
}

function memberInitials(member: OrganizationMember): string {
  const name = member.nickname || member.username;
  return Array.from(name).slice(0, 2).join('').toUpperCase();
}

function MemberTableSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}

// Accounts created without a chosen username get a generated one such as user_0b9c…; showing it
// tells a colleague nothing.
function isGeneratedUsername(username: string): boolean {
  return /^user_[0-9a-f]{16,}$/u.test(username);
}
