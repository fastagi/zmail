import { z } from 'zod';
import type { PageMeta } from '@/http/pagination';

export const httpAnomalyStatusGroups = ['all', '5xx', '429', '4xx', 'slow'] as const;
export type HttpAnomalyStatusGroup = (typeof httpAnomalyStatusGroups)[number];

export const systemHealthStatuses = ['healthy', 'degraded', 'critical'] as const;
export type SystemHealthStatus = (typeof systemHealthStatuses)[number];

export const anomalyFallbackModes = ['live', 'audit_feed', 'awaiting_upgrade'] as const;
export type AnomalyFallbackMode = (typeof anomalyFallbackModes)[number];

export const SLOW_REQUEST_THRESHOLD_MS = 2000;

export interface HttpAnomaly {
  id: string;
  method: string;
  path: string;
  status_code: number;
  error_code: string;
  latency_ms: number | null;
  request_id: string;
  created_at: string;
  actor_type: string;
  user_id: number | null;
  organization_id: number | null;
  client_ip: string;
  detail: string;
}

export interface HttpAnomalySummary {
  server_errors_24h: number;
  rate_limited_24h: number;
  slow_requests_24h: number;
  client_errors_24h: number;
  health_status: SystemHealthStatus;
}

export interface HttpAnomalyPage {
  items: HttpAnomaly[];
  summary: HttpAnomalySummary;
  meta: PageMeta;
  fallbackMode: AnomalyFallbackMode;
}

export interface HttpAnomalySearch {
  status_group?: HttpAnomalyStatusGroup | undefined;
  q?: string | undefined;
  page?: number | undefined;
  per_page?: number | undefined;
}

const rawNumber = z.number().finite().nonnegative();

const rawAnomalySchema = z
  .object({
    id: z.union([z.number(), z.string()]).optional(),
    method: z.string().optional(),
    path: z.string().optional(),
    status_code: z.number().int().optional(),
    status: z.number().int().optional(),
    error_code: z.string().nullable().optional(),
    latency_ms: rawNumber.nullable().optional(),
    duration_ms: rawNumber.nullable().optional(),
    latency: rawNumber.nullable().optional(),
    request_id: z.string().nullable().optional(),
    created_at: z.string().optional(),
    timestamp: z.string().optional(),
    occurred_at: z.string().optional(),
    actor_type: z.string().nullable().optional(),
    user_id: z.number().int().positive().nullable().optional(),
    organization_id: z.number().int().positive().nullable().optional(),
    client_ip: z.string().nullable().optional(),
    ip: z.string().nullable().optional(),
    message: z.string().nullable().optional(),
    detail: z.string().nullable().optional(),
    result: z.string().nullable().optional(),
  })
  .transform(
    (raw): HttpAnomaly => ({
      id:
        raw.id !== undefined
          ? String(raw.id)
          : `${raw.request_id || raw.path || 'row'}-${raw.created_at || raw.timestamp || '0'}`,
      method: (raw.method || 'GET').toUpperCase(),
      path: raw.path || '/',
      status_code: raw.status_code ?? raw.status ?? 500,
      error_code: raw.error_code?.trim() ?? '',
      latency_ms: raw.latency_ms ?? raw.duration_ms ?? raw.latency ?? null,
      request_id: raw.request_id?.trim() ?? '',
      created_at: raw.created_at || raw.timestamp || raw.occurred_at || new Date(0).toISOString(),
      actor_type: raw.actor_type?.trim() ?? '',
      user_id: raw.user_id ?? null,
      organization_id: raw.organization_id ?? null,
      client_ip: (raw.client_ip || raw.ip || '').trim(),
      detail: (raw.detail || raw.message || raw.result || '').trim(),
    }),
  );

const rawMetaSchema = z
  .object({
    current_page: z.number().int().min(1).optional(),
    last_page: z.number().int().min(1).optional(),
    per_page: z.number().int().min(1).optional(),
    total: z.number().int().min(0).optional(),
  })
  .optional();

const rawSummarySchema = z
  .object({
    server_errors_24h: z.number().int().min(0).optional(),
    server_errors: z.number().int().min(0).optional(),
    count_5xx: z.number().int().min(0).optional(),
    rate_limited_24h: z.number().int().min(0).optional(),
    rate_limited: z.number().int().min(0).optional(),
    count_429: z.number().int().min(0).optional(),
    slow_requests_24h: z.number().int().min(0).optional(),
    slow_requests: z.number().int().min(0).optional(),
    count_slow: z.number().int().min(0).optional(),
    client_errors_24h: z.number().int().min(0).optional(),
    client_errors: z.number().int().min(0).optional(),
    count_4xx: z.number().int().min(0).optional(),
    health_status: z.string().optional(),
    system_health: z.string().optional(),
    status: z.string().optional(),
  })
  .optional();

