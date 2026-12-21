'use client';

import { lazy, Suspense, useId, useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, KeyRound, Lock, LogOut, Sparkles } from 'lucide-react';
import { toast } from 'sonner';

import { PageNote } from '@/components/common/page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ExternalConnectFrameContext,
  FlowBody,
  FlowFooter,
  FlowHeader,
  type ExternalConnectFrame,
} from '@/features/mailbox/components/external-connect-frame';
import {
  EXTERNAL_MAIL_BACKFILL_CHOICES,
  EXTERNAL_MAIL_DEFAULT_BACKFILL_DAYS,
  EXTERNAL_MAIL_PASSWORD_AUTH_KIND,
  type ExternalMailBackfillDays,
  type ExternalMailCompletion,
  type ExternalMailConnector,
} from '@/features/mailbox/external-mail-schemas';
import {
  detectPersonalProvider,
  PERSONAL_PROVIDER_PRESETS,
  type PersonalProviderPreset,
} from '@/features/mailbox/components/personal-provider-picker';
import type { ExternalPasswordInitialPreset } from '@/features/mailbox/components/external-password-form';
import { ProviderMark } from '@/features/mailbox/components/provider-mark';
import { useBeginExternalAuthorization } from '@/features/mailbox/hooks/use-external-mail-actions';
import {
  providerName,
  type ExternalMailReturnTarget,
} from '@/features/mailbox/utils/external-mail';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { useT } from '@/i18n';
import { cn } from '@/utils';

/** The app password form loads only once a member picks a password connector. */
const ExternalPasswordForm = lazy(
  () => import('@/features/mailbox/components/external-password-form')
);

function isPasswordConnector(connector: ExternalMailConnector): boolean {
  return connector.auth_kind === EXTERNAL_MAIL_PASSWORD_AUTH_KIND;
}

/**
 * The authorization code flow and app passwords are offered; any other kind is listed as coming
 * soon, since new kinds arrive without a contract change.
 */
function isSupported(connector: ExternalMailConnector): boolean {
  return (
    (connector.auth_kind === 'oauth2' || isPasswordConnector(connector)) &&
    connector.capabilities.read
  );
}

/** Opens the dialog straight on a connector's form, to restore one of the member's accounts. */
export interface ExternalConnectPreset {
  provider: string;
  address: string;
  /** The connection to restore; the server checks the login is the same account. */
  connectionId: number;
}

/**
 * Add an external mailbox (roadmap §5.1): one button per connector the instance runs, in the
 * API's order, then what connecting means (read-only, private to the member, removed when they
 * leave) with the backfill choice. Continue starts the sign-in and sends the browser to the
 * provider; the callback page finishes it. A `password` connector (any IMAP server) shows the same
 * statement with what an app password is, then a form. The steps are the same in the inbox's
 * dialog and on the accounts page; `frame` picks the layout. Unmounting starts it over.
 */
