import type { Metadata } from 'next';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';

import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { ISSUES_URL } from '@/constants/site';
import {
  categoryKey,
  TemplateSketch,
  usageKey,
} from '@/features/mailbox/components/templates/template-sketch';
import {
  loadLibraryContent,
  templateCatalog,
} from '@/features/mailbox/utils/template-gallery/catalog';
import { CATEGORY_PARAM } from '@/features/mailbox/utils/template-gallery/library-address';
import { defaultBrand } from '@/features/mailbox/utils/template-gallery/template-brand';
import { templateCategories } from '@/features/mailbox/utils/template-gallery/types';
import { locales } from '@/i18n/locales';
import { getT } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT('site');
  return {
    title: t('templates.title'),
    description: t('templates.description'),
    alternates: { canonical: ROUTES.SITE.TEMPLATES },
  };
}

/** The built-in templates, as the console's library has them, for people without an account. */
export default async function TemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [t, tm, library, interfaceLocale, query] = await Promise.all([
    getT('site'),
    getT('mailbox'),
    loadLibraryContent(),
    getLocale(),
    searchParams,
  ]);
  const content = library[locales.find(locale => locale === interfaceLocale) ?? 'en-US'];
  const brand = defaultBrand(t('templates.brand'));
  const selected = templateCategories.find(category => category === query[CATEGORY_PARAM]) ?? null;
  const shown = templateCatalog.filter(entry => selected === null || entry.category === selected);

  return (
    <div className="container pt-10 pb-6 md:pt-14">
      <h1 className="text-[40px] leading-[1.05] font-semibold tracking-[-0.045em] sm:text-5xl lg:text-[56px]">
        {t('templates.title')}
      </h1>
      <p className="mt-5 max-w-[620px] text-base leading-7 text-pretty text-text-muted sm:text-lg">
        {t('templates.description')}
      </p>

      <nav
        aria-label={tm('templates.gallery.category')}
        className="mt-10 -ml-3 flex flex-wrap gap-1"
      >
        {[null, ...templateCategories].map(category => (
          <Button
            key={category ?? 'all'}
            asChild
            size="sm"
            variant={selected === category ? 'secondary' : 'ghost'}
            className="max-sm:h-11"
          >
            <Link
              href={
                category === null
                  ? ROUTES.SITE.TEMPLATES
                  : `${ROUTES.SITE.TEMPLATES}?${CATEGORY_PARAM}=${category}`
              }
              aria-current={selected === category ? 'true' : undefined}
              scroll={false}
            >
              {tm(category === null ? 'templates.gallery.categoryAll' : categoryKey[category])}
            </Link>
          </Button>
        ))}
      </nav>

      <ul className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((entry, index) => (
          <li key={entry.slug} className="min-w-0">
            <Link
              href={`${ROUTES.SITE.TEMPLATES}/${entry.slug}`}
              className="flex h-full flex-col overflow-hidden rounded-2xl border border-divider transition-colors hover:bg-row-hover focus-ring"
            >
              <TemplateSketch
                entry={entry}
                content={content[entry.slug]}
                brand={brand}
                index={index}
              />
              <span className="block space-y-1 px-4 py-3">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 text-[15px] font-medium break-words">
                    {content[entry.slug].name}
                  </span>
                  <span className="text-xs text-text-muted">
                    {entry.uses.map(use => tm(usageKey[use])).join(' \u00b7 ')}
                  </span>
                </span>
                <span className="block text-[13px] leading-5 text-text-muted">
                  {content[entry.slug].purpose}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <section className="mt-14 border-t border-divider pt-8">
        <h2 className="text-base font-semibold">{t('templates.questions')}</h2>
        <p className="mt-1.5 text-[15px] leading-6 text-text-muted">
          {t('templates.questionsDescription')}
        </p>
        <Button asChild variant="link" className="mt-1 px-0">
          <a href={ISSUES_URL} target="_blank" rel="noopener noreferrer">
            {t('templates.issues')}
          </a>
        </Button>
      </section>
    </div>
  );
}
