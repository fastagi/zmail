'use client';

import { useId, useState } from 'react';
import { toast } from 'sonner';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  useOrganizationMembers,
  useTransferOrganizationOwnership,
} from '@/features/organization/hooks/use-organizations';
import { resolveOrganizationErrorKey } from '@/features/organization/utils/organization-error';
import { useT } from '@/i18n';

/** Hands the team to another member; the owner becomes an admin. Owners only. */
export function TransferOwnershipDialog({
  organizationId,
  open,
  onClose,
}: {
  organizationId: number;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT('organization');
  const common = useT('common');
  const id = useId();
  const members = useOrganizationMembers(organizationId, open);
  const transfer = useTransferOrganizationOwnership(organizationId);
  const [memberId, setMemberId] = useState('');
  const candidates = members.data?.items.filter(member => member.role !== 'owner') ?? [];
  const error = transfer.error ?? members.error;

  const close = () => {
    setMemberId('');
    transfer.reset();
    onClose();
  };
  const confirm = () =>
    transfer.mutate(
      { new_owner_member_id: Number(memberId) },
      {
        onSuccess: () => {
          toast.success(t('transferOwnershipSuccess'));
          close();
        },
      }
    );

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next && !transfer.isPending) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('transferOwnershipTitle')}</DialogTitle>
          <DialogDescription>{t('transferOwnershipDescription')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{t(resolveOrganizationErrorKey(error))}</AlertDescription>
            </Alert>
          ) : null}
          {members.data && candidates.length === 0 ? (
            <p className="text-sm text-text-muted">{t('team.transferNobody')}</p>
          ) : (
            <div className="space-y-2">
              <Label htmlFor={id}>{t('team.newOwner')}</Label>
              <Select
                value={memberId}
                disabled={transfer.isPending || candidates.length === 0}
                onValueChange={setMemberId}
              >
                <SelectTrigger id={id} className="w-full">
                  <SelectValue placeholder={t('team.newOwnerPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  {candidates.map(member => (
                    <SelectItem key={member.id} value={String(member.id)}>
                      {member.nickname || member.username}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={transfer.isPending}>
              {common('cancel')}
            </Button>
          </DialogClose>
          <Button
            type="button"
            loading={transfer.isPending}
            disabled={memberId === ''}
            onClick={confirm}
          >
            {t('transferOwnership')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
