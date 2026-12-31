'use client';

import { useId, useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, Copy, KeyRound, Lock, Plus, RotateCw, Trash2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useLocale } from 'next-intl';
import { toast } from 'sonner';

import { PageNote, PageSection, SettingRow } from '@/components/common/page';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { totpService } from '@/features/auth/services/totp-service';
import { useCurrentUser } from '@/features/auth/store/auth-store';
import { ConfirmDialog } from '@/features/mailbox/components/confirm-dialog';
import { MailClientGuides } from '@/features/mailbox/components/mail-client-guides';
import { relativeTime, useRelativeTimeFormat } from '@/features/mailbox/components/mail-shared';
import {
  useCreateMailAppPassword,
  useMailAppPasswords,
  useMailClientSettings,
  useRevokeMailAppPassword,
  useUpdateMailClientSettings,
} from '@/features/mailbox/hooks/use-mail-app-passwords';
import { useMailboxes } from '@/features/mailbox/hooks/use-mailbox';
import {
  MAIL_APP_PASSWORD_NAME_MAX_LENGTH,
  type MailAppPassword,
  type MailAppPasswordList,
  type MailClientProtocol,
} from '@/features/mailbox/mail-client-schemas';
import type { Mailbox } from '@/features/mailbox/types';
import { SpaceTile } from '@/features/organization/components/space-tile';
import { useOrganizations } from '@/features/organization/hooks/use-organizations';
import type { Organization } from '@/features/organization/types';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { useT } from '@/i18n';

type CreateError =
  | 'nameRequired'
  | 'scopeRequired'
  | 'passwordRequired'
  | 'passwordWrong'
  | 'totpRequired'
  | 'totpWrong'
  | 'rateLimited'
  | 'limitReached'
  | 'disabled'
  | 'failed';

/** What the dialog shows after creating: the secret, once, until the dialog closes. */
interface CreatedSecret {
  name: string;
  secret: string;
}

/** Every mail client scope, in the order the dialog offers them; a new device gets both. */
const MAIL_CLIENT_SCOPES = ['imap', 'smtp'] as const satisfies readonly MailClientProtocol[];

/**
 * The addresses of the member's own personal mailboxes, which a mail app signs in with. Connected
 * copies of outside accounts never sign in.
 */
function ownMailboxAddresses(
  mailboxes: readonly Pick<Mailbox, 'address' | 'type' | 'origin' | 'owner_user_id'>[],
  userId: string | number | undefined
): string[] {
  if (userId === undefined) return [];
  return mailboxes
    .filter(
      mailbox =>
        mailbox.type === 'personal' &&
        mailbox.origin !== 'connected' &&
        mailbox.owner_user_id !== null &&
        String(mailbox.owner_user_id) === String(userId)
    )
    .map(mailbox => mailbox.address);
}

/**
 * Reading and sending mail in desktop and phone mail apps: the caller's passwords in each of their
 * spaces (one per device, the secret shown once), the servers to enter, and setup steps per app.
 * Owners and admins also switch mail apps on or off for a team. The API stays the authority.
 */
export function MailClientsTab() {
  const t = useT('settings.mailClients');
  const account = useT('account.apps');
  const organizations = useOrganizations();
  const items = organizations.data?.items ?? [];
  const spaces = [
    ...items.filter(item => item.kind === 'personal'),
    ...items.filter(item => item.kind !== 'personal'),
  ];
  // The servers and whether this Zmail runs a mail gateway are the same for every space.
  const shared = useMailAppPasswords(spaces[0]?.id).data;

  if (organizations.isPending) return <Skeleton className="h-40 w-full" aria-hidden="true" />;
  if (organizations.isError) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
          <span>{account('loadError')}</span>
          <Button
            size="sm"
            variant="outline"
            icon={<RotateCw className="size-3.5" />}
            onClick={() => organizations.refetch()}
          >
            {account('retry')}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (spaces.length === 0) return <PageNote>{account('noSpaces')}</PageNote>;
  // Without a gateway there is no server to point a mail app at.
  if (shared?.access.reason === 'unavailable') {
    return <PageNote>{t('access.unavailable')}</PageNote>;
  }

  return (
    <div className="space-y-10">
      {spaces.map(space => (
        <SpaceDevices key={space.id} space={space} />
      ))}
      {shared ? <ServerSettings server={shared.server} /> : null}
      <MailClientGuides />
    </div>
  );
}

