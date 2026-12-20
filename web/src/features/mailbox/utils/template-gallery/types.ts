import type { Locale } from '@/i18n/locales';
import type { DesignBlock } from '@/features/mailbox/utils/template-design';

/**
 * The built-in template library. The wording is content people send, not interface copy: it can be
 * in another language than the console, so it lives here and not in the locale files.
 */

export const templateCategories = ['account', 'billing', 'product', 'notice', 'reply'] as const;
export type TemplateCategory = (typeof templateCategories)[number];
export type TemplateUse = 'broadcast' | 'api' | 'reply';

/** Fixed once published: addresses of the library name templates by it. */
export type TemplateSlug =
  | 'signup-code'
  | 'password-reset'
  | 'team-invitation'
  | 'new-sign-in'
  | 'payment-receipt'
  | 'payment-failed'
  | 'trial-ending'
  | 'welcome'
  | 'product-update'
  | 'newsletter'
  | 'event-invitation'
  | 'maintenance-notice'
  | 'holiday-notice'
  | 'support-received'
  | 'quote-follow-up'
  | 'interview-invitation';

export interface TemplateVariableRule {
  /** Masked in the API's logs; a secret variable is always required. */
  secret: boolean;
  required: boolean;
}

/** What a library template is, whatever its language. */
export interface TemplateEntry {
  slug: TemplateSlug;
  category: TemplateCategory;
  kind: 'standard' | 'transactional';
  uses: readonly TemplateUse[];
  /** Declared for transactional templates only, as the API requires. */
  definitions?: Readonly<Record<string, TemplateVariableRule>>;
}

/** A library template's wording in one language. Text may hold the brand mark. */
export interface TemplateContent {
  name: string;
  purpose: string;
  subject: string;
  blocks: readonly DesignBlock[];
  /** Example value of every variable. */
  samples: Readonly<Record<string, string>>;
  /** What each variable is, in words, for people who do not read `{{names}}`. */
  prompts: Readonly<Record<string, string>>;
  /** Something to know before using it, when there is anything. */
  note?: string;
}

export type LocalizedContent = Readonly<Record<TemplateSlug, TemplateContent>>;
export type LibraryContent = Readonly<Record<Locale, LocalizedContent>>;
