import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRegister } from '@/features/auth/hooks/use-auth';
import { FirstRun } from '@/features/organization/components/first-run';
import { CLIENT_MESSAGE_NAMESPACES } from '@/i18n/client-message-namespaces';
import { selectMessageNamespaces } from '@/i18n/message-selection';
import { messages } from '@/i18n/modules';

const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  params: new URLSearchParams(),
}));
const state = vi.hoisted(() => ({
  create: { error: null as unknown, isPending: false, mutate: vi.fn(), reset: vi.fn() },
  personal: { error: null as unknown, isPending: false, mutate: vi.fn() },
  publicMailbox: { data: undefined as { enabled: boolean } | undefined },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  useSearchParams: () => nav.params,
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useCreateOrganization: () => state.create,
  useEnsurePersonalOrganization: () => state.personal,
}));
vi.mock('@/features/mailbox/hooks/use-public-mailbox', () => ({
  usePublicMailboxOptions: () => state.publicMailbox,
}));
vi.mock('@/features/auth/store/auth-store', () => ({
  useAuthStore: {},
  useCurrentUser: () => ({ name: 'Ann Lee', email: 'ann@example.com' }),
}));
vi.mock('@/features/auth/services/auth-service', () => ({
  authService: { register: vi.fn().mockResolvedValue({}) },
}));

/** Only the namespaces the /welcome route sends, so missing copy fails here. */
const routeMessages = selectMessageNamespaces(messages, [
  ...CLIENT_MESSAGE_NAMESPACES.global,
  ...CLIENT_MESSAGE_NAMESPACES.organization,
]);

function renderFirstRun() {
  return render(
    <NextIntlClientProvider
      locale="en-US"
      messages={routeMessages as unknown as AbstractIntlMessages}
    >
      <FirstRun />
    </NextIntlClientProvider>
  );
}

function succeed(mutation: { mutate: ReturnType<typeof vi.fn> }, value: unknown) {
  const [, options] = mutation.mutate.mock.calls[0] as [
    unknown,
    { onSuccess: (value: unknown) => void },
  ];
  act(() => options.onSuccess(value));
}

beforeEach(() => {
  nav.push.mockReset();
  nav.replace.mockReset();
  nav.params = new URLSearchParams();
  state.create.mutate.mockReset();
  state.personal.mutate.mockReset();
  state.personal.error = null;
  state.publicMailbox.data = undefined;
});

describe('first-run page', () => {
  it('opens the personal space on its inbox', () => {
    renderFirstRun();
    fireEvent.click(screen.getByRole('button', { name: 'Open Personal' }));
    succeed(state.personal, { id: 4, kind: 'personal' });
    expect(nav.push).toHaveBeenCalledWith('/console/mailboxes?org=4');
  });

  it('creates a team and opens its overview', () => {
    renderFirstRun();
    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create team' }));
    expect(state.create.mutate).toHaveBeenCalledWith({ name: 'Acme' }, expect.anything());
    succeed(state.create, { id: 7, kind: 'team' });
    expect(nav.push).toHaveBeenCalledWith('/console?org=7');
  });

  it('tells an invited person where to accept, once', () => {
    renderFirstRun();
    expect(screen.getAllByText(/Were you invited/u)).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Account settings, Spaces' })).toHaveAttribute(
      'href',
      '/console/account/spaces'
    );
  });

  it('promises a free address only where the deployment gives them out', () => {
    const { unmount } = renderFirstRun();
    expect(screen.queryByText('Claim a free Zmail address')).toBeNull();
    unmount();
    state.publicMailbox.data = { enabled: true };
    renderFirstRun();
    expect(screen.getByText('Claim a free Zmail address')).toBeInTheDocument();
  });

  it('says so when the personal space cannot be opened', () => {
    state.personal.error = new Error('raw backend detail');
    renderFirstRun();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('raw backend detail')).toBeNull();
  });
});

describe('where a new account lands', () => {
  function RegisterProbe() {
    const { mutate } = useRegister();
    return (
      <button
        type="button"
        onClick={() =>
          mutate({ name: 'Ann', email: 'ann@example.com', password: 'secret-123', code: '123456' })
        }
      >
        register
      </button>
    );
  }

  it.each([
    ['', '/welcome'],
    ['returnUrl=%2Fconsole%2Faccount%2Fspaces%3Faccept%3D1', '/console/account/spaces?accept=1'],
    ['returnUrl=%2F%2Fevil.example', '/console'],
  ])('with "%s" goes to %s', async (query, target) => {
    nav.params = new URLSearchParams(query);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider
          locale="en-US"
          messages={messages as unknown as AbstractIntlMessages}
        >
          <RegisterProbe />
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'register' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith(target));
  });
});
