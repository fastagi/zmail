import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cookieStore = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
const getSessionUser = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({
  cookies: async () => cookieStore,
  headers: async () => new Headers(),
}));
vi.mock('@/features/auth/server/session', async importOriginal => {
  const original = await importOriginal<typeof import('@/features/auth/server/session')>();
  return { ...original, getSessionUser };
});

const originalEnv = { ...process.env };
const managedKeys = [
  'API_ADAPTER_ENABLED',
  'API_UPSTREAM_MAX_RESPONSE_BYTES',
  'API_UPSTREAM_TIMEOUT_MS',
  'API_UPSTREAM_URL',
  'MOCK_BFF_ENABLED',
  'NEXT_PUBLIC_API_URL',
  'NEXT_PUBLIC_APP_URL',
  'NEXT_PUBLIC_OPTIONAL_FEATURES',
] as const;

const basePayload = {
  enabled: true,
  filter_mode: 'important_only',
  dnd_enabled: true,
  dnd_start: '23:00',
  dnd_end: '08:00',
  timezone: 'Asia/Shanghai',
  morning_brief_time: '09:30',
  evening_brief_time: '18:00',
};

function makePutRequest(body: Record<string, unknown>): Request {
  return new Request('https://app.example.com/api/mail-bot-settings', {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      origin: 'https://app.example.com',
      'sec-fetch-site': 'same-origin',
      'organization-id': '10',
    },
    body: JSON.stringify(body),
  });
}

describe('updateMailBotSettingsRoute go-api forwarding (ZMAIL-19)', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    vi.resetModules();
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    cookieStore.get.mockReset();
    getSessionUser.mockReset();
    process.env.NEXT_PUBLIC_API_URL = '/api';
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com';
    process.env.NEXT_PUBLIC_OPTIONAL_FEATURES = 'organization,mailbox';
    process.env.API_ADAPTER_ENABLED = 'true';
    process.env.MOCK_BFF_ENABLED = 'false';
    process.env.API_UPSTREAM_URL = 'https://api.example.com/v1';
    process.env.API_UPSTREAM_TIMEOUT_MS = '5000';
    process.env.API_UPSTREAM_MAX_RESPONSE_BYTES = '1048576';
    cookieStore.get.mockReturnValue({ value: 'A'.repeat(43) });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    for (const key of managedKeys) {
      delete process.env[key];
      if (originalEnv[key] !== undefined) process.env[key] = originalEnv[key];
    }
  });

  it('rewrites clear_whatsapp_webhook to empty whatsapp_webhook_url and omits clear_whatsapp_webhook', async () => {
    const route = await import('@/features/mailbox/server/ai-copilot-route');
    fetchMock.mockResolvedValueOnce(
      Response.json({
        code: 0,
        message: 'success',
        data: {
          ...basePayload,
          feishu_webhook_configured: false,
          feishu_webhook_masked: '',
          feishu_secret_configured: false,
          has_whatsapp_webhook: false,
          whatsapp_webhook_masked: '',
          updated_at: '2026-11-27T10:00:00Z',
        },
      })
    );

    const res = await route.updateMailBotSettingsRoute(
      makePutRequest({ ...basePayload, clear_whatsapp_webhook: true })
    );
    expect(res.status).toBe(200);

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://api.example.com/v1/mail-bot-settings');
    expect(init?.method).toBe('PUT');
    const forwarded = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(forwarded.whatsapp_webhook_url).toBe('');
    expect(forwarded).not.toHaveProperty('clear_whatsapp_webhook');
  });

  it('omits whatsapp_webhook_url when unchanged and forwards trimmed URL when updated', async () => {
    const route = await import('@/features/mailbox/server/ai-copilot-route');
    const okResp = () =>
      Response.json({
        code: 0,
        message: 'success',
        data: {
          ...basePayload,
          feishu_webhook_configured: false,
          feishu_webhook_masked: '',
          feishu_secret_configured: false,
          has_whatsapp_webhook: true,
          whatsapp_webhook_masked: 'https://hooks.example.com/.../****7788',
          updated_at: '2026-11-27T10:00:00Z',
        },
      });

    fetchMock.mockResolvedValueOnce(okResp());
    const keepRes = await route.updateMailBotSettingsRoute(makePutRequest(basePayload));
    expect(keepRes.status).toBe(200);
    const keepForwarded = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<
      string,
      unknown
    >;
    expect(keepForwarded).not.toHaveProperty('whatsapp_webhook_url');
    expect(keepForwarded).not.toHaveProperty('clear_whatsapp_webhook');

    fetchMock.mockResolvedValueOnce(okResp());
    const updateRes = await route.updateMailBotSettingsRoute(
      makePutRequest({
        ...basePayload,
        whatsapp_webhook_url: '  https://hooks.example.com/whatsapp/token-7788  ',
      })
    );
    expect(updateRes.status).toBe(200);
    const updateForwarded = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<
      string,
      unknown
    >;
    expect(updateForwarded.whatsapp_webhook_url).toBe(
      'https://hooks.example.com/whatsapp/token-7788'
    );
    expect(updateForwarded).not.toHaveProperty('clear_whatsapp_webhook');
  });
});
