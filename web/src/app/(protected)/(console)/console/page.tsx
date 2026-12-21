import { getMessages } from 'next-intl/server';

import { PageBody, PageHeader } from '@/components/common/page';
import { isWebFeatureEnabled } from '@/config/features';
import { LazyTeamOverview } from '@/features/mailbox/components/team-overview-lazy';
import { CLIENT_MESSAGE_NAMESPACES } from '@/i18n/client-message-namespaces';
import { selectMessageNamespaces } from '@/i18n/message-selection';
import type { Messages } from '@/i18n/modules';
import { RouteMessagesProvider } from '@/i18n/route-messages-provider';
import { getT } from '@/i18n/server';

/**
 * A team's overview: what needs attention today, the week's sending, usage, and the setup guide
 * until it is finished. The personal space has no overview; the console layout sends it to its
 * inbox.
 */
export default async function ConsoleHomePage() {
  if (!isWebFeatureEnabled('mailbox')) {
    const t = await getT('console');
    return (
      <PageBody>
        <PageHeader title={t('home.overview.title')} />
      </PageBody>
    );
  }

  const messages = await getMessages();
  const showUsage = isWebFeatureEnabled('usage');
  const additionalMessages = {
    // Choosing the team needs only this part of the large mailbox namespace.
    mailbox: { organization: messages.mailbox.organization },
    ...(showUsage ? selectMessageNamespaces(messages, CLIENT_MESSAGE_NAMESPACES.usage) : {}),
  } as unknown as Partial<Messages>;

  return (
    <RouteMessagesProvider additionalMessages={additionalMessages}>
      <LazyTeamOverview showUsage={showUsage} />
    </RouteMessagesProvider>
  );
}
