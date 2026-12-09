'use client';

import { useState, type FormEvent } from 'react';
import { useFormatter } from 'next-intl';
import { CheckCircle2, KeyRound, Mail, RefreshCw, ShieldCheck, Unlink } from 'lucide-react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useSESConnection,
  useSESConnectionActions,
} from '@/features/mailbox/hooks/use-ses-connection';
import type { MailDomain, SESConnection } from '@/features/mailbox/types';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const sesPermissions = [
  'ses:GetAccount',
  'ses:GetEmailIdentity',
  'ses:GetConfigurationSet',
  'ses:SendEmail',
  'ses:SendRawEmail',
];

/** Maps a failed SES connection step to an actionable translation key. */
export function sesConnectionErrorKey(failure: unknown) {
  if (failure instanceof ApiError) {
    switch (failure.errorCode) {
      case ApiErrorCode.MAILBOX_SES_CREDENTIALS_REJECTED:
        return 'domain.sesCredentialsRejected' as const;
      case ApiErrorCode.MAILBOX_SES_CONFIGURATION_SET_NOT_FOUND:
        return 'domain.sesConfigurationSetNotFound' as const;
      case ApiErrorCode.MAILBOX_SES_IDENTITY_NOT_VERIFIED:
        return 'domain.sesIdentityNotVerified' as const;
      case ApiErrorCode.MAILBOX_SES_PROVIDER_FAILED:
        return 'domain.sesProviderFailed' as const;
      case ApiErrorCode.MAILBOX_SES_CONNECTION_IN_USE:
        return 'domain.sesInUse' as const;
      case ApiErrorCode.COMMON_RATE_LIMITED:
        return 'domain.sesRateLimited' as const;
      case ApiErrorCode.COMMON_VALIDATION_FAILED:
        return 'domain.sesInvalid' as const;
    }
  }
  return resolveMailboxErrorKey(failure);
}

type Notice = { kind: 'error' | 'success'; text: string };

/**
 * The organization's own Amazon SES account: connect it with an access key, see its masked status,
 * verify it again, choose which domains send through it, and disconnect it.
 */
