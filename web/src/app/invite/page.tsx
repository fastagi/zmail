'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';

import {
  EntryFrame,
  EntryHeading,
  entryMainClassName,
} from '@/components/features/site/entry-frame';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { withReturnUrl } from '@/features/auth/utils/return-url';
import {
  readInvitationFragment,
  stashPendingInvitation,
} from '@/features/organization/utils/pending-invitation';
import { useT } from '@/i18n';

type InviteStatus = 'checking' | 'unauthenticated' | 'missing';

const acceptTarget = `${ROUTES.CONSOLE.ACCOUNT_SPACES}?accept=1`;

/**
 * Where an invitation mail links: `/invite#<token>`. The token stays out of every URL a server
 * sees; it is kept in this tab while the invitee signs in or signs up, then the Spaces page
 * offers it in the accept dialog.
 */
export default function InvitePage() {
  const router = useRouter();
  const t = useT('organization');
  const resolvedTokenRef = useRef<string | null | undefined>(undefined);
  const [status, setStatus] = useState<InviteStatus>('checking');

  useEffect(() => {
    if (resolvedTokenRef.current === undefined) {
      const fragmentToken = readInvitationFragment(window.location.hash);
      if (fragmentToken !== null) {
        stashPendingInvitation(fragmentToken);
      }
      // Drop the fragment from history before moving on.
      window.history.replaceState(null, '', window.location.pathname);
      resolvedTokenRef.current = fragmentToken;
    }

    if (resolvedTokenRef.current === null) {
      setStatus('missing');
      return;
    }

    const controller = new AbortController();

    fetch('/api/auth/me', {
      credentials: 'include',
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res.ok) {
          router.replace(acceptTarget);
          return;
        }
        setStatus('unauthenticated');
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setStatus('unauthenticated');
      });

    return () => {
      controller.abort();
    };
  }, [router]);

  const registerHref = withReturnUrl(ROUTES.AUTH.REGISTER, acceptTarget);
  const loginHref = withReturnUrl(ROUTES.AUTH.LOGIN, acceptTarget);

  if (status === 'checking') {
    return (
      <EntryFrame>
        <main aria-busy="true" className={entryMainClassName}>
          <p role="status" className="flex items-center gap-2.5 text-sm text-text-muted">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {t('inviteLanding.checking')}
          </p>
        </main>
      </EntryFrame>
    );
  }

  return (
    <EntryFrame>
      <main className={entryMainClassName}>
        {status === 'missing' ? (
          <>
            <EntryHeading
              title={t('inviteLanding.invalidTitle')}
              description={t('inviteLanding.invalidDescription')}
            />
            <Button asChild size="lg" className="w-full">
              <Link href={ROUTES.AUTH.LOGIN}>{t('inviteLanding.goToLogin')}</Link>
            </Button>
          </>
        ) : (
          <>
            <EntryHeading title={t('inviteLanding.title')} description={t('inviteLanding.hint')} />
            <div className="flex flex-col gap-2.5">
              <Button asChild size="lg" className="w-full">
                <Link href={registerHref}>{t('inviteLanding.registerCta')}</Link>
              </Button>
              <Button asChild variant="outline" size="lg" className="w-full">
                <Link href={loginHref}>{t('inviteLanding.loginCta')}</Link>
              </Button>
            </div>
            <p className="text-[13.5px] leading-5 text-text-muted">{t('inviteLanding.privacy')}</p>
          </>
        )}
      </main>
    </EntryFrame>
  );
}
