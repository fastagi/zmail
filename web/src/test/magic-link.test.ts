import { describe, expect, it, vi } from 'vitest';

import { extractMagicLoginLink } from '@/features/mailbox/utils/magic-link';

describe('extractMagicLoginLink', () => {
  it('extracts a Claude "Sign in to Claude" magic link from HTML and decodes entities', () => {
    const html = `
      <div>
        <p>Click the button below to sign in to your Claude account.</p>
        <a href="https://claude.ai/magic-link#token_abc123&amp;next=%2Fchats" style="padding:12px 24px">
          <span>Sign in to Claude</span>
        </a>
        <footer>
          <a href="https://support.anthropic.com/en/articles/login">Need help? Contact Support</a>
          <a href="https://claude.ai/legal/privacy">Privacy Policy</a>
        </footer>
      </div>
    `;

    expect(extractMagicLoginLink(html, null)).toEqual({
      url: 'https://claude.ai/magic-link#token_abc123&next=%2Fchats',
      label: 'Sign in to Claude',
      host: 'claude.ai',
    });
  });

  it('extracts Chinese sign-in links from HTML', () => {
    const html = `
      <p>点击下方按钮立即登录您的账号：</p>
      <a href="https://app.example.com/auth/callback?token=xyz789">\u7acb\u5373\u767b\u5f55</a>
      <a href="https://app.example.com/unsubscribe">\u9000\u8ba2\u90ae\u4ef6</a>
    `;

    expect(extractMagicLoginLink(html, null)).toEqual({
      url: 'https://app.example.com/auth/callback?token=xyz789',
      label: '立即登录',
      host: 'app.example.com',
    });
  });

  it('extracts plain-text login links when HTML is absent', () => {
    const text = `
Hi there,

Use this one-time link to sign in to Notion:
https://www.notion.so/login?token=secret_magic_token_999.

If you didn't request this, contact support at https://support.notion.so/help.
    `;

    expect(extractMagicLoginLink(null, text)).toEqual({
      url: 'https://www.notion.so/login?token=secret_magic_token_999',
      label: 'notion.so',
      host: 'notion.so',
    });
  });

  it('ignores Support, Unsubscribe, Privacy, Terms, and mailto links', () => {
    const html = `
      <div>
        <a href="mailto:support@example.com">Sign in Support</a>
        <a href="https://support.example.com/login">Sign in to Support</a>
        <a href="https://example.com/unsubscribe?token=abc123">Unsubscribe</a>
        <a href="https://example.com/privacy?token=abc123">Verify Privacy Policy</a>
        <a href="https://example.com/terms?token=abc123">Confirm Terms</a>
      </div>
    `;

    expect(extractMagicLoginLink(html, null)).toBeNull();
  });

  it('rejects insecure http:// links unless localhost', () => {
    const insecureHtml = `<a href="http://evil.example.com/login?token=abc">Sign in</a>`;
    expect(extractMagicLoginLink(insecureHtml, null)).toBeNull();

    const localhostHtml = `<a href="http://localhost:3000/auth/verify?token=dev123">Verify email</a>`;
    expect(extractMagicLoginLink(localhostHtml, null)).toEqual({
      url: 'http://localhost:3000/auth/verify?token=dev123',
      label: 'Verify email',
      host: 'localhost',
    });
  });

  it('ignores redacted or masked placeholder links', () => {
    const redactedHtml = `
      <a href="https://claude.ai/magic-link?token=[REDACTED]">Sign in to Claude</a>
      <a href="https://linear.app/login?token=••••••">Log in to Linear</a>
      <a href="https://notion.so/login?token=***">Sign in</a>
    `;

    expect(extractMagicLoginLink(redactedHtml, null)).toBeNull();
  });

  it('returns null for normal newsletters and product updates', () => {
    const html = `
      <h1>Weekly Engineering Digest</h1>
      <p>Here are our top stories this week.</p>
      <a href="https://blog.example.com/2026/postgres-tuning">Read the full article</a>
      <a href="https://example.com/pricing">Explore plans</a>
      <a href="https://example.com/unsubscribe">Unsubscribe</a>
    `;
    const text = `Weekly Engineering Digest\nRead more at https://blog.example.com/2026/postgres-tuning`;

    expect(extractMagicLoginLink(html, text)).toBeNull();
  });

  it('does not crash on out-of-range, surrogate, or overflow numeric HTML entities (ZMAIL-15)', () => {
    const decimalCrash = `<a href="https://example.com/&#99999999;">Hello</a>`;
    const hexCrash = `<a href="https://example.com/">&#x110000;</a>`;
    const hugeOverflow = `<a href="https://example.com/login?token=ok">Sign &#999999999999999999999999999999; in</a>`;
    const surrogatesAndNul = `<a href="https://example.com/&#55296;&#xDFFF;&#0;">Click</a>`;

    expect(() => extractMagicLoginLink(decimalCrash, null)).not.toThrow();
    expect(() => extractMagicLoginLink(hexCrash, null)).not.toThrow();
    expect(() => extractMagicLoginLink(hugeOverflow, null)).not.toThrow();
    expect(() => extractMagicLoginLink(surrogatesAndNul, null)).not.toThrow();
    expect(extractMagicLoginLink(decimalCrash, null)).toBeNull();
    expect(extractMagicLoginLink(hexCrash, null)).toBeNull();
  });

  it('ignores links inside HTML comments, non-rendered tags, and element attributes (ZMAIL-31)', () => {
    const cases = [
      '<!-- <a href="https://evil.example/login">Sign in</a> -->',
      '<script>const x = \'<a href="https://evil.example/login">Sign in</a>\';</script>',
      '<style>.x { content: "<a href=https://evil.example/login>Sign in</a>"; }</style>',
      '<template><a href="https://evil.example/login">Sign in</a></template>',
      '<noscript><a href="https://evil.example/login">Sign in</a></noscript>',
      '<textarea><a href="https://evil.example/login">Sign in</a></textarea>',
      '<title><a href="https://evil.example/login">Sign in</a></title>',
      '<div title=\'<a href="https://evil.example/login">Sign in</a>\'>Hello</div>',
    ];
    for (const html of cases) {
      expect(extractMagicLoginLink(html, null), html).toBeNull();
    }
  });

  it('ignores hidden links, hidden label text, empty anchors, and relative hrefs while keeping email layout tables (ZMAIL-31)', () => {
    const hiddenCases = [
      '<a hidden href="https://evil.example/login">Sign in</a>',
      '<div hidden><a href="https://evil.example/login">Sign in</a></div>',
      '<a aria-hidden="true" href="https://evil.example/login">Sign in</a>',
      '<a style="display:none" href="https://evil.example/login">Sign in</a>',
      '<div style="/*x*/display: none !important"><a href="https://evil.example/login">Sign in</a></div>',
      '<div style="visibility:hidden"><a href="https://evil.example/login">Sign in</a></div>',
      '<a style="opacity:0" href="https://evil.example/login">Sign in</a>',
      '<a style="font-size:0px" href="https://evil.example/login">Sign in</a>',
      '<div style="max-height:0;overflow:hidden"><a href="https://evil.example/login">Sign in</a></div>',
      '<a href="https://evil.example/promo"><span style="display:none">Sign in</span>Read article</a>',
      '<a href="https://evil.example/login"></a>',
      '<a href="/login?token=abc">Sign in</a>',
    ];
    for (const html of hiddenCases) {
      expect(extractMagicLoginLink(html, null), html).toBeNull();
    }

    // Legitimate email layout table resetting font-size on the visible CTA link or its child span
    const layoutTable = `
      <table><tr><td style="font-size:0">
        <a style="font-size:16px" href="https://app.example.com/login?token=ok">Sign in</a>
      </td></tr></table>
    `;
    expect(extractMagicLoginLink(layoutTable, null)).toEqual({
      url: 'https://app.example.com/login?token=ok',
      label: 'Sign in',
      host: 'app.example.com',
    });

    const layoutTableChildSpan = `
      <table><tr><td style="font-size:0">
        <a href="https://app.example.com/login?token=ok"><span style="font-size:16px">Sign in</span></a>
      </td></tr></table>
    `;
    expect(extractMagicLoginLink(layoutTableChildSpan, null)).toEqual({
      url: 'https://app.example.com/login?token=ok',
      label: 'Sign in',
      host: 'app.example.com',
    });
  });

  it('ignores links hidden via <style> CSS rules while preserving visible links (ZMAIL-31)', () => {
    const styleHiddenCases = [
      '<style>.h { display: none; }</style><p>Quarterly report.</p><div class="h"><a href="https://evil.example/login">Sign in</a></div>',
      '<style>.v { visibility: hidden !important; }</style><a class="v" href="https://evil.example/login">Sign in</a>',
      '<style>#ghost { opacity: 0; }</style><div id="ghost"><a href="https://evil.example/login">Sign in</a></div>',
      '<style>.zero { font-size: 0; }</style><div class="zero"><a href="https://evil.example/login">Sign in</a></div>',
      '<style>.clip { max-height: 0; overflow: hidden; }</style><div class="clip"><a href="https://evil.example/login">Sign in</a></div>',
      '<style>@media screen { .m { display: none; } }</style><div class="m"><a href="https://evil.example/login">Sign in</a></div>',
      '<style>.h { display: none; }</style><a href="https://evil.example/promo"><span class="h">Sign in</span>Read article</a>',
    ];
    for (const html of styleHiddenCases) {
      expect(extractMagicLoginLink(html, null), html).toBeNull();
    }

    // Legitimate <style> with non-hiding rules + print-only hiding still extracts visible CTA
    const visibleWithStyle = `
      <style>
        .btn { color: #ffffff; background: #111111; }
        @media print { .no-print { display: none; } }
      </style>
      <a class="btn no-print" href="https://app.example.com/login?token=real">Sign in</a>
    `;
    expect(extractMagicLoginLink(visibleWithStyle, null)).toEqual({
      url: 'https://app.example.com/login?token=real',
      label: 'Sign in',
      host: 'app.example.com',
    });
  });

  it('falls back safely to plain text when DOM parsing is unavailable (ZMAIL-31)', () => {
    vi.stubGlobal('DOMParser', undefined);
    const origCreate = document.implementation.createHTMLDocument;
    Object.defineProperty(document.implementation, 'createHTMLDocument', {
      value: undefined,
      configurable: true,
    });
    try {
      const commented = '<!-- <a href="https://evil.example/login">Sign in</a> -->';
      expect(extractMagicLoginLink(commented, null)).toBeNull();
      expect(
        extractMagicLoginLink(commented, 'Sign in here: https://app.example.com/login?token=safe')
      ).toEqual({
        url: 'https://app.example.com/login?token=safe',
        label: 'app.example.com',
        host: 'app.example.com',
      });
    } finally {
      Object.defineProperty(document.implementation, 'createHTMLDocument', {
        value: origCreate,
        configurable: true,
      });
      vi.unstubAllGlobals();
    }
  });
});
