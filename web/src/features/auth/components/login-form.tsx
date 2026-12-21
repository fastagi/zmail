'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import {
  EntryHeading,
  entryLinkClassName,
} from '@/components/features/site/entry-frame';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authConfig } from '@/config/auth';
import { useLogin } from '@/features/auth/hooks/use-auth';
import { getAuthErrorCode } from '@/features/auth/utils/auth-failure';
import { ApiErrorCode } from '@/http/codes';
import { hasAuthFieldError, resolveAuthErrorKey } from '@/features/auth/utils/auth-error';
import { withReturnUrl } from '@/features/auth/utils/return-url';
import { GoogleSignInButton } from '@/features/auth/components/google-sign-in-button';
import {
  GOOGLE_SIGN_IN_ERROR_PARAM,
  resolveGoogleSignInErrorKey,
} from '@/features/auth/utils/google-sign-in';
import { useT } from '@/i18n';

interface LoginFormProps {
  demoCredentials?: {
    email: string;
    password: string;
  };
  /** False when the API only creates accounts through invitations. */
  registrationEnabled?: boolean;
  /** True when the API has a Google OAuth client, so "Continue with Google" works. */
  googleEnabled?: boolean;
}

/** Login entry point with localized, contract-aware mutation feedback. */
export function LoginForm({
  demoCredentials,
  registrationEnabled = true,
  googleEnabled = false,
}: LoginFormProps) {
  const t = useT();
  const { mutate: login, isPending, error, reset } = useLogin();
  const searchParams = useSearchParams();
  const returnUrl = searchParams?.get('returnUrl') ?? null;
  // A Google sign-in that failed comes back here with a code; only known codes map to copy.
  const googleErrorKey = resolveGoogleSignInErrorKey(
    searchParams?.get(GOOGLE_SIGN_IN_ERROR_PARAM) ?? null
  );
  const [email, setEmail] = useState(demoCredentials?.email ?? '');
  const [password, setPassword] = useState(demoCredentials?.password ?? '');
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const errorCode = getAuthErrorCode(error);
  // The password was right and the account asks for its second factor.
  const [needsCode, setNeedsCode] = useState(false);
  if (
    !needsCode &&
    (errorCode === ApiErrorCode.AUTH_TOTP_REQUIRED || errorCode === ApiErrorCode.AUTH_TOTP_INVALID)
  ) {
    setNeedsCode(true);
  }
  const totpInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (needsCode) totpInput.current?.focus();
  }, [needsCode]);
  const emailError = hasAuthFieldError(error, 'email') ? t.auth('emailInvalid') : undefined;
  const passwordError = hasAuthFieldError(error, 'password')
    ? t.auth('passwordInvalid')
    : undefined;

  const clearMutationError = () => {
    if (error) {
      reset();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    login(needsCode ? { email, password, totpCode: totpCode.trim() } : { email, password });
    setTotpCode('');
  };

  return (
    <>
      <EntryHeading title={t.auth('signIn')} description={t.auth('signInToContinue')} />
      <div>
        <form onSubmit={handleSubmit} className="space-y-4" aria-busy={isPending}>
          {error ? (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" className="size-4" />
              <AlertDescription>{t(resolveAuthErrorKey(error, 'login'))}</AlertDescription>
            </Alert>
          ) : googleErrorKey ? (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" className="size-4" />
              <AlertDescription>{t(googleErrorKey)}</AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="email">{t.auth('email')}</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder={t.auth('enterEmail')}
              required
              disabled={isPending}
              value={email}
              errorText={emailError}
              onChange={event => {
                setEmail(event.target.value);
                setNeedsCode(false);
                clearMutationError();
              }}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">{t.auth('password')}</Label>
            <div className="relative">
              <Input
                id="password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder={t.auth('enterPassword')}
                required
                disabled={isPending}
                className="pr-10"
                value={password}
                errorText={passwordError}
                onChange={event => {
                  setPassword(event.target.value);
                  clearMutationError();
                }}
              />
              <button
                type="button"
                aria-label={t.auth(showPassword ? 'hidePassword' : 'showPassword')}
                aria-pressed={showPassword}
                disabled={isPending}
                onClick={() => setShowPassword(prev => !prev)}
                className="absolute top-2.5 right-2.5 rounded-sm p-0.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {showPassword ? (
                  <EyeOff className="size-4" aria-hidden="true" />
                ) : (
                  <Eye className="size-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
          {needsCode ? (
            <div className="space-y-2">
              <Label htmlFor="totp-code">{t.auth('totpCode')}</Label>
              <Input
                id="totp-code"
                name="totp-code"
                autoComplete="one-time-code"
                inputMode="numeric"
                ref={totpInput}
                required
                maxLength={32}
                disabled={isPending}
                className="font-mono"
                aria-describedby="totp-code-hint"
                value={totpCode}
                onChange={event => {
                  setTotpCode(event.target.value);
                  if (errorCode !== ApiErrorCode.AUTH_TOTP_REQUIRED) clearMutationError();
                }}
              />
              <p id="totp-code-hint" className="text-xs text-text-muted">
                {t.auth('totpCodeHint')}
              </p>
              <button
                type="button"
                className={`text-[13.5px] ${entryLinkClassName}`}
                onClick={() => {
                  setNeedsCode(false);
                  setTotpCode('');
                  setPassword('');
                  reset();
                }}
              >
                {t.auth('totpBack')}
              </button>
            </div>
          ) : null}
          <Button type="submit" size="lg" className="w-full" loading={isPending}>
            {t.auth('login')}
          </Button>
        </form>

        {googleEnabled && (
          <div className="mt-4">
            <GoogleSignInButton returnUrl={returnUrl} />
          </div>
        )}

        {demoCredentials && (
          <div className="mt-4 rounded-xl bg-bg-surface px-3.5 py-3 text-[13px] leading-[19px] break-words text-text-subtle shadow-hairline">
            <p className="font-medium text-text-main">{t.auth('demoCredentials')}</p>
            <p>
              {demoCredentials.email} / {demoCredentials.password}
            </p>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13.5px] leading-5 text-text-muted">
        {demoCredentials ? (
          <p>{t.auth('demoCredentialsHint')}</p>
        ) : (
          <Link href={authConfig.routes.forgotPassword} className={entryLinkClassName}>
            {t.auth('forgotPassword')}
          </Link>
        )}
        {registrationEnabled ? (
          <p>
            {t.auth('noAccount')}{' '}
            <Link
              href={withReturnUrl(authConfig.routes.register, returnUrl)}
              className={entryLinkClassName}
            >
              {t.auth('createAnAccount')}
            </Link>
          </p>
        ) : (
          <p>{t.auth('inviteOnly')}</p>
        )}
      </div>
    </>
  );
}
