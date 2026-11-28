import type { CachedMailMessage, MailPlacement } from '../shared/ipc-channels.ts';
import {
  buildLocalBriefing,
  runLocalAiMailChat,
  type AiBulkArchivePreview,
  type AiMailChatResponse,
  type AiMailChatTurn,
  type AiMailCitation,
  type AiReplyDraftSuggestion,
  type BriefingAccountRef,
  type BriefingActionItem,
  type BriefingBillItem,
  type BriefingNoiseItem,
  type MailBriefingSnapshot,
} from './local-ai.ts';
import {
  DEFAULT_API_BASE,
  INITIAL_ACCOUNTS,
  LOCAL_DEV_API_BASE,
  PRODUCTION_API_BASE,
  SEED_MESSAGES,
  type DesktopAccountConfig,
} from './seed-data.ts';
import {
  subscribeSyncFeedSSE,
  type SyncFeedEvent,
  type SyncFeedSubscription,
} from './sse-feed.ts';

export {
  DEFAULT_API_BASE,
  INITIAL_ACCOUNTS,
  LOCAL_DEV_API_BASE,
  PRODUCTION_API_BASE,
  SEED_MESSAGES,
  buildLocalBriefing,
  runLocalAiMailChat,
  subscribeSyncFeedSSE,
  type AiBulkArchivePreview,
  type AiMailChatResponse,
  type AiMailChatTurn,
  type AiMailCitation,
  type AiReplyDraftSuggestion,
  type BriefingAccountRef,
  type BriefingActionItem,
  type BriefingBillItem,
  type BriefingNoiseItem,
  type DesktopAccountConfig,
  type MailBriefingSnapshot,
  type SyncFeedEvent,
  type SyncFeedSubscription,
};

interface RawInboxRecord {
  id: number;
  mailbox_id?: number;
  thread_id?: number;
  from: string;
  to?: string[];
  cc?: string[];
  subject: string;
  snippet?: string;
  body_text?: string;
  text?: string;
  read?: boolean;
  starred?: boolean;
  placement?: MailPlacement;
  attachment_count?: number;
  created_at: string;
}

export interface DirectV1SyncResult {
  messages: CachedMailMessage[];
  nextCursor: string | null;
}

export interface V1LoginResult {
  accessToken: string;
  tokenType: string;
  expiresIn?: number;
  organizationId?: string;
  user?: {
    id: string | number;
    email: string;
    name?: string;
  };
}

function normalizeBaseUrl(baseUrl: string): string {
  return (baseUrl.trim() || PRODUCTION_API_BASE).replace(/\/+$/, '');
}

