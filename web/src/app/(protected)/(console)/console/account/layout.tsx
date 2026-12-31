import type { PropsWithChildren } from 'react';
import { getMessages } from 'next-intl/server';

import { PageBody } from '@/components/common/page';
import { isWebFeatureEnabled } from '@/config/features';
import { CLIENT_MESSAGE_NAMESPACES } from '@/i18n/client-message-namespaces';
import { selectMessageNamespaces } from '@/i18n/message-selection';
import { RouteMessagesProvider } from '@/i18n/route-messages-provider';

/** The settings of the signed-in person, the same in every space. */
export default async function AccountLayout({ children }: PropsWithChildren) {
  const messages = selectMessageNamespaces(await getMessages(), [
    ...CLIENT_MESSAGE_NAMESPACES.account,
    ...(isWebFeatureEnabled('setting') ? CLIENT_MESSAGE_NAMESPACES.setting : []),
  ]);
  return (
    <RouteMessagesProvider additionalMessages={messages}>
      <PageBody narrow>{children}</PageBody>
    </RouteMessagesProvider>
  );
}
