'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  EntryHeading,
  entryLinkClassName,
} from '@/components/features/site/entry-frame';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authConfig } from '@/config/auth';
import { authService } from '@/features/auth/services/auth-service';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { useT } from '@/i18n';

type Step = 'request' | 'confirm' | 'done';

const minPasswordLength = 6;

/**
 * Two-step password reset: ask for an emailed token, then set a new password with it. The first
 * step never reveals whether the address has an account.
 */
export function ForgotPasswordForm() {
  const t = useT();
  const [step, setStep] = useState<Step>('request');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestToken = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      await authService.requestPasswordReset(email.trim());
      setStep('confirm');
    } catch {
      setError(t.auth('resetRequestFailed'));
    } finally {
      setPending(false);
    }
  };

  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password.length < minPasswordLength) {
      setError(t.auth('resetPasswordTooShort'));
      return;
    }
    if (password !== confirmation) {
      setError(t.auth('resetPasswordMismatch'));
      return;
    }
    setPending(true);
    try {
      await authService.confirmPasswordReset(token.trim(), password);
      setStep('done');
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.errorCode : '';
      setError(
        t.auth(
          code === ApiErrorCode.AUTH_PASSWORD_RESET_TOKEN_INVALID ||
            code === ApiErrorCode.AUTH_PASSWORD_RESET_TOKEN_EXPIRED
            ? 'resetTokenInvalid'
            : 'resetConfirmFailed'
        )
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <EntryHeading
        title={t.auth('resetTitle')}
        description={t.auth(
          step === 'request'
            ? 'resetRequestDescription'
            : step === 'confirm'
              ? 'resetConfirmDescription'
              : 'resetDoneDescription'
        )}
      />
      <div className="space-y-4">
        {error ? (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" className="size-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {step === 'request' ? (
          <form onSubmit={requestToken} className="space-y-4" aria-busy={pending}>
            <div className="space-y-2">
              <Label htmlFor="reset-email">{t.auth('email')}</Label>
              <Input
                id="reset-email"
                type="email"
                autoComplete="email"
                required
                disabled={pending}
                placeholder={t.auth('enterEmail')}
                value={email}
                onChange={event => setEmail(event.target.value)}
              />
            </div>
            <Button type="submit" size="lg" className="w-full" loading={pending}>
              {t.auth('resetSendCode')}
            </Button>
          </form>
        ) : step === 'confirm' ? (
          <form onSubmit={confirm} className="space-y-4" aria-busy={pending}>
            <Alert>
              <CheckCircle2 aria-hidden="true" className="size-4" />
              <AlertDescription>
                {t.auth('resetCodeSent', { email: email.trim() })}
              </AlertDescription>
            </Alert>
            <div className="space-y-2">
              <Label htmlFor="reset-token">{t.auth('resetCode')}</Label>
              <Input
                id="reset-token"
                required
                autoComplete="one-time-code"
                disabled={pending}
                className="font-mono"
                value={token}
                onChange={event => setToken(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="reset-password">{t.auth('resetNewPassword')}</Label>
              <Input
                id="reset-password"
                type="password"
                autoComplete="new-password"
                required
                disabled={pending}
                value={password}
                onChange={event => setPassword(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="reset-confirmation">{t.auth('confirmPassword')}</Label>
              <Input
                id="reset-confirmation"
                type="password"
                autoComplete="new-password"
                required
                disabled={pending}
                value={confirmation}
                onChange={event => setConfirmation(event.target.value)}
              />
            </div>
            <Button type="submit" size="lg" className="w-full" loading={pending}>
              {t.auth('resetSetPassword')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              disabled={pending}
              onClick={() => {
                setStep('request');
                setError(null);
              }}
            >
              {t.auth('resetSendAgain')}
            </Button>
          </form>
        ) : (
          <Button asChild size="lg" className="w-full">
            <Link href={authConfig.routes.login}>{t.auth('signIn')}</Link>
          </Button>
        )}
      </div>
      {step === 'done' ? null : (
        <p className="text-[13.5px] leading-5">
          <Link href={authConfig.routes.login} className={entryLinkClassName}>
            {t.auth('backToSignIn')}
          </Link>
        </p>
      )}
    </>
  );
}
