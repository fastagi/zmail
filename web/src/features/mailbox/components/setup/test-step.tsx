'use client';

import { useId, useState } from 'react';
import { Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ROUTES } from '@/constants/routes';
import { useCurrentUser } from '@/features/auth/store/auth-store';
import { replyDraft } from '@/features/mailbox/components/compose-drafts';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { nativeSelectClassName } from '@/features/mailbox/components/mail-shared';
import { memberName } from '@/features/mailbox/components/mailbox-people';
import { useArrivalWatch } from '@/features/mailbox/hooks/use-arrival-watch';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import {
  useMailboxMembers,
  useMailMessage,
  useSendMailMessage,
} from '@/features/mailbox/hooks/use-mailbox';
import type { InboxItem, MailDomain, MailMessage, Mailbox } from '@/features/mailbox/types';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { isOnDomain } from '@/features/mailbox/utils/roster-csv';
import { useOrganizationMembers } from '@/features/organization/hooks/use-organizations';
import { useT } from '@/i18n';

import type { GoToStep } from './company-mail-setup';
import { CopyTextButton } from './copy-text-button';
import { AsideSection, SetupNote, StepScreen } from './setup-frame';

/** Screen 8: one real email in from outside, and one answer out. */
export default function TestStep({
  domain,
  mailboxes,
  go,
}: {
  domain: MailDomain;
  mailboxes: readonly Mailbox[];
  go: GoToStep;
}) {
  const t = useT('mailbox');
  const selectId = useId();
  // A shared mailbox first: several people answering it is the point.
  const usable = mailboxes
    .filter(mailbox => mailbox.access.view && mailbox.access.send)
    .sort((left, right) => Number(right.type === 'shared') - Number(left.type === 'shared'));
  const [chosen, setChosen] = useState<number | null>(null);
  const mailbox = usable.find(item => item.id === chosen) ?? usable[0];

  if (!mailbox) {
    return (
      <StepScreen
        title={t('setup.test.title')}
        description={t('setup.test.noMailbox', { domain: domain.name })}
        actions={
          <Button type="button" onClick={() => go('mailboxes')}>
            {t('setup.test.toMailboxes')}
          </Button>
        }
      />
    );
  }
  const picker =
    usable.length > 1 ? (
      <div className="space-y-1.5">
        <Label htmlFor={selectId}>{t('setup.test.mailbox')}</Label>
        <select
          id={selectId}
          className={`${nativeSelectClassName} w-full max-w-md`}
          value={mailbox.id}
          onChange={event => setChosen(Number(event.target.value))}
        >
          {usable.map(item => (
            <option key={item.id} value={item.id}>
              {item.address}
            </option>
          ))}
        </select>
      </div>
    ) : null;
  const Screen = domain.capability === 'send_only' ? SendOnly : ReceiveFirst;
  return <Screen key={mailbox.id} domain={domain} mailbox={mailbox} picker={picker} go={go} />;
}

interface ScreenProps {
  domain: MailDomain;
  mailbox: Mailbox;
  picker: React.ReactNode;
  go: GoToStep;
}

