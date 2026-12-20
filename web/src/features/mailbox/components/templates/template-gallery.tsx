'use client';

import { useRef, useState } from 'react';
import { ArrowLeft, Search } from 'lucide-react';

import { PageHeader } from '@/components/common/page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { BrandDialog } from '@/features/mailbox/components/templates/brand-dialog';
import { GalleryCard } from '@/features/mailbox/components/templates/gallery-card';
import { GalleryPreview } from '@/features/mailbox/components/templates/gallery-preview';
import type { LibraryStart } from '@/features/mailbox/components/templates/template-draft';
import { useLibraryContent } from '@/features/mailbox/components/templates/use-library-content';
import type { LibraryParams } from '@/features/mailbox/components/templates/use-library-params';
import { canWriteTransactional } from '@/features/developer/utils/developer-scope';
import { transactionalStarterHref } from '@/features/developer/utils/library-starter';
import type { MailOrganization } from '@/features/mailbox/hooks/use-mail-organization';
import { applyBrand } from '@/features/mailbox/utils/template-gallery/apply-brand';
import { BRAND_MARK } from '@/features/mailbox/utils/template-gallery/blocks';
import { templateCatalog } from '@/features/mailbox/utils/template-gallery/catalog';
import {
  defaultBrand,
  type TemplateBrand,
} from '@/features/mailbox/utils/template-gallery/template-brand';
import {
  templateCategories,
  type LibraryContent,
  type TemplateCategory,
  type TemplateEntry,
} from '@/features/mailbox/utils/template-gallery/types';
import { localeNames, locales, useT } from '@/i18n';

const categoryKey = {
  account: 'templates.gallery.categoryAccount',
  billing: 'templates.gallery.categoryBilling',
  product: 'templates.gallery.categoryProduct',
  notice: 'templates.gallery.categoryNotice',
  reply: 'templates.gallery.categoryReply',
} as const satisfies Record<TemplateCategory, string>;

/** The search covers names, uses, and subjects in both languages, whichever one is shown. */
function matches(entry: TemplateEntry, content: LibraryContent, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  return locales.some(locale => {
    const { name, purpose, subject } = content[locale][entry.slug];
    return [name, purpose, subject.replaceAll(BRAND_MARK, '')].some(value =>
      value.toLowerCase().includes(needle)
    );
  });
}

