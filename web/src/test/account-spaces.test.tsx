import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountSpaces } from '@/features/organization/components/account-spaces';
import {
  readStartOrganization,
  writeStartOrganization,
} from '@/features/organization/utils/active-organization';
import {
  stashPendingInvitation,
  takePendingInvitation,
} from '@/features/organization/utils/pending-invitation';
import { ClientErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { messages } from '@/i18n/modules';

const nav = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams() }));
const state = vi.hoisted(() => {
  const mutation = () => ({
    error: null as unknown,
    isPending: false,
    mutate: vi.fn(),
    reset: vi.fn(),
  });
  return {
    organizations: {
      data: undefined as unknown,
      error: null as unknown,
      isPending: false,
      refetch: vi.fn(),
    },
    create: mutation(),
    accept: mutation(),
    remove: mutation(),
    removeFrom: vi.fn(),
    forget: vi.fn(),
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push }),
  useSearchParams: () => nav.params,
  usePathname: () => '/console/account/spaces',
}));
vi.mock('@/features/auth/store/auth-store', () => ({
  useCurrentUser: () => ({ id: '5', name: 'Ada', email: 'ada@example.com' }),
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useOrganizations: () => state.organizations,
  useOrganizationContext: () => ({ data: { membership_id: 91 }, error: null }),
  useCreateOrganization: () => state.create,
  useAcceptOrganizationInvitation: () => state.accept,
  useRemoveOrganizationMember: (organizationId: number) => {
    state.removeFrom(organizationId);
    return state.remove;
  },
  useForgetOrganization: () => state.forget,
  useEnsurePersonalOrganization: () => state.create,
}));

function space(id: number, name: string, role: string, kind = 'team') {
  return { id, name, slug: name.toLowerCase(), role, kind };
}

function renderSpaces() {
  return render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      <AccountSpaces />
    </NextIntlClientProvider>
  );
}

function succeed(mutation: { mutate: ReturnType<typeof vi.fn> }, value?: unknown) {
  const [, options] = mutation.mutate.mock.calls[0] as [
    unknown,
    { onSuccess: (value: unknown) => void },
  ];
  act(() => options.onSuccess(value));
}

const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement;

describe('account spaces', () => {
  beforeEach(() => {
    nav.push.mockReset();
    nav.params = new URLSearchParams();
    state.organizations.error = null;
    state.organizations.data = {
      items: [
        space(7, 'Acme', 'owner'),
        space(8, 'Atlas', 'member'),
        space(9, 'Orbit', 'admin'),
        space(3, 'ada', 'owner', 'personal'),
      ],
    };
    for (const mutation of [state.create, state.accept, state.remove]) mutation.mutate.mockReset();
    state.forget.mockReset();
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it('lists Personal first, then each team with the role and what it allows', () => {
    renderSpaces();

    const rows = within(screen.getByRole('list', { name: 'Your spaces' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Personal');
    expect(rows[0]).toHaveTextContent('Only you');
    expect(screen.getByRole('link', { name: 'Open Personal' })).toHaveAttribute(
      'href',
      '/console/mailboxes?org=3'
    );
    expect(screen.getByRole('link', { name: 'Open Acme' })).toHaveAttribute(
      'href',
      '/console?org=7'
    );
    expect(row('Acme')).toHaveTextContent('Owner');
    expect(screen.getByRole('link', { name: 'Manage Acme' })).toHaveAttribute(
      'href',
      '/console/admin/settings?org=7'
    );
    // An owner has to hand the team over first, and a member has nothing to manage.
    expect(screen.queryByRole('button', { name: 'Leave Acme' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave Orbit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave Atlas' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Manage Atlas' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Leave Personal' })).not.toBeInTheDocument();
  });

  it('leaves a team by its own membership, after asking', () => {
    renderSpaces();
    fireEvent.click(screen.getByRole('button', { name: 'Leave Atlas' }));
    const dialog = screen.getByRole('dialog', { name: 'Leave this team' });
    expect(dialog).toHaveTextContent('Atlas');
    expect(state.remove.mutate).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave team' }));
    expect(state.removeFrom).toHaveBeenLastCalledWith(8);
    expect(state.remove.mutate).toHaveBeenCalledWith(91, expect.anything());
    succeed(state.remove);
    expect(state.forget).toHaveBeenCalledWith(8);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('starts in the last space used unless one is chosen', () => {
    renderSpaces();
    const start = screen.getByRole('combobox', { name: 'Open Zmail in' });
    expect(start).toHaveTextContent('The last one I used');

    fireEvent.click(start);
    fireEvent.click(screen.getByRole('option', { name: 'Atlas' }));
    expect(readStartOrganization()).toBe(8);
    expect(start).toHaveTextContent('Atlas');

    fireEvent.click(start);
    fireEvent.click(screen.getByRole('option', { name: 'The last one I used' }));
    expect(readStartOrganization()).toBeNull();
  });

  it('shows the stored start, and ignores one the caller has left', () => {
    writeStartOrganization(3);
    const view = renderSpaces();
    expect(screen.getByRole('combobox', { name: 'Open Zmail in' })).toHaveTextContent('Personal');
    view.unmount();

    writeStartOrganization(99);
    renderSpaces();
    expect(screen.getByRole('combobox', { name: 'Open Zmail in' })).toHaveTextContent(
      'The last one I used'
    );
  });

  it('opens a new team once it is created', () => {
    renderSpaces();
    fireEvent.click(screen.getByRole('button', { name: 'Create a team' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(dialog.querySelector('input[name="name"]') as HTMLInputElement, {
      target: { value: 'Nova' },
    });
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement);
    succeed(state.create, space(12, 'Nova', 'owner'));
    expect(nav.push).toHaveBeenCalledWith('/console?org=12');
  });

  it('opens the accept dialog with the token an invitation link left in this tab', () => {
    stashPendingInvitation('oinv_secret.value');
    nav.params = new URLSearchParams('accept=1');
    renderSpaces();

    expect(screen.queryByLabelText('One-time token')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Join/ }));
    expect(state.accept.mutate).toHaveBeenCalledWith(
      { token: 'oinv_secret.value' },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
    succeed(state.accept, { id: 9 });
    // Joined, the invitee starts in the team's mail, and the token is gone from the tab.
    expect(nav.push).toHaveBeenCalledWith('/console/mailboxes?org=9');
    expect(takePendingInvitation()).toBeNull();
  });

  it('leaves the accept dialog closed without a stored token', () => {
    nav.params = new URLSearchParams('accept=1');
    renderSpaces();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says so when there is no team yet', () => {
    state.organizations.data = { items: [space(3, 'ada', 'owner', 'personal')] };
    renderSpaces();
    expect(screen.getByText(/You are not in a team yet/)).toBeInTheDocument();
  });

  it('uses local copy for malformed successful responses', () => {
    state.organizations.data = undefined;
    state.organizations.error = new ApiError('raw parser detail', ClientErrorCode.INVALID_RESPONSE);
    renderSpaces();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'returned data this client cannot recognize'
    );
    expect(screen.queryByText('raw parser detail')).not.toBeInTheDocument();
  });
});
