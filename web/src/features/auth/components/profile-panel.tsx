'use client';

import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { PageHeader } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authService } from '@/features/auth/services/auth-service';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { getAuthErrorCode } from '@/features/auth/utils/auth-failure';
import { SpaceTile } from '@/features/organization/components/space-tile';
import { ApiErrorCode } from '@/http/codes';
import { useT } from '@/i18n';

const maxNameLength = 50;
const formId = 'profile-form';

/** The profile page of the signed-in user: the name shown to teammates and the sign-in email. */
export function ProfilePanel() {
  const t = useT();
  const user = useAuthStore.use.user();
  const setUser = useAuthStore.use.setUser();
  const [name, setName] = useState(user?.name ?? '');
  const [error, setError] = useState<'required' | 'sessionEnded' | 'failed' | null>(null);
  const [pending, setPending] = useState(false);
  const trimmed = name.trim();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (trimmed === '') {
      setError('required');
      return;
    }
    setError(null);
    setPending(true);
    try {
      const response = await authService.updateProfile(trimmed);
      setUser(response.user);
      setName(response.user.name);
      toast.success(t('settings.profile.saved'));
    } catch (caught) {
      setError(
        getAuthErrorCode(caught) === ApiErrorCode.AUTH_UNAUTHORIZED ? 'sessionEnded' : 'failed'
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t('settings.profile.title')}
        description={t('settings.profile.description')}
      >
        <Button type="submit" form={formId} loading={pending} disabled={trimmed === user?.name}>
          {t('settings.profile.submit')}
        </Button>
      </PageHeader>

      <form
        id={formId}
        onSubmit={submit}
        noValidate
        className="max-w-xl space-y-5"
        aria-busy={pending}
      >
        <SpaceTile name={user?.name || user?.email || ''} personal className="size-16 text-xl" />
        <div className="space-y-2">
          <Label htmlFor="profile-name">{t('settings.profile.name')}</Label>
          <Input
            id="profile-name"
            autoComplete="name"
            required
            root
            maxLength={maxNameLength}
            disabled={pending}
            value={name}
            onChange={event => setName(event.target.value)}
            aria-invalid={error === 'required' || undefined}
            aria-describedby={error ? 'profile-error' : undefined}
          />
          {error ? (
            <p id="profile-error" role="alert" className="text-sm text-error">
              {t(`settings.profile.errors.${error}`)}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="profile-email">{t('settings.profile.email')}</Label>
          <Input id="profile-email" root readOnly value={user?.email ?? ''} />
          <p className="text-xs text-text-muted">{t('settings.profile.emailHint')}</p>
        </div>
      </form>
    </>
  );
}
