import { describe, expect, it, vi } from 'vitest';

import AccountPage from '@/app/(protected)/(console)/console/account/page';
import SettingsPage from '@/app/(protected)/(console)/console/settings/page';

const redirect = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ redirect }));

describe('former settings addresses', () => {
  it.each([
    [undefined, '/console/account/profile'],
    ['unknown', '/console/account/profile'],
    [['security', 'api'], '/console/account/profile'],
    ['profile', '/console/account/profile'],
    ['organizations', '/console/account/spaces'],
    ['preferences', '/console/account/preferences'],
    ['notifications', '/console/account/notifications'],
    ['security', '/console/account/security'],
    ['mail-clients', '/console/account/apps'],
    ['api', '/console/developers?tab=api-keys'],
  ])('sends ?tab=%s to %s', async (tab, destination) => {
    await SettingsPage({ searchParams: Promise.resolve({ tab }) });
    expect(redirect).toHaveBeenLastCalledWith(destination);
  });

  it('opens the account on the profile', () => {
    AccountPage();
    expect(redirect).toHaveBeenLastCalledWith('/console/account/profile');
  });
});
