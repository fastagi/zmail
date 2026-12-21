import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import DevelopersPage from '@/app/(protected)/(console)/console/developers/page';
import { messages } from '@/i18n/modules';
import zhHansDeveloper from '@/i18n/modules/developer/zh-Hans';

vi.mock('@/features/developer/components/developer-console', () => ({
  DeveloperConsole: () => <p>Developer console</p>,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/config/features', async importOriginal => ({
  ...(await importOriginal<typeof import('@/config/features')>()),
  isWebFeatureEnabled: () => true,
}));
const grants = vi.hoisted(() => ({ features: undefined as Record<string, boolean> | undefined }));
vi.mock('@/features/mailbox/hooks/use-mail-organization', () => ({
  useChosenMemberFeatures: () => grants.features,
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useOrganizations: () => ({ isError: false, data: { items: [{ id: 12 }] } }),
}));

const memberGrants = {
  broadcasts: false,
  contacts: true,
  templates: true,
  api_keys: true,
  mail_clients: true,
  developer: false,
};

function renderPage() {
  return render(
    <NextIntlClientProvider
      locale="zh-Hans"
      messages={{ ...messages, developer: zhHansDeveloper } as unknown as AbstractIntlMessages}
    >
      <DevelopersPage />
    </NextIntlClientProvider>
  );
}

describe('developer console access', () => {
  it('explains how to get developer access instead of failing on every request', () => {
    grants.features = { ...memberGrants, api_keys: false };
    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent('需要管理员开通开发者授权');
    expect(screen.getByText(/请联系管理员/)).toBeInTheDocument();
    expect(screen.queryByText('Developer console')).not.toBeInTheDocument();
  });

  it('opens for a member with only the API keys grant', () => {
    grants.features = memberGrants;
    renderPage();

    expect(screen.getByText('Developer console')).toBeInTheDocument();
  });

  it('opens for a member with developer access', () => {
    grants.features = { ...memberGrants, api_keys: false, developer: true };
    renderPage();

    expect(screen.getByText('Developer console')).toBeInTheDocument();
  });
});