export function deriveHealthStatus(
  serverErrors: number,
  rateLimited: number,
  slowRequests: number,
  explicit?: string,
): SystemHealthStatus {
  if (explicit === 'healthy' || explicit === 'degraded' || explicit === 'critical') {
    return explicit;
  }
  if (serverErrors > 0) {
    return 'critical';
  }
  if (rateLimited > 0 || slowRequests > 0) {
    return 'degraded';
  }
  return 'healthy';
}

export function computeSummaryFromAnomalies(
  items: readonly HttpAnomaly[],
  rawSummary?: z.infer<typeof rawSummarySchema>,
): HttpAnomalySummary {
  const counted5xx = items.filter((item) => item.status_code >= 500).length;
  const counted429 = items.filter((item) => item.status_code === 429).length;
  const countedSlow = items.filter(
    (item) => item.latency_ms !== null && item.latency_ms >= SLOW_REQUEST_THRESHOLD_MS,
  ).length;
  const counted4xx = items.filter(
    (item) => item.status_code >= 400 && item.status_code < 500,
  ).length;

  const server_errors_24h =
    rawSummary?.server_errors_24h ??
    rawSummary?.server_errors ??
    rawSummary?.count_5xx ??
    counted5xx;
  const rate_limited_24h =
    rawSummary?.rate_limited_24h ?? rawSummary?.rate_limited ?? rawSummary?.count_429 ?? counted429;
  const slow_requests_24h =
    rawSummary?.slow_requests_24h ??
    rawSummary?.slow_requests ??
    rawSummary?.count_slow ??
    countedSlow;
  const client_errors_24h =
    rawSummary?.client_errors_24h ??
    rawSummary?.client_errors ??
    rawSummary?.count_4xx ??
    counted4xx;
  const explicitHealth =
    rawSummary?.health_status ?? rawSummary?.system_health ?? rawSummary?.status;

  return {
    server_errors_24h,
    rate_limited_24h,
    slow_requests_24h,
    client_errors_24h,
    health_status: deriveHealthStatus(
      server_errors_24h,
      rate_limited_24h,
      slow_requests_24h,
      explicitHealth,
    ),
  };
}

export function matchesAnomalyFilter(
  item: HttpAnomaly,
  statusGroup: HttpAnomalyStatusGroup,
  query?: string,
): boolean {
  const groupMatches =
    statusGroup === 'all'
      ? true
      : statusGroup === '5xx'
        ? item.status_code >= 500
        : statusGroup === '429'
          ? item.status_code === 429
          : statusGroup === '4xx'
            ? item.status_code >= 400 && item.status_code < 500
            : item.latency_ms !== null && item.latency_ms >= SLOW_REQUEST_THRESHOLD_MS;

  if (!groupMatches) {
    return false;
  }
  const normalized = query?.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  return (
    item.path.toLowerCase().includes(normalized) ||
    item.request_id.toLowerCase().includes(normalized) ||
    item.error_code.toLowerCase().includes(normalized) ||
    String(item.status_code).includes(normalized)
  );
}

const nestedAnomaliesDataSchema = z.object({
  items: z.array(rawAnomalySchema).optional(),
  entries: z.array(rawAnomalySchema).optional(),
  data: z.array(rawAnomalySchema).optional(),
  summary: rawSummarySchema,
  meta: rawMetaSchema,
});

export const httpAnomalyResponseSchema = z
  .object({
    code: z.literal(0).optional(),
    data: z.union([z.array(rawAnomalySchema), nestedAnomaliesDataSchema]).optional(),
    items: z.array(rawAnomalySchema).optional(),
    summary: rawSummarySchema,
    meta: rawMetaSchema,
  })
  .transform((payload): Omit<HttpAnomalyPage, 'fallbackMode'> => {
    const nested =
      payload.data && !Array.isArray(payload.data) ? payload.data : undefined;
    const items = Array.isArray(payload.data)
      ? payload.data
      : (nested?.items ?? nested?.entries ?? nested?.data ?? payload.items ?? []);
    const rawMeta = payload.meta ?? nested?.meta;
    const rawSummary = payload.summary ?? nested?.summary;
    const perPage = rawMeta?.per_page ?? Math.max(20, items.length || 20);
    const total = rawMeta?.total ?? items.length;
    const currentPage = rawMeta?.current_page ?? 1;
    const lastPage = rawMeta?.last_page ?? Math.max(1, Math.ceil(total / perPage));

    return {
      items,
      summary: computeSummaryFromAnomalies(items, rawSummary),
      meta: {
        current_page: currentPage,
        last_page: lastPage,
        per_page: perPage,
        total,
      },
    };
  });

export const publicMailboxStatusFilters = ['frozen', 'all'] as const;
export type PublicMailboxStatusFilter = (typeof publicMailboxStatusFilters)[number];

export type PublicMailboxAction = 'unfreeze' | 'freeze';

