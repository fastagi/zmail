import { useSyncExternalStore } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';

import { messages } from '@/i18n/modules';

/** A query string that a mocked router writes and `useSearchParams` follows. */
export function createTestUrl() {
  let search = '';
  const listeners = new Set<() => void>();
  const write = (next: string) => {
    search = next;
    for (const listener of listeners) listener();
  };
  return {
    read: () => new URLSearchParams(search),
    set: write,
    push: (href: string) => write(href.split('?')[1] ?? ''),
    useSearchParams: () => {
      const value = useSyncExternalStore(
        listener => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => search
      );
      return new URLSearchParams(value);
    },
  };
}

export function renderSetup(node: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en-US"
        messages={messages as unknown as AbstractIntlMessages}
      >
        {node}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
