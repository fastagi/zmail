import { ROUTES } from '@/constants/routes';
import type { TemplateSlug } from '@/features/mailbox/utils/template-gallery/types';
import type { Locale } from '@/i18n/locales';

/** The library's query parameters on the templates page. */
export const VIEW_PARAM = 'view';
export const CATEGORY_PARAM = 'category';
export const LANGUAGE_PARAM = 'lang';
export const TEMPLATE_PARAM = 'template';
export const LIBRARY_VIEW = 'gallery';

/** Query that opens the library on the templates page; the team stays in `org`. */
export const TEMPLATE_LIBRARY_QUERY = `${VIEW_PARAM}=${LIBRARY_VIEW}`;

/** One template of the console's library, for links from outside the console. */
export function libraryTemplateHref(slug: TemplateSlug, language: Locale): string {
  return `${ROUTES.CONSOLE.MAIL_TEMPLATES}?${TEMPLATE_LIBRARY_QUERY}&${TEMPLATE_PARAM}=${slug}&${LANGUAGE_PARAM}=${language}`;
}
