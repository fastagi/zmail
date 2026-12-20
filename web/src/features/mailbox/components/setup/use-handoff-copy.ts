'use client';

import { useCurrentUser } from '@/features/auth/store/auth-store';
import type { MailDomain } from '@/features/mailbox/types';
import { nameServersHandoff, recordsHandoff } from '@/features/mailbox/utils/dns-handoff';
import { useT } from '@/i18n';

import type { HandoffContent } from './handoff-dialog';

/** The instructions for whoever manages the domain's DNS, for where its setup stands. */
export function useHandoff(domain: MailDomain): HandoffContent {
  const t = useT('mailbox');
  const user = useCurrentUser();
  const name = [user?.name, user?.email].filter(Boolean).join(', ');
  const contact = name === '' ? '' : t('setup.handoff.contact', { name });
  const servers = domain.zone?.status === 'pending' ? domain.zone.name_servers : null;
  return {
    domain: domain.name,
    subject: t('setup.handoff.subject', { domain: domain.name }),
    text: servers
      ? nameServersHandoff(servers, {
          intro: t('setup.handoff.nameServersBody', { domain: domain.zone?.name ?? domain.name }),
          contact,
        })
      : recordsHandoff(domain.records, {
          intro: t('setup.handoff.body', { domain: domain.name }),
          type: t('setup.records.type'),
          host: t('setup.records.host'),
          value: t('setup.records.value'),
          priority: t('setup.records.priority'),
          current: t('setup.check.now'),
          changeTo: t('setup.check.should'),
          editNote: t('setup.records.spfEdit'),
          hostNote: t('setup.handoff.hostNote'),
          contact,
        }),
  };
}
