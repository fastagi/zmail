import { PageBody } from '@/components/common/page';
import { SharedMailboxesAdmin } from '@/features/mailbox/components/admin/shared-mailboxes-admin';

export default function AdminMailboxesPage() {
  return (
    <PageBody>
      <SharedMailboxesAdmin />
    </PageBody>
  );
}
