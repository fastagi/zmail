import { PageBody } from '@/components/common/page';
import { MailDomainStatus } from '@/features/mailbox/components/mail-domain-status';

export default function MailDomainPage() {
  return (
    <PageBody>
      <MailDomainStatus />
    </PageBody>
  );
}
