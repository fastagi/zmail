'use client';

import { useId, useState, type FormEvent } from 'react';
import { AlertCircle, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';

import { PageNote, PageSection, SettingRow } from '@/components/common/page';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { AdminPage } from '@/features/mailbox/components/admin/admin-page';
import {
  MailPageHeader,
  OrganizationLostState,
  useMailOrganizationId,
} from '@/features/mailbox/components/mail-organization';
import { ErrorAlert, useDateTimeFormat } from '@/features/mailbox/components/mail-shared';
import { mayToggleMailboxTriage } from '@/features/mailbox/components/mailbox-triage-switch';
import { useMailboxes } from '@/features/mailbox/hooks/use-mailbox';
import {
  useMailTriageSetting,
  useSaveMailTriageSetting,
  useSetMailboxTriage,
} from '@/features/mailbox/hooks/use-mail-triage';
import {
  MAIL_TRIAGE_DAILY_CAP_MAX,
  type MailTriageSetting,
} from '@/features/mailbox/triage-schemas';
import type { Mailbox } from '@/features/mailbox/types';
import {
  isOrganizationLost,
  resolveMailboxErrorKey,
  type MailboxErrorKey,
} from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

/**
 * Admin page of the organization's AI triage switches: triage itself, the daily message cap, and
 * reply drafts. Without an instance model it says so instead of offering switches. The admin area
 * admits owners and admins only; the API remains the authority for every change.
 */
export function AiTriageAdmin() {
  const t = useT('mailbox');
  return (
    <AdminPage title={t('triageAdmin.title')} description={t('triageAdmin.description')}>
      {() => (
        <>
          <MailPageHeader
            title={t('triageAdmin.title')}
            description={t('triageAdmin.description')}
          />
          <TriageSettings />
        </>
      )}
    </AdminPage>
  );
}

function TriageSettings() {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const setting = useMailTriageSetting(organizationId);

  if (isOrganizationLost(setting.error)) return <OrganizationLostState />;
  if (setting.isPending) return <Skeleton className="h-64 w-full" aria-hidden="true" />;
  if (setting.error || !setting.data) {
    return (
      <ErrorAlert
        message={t(resolveMailboxErrorKey(setting.error))}
        retryLabel={t('actions.retry')}
        onRetry={() => void setting.refetch()}
      />
    );
  }
  if (!setting.data.available) {
    return (
      <Alert role="status">
        <ShieldAlert className="size-4" aria-hidden="true" />
        <AlertTitle>{t('triageAdmin.unavailableTitle')}</AlertTitle>
        <AlertDescription>{t('triageAdmin.unavailable')}</AlertDescription>
      </Alert>
    );
  }
  // Remount after a save so the form starts again from the stored switches.
  return (
    <>
      <TriageForm key={setting.data.updated_at ?? 'defaults'} setting={setting.data} />
      {setting.data.enabled ? <TriageMailboxes /> : null}
      <PageNote>
        <div role="note">
          <span className="font-medium text-text-main">{t('triageAdmin.dataNoticeTitle')}. </span>
          {t('triageAdmin.dataNotice')}
        </div>
      </PageNote>
    </>
  );
}

/** The cap as typed, or null when it is not a whole number in range. */
function parseCap(raw: string): number | null {
  if (!/^\d{1,6}$/u.test(raw.trim())) return null;
  const value = Number(raw.trim());
  return value >= 1 && value <= MAIL_TRIAGE_DAILY_CAP_MAX ? value : null;
}

function TriageForm({ setting }: { setting: MailTriageSetting }) {
  const t = useT('mailbox');
  const formatter = useDateTimeFormat();
  const organizationId = useMailOrganizationId();
  const save = useSaveMailTriageSetting(organizationId);
  const ids = {
    enabled: useId(),
    enabledHint: useId(),
    cap: useId(),
    capHint: useId(),
    capError: useId(),
    drafts: useId(),
    draftsHint: useId(),
  };
  const [enabled, setEnabled] = useState(setting.enabled);
  const [draftEnabled, setDraftEnabled] = useState(setting.draft_enabled);
  const [capText, setCapText] = useState(String(setting.daily_message_cap));
  const [failure, setFailure] = useState<MailboxErrorKey | null>(null);

  const cap = parseCap(capText);
  const changed =
    enabled !== setting.enabled ||
    draftEnabled !== setting.draft_enabled ||
    cap !== setting.daily_message_cap;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (cap === null || !changed) return;
    setFailure(null);
    try {
      await save.mutateAsync({ enabled, daily_message_cap: cap, draft_enabled: draftEnabled });
      toast.success(t('triageAdmin.saved'));
    } catch (error) {
      setFailure(resolveMailboxErrorKey(error));
    }
  };

  return (
    <form className="space-y-4" onSubmit={event => void submit(event)} noValidate>
      {failure ? (
        <Alert variant="destructive" role="alert">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>
            {t(failure === 'errors.triageUnavailable' ? 'triageAdmin.unavailableSave' : failure)}
          </AlertDescription>
        </Alert>
      ) : null}

      <div>
        <SettingRow
          title={<Label htmlFor={ids.enabled}>{t('triageAdmin.enabled')}</Label>}
          description={<span id={ids.enabledHint}>{t('triageAdmin.enabledHint')}</span>}
        >
          <Switch
            id={ids.enabled}
            aria-describedby={ids.enabledHint}
            checked={enabled}
            disabled={save.isPending}
            onCheckedChange={setEnabled}
          />
        </SettingRow>
        <SettingRow
          title={<Label htmlFor={ids.drafts}>{t('triageAdmin.drafts')}</Label>}
          description={<span id={ids.draftsHint}>{t('triageAdmin.draftsHint')}</span>}
        >
          <Switch
            id={ids.drafts}
            aria-describedby={ids.draftsHint}
            checked={draftEnabled}
            disabled={save.isPending}
            onCheckedChange={setDraftEnabled}
          />
        </SettingRow>
        <SettingRow
          title={<Label htmlFor={ids.cap}>{t('triageAdmin.cap')}</Label>}
          description={
            <>
              <span id={ids.capHint}>
                {t('triageAdmin.capHint', { instance: setting.instance_daily_cap })}
              </span>
              {cap === null ? (
                <span id={ids.capError} className="mt-1 block text-error">
                  {t('triageAdmin.capInvalid', { max: MAIL_TRIAGE_DAILY_CAP_MAX })}
                </span>
              ) : null}
            </>
          }
        >
          <Input
            id={ids.cap}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAIL_TRIAGE_DAILY_CAP_MAX}
            step={1}
            className="w-32"
            value={capText}
            disabled={save.isPending}
            aria-invalid={cap === null}
            aria-describedby={cap === null ? `${ids.capHint} ${ids.capError}` : ids.capHint}
            onChange={event => setCapText(event.target.value)}
          />
        </SettingRow>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-text-muted">
          {setting.updated_at === null
            ? t('triageAdmin.neverSaved')
            : t('triageAdmin.updatedAt', {
                date: formatter.format(new Date(setting.updated_at)),
              })}
        </p>
        <Button type="submit" disabled={cap === null || !changed} loading={save.isPending}>
          {t('triageAdmin.save')}
        </Button>
      </div>
    </form>
  );
}

