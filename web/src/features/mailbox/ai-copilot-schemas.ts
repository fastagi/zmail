import {
  array,
  boolean,
  int,
  literal,
  nonnegative,
  nullable,
  number,
  object,
  optional,
  string,
  union,
  type infer as Infer,
} from 'zod/mini';

export const MAIL_BOT_FILTER_MODES = ['important_only', 'all', 'vip_only'] as const;
export const MAIL_BOT_TEST_KINDS = ['test', 'briefing'] as const;
export const MAIL_AI_CHAT_ROLES = ['user', 'assistant'] as const;
export const MAIL_AI_CHAT_MESSAGE_MAX = 4_000;
export const MAIL_AI_CHAT_HISTORY_MAX = 20;

export type MailBotFilterMode = (typeof MAIL_BOT_FILTER_MODES)[number];
export type MailBotTestKind = (typeof MAIL_BOT_TEST_KINDS)[number];
export type MailAiChatRole = (typeof MAIL_AI_CHAT_ROLES)[number];

export const mailBriefingStatsSchema = object({
  unread_total: number().check(int(), nonnegative()),
  action_required_count: number().check(int(), nonnegative()),
  bills_and_alerts_count: number().check(int(), nonnegative()),
  overdue_shared_count: number().check(int(), nonnegative()),
  noise_filtered_count: number().check(int(), nonnegative()),
});

export const mailBriefingActionItemSchema = object({
  mailbox_id: number().check(int(), nonnegative()),
  mailbox_address: string(),
  message_id: number().check(int(), nonnegative()),
  thread_id: number().check(int(), nonnegative()),
  from: string(),
  subject: string(),
  summary: string(),
  category: string(),
  due_at: optional(nullable(string())),
  received_at: string(),
});

export const mailBriefingBillAlertItemSchema = object({
  mailbox_id: number().check(int(), nonnegative()),
  mailbox_address: string(),
  message_id: number().check(int(), nonnegative()),
  thread_id: number().check(int(), nonnegative()),
  from: string(),
  subject: string(),
  summary: string(),
  kind: string(),
  received_at: string(),
});

export const mailBriefingSharedHealthSchema = object({
  mailbox_id: number().check(int(), nonnegative()),
  mailbox_address: string(),
  display_name: string(),
  inbound_count: number().check(int(), nonnegative()),
  replied_count: number().check(int(), nonnegative()),
  overdue_count: number().check(int(), nonnegative()),
  oldest_unreplied_subject: optional(nullable(string())),
  oldest_unreplied_message_id: optional(nullable(number().check(int(), nonnegative()))),
  oldest_unreplied_minutes: number().check(int(), nonnegative()),
});

export const mailBriefingSchema = object({
  generated_at: string(),
  window_hours: number().check(int(), nonnegative()),
  ai_powered: boolean(),
  headline: string(),
  stats: mailBriefingStatsSchema,
  action_required: array(mailBriefingActionItemSchema),
  bills_and_alerts: array(mailBriefingBillAlertItemSchema),
  shared_mailbox_health: array(mailBriefingSharedHealthSchema),
});

export const mailBotSettingsSchema = object({
  enabled: boolean(),
  feishu_webhook_configured: boolean(),
  feishu_webhook_masked: string(),
  feishu_secret_configured: boolean(),
  has_whatsapp_webhook: boolean(),
  whatsapp_webhook_masked: string(),
  filter_mode: union([literal('important_only'), literal('all'), literal('vip_only')]),
  dnd_enabled: boolean(),
  dnd_start: string(),
  dnd_end: string(),
  timezone: string(),
  morning_brief_time: string(),
  evening_brief_time: string(),
  updated_at: optional(nullable(string())),
});

export const mailAiChatCitationSchema = object({
  mailbox_id: number().check(int(), nonnegative()),
  mailbox_address: string(),
  message_id: number().check(int(), nonnegative()),
  thread_id: number().check(int(), nonnegative()),
  from: string(),
  subject: string(),
  snippet: string(),
  received_at: string(),
});

export const mailAiChatSuggestedDraftSchema = object({
  mailbox_id: number().check(int(), nonnegative()),
  reply_to_message_id: number().check(int(), nonnegative()),
  to: string(),
  subject: string(),
  body: string(),
});

export const mailAiChatActionPreviewItemSchema = object({
  mailbox_id: number().check(int(), nonnegative()),
  message_id: number().check(int(), nonnegative()),
  subject: string(),
});

export const mailAiChatActionPreviewSchema = object({
  type: literal('archive_messages'),
  count: number().check(int(), nonnegative()),
  summary: string(),
  items: array(mailAiChatActionPreviewItemSchema),
});

export const mailAiChatActionAppliedSchema = object({
  type: literal('archive_messages'),
  applied_count: number().check(int(), nonnegative()),
});

export const mailAiChatResponseSchema = object({
  reply: string(),
  ai_powered: boolean(),
  citations: array(mailAiChatCitationSchema),
  suggested_draft: optional(nullable(mailAiChatSuggestedDraftSchema)),
  action_preview: optional(nullable(mailAiChatActionPreviewSchema)),
  action_applied: optional(nullable(mailAiChatActionAppliedSchema)),
});

export type MailBriefing = Infer<typeof mailBriefingSchema>;
export type MailBriefingActionItem = Infer<typeof mailBriefingActionItemSchema>;
export type MailBriefingBillAlertItem = Infer<typeof mailBriefingBillAlertItemSchema>;
export type MailBriefingSharedHealth = Infer<typeof mailBriefingSharedHealthSchema>;
export type MailBotSettings = Infer<typeof mailBotSettingsSchema>;
export type MailAiChatCitation = Infer<typeof mailAiChatCitationSchema>;
export type MailAiChatSuggestedDraft = Infer<typeof mailAiChatSuggestedDraftSchema>;
export type MailAiChatActionPreview = Infer<typeof mailAiChatActionPreviewSchema>;
export type MailAiChatActionApplied = Infer<typeof mailAiChatActionAppliedSchema>;
export type MailAiChatResponse = Infer<typeof mailAiChatResponseSchema>;

export interface MailBotSettingsInput {
  enabled: boolean;
  feishu_webhook_url?: string;
  feishu_secret?: string;
  clear_feishu_webhook?: boolean;
  whatsapp_webhook_url?: string;
  clear_whatsapp_webhook?: boolean;
  filter_mode: MailBotFilterMode;
  dnd_enabled: boolean;
  dnd_start: string;
  dnd_end: string;
  timezone: string;
  morning_brief_time: string;
  evening_brief_time: string;
}

export interface MailAiChatHistoryMessage {
  role: MailAiChatRole;
  content: string;
}

export interface MailAiChatConfirmAction {
  type: 'archive_messages';
  items: Array<{ mailbox_id: number; message_id: number }>;
}

export interface MailAiChatInput {
  message: string;
  history: MailAiChatHistoryMessage[];
  mailbox_id?: number | null;
  confirm_action?: MailAiChatConfirmAction | null;
}
