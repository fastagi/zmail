import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SESConnectionPanel,
  sesConnectionErrorKey,
} from '@/features/mailbox/components/ses-connection';
import type { MailDomain, SESConnection } from '@/features/mailbox/types';
import { ApiErrorCode } from '@/http/codes';
import request, { ApiError } from '@/http/request';
import { messages } from '@/i18n/modules';

const english = messages as unknown as AbstractIntlMessages;

describe('organization Amazon SES connection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('connects with trimmed credentials and clears the secret field', async () => {
    vi.spyOn(request, 'get').mockResolvedValue({ connection: null });
    const put = vi.spyOn(request, 'put').mockResolvedValue({ connection: connection() });
    renderPanel([]);

    const key = await screen.findByLabelText('Access key ID');
    fireEvent.change(key, { target: { value: ' AKIAABCDEFGHIJKLMNOP ' } });
    fireEvent.change(screen.getByLabelText('Secret access key'), {
      target: { value: 'a'.repeat(40) },
    });
    fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'EU-West-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and connect' }));

    await screen.findByText('Amazon SES is connected. Bind a domain below to send through it.');
    expect(put).toHaveBeenCalledWith(
      '/mail-ses-connection',
      {
        access_key_id: 'AKIAABCDEFGHIJKLMNOP',
        secret_access_key: 'a'.repeat(40),
        region: 'eu-west-1',
      },
      { headers: { 'Organization-Id': '1' } }
    );
    // The stored status replaces the form; the secret is gone from the page.
    expect(screen.getByText('AKIA************MNOP')).toBeTruthy();
    expect(screen.queryByLabelText('Secret access key')).toBeNull();
  });

  it('shows the masked status, sandbox warning, and an actionable rejection', async () => {
    vi.spyOn(request, 'get').mockResolvedValue({
      connection: connection({ production_access: false, sending_enabled: false }),
    });
    vi.spyOn(request, 'post').mockRejectedValue(
      new ApiError('denied', ApiErrorCode.MAILBOX_SES_CREDENTIALS_REJECTED)
    );
    renderPanel([domain(7, false)]);

    expect(await screen.findByText('AKIA************MNOP')).toBeTruthy();
    expect(screen.getByText('Sending paused')).toBeTruthy();
    expect(screen.getByText('Sandbox: sends only to verified recipients')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Verify again' }));
    await screen.findByText(/Amazon SES did not accept these credentials/);
  });

  it('binds and unbinds domains, and blocks disconnect while one is bound', async () => {
    vi.spyOn(request, 'get').mockResolvedValue({ connection: connection() });
    const put = vi.spyOn(request, 'put').mockResolvedValue(domain(7, true));
    const remove = vi.spyOn(request, 'delete').mockResolvedValue(undefined);
    const { rerender, client } = renderPanel([domain(7, false), domain(8, true)]);

    await screen.findByText('AKIA************MNOP');
    expect((screen.getByRole('button', { name: 'Disconnect' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(screen.getByText('Stop using SES on every domain before disconnecting.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Send through SES · a7.example.com' }));
    await screen.findByText('a7.example.com now sends through your Amazon SES account.');
    expect(put).toHaveBeenCalledWith('/mail-ses-connection/domains/7', undefined, {
      headers: { 'Organization-Id': '1' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Stop using SES · a8.example.com' }));
    await screen.findByText('a8.example.com sends through this service again.');
    expect(remove).toHaveBeenCalledWith('/mail-ses-connection/domains/8', {
      headers: { 'Organization-Id': '1' },
    });

    rerender(wrap(client, [domain(7, false), domain(8, false)]));
    const disconnect = screen.getByRole('button', { name: 'Disconnect' }) as HTMLButtonElement;
    expect(disconnect.disabled).toBe(false);
    fireEvent.click(disconnect);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm disconnect' }));
    await waitFor(() =>
      expect(remove).toHaveBeenCalledWith('/mail-ses-connection', {
        headers: { 'Organization-Id': '1' },
      })
    );
    expect(await screen.findByLabelText('Access key ID')).toBeTruthy();
  });

  it('maps every SES error code to its own message', () => {
    const cases: Array<[string, string]> = [
      [ApiErrorCode.MAILBOX_SES_CREDENTIALS_REJECTED, 'domain.sesCredentialsRejected'],
      [ApiErrorCode.MAILBOX_SES_CONFIGURATION_SET_NOT_FOUND, 'domain.sesConfigurationSetNotFound'],
      [ApiErrorCode.MAILBOX_SES_IDENTITY_NOT_VERIFIED, 'domain.sesIdentityNotVerified'],
      [ApiErrorCode.MAILBOX_SES_PROVIDER_FAILED, 'domain.sesProviderFailed'],
      [ApiErrorCode.MAILBOX_SES_CONNECTION_IN_USE, 'domain.sesInUse'],
      [ApiErrorCode.COMMON_RATE_LIMITED, 'domain.sesRateLimited'],
      [ApiErrorCode.COMMON_VALIDATION_FAILED, 'domain.sesInvalid'],
    ];
    for (const [code, key] of cases) {
      expect(sesConnectionErrorKey(new ApiError('x', code))).toBe(key);
    }
  });
});

function renderPanel(domains: MailDomain[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(wrap(client, domains));
  return { ...view, client };
}

function wrap(client: QueryClient, domains: MailDomain[]) {
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en-US" messages={english} timeZone="UTC">
        <SESConnectionPanel organizationId={1} domains={domains} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function connection(overrides: Partial<SESConnection> = {}): SESConnection {
  return {
    id: '7b0f6f2e-62c4-4b0e-9b77-0a2b5c1d9e10',
    region: 'eu-west-1',
    access_key_id_masked: 'AKIA************MNOP',
    configuration_set: '',
    sending_enabled: true,
    production_access: true,
    enforcement_status: 'HEALTHY',
    max_24_hour_send: 50000,
    max_send_rate: 14,
    verified_at: '2026-12-09T10:00:00Z',
    created_at: '2026-12-09T10:00:00Z',
    updated_at: '2026-12-09T10:00:00Z',
    ...overrides,
  };
}

function domain(id: number, bound: boolean): MailDomain {
  return {
    id,
    name: `a${id}.example.com`,
    zone_name: `a${id}.example.com`,
    capability: 'send_receive',
    zone: null,
    status: 'verified',
    records: [],
    setting_up: false,
    zone_check_limited: false,
    ses_connection_bound: bound,
    checked_at: null,
    verified_at: null,
    created_at: '2026-12-01T10:00:00Z',
  };
}
