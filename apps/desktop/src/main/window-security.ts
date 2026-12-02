import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { OAuthCallbackPayload } from '../shared/ipc-channels.ts';

export const ZMAIL_PROTOCOL = 'zmail';

export interface HardenedWindowOptions {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  title: string;
  titleBarStyle: 'hiddenInset';
  show: boolean;
  webPreferences: {
    preload: string;
    contextIsolation: true;
    nodeIntegration: false;
    sandbox: true;
    webSecurity: true;
    allowRunningInsecureContent: false;
    webviewTag: false;
    navigateOnDragDrop: false;
    nodeIntegrationInWorker: false;
    nodeIntegrationInSubFrames: false;
  };
}

export function createHardenedWindowOptions(preloadPath: string): HardenedWindowOptions {
  return {
    width: 1380,
    height: 880,
    minWidth: 980,
    minHeight: 640,
    title: 'Zmail',
    titleBarStyle: 'hiddenInset',
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
    },
  };
}

export function parseOAuthDeepLink(rawUrl: string): OAuthCallbackPayload | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== `${ZMAIL_PROTOCOL}:`) {
      return null;
    }
    const route = `${parsed.hostname}${parsed.pathname}`.replace(/\/+$/, '');
    if (route !== 'oauth/callback') {
      return null;
    }
    return {
      code: parsed.searchParams.get('code'),
      state: parsed.searchParams.get('state'),
      account: parsed.searchParams.get('account'),
      error: parsed.searchParams.get('error'),
      rawUrl,
    };
  } catch {
    return null;
  }
}

export function isAllowedExternalOAuthUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') {
      return true;
    }
    if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface AppNavigationPolicyOptions {
  rendererIndexHtml: string;
  devServerUrl?: string;
  isPackaged: boolean;
}

export interface AppNavigationPolicy {
  readonly allowedDevOrigin: string | null;
  readonly rendererFileUrl: string;
  isAllowedNavigation(targetUrl: string): boolean;
  buildCspHeader(): string;
}

export interface IpcSenderFrameLike {
  readonly url?: string;
  readonly parent?: unknown;
}

export interface IpcEventLike {
  readonly sender: unknown;
  readonly senderFrame?: IpcSenderFrameLike | null;
}

export interface ExpectedWebContentsLike {
  readonly mainFrame?: IpcSenderFrameLike | null;
  isDestroyed?(): boolean;
}

export interface GuardableWebContents {
  setWindowOpenHandler(handler: (details: { url: string }) => { action: 'allow' | 'deny' }): void;
  on(event: 'will-navigate', listener: (event: { preventDefault(): void }, url: string) => void): void;
  on(event: 'will-redirect', listener: (event: { preventDefault(): void }, url: string) => void): void;
  on(
    event: 'will-frame-navigate',
    listener: (details: { preventDefault(): void; url: string; isMainFrame: boolean }) => void
  ): void;
  on(event: 'will-attach-webview', listener: (event: { preventDefault(): void }) => void): void;
}

export function resolveAllowedDevOrigin(
  rawDevUrl: string | undefined,
  isPackaged: boolean
): string | null {
  if (isPackaged || !rawDevUrl) {
    return null;
  }
  try {
    const parsed = new URL(rawDevUrl);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      parsed.username === '' &&
      parsed.password === ''
    ) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function createAppNavigationPolicy(
  options: AppNavigationPolicyOptions
): AppNavigationPolicy {
  const normalizedIndexPath = path.resolve(options.rendererIndexHtml);
  const rendererFileUrl = pathToFileURL(normalizedIndexPath).href;
  const allowedDevOrigin = resolveAllowedDevOrigin(options.devServerUrl, options.isPackaged);

  const isAllowedNavigation = (targetUrl: string): boolean => {
    if (!targetUrl) {
      return false;
    }
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return false;
    }

    if (allowedDevOrigin !== null) {
      return (
        parsed.origin === allowedDevOrigin &&
        parsed.username === '' &&
        parsed.password === ''
      );
    }

    if (parsed.protocol !== 'file:' || parsed.hostname !== '') {
      return false;
    }
    try {
      const targetPath = path.resolve(fileURLToPath(parsed));
      return targetPath === normalizedIndexPath;
    } catch {
      return false;
    }
  };

  const buildCspHeader = (): string => {
    const scriptSrc = allowedDevOrigin !== null ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'";
    const connectSrc =
      allowedDevOrigin !== null
        ? "connect-src 'self' https: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*"
        : "connect-src 'self' https: http://localhost:* http://127.0.0.1:*";
    return [
      "default-src 'self'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      connectSrc,
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-src 'none'",
      "frame-ancestors 'none'",
    ].join('; ');
  };

  return {
    allowedDevOrigin,
    rendererFileUrl,
    isAllowedNavigation,
    buildCspHeader,
  };
}

export function attachWebContentsGuards(
  contents: GuardableWebContents,
  policy: AppNavigationPolicy,
  openExternal: (url: string) => void
): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalOAuthUrl(url)) {
      openExternal(url);
    }
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  contents.on('will-navigate', (event, targetUrl) => {
    if (!policy.isAllowedNavigation(targetUrl)) {
      event.preventDefault();
    }
  });
  contents.on('will-redirect', (event, targetUrl) => {
    if (!policy.isAllowedNavigation(targetUrl)) {
      event.preventDefault();
    }
  });
  contents.on('will-frame-navigate', (details) => {
    if (!details.isMainFrame || !policy.isAllowedNavigation(details.url)) {
      details.preventDefault();
    }
  });
}

export function isTrustedIpcEvent(
  event: IpcEventLike | null | undefined,
  expectedWebContents: ExpectedWebContentsLike | null | undefined,
  policy: AppNavigationPolicy
): boolean {
  if (!event || !expectedWebContents) {
    return false;
  }
  if (expectedWebContents.isDestroyed?.()) {
    return false;
  }
  if (event.sender !== expectedWebContents) {
    return false;
  }
  const frame = event.senderFrame;
  if (!frame || frame.parent != null) {
    return false;
  }
  if (expectedWebContents.mainFrame != null && frame !== expectedWebContents.mainFrame) {
    return false;
  }
  if (typeof frame.url !== 'string') {
    return false;
  }
  return policy.isAllowedNavigation(frame.url);
}

export function assertTrustedIpcEvent(
  event: IpcEventLike | null | undefined,
  expectedWebContents: ExpectedWebContentsLike | null | undefined,
  policy: AppNavigationPolicy
): void {
  if (!isTrustedIpcEvent(event, expectedWebContents, policy)) {
    throw new Error('Rejected IPC call from untrusted sender.');
  }
}

export function injectCspResponseHeaders(
  responseHeaders: Record<string, string[]> | undefined,
  csp: string
): Record<string, string[]> {
  const next: Record<string, string[]> = {};
  if (responseHeaders) {
    for (const [key, value] of Object.entries(responseHeaders)) {
      if (key.toLowerCase() !== 'content-security-policy') {
        next[key] = value;
      }
    }
  }
  next['Content-Security-Policy'] = [csp];
  return next;
}