/**
 * Which mailboxes are sorted, with a switch on those the caller may change. A colleague's own
 * mailbox is theirs to decide, so it is not listed.
 */
function TriageMailboxes() {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const mailboxes = useMailboxes(organizationId);
  const items = mailboxes.data?.filter(mayToggleMailboxTriage) ?? [];

  return (
    <PageSection
      title={t('triageAdmin.mailboxesTitle')}
      description={t('triageAdmin.mailboxesDescription')}
    >
      {mailboxes.isPending ? (
        <Skeleton className="h-24 w-full" aria-hidden="true" />
      ) : mailboxes.error ? (
        <ErrorAlert
          message={t(resolveMailboxErrorKey(mailboxes.error))}
          retryLabel={t('actions.retry')}
          onRetry={() => void mailboxes.refetch()}
        />
      ) : items.length === 0 ? (
        <p className="text-sm text-text-muted">{t('triageAdmin.noMailboxes')}</p>
      ) : (
        <div>
          {items.map(mailbox => (
            <TriageMailboxRow key={mailbox.id} mailbox={mailbox} />
          ))}
        </div>
      )}
    </PageSection>
  );
}

function TriageMailboxRow({ mailbox }: { mailbox: Mailbox }) {
  const t = useT('mailbox');
  const setTriage = useSetMailboxTriage(useMailOrganizationId(), mailbox.id);
  const change = async (enabled: boolean) => {
    try {
      await setTriage.mutateAsync(enabled);
      toast.success(t(enabled ? 'messages.triageOn' : 'messages.triageOff'));
    } catch (error) {
      toast.error(t(resolveMailboxErrorKey(error)));
    }
  };
  return (
    <SettingRow title={mailbox.address} description={mailbox.display_name || undefined}>
      <Switch
        aria-label={t('triageAdmin.mailboxSwitch', { address: mailbox.address })}
        checked={mailbox.ai_triage_enabled ?? false}
        disabled={setTriage.isPending}
        onCheckedChange={enabled => void change(enabled)}
      />
    </SettingRow>
  );
}
