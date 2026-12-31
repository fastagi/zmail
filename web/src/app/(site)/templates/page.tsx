import type { Metadata } from 'next';
import Link from 'next/link';
import { getLocale } from 'next-intl/server';

import { PageIntro, siteGutter } from '@/components/features/site/site-section';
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
import { cn } from '@/utils';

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
    <>
      <PageIntro title={t('templates.title')} description={t('templates.line')} />

      <nav
        aria-label={tm('templates.gallery.category')}
        className="flex overflow-x-auto border-y border-border-main"
      >
        {[null, ...templateCategories].map(category => (
          <Link
            key={category ?? 'all'}
            href={
              category === null
                ? ROUTES.SITE.TEMPLATES
                : `${ROUTES.SITE.TEMPLATES}?${CATEGORY_PARAM}=${category}`
            }
            aria-current={selected === category ? 'true' : undefined}
            scroll={false}
            className={cn(
              'label-mono focus-ring flex h-12 shrink-0 items-center border-r border-border-main px-4 focus-visible:-outline-offset-4! sm:px-6',
              selected === category
                ? 'bg-block text-block-ink focus-visible:outline-current!'
                : 'text-text-subtle hover:bg-row-hover hover:text-text-main'
            )}
          >
            {tm(category === null ? 'templates.gallery.categoryAll' : categoryKey[category])}
          </Link>
        ))}
      </nav>

      <ul className="grid overflow-hidden sm:-mr-px sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((entry, index) => (
          <li key={entry.slug} className="min-w-0 border-b border-border-main sm:border-r">
            <Link
              href={`${ROUTES.SITE.TEMPLATES}/${entry.slug}`}
              className="focus-ring flex h-full flex-col hover:bg-row-hover focus-visible:-outline-offset-2!"
            >
              <TemplateSketch
                entry={entry}
                content={content[entry.slug]}
                brand={brand}
                index={index}
              />
              <span className="block space-y-1.5 border-t border-border-main px-5 py-5 sm:px-6">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 text-lg leading-6 font-medium tracking-[-0.02em] break-words">
                    {content[entry.slug].name}
                  </span>
                  <span className="label-mono text-text-muted">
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

      <section
        className={cn(
          siteGutter,
          'flex flex-col items-start gap-x-8 gap-y-3 py-10 sm:flex-row sm:items-end sm:justify-between'
        )}
      >
        <div>
          <h2 className="text-lg leading-6 font-medium tracking-[-0.02em]">
            {t('templates.questions')}
          </h2>
          <p className="mt-1.5 text-[15px] leading-6 text-text-muted">
            {t('templates.questionsDescription')}
          </p>
        </div>
        <a
          href={ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="focus-ring rounded-sm py-1 text-[15px] text-brand underline-offset-4 hover:underline"
        >
          {t('templates.issues')}
        </a>
      </section>
    </>
  );
}