/** The caller's devices in one space, with the addresses they sign in with there. */
function SpaceDevices({ space }: { space: Organization }) {
  const t = useT('settings.mailClients');
  const account = useT('account.apps');
  const nav = useT('nav');
  const headingId = useId();
  const personal = space.kind === 'personal';
  const canManage = !personal && space.role !== 'member';
  const passwords = useMailAppPasswords(space.id);
  const mailboxes = useMailboxes(space.id);
  const user = useCurrentUser();
  const copy = useCopy();
  const [createOpen, setCreateOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<MailAppPassword | null>(null);
  const revoke = useRevokeMailAppPassword(space.id);
  const name = personal ? nav('space.personal') : space.name;
  const addresses = ownMailboxAddresses(mailboxes.data ?? [], user?.id);

  const confirmRevoke = async () => {
    if (!revokeTarget) return;
    try {
      await revoke.mutateAsync(revokeTarget.id);
      toast.success(t('devices.revoked'));
      setRevokeTarget(null);
    } catch {
      toast.error(t('devices.revokeError'));
    }
  };

  const list = passwords.data;
  const canAdd = list !== undefined && list.access.enabled && list.items.length < list.limit;

  return (
    <section aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-main pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <SpaceTile name={name} id={space.id} personal={personal} />
          <div className="min-w-0">
            <h2
              id={headingId}
              className="truncate text-[15px] font-medium tracking-[-0.015em] text-text-main"
            >
              {name}
            </h2>
            {list ? (
              <p className="text-[13px] leading-[19px] text-text-muted">
                {t('devices.count', { count: list.items.length, limit: list.limit })}
              </p>
            ) : null}
          </div>
        </div>
        <Button
          size="sm"
          variant="outline"
          icon={<Plus className="size-4" />}
          disabled={!canAdd}
          onClick={() => setCreateOpen(true)}
        >
          {t('devices.add')}
        </Button>
      </div>

      {list && !list.access.enabled && list.access.reason ? (
        <PageNote className="mt-3 flex items-start gap-2">
          <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{t(`access.${list.access.reason}`)}</span>
        </PageNote>
      ) : null}

      {addresses.length > 0 ? (
        <dl className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-main py-3 text-[13px]">
          <dt className="text-text-muted">{account('signIn')}</dt>
          {addresses.map(address => (
            <dd key={address} className="flex min-w-0 items-center gap-1">
              <code className="font-mono break-all">{address}</code>
              <CopyButton
                label={t('server.copyAddress', { address })}
                onClick={() => void copy(address)}
              />
            </dd>
          ))}
        </dl>
      ) : null}

      {passwords.isPending ? (
        <p role="status" className="py-6 text-sm text-text-muted">
          {t('devices.loading')}
        </p>
      ) : passwords.isError ? (
        <Alert variant="destructive" className="mt-3">
          <AlertCircle className="size-4" />
          <AlertTitle>{t('devices.loadError')}</AlertTitle>
          <AlertDescription>
            <Button
              size="xs"
              variant="outline"
              icon={<RotateCw className="size-3" />}
              onClick={() => passwords.refetch()}
            >
              {t('devices.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : list && list.items.length === 0 ? (
        <div className="border-b border-border-main py-5">
          <p className="text-sm font-medium text-text-main">{t('devices.emptyTitle')}</p>
          <p className="mt-[3px] text-[13px] leading-[19px] text-text-muted">
            {t('devices.emptyDescription')}
          </p>
        </div>
      ) : list ? (
        <DeviceList items={list.items} onRevoke={setRevokeTarget} />
      ) : null}

      {canManage ? <OrganizationSwitch organizationId={space.id} /> : null}

      {createOpen ? (
        <CreateDeviceDialog organizationId={space.id} onClose={() => setCreateOpen(false)} />
      ) : null}

      <ConfirmDialog
        open={revokeTarget !== null}
        title={t('devices.revokeTitle')}
        description={t('devices.revokeDescription', { name: revokeTarget?.name ?? '' })}
        confirmLabel={t('devices.revoke')}
        cancelLabel={t('devices.cancel')}
        pending={revoke.isPending}
        icon={<Trash2 className="size-4" />}
        onConfirm={() => void confirmRevoke()}
        onCancel={() => setRevokeTarget(null)}
      />
    </section>
  );
}

function useCopy() {
  const t = useT('settings.mailClients.server');
  return async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyError'));
    }
  };
}

function ServerSettings({ server }: { server: MailAppPasswordList['server'] }) {
  const t = useT('settings.mailClients.server');
  const copy = useCopy();
  const value = (text: string, label: string) => (
    <span className="inline-flex items-center gap-1">
      <code className="font-mono">{text}</code>
      <CopyButton label={label} onClick={() => void copy(text)} />
    </span>
  );

  return (
    <PageSection title={t('title')} description={t('description')}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>
              <span className="sr-only">{t('direction')}</span>
            </TableHead>
            <TableHead>{t('host')}</TableHead>
            <TableHead>{t('port')}</TableHead>
            <TableHead>{t('security')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell className="font-medium">{t('incoming')}</TableCell>
            <TableCell>{value(server.imap_host, t('copyHost'))}</TableCell>
            <TableCell>{value(String(server.imap_port), t('copyPort'))}</TableCell>
            <TableCell>{t('securityValue')}</TableCell>
          </TableRow>
          <TableRow>
            <TableCell className="font-medium">{t('outgoing')}</TableCell>
            <TableCell>{value(server.smtp_host, t('copyHost'))}</TableCell>
            <TableCell>{value(String(server.smtp_port), t('copyPort'))}</TableCell>
            <TableCell>{t('securityValue')}</TableCell>
          </TableRow>
          <TableRow>
            <TableCell className="text-text-muted">{t('outgoingAlternative')}</TableCell>
            <TableCell>
              <code className="font-mono">{server.smtp_host}</code>
            </TableCell>
            <TableCell>{value(String(server.smtp_starttls_port), t('copyStarttlsPort'))}</TableCell>
            <TableCell>STARTTLS</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <PageNote>
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
          <dt className="font-medium">{t('username')}</dt>
          <dd>{t('usernameValue')}</dd>
          <dt className="font-medium">{t('password')}</dt>
          <dd>{t('passwordValue')}</dd>
        </dl>
        <p className="mt-2">{t('sameSignIn')}</p>
      </PageNote>
    </PageSection>
  );
}

function CopyButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      isIcon
      size="xs"
      variant="ghost"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Copy className="size-3" />
    </Button>
  );
}