export interface PublicMailboxItem {
  id: number;
  address: string;
  user_id: number | null;
  owner_label: string;
  status: 'frozen' | 'active';
  freeze_reason: string;
  bounce_count: number;
  complaint_count: number;
  daily_sent: number;
  updated_at: string | null;
}

export interface PublicMailboxPage {
  items: PublicMailboxItem[];
  meta: PageMeta;
  fallbackMode: 'live' | 'awaiting_upgrade';
}

export interface PublicMailboxSearch {
  status?: PublicMailboxStatusFilter | undefined;
  q?: string | undefined;
  page?: number | undefined;
}

const rawPublicMailboxSchema = z
  .object({
    id: z.number().int().positive().optional(),
    mailbox_id: z.number().int().positive().optional(),
    address: z.string().optional(),
    mailbox_address: z.string().optional(),
    email: z.string().optional(),
    user_id: z.number().int().positive().nullable().optional(),
    username: z.string().nullable().optional(),
    owner_email: z.string().nullable().optional(),
    status: z.string().optional(),
    outbound_status: z.string().optional(),
    sending_paused: z.boolean().optional(),
    frozen: z.boolean().optional(),
    freeze_reason: z.string().nullable().optional(),
    pause_reason: z.string().nullable().optional(),
    trip_reason: z.string().nullable().optional(),
    reason: z.string().nullable().optional(),
    bounce_count: z.number().int().min(0).optional(),
    bounces_24h: z.number().int().min(0).optional(),
    recent_bounces: z.number().int().min(0).optional(),
    complaint_count: z.number().int().min(0).optional(),
    complaints_24h: z.number().int().min(0).optional(),
    daily_sent: z.number().int().min(0).optional(),
    sent_24h: z.number().int().min(0).optional(),
    sent_today: z.number().int().min(0).optional(),
    frozen_at: z.string().nullable().optional(),
    paused_at: z.string().nullable().optional(),
    updated_at: z.string().nullable().optional(),
    created_at: z.string().nullable().optional(),
  })
  .transform((raw): PublicMailboxItem => {
    const rawState = (raw.outbound_status || raw.status || '').toLowerCase();
    const isFrozen =
      raw.frozen === true ||
      raw.sending_paused === true ||
      rawState === 'frozen' ||
      rawState === 'paused' ||
      rawState === 'suspended' ||
      rawState === 'tripped' ||
      Boolean(raw.frozen_at || raw.paused_at);
    const resolvedId = raw.id ?? raw.mailbox_id ?? 1;

    return {
      id: resolvedId,
      address: raw.address || raw.mailbox_address || raw.email || `mailbox-${resolvedId}`,
      user_id: raw.user_id ?? null,
      owner_label: (raw.username || raw.owner_email || '').trim(),
      status: isFrozen ? 'frozen' : 'active',
      freeze_reason: (
        raw.freeze_reason ||
        raw.pause_reason ||
        raw.trip_reason ||
        raw.reason ||
        ''
      ).trim(),
      bounce_count: raw.bounce_count ?? raw.bounces_24h ?? raw.recent_bounces ?? 0,
      complaint_count: raw.complaint_count ?? raw.complaints_24h ?? 0,
      daily_sent: raw.daily_sent ?? raw.sent_24h ?? raw.sent_today ?? 0,
      updated_at: raw.frozen_at || raw.paused_at || raw.updated_at || raw.created_at || null,
    };
  });

const nestedPublicMailboxDataSchema = z.object({
  items: z.array(rawPublicMailboxSchema).optional(),
  mailboxes: z.array(rawPublicMailboxSchema).optional(),
  data: z.array(rawPublicMailboxSchema).optional(),
  meta: rawMetaSchema,
});

export const publicMailboxResponseSchema = z
  .object({
    code: z.literal(0).optional(),
    data: z.union([z.array(rawPublicMailboxSchema), nestedPublicMailboxDataSchema]).optional(),
    items: z.array(rawPublicMailboxSchema).optional(),
    meta: rawMetaSchema,
  })
  .transform((payload): Omit<PublicMailboxPage, 'fallbackMode'> => {
    const nested =
      payload.data && !Array.isArray(payload.data) ? payload.data : undefined;
    const items = Array.isArray(payload.data)
      ? payload.data
      : (nested?.items ?? nested?.mailboxes ?? nested?.data ?? payload.items ?? []);
    const rawMeta = payload.meta ?? nested?.meta;
    const perPage = rawMeta?.per_page ?? Math.max(20, items.length || 20);
    const total = rawMeta?.total ?? items.length;
    const currentPage = rawMeta?.current_page ?? 1;
    const lastPage = rawMeta?.last_page ?? Math.max(1, Math.ceil(total / perPage));

    return {
      items,
      meta: {
        current_page: currentPage,
        last_page: lastPage,
        per_page: perPage,
        total,
      },
    };
  });