function ReceiveFirst({ domain, mailbox, picker, go }: ScreenProps) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const watch = useArrivalWatch(organizationId, mailbox.id, domain.name);
  if (watch.arrived) {
    return <Reply mailbox={mailbox} item={watch.arrived} go={go} />;
  }
  const stopped = watch.phase === 'stopped';
  return (
    <StepScreen
      title={t('setup.test.title')}
      description={t('setup.test.hint')}
      actions={
        <>
          {stopped ? (
            <Button type="button" onClick={watch.waitMore}>
              {t('setup.test.waitMore')}
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={() => go('done')}>
            {t('setup.test.later')}
          </Button>
        </>
      }
    >
      {picker}
      <section className="space-y-3 border-y border-border-main py-4">
        <h2 className="text-sm font-medium break-words">
          {t('setup.test.receive', { address: mailbox.address })}
        </h2>
        <p className="flex items-center gap-2 max-sm:justify-between">
          <span className="min-w-0 font-mono text-sm break-all">{mailbox.address}</span>
          <CopyTextButton
            value={mailbox.address}
            text={t('setup.records.copy')}
            copiedText={t('setup.records.copied')}
            label={t('setup.test.copyAddress', { address: mailbox.address })}
          />
        </p>
        {stopped ? null : (
          <p role="status" className="flex items-center gap-2 text-sm text-text-muted">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {t('setup.test.waiting')}
          </p>
        )}
      </section>
      <div aria-live="polite" className="empty:hidden">
        {stopped ? (
          <SetupNote tone="warning">{t('setup.test.timeout')}</SetupNote>
        ) : watch.phase === 'slow' ? (
          <SetupNote>{t('setup.test.waitingLong', { domain: domain.name })}</SetupNote>
        ) : null}
      </div>
      {watch.error ? (
        <p role="alert" className="text-sm text-error">
          {t(resolveMailboxErrorKey(watch.error))}
        </p>
      ) : null}
    </StepScreen>
  );
}

function Reply({ mailbox, item, go }: { mailbox: Mailbox; item: InboxItem; go: GoToStep }) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const fieldId = useId();
  const message = useMailMessage(organizationId, mailbox.id, item.id);
  const send = useSendMailMessage(organizationId, mailbox.id);
  const [body, setBody] = useState(() => t('setup.test.replyDraft', { address: mailbox.address }));
  const outcome = send.data;

  const submit = () => {
    if (!message.data || body.trim() === '' || send.isPending) return;
    const prefixSubject = (subject: string) => t('compose.replySubject', { subject });
    const draft = replyDraft(message.data, prefixSubject);
    send.mutate({
      to: [draft.to],
      subject: draft.subject.trim() || prefixSubject(t('setup.test.noSubject')),
      text: body.trim(),
      ...(draft.inReplyTo ? { in_reply_to: draft.inReplyTo } : {}),
    });
  };

  return (
    <StepScreen
      title={outcome ? t('setup.test.title') : t('setup.test.arrived')}
      actions={
        outcome && outcome.status !== 'failed' ? (
          <Button type="button" onClick={() => go('done')}>
            {t('setup.nav.continue')}
          </Button>
        ) : (
          <>
            <Button
              type="button"
              loading={send.isPending}
              disabled={!message.data || body.trim() === ''}
              onClick={submit}
            >
              {t('setup.test.send')}
            </Button>
            <Button type="button" variant="outline" onClick={() => go('done')}>
              {t('setup.test.later')}
            </Button>
          </>
        )
      }
      aside={<AskColleague mailbox={mailbox} messageId={item.id} />}
    >
      <section className="space-y-1 border-y border-border-main py-4 text-sm">
        <p className="text-[13px] break-words text-text-muted">
          {t('setup.test.from', { sender: item.from.name || item.from.address })}
        </p>
        <h2 className="font-medium break-words">{item.subject || t('setup.test.noSubject')}</h2>
        <p className="line-clamp-3 break-words text-text-muted">{item.snippet}</p>
      </section>
      {message.error ? (
        <SetupNote tone="warning" role="alert">
          <span className="flex flex-wrap items-center gap-2">
            {t('setup.test.messageFailed')}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void message.refetch()}
            >
              {t('actions.retry')}
            </Button>
          </span>
        </SetupNote>
      ) : null}
      {outcome && outcome.status !== 'failed' ? null : (
        <div className="space-y-1.5">
          <Label htmlFor={fieldId}>{t('setup.test.replyLabel')}</Label>
          <Textarea
            id={fieldId}
            rows={4}
            value={body}
            disabled={send.isPending}
            onChange={event => setBody(event.target.value)}
          />
        </div>
      )}
      <SendOutcome
        message={outcome}
        error={send.error}
        sentText={t('setup.test.sent', { address: mailbox.address })}
      />
    </StepScreen>
  );
}

