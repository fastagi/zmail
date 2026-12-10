import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHardenedWindowOptions } from '../src/main/main.ts';
import {
  assertTrustedIpcEvent,
  attachWebContentsGuards,
  createAppNavigationPolicy,
  injectCspResponseHeaders,
  isTrustedIpcEvent,
  resolveAllowedDevOrigin,
  type GuardableWebContents,
} from '../src/main/window-security.ts';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sampleRendererIndex = '/opt/zmail/resources/app/dist/renderer/index.html';

describe('ZMAIL-10: Electron navigation, webview, CSP, and IPC sender hardening', () => {
  it('sets explicit webviewTag, drag-drop, and worker/subframe restrictions in webPreferences', () => {
    const opts = createHardenedWindowOptions('/app/dist/preload/index.js');
    const prefs = opts.webPreferences as Record<string, unknown>;
    assert.equal(prefs.webviewTag, false);
    assert.equal(prefs.navigateOnDragDrop, false);
    assert.equal(prefs.nodeIntegrationInWorker, false);
    assert.equal(prefs.nodeIntegrationInSubFrames, false);
  });

  it('guards all ipcMain.handle registrations and does not allow arbitrary file:// navigation', () => {
    const mainSource = fs.readFileSync(path.join(desktopRoot, 'src/main/main.ts'), 'utf8');
    assert.equal(
      mainSource.includes("startsWith('file://')"),
      false,
      'will-navigate must not allow arbitrary file:// URLs'
    );
    assert.equal(
      mainSource.includes('startsWith(allowedDevOrigin)'),
      false,
      'will-navigate must not prefix-match dev origin'
    );
    assert.ok(mainSource.includes('attachWebContentsGuards'), 'must wire attachWebContentsGuards');
    assert.ok(mainSource.includes('web-contents-created'), 'must harden all created webContents');
    assert.ok(mainSource.includes('onHeadersReceived'), 'must enforce CSP via onHeadersReceived');

    const rawHandles = mainSource.match(/\bipcMain\.handle\(/g) ?? [];
    assert.equal(
      rawHandles.length,
      1,
      `expected exactly 1 ipcMain.handle inside the trusted sender guard wrapper, found ${rawHandles.length}`
    );
  });

  it('blocks webviews, untrusted navigations, redirects, and subframe navigations on WebContents', () => {
    const policy = createAppNavigationPolicy({
      rendererIndexHtml: sampleRendererIndex,
      isPackaged: true,
    });
    const listeners = new Map<string, (...args: unknown[]) => void>();
    // A holder object: a `let` assigned only inside the callback narrows to `null` for tsc.
    const captured: { windowOpenHandler: ((details: { url: string }) => { action: 'allow' | 'deny' }) | null } = {
      windowOpenHandler: null,
    };
    const opened: string[] = [];
    const contents: GuardableWebContents = {
      setWindowOpenHandler(handler) {
        captured.windowOpenHandler = handler;
      },
      on(event: string, listener: (...args: never[]) => void) {
        listeners.set(event, listener as (...args: unknown[]) => void);
      },
    };
    attachWebContentsGuards(contents, policy, (url) => opened.push(url));

    let prevented = false;
    listeners.get('will-attach-webview')?.({ preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);

    prevented = false;
    listeners.get('will-navigate')?.({ preventDefault: () => { prevented = true; } }, 'file:///tmp/evil.html');
    assert.equal(prevented, true);

    prevented = false;
    listeners.get('will-navigate')?.(
      { preventDefault: () => { prevented = true; } },
      pathToFileURL(sampleRendererIndex).href
    );
    assert.equal(prevented, false);

    prevented = false;
    listeners.get('will-redirect')?.({ preventDefault: () => { prevented = true; } }, 'https://evil.example/');
    assert.equal(prevented, true);

    prevented = false;
    listeners.get('will-frame-navigate')?.({
      preventDefault: () => { prevented = true; },
      url: pathToFileURL(sampleRendererIndex).href,
      isMainFrame: false,
    });
    assert.equal(prevented, true);

    assert.deepEqual(captured.windowOpenHandler?.({ url: 'file:///etc/passwd' }), { action: 'deny' });
    assert.deepEqual(opened, []);
    assert.deepEqual(captured.windowOpenHandler?.({ url: 'https://auth.zmail.dev/login' }), { action: 'deny' });
    assert.deepEqual(opened, ['https://auth.zmail.dev/login']);
  });

  it('hardens renderer CSP meta tag and blocks drag-and-drop navigation', () => {
    const html = fs.readFileSync(path.join(desktopRoot, 'src/renderer/index.html'), 'utf8');
    assert.ok(html.includes("object-src 'none'"));
    assert.ok(html.includes("base-uri 'none'"));
    assert.ok(html.includes("form-action 'none'"));
    assert.ok(html.includes("frame-src 'none'"));

    const effects = fs.readFileSync(path.join(desktopRoot, 'src/renderer/useDesktopEffects.ts'), 'utf8');
    assert.ok(effects.includes("'dragover'"));
    assert.ok(effects.includes("'drop'"));
  });

  it('allows only the exact bundled renderer index.html in packaged/production mode', () => {
    const policy = createAppNavigationPolicy({
      rendererIndexHtml: sampleRendererIndex,
      devServerUrl: 'http://127.0.0.1:5174',
      isPackaged: true,
    });

    assert.equal(policy.allowedDevOrigin, null);
    const exactHref = pathToFileURL(sampleRendererIndex).href;
    assert.equal(policy.isAllowedNavigation(exactHref), true);
    assert.equal(policy.isAllowedNavigation(`${exactHref}?view=inbox#msg-1`), true);

    for (const denied of [
      'file:///Users/victim/Downloads/evil.html',
      'file:///etc/passwd',
      pathToFileURL('/opt/zmail/resources/app/dist/renderer/other.html').href,
      'file:///opt/zmail/resources/app/dist/renderer/../preload/index.js',
      'file:///opt/zmail/resources/app/dist/renderer/%2e%2e/preload/index.js',
      'file://attacker.example/opt/zmail/resources/app/dist/renderer/index.html',
      'http://127.0.0.1:5174/',
      'https://attacker.example/',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'not-a-url',
      '',
    ]) {
      assert.equal(policy.isAllowedNavigation(denied), false, `expected ${denied} to be blocked`);
    }
  });

  it('requires exact origin match in dev mode and rejects prefix/file bypasses', () => {
    const policy = createAppNavigationPolicy({
      rendererIndexHtml: sampleRendererIndex,
      devServerUrl: 'http://localhost:5173',
      isPackaged: false,
    });

    assert.equal(policy.allowedDevOrigin, 'http://localhost:5173');
    assert.equal(policy.isAllowedNavigation('http://localhost:5173/'), true);
    assert.equal(policy.isAllowedNavigation('http://localhost:5173/index.html?x=1#top'), true);

    for (const denied of [
      'http://localhost:51730/',
      'http://localhost:5173.attacker.example/',
      'http://localhost:5173@attacker.example/',
      'https://localhost:5173/',
      'http://127.0.0.1:5173/',
      pathToFileURL(sampleRendererIndex).href,
      'file:///tmp/evil.html',
    ]) {
      assert.equal(policy.isAllowedNavigation(denied), false, `expected ${denied} to be blocked in dev mode`);
    }

    assert.equal(resolveAllowedDevOrigin('https://attacker.example', false), null);
    assert.equal(resolveAllowedDevOrigin('http://user:pass@localhost:5173', false), null);
  });

  it('validates IPC sender webContents, top-level mainFrame, and frame URL', () => {
    const policy = createAppNavigationPolicy({
      rendererIndexHtml: sampleRendererIndex,
      isPackaged: true,
    });
    const mainFrame = { url: pathToFileURL(sampleRendererIndex).href, parent: null };
    const mainWebContents = { mainFrame, isDestroyed: () => false };

    assert.equal(
      isTrustedIpcEvent({ sender: mainWebContents, senderFrame: mainFrame }, mainWebContents, policy),
      true
    );
    assert.doesNotThrow(() =>
      assertTrustedIpcEvent({ sender: mainWebContents, senderFrame: mainFrame }, mainWebContents, policy)
    );

    const untrustedCases = [
      { sender: mainWebContents, senderFrame: { url: 'file:///Users/victim/Downloads/evil.html', parent: null } },
      { sender: mainWebContents, senderFrame: { url: mainFrame.url, parent: mainFrame } },
      { sender: mainWebContents, senderFrame: { url: mainFrame.url, parent: null } }, // different frame object !== mainFrame
      { sender: mainWebContents, senderFrame: null },
      { sender: {}, senderFrame: mainFrame },
      { sender: mainWebContents, senderFrame: { url: 'about:blank', parent: null } },
    ];
    for (const badEvent of untrustedCases) {
      assert.equal(isTrustedIpcEvent(badEvent, mainWebContents, policy), false);
      assert.throws(() => assertTrustedIpcEvent(badEvent, mainWebContents, policy), /untrusted sender/i);
    }

    assert.equal(isTrustedIpcEvent({ sender: mainWebContents, senderFrame: mainFrame }, null, policy), false);
    const destroyedContents = { mainFrame, isDestroyed: () => true };
    assert.equal(
      isTrustedIpcEvent({ sender: destroyedContents, senderFrame: mainFrame }, destroyedContents, policy),
      false
    );

    // Fail closed when expectedWebContents.mainFrame is null or undefined
    const nullMainFrameContents = { mainFrame: null, isDestroyed: () => false };
    assert.equal(
      isTrustedIpcEvent({ sender: nullMainFrameContents, senderFrame: mainFrame }, nullMainFrameContents, policy),
      false
    );
    const missingMainFrameContents = { isDestroyed: () => false };
    assert.equal(
      isTrustedIpcEvent({ sender: missingMainFrameContents, senderFrame: mainFrame }, missingMainFrameContents, policy),
      false
    );
  });

  it('builds strict production CSP and replaces existing response CSP headers case-insensitively', () => {
    const prodPolicy = createAppNavigationPolicy({
      rendererIndexHtml: sampleRendererIndex,
      isPackaged: true,
    });
    const prodCsp = prodPolicy.buildCspHeader();
    assert.ok(prodCsp.includes("script-src 'self'"));
    assert.equal(prodCsp.includes("script-src 'self' 'unsafe-inline'"), false);
    assert.ok(prodCsp.includes("object-src 'none'"));
    assert.ok(prodCsp.includes("base-uri 'none'"));
    assert.ok(prodCsp.includes("form-action 'none'"));
    assert.ok(prodCsp.includes("frame-src 'none'"));
    assert.ok(prodCsp.includes("frame-ancestors 'none'"));

    const headers = injectCspResponseHeaders(
      {
        'content-security-policy': ["default-src * 'unsafe-inline'"],
        'X-Custom': ['keep'],
      },
      prodCsp
    );
    assert.deepEqual(headers['Content-Security-Policy'], [prodCsp]);
    assert.equal('content-security-policy' in headers, false);
    assert.deepEqual(headers['X-Custom'], ['keep']);
  });
});