export function ExternalConnectFlow({
  frame,
  organizationId,
  connectors,
  preset = null,
  returnTo,
  onConnected,
}: {
  frame: ExternalConnectFrame;
  organizationId: number;
  connectors: readonly ExternalMailConnector[];
  /** Opens on a password connector's form to restore that address; null for a new binding. */
  preset?: ExternalConnectPreset | null;
  /** Where the callback page goes after a provider sign-in; the inbox when left out. */
  returnTo?: ExternalMailReturnTarget;
  /** An app password account is bound, and the member was told so. */
  onConnected: (completion: ExternalMailCompletion) => void;
}) {
  const t = useT('mailbox');
  // A restore opens on the form even while the connector list is unknown: the connection names
  // its own provider, and the server refuses a connector it no longer runs.
  const [presetConnector] = useState<ExternalMailConnector | null>(() =>
    preset
      ? (connectors.find(item => item.id === preset.provider && isPasswordConnector(item)) ?? {
          id: preset.provider,
          auth_kind: EXTERNAL_MAIL_PASSWORD_AUTH_KIND,
          capabilities: { read: true },
        })
      : null
  );
  const [chosen, setChosen] = useState<ExternalMailConnector | null>(presetConnector);
  // A password connector shows its statement first, then the form.
  const [formShown, setFormShown] = useState(presetConnector !== null);
  const [days, setDays] = useState<ExternalMailBackfillDays>(EXTERNAL_MAIL_DEFAULT_BACKFILL_DAYS);
  const [quickEmail, setQuickEmail] = useState('');
  const [passwordInitialPreset, setPasswordInitialPreset] =
    useState<ExternalPasswordInitialPreset | null>(null);
  const authorization = useBeginExternalAuthorization(organizationId, { returnTo });
  const backfillName = useId();

  const detectedPreset: PersonalProviderPreset | null = detectPersonalProvider(quickEmail);
  const oauthMatch = (preset: PersonalProviderPreset) =>
    connectors.find(
      item =>
        isSupported(item) &&
        item.auth_kind === 'oauth2' &&
        ((preset.id === 'gmail' && (item.id === 'google' || item.id === 'gmail')) ||
          (preset.id === 'outlook' && (item.id === 'microsoft' || item.id === 'outlook')))
    ) ?? null;
  const passwordConnector =
    connectors.find(item => isSupported(item) && isPasswordConnector(item)) ?? null;
  const canQuickConnect =
    detectedPreset !== null && (oauthMatch(detectedPreset) !== null || passwordConnector !== null);

  const handleSelectPreset = (preset: PersonalProviderPreset, email?: string) => {
    const oauth = oauthMatch(preset);
    if (oauth) {
      setPasswordInitialPreset(null);
      setChosen(oauth);
      setFormShown(false);
      return;
    }
    if (passwordConnector) {
      setPasswordInitialPreset({
        email: email?.trim() || undefined,
        imapHost: preset.imapHost || undefined,
        smtpHost: preset.smtpHost || undefined,
        smtpPort: preset.smtpPort,
      });
      setChosen(passwordConnector);
      setFormShown(true);
    }
  };

  const handleQuickContinue = () => {
    if (!detectedPreset) return;
    handleSelectPreset(detectedPreset, quickEmail);
  };

  const reset = () => {
    setChosen(null);
    setFormShown(false);
    setDays(EXTERNAL_MAIL_DEFAULT_BACKFILL_DAYS);
    setQuickEmail('');
    setPasswordInitialPreset(null);
    authorization.reset();
  };
  const connected = (completion: ExternalMailCompletion, backfillDays: number) => {
    toast.success(
      completion.outcome === 'created'
        ? t('external.callback.connected', { days: backfillDays })
        : t('external.callback.reconnected')
    );
    onConnected(completion);
  };
  const password = chosen !== null && isPasswordConnector(chosen);
  const name = chosen ? providerName(chosen.id) : '';
  const unavailable =
    authorization.error instanceof ApiError &&
    authorization.error.errorCode === ApiErrorCode.MAILBOX_EXTERNAL_PROVIDER_UNAVAILABLE;

  const chooser: ChooserProps = {
    connectors,
    email: quickEmail,
    onEmailChange: setQuickEmail,
    detected: detectedPreset,
    canContinue: canQuickConnect,
    onContinue: handleQuickContinue,
    passwordConnector,
    oauthMatch,
    onPreset: handleSelectPreset,
    onConnector: setChosen,
  };

  return (
    <ExternalConnectFrameContext.Provider value={frame}>
      {chosen === null ? (
        frame === 'page' ? (
          <PageChooser {...chooser} />
        ) : (
          <DialogChooser {...chooser} />
        )
      ) : password && formShown ? (
        <>
          <FlowHeader
            title={t('external.password.title')}
            description={t('external.password.description')}
          />
          <Suspense fallback={<div className="h-80" aria-hidden="true" />}>
            <ExternalPasswordForm
              organizationId={organizationId}
              provider={chosen.id}
              providerLabel={name}
              reconnect={
                preset && presetConnector === chosen
                  ? { address: preset.address, connectionId: preset.connectionId }
                  : null
              }
              initialPreset={passwordInitialPreset}
              onBack={() => {
                setPasswordInitialPreset(null);
                setFormShown(false);
              }}
              onConnected={connected}
            />
          </Suspense>
        </>
      ) : (
        <>
          <FlowHeader
            title={t('external.connect.consentTitle', { provider: name })}
            description={
              password
                ? t('external.password.consentDescription')
                : t('external.connect.consentDescription', { provider: name })
            }
          />
          <FlowBody className="space-y-4">
            <ul className="space-y-3 text-[13px] text-text-subtle">
              <ConsentPoint icon={<Eye className="size-4" />}>
                {t('external.connect.readOnly', { provider: name })}
              </ConsentPoint>
              <ConsentPoint icon={<Lock className="size-4" />}>
                {t(frame === 'page' ? 'accounts.connect.private' : 'external.connect.private')}
              </ConsentPoint>
              {frame === 'page' ? null : (
                <ConsentPoint icon={<LogOut className="size-4" />}>
                  {t('external.connect.leaving')}
                </ConsentPoint>
              )}
            </ul>
            {password ? (
              <AppPasswordExplainer />
            ) : (
              <fieldset className="space-y-2">
                <legend className="mb-2 text-xs text-text-muted">
                  {t('external.connect.backfill')}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {EXTERNAL_MAIL_BACKFILL_CHOICES.map(choice => (
                    <label
                      key={choice}
                      className={cn(
                        'inline-flex h-8 cursor-pointer items-center rounded-md border px-3 text-[13px] transition-colors focus-within:ring-2 motion-reduce:transition-none',
                        choice === days
                          ? 'border-brand bg-nav-selected font-semibold text-text-main'
                          : 'border-border-main text-text-subtle hover:bg-nav-hover'
                      )}
                    >
                      <input
                        type="radio"
                        name={backfillName}
                        value={choice}
                        checked={choice === days}
                        className="sr-only"
                        onChange={() => setDays(choice)}
                      />
                      {t('external.connect.backfillOption', { days: choice })}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {authorization.error ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {t(unavailable ? 'external.connect.unavailable' : 'external.connect.failed')}
                </AlertDescription>
              </Alert>
            ) : null}
          </FlowBody>
          <FlowFooter className="gap-2 sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              icon={<ArrowLeft className="size-4" />}
              disabled={authorization.isPending}
              onClick={reset}
            >
              {t('external.connect.back')}
            </Button>
            {password ? (
              <Button type="button" onClick={() => setFormShown(true)}>
                {t('external.password.continue')}
              </Button>
            ) : (
              <Button
                type="button"
                loading={authorization.isPending}
                onClick={() =>
                  authorization.begin({ kind: 'new', provider: chosen.id, backfillDays: days })
                }
              >
                {authorization.isPending
                  ? t('external.connect.redirecting', { provider: name })
                  : t('external.connect.continue', { provider: name })}
              </Button>
            )}
          </FlowFooter>
        </>
      )}
    </ExternalConnectFrameContext.Provider>
  );
}

/**
 * What an app password is and where providers keep it. The lines are guidance only: any server
 * with IMAP over TLS works, and nothing here depends on which provider the member uses.
 */
function AppPasswordExplainer() {
  const t = useT('mailbox');
  return (
    <div className="space-y-2 rounded-lg border border-border-main bg-bg-canvas p-3 text-[13px]">
      <p className="flex items-start gap-2.5 font-medium text-text-main">
        <KeyRound aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-text-muted" />
        <span>{t('external.password.appPasswordTitle')}</span>
      </p>
      <p className="text-text-subtle">{t('external.password.appPasswordBody')}</p>
      <details className="group text-text-subtle">
        <summary className="cursor-pointer rounded-sm text-xs font-medium text-text-main focus-ring">
          {t('external.password.whereTitle')}
        </summary>
        <ul className="mt-2 list-disc space-y-1 ps-5 text-xs">
          <li>{t('external.password.where.apple')}</li>
          <li>{t('external.password.where.yahoo')}</li>
          <li>{t('external.password.where.fastmail')}</li>
          <li>{t('external.password.where.chinese')}</li>
          <li>{t('external.password.where.other')}</li>
        </ul>
      </details>
    </div>
  );
}

function ConsentPoint({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <span aria-hidden="true" className="mt-0.5 shrink-0 text-text-muted">
        {icon}
      </span>
      <span>{children}</span>
    </li>
  );
}

interface ChooserProps {
  connectors: readonly ExternalMailConnector[];
  email: string;
  onEmailChange: (email: string) => void;
  /** The provider of the typed address, once it is a whole one. */
  detected: PersonalProviderPreset | null;
  canContinue: boolean;
  onContinue: () => void;
  passwordConnector: ExternalMailConnector | null;
  oauthMatch: (preset: PersonalProviderPreset) => ExternalMailConnector | null;
  onPreset: (preset: PersonalProviderPreset) => void;
  onConnector: (connector: ExternalMailConnector) => void;
}

/** The first step in the inbox's dialog. */
function DialogChooser({
  connectors,
  email,
  onEmailChange,
  detected,
  canContinue,
  onContinue,
  passwordConnector,
  oauthMatch,
  onPreset,
  onConnector,
}: ChooserProps) {
  const t = useT('mailbox');
  return (
    <>
      <FlowHeader
        title={t('external.connect.title')}
        description={t('external.connect.description')}
      />
      <FlowBody className="space-y-4">
        {connectors.some(isSupported) ? (
          <div className="space-y-2 rounded-lg border border-border-main bg-bg-subtle/40 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-main">
                <Sparkles className="size-3.5 text-brand" aria-hidden="true" />
                {t('external.connect.quickDetect')}
              </span>
              {detected ? (
                <Badge variant="secondary" className="text-[11px]">
                  {detected.label} · {oauthMatch(detected) ? 'OAuth 2.0' : 'IMAP / SMTP'}
                </Badge>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="email"
                value={email}
                onChange={event => onEmailChange(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && canContinue) {
                    event.preventDefault();
                    onContinue();
                  }
                }}
                placeholder={t('external.connect.quickDetectPlaceholder')}
                aria-label={t('external.connect.quickDetect')}
                className="h-8 text-xs"
              />
              <Button
                type="button"
                size="sm"
                className="h-8 shrink-0 px-2.5 text-xs"
                disabled={!canContinue}
                onClick={onContinue}
              >
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : null}
        {passwordConnector ? (
          <div>
            <p className="mb-2 text-xs text-text-muted">{t('external.connect.popularProviders')}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PERSONAL_PROVIDER_PRESETS.map(preset => {
                const hasOAuth = oauthMatch(preset) !== null;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onPreset(preset)}
                    className="flex flex-col items-start gap-1 rounded-xl bg-well p-2 text-left transition-colors focus-ring hover:bg-nav-hover motion-reduce:transition-none"
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span
                        className={cn(
                          'inline-flex size-6 items-center justify-center rounded-md text-[10px] font-bold',
                          preset.accentClass
                        )}
                      >
                        {preset.shortLabel}
                      </span>
                      <span className="truncate text-[10px] text-text-muted">
                        {hasOAuth ? 'OAuth' : 'IMAP'}
                      </span>
                    </div>
                    <span className="w-full truncate text-[11px] font-medium text-text-main">
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        <div>
          <p className="mb-2 text-xs text-text-muted">{t('external.connect.choose')}</p>
          <ul className="flex flex-col gap-2">
            {connectors.map(connector => {
              const supported = isSupported(connector);
              return (
                <li key={connector.id}>
                  <button
                    type="button"
                    disabled={!supported}
                    data-connector={connector.id}
                    className={cn(
                      'flex min-h-11 w-full items-center gap-3 rounded-lg py-2 border border-border-main bg-bg-surface px-3 text-left text-sm text-text-main transition-colors focus-ring hover:bg-nav-hover motion-reduce:transition-none',
                      'disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-bg-surface'
                    )}
                    aria-describedby={
                      connector.id === 'imap' ? `${connector.id}-connector-hint` : undefined
                    }
                    onClick={() => onConnector(connector)}
                  >
                    <ProviderMark id={connector.id} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {providerName(connector.id)}
                      </span>
                      {connector.id === 'imap' ? (
                        <span
                          id={`${connector.id}-connector-hint`}
                          aria-hidden="true"
                          className="block text-xs text-text-muted"
                        >
                          {t('external.connect.imapHint')}
                        </span>
                      ) : null}
                    </span>
                    {supported ? null : (
                      <Badge variant="outline" className="shrink-0 text-[0.6875rem]">
                        {t('external.connect.comingSoon')}
                      </Badge>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </FlowBody>
    </>
  );
}

/** How signing in to a provider works, in the words the provider uses. */
type SignInHint = 'google' | 'microsoft' | 'authorizationCode' | 'servers' | 'appPassword';

function signInHint(preset: PersonalProviderPreset, oauth: boolean): SignInHint {
  if (oauth) return preset.id === 'gmail' ? 'google' : 'microsoft';
  if (preset.id === 'qq' || preset.id === 'netease163') return 'authorizationCode';
  return preset.id === 'custom' ? 'servers' : 'appPassword';
}

const tileClassName =
  'flex min-h-16 w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left shadow-hairline transition-colors focus-ring hover:bg-nav-hover motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent';

/** The first step on the accounts page: type the address, or choose a provider. */
function PageChooser({
  connectors,
  email,
  onEmailChange,
  detected,
  canContinue,
  onContinue,
  passwordConnector,
  oauthMatch,
  onPreset,
  onConnector,
}: ChooserProps) {
  const t = useT('mailbox');
  const emailId = useId();
  const presets = PERSONAL_PROVIDER_PRESETS.filter(
    preset => passwordConnector !== null || oauthMatch(preset) !== null
  );
  // Connectors no preset leads to keep a button of their own.
  const covered = new Set([passwordConnector?.id, ...presets.map(item => oauthMatch(item)?.id)]);
  const others = connectors.filter(connector => !covered.has(connector.id));
  const labelOf = (preset: PersonalProviderPreset) =>
    preset.id === 'qq' || preset.id === 'netease163' || preset.id === 'custom'
      ? t(`accounts.connect.labels.${preset.id}`)
      : preset.label;

  return (
    <>
      <FlowHeader
        title={t('accounts.connect.title')}
        description={t('accounts.connect.description')}
      />
      <FlowBody className="space-y-6">
        <form
          noValidate
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={event => {
            event.preventDefault();
            if (canContinue) onContinue();
          }}
        >
          <div className="min-w-0 flex-1 space-y-1.5 sm:max-w-[460px]">
            <Label htmlFor={emailId}>{t('accounts.connect.email')}</Label>
            <Input
              id={emailId}
              type="email"
              autoComplete="email"
              value={email}
              placeholder={t('accounts.connect.emailPlaceholder')}
              onChange={event => onEmailChange(event.target.value)}
            />
          </div>
          <Button type="submit" disabled={!canContinue}>
            {t('accounts.connect.continue')}
          </Button>
        </form>
        {detected && !canContinue ? (
          <p role="status" className="text-[13px] text-text-muted">
            {t('accounts.connect.notOffered')}
          </p>
        ) : null}
        <section className="space-y-3">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-text-main">
            {t('accounts.connect.providers')}
          </h2>
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {presets.map(preset => (
              <li key={preset.id}>
                <button
                  type="button"
                  data-provider={preset.id}
                  className={tileClassName}
                  onClick={() => onPreset(preset)}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'grid size-9 shrink-0 place-items-center rounded-[10px] text-xs font-semibold',
                      preset.accentClass
                    )}
                  >
                    {preset.id === 'custom' ? '@' : preset.shortLabel}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-text-main">
                      {labelOf(preset)}
                    </span>
                    <span className="mt-0.5 block text-[12.5px] text-text-muted">
                      {t(
                        `accounts.connect.hints.${signInHint(preset, oauthMatch(preset) !== null)}`
                      )}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {others.map(connector => (
              <li key={connector.id}>
                <button
                  type="button"
                  data-connector={connector.id}
                  disabled={!isSupported(connector)}
                  className={tileClassName}
                  onClick={() => onConnector(connector)}
                >
                  <ProviderMark id={connector.id} className="size-9 rounded-[10px] text-xs" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-main">
                    {providerName(connector.id)}
                  </span>
                  {isSupported(connector) ? null : (
                    <Badge variant="secondary">{t('external.connect.comingSoon')}</Badge>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
        <PageNote>
          <span className="font-medium text-text-main">{t('accounts.connect.whereTitle')}</span>{' '}
          {t('accounts.connect.where')}
        </PageNote>
      </FlowBody>
    </>
  );
}
