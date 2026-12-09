import { z } from 'zod';

export const testableMailProviders = ['cloudflare', 'ses'] as const;
export const mailProviderTestOutcomes = ['accepted', 'rejected', 'unavailable'] as const;

export const operatorMailProviderSchema = z.object({
  provider: z.enum(testableMailProviders),
  configured: z.boolean(),
  default: z.boolean(),
  region: z.string().optional(),
  endpoint_host: z.string().optional(),
  configuration_set: z.string().optional(),
  sns_events_configured: z.boolean().optional(),
  sns_callback_path: z.string().optional(),
  sns_callback_url: z.string().optional(),
});

export const operatorMailProvidersSchema = z.object({
  default_provider: z.string(),
  sending_domain: z.string(),
  providers: z.array(operatorMailProviderSchema),
});

export const operatorMailProviderTestSendSchema = z.object({
  provider: z.enum(testableMailProviders),
  from: z.string(),
  to: z.string(),
  outcome: z.enum(mailProviderTestOutcomes),
  message_id: z.string(),
  provider_code: z.string(),
  provider_status: z.number().int().min(0),
  sent_at: z.string(),
});

export const sesDeliveryEventTypes = [
  'accepted',
  'delivered',
  'deferred',
  'bounced',
  'failed',
  'rejected',
  'complained',
] as const;

export const operatorSESDeliveryEventSchema = z.object({
  message_kind: z.enum(['mailbox', 'transactional']),
  type: z.enum(sesDeliveryEventTypes),
  detail: z.string(),
  provider_message_id: z.string(),
  occurred_at: z.string(),
  received_at: z.string(),
});

export const operatorSESDeliveryEventsSchema = z.object({
  limit: z.literal(20),
  last_received_at: z.string().nullable(),
  events: z.array(operatorSESDeliveryEventSchema),
});

export type TestableMailProvider = (typeof testableMailProviders)[number];
export type MailProviderTestOutcome = (typeof mailProviderTestOutcomes)[number];
export type OperatorMailProvider = z.infer<typeof operatorMailProviderSchema>;
export type OperatorMailProviders = z.infer<typeof operatorMailProvidersSchema>;
export type OperatorMailProviderTestSend = z.infer<typeof operatorMailProviderTestSendSchema>;
export type SESDeliveryEventType = (typeof sesDeliveryEventTypes)[number];
export type OperatorSESDeliveryEvent = z.infer<typeof operatorSESDeliveryEventSchema>;
export type OperatorSESDeliveryEvents = z.infer<typeof operatorSESDeliveryEventsSchema>;

export interface MailProviderTestSendInput {
  provider: TestableMailProvider;
  to: string;
  from?: string;
}

function isTestableProvider(value: string): value is TestableMailProvider {
  return (testableMailProviders as readonly string[]).includes(value);
}

/**
 * The providers whose missing credentials make an organization outbound policy fail on this
 * instance, mirroring the API's routing: `cloudflare` and `cloudflare_then_ses` start with the
 * default transport (`MAILBOX_PROVIDER`), with SES only as a fallback; `ses` needs SES; and
 * `round_robin` sends through whichever of the two is configured. Domains bound to their own
 * Cloudflare account send through it regardless.
 */
export function missingProvidersForPolicy(
  policy: string,
  status: OperatorMailProviders,
): TestableMailProvider[] {
  const configured = (name: TestableMailProvider) =>
    status.providers.some((item) => item.provider === name && item.configured);
  switch (policy) {
    case 'ses':
      return configured('ses') ? [] : ['ses'];
    case 'round_robin':
      return configured('cloudflare') || configured('ses') ? [] : ['cloudflare', 'ses'];
    default: {
      const primary = status.default_provider;
      return isTestableProvider(primary) && !configured(primary) ? [primary] : [];
    }
  }
}
