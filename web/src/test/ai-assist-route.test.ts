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

type MailboxRoute = typeof import('@/features/mailbox/server/mailbox-route');

describe('AI reading and writing help routes', () => {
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
    process.env.API_UPSTREAM_TIMEOUT_MS = '5000';
    process.env.API_UPSTREAM_MAX_RESPONSE_BYTES = '1048576';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    for (const key of managedKeys) {
      delete process.env[key];
      if (originalEnv[key] !== undefined) process.env[key] = originalEnv[key];
    }
  });

  it('rejects cross-origin assist calls before authentication', async () => {
    process.env.MOCK_BFF_ENABLED = 'true';
    const route = await loadRoute();
    const options = { body: '{}', origin: 'https://evil.example', method: 'POST' };
    const responses = await Promise.all([
      route.createMailSummaryRoute(
        request('/api/mailboxes/1/messages/1/summaries', options),
        '1',
        '1'
      ),
      route.createMailTranslationRoute(
        request('/api/mailboxes/1/messages/1/translations', options),
        '1',
        '1'
      ),
      route.createMailTextRewriteRoute(request('/api/mailboxes/1/text-rewrites', options), '1'),
    ]);
    for (const response of responses) expect(response.status).toBe(403);
    expect(getSessionUser).not.toHaveBeenCalled();
  });

  it('answers summaries, translations, and rewrites in the mock once AI is on', async () => {
    process.env.MOCK_BFF_ENABLED = 'true';
    getSessionUser.mockResolvedValue(mockUser('demo-admin'));
    const route = await loadRoute();
    const mailbox = await createMailbox(route, 'assist');
    const [welcome] = await inboxItems(route);
    const post = (path: string, body: unknown) =>
      request(path, { method: 'POST', body: JSON.stringify(body) });
    const summary = (language: unknown) =>
      route.createMailSummaryRoute(
        post(`/api/mailboxes/${mailbox}/messages/${welcome.id}/summaries`, { language }),
        String(mailbox),
        String(welcome.id)
      );
    const rewrite = (body: unknown) =>
      route.createMailTextRewriteRoute(
        post(`/api/mailboxes/${mailbox}/text-rewrites`, body),
        String(mailbox)
      );

    await expectStatus(await summary('en'), 409, 'MAILBOX.TRIAGE_UNAVAILABLE');
    await turnOn(route);
    await expectStatus(await summary('xx'), 422, 'COMMON.VALIDATION_FAILED');
    const answered = await data(await summary('zh-Hans'));
    expect(answered.points.length).toBeGreaterThan(0);
    expect(answered.quick_replies).toHaveLength(3);

    const translated = await data(
      await route.createMailTranslationRoute(
        post(`/api/mailboxes/${mailbox}/messages/${welcome.id}/translations`, { language: 'ja' }),
        String(mailbox),
        String(welcome.id)
      )
    );
    expect(translated.body).toMatch(/^\[ja\] /u);

    expect(await data(await rewrite({ text: 'hello  there .', action: 'fix' }))).toEqual({
      text: 'hello there.',
    });
    await expectStatus(
      await rewrite({ text: 'hi', action: 'translate' }),
      422,
      'COMMON.VALIDATION_FAILED'
    );
    await expectStatus(
      await rewrite({ text: 'hi', action: 'custom' }),
      422,
      'COMMON.VALIDATION_FAILED'
    );
    await expectStatus(await rewrite({ text: '', action: 'fix' }), 422, 'COMMON.VALIDATION_FAILED');
    await expectStatus(
      await rewrite({ text: 'hi', action: 'shout' }),
      422,
      'COMMON.VALIDATION_FAILED'
    );

    await route.updateMailTriageSettingRoute(
      request('/api/mail-triage-setting', {
        method: 'PUT',
        body: JSON.stringify({ enabled: true, daily_message_cap: 10, draft_enabled: false }),
      })
    );
    expect((await data(await summary('en'))).quick_replies).toEqual([]);
    await expectStatus(
      await rewrite({ text: 'hi', action: 'fix' }),
      409,
      'MAILBOX.TRIAGE_UNAVAILABLE'
    );
  });

  it('forwards assist calls to the API with only the documented fields', async () => {
    process.env.API_ADAPTER_ENABLED = 'true';
    process.env.API_UPSTREAM_URL = 'https://api.example.com/v1';
    cookieStore.get.mockReturnValue({ value: 'A'.repeat(43) });
    const route = await loadRoute();
    const ok = (payload: unknown) => Response.json({ code: 0, message: 'success', data: payload });
    const post = (path: string, body: unknown) =>
      request(path, { method: 'POST', body: JSON.stringify(body) });

    fetchMock.mockResolvedValueOnce(
      ok({ points: ['a'], asks: [], quick_replies: [], source_language: 'en' })
    );
    const summary = await route.createMailSummaryRoute(
      post('/api/mailboxes/12/messages/34/summaries', { language: 'en', extra: 1 }),
      '12',
      '34'
    );
    expect(summary.status).toBe(200);
    let [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://api.example.com/v1/mailboxes/12/messages/34/summaries');
    expect(JSON.parse(String(init?.body))).toEqual({ language: 'en' });

    fetchMock.mockResolvedValueOnce(ok({ source_language: 'en', subject: 's', body: 'b' }));
    await route.createMailTranslationRoute(
      post('/api/mailboxes/12/messages/34/translations', { language: 'zh-Hans' }),
      '12',
      '34'
    );
    [url] = fetchMock.mock.calls[1] ?? [];
    expect(String(url)).toBe('https://api.example.com/v1/mailboxes/12/messages/34/translations');

    fetchMock.mockResolvedValueOnce(ok({ text: 'Short' }));
    await route.createMailTextRewriteRoute(
      post('/api/mailboxes/12/text-rewrites', {
        text: ' Long text ',
        action: 'shorter',
        other: true,
      }),
      '12'
    );
    [url, init] = fetchMock.mock.calls[2] ?? [];
    expect(String(url)).toBe('https://api.example.com/v1/mailboxes/12/text-rewrites');
    expect(JSON.parse(String(init?.body))).toEqual({ text: 'Long text', action: 'shorter' });

    const calls = fetchMock.mock.calls.length;
    await expectStatus(
      await route.createMailTextRewriteRoute(
        post('/api/mailboxes/12/text-rewrites', { text: 'x', action: 'translate', language: 'xx' }),
        '12'
      ),
      422,
      'COMMON.VALIDATION_FAILED'
    );
    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});

async function loadRoute(): Promise<MailboxRoute> {
  const route = await import('@/features/mailbox/server/mailbox-route');
  const store = await import('@/features/mailbox/server/mock-mailbox-store');
  store.mockMailboxStore.reset();
  const triage = await import('@/features/mailbox/server/mock-triage-store');
  triage.mockTriageStore.reset();
  return route;
}

/** A shared mailbox every current member manages; it starts with one unread welcome message. */
async function createMailbox(route: MailboxRoute, localPart: string): Promise<number> {
  const { mockOrganizationStore } =
    await import('@/features/organization/server/mock-organization-store');
  const members = mockOrganizationStore
    .memberUserIds(1)
    .map(userId => ({ user_id: userId, permission: 'manage' }));
  const response = await route.createMailboxRoute(
    request('/api/mailboxes', {
      method: 'POST',
      body: JSON.stringify({ local_part: localPart, type: 'shared', members }),
    })
  );
  return (await data(response)).id;
}

async function turnOn(route: MailboxRoute) {
  const response = await route.updateMailTriageSettingRoute(
    request('/api/mail-triage-setting', {
      method: 'PUT',
      body: JSON.stringify({ enabled: true, daily_message_cap: 100, draft_enabled: true }),
    })
  );
  expect(await data(response)).toMatchObject({ enabled: true, draft_enabled: true });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function inboxItems(route: MailboxRoute, query = ''): Promise<any[]> {
  return data(await route.listInboxMessagesRoute(request(`/api/inbox-messages${query}`)));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function data(response: Response): Promise<any> {
  expect(response.status).toBeLessThan(300);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  return (await response.json()).data;
}

async function expectStatus(response: Response, status: number, errorCode: string) {
  const body = await response.json();
  expect({ status: response.status, error_code: body.error_code }).toEqual({
    status,
    error_code: errorCode,
  });
}

function request(path: string, options: { method?: string; body?: string; origin?: string } = {}) {
  const result = new Request(`https://app.example.com${path}`, {
    method: options.method ?? 'GET',
    body: options.body,
  });
  result.headers.set('organization-id', '1');
  if (options.body) result.headers.set('content-type', 'application/json');
  if (options.method && options.method !== 'GET') {
    result.headers.set('origin', options.origin ?? 'https://app.example.com');
    result.headers.set('sec-fetch-site', options.origin ? 'cross-site' : 'same-origin');
  }
  return result;
}

function mockUser(id: string) {
  return { id, email: `${id}@example.com`, name: id };
}
