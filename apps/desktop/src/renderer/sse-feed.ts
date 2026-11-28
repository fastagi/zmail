import { PRODUCTION_API_BASE } from './seed-data.ts';

export interface SyncFeedEvent {
  id: string | null;
  event: string;
  data: unknown;
  rawData: string;
}

export interface SyncFeedSubscription {
  close: () => void;
}

export function subscribeSyncFeedSSE(params: {
  apiBaseUrl: string;
  bearerToken: string;
  organizationId?: string;
  onEvent: (event: SyncFeedEvent) => void;
  onError?: (error: unknown, attempt: number) => void;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  fetchImpl?: typeof fetch;
}): SyncFeedSubscription {
  const fx = params.fetchImpl ?? fetch;
  const base = (params.apiBaseUrl.trim() || PRODUCTION_API_BASE).replace(/\/+$/, '');
  const minDelay = Math.max(50, params.initialBackoffMs ?? 1000);
  const maxDelay = Math.max(minDelay, params.maxBackoffMs ?? 30_000);
  let closed = false;
  let lastEventId: string | null = null;
  let attempt = 0;
  let controller: AbortController | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const consumeBlock = (block: string) => {
    let eventName = 'message';
    let id: string | null = null;
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) eventName = line.slice(6).trim() || 'message';
      else if (line.startsWith('id:')) id = line.slice(3).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) return;
    if (id) lastEventId = id;
    const rawData = dataLines.join('\n');
    let parsed: unknown = rawData;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      // keep plain string
    }
    params.onEvent({ id, event: eventName, data: parsed, rawData });
  };

  const connect = async () => {
    while (!closed) {
      controller = new AbortController();
      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${params.bearerToken}`,
          Accept: 'text/event-stream',
          'Cache-Control': 'no-cache',
        };
        if (params.organizationId?.trim()) {
          headers['Organization-Id'] = params.organizationId.trim();
        }
        if (lastEventId) headers['Last-Event-ID'] = lastEventId;
        const response = await fx(`${base}/v1/mail-sync-feed`, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          throw new Error(`SSE stream failed with HTTP ${response.status}`);
        }
        attempt = 0;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!closed) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split(/\r?\n\r?\n/);
          buffer = parts.pop() ?? '';
          for (const part of parts) consumeBlock(part);
        }
        if (buffer.trim()) consumeBlock(buffer);
      } catch (err) {
        if (closed) break;
        attempt += 1;
        params.onError?.(err, attempt);
      }
      if (closed) break;
      const backoff = Math.min(maxDelay, minDelay * 2 ** Math.max(0, attempt - 1));
      await new Promise<void>((resolve) => {
        reconnectTimer = setTimeout(resolve, backoff);
      });
    }
  };

  void connect();

  return {
    close() {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      controller?.abort();
    },
  };
}
