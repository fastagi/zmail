'use client';

import { useRouter } from 'next/navigation';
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
import { ROUTES } from '@/constants/routes';
import {
  useForgetOrganization,
  useOrganizationContext,
  useRemoveOrganizationMember,
} from '@/features/organization/hooks/use-organizations';
import { resolveOrganizationErrorKey } from '@/features/organization/utils/organization-error';
import { useT } from '@/i18n';

/**
 * Confirms leaving a team. Any member but the owner may; afterwards the team is forgotten here and
 * the remaining spaces are shown.
 */
export function LeaveTeamDialog({
  organizationId,
  name,
  open,
  onClose,
}: {
  organizationId: number;
  name: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT('organization');
  const common = useT('common');
  const router = useRouter();
  // Leaving removes the caller's own membership, whose id only the team's context names.
  const context = useOrganizationContext(organizationId);
  const leave = useRemoveOrganizationMember(organizationId);
  const forgetOrganization = useForgetOrganization();

  const close = () => {
    onClose();
    leave.reset();
  };
  const error = leave.error ?? context.error;
  const confirm = () => {
    if (!context.data) return;
    leave.mutate(context.data.membership_id, {
      onSuccess: () => {
        toast.success(t('leaveOrganizationSuccess'));
        close();
        forgetOrganization(organizationId);
        router.push(ROUTES.CONSOLE.ACCOUNT_SPACES);
      },
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next && !leave.isPending) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('leaveOrganizationTitle')}</DialogTitle>
          <DialogDescription>{t('leaveOrganizationDescription')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{t(resolveOrganizationErrorKey(error))}</AlertDescription>
            </Alert>
          ) : null}
          <p className="text-sm font-medium">{name}</p>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={leave.isPending}>
              {common('cancel')}
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={!context.data}
            loading={leave.isPending}
            onClick={confirm}
          >
            {t('leaveOrganization')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
