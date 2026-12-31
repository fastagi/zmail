import {
  buildDebugSummary,
  formatAuditTitle,
  formatHttpStatus,
  formatRelativeTime,
  humanizeToken,
  isAuditError,
  isAuditServerError,
  methodBadgeClass,
} from '@/features/audit/utils/format-audit';

describe('format-audit utilities', () => {
  it('translates known actions and resources into zh-Hans and en-US titles', () => {
    expect(
      formatAuditTitle(
        { action: 'login', resource: 'auth', method: 'POST', path: '/v1/auth/login' },
        'zh-Hans',
      ),
    ).toBe('\u7528\u6237\u767b\u5f55');
    expect(
      formatAuditTitle(
        { action: 'login', resource: 'auth', method: 'POST', path: '/v1/auth/login' },
        'en-US',
      ),
    ).toBe('User login');
    expect(
      formatAuditTitle(
        {
          action: 'grant',
          resource: 'platform_operators',
          method: 'CLI',
          path: 'operator:grant',
        },
        'zh-Hans',
      ),
    ).toBe('\u6388\u4e88\u5e73\u53f0\u7ba1\u7406\u5458\u6743\u9650');
    expect(
      formatAuditTitle(
        {
          action: 'create',
          resource: 'external-mail',
          method: 'POST',
          path: '/v1/external-mail/accounts',
        },
        'zh-Hans',
      ),
    ).toBe('\u5916\u90e8\u90ae\u7bb1\u540c\u6b65\u914d\u7f6e');
    expect(
      formatAuditTitle(
        {
          action: 'send',
          resource: 'emails',
          method: 'POST',
          path: '/v1/transactional/emails',
        },
        'zh-Hans',
      ),
    ).toBe('\u53d1\u9001\u4e8b\u52a1\u90ae\u4ef6');
    expect(
      formatAuditTitle(
        {
          action: 'set_outbound_provider',
          resource: 'organization',
          method: 'PUT',
          path: '/v1/operator/organizations/7/outbound-provider',
        },
        'zh-Hans',
      ),
    ).toBe('\u4fee\u6539\u7ec4\u7ec7\u53d1\u4fe1\u901a\u9053\u7b56\u7565');
    expect(
      formatAuditTitle(
        {
          action: 'set_outbound_provider',
          resource: 'organization',
          method: 'PUT',
          path: '/v1/operator/organizations/7/outbound-provider',
        },
        'en-US',
      ),
    ).toBe('Update organization outbound provider');
  });

  it('humanizes unknown snake_case and kebab-case tokens cleanly', () => {
    expect(humanizeToken('custom_webhook_rule')).toBe('Custom webhook rule');
    expect(
      formatAuditTitle(
        {
          action: 'rotate_secret',
          resource: 'billing-plans',
          method: 'POST',
          path: '/v1/billing-plans/1/rotate',
        },
        'en-US',
      ),
    ).toBe('Rotate secret · Billing plans');
  });

  it('formats HTTP status codes with localized meaning and tone', () => {
    expect(formatHttpStatus(200, 'zh-Hans')).toEqual({ label: '200', tone: 'success' });
    expect(formatHttpStatus(401, 'zh-Hans')).toEqual({ label: '401 \u672a\u6388\u6743', tone: 'warning' });
    expect(formatHttpStatus(413, 'zh-Hans')).toEqual({ label: '413 \u8bf7\u6c42\u8fc7\u5927', tone: 'warning' });
    expect(formatHttpStatus(429, 'en-US')).toEqual({ label: '429 Rate Limited', tone: 'warning' });
    expect(formatHttpStatus(500, 'zh-Hans')).toEqual({ label: '500 \u5f02\u5e38', tone: 'danger' });
  });

  it('identifies errors and server errors accurately', () => {
    expect(isAuditError({ status_code: 200, result: 'success' })).toBe(false);
    expect(isAuditError({ status_code: 200, result: 'failure' })).toBe(true);
    expect(isAuditError({ status_code: 403 })).toBe(true);
    expect(isAuditServerError({ status_code: 429 })).toBe(false);
    expect(isAuditServerError({ status_code: 502 })).toBe(true);
  });

  it('formats relative time in zh-Hans and en-US', () => {
    const now = new Date('2026-11-25T15:00:00Z');
    expect(formatRelativeTime('2026-11-25T14:59:45Z', 'zh-Hans', now)).toBe('\u521a\u521a');
    expect(formatRelativeTime('2026-11-25T14:55:00Z', 'zh-Hans', now)).toBe('5 \u5206\u949f\u524d');
    expect(formatRelativeTime('2026-11-25T13:00:00Z', 'en-US', now)).toBe('2h ago');
  });

  it('returns distinct badge classes per HTTP method', () => {
    expect(methodBadgeClass('POST')).toContain('blue');
    expect(methodBadgeClass('PATCH')).toContain('amber');
    expect(methodBadgeClass('DELETE')).toContain('red');
    expect(methodBadgeClass('CLI')).toContain('purple');
    expect(methodBadgeClass('GET')).toContain('muted');
  });

  it('builds a clean multi-line debug summary', () => {
    const summary = buildDebugSummary({
      entry: {
        id: 10,
        user_id: 7,
        actor_type: 'user',
        action: 'user.disabled',
        resource: 'users',
        target_type: 'user',
        target_id: '1042',
        result: 'failure',
        method: 'POST',
        path: '/v1/operator/users/1042/disable',
        status_code: 500,
        request_id: 'req-99',
        created_at: '2026-09-30T04:40:00Z',
      },
      title: 'Disable user account',
      timestamp: 'Sep 30, 2026, 4:40:00 AM',
      actor: 'User #7',
      statusLabel: '500 Server Error',
    });

    expect(summary).toContain('Title: Disable user account');
    expect(summary).toContain('Status: 500 Server Error');
    expect(summary).toContain('Request: POST /v1/operator/users/1042/disable');
    expect(summary).toContain('Actor: User #7');
    expect(summary).toContain('Action / Resource: user.disabled · users');
    expect(summary).toContain('Target: user · 1042');
    expect(summary).toContain('Result: failure');
    expect(summary).toContain('Request ID: req-99');
  });
});
