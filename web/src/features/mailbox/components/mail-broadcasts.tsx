'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertCircle } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { BroadcastDetail } from '@/features/mailbox/components/broadcasts/broadcast-detail';
import { BroadcastEditor } from '@/features/mailbox/components/broadcasts/broadcast-editor';
import { BroadcastList } from '@/features/mailbox/components/broadcasts/broadcast-list';
import {
  BROADCAST_TEMPLATE_PARAM,
  OPEN_BROADCAST_PARAM,
} from '@/features/mailbox/components/broadcasts/broadcast-params';
import { BackButton } from '@/features/mailbox/components/broadcasts/broadcast-shared';
import {
  MailOrganizationBoundary,
  MailPageHeader,
  useMailOrganizationId,
} from '@/features/mailbox/components/mail-organization';
import { ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { useMailBroadcast } from '@/features/mailbox/hooks/use-mail-broadcasts';
import {
  useMailOrganization,
  type MailOrganization,
} from '@/features/mailbox/hooks/use-mail-organization';
import { useMailboxDomains } from '@/features/mailbox/hooks/use-mailbox';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

/**
 * Broadcasts console: drafts, sending, scheduling, progress, and per-recipient outcomes. The
 * worker sends in the background; running broadcasts refresh on their own.
 */
export function MailBroadcasts() {
  const t = useT('mailbox');
  const scope = useMailOrganization();
  return (
    <div className="flex flex-col gap-6">
      {scope.status === 'ready' ? null : (
        <MailPageHeader title={t('broadcasts.title')} description={t('broadcasts.description')} />
      )}
      <MailOrganizationBoundary scope={scope}>
        {organization => <BroadcastWorkspace organization={organization} />}
      </MailOrganizationBoundary>
    </div>
  );
}

type View =
  | { kind: 'list' }
  /** `template` is the one asked for in the address: null when it cannot be an id. */
  | { kind: 'new'; template?: number | null }
  | { kind: 'open'; broadcastId: number };

const idPattern = /^[1-9]\d{0,15}$/u;

/**
 * Everyone here has the broadcasts grant. Starting and resuming needs `send` on the sender
 * mailbox, for owners and admins too; they alone stop a broadcast without it.
 */
function BroadcastWorkspace({ organization }: { organization: MailOrganization }) {
  const { canManage } = organization;
  const canWrite = organization.features.templates;
  const t = useT('mailbox');
  const domains = useMailboxDomains(useMailOrganizationId());
  // A notice links to one broadcast with `open`; the organization stays in `org`.
  const searchParams = useSearchParams();
  const openParam = searchParams.get(OPEN_BROADCAST_PARAM) ?? '';
  const templateParam = searchParams.get(BROADCAST_TEMPLATE_PARAM);
  const [view, setView] = useState<View>(() => {
    if (idPattern.test(openParam)) return { kind: 'open', broadcastId: Number(openParam) };
    if (templateParam === null) return { kind: 'list' };
    return { kind: 'new', template: idPattern.test(templateParam) ? Number(templateParam) : null };
  });
  const enabled = domains.data?.[0]?.broadcasts_enabled ?? true;
  const back = () => setView({ kind: 'list' });

  const notice = enabled ? null : (
    <Alert>
      <AlertCircle className="size-4" aria-hidden="true" />
      <AlertTitle>{t('broadcasts.disabledTitle')}</AlertTitle>
      <AlertDescription>{t('broadcasts.disabledDescription')}</AlertDescription>
    </Alert>
  );

  return (
    <div className="flex flex-col gap-6">
      {view.kind === 'list' ? null : notice}
      {view.kind === 'new' ? (
        <BroadcastEditor
          broadcast={null}
          requestedTemplate={view.template}
          enabled={enabled}
          canWrite={canWrite}
          onBack={back}
          onSaved={broadcastId => setView({ kind: 'open', broadcastId })}
        />
      ) : view.kind === 'open' ? (
        <OpenBroadcast
          broadcastId={view.broadcastId}
          enabled={enabled}
          canWrite={canWrite}
          canManage={canManage}
          onBack={back}
        />
      ) : (
        <BroadcastList
          enabled={enabled}
          notice={notice}
          onCreate={() => setView({ kind: 'new' })}
          onOpen={broadcastId => setView({ kind: 'open', broadcastId })}
        />
      )}
    </div>
  );
}

function OpenBroadcast({
  broadcastId,
  enabled,
  canWrite,
  canManage,
  onBack,
}: {
  broadcastId: number;
  enabled: boolean;
  canWrite: boolean;
  canManage: boolean;
  onBack: () => void;
}) {
  const t = useT('mailbox');
  const broadcast = useMailBroadcast(useMailOrganizationId(), broadcastId);
  if (broadcast.isPending) return <Skeleton className="h-64 w-full" aria-hidden="true" />;
  if (broadcast.error || !broadcast.data) {
    return (
      <div className="space-y-3">
        <BackButton onBack={onBack} />
        <ErrorAlert
          message={t(resolveMailboxErrorKey(broadcast.error))}
          retryLabel={t('actions.retry')}
          onRetry={() => void broadcast.refetch()}
        />
      </div>
    );
  }
  if (broadcast.data.status === 'draft') {
    return (
      <BroadcastEditor
        key={broadcast.data.id}
        broadcast={broadcast.data}
        enabled={enabled}
        canWrite={canWrite}
        onBack={onBack}
        onSaved={() => undefined}
      />
    );
  }
  return <BroadcastDetail broadcast={broadcast.data} canManage={canManage} onBack={onBack} />;
}
