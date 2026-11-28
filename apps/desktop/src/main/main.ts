import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  IPC_CHANNELS,
  type BriefSummaryTrayPayload,
  type CachedMailMessage,
  type CopySecretRequest,
  type DeleteMessageRequest,
  type DeltaCursorState,
  type ListMessagesQuery,
  type LocalSearchQuery,
  type NativeNotificationPayload,
  type OAuthCallbackPayload,
  type OpenOAuthUrlRequest,
  type OpenOAuthUrlResult,
  type SetTokenRequest,
} from '../shared/ipc-channels.ts';
import { KeychainStore, createFileKeychainBackend } from './keychain.ts';
import { LocalMailStore, createFileStorePersistence } from './local-store.ts';
import {
  createSecretClipboardGuard,
  extractVerificationCode,
  maskVerificationCode,
} from './otp-extractor.ts';
import {
  buildExecutiveTrayMenuTemplate,
  formatExecutiveTrayStatus,
  registerSpotlightShortcuts,
} from './tray-and-shortcuts.ts';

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

function extractDeepLinkArg(argv: readonly string[]): string | null {
  for (const arg of argv) {
    if (arg.startsWith(`${ZMAIL_PROTOCOL}://`)) {
      return arg;
    }
  }
  return null;
}

export async function bootstrapDesktopApp(): Promise<void> {
  const electron = await import('electron');
  const {
    app,
    BrowserWindow,
    clipboard,
    globalShortcut,
    ipcMain,
    Menu,
    nativeImage,
    Notification,
    safeStorage,
    shell,
    Tray,
  } = electron;

  const gotSingleInstanceLock = app.requestSingleInstanceLock();
  if (!gotSingleInstanceLock) {
    app.quit();
    return;
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const preloadPath = path.resolve(currentDir, '../preload/index.js');
  const rendererIndexHtml = path.resolve(currentDir, '../renderer/index.html');
  const devServerUrl = process.env.ZMAIL_DESKTOP_DEV_URL;

  const userDataDir = app.getPath('userData');
  const keychain = new KeychainStore(
    safeStorage,
    createFileKeychainBackend(path.join(userDataDir, 'keychain.enc.json'))
  );
  const localStore = new LocalMailStore(
    createFileStorePersistence(path.join(userDataDir, 'mail-cache.json'))
  );
  const secretClipboard = createSecretClipboardGuard(clipboard);
  const notifiedOtpKeys = new Set<string>();

  let mainWindow: InstanceType<typeof BrowserWindow> | null = null;
  let tray: InstanceType<typeof Tray> | null = null;
  let unreadCount = localStore.getUnreadCount();
  let briefSummary: BriefSummaryTrayPayload | null = null;
  let pendingDeepLink: OAuthCallbackPayload | null = null;

  const showMainWindow = (): void => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.show();
    mainWindow.focus();
  };

  const emitWindowEvent = (channel: string): void => {
    showMainWindow();
    mainWindow?.webContents.send(channel);
  };

  const updateTrayAndBadge = (nextUnread: number): void => {
    unreadCount = Math.max(0, Math.floor(nextUnread));
    app.setBadgeCount(unreadCount);
    if (!tray) return;
    const statusLine = formatExecutiveTrayStatus(unreadCount, briefSummary);
    tray.setToolTip(`Zmail — ${statusLine}`);
    if (process.platform === 'darwin') {
      const actionBadge = briefSummary?.actionRequiredCount ?? 0;
      tray.setTitle(actionBadge > 0 ? ` 🔴${actionBadge}` : unreadCount > 0 ? ` ${unreadCount}` : '');
    }
    const menuItems = buildExecutiveTrayMenuTemplate(unreadCount, briefSummary, {
      onOpenBriefing: () => emitWindowEvent(IPC_CHANNELS.EVENT_BRIEFING_REQUESTED),
      onOpenCopilot: () => emitWindowEvent(IPC_CHANNELS.EVENT_COPILOT_REQUESTED),
      onToggleSpotlight: () => emitWindowEvent(IPC_CHANNELS.EVENT_SPOTLIGHT_TOGGLED),
      onQuickCompose: () => emitWindowEvent(IPC_CHANNELS.EVENT_COMPOSE_REQUESTED),
      onSyncNow: () => mainWindow?.webContents.send(IPC_CHANNELS.EVENT_SYNC_REQUESTED),
      onOpenWindow: () => showMainWindow(),
    });
    tray.setContextMenu(Menu.buildFromTemplate(menuItems));
  };

  const dispatchDeepLink = (rawUrl: string): void => {
    const payload = parseOAuthDeepLink(rawUrl);
    if (!payload) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      showMainWindow();
      mainWindow.webContents.send(IPC_CHANNELS.EVENT_OAUTH_CALLBACK, payload);
    } else {
      pendingDeepLink = payload;
    }
  };

  const createMainWindow = async (): Promise<void> => {
    mainWindow = new BrowserWindow(createHardenedWindowOptions(preloadPath));

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (isAllowedExternalOAuthUrl(url)) {
        void shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
      const allowedDevOrigin = devServerUrl ? new URL(devServerUrl).origin : null;
      const isFileLoad = targetUrl.startsWith('file://');
      const isAllowedDev = allowedDevOrigin !== null && targetUrl.startsWith(allowedDevOrigin);
      if (!isFileLoad && !isAllowedDev) {
        event.preventDefault();
      }
    });

    mainWindow.once('ready-to-show', () => {
      mainWindow?.show();
      if (pendingDeepLink) {
        mainWindow?.webContents.send(IPC_CHANNELS.EVENT_OAUTH_CALLBACK, pendingDeepLink);
        pendingDeepLink = null;
      }
    });

    mainWindow.on('closed', () => {
      mainWindow = null;
    });

    if (devServerUrl) {
      await mainWindow.loadURL(devServerUrl);
    } else {
      await mainWindow.loadFile(rendererIndexHtml);
    }
  };

  const notifyIfFreshOtp = (messages: readonly CachedMailMessage[]): void => {
    if (!Notification.isSupported()) return;
    for (const msg of messages) {
      if (msg.read || msg.placement !== 'default') continue;
      const key = `${msg.accountId}:${msg.id}`;
      if (notifiedOtpKeys.has(key)) continue;
      const hit = extractVerificationCode(msg.subject, `${msg.snippet}\n${msg.bodyText}`);
      if (hit && hit.kind === 'otp') {
        notifiedOtpKeys.add(key);
        const n = new Notification({
          title: `验证码 ${maskVerificationCode(hit.code)} · 点击复制`,
          body: msg.subject,
          silent: false,
        });
        n.on('click', () => {
          secretClipboard.copySecret({ text: hit.code });
          showMainWindow();
        });
        n.show();
      }
    }
  };

  const registerIpcHandlers = (): void => {
    ipcMain.handle(IPC_CHANNELS.AUTH_GET_TOKEN, (_event, accountId: string) => keychain.getToken(accountId));
    ipcMain.handle(IPC_CHANNELS.AUTH_SET_TOKEN, (_event, req: SetTokenRequest) => {
      keychain.setToken(req.accountId, req.token);
      return { saved: true };
    });
    ipcMain.handle(IPC_CHANNELS.AUTH_DELETE_TOKEN, (_event, accountId: string) => ({
      deleted: keychain.deleteToken(accountId),
    }));
    ipcMain.handle(IPC_CHANNELS.AUTH_LIST_ACCOUNTS, () => keychain.listAccountIds());
    ipcMain.handle(IPC_CHANNELS.AUTH_OPEN_OAUTH_URL, async (_event, req: OpenOAuthUrlRequest): Promise<OpenOAuthUrlResult> => {
      if (!isAllowedExternalOAuthUrl(req.url)) {
        return { opened: false, reason: 'Blocked disallowed OAuth URL protocol.' };
      }
      await shell.openExternal(req.url);
      return { opened: true };
    });

    ipcMain.handle(IPC_CHANNELS.STORE_UPSERT_MESSAGES, (_event, messages: CachedMailMessage[]) => {
      const count = localStore.upsertMessages(messages);
      notifyIfFreshOtp(messages);
      updateTrayAndBadge(localStore.getUnreadCount());
      return { count };
    });
    ipcMain.handle(IPC_CHANNELS.STORE_DELETE_MESSAGE, (_event, req: DeleteMessageRequest) => {
      const deleted = localStore.deleteMessage(req.accountId, req.messageId);
      updateTrayAndBadge(localStore.getUnreadCount());
      return { deleted };
    });
    ipcMain.handle(IPC_CHANNELS.STORE_SEARCH_MESSAGES, (_event, query: LocalSearchQuery) => localStore.search(query));
    ipcMain.handle(IPC_CHANNELS.STORE_LIST_MESSAGES, (_event, query?: ListMessagesQuery) => localStore.listMessages(query));
    ipcMain.handle(IPC_CHANNELS.STORE_GET_STATS, () => localStore.getStats());

    ipcMain.handle(IPC_CHANNELS.SYNC_GET_CURSOR, (_event, accountId: string) => localStore.getDeltaCursor(accountId));
    ipcMain.handle(IPC_CHANNELS.SYNC_SET_CURSOR, (_event, cursor: DeltaCursorState) => localStore.setDeltaCursor(cursor));
    ipcMain.handle(IPC_CHANNELS.SYNC_RESET_ACCOUNT, (_event, accountId: string) => {
      localStore.resetAccount(accountId);
      updateTrayAndBadge(localStore.getUnreadCount());
      return { reset: true };
    });

    ipcMain.handle(IPC_CHANNELS.APP_SET_BADGE_COUNT, (_event, count: number) => {
      updateTrayAndBadge(count);
      return { count: unreadCount };
    });
    ipcMain.handle(IPC_CHANNELS.APP_NOTIFY, (_event, payload: NativeNotificationPayload) => {
      if (!Notification.isSupported()) {
        return { shown: false };
      }
      const notification = new Notification({
        title: payload.title,
        body: payload.body,
        silent: payload.silent ?? false,
      });
      notification.on('click', () => showMainWindow());
      notification.show();
      return { shown: true };
    });
    ipcMain.handle(IPC_CHANNELS.APP_COPY_SECRET, (_event, req: CopySecretRequest) => secretClipboard.copySecret(req));
    ipcMain.handle(IPC_CHANNELS.APP_UPDATE_BRIEF_SUMMARY, (_event, payload: BriefSummaryTrayPayload) => {
      briefSummary = payload;
      updateTrayAndBadge(payload.unreadCount);
      return { updated: true };
    });
  };

  if (process.defaultApp && process.argv.length >= 2 && process.argv[1]) {
    app.setAsDefaultProtocolClient(ZMAIL_PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient(ZMAIL_PROTOCOL);
  }

  app.on('second-instance', (_event, commandLine) => {
    showMainWindow();
    const deepLink = extractDeepLinkArg(commandLine);
    if (deepLink) dispatchDeepLink(deepLink);
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    dispatchDeepLink(url);
  });

  await app.whenReady();
  registerIpcHandlers();
  tray = new Tray(nativeImage.createEmpty());
  updateTrayAndBadge(unreadCount);
  await createMainWindow();

  registerSpotlightShortcuts(globalShortcut, () => emitWindowEvent(IPC_CHANNELS.EVENT_SPOTLIGHT_TOGGLED));

  const initialDeepLink = extractDeepLinkArg(process.argv);
  if (initialDeepLink) dispatchDeepLink(initialDeepLink);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    } else {
      showMainWindow();
    }
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    secretClipboard.dispose();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

if (typeof process !== 'undefined' && Boolean(process.versions?.electron)) {
  void bootstrapDesktopApp();
}