/** Only mail that left counts as sent; queued mail says that it waits. */
function SendOutcome({
  message,
  error,
  sentText,
}: {
  message: MailMessage | undefined;
  error: unknown;
  sentText: string;
}) {
  const t = useT('mailbox');
  if (error || message?.status === 'failed') {
    return (
      <p role="alert" className="text-sm text-error">
        {error ? t(resolveMailboxErrorKey(error)) : t('setup.test.failed')}
      </p>
    );
  }
  if (!message) return null;
  return message.status === 'sent' ? (
    <SetupNote tone="success" role="status">
      {sentText}
    </SetupNote>
  ) : (
    <SetupNote role="status">{t('setup.test.queued')}</SetupNote>
  );
}

/** Names the colleagues who may answer from the mailbox, with a link to this conversation. */
function AskColleague({ mailbox, messageId }: { mailbox: Mailbox; messageId: number }) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const user = useCurrentUser();
  const access = useMailboxMembers(organizationId, mailbox.id, mailbox.type === 'shared');
  const people = useOrganizationMembers(organizationId);
  if (mailbox.type !== 'shared' || !access.data || !people.data) return null;
  const able = new Set(
    access.data.filter(member => member.permission !== 'view').map(member => member.user_id)
  );
  const names = people.data.items
    .filter(person => able.has(person.user_id) && String(person.user_id) !== user?.id)
    .map(memberName);
  const link = `${mailOrganizationHref(ROUTES.CONSOLE.MAILBOXES, organizationId)}&view=all&open=${messageId}`;
  return (
    <AsideSection title={t('setup.test.askTitle')}>
      <p className="text-[13px] leading-5 break-words text-text-muted">
        {names.length === 0
          ? t('setup.test.askNobody')
          : t('setup.test.askHint', { names: names.join(', ') })}
      </p>
      {names.length === 0 ? null : (
        <CopyTextButton
          value={new URL(link, window.location.origin).href}
          text={t('setup.test.copyLink')}
          copiedText={t('setup.test.linkCopied')}
        />
      )}
    </AsideSection>
  );
}

/** Before receiving moves here only sending can be tried, and the page says so. */
function SendOnly({ domain, mailbox, picker, go }: ScreenProps) {
  const t = useT('mailbox');
  const user = useCurrentUser();
  const fieldId = useId();
  const send = useSendMailMessage(useMailOrganizationId(), mailbox.id);
  const [to, setTo] = useState(() =>
    user && !isOnDomain(user.email, domain.name) ? user.email : ''
  );
  const [invalid, setInvalid] = useState(false);
  const done = send.data !== undefined && send.data.status !== 'failed';

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const address = to.trim();
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/u.test(address) || isOnDomain(address, domain.name)) {
      setInvalid(true);
      return;
    }
    send.mutate({
      to: [address],
      subject: t('setup.test.testSubject', { address: mailbox.address }),
      text: t('setup.test.testBody', { address: mailbox.address }),
    });
  };

  return (
    <StepScreen
      title={t('setup.test.sendOnlyTitle', { domain: domain.name })}
      description={t('setup.test.sendOnlyHint')}
      actions={
        done ? (
          <Button type="button" onClick={() => go('done')}>
            {t('setup.nav.continue')}
          </Button>
        ) : (
          <>
            <Button type="submit" form={`${fieldId}-form`} loading={send.isPending}>
              {t('setup.test.sendTest')}
            </Button>
            <Button type="button" variant="outline" onClick={() => go('done')}>
              {t('setup.test.later')}
            </Button>
          </>
        )
      }
    >
      {picker}
      <form id={`${fieldId}-form`} className="max-w-md space-y-1.5" noValidate onSubmit={submit}>
        <Label htmlFor={fieldId}>{t('setup.test.recipient')}</Label>
        <Input
          id={fieldId}
          type="email"
          value={to}
          disabled={send.isPending || done}
          error={invalid}
          errorText={
            invalid ? t('setup.test.recipientInvalid', { domain: domain.name }) : undefined
          }
          onChange={event => {
            setTo(event.target.value);
            setInvalid(false);
          }}
        />
        <p className="text-[13px] text-text-muted">
          {t('setup.test.recipientHint', { domain: domain.name })}
        </p>
      </form>
      <SendOutcome
        message={send.data}
        error={send.error}
        sentText={t('setup.test.testSent', { address: mailbox.address })}
      />
    </StepScreen>
  );
}
