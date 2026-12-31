'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { getMailZoneDnsRoute } from '@/constants/routes';
import { RowMenu, StatusDot } from '@/features/mailbox/components/admin/parts';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { useDeleteMailZone } from '@/features/mailbox/hooks/use-mailbox';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import type { MailZone } from '@/features/mailbox/types';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { useT } from '@/i18n';

/**
 * A managed zone no domain uses: its DNS can still be edited, and it can be removed from Zmail
 * once the registrar no longer points at Cloudflare.
 */
export function ZoneCard({ zone, canManage }: { zone: MailZone; canManage: boolean }) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const remove = useDeleteMailZone(organizationId);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = `mail-zone-${zone.id}`;
  const active = zone.status === 'active';

  const confirm = async () => {
    setError(null);
    try {
      await remove.mutateAsync(zone.id);
      setConfirmRemove(false);
      toast.success(t('domain.zoneRemoved'));
    } catch (failure) {
      setConfirmRemove(false);
      if (
        failure instanceof ApiError &&
        failure.errorCode === ApiErrorCode.MAILBOX_ZONE_STILL_DELEGATED
      ) {
        setError(
          zone.original_name_servers.length > 0
            ? t('domain.zoneStillDelegated', {
                zone: zone.name,
                servers: zone.original_name_servers.join(', '),
              })
            : t('domain.zoneStillDelegatedUnknown', { zone: zone.name })
        );
      } else {
        setError(t(resolveMailboxErrorKey(failure)));
      }
    }
  };

  return (
    <article aria-labelledby={headingId} data-zone={zone.name}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3">
        <div className="min-w-0 flex-[1_1_240px]">
          <h3 id={headingId} className="text-sm font-medium break-all text-text-main">
            {zone.name}
          </h3>
          <p className="mt-0.5 text-[13px] text-text-muted">{t('domain.zoneUnused')}</p>
        </div>
        <StatusDot tone={active ? 'good' : 'waiting'}>
          {t(active ? 'domain.zoneStatusActive' : 'domain.zoneStatusPending')}
        </StatusDot>
        <div className="flex flex-wrap items-center gap-1 sm:ml-auto">
          <Button asChild size="sm" variant="ghost">
            <Link href={mailOrganizationHref(getMailZoneDnsRoute(zone.id), organizationId)}>
              {t('domain.dnsRecords')}
            </Link>
          </Button>
          {canManage ? (
            <RowMenu
              label={t('admin.moreActions', { address: zone.name })}
              disabled={remove.isPending}
            >
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirmRemove(true)}>
                <Trash2 />
                {t('domain.zoneRemoveAction')}
              </DropdownMenuItem>
            </RowMenu>
          ) : null}
        </div>
      </div>
      {error ? (
        <p role="alert" className="pb-4 text-sm break-words text-error">
          {error}
        </p>
      ) : null}
      {confirmRemove ? (
        <Dialog open onOpenChange={open => !open && !remove.isPending && setConfirmRemove(false)}>
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>{t('domain.zoneRemoveTitle', { zone: zone.name })}</DialogTitle>
              <DialogDescription>
                {t('domain.zoneRemoveDescription', { zone: zone.name })}
              </DialogDescription>
            </DialogHeader>
            <DialogBody />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={remove.isPending}
                onClick={() => setConfirmRemove(false)}
              >
                {t('actions.cancel')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                loading={remove.isPending}
                onClick={() => void confirm()}
              >
                {t('domain.zoneRemoveAction')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </article>
  );
}
