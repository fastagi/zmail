'use client';

import { CircleCheck, UserRound } from 'lucide-react';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import {
  useSaveThreadAssignment,
  useThreadAssignment,
} from '@/features/mailbox/hooks/use-thread-assignment';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useOrganizationMembers } from '@/features/organization';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const unassigned = 'none';

/**
 * Who works a shared mailbox's conversation and whether it is done, so two members do not answer
 * the same mail. Members who may send change it; everyone who reads the thread sees it.
 */
export function ThreadAssignment({
  mailboxId,
  threadId,
  canSend,
}: {
  mailboxId: number;
  threadId: number;
  canSend: boolean;
}) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const query = useThreadAssignment(organizationId, mailboxId, threadId);
  const save = useSaveThreadAssignment(organizationId, mailboxId, threadId);
  const members = useOrganizationMembers(organizationId, query.isSuccess);
  const assignment = query.data;
  if (!assignment) return null;

  const names = new Map(
    (members.data?.items ?? []).map(member => [
      member.user_id,
      member.nickname?.trim() || member.username,
    ])
  );
  const nameOf = (userId: number) => names.get(userId) ?? t('assignment.member', { id: userId });
  const closed = assignment.status === 'closed';
  const options = assignment.assignable_user_ids;
  const current = assignment.assignee_user_id;
  const busy = save.isPending;

  return (
    <div
      role="group"
      aria-label={t('assignment.label')}
      // After the mailbox label the group draws its own leading dot, so none dangles while loading.
      className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-text-muted [&:not(:first-child)]:before:text-[#C9C9CE] [&:not(:first-child)]:before:content-['·'] dark:[&:not(:first-child)]:before:text-white/25"
    >
      {/* Status, assignee and the one action read as a line of text, separated by dots. */}
      <span className="inline-flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className={cn('size-1.5 rounded-full', closed ? 'bg-success' : 'bg-brand')}
        />
        {t(closed ? 'assignment.closed' : 'assignment.open')}
      </span>
      <MetaDot />
      <Select
        value={current === null ? unassigned : String(current)}
        disabled={!canSend || busy}
        onValueChange={value =>
          save.mutate({
            assignee_user_id: value === unassigned ? null : Number(value),
            status: assignment.status,
          })
        }
      >
        <SelectTrigger
          size="sm"
          variant="ghost"
          aria-label={t('assignment.assignee')}
          className="-mx-1 h-6 min-w-0 gap-1 rounded-md px-1 text-[12.5px] text-text-muted hover:text-text-main data-[size=sm]:h-6 [&_svg]:size-3"
        >
          <UserRound aria-hidden="true" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={unassigned}>{t('assignment.unassigned')}</SelectItem>
          {current !== null && !options.includes(current) ? (
            <SelectItem value={String(current)}>{nameOf(current)}</SelectItem>
          ) : null}
          {options.map(userId => (
            <SelectItem key={userId} value={String(userId)}>
              {nameOf(userId)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {canSend ? (
        <>
          <MetaDot />
          <button
            type="button"
            disabled={busy}
            className="-mx-1 inline-flex h-6 items-center gap-1 rounded-md px-1 font-medium text-text-subtle transition-colors focus-ring hover:bg-nav-hover hover:text-text-main disabled:opacity-50"
            onClick={() =>
              save.mutate({ assignee_user_id: current, status: closed ? 'open' : 'closed' })
            }
          >
            {closed ? null : <CircleCheck className="size-3.5" aria-hidden="true" />}
            {t(closed ? 'assignment.reopen' : 'assignment.close')}
          </button>
        </>
      ) : null}
      {save.isError ? (
        <p role="alert" className="w-full text-error">
          {t(resolveMailboxErrorKey(save.error))}
        </p>
      ) : null}
    </div>
  );
}

/** The separator between the items of the line under the subject. */
function MetaDot() {
  return (
    <span aria-hidden="true" className="text-[#C9C9CE] dark:text-white/25">
      ·
    </span>
  );
}
