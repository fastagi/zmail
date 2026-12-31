import type { PropsWithChildren } from 'react';
import { notFound } from 'next/navigation';
import { getMessages } from 'next-intl/server';

import { isWebFeatureEnabled } from '@/config/features';
import { CLIENT_MESSAGE_NAMESPACES } from '@/i18n/client-message-namespaces';
import { selectMessageNamespaces } from '@/i18n/message-selection';
import { RouteMessagesProvider } from '@/i18n/route-messages-provider';

/** The caller's own mail accounts: needs the mailbox feature, and spaces to keep them in. */
export default async function AccountsLayout({ children }: PropsWithChildren) {
  if (!isWebFeatureEnabled('mailbox') || !isWebFeatureEnabled('organization')) notFound();
  const messages = selectMessageNamespaces(await getMessages(), CLIENT_MESSAGE_NAMESPACES.mailbox);
  return <RouteMessagesProvider additionalMessages={messages}>{children}</RouteMessagesProvider>;
}
