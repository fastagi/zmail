'use client';

import { useState } from 'react';

import { EntryHeading } from '@/components/features/site/entry-frame';
import { Button } from '@/components/ui/button';
import { MAIL_UNSUBSCRIBE_TOKEN_PATTERN } from '@/features/mailbox/schemas';
import { useT } from '@/i18n';

type State = 'ready' | 'pending' | 'done' | 'invalid' | 'failed';

/** Confirms an unsubscribe link with one button; it never shows whose address it is. */
export function UnsubscribePanel({ token }: { token: string }) {
  const t = useT('mailbox');
  const [state, setState] = useState<State>(() =>
    MAIL_UNSUBSCRIBE_TOKEN_PATTERN.test(token) ? 'ready' : 'invalid'
  );

  const confirm = async () => {
    setState('pending');
    try {
      const response = await fetch(`/api/mail-unsubscribes/${token}`, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      setState(response.ok ? 'done' : response.status === 404 ? 'invalid' : 'failed');
    } catch {
      setState('failed');
    }
  };

  const done = state === 'done';
  const invalid = state === 'invalid';
  const title = done ? 'doneTitle' : invalid ? 'invalidTitle' : 'title';
  const description = done
    ? 'doneDescription'
    : invalid
      ? 'invalidDescription'
      : state === 'failed'
        ? 'failed'
        : 'description';
  return (
    <>
      <EntryHeading
        title={t(`unsubscribe.${title}`)}
        description={<span role="status">{t(`unsubscribe.${description}`)}</span>}
      />
      {done || invalid ? null : (
        <>
          <Button
            type="button"
            size="lg"
            className="w-full"
            loading={state === 'pending'}
            onClick={() => void confirm()}
          >
            {t('unsubscribe.confirm')}
          </Button>
          <p className="text-[13.5px] leading-5 text-text-muted">{t('unsubscribe.hint')}</p>
        </>
      )}
    </>
  );
}
