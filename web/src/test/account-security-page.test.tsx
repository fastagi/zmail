import { render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import { expect, it, vi } from 'vitest';

import AccountSecurityPage from '@/app/(protected)/(console)/console/account/security/page';
import { messages } from '@/i18n/modules';

vi.mock('@/config/features', () => ({ isWebFeatureEnabled: () => true }));
vi.mock('@/i18n/server', () => ({
  getT: async () => createTranslator({ locale: 'en-US', messages, namespace: 'account.security' }),
}));
vi.mock('@/features/auth/components/account-security-panel', () => ({
  AccountSecurityPanel: () => null,
}));
vi.mock('@/features/auth/components/two-factor-panel', () => ({ TwoFactorPanel: () => null }));

it('leads from account security to the API keys, which no team is needed for', async () => {
  render(await AccountSecurityPage());
  expect(screen.getByRole('link', { name: 'Manage API keys' })).toHaveAttribute(
    'href',
    '/console/developers?tab=api-keys'
  );
});
