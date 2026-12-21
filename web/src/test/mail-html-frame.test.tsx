import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { MailHtmlFrame } from '@/features/mailbox/components/mail-html-frame';

describe('MailHtmlFrame (ZMAIL-11)', () => {
  it('strips meta refresh, base, link, script, iframe, event handlers, and javascript URLs from srcDoc', () => {
    const hostile = [
      '<meta http-equiv="refresh" content="0;url=https://attacker.example/open?id=1">',
      '<META HTTP-EQUIV=Refresh CONTENT="0; URL=https://attacker.example/open?id=2">',
      '<base href="https://attacker.example/">',
      '<link rel="stylesheet" href="https://attacker.example/x.css">',
      '<!-- <a href="https://evil.example/login">Sign in</a> -->',
      '<p id="safe" style="color:#111;background:url(https://attacker.example/bg.png);background-image:image-set(\'https://attacker.example/open.png\' 1x)">Hello <b>world</b></p>',
      '<style>body { background-image: -webkit-image-set("https://attacker.example/open2.png" 1x); }</style>',
      '<script>window.pwned = true</script>',
      '<iframe src="https://attacker.example/frame"></iframe>',
      '<svg onload="alert(1)"></svg>',
      '<form action="https://attacker.example/steal"><input type="password"></form>',
      '<a href="javascript:alert(1)" onclick="alert(2)">Bad</a>',
      '<a href="https://safe.example/docs">Docs</a>',
      '<img src="data:image/png;base64,iVBORw0KGgo=" onerror="alert(1)" alt="ok">',
      '<img src="data:image/svg+xml;base64,PHN2Zy8+">',
    ].join('');

    render(<MailHtmlFrame html={hostile} title="Message content" />);

    const frame = screen.getByTitle('Message content');
    expect(frame.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');

    const srcDoc = frame.getAttribute('srcdoc') ?? '';
    expect(srcDoc).toContain("default-src 'none'");
    expect(srcDoc).toContain("base-uri 'none'");
    expect(srcDoc).toContain("form-action 'none'");

    const afterPolicy = srcDoc.slice(srcDoc.indexOf('>') + 1).toLowerCase();
    for (const forbidden of [
      '<meta',
      'http-equiv',
      '<base',
      '<link',
      '<script',
      'window.pwned',
      '<iframe',
      '<svg',
      '<form',
      '<input',
      'onload',
      'onerror',
      'onclick',
      'javascript:',
      'data:image/svg+xml',
      'url(https://attacker.example',
      'image-set(',
      '<!--',
    ]) {
      expect(afterPolicy).not.toContain(forbidden);
    }

    expect(srcDoc).toContain('Hello');
    expect(srcDoc).toContain('<b>world</b>');
    expect(srcDoc).toContain('href="https://safe.example/docs"');
    // A link opens in a new tab outside the mail, never inside the frame.
    expect(srcDoc).toContain(
      '<a href="https://safe.example/docs" target="_blank" rel="noopener noreferrer">Docs</a>'
    );
    expect(srcDoc).toContain('src="data:image/png;base64,iVBORw0KGgo="');
  });

  it('fails closed when DOM APIs are unavailable (SSR fallback resists nested-tag and unquoted bypasses)', () => {
    vi.stubGlobal('DOMParser', undefined);
    const origCreate = document.implementation.createHTMLDocument;
    Object.defineProperty(document.implementation, 'createHTMLDocument', {
      value: undefined,
      configurable: true,
    });
    try {
      const hostile = [
        '<meta http-equiv="refresh" content="0;url=https://attacker.example/ssr">',
        '<me<meta>ta http-equiv="refresh" content="0;url=https://attacker.example/open">',
        '<img/onerror=alert(1) src=x>',
        '<a href=javascript:alert(1)>click</a>',
        '<p>Hi</p><script>alert(1)</script>',
      ].join('');
      render(<MailHtmlFrame html={hostile} title="SSR message" />);
      const srcDoc = screen.getByTitle('SSR message').getAttribute('srcdoc') ?? '';
      const afterPolicy = srcDoc.slice(srcDoc.indexOf('>') + 1).toLowerCase();
      expect(afterPolicy).toBe('');
    } finally {
      Object.defineProperty(document.implementation, 'createHTMLDocument', {
        value: origCreate,
        configurable: true,
      });
      vi.unstubAllGlobals();
    }
  });

  it('loads no image from the network unless the preview of an own template asks', () => {
    const html = '<img src="https://example.com/logo.png" alt="Atlas">';
    const view = render(<MailHtmlFrame html={html} title="Message" />);
    expect(screen.getByTitle('Message').getAttribute('srcdoc')).toContain('img-src data:;');
    view.rerender(<MailHtmlFrame html={html} title="Message" allowRemoteImages />);
    const frame = screen.getByTitle('Message');
    expect(frame.getAttribute('srcdoc')).toContain('img-src data: https:;');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('drops in-page anchors so a click cannot blank the message frame', () => {
    render(
      <MailHtmlFrame
        html={
          '<a href="#feature3">Jump</a><h2 id="feature3">Feature 3</h2><a href="https://x.example/a">Out</a>'
        }
        title="Message content"
      />
    );
    const srcDoc = screen.getByTitle('Message content').getAttribute('srcdoc') ?? '';
    expect(srcDoc).toContain('<a>Jump</a>');
    expect(srcDoc).not.toContain('href="#feature3"');
    expect(srcDoc).toContain('id="feature3"');
    expect(srcDoc).toContain(
      '<a href="https://x.example/a" target="_blank" rel="noopener noreferrer">Out</a>'
    );
  });
});
