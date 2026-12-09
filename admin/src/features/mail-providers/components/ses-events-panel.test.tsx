import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import '@/i18n';
import { SESEventsPanel } from '@/features/mail-providers/components/ses-events-panel';
import type {
  OperatorMailProvider,
  OperatorSESDeliveryEvents,
} from '@/features/mail-providers/types';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });
}

function withQueryClient(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const unwired: OperatorMailProvider = {
  provider: 'ses',
  configured: true,
  default: true,
  region: 'eu-west-1',
  endpoint_host: 'email.eu-west-1.amazonaws.com',
  configuration_set: 'zmail-events',
  sns_events_configured: false,
  sns_callback_path: '/v1/mail-delivery-events/ses',
  sns_callback_url: 'https://api.example.com/v1/mail-delivery-events/ses',
};

const wired: OperatorMailProvider = { ...unwired, sns_events_configured: true };

const recentEvents: OperatorSESDeliveryEvents = {
  limit: 20,
  last_received_at: '2026-12-09T10:00:00Z',
  events: [
    {
      message_kind: 'mailbox',
      type: 'bounced',
      detail: '5.1.1 general',
      provider_message_id: '0100018c-bounce',
      occurred_at: '2026-12-09T09:59:00Z',
      received_at: '2026-12-09T10:00:00Z',
    },
    {
      message_kind: 'transactional',
      type: 'delivered',
      detail: '',
      provider_message_id: '0100018c-delivery',
      occurred_at: '2026-12-09T09:00:00Z',
      received_at: '2026-12-09T09:00:01Z',
    },
  ],
};

function stubEvents(response: () => Response) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/v1/operator/mail-providers/ses-events')) {
      return Promise.resolve(response());
    }
    return Promise.reject(new Error(`unexpected request ${url}`));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('SESEventsPanel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the setup checklist with the callback URL and variables when SNS is not wired', () => {
    const fetchMock = stubEvents(() => json({}));
    render(withQueryClient(<SESEventsPanel provider={unwired} />));

    expect(screen.getByText('Wire SES delivery events')).toBeInTheDocument();
    expect(screen.getByTestId('ses-callback-url')).toHaveTextContent(
      'https://api.example.com/v1/mail-delivery-events/ses',
    );
    expect(screen.getByText(/Standard Amazon SNS topic in eu-west-1/)).toBeInTheDocument();
    expect(screen.getByText(/configuration set zmail-events/)).toBeInTheDocument();
    expect(screen.getByText('MAILBOX_SES_CONFIGURATION_SET=zmail-events')).toBeInTheDocument();
    expect(screen.getByText('MAILBOX_SES_SNS_TOPIC_ARN=<topic-arn>')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('copies the callback URL', async () => {
    stubEvents(() => json({}));
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(withQueryClient(<SESEventsPanel provider={unwired} />));

    fireEvent.click(screen.getByRole('button', { name: 'Copy callback URL' }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('https://api.example.com/v1/mail-delivery-events/ses'),
    );
  });

  it('falls back to the callback path when APP_URL is not usable', () => {
    stubEvents(() => json({}));
    const withoutURL: OperatorMailProvider = { ...unwired };
    delete withoutURL.sns_callback_url;
    render(withQueryClient(<SESEventsPanel provider={withoutURL} />));

    expect(screen.getByTestId('ses-callback-url')).toHaveTextContent(
      '/v1/mail-delivery-events/ses',
    );
    expect(screen.getByText(/prepend the public HTTPS origin of the API/)).toBeInTheDocument();
  });

  it('warns when APP_URL is not a public HTTPS origin', () => {
    stubEvents(() => json({}));
    render(
      withQueryClient(
        <SESEventsPanel
          provider={{
            ...unwired,
            sns_callback_url: 'http://localhost:8025/v1/mail-delivery-events/ses',
          }}
        />,
      ),
    );
    expect(screen.getByText(/not a public HTTPS origin/)).toBeInTheDocument();
  });

  it('lists recent delivery events without recipients when SNS is wired', async () => {
    stubEvents(() => json({ code: 0, message: 'success', data: recentEvents }));
    render(withQueryClient(<SESEventsPanel provider={wired} />));

    expect(await screen.findByText('Permanent bounce')).toBeInTheDocument();
    expect(screen.getByText('Delivery')).toBeInTheDocument();
    expect(screen.getByText('5.1.1 general')).toBeInTheDocument();
    expect(screen.getByText('0100018c-bounce')).toBeInTheDocument();
    expect(screen.getByText(/Last event received/)).toBeInTheDocument();
    expect(screen.queryByText('Wire SES delivery events')).not.toBeInTheDocument();
  });

  it('says when no delivery event is stored yet', async () => {
    stubEvents(() =>
      json({
        code: 0,
        message: 'success',
        data: { limit: 20, last_received_at: null, events: [] },
      }),
    );
    render(withQueryClient(<SESEventsPanel provider={wired} />));

    expect(
      await screen.findByText(/No SES delivery event has been stored yet/),
    ).toBeInTheDocument();
  });

  it('reports an unavailable event list', async () => {
    stubEvents(() =>
      json({ code: 500, message: 'failed', error_code: 'COMMON.INTERNAL_ERROR' }, 500),
    );
    render(withQueryClient(<SESEventsPanel provider={wired} />));

    expect(
      await screen.findByText('Recent delivery events are unavailable right now.'),
    ).toBeInTheDocument();
  });

  it('warns that SES publishes nothing without a configuration set', async () => {
    stubEvents(() => json({ code: 0, message: 'success', data: recentEvents }));
    render(withQueryClient(<SESEventsPanel provider={{ ...wired, configuration_set: '' }} />));

    expect(await screen.findByText(/No configuration set is in use/)).toBeInTheDocument();
  });
});
