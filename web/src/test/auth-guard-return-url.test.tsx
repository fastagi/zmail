import { render, waitFor } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { expect, it, vi } from 'vitest';

import { AuthGuard } from '@/features/auth/components/auth-guard';
import { AuthStoreContext, createAuthStore } from '@/features/auth/store/auth-store';
import { messages } from '@/i18n/modules';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  usePathname: () => '/console/mail-templates',
}));

it('signs in on the way to the same address, query included', async () => {
  window.history.pushState(null, '', '/console/mail-templates?view=gallery&template=welcome');
  const store = createAuthStore({ status: 'client-required' }, vi.fn());
  store.setState({ status: 'unauthenticated', user: null });
  render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      <AuthStoreContext.Provider value={store}>
        <AuthGuard>{null}</AuthGuard>
      </AuthStoreContext.Provider>
    </NextIntlClientProvider>
  );
  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith(
      `/login?returnUrl=${encodeURIComponent('/console/mail-templates?view=gallery&template=welcome')}`
    )
  );
});
