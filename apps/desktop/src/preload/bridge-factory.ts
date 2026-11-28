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
  type SetTokenRequest,
  type ZmailDesktopBridge,
} from '../shared/ipc-channels.ts';

export interface PreloadIpcRendererLike {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(channel: string, listener: (...args: any[]) => void): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  removeListener(channel: string, listener: (...args: any[]) => void): unknown;
}

export function createPreloadBridge(renderer: PreloadIpcRendererLike): ZmailDesktopBridge {
  return {
    getAuthToken: (accountId: string) =>
      renderer.invoke(IPC_CHANNELS.AUTH_GET_TOKEN, accountId) as Promise<string | null>,
    setAuthToken: (request: SetTokenRequest) =>
      renderer.invoke(IPC_CHANNELS.AUTH_SET_TOKEN, request) as Promise<{ saved: boolean }>,
    deleteAuthToken: (accountId: string) =>
      renderer.invoke(IPC_CHANNELS.AUTH_DELETE_TOKEN, accountId) as Promise<{ deleted: boolean }>,
    listAuthAccounts: () =>
      renderer.invoke(IPC_CHANNELS.AUTH_LIST_ACCOUNTS) as Promise<string[]>,
    openOAuthUrl: (request: OpenOAuthUrlRequest) =>
      renderer.invoke(IPC_CHANNELS.AUTH_OPEN_OAUTH_URL, request) as Promise<{ opened: boolean; reason?: string }>,

    upsertMessages: (messages: CachedMailMessage[]) =>
      renderer.invoke(IPC_CHANNELS.STORE_UPSERT_MESSAGES, messages) as Promise<{ count: number }>,
    deleteMessage: (request: DeleteMessageRequest) =>
      renderer.invoke(IPC_CHANNELS.STORE_DELETE_MESSAGE, request) as Promise<{ deleted: boolean }>,
    searchMessages: (query: LocalSearchQuery) =>
      renderer.invoke(IPC_CHANNELS.STORE_SEARCH_MESSAGES, query) as ReturnType<ZmailDesktopBridge['searchMessages']>,
    searchLocal: (query: LocalSearchQuery) =>
      renderer.invoke(IPC_CHANNELS.STORE_SEARCH_MESSAGES, query) as ReturnType<ZmailDesktopBridge['searchLocal']>,
    listMessages: (query?: ListMessagesQuery) =>
      renderer.invoke(IPC_CHANNELS.STORE_LIST_MESSAGES, query) as Promise<CachedMailMessage[]>,
    getStoreStats: () =>
      renderer.invoke(IPC_CHANNELS.STORE_GET_STATS) as ReturnType<ZmailDesktopBridge['getStoreStats']>,

    getDeltaCursor: (accountId: string) =>
      renderer.invoke(IPC_CHANNELS.SYNC_GET_CURSOR, accountId) as Promise<DeltaCursorState>,
    setDeltaCursor: (cursor: DeltaCursorState) =>
      renderer.invoke(IPC_CHANNELS.SYNC_SET_CURSOR, cursor) as Promise<DeltaCursorState>,
    resetAccountSync: (accountId: string) =>
      renderer.invoke(IPC_CHANNELS.SYNC_RESET_ACCOUNT, accountId) as Promise<{ reset: boolean }>,

    setBadgeCount: (count: number) =>
      renderer.invoke(IPC_CHANNELS.APP_SET_BADGE_COUNT, count) as Promise<{ count: number }>,
    notify: (payload: NativeNotificationPayload) =>
      renderer.invoke(IPC_CHANNELS.APP_NOTIFY, payload) as Promise<{ shown: boolean }>,
    copySecretToClipboard: (request: CopySecretRequest) =>
      renderer.invoke(IPC_CHANNELS.APP_COPY_SECRET, request) as Promise<{ copied: boolean; clearAfterMs: number }>,
    updateBriefSummary: (payload: BriefSummaryTrayPayload) =>
      renderer.invoke(IPC_CHANNELS.APP_UPDATE_BRIEF_SUMMARY, payload) as Promise<{ updated: boolean }>,

    onOAuthCallback: (listener: (payload: OAuthCallbackPayload) => void) => {
      const handler = (_event: unknown, payload: OAuthCallbackPayload) => listener(payload);
      renderer.on(IPC_CHANNELS.EVENT_OAUTH_CALLBACK, handler);
      return () => {
        renderer.removeListener(IPC_CHANNELS.EVENT_OAUTH_CALLBACK, handler);
      };
    },
    onComposeRequested: (listener: () => void) => {
      const handler = () => listener();
      renderer.on(IPC_CHANNELS.EVENT_COMPOSE_REQUESTED, handler);
      return () => {
        renderer.removeListener(IPC_CHANNELS.EVENT_COMPOSE_REQUESTED, handler);
      };
    },
    onSyncRequested: (listener: () => void) => {
      const handler = () => listener();
      renderer.on(IPC_CHANNELS.EVENT_SYNC_REQUESTED, handler);
      return () => {
        renderer.removeListener(IPC_CHANNELS.EVENT_SYNC_REQUESTED, handler);
      };
    },
    onSpotlightToggled: (listener: () => void) => {
      const handler = () => listener();
      renderer.on(IPC_CHANNELS.EVENT_SPOTLIGHT_TOGGLED, handler);
      return () => {
        renderer.removeListener(IPC_CHANNELS.EVENT_SPOTLIGHT_TOGGLED, handler);
      };
    },
    onBriefingRequested: (listener: () => void) => {
      const handler = () => listener();
      renderer.on(IPC_CHANNELS.EVENT_BRIEFING_REQUESTED, handler);
      return () => {
        renderer.removeListener(IPC_CHANNELS.EVENT_BRIEFING_REQUESTED, handler);
      };
    },
    onCopilotRequested: (listener: () => void) => {
      const handler = () => listener();
      renderer.on(IPC_CHANNELS.EVENT_COPILOT_REQUESTED, handler);
      return () => {
        renderer.removeListener(IPC_CHANNELS.EVENT_COPILOT_REQUESTED, handler);
      };
    },
  };
}
