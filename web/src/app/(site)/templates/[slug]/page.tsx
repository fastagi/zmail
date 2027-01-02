import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { getLocale } from 'next-intl/server';

import { siteGutter } from '@/components/features/site/site-section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { usageKey } from '@/features/mailbox/components/templates/template-sketch';
import { renderDesignHtml } from '@/features/mailbox/utils/template-design';
import { applyBrand } from '@/features/mailbox/utils/template-gallery/apply-brand';
import {
  loadLibraryContent,
  templateCatalog,
} from '@/features/mailbox/utils/template-gallery/catalog';
import { libraryTemplateHref } from '@/features/mailbox/utils/template-gallery/library-address';
import { defaultBrand } from '@/features/mailbox/utils/template-gallery/template-brand';
import { renderTemplate } from '@/features/mailbox/utils/template-render';
import { locales } from '@/i18n/locales';
import { getT } from '@/i18n/server';
import { cn } from '@/utils';

/** Our own wording, but framed like any email: no scripts and nothing from the network. */
const framePolicy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`;

interface TemplatePageProps {
  params: Promise<{ slug: string }>;
}

async function readTemplate({ params }: TemplatePageProps) {
  const { slug } = await params;
  const entry = templateCatalog.find(item => item.slug === slug);
  if (!entry) notFound();
  const [library, interfaceLocale] = await Promise.all([loadLibraryContent(), getLocale()]);
  const locale = locales.find(item => item === interfaceLocale) ?? 'en-US';
  return { entry, locale, content: library[locale][entry.slug] };
}

export async function generateMetadata(props: TemplatePageProps): Promise<Metadata> {
  const { entry, content } = await readTemplate(props);
  return {
    title: content.name,
    description: content.purpose,
    alternates: { canonical: `${ROUTES.SITE.TEMPLATES}/${entry.slug}` },
  };
}

/** One built-in template with example values, and the way into the console's library. */
export default async function TemplatePage(props: TemplatePageProps) {
  const [t, tm, { entry, locale, content }] = await Promise.all([
    getT('site'),
    getT('mailbox'),
    readTemplate(props),
  ]);
  const { subject, design } = applyBrand(entry, content, defaultBrand(t('templates.brand')));
  const email = renderTemplate(
    { subject, html: renderDesignHtml(design), text: '' },
    content.samples
  );

  return (
    <>
      <Link
        href={ROUTES.SITE.TEMPLATES}
        className={cn(
          siteGutter,
          'label-mono focus-ring flex h-12 items-center gap-2 border-b border-border-main text-text-muted hover:bg-row-hover hover:text-text-main focus-visible:-outline-offset-4!'
        )}
      >
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        {t('templates.all')}
      </Link>
      <div className="grid lg:grid-cols-[420px_minmax(0,1fr)]">
        <div className={cn(siteGutter, 'space-y-8 py-10 lg:py-14')}>
          <div className="space-y-4">
            <h1 className="text-[36px] leading-[1.08] font-medium tracking-[-0.04em] text-balance lg:text-[44px]">
              {content.name}
            </h1>
            <p className="text-base leading-7 text-text-subtle">{content.purpose}</p>
            <div className="flex flex-wrap gap-1">
              {entry.uses.map(use => (
                <Badge key={use} variant="secondary">
                  {tm(usageKey[use])}
                </Badge>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <Button asChild size="lg">
              <Link href={libraryTemplateHref(entry.slug, locale)} prefetch={false}>
                {tm('templates.gallery.use')}
              </Link>
            </Button>
            <p className="text-[13px] leading-5 text-text-muted">{t('templates.start')}</p>
          </div>
          <div>
            <h2 className="label-mono border-b border-border-main pb-2.5 text-text-muted">
              {tm('templates.gallery.variables')}
            </h2>
            <dl className="text-sm">
              {Object.entries(content.samples).map(([name, sample]) => (
                <div
                  key={name}
                  className="flex justify-between gap-4 border-b border-dashed border-border-main py-2.5"
                >
                  <dt className="shrink-0">{content.prompts[name] ?? name}</dt>
                  <dd className="min-w-0 text-right break-words text-text-muted">{sample}</dd>
                </div>
              ))}
            </dl>
          </div>
          {entry.kind === 'transactional' ? (
            <p className="text-[13px] leading-5 text-text-muted">
              {tm('templates.gallery.apiNotice')}
            </p>
          ) : null}
        </div>
        <section className="dot-grid min-w-0 border-border-main px-5 py-8 max-lg:border-t sm:px-8 lg:border-l lg:p-12">
          <div className="border border-border-strong bg-bg-surface">
            <h2 className="border-b border-border-main px-4 py-3 text-[15px] leading-6 font-medium break-words sm:px-6">
              {email?.subject}
            </h2>
            <iframe
              sandbox=""
              srcDoc={`${framePolicy}<style>body{margin:0;background:${design.settings.background}}</style>${email?.html ?? ''}`}
              title={t('templates.preview')}
              className="block h-[600px] w-full"
            />
          </div>
        </section>
      </div>
    </>
  );
}
