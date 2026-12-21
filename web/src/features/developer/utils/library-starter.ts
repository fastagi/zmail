import { ROUTES } from '@/constants/routes';
import type { Draft } from '@/features/developer/utils/transactional-draft';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import { MAIL_TEMPLATE_NAME_MAX_LENGTH } from '@/features/mailbox/schemas';
import type { MailTemplateSummary } from '@/features/mailbox/types';
import { renderDesignHtml, renderDesignText } from '@/features/mailbox/utils/template-design';
import {
  applyBrand,
  freeTemplateName,
} from '@/features/mailbox/utils/template-gallery/apply-brand';
import type { TemplateBrand } from '@/features/mailbox/utils/template-gallery/template-brand';
import type {
  TemplateContent,
  TemplateEntry,
  TemplateSlug,
} from '@/features/mailbox/utils/template-gallery/types';
import type { Locale } from '@/i18n/locales';

/** Names the library template the templates tab starts a new one from. */
export const STARTER_PARAM = 'starter';
export const STARTER_LANGUAGE_PARAM = 'lang';

/** The developer page with a library template ready to become a transactional one. */
export function transactionalStarterHref(
  organizationId: number,
  slug: TemplateSlug,
  language: Locale
): string {
  return `${mailOrganizationHref(ROUTES.CONSOLE.DEVELOPERS, organizationId)}&tab=templates&${STARTER_PARAM}=${slug}&${STARTER_LANGUAGE_PARAM}=${language}`;
}

/** The library's identifier, or the same with the first free number from 2. */
function freeTemplateKey(slug: string, taken: readonly (string | null)[]): string {
  let key = slug;
  for (let number = 2; taken.includes(key); number += 1) key = `${slug}-${number}`;
  return key;
}

/** A library template as the dialog's draft. The sender stays open: only the team knows it. */
export function starterDraft(
  entry: TemplateEntry,
  content: TemplateContent,
  brand: TemplateBrand,
  existing: readonly Pick<MailTemplateSummary, 'name' | 'key'>[]
): Draft {
  const { subject, design } = applyBrand(entry, content, brand);
  return {
    name: freeTemplateName(
      content.name,
      existing.map(item => item.name),
      MAIL_TEMPLATE_NAME_MAX_LENGTH
    ),
    key: freeTemplateKey(
      entry.slug,
      existing.map(item => item.key)
    ),
    localPart: '',
    domain: '',
    fromName: '',
    subject,
    html: renderDesignHtml(design),
    text: renderDesignText(design),
    samples: { ...content.samples },
    definitions: Object.fromEntries(
      Object.entries(entry.definitions ?? {}).map(([name, rule]) => [name, { ...rule }])
    ),
  };
}
