'use client';

import type { ReactNode } from 'react';

import {
  MailOrganizationBoundary,
  MailPageHeader,
} from '@/features/mailbox/components/mail-organization';
import {
  useMailOrganization,
  type MailOrganization,
} from '@/features/mailbox/hooks/use-mail-organization';

/**
 * A management page of the active team. Until the team is known the page has only its title; then
 * the content draws its own header, since the header's actions act on the content's state.
 */
export function AdminPage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: (organization: MailOrganization) => ReactNode;
}) {
  const scope = useMailOrganization();
  return (
    <>
      {scope.status === 'ready' ? null : <MailPageHeader title={title} description={description} />}
      <MailOrganizationBoundary scope={scope}>{children}</MailOrganizationBoundary>
    </>
  );
}
