import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TeamSetupCard } from '@/features/organization/components/team-setup-card';
import { readInvitationFragment } from '@/features/organization/utils/pending-invitation';
import { CLIENT_MESSAGE_NAMESPACES } from '@/i18n/client-message-namespaces';
import { selectMessageNamespaces } from '@/i18n/message-selection';
import { messages } from '@/i18n/modules';

const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
}));
const state = vi.hoisted(() => ({
  create: { error: null as unknown, isPending: false, mutate: vi.fn(), reset: vi.fn() },
  personal: { error: null as unknown, isPending: false, mutate: vi.fn(), reset: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, prefetch: vi.fn() }),
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useCreateOrganization: () => state.create,
  useEnsurePersonalOrganization: () => state.personal,
}));

function renderWithMessages(children: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      {children}
    </NextIntlClientProvider>
  );
}

function succeed(mutation: { mutate: ReturnType<typeof vi.fn> }, organization: { id: number; kind?: string }) {
  const [, options] = mutation.mutate.mock.calls[0] as [
    unknown,
    { onSuccess: (value: unknown) => void },
  ];
  act(() => options.onSuccess(organization));
}

describe('onboarding a new user into a team', () => {
  beforeEach(() => {
    nav.push.mockReset();
    nav.replace.mockReset();
    for (const mutation of [state.create, state.personal]) {
      mutation.error = null;
      mutation.isPending = false;
      mutation.mutate.mockReset();
      mutation.reset.mockReset();
    }
  });

  it('names the team in one field and goes on to create the first mailbox', () => {
    renderWithMessages(<TeamSetupCard />);

    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: '  Acme  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create team' }));

    expect(state.create.mutate).toHaveBeenCalledWith(
      { name: 'Acme' },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
    succeed(state.create, { id: 7 });
    expect(nav.push).toHaveBeenCalledWith('/console/mailboxes?org=7&new=mailbox');
  });

  it('has its copy on the console routes that show it (home and inbox)', () => {
    const consoleMessages = selectMessageNamespaces(messages, [
      ...CLIENT_MESSAGE_NAMESPACES.global,
      ...CLIENT_MESSAGE_NAMESPACES.console,
    ]);
    render(
      <NextIntlClientProvider
        locale="en-US"
        messages={consoleMessages as unknown as AbstractIntlMessages}
      >
        <TeamSetupCard />
      </NextIntlClientProvider>
    );

    expect(screen.getByLabelText('Team name')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create team' })).toBeInTheDocument();
  });

  it('refuses a one-letter team name without calling the API', () => {
    renderWithMessages(<TeamSetupCard />);

    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create team' }));

    expect(state.create.mutate).not.toHaveBeenCalled();
    expect(screen.getByText(/between 2 and 100 characters/u)).toBeInTheDocument();
  });

  it('opens the personal space on its inbox for someone who wants only their own mail', () => {
    renderWithMessages(<TeamSetupCard />);

    fireEvent.click(screen.getByRole('button', { name: 'Open Personal' }));
    succeed(state.personal, { id: 3, kind: 'personal' });
    expect(nav.push).toHaveBeenCalledWith('/console/mailboxes?org=3');
  });

  it('reads the invitation token from the link fragment only', () => {
    expect(readInvitationFragment('#oinv_abc.def%2B%2F%3D')).toBe('oinv_abc.def+/=');
    expect(readInvitationFragment('')).toBeNull();
    expect(readInvitationFragment('#')).toBeNull();
    expect(readInvitationFragment('#%E0%A4%A')).toBeNull();
  });
});
