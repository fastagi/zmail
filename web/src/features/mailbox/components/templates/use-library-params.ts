'use client';

import { useCallback } from 'react';
import { useLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';

import { libraryCategories } from '@/features/mailbox/utils/template-gallery/catalog';
import type { TemplateCategory } from '@/features/mailbox/utils/template-gallery/types';
import { locales, type Locale } from '@/i18n';

const VIEW_PARAM = 'view';
const CATEGORY_PARAM = 'category';
const LANGUAGE_PARAM = 'lang';
const TEMPLATE_PARAM = 'template';
const LIBRARY_VIEW = 'gallery';

/** Query that opens the library on the templates page; the team stays in `org`. */
export const TEMPLATE_LIBRARY_QUERY = `${VIEW_PARAM}=${LIBRARY_VIEW}`;

type Change = Partial<
  Record<
    typeof VIEW_PARAM | typeof CATEGORY_PARAM | typeof LANGUAGE_PARAM | typeof TEMPLATE_PARAM,
    string | null
  >
>;

/** Changes the address without loading the page again; Next reports it to `useSearchParams`. */
function writeParams(change: Change, mode: 'push' | 'replace') {
  const next = new URLSearchParams(window.location.search);
  for (const [name, value] of Object.entries(change)) {
    if (value === null) next.delete(name);
    else next.set(name, value);
  }
  const query = next.toString();
  const url = `${window.location.pathname}${query ? `?${query}` : ''}`;
  // No state of ours: Next adds its own, and only then follows the new address.
  if (mode === 'push') window.history.pushState(null, '', url);
  else window.history.replaceState(null, '', url);
}

/** What the library shows, kept in the address so a reload, Back, and a shared link keep it. */
export function useLibraryParams() {
  const params = useSearchParams();
  const interfaceLocale = useLocale();
  const categoryParam = params.get(CATEGORY_PARAM);
  const languageParam = params.get(LANGUAGE_PARAM);
  const interfaceLanguage: Locale = locales.find(locale => locale === interfaceLocale) ?? 'en-US';

  return {
    open: params.get(VIEW_PARAM) === LIBRARY_VIEW,
    category: (libraryCategories.find(category => category === categoryParam) ??
      null) as TemplateCategory | null,
    language: locales.find(locale => locale === languageParam) ?? interfaceLanguage,
    template: params.get(TEMPLATE_PARAM),
    openLibrary: useCallback(() => writeParams({ [VIEW_PARAM]: LIBRARY_VIEW }, 'push'), []),
    /** Back to the template list, or on to the editor in place of the library's entry. */
    closeLibrary: useCallback(
      (mode: 'push' | 'replace') =>
        writeParams(
          {
            [VIEW_PARAM]: null,
            [CATEGORY_PARAM]: null,
            [LANGUAGE_PARAM]: null,
            [TEMPLATE_PARAM]: null,
          },
          mode
        ),
      []
    ),
    setCategory: useCallback(
      (category: TemplateCategory | null) => writeParams({ [CATEGORY_PARAM]: category }, 'replace'),
      []
    ),
    setLanguage: useCallback(
      (language: Locale) => writeParams({ [LANGUAGE_PARAM]: language }, 'replace'),
      []
    ),
    setTemplate: useCallback(
      (slug: string | null, mode: 'push' | 'replace') =>
        writeParams({ [TEMPLATE_PARAM]: slug }, mode),
      []
    ),
  };
}

export type LibraryParams = ReturnType<typeof useLibraryParams>;
