import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { getLocale } from 'next-intl/server';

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
    <div className="container pt-8 pb-6 md:pt-10">
      <Button asChild size="sm" variant="ghost" className="-ml-3 text-text-muted max-sm:h-11">
        <Link href={ROUTES.SITE.TEMPLATES}>
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('templates.all')}
        </Link>
      </Button>
      <div className="mt-4 grid gap-8 lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-12">
        <div className="space-y-6">
          <div className="space-y-3">
            <h1 className="text-[32px] leading-[1.1] font-semibold tracking-[-0.03em]">
              {content.name}
            </h1>
            <p className="text-base leading-7 text-text-muted">{content.purpose}</p>
            <div className="flex flex-wrap gap-1">
              {entry.uses.map(use => (
                <Badge key={use} variant="secondary">
                  {tm(usageKey[use])}
                </Badge>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <Button asChild>
              <Link href={libraryTemplateHref(entry.slug, locale)} prefetch={false}>
                {tm('templates.gallery.use')}
              </Link>
            </Button>
            <p className="text-[13px] leading-5 text-text-muted">{t('templates.start')}</p>
          </div>
          <div>
            <h2 className="text-[13px] font-medium text-text-muted">
              {tm('templates.gallery.variables')}
            </h2>
            <dl className="text-sm">
              {Object.entries(content.samples).map(([name, sample]) => (
                <div key={name} className="flex justify-between gap-4 border-b border-divider py-2">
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
        <section className="min-w-0 space-y-3 rounded-[20px] bg-well p-3 sm:p-6">
          <h2 className="px-1 text-[15px] font-medium break-words">{email?.subject}</h2>
          <iframe
            sandbox=""
            srcDoc={`${framePolicy}<style>body{margin:0;background:${design.settings.background}}</style>${email?.html ?? ''}`}
            title={t('templates.preview')}
            className="h-[560px] w-full rounded-lg bg-white"
          />
        </section>
      </div>
    </div>
  );
}