function DeviceList({
  items,
  onRevoke,
}: {
  items: readonly MailAppPassword[];
  onRevoke: (password: MailAppPassword) => void;
}) {
  const t = useT('settings.mailClients.devices');
  const locale = useLocale();
  const relative = useRelativeTimeFormat();
  // Read once per mount: "last used" only needs minute precision.
  const [now] = useState(() => Date.now());
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }),
    [locale]
  );

  return (
    <ul>
      {items.map(password => (
        <li
          key={password.id}
          className="flex items-start justify-between gap-3 border-b border-dashed border-border-main py-3.5"
        >
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-medium break-words">{password.name}</span>
              {password.scopes.map(scope => (
                <span key={scope} className="label-mono text-text-muted">
                  {t(`scopes.${scope}`)}
                </span>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {t('hint', { hint: password.hint })} ·{' '}
              {t('created', { date: dateFormatter.format(new Date(password.created_at)) })}
            </p>
            <p className="text-xs text-muted-foreground">
              {password.last_used_at
                ? t('lastUsed', {
                    time: relativeTime(relative, new Date(password.last_used_at).getTime(), now),
                  })
                : t('neverUsed')}
            </p>
          </div>
          <Button
            isIcon
            size="sm"
            variant="ghost"
            aria-label={t('revokeLabel', { name: password.name })}
            title={t('revoke')}
            onClick={() => onRevoke(password)}
          >
            <Trash2 className="size-4" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

function OrganizationSwitch({ organizationId }: { organizationId: number | undefined }) {
  const t = useT('settings.mailClients.organization');
  const switchId = useId();
  const settings = useMailClientSettings(organizationId, true);
  const update = useUpdateMailClientSettings(organizationId);

  const change = async (next: boolean) => {
    try {
      await update.mutateAsync(next);
      toast.success(t('saved'));
    } catch {
      toast.error(t('saveError'));
    }
  };

  return (
    <SettingRow
      title={<Label htmlFor={switchId}>{t('toggle')}</Label>}
      description={t('description')}
    >
      <Switch
        id={switchId}
        checked={settings.data?.access_enabled ?? false}
        disabled={settings.data === undefined || update.isPending}
        onCheckedChange={value => void change(value)}
      />
    </SettingRow>
  );
}

/**
 * Creates a device's password. The secret is held in this component's state only and is gone
 * when the dialog closes: the dialog unmounts, and the mutation, which is never cached, is reset.
 */
function CreateDeviceDialog({
  organizationId,
  onClose,
}: {
  organizationId: number | undefined;
  onClose: () => void;
}) {
  const t = useT('settings.mailClients');
  const create = useCreateMailAppPassword(organizationId);
  const totp = useQuery({ queryKey: ['auth', 'totp'], queryFn: totpService.status });
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<readonly MailClientProtocol[]>(MAIL_CLIENT_SCOPES);
  const [currentPassword, setCurrentPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [askCode, setAskCode] = useState(false);
  const [error, setError] = useState<CreateError | null>(null);
  const [created, setCreated] = useState<CreatedSecret | null>(null);
  const showCode = askCode || totp.data?.enabled === true;

  const close = () => {
    setCreated(null);
    setCurrentPassword('');
    setTotpCode('');
    create.reset();
    onClose();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    const trimmed = name.trim();
    if (trimmed === '' || [...trimmed].length > MAIL_APP_PASSWORD_NAME_MAX_LENGTH) {
      setError('nameRequired');
      return;
    }
    if (scopes.length === 0) {
      setError('scopeRequired');
      return;
    }
    if (currentPassword === '') {
      setError('passwordRequired');
      return;
    }
    try {
      const result = await create.mutateAsync({
        name: trimmed,
        // In the order the dialog offers them.
        scopes: MAIL_CLIENT_SCOPES.filter(scope => scopes.includes(scope)),
        current_password: currentPassword,
        ...(showCode && totpCode.trim() ? { totp_code: totpCode.trim() } : {}),
      });
      setCreated({ name: result.name, secret: result.secret });
      setCurrentPassword('');
      setTotpCode('');
      create.reset();
    } catch (failure) {
      create.reset();
      const reason = createError(failure);
      if (reason === 'totpRequired' || reason === 'totpWrong') setAskCode(true);
      setError(reason);
    }
  };

  const copySecret = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.secret);
      toast.success(t('secret.copied'));
    } catch {
      toast.error(t('secret.copyError'));
    }
  };

  return (
    <Dialog open onOpenChange={open => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {created ? t('secret.title', { name: created.name }) : t('create.title')}
          </DialogTitle>
          <DialogDescription>
            {created ? t('secret.description') : t('create.description')}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          <>
            <DialogBody className="space-y-4">
              <Alert>
                <KeyRound className="size-4" />
                <AlertDescription>{t('secret.warning')}</AlertDescription>
              </Alert>
              <div className="space-y-2">
                <p className="text-sm font-medium">{t('secret.label')}</p>
                <div className="flex items-center gap-2">
                  <code
                    className="flex-1 rounded-md border border-border-strong px-3 py-2 text-center font-mono text-lg tracking-wider break-all"
                    aria-live="polite"
                  >
                    {created.secret}
                  </code>
                  <Button
                    type="button"
                    isIcon
                    variant="outline"
                    aria-label={t('secret.copy')}
                    title={t('secret.copy')}
                    onClick={() => void copySecret()}
                  >
                    <Copy className="size-4" />
                  </Button>
                </div>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button onClick={close}>{t('secret.done')}</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} className="flex min-h-0 flex-col" noValidate>
            <DialogBody className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="mail-app-password-name">{t('create.name')}</Label>
                <Input
                  id="mail-app-password-name"
                  value={name}
                  maxLength={MAIL_APP_PASSWORD_NAME_MAX_LENGTH}
                  autoComplete="off"
                  placeholder={t('create.namePlaceholder')}
                  onChange={event => setName(event.target.value)}
                />
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t('create.access')}</legend>
                {MAIL_CLIENT_SCOPES.map(scope => (
                  <label key={scope} className="flex cursor-pointer items-start gap-3 text-sm">
                    <Checkbox
                      checked={scopes.includes(scope)}
                      className="mt-0.5"
                      onCheckedChange={value =>
                        setScopes(current =>
                          value === true
                            ? [...current, scope]
                            : current.filter(item => item !== scope)
                        )
                      }
                    />
                    <span>{t(`create.${scope}`)}</span>
                  </label>
                ))}
              </fieldset>
              <div className="space-y-2">
                <Label htmlFor="mail-app-password-current">{t('create.currentPassword')}</Label>
                <Input
                  id="mail-app-password-current"
                  type="password"
                  value={currentPassword}
                  autoComplete="current-password"
                  onChange={event => setCurrentPassword(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">{t('create.currentPasswordHint')}</p>
              </div>
              {showCode ? (
                <div className="space-y-2">
                  <Label htmlFor="mail-app-password-totp">{t('create.totp')}</Label>
                  <Input
                    id="mail-app-password-totp"
                    value={totpCode}
                    inputMode="text"
                    autoComplete="one-time-code"
                    onChange={event => setTotpCode(event.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">{t('create.totpHint')}</p>
                </div>
              ) : null}
              {error ? (
                <p role="alert" className="text-sm text-error">
                  {t(`create.errors.${error}`)}
                </p>
              ) : null}
            </DialogBody>
            <DialogFooter className="mt-4">
              <Button type="button" variant="outline" onClick={close}>
                {t('create.cancel')}
              </Button>
              <Button type="submit" loading={create.isPending}>
                {t('create.submit')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The message for a refused creation, from the contract's error codes and field errors. */
function createError(failure: unknown): CreateError {
  if (!(failure instanceof ApiError)) return 'failed';
  switch (failure.errorCode) {
    case ApiErrorCode.COMMON_VALIDATION_FAILED: {
      const fields = failure.fieldErrors ?? {};
      if (fields.current_password) return 'passwordWrong';
      if (fields.totp_code) {
        return fields.totp_code.some(message => message.includes('required'))
          ? 'totpRequired'
          : 'totpWrong';
      }
      if (fields.name) return 'nameRequired';
      if (fields.scopes) return 'scopeRequired';
      return 'failed';
    }
    case ApiErrorCode.COMMON_RATE_LIMITED:
      return 'rateLimited';
    case ApiErrorCode.MAILBOX_APP_PASSWORD_LIMIT_REACHED:
      return 'limitReached';
    case ApiErrorCode.MAILBOX_MAIL_CLIENT_ACCESS_DISABLED:
    case ApiErrorCode.ORGANIZATION_FEATURE_NOT_GRANTED:
      return 'disabled';
    default:
      return 'failed';
  }
}
