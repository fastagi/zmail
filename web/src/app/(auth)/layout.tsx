import type { PropsWithChildren } from 'react';
import { getMessages } from 'next-intl/server';

import { LanguageSwitcher } from '@/components/common';
import { EntryFrame, entryMainClassName } from '@/components/features/site/entry-frame';
import { ThemeToggle } from '@/components/theme-toggle';
import { Toaster } from '@/components/ui/sonner';
import { CLIENT_MESSAGE_NAMESPACES } from '@/i18n/client-message-namespaces';
import { selectMessageNamespaces } from '@/i18n/message-selection';
import { RouteMessagesProvider } from '@/i18n/route-messages-provider';
import { QueryProvider } from '@/providers/query-provider';

/** Sign in, create an account, reset a password: one form in the middle of a quiet page. */
export default async function AuthLayout({ children }: PropsWithChildren) {
  const clientMessages = selectMessageNamespaces(
    await getMessages(),
    CLIENT_MESSAGE_NAMESPACES.auth
  );

  return (
    <RouteMessagesProvider additionalMessages={clientMessages}>
      <EntryFrame
        actions={
          <>
            <ThemeToggle />
            <LanguageSwitcher />
          </>
        }
      >
        <main className={entryMainClassName}>
          <QueryProvider>{children}</QueryProvider>
        </main>
      </EntryFrame>
      <Toaster richColors position="top-right" />
    </RouteMessagesProvider>
  );
}