export function SESConnectionPanel({
  organizationId,
  domains,
}: {
  organizationId: number;
  domains: MailDomain[];
}) {
  const t = useT('mailbox');
  const status = useSESConnection(organizationId);
  const actions = useSESConnectionActions(organizationId);
  const [replacing, setReplacing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const connection = status.data ?? null;
  const busy =
    actions.connect.isPending ||
    actions.check.isPending ||
    actions.disconnect.isPending ||
    actions.bind.isPending ||
    actions.unbind.isPending;
  const boundCount = domains.filter(domain => domain.ses_connection_bound).length;

  async function run(action: () => Promise<string | void>) {
    setNotice(null);
    try {
      const text = await action();
      if (text) setNotice({ kind: 'success', text });
    } catch (error) {
      setNotice({ kind: 'error', text: t(sesConnectionErrorKey(error)) });
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="mail-ses-title">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Mail className="size-4 text-primary" aria-hidden="true" />
          <h3 id="mail-ses-title" className="text-base font-semibold">
            {t('domain.sesTitle')}
          </h3>
          {connection ? (
            <Badge variant="secondary" className="gap-1 text-xs">
              <CheckCircle2 className="size-3 text-emerald-500" aria-hidden="true" />
              {t('domain.sesConnected', { region: connection.region })}
            </Badge>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">{t('domain.sesWhen')}</p>
      </div>

      {status.isPending ? (
        <p className="text-sm text-muted-foreground">{t('domain.sesLoading')}</p>
      ) : status.isError ? (
        <Alert variant="destructive">
          <AlertDescription>{t('domain.sesUnavailable')}</AlertDescription>
        </Alert>
      ) : connection && !replacing ? (
        <div className="space-y-4">
          <ConnectionStatus connection={connection} />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              icon={
                <RefreshCw className={cn('size-3.5', actions.check.isPending && 'animate-spin')} />
              }
              onClick={() =>
                run(async () => {
                  await actions.check.mutateAsync();
                  return t('domain.sesChecked');
                })
              }
            >
              {t('domain.sesCheck')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              icon={<KeyRound className="size-3.5" />}
              onClick={() => {
                setNotice(null);
                setReplacing(true);
              }}
            >
              {t('domain.sesReplace')}
            </Button>
          </div>

          <div className="space-y-2 rounded-md border bg-muted/20 p-3.5">
            <h4 className="text-sm font-medium">{t('domain.sesDomainsTitle')}</h4>
            <p className="text-xs text-muted-foreground">
              {t('domain.sesDomainsHint', { region: connection.region })}
            </p>
            {domains.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('domain.sesDomainsEmpty')}</p>
            ) : (
              <ul className="divide-y rounded-md border bg-background">
                {domains.map(domain => (
                  <li
                    key={domain.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium">{domain.name}</span>
                      {domain.ses_connection_bound ? (
                        <Badge variant="outline" className="text-xs">
                          {t('domain.sesBoundBadge')}
                        </Badge>
                      ) : null}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant={domain.ses_connection_bound ? 'outline' : 'default'}
                      disabled={busy}
                      aria-label={`${t(
                        domain.ses_connection_bound ? 'domain.sesUnbind' : 'domain.sesBind'
                      )} · ${domain.name}`}
                      onClick={() =>
                        run(async () => {
                          if (domain.ses_connection_bound) {
                            await actions.unbind.mutateAsync(domain.id);
                            return t('domain.sesUnboundSaved', { domain: domain.name });
                          }
                          await actions.bind.mutateAsync(domain.id);
                          return t('domain.sesBoundSaved', { domain: domain.name });
                        })
                      }
                    >
                      {t(domain.ses_connection_bound ? 'domain.sesUnbind' : 'domain.sesBind')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border-t pt-3">
            {boundCount > 0 ? (
              <p className="mb-2 text-xs text-muted-foreground">
                {t('domain.sesDisconnectBlocked')}
              </p>
            ) : null}
            {confirm ? (
              <div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
                <p className="text-xs text-destructive">{t('domain.sesDisconnectImpact')}</p>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await actions.disconnect.mutateAsync();
                        setConfirm(false);
                      })
                    }
                  >
                    {t('domain.sesConfirm')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirm(false)}
                  >
                    {t('domain.sesCancel')}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || boundCount > 0}
                icon={<Unlink className="size-3.5" />}
                onClick={() => setConfirm(true)}
              >
                {t('domain.sesDisconnect')}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <ConnectForm
          busy={busy}
          initialRegion={connection?.region ?? ''}
          initialConfigurationSet={connection?.configuration_set ?? ''}
          onCancel={connection ? () => setReplacing(false) : undefined}
          onSubmit={input =>
            run(async () => {
              await actions.connect.mutateAsync(input);
              setReplacing(false);
              return t('domain.sesSaved');
            })
          }
        />
      )}

      {notice ? (
        <Alert
          role="status"
          variant={notice.kind === 'error' ? 'destructive' : 'default'}
          className={cn(
            notice.kind === 'success' &&
              'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          )}
        >
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}

function ConnectionStatus({ connection }: { connection: SESConnection }) {
  const t = useT('mailbox');
  const format = useFormatter();
  const flag = (ok: boolean, label: string) => (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
        ok
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
      )}
    >
      {label}
    </span>
  );
  return (
    <div
      className="space-y-3 rounded-md border bg-muted/20 p-3.5 text-sm"
      data-testid="ses-connection-status"
    >
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">{t('domain.sesKey')}</dt>
        <dd>
          <code className="font-mono">{connection.access_key_id_masked}</code>
        </dd>
        <dt className="text-muted-foreground">{t('domain.sesRegion')}</dt>
        <dd>{connection.region}</dd>
        <dt className="text-muted-foreground">{t('domain.sesConfigurationSetValue')}</dt>
        <dd>{connection.configuration_set || t('domain.sesNoConfigurationSet')}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        {flag(
          connection.sending_enabled,
          t(connection.sending_enabled ? 'domain.sesSendingEnabled' : 'domain.sesSendingPaused')
        )}
        {flag(
          connection.production_access,
          t(connection.production_access ? 'domain.sesProduction' : 'domain.sesSandbox')
        )}
        {connection.enforcement_status
          ? flag(
              connection.enforcement_status === 'HEALTHY',
              t('domain.sesEnforcement', { status: connection.enforcement_status })
            )
          : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {t('domain.sesQuota', {
          max: format.number(connection.max_24_hour_send),
          rate: format.number(connection.max_send_rate),
        })}
        {' · '}
        {t('domain.sesVerifiedAt', {
          time: format.dateTime(new Date(connection.verified_at), {
            dateStyle: 'medium',
            timeStyle: 'short',
          }),
        })}
      </p>
    </div>
  );
}

function ConnectForm({
  busy,
  initialRegion,
  initialConfigurationSet,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  initialRegion: string;
  initialConfigurationSet: string;
  onCancel?: () => void;
  onSubmit: (input: {
    access_key_id: string;
    secret_access_key: string;
    region: string;
    configuration_set?: string;
  }) => Promise<void>;
}) {
  const t = useT('mailbox');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secret, setSecret] = useState('');
  const [region, setRegion] = useState(initialRegion);
  const [configurationSet, setConfigurationSet] = useState(initialConfigurationSet);
  const ready = accessKeyId.trim() !== '' && secret.trim() !== '' && region.trim() !== '';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy) return;
    const trimmedSet = configurationSet.trim();
    await onSubmit({
      access_key_id: accessKeyId.trim(),
      secret_access_key: secret.trim(),
      region: region.trim().toLowerCase(),
      ...(trimmedSet ? { configuration_set: trimmedSet } : {}),
    });
    // The secret never stays in the page after a submit, whatever the answer.
    setSecret('');
  }

  return (
    <form
      className="space-y-3"
      onSubmit={event => void submit(event)}
      aria-label={t('domain.sesTitle')}
    >
      <div className="rounded-md border bg-muted/20 p-3 text-xs">
        <div className="mb-1.5 flex items-center gap-1.5 font-medium text-foreground">
          <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
          {t('domain.sesPermissions')}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {sesPermissions.map(permission => (
            <Badge key={permission} variant="outline" className="font-mono text-[11px] font-normal">
              {permission}
            </Badge>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ses-access-key-id">{t('domain.sesAccessKeyId')}</Label>
          <Input
            id="ses-access-key-id"
            value={accessKeyId}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="AKIA…"
            disabled={busy}
            onChange={event => setAccessKeyId(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ses-secret-access-key">{t('domain.sesSecretAccessKey')}</Label>
          <Input
            id="ses-secret-access-key"
            type="password"
            value={secret}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            onChange={event => setSecret(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ses-region">{t('domain.sesRegion')}</Label>
          <Input
            id="ses-region"
            value={region}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="eu-west-1"
            aria-describedby="ses-region-hint"
            disabled={busy}
            onChange={event => setRegion(event.target.value)}
          />
          <p id="ses-region-hint" className="text-xs text-muted-foreground">
            {t('domain.sesRegionHint')}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ses-configuration-set">{t('domain.sesConfigurationSet')}</Label>
          <Input
            id="ses-configuration-set"
            value={configurationSet}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={busy}
            onChange={event => setConfigurationSet(event.target.value)}
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !ready}>
          {t('domain.sesConnect')}
        </Button>
        {onCancel ? (
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            {t('domain.sesReplaceCancel')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
