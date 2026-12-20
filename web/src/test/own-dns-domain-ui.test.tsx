import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { createRef, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ConnectDomainForm } from '@/features/mailbox/components/domains/connect-domain-form';
import { DomainSetupSteps } from '@/features/mailbox/components/domains/domain-records';
import { mailDomainRecordSchema } from '@/features/mailbox/schemas';
import { messages } from '@/i18n/modules';

vi.mock('@/features/mailbox/components/mail-organization', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/mailbox/components/mail-organization')>()),
  useMailOrganizationId: () => 1,
}));

const english = messages as unknown as AbstractIntlMessages;

function renderWithProviders(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en-US" messages={english} timeZone="UTC">
        {node}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function connectForm(ownDNS: boolean) {
  return (
    <ConnectDomainForm
      another={false}
      ownDNS={ownDNS}
      formRef={createRef<HTMLFormElement>()}
      inputRef={createRef<HTMLInputElement>()}
    />
  );
}

describe('own-DNS domain onboarding copy', () => {
  it('reads the ownership record the API lists for an own-DNS domain', () => {
    const record = mailDomainRecordSchema.parse({
      purpose: 'verification',
      type: 'TXT',
      name: '_amazonses.mail.acme.example',
      relative_name: '_amazonses.mail',
      content: 'token',
      status: 'missing',
    });
    expect(record.purpose).toBe('verification');
    expect(record.relative_name).toBe('_amazonses.mail');
  });

  it('explains own-DNS records without Cloudflare on an instance without Cloudflare', () => {
    const { container } = renderWithProviders(connectForm(true));
    const text = container.textContent ?? '';
    expect(text).toContain('Works with any DNS host.');
    expect(text).toContain('you point its MX record at Amazon SES');
    expect(text).not.toContain('Cloudflare');
  });

  it('keeps the Cloudflare copy on a Cloudflare instance', () => {
    const { container } = renderWithProviders(connectForm(false));
    expect(container.textContent).toContain('Cloudflare');
  });

  it('replaces the name server step with publishing records for an own-DNS domain', () => {
    renderWithProviders(<DomainSetupSteps ownDNS current={1} />);
    expect(screen.getByText('Add the records at your DNS host')).toBeTruthy();
    expect(screen.queryByText('Point nameservers to Cloudflare')).toBeNull();
  });
});
