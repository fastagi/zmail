import { auditPageSchema } from '@/features/audit/types';
import { isAuditError } from '@/features/audit/utils/format-audit';
import {
  computeSummaryFromAnomalies,
  httpAnomalyResponseSchema,
  matchesAnomalyFilter,
  publicMailboxResponseSchema,
  type HttpAnomaly,
  type HttpAnomalyPage,
  type HttpAnomalySearch,
  type PublicMailboxPage,
  type PublicMailboxSearch,
} from '@/features/mail-operations/observability-types';
import { ApiError, http } from '@/http/client';
import { ApiErrorCode } from '@/http/codes';

export const observabilityPageSize = 20;

function withSignal(signal?: AbortSignal) {
  return signal ? { signal } : {};
}

function isNotFoundError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 404 || error.errorCode === ApiErrorCode.COMMON_NOT_FOUND)
  );
}

function emptyAnomalyFallback(perPage: number): HttpAnomalyPage {
  return {
    items: [],
    summary: {
      server_errors_24h: 0,
      rate_limited_24h: 0,
      slow_requests_24h: 0,
      client_errors_24h: 0,
      health_status: 'healthy',
    },
    meta: {
      current_page: 1,
      last_page: 1,
      per_page: perPage,
      total: 0,
    },
    fallbackMode: 'awaiting_upgrade',
  };
}

async function loadAuditFailureFallback(
  search: HttpAnomalySearch,
  signal?: AbortSignal,
): Promise<HttpAnomalyPage> {
  const perPage = search.per_page ?? observabilityPageSize;
  try {
    const auditPage = await http.get('/v1/operator/audit-logs?per_page=50', {
      responseMode: 'json',
      schema: auditPageSchema,
      ...withSignal(signal),
    });

    const failedItems: HttpAnomaly[] = auditPage.data.filter(isAuditError).map((entry) => ({
      id: String(entry.id),
      method: entry.method.toUpperCase(),
      path: entry.path,
      status_code: entry.status_code,
      error_code:
        entry.status_code === 429
          ? ApiErrorCode.COMMON_RATE_LIMITED
          : entry.status_code >= 500
            ? ApiErrorCode.COMMON_INTERNAL
            : '',
      latency_ms: null,
      request_id: entry.request_id ?? '',
      created_at: entry.created_at,
      actor_type: entry.actor_type,
      user_id: entry.user_id ?? null,
      organization_id: null,
      client_ip: '',
      detail: `${entry.action} · ${entry.resource}`,
    }));

    const summary = computeSummaryFromAnomalies(failedItems);
    const statusGroup = search.status_group ?? 'all';
    const filtered = failedItems.filter((item) =>
      matchesAnomalyFilter(item, statusGroup, search.q),
    );
    const currentPage = search.page ?? 1;
    const start = (currentPage - 1) * perPage;
    const paged = filtered.slice(start, start + perPage);

    return {
      items: paged,
      summary,
      meta: {
        current_page: currentPage,
        last_page: Math.max(1, Math.ceil(filtered.length / perPage)),
        per_page: perPage,
        total: filtered.length,
      },
      fallbackMode: 'audit_feed',
    };
  } catch {
    return emptyAnomalyFallback(perPage);
  }
}

export const observabilityService = {
  async listAnomalies(search: HttpAnomalySearch, signal?: AbortSignal): Promise<HttpAnomalyPage> {
    const perPage = search.per_page ?? observabilityPageSize;
    const params = new URLSearchParams({
      status_group: search.status_group ?? 'all',
      page: String(search.page ?? 1),
      per_page: String(perPage),
    });
    if (search.q?.trim()) {
      params.set('q', search.q.trim());
    }

    try {
      const response = await http.get(`/v1/operator/http-anomalies?${params.toString()}`, {
        responseMode: 'json',
        schema: httpAnomalyResponseSchema,
        ...withSignal(signal),
      });
      return {
        ...response,
        fallbackMode: 'live',
      };
    } catch (error) {
      if (isNotFoundError(error)) {
        return loadAuditFailureFallback(search, signal);
      }
      throw error;
    }
  },

  async listPublicMailboxes(
    search: PublicMailboxSearch,
    signal?: AbortSignal,
  ): Promise<PublicMailboxPage> {
    const params = new URLSearchParams({
      status: search.status ?? 'frozen',
      page: String(search.page ?? 1),
      per_page: String(observabilityPageSize),
    });
    if (search.q?.trim()) {
      params.set('q', search.q.trim());
    }

    try {
      const response = await http.get(`/v1/operator/public-mailboxes?${params.toString()}`, {
        responseMode: 'json',
        schema: publicMailboxResponseSchema,
        ...withSignal(signal),
      });
      return {
        ...response,
        fallbackMode: 'live',
      };
    } catch (error) {
      if (isNotFoundError(error)) {
        return {
          items: [],
          meta: {
            current_page: 1,
            last_page: 1,
            per_page: observabilityPageSize,
            total: 0,
          },
          fallbackMode: 'awaiting_upgrade',
        };
      }
      throw error;
    }
  },

  async unfreezePublicMailbox(mailboxId: number, reason?: string): Promise<void> {
    const trimmed = reason?.trim();
    await http.post(
      `/v1/operator/public-mailboxes/${mailboxId}/unfreeze`,
      trimmed ? { reason: trimmed } : {},
      { responseMode: 'json' },
    );
  },

  async freezePublicMailbox(mailboxId: number, reason?: string): Promise<void> {
    const trimmed = reason?.trim();
    await http.post(
      `/v1/operator/public-mailboxes/${mailboxId}/freeze`,
      trimmed ? { reason: trimmed } : {},
      { responseMode: 'json' },
    );
  },
};
