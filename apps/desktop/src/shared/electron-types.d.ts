export interface SafeStorage {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface Clipboard {
  readText(): string;
  writeText(text: string): void;
}

export interface GlobalShortcut {
  register(accelerator: string, callback: () => void): boolean;
  unregisterAll(): void;
}

export interface WebFrameMain {
  url: string;
  parent: WebFrameMain | null;
}

export interface IpcMainInvokeEvent {
  sender: unknown;
  senderFrame: WebFrameMain | null;
}

export interface IpcMain {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown): void;
}

export interface IpcRendererEvent {
  sender: unknown;
}

export interface IpcRenderer {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(channel: string, listener: (event: IpcRendererEvent, ...args: any[]) => void): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  removeListener(channel: string, listener: (...args: any[]) => void): this;
}

export interface ContextBridge {
  exposeInMainWorld(apiKey: string, api: unknown): void;
}

export interface WebRequestHeadersDetails {
  resourceType?: string;
  responseHeaders?: Record<string, string[]>;
}

export interface ElectronSession {
  webRequest: {
    onHeadersReceived(
      listener: (
        details: WebRequestHeadersDetails,
        callback: (response: { responseHeaders?: Record<string, string[]> }) => void
      ) => void
    ): void;
  };
}

export interface WebContents {
  mainFrame: WebFrameMain | null;
  session?: ElectronSession;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
  setWindowOpenHandler(handler: (details: { url: string }) => { action: 'allow' | 'deny' }): void;
  on(event: 'will-navigate', listener: (event: { preventDefault(): void }, url: string) => void): void;
  on(event: 'will-redirect', listener: (event: { preventDefault(): void }, url: string) => void): void;
  on(
    event: 'will-frame-navigate',
    listener: (details: { preventDefault(): void; url: string; isMainFrame: boolean }) => void
  ): void;
  on(event: 'will-attach-webview', listener: (event: { preventDefault(): void }) => void): void;
}

export declare class BrowserWindow {
  webContents: WebContents;
  constructor(options: object);
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  isDestroyed(): boolean;
  once(event: 'ready-to-show', listener: () => void): void;
  on(event: 'closed', listener: () => void): void;
  loadURL(url: string): Promise<void>;
  loadFile(filePath: string): Promise<void>;
  static getAllWindows(): BrowserWindow[];
}

export declare class Tray {
  constructor(image: unknown);
  setToolTip(toolTip: string): void;
  setTitle(title: string): void;
  setContextMenu(menu: unknown): void;
}

export declare class Notification {
  constructor(options: { title: string; body: string; silent?: boolean });
  on(event: 'click', listener: () => void): void;
  show(): void;
  static isSupported(): boolean;
}

export const Menu: {
  buildFromTemplate(template: readonly object[]): unknown;
};

export const nativeImage: {
  createEmpty(): unknown;
};

export const shell: {
  openExternal(url: string): Promise<void>;
};

export const session: {
  defaultSession: ElectronSession;
};

export const app: {
  isPackaged?: boolean;
  requestSingleInstanceLock(): boolean;
  quit(): void;
  getPath(name: string): string;
  setBadgeCount(count: number): boolean;
  setAsDefaultProtocolClient(protocol: string, path?: string, args?: string[]): boolean;
  whenReady(): Promise<void>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, listener: (...args: any[]) => void): void;
};

export const clipboard: Clipboard;
export const globalShortcut: GlobalShortcut;
export const ipcMain: IpcMain;
export const ipcRenderer: IpcRenderer;
export const contextBridge: ContextBridge;
export const safeStorage: SafeStorage;
