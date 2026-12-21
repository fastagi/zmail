'use client';

import { useId, useState } from 'react';
import { AlertCircle, RefreshCw, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';

import { SettingRow } from '@/components/common/page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useResetUserSetting,
  useSetUserSetting,
  useUserSettings,
} from '@/features/setting/hooks/use-settings';
import { timezoneSettingMutationSchema } from '@/features/setting/schemas';
import type { UserSetting } from '@/features/setting/types';
import { resolveSettingErrorKey } from '@/features/setting/utils/setting-error';
import { useT } from '@/i18n';

const commonTimezones = [
  'UTC',
  'Africa/Johannesburg',
  'America/Chicago',
  'America/Los_Angeles',
  'America/New_York',
  'America/Sao_Paulo',
  'Asia/Dubai',
  'Asia/Hong_Kong',
  'Asia/Shanghai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Europe/Berlin',
  'Europe/Dublin',
  'Europe/London',
  'Europe/Paris',
] as const;

/** The account's time zone. The language row beside it remembers the account's language. */
export function UserSettingPanel() {
  const t = useT('setting');
  const query = useUserSettings();

  if (query.isPending) return <Skeleton className="mt-4 h-14 w-full" aria-hidden="true" />;
  if (query.error || !query.data) {
    return (
      <Alert variant="destructive" className="mt-4">
        <AlertCircle className="size-4" aria-hidden="true" />
        <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
          <span>{t(resolveSettingErrorKey(query.error))}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            icon={<RefreshCw className="size-3.5" />}
            onClick={() => query.refetch()}
          >
            {t('actions.retry')}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const timezone = query.data.find(item => item.key === 'localization.timezone');
  if (!timezone) return null;

  return <TimezoneForm key={timezone.version} timezone={timezone} />;
}

function TimezoneForm({ timezone }: { timezone: UserSetting }) {
  const t = useT('setting');
  const timezoneListId = useId();
  const [value, setValue] = useState(String(timezone.value));
  const [invalid, setInvalid] = useState(false);
  const setMutation = useSetUserSetting();
  const resetMutation = useResetUserSetting();
  const pending = setMutation.isPending || resetMutation.isPending;
  const mutationError = setMutation.error ?? resetMutation.error;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = timezoneSettingMutationSchema.safeParse({ value });
    if (!input.success) {
      setInvalid(true);
      return;
    }
    try {
      await setMutation.mutateAsync({
        key: 'localization.timezone',
        input: input.data,
        expectedVersion: timezone.version,
      });
      toast.success(t('messages.saved'));
    } catch {
      // The reviewed error surface below owns user-facing copy.
    }
  };

  return (
    <form onSubmit={handleSubmit} aria-busy={pending}>
      {invalid || mutationError ? (
        <Alert variant="destructive" className="mt-4">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>
            {invalid ? t('errors.invalidValue') : t(resolveSettingErrorKey(mutationError))}
          </AlertDescription>
        </Alert>
      ) : null}
      <SettingRow
        title={<Label htmlFor="user-setting-timezone">{t('fields.timezone')}</Label>}
        description={t('fields.timezoneDescription')}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="user-setting-timezone"
            className="w-full sm:w-56"
            list={timezoneListId}
            value={value}
            maxLength={64}
            disabled={pending}
            onChange={event => {
              setValue(event.target.value);
              setInvalid(false);
            }}
          />
          <datalist id={timezoneListId}>
            {commonTimezones.map(item => (
              <option key={item} value={item} />
            ))}
          </datalist>
          {value !== timezone.value ? (
            <Button type="submit" size="sm" loading={setMutation.isPending} disabled={pending}>
              {t('actions.save')}
            </Button>
          ) : null}
          {timezone.source === 'default' ? null : (
            <Button
              type="button"
              isIcon
              variant="ghost"
              title={t('actions.reset')}
              aria-label={t('actions.resetTimezone')}
              disabled={pending}
              onClick={() =>
                resetMutation.mutate(
                  { key: timezone.key, expectedVersion: timezone.version },
                  { onSuccess: () => toast.success(t('messages.reset')) }
                )
              }
            >
              <RotateCcw className="size-4" />
            </Button>
          )}
        </div>
      </SettingRow>
    </form>
  );
}