function buildAuthHeaders(bearerToken: string, organizationId?: string, json = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${bearerToken}`,
    Accept: 'application/json',
  };
  if (organizationId?.trim()) headers['Organization-Id'] = organizationId.trim();
  if (json) headers['Content-Type'] = 'application/json';
  return headers;
}

function toCachedMessage(accountId: string, raw: RawInboxRecord): CachedMailMessage {
  const body = raw.body_text ?? raw.text ?? raw.snippet ?? '';
  return {
    id: raw.id,
    accountId,
    mailboxId: raw.mailbox_id ?? 1,
    threadId: raw.thread_id ?? raw.id,
    from: raw.from,
    to: Array.isArray(raw.to) ? raw.to : [],
    cc: Array.isArray(raw.cc) ? raw.cc : [],
    subject: raw.subject || '(No Subject)',
    snippet: raw.snippet ?? body.slice(0, 140),
    bodyText: body,
    read: Boolean(raw.read),
    starred: Boolean(raw.starred),
    placement: raw.placement ?? 'default',
    attachmentCount: raw.attachment_count ?? 0,
    createdAt: raw.created_at,
  };
}

export async function loginWithPasswordOnV1(params: {
  apiBaseUrl: string;
  email: string;
  password: string;
  totpCode?: string;
  fetchImpl?: typeof fetch;
}): Promise<V1LoginResult> {
  const fx = params.fetchImpl ?? fetch;
  const base = normalizeBaseUrl(params.apiBaseUrl);
  const bodyPayload = {
    email: params.email.trim(),
    username: params.email.trim(),
    password: params.password,
    ...(params.totpCode ? { totp_code: params.totpCode.trim() } : {}),
  };

  let response = await fx(`${base}/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(bodyPayload),
  });
  if (response.status === 404) {
    response = await fx(`${base}/v1/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(bodyPayload),
    });
  }
  if (!response.ok) throw new Error(`Zmail /v1 login failed with HTTP ${response.status}`);

  const envelope = (await response.json()) as {
    data?: {
      access_token?: string;
      token?: string;
      token_type?: string;
      expires_in?: number;
      organization_id?: string | number;
      user?: { id: string | number; email?: string; name?: string; nickname?: string };
    };
  };
  const data = envelope.data ?? {};
  const accessToken = data.access_token ?? data.token ?? '';
  if (!accessToken) throw new Error('Zmail /v1 login succeeded without access_token');
  return {
    accessToken,
    tokenType: data.token_type ?? 'Bearer',
    expiresIn: data.expires_in,
    organizationId: data.organization_id !== undefined ? String(data.organization_id) : undefined,
    user: data.user
      ? {
          id: data.user.id,
          email: data.user.email ?? params.email.trim(),
          name: data.user.name ?? data.user.nickname,
        }
      : undefined,
  };
}

export async function syncInboxFromV1(params: {
  accountId: string;
  apiBaseUrl: string;
  bearerToken: string;
  organizationId?: string;
  cursor: string | null;
  fetchImpl?: typeof fetch;
}): Promise<DirectV1SyncResult> {
  const fx = params.fetchImpl ?? fetch;
  const base = normalizeBaseUrl(params.apiBaseUrl);
  const buildUrl = (endpoint: string): string => {
    const url = new URL(`${base}${endpoint}`);
    url.searchParams.set('per_page', '50');
    if (params.cursor) url.searchParams.set('cursor', params.cursor);
    return url.toString();
  };

  const headers = buildAuthHeaders(params.bearerToken, params.organizationId);
  let response = await fx(buildUrl('/v1/inbox-messages'), { method: 'GET', headers });
  if (response.status === 404) {
    response = await fx(buildUrl('/v1/inbox'), { method: 'GET', headers });
  }
  if (!response.ok) throw new Error(`Zmail /v1 sync failed with HTTP ${response.status}`);

  const payload = (await response.json()) as {
    data?: RawInboxRecord[] | { items?: RawInboxRecord[]; next_cursor?: string | null };
    meta?: { next_cursor?: string | null };
  };
  const rows = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.data?.items)
      ? payload.data.items
      : [];
  const nextCursor =
    payload.meta?.next_cursor ?? (!Array.isArray(payload.data) ? (payload.data?.next_cursor ?? null) : null);

  return {
    messages: rows.map((row) => toCachedMessage(params.accountId, row)),
    nextCursor,
  };
}

export async function patchMessageOnV1(params: {
  apiBaseUrl: string;
  bearerToken: string;
  organizationId?: string;
  messageId: number;
  patch: { read?: boolean; starred?: boolean; placement?: MailPlacement };
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fx = params.fetchImpl ?? fetch;
  const base = normalizeBaseUrl(params.apiBaseUrl);
  const response = await fx(`${base}/v1/inbox/messages/${params.messageId}`, {
    method: 'PATCH',
    headers: buildAuthHeaders(params.bearerToken, params.organizationId, true),
    body: JSON.stringify(params.patch),
  });
  if (!response.ok) throw new Error(`Zmail /v1 message update failed with HTTP ${response.status}`);
}

export async function sendMessageOnV1(params: {
  apiBaseUrl: string;
  bearerToken: string;
  organizationId?: string;
  to: string[];
  subject: string;
  bodyText: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fx = params.fetchImpl ?? fetch;
  const base = normalizeBaseUrl(params.apiBaseUrl);
  const response = await fx(`${base}/v1/inbox/messages`, {
    method: 'POST',
    headers: buildAuthHeaders(params.bearerToken, params.organizationId, true),
    body: JSON.stringify({ to: params.to, subject: params.subject, body_text: params.bodyText }),
  });
  if (!response.ok) throw new Error(`Zmail /v1 send failed with HTTP ${response.status}`);
}

export async function fetchMailBriefingOnV1(params: {
  apiBaseUrl: string;
  bearerToken: string | null;
  organizationId?: string;
  windowHours?: number;
  fallbackMessages?: readonly CachedMailMessage[];
  fallbackAccounts?: readonly BriefingAccountRef[];
  fetchImpl?: typeof fetch;
}): Promise<MailBriefingSnapshot> {
  const hours = params.windowHours ?? 24;
  if (!params.bearerToken) {
    return buildLocalBriefing(params.fallbackMessages ?? [], params.fallbackAccounts ?? [], hours);
  }
  const fx = params.fetchImpl ?? fetch;
  const base = normalizeBaseUrl(params.apiBaseUrl);
  const url = new URL(`${base}/v1/mail-briefing`);
  url.searchParams.set('window_hours', String(hours));

  try {
    const response = await fx(url.toString(), {
      method: 'GET',
      headers: buildAuthHeaders(params.bearerToken, params.organizationId),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = (await response.json()) as { data?: Partial<MailBriefingSnapshot> };
    const local = buildLocalBriefing(params.fallbackMessages ?? [], params.fallbackAccounts ?? [], hours);
    return { ...local, ...payload.data, source: 'live', windowHours: hours };
  } catch (err) {
    if (params.fallbackMessages) {
      return buildLocalBriefing(params.fallbackMessages, params.fallbackAccounts ?? [], hours);
    }
    throw err;
  }
}

export async function sendAiMailChatOnV1(params: {
  apiBaseUrl: string;
  bearerToken: string | null;
  organizationId?: string;
  message: string;
  history?: readonly AiMailChatTurn[];
  fallbackMessages?: readonly CachedMailMessage[];
  fallbackAccounts?: readonly BriefingAccountRef[];
  fetchImpl?: typeof fetch;
}): Promise<AiMailChatResponse> {
  const history = params.history ?? [];
  if (!params.bearerToken) {
    return runLocalAiMailChat(params.message, params.fallbackMessages ?? [], params.fallbackAccounts ?? [], history);
  }
  const fx = params.fetchImpl ?? fetch;
  const base = normalizeBaseUrl(params.apiBaseUrl);
  try {
    const response = await fx(`${base}/v1/mail-ai-chat`, {
      method: 'POST',
      headers: buildAuthHeaders(params.bearerToken, params.organizationId, true),
      body: JSON.stringify({ message: params.message, history }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = (await response.json()) as { data?: Partial<AiMailChatResponse> & { reply?: string } };
    const data = payload.data ?? {};
    return {
      answer: data.answer ?? data.reply ?? '',
      source: 'live',
      citations: data.citations ?? [],
      archivePreview: data.archivePreview ?? null,
      replyDraftSuggestion: data.replyDraftSuggestion ?? null,
    };
  } catch (err) {
    if (params.fallbackMessages) {
      return runLocalAiMailChat(params.message, params.fallbackMessages, params.fallbackAccounts ?? [], history);
    }
    throw err;
  }
}
