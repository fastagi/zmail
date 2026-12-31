'use client';

import { useId, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/features/auth/store/auth-store';
import { needsAttention } from '@/features/mailbox/components/admin/roster-import-helpers';
import { ConfirmDialog } from '@/features/mailbox/components/confirm-dialog';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { useLeaveGuard } from '@/features/mailbox/hooks/use-leave-guard';
import { isSettled, useSetupMailboxes } from '@/features/mailbox/hooks/use-setup-mailboxes';
import { MEMBER_IMPORT_MAX_ROWS } from '@/features/mailbox/schemas';
import type { MailDomain, Mailbox } from '@/features/mailbox/types';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { readPastedRoster } from '@/features/mailbox/utils/roster-csv';
import { rosterIssues, sharedNames } from '@/features/mailbox/utils/setup-roster';
import { useT } from '@/i18n';

import type { GoToStep } from './company-mail-setup';
import { RosterRows, type RosterEdit } from './roster-rows';
import { AsideSection, CheckLine, SetupNote, StepScreen } from './setup-frame';

const SUGGESTED = ['support', 'sales', 'hello'] as const;

const localPart = (mailbox: Mailbox) => mailbox.address.toLowerCase().split('@')[0] ?? '';

/**
 * Screen 5: who gets an address. The pasted list is checked by the API first and created only by
 * the button that says how many mailboxes and invitations it makes. It lives in this page alone.
 */
export default function MailboxesStep({
  domain,
  existing,
  go,
}: {
  domain: MailDomain;
  existing: readonly Mailbox[];
  go: GoToStep;
}) {
  const t = useT('mailbox');
  const user = useCurrentUser();
  const work = useSetupMailboxes(useMailOrganizationId(), domain.name);
  const ids = useId();
  // The mailboxes that were here before; new ones of this visit stay in the form as they are.
  const [taken] = useState(() => new Set(existing.map(localPart)));
  const [text, setText] = useState('');
  const [edits, setEdits] = useState<Record<string, RosterEdit>>({});
  const [ticked, setTicked] = useState<readonly string[]>(() =>
    taken.size === 0 ? ['support'] : []
  );
  const [other, setOther] = useState('');
  // Each row as the API last saw it; a changed one needs another look.
  const [seen, setSeen] = useState<Record<string, string>>({});
  const [partial, setPartial] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [allListed, setAllListed] = useState(false);
  // After the switch, mail to an address nobody listed bounces; no service can list them for us.
  const unconfirmed = domain.capability === 'send_only' && !allListed;

  const read = useMemo(() => readPastedRoster(text, domain.name), [text, domain.name]);
  const rows = read.ok ? read.rows.map(row => ({ ...row, ...edits[row.key] })) : [];
  const issues = rosterIssues(rows, domain.name);
  const open = rows.filter(row => !isSettled(work.results[row.key]));
  const results = Object.fromEntries(
    rows.flatMap(row => {
      const result = work.results[row.key];
      const current = isSettled(result) || seen[row.key] === JSON.stringify(row);
      return result && current ? [[row.key, result]] : [];
    })
  );
  const isChecked = open.every(row => results[row.key] !== undefined);
  const toFix = rows.filter((row, index) => {
    const result = results[row.key];
    return !isSettled(result) && issues[index] !== null;
  }).length;
  const refused = open.filter(row => {
    const result = results[row.key];
    return result !== undefined && needsAttention(result);
  }).length;
  // After a real run the same rows may be sent again: some refusals pass by themselves.
  const blocked = toFix > 0 || (refused > 0 && !partial);
  const shared = sharedNames(ticked, other, new Set([...taken, ...work.created]));
  const invites = open.filter(
    row => row.email.trim().toLowerCase() !== user?.email.toLowerCase()
  ).length;
  const tooMany = !read.ok && read.error === 'too_many_rows';
  const nothingToDo = open.length === 0 && shared.names.length === 0 && shared.invalid === null;

  const dirty = open.length > 0 || tooMany;
  const guard = useLeaveGuard(dirty, () => setLeaving(true));

  const next = () => go(domain.capability === 'send_only' ? 'switch' : 'test');
  const remember = () =>
    setSeen(current => ({
      ...current,
      ...Object.fromEntries(open.map(row => [row.key, JSON.stringify(row)])),
    }));

  const check = async () => {
    setError(null);
    setPartial(false);
    try {
      await work.check(open);
      remember();
    } catch (failure) {
      setError(t(resolveMailboxErrorKey(failure)));
    }
  };

  const create = async () => {
    setError(null);
    setPartial(false);
    try {
      if (await work.create(open, shared.names)) {
        toast.success(t('setup.mailboxes.created'));
        setText('');
        next();
      } else {
        remember();
        setPartial(true);
      }
    } catch (failure) {
      setError(t(resolveMailboxErrorKey(failure)));
    }
  };

  const retryAccess = async () => {
    if ((await work.retryAccess()) && work.failures.length === 0 && nothingToDo) next();
  };

  const primary = !isChecked ? (
    <Button type="button" loading={work.busy} disabled={blocked} onClick={() => void check()}>
      {t('setup.mailboxes.check')}
    </Button>
  ) : nothingToDo && !tooMany ? (
    <Button
      type="button"
      disabled={existing.length === 0 || work.busy || unconfirmed}
      onClick={next}
    >
      {t('setup.nav.continue')}
    </Button>
  ) : (
    <Button
      type="button"
      loading={work.busy}
      disabled={blocked || tooMany || shared.invalid !== null || work.waiting || unconfirmed}
      onClick={() => void create()}
    >
      {open.length > 0
        ? t('setup.mailboxes.submit', { mailboxes: open.length + shared.names.length, invites })
        : t('setup.mailboxes.submitShared', { count: shared.names.length })}
    </Button>
  );

  return (
    <StepScreen
      title={t('setup.mailboxes.title')}
      description={t('setup.mailboxes.hint')}
      actions={
        <>
          {primary}
          {partial && existing.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              disabled={work.busy || unconfirmed}
              onClick={next}
            >
              {t('setup.nav.continue')}
            </Button>
          ) : null}
        </>
      }
      aside={
        <>
          <AsideSection title={t('setup.mailboxes.sharedTitle')}>
            <p className="text-[13px] leading-5 text-text-muted">
              {t('setup.mailboxes.sharedHint')}
            </p>
            <ul>
              {SUGGESTED.map(name => (
                <li key={name} className="flex min-h-10 items-center gap-2.5 text-sm">
                  <Checkbox
                    id={`${ids}-${name}`}
                    checked={taken.has(name) || ticked.includes(name)}
                    disabled={taken.has(name) || work.created.includes(name) || work.busy}
                    onCheckedChange={value =>
                      setTicked(current =>
                        value === true ? [...current, name] : current.filter(item => item !== name)
                      )
                    }
                  />
                  <label htmlFor={`${ids}-${name}`} className="min-w-0 flex-1 break-all">
                    {name}@{domain.name}
                  </label>
                  {taken.has(name) ? (
                    <span className="text-xs text-text-muted">
                      {t('setup.mailboxes.sharedExists')}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-other`}>{t('setup.mailboxes.sharedOther')}</Label>
              <Input
                id={`${ids}-other`}
                value={other}
                disabled={work.busy}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                error={shared.invalid !== null}
                errorText={
                  shared.invalid === null
                    ? undefined
                    : t('setup.mailboxes.sharedInvalid', { name: shared.invalid })
                }
                onChange={event => setOther(event.target.value)}
              />
              <p className="text-xs text-text-muted">{t('setup.mailboxes.sharedOtherHint')}</p>
            </div>
          </AsideSection>
          {domain.capability === 'send_only' ? (
            <AsideSection title={t('setup.mailboxes.beforeTitle')}>
              <CheckLine checked={allListed} disabled={work.busy} onChange={setAllListed}>
                {t('setup.mailboxes.allListed')}
              </CheckLine>
            </AsideSection>
          ) : null}
        </>
      }
    >
      <div className="space-y-2">
        <Label htmlFor={`${ids}-list`} className="leading-5">
          {t('setup.mailboxes.paste')}
        </Label>
        <Textarea
          id={`${ids}-list`}
          rows={5}
          className="font-mono text-[13px] md:text-[13px]"
          value={text}
          disabled={work.busy}
          spellCheck={false}
          autoCapitalize="none"
          placeholder={'alice@example.com\nBob Li, bob@example.org, bob'}
          errorText={
            tooMany ? t('setup.mailboxes.tooMany', { max: MEMBER_IMPORT_MAX_ROWS }) : undefined
          }
          onChange={event => setText(event.target.value)}
        />
        <p className="text-[13px] text-text-muted">{t('setup.mailboxes.notSaved')}</p>
      </div>
      {rows.length > 0 ? (
        <RosterRows
          rows={rows}
          issues={issues}
          results={results}
          domain={domain.name}
          disabled={work.busy}
          onEdit={(key, edit) =>
            setEdits(current => ({ ...current, [key]: { ...current[key], ...edit } }))
          }
        />
      ) : null}
      <div aria-live="polite" className="space-y-2 empty:hidden">
        {blocked ? (
          <SetupNote tone="warning">
            {t('setup.mailboxes.fixFirst', { count: toFix + refused })}
          </SetupNote>
        ) : open.length > 0 && isChecked && !partial ? (
          <SetupNote>{t('setup.mailboxes.ready', { count: open.length })}</SetupNote>
        ) : null}
        {partial ? (
          <SetupNote tone="warning">
            <p>{t('setup.mailboxes.partial')}</p>
            <ul className="mt-1 list-disc pl-5 empty:hidden">
              {work.failures.map(({ name, error: reason }) => (
                <li key={name}>
                  {t('setup.mailboxes.sharedFailed', {
                    address: `${name}@${domain.name}`,
                    reason: t(resolveMailboxErrorKey(reason)),
                  })}
                </li>
              ))}
            </ul>
            {work.ungranted > 0 ? (
              <p className="mt-2 flex flex-wrap items-center gap-2">
                {t('setup.mailboxes.grantFailed', { count: work.ungranted })}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={work.busy}
                  onClick={() => void retryAccess()}
                >
                  {t('setup.mailboxes.grantRetry')}
                </Button>
              </p>
            ) : null}
          </SetupNote>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      ) : null}
      <ConfirmDialog
        open={leaving}
        title={t('setup.mailboxes.leaveTitle')}
        description={t('setup.mailboxes.leave')}
        confirmLabel={t('setup.mailboxes.leaveConfirm')}
        cancelLabel={t('setup.mailboxes.leaveCancel')}
        pending={false}
        onConfirm={() => {
          setLeaving(false);
          guard.leave(() => go('domain'));
        }}
        onCancel={() => {
          setLeaving(false);
          guard.stay();
        }}
      />
    </StepScreen>
  );
}
