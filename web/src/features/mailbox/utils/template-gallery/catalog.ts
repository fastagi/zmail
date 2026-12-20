import type {
  LibraryContent,
  TemplateCategory,
  TemplateEntry,
  TemplateVariableRule,
} from '@/features/mailbox/utils/template-gallery/types';

const secret: TemplateVariableRule = { secret: true, required: true };
const required: TemplateVariableRule = { secret: false, required: true };
const optional: TemplateVariableRule = { secret: false, required: false };

/** Every built-in template, in the order the library shows them. */
export const templateCatalog: readonly TemplateEntry[] = [
  {
    slug: 'signup-code',
    category: 'account',
    kind: 'transactional',
    uses: ['api'],
    definitions: { code: secret, minutes: optional },
  },
  {
    slug: 'password-reset',
    category: 'account',
    kind: 'transactional',
    uses: ['api'],
    definitions: { reset_url: secret, minutes: optional },
  },
  {
    slug: 'team-invitation',
    category: 'account',
    kind: 'transactional',
    uses: ['api'],
    definitions: { inviter: required, team: required, invite_url: secret },
  },
  {
    slug: 'new-sign-in',
    category: 'account',
    kind: 'transactional',
    uses: ['api'],
    definitions: {
      device: required,
      location: optional,
      signed_in_at: required,
      secure_url: required,
    },
  },
  {
    slug: 'payment-receipt',
    category: 'billing',
    kind: 'transactional',
    uses: ['api'],
    definitions: {
      amount: required,
      order_number: required,
      paid_at: required,
      receipt_url: required,
      first_name: optional,
    },
  },
  {
    slug: 'payment-failed',
    category: 'billing',
    kind: 'transactional',
    uses: ['api'],
    definitions: {
      amount: required,
      retry_date: required,
      update_url: required,
      first_name: optional,
    },
  },
  {
    slug: 'trial-ending',
    category: 'billing',
    kind: 'transactional',
    uses: ['api'],
    definitions: {
      plan: required,
      trial_end_date: required,
      upgrade_url: required,
      first_name: optional,
    },
  },
  { slug: 'welcome', category: 'product', kind: 'standard', uses: ['broadcast', 'api'] },
  { slug: 'product-update', category: 'product', kind: 'standard', uses: ['broadcast', 'api'] },
  { slug: 'newsletter', category: 'product', kind: 'standard', uses: ['broadcast', 'api'] },
  { slug: 'event-invitation', category: 'notice', kind: 'standard', uses: ['broadcast', 'api'] },
  { slug: 'maintenance-notice', category: 'notice', kind: 'standard', uses: ['broadcast', 'api'] },
  { slug: 'holiday-notice', category: 'notice', kind: 'standard', uses: ['broadcast', 'api'] },
  { slug: 'support-received', category: 'reply', kind: 'standard', uses: ['api', 'reply'] },
  { slug: 'quote-follow-up', category: 'reply', kind: 'standard', uses: ['api', 'reply'] },
  { slug: 'interview-invitation', category: 'reply', kind: 'standard', uses: ['api', 'reply'] },
];

/**
 * What the library offers today. Transactional templates wait for their way into the developer
 * page, and with them the account and billing categories, which hold nothing else.
 */
export const libraryTemplates: readonly TemplateEntry[] = templateCatalog.filter(
  entry => entry.kind === 'standard'
);

export const libraryCategories: readonly TemplateCategory[] = [
  ...new Set(libraryTemplates.map(entry => entry.category)),
];

/** The wording in both languages, kept out of every page until the library opens. */
export async function loadLibraryContent(): Promise<LibraryContent> {
  const [english, chinese] = await Promise.all([
    import('@/features/mailbox/utils/template-gallery/content-en-us'),
    import('@/features/mailbox/utils/template-gallery/content-zh-hans'),
  ]);
  return { 'en-US': english.content, 'zh-Hans': chinese.content };
}