/** The built-in templates in the team's brand: browse, preview, and start an unsaved copy. */
export function TemplateGallery({
  organization,
  brand,
  params,
  onBrandChange,
  onUse,
}: {
  organization: MailOrganization;
  /** Null until the team's brand is set in this browser. */
  brand: TemplateBrand | null;
  params: LibraryParams;
  onBrandChange: (brand: TemplateBrand) => void;
  onUse: (start: LibraryStart) => void;
}) {
  const t = useT('mailbox');
  const { content, failed, retry } = useLibraryContent();
  const [query, setQuery] = useState('');
  const [editingBrand, setEditingBrand] = useState(false);
  // Whether the preview added a history entry, so closing it can take the entry off again.
  const opened = useRef(false);
  // What opened the preview and the brand dialog, to give the focus back to.
  const card = useRef<HTMLElement | null>(null);
  const brandButton = useRef<HTMLElement | null>(null);
  const shownBrand = brand ?? defaultBrand(organization.name);

  const shown = content
    ? templateCatalog.filter(
        entry =>
          (params.category === null || entry.category === params.category) &&
          matches(entry, content, query)
      )
    : [];
  const wording = content?.[params.language];
  const current = templateCatalog.find(entry => entry.slug === params.template);
  const unknown = params.template !== null && !current;
  const sequence = current && shown.includes(current) ? shown : templateCatalog;
  const position = current ? sequence.indexOf(current) : -1;

  const editBrand = (button: HTMLElement) => {
    brandButton.current = button;
    setEditingBrand(true);
  };

  const openTemplate = (entry: TemplateEntry, from: HTMLElement) => {
    card.current = from;
    opened.current = true;
    params.setTemplate(entry.slug, 'push');
  };

  const closeTemplate = () => {
    if (opened.current) {
      opened.current = false;
      window.history.back();
    } else params.setTemplate(null, 'replace');
  };

  const clearFilters = () => {
    setQuery('');
    params.setCategory(null);
  };

  return (
    <>
      <div className="space-y-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="-ml-2 w-fit text-text-subtle max-sm:h-11"
          icon={<ArrowLeft className="size-4" />}
          onClick={() => params.closeLibrary('push')}
        >
          {t('templates.back')}
        </Button>
        <PageHeader
          title={t('templates.gallery.title')}
          description={t('templates.gallery.description')}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-well px-4 py-2.5">
        {brand ? (
          <p className="flex min-w-0 items-center gap-2.5 text-sm text-text-main">
            <span
              aria-hidden="true"
              className="size-4 shrink-0 rounded-full border border-divider"
              style={{ backgroundColor: brand.accent }}
            />
            <span className="truncate font-medium">{brand.name}</span>
            <span className="font-mono text-xs text-text-muted">{brand.accent}</span>
          </p>
        ) : (
          <p className="text-sm text-text-main">{t('templates.brand.hint')}</p>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="max-sm:h-11"
          onClick={event => editBrand(event.currentTarget)}
        >
          {t(brand ? 'templates.brand.edit' : 'templates.brand.setUp')}
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div
          role="group"
          aria-label={t('templates.gallery.category')}
          className="-mx-1 flex min-w-0 gap-1 p-1 max-sm:overflow-x-auto sm:flex-wrap"
        >
          {[null, ...templateCategories].map(category => (
            <Button
              key={category ?? 'all'}
              type="button"
              size="sm"
              variant={params.category === category ? 'secondary' : 'ghost'}
              aria-pressed={params.category === category}
              className="shrink-0 max-sm:h-11"
              onClick={() => params.setCategory(category)}
            >
              {t(category === null ? 'templates.gallery.categoryAll' : categoryKey[category])}
            </Button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select
            value={params.language}
            onValueChange={value => {
              const language = locales.find(locale => locale === value);
              if (language) params.setLanguage(language);
            }}
          >
            <SelectTrigger
              className="w-full sm:w-auto max-sm:h-11"
              aria-label={t('templates.gallery.language', {
                language: localeNames[params.language],
              })}
            >
              {t('templates.gallery.language', { language: localeNames[params.language] })}
            </SelectTrigger>
            <SelectContent>
              {locales.map(locale => (
                <SelectItem key={locale} value={locale}>
                  {localeNames[locale]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="relative sm:w-56">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-muted"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              className="pl-9 max-sm:h-11"
              aria-label={t('templates.gallery.search')}
              placeholder={t('templates.gallery.search')}
              onChange={event => setQuery(event.target.value)}
            />
          </div>
        </div>
      </div>

      {unknown ? (
        <Alert>
          <AlertDescription>{t('templates.gallery.unknown')}</AlertDescription>
        </Alert>
      ) : null}

      {failed ? (
        <ErrorAlert
          message={t('templates.gallery.loadFailed')}
          retryLabel={t('templates.gallery.tryAgain')}
          onRetry={retry}
        />
      ) : !content || !wording ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-40 w-full rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <p role="status" className="text-xs text-text-muted">
            {shown.length === 0
              ? t('templates.gallery.noMatch')
              : t('templates.gallery.count', { count: shown.length })}
          </p>
          {shown.length === 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="max-sm:h-11"
              onClick={clearFilters}
            >
              {t('templates.gallery.clearFilters')}
            </Button>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {shown.map((entry, index) => (
                <li key={entry.slug} className="min-w-0">
                  <GalleryCard
                    entry={entry}
                    content={wording[entry.slug]}
                    brand={shownBrand}
                    index={index}
                    onOpen={from => openTemplate(entry, from)}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {current && wording ? (
        <GalleryPreview
          entry={current}
          content={wording[current.slug]}
          brand={shownBrand}
          hasBrand={brand !== null}
          apiHref={
            canWriteTransactional(organization)
              ? transactionalStarterHref(organization.id, current.slug, params.language)
              : null
          }
          previous={sequence[position - 1]}
          next={sequence[position + 1]}
          onMove={entry => params.setTemplate(entry.slug, 'replace')}
          onUse={() => {
            const chosen = wording[current.slug];
            onUse({
              ...applyBrand(current, chosen, shownBrand),
              name: chosen.name,
              samples: { ...chosen.samples },
              broadcast: current.uses.includes('broadcast'),
            });
          }}
          onEditBrand={editBrand}
          onClose={closeTemplate}
          onClosed={() => card.current?.focus()}
        />
      ) : null}
      {editingBrand ? (
        <BrandDialog
          organizationId={organization.id}
          brand={shownBrand}
          onSaved={onBrandChange}
          onClose={() => setEditingBrand(false)}
          onClosed={() => brandButton.current?.focus()}
        />
      ) : null}
    </>
  );
}
