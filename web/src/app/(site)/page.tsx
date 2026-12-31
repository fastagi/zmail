import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { HostingComparison } from '@/components/features/site/hosting-comparison';
import { InboxPreview } from '@/components/features/site/inbox-preview';
import {
  accentBand,
  PageIntro,
  SectionIntro,
  sectionTitleClassName,
  siteGutter,
} from '@/components/features/site/site-section';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { SELF_HOST_GUIDE_URL } from '@/constants/site';
import { getT } from '@/i18n/server';
import { cn } from '@/utils';

const receiptRequest = `POST /v1/outbound-mail-messages
X-API-Key: <key>
Idempotency-Key: receipt-1042
Content-Type: application/json

{
  "from": "billing@atlas.example",
  "to": ["maya@example.com"],
  "subject": "Receipt for order 1042",
  "text": "Thanks, Maya. We received your payment."
}`;
const personalItems = ['gmail', 'outlook', 'imap'] as const;
const teamItems = ['help', 'billing', 'news'] as const;

const steps = ['send', 'reply', 'assign'] as const;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT('site');
  const title = t('hero.title');
  const description = t('hero.description');
  return { title, description, openGraph: { title: `Zmail · ${title}`, description } };
}

export default async function HomePage() {
  const t = await getT('site');

  return (
    <>
      <PageIntro title={t('hero.title')} description={t('hero.line')}>
        <Button asChild size="xl">
          <Link href={ROUTES.AUTH.REGISTER}>{t('hero.primary')}</Link>
        </Button>
        <a
          href={SELF_HOST_GUIDE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="focus-ring rounded-sm py-2.5 text-[15px] text-brand underline-offset-4 hover:underline"
        >
          {t('hero.secondary')}
        </a>
      </PageIntro>

      <div
        className={cn(siteGutter, 'dot-grid border-y border-border-main pt-8 sm:pt-12 lg:pt-16')}
      >
        <InboxPreview />
      </div>

      <section>
        <SectionIntro title={t('steps.heading')} />
        <ol className="grid md:grid-cols-3">
          {steps.map((key, index) => (
            <li
              key={key}
              className="flex min-w-0 flex-col border-border-main px-5 py-6 not-last:border-b sm:px-8 md:not-last:border-r md:not-last:border-b-0 lg:px-12 lg:py-8"
            >
              <span aria-hidden="true" className="label-mono text-brand">
                [0{index + 1}]
              </span>
              <h3 className="mt-6 mb-4 text-xl leading-7 font-medium tracking-[-0.025em] md:mt-14 lg:text-2xl lg:leading-8">
                {t(`steps.${key}.title`)}
              </h3>
              <p className="mt-auto flex flex-wrap justify-between gap-x-4 border-t border-dashed border-border-main pt-3 text-sm">
                <span>{t(`steps.${key}.from`)}</span>
                <span className="text-text-muted">{t(`steps.${key}.note`)}</span>
              </p>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-t border-border-main">
        <SectionIntro title={t('spaces.heading')} description={t('spaces.description')} />
        <div className="grid lg:grid-cols-2">
          <Space
            className="border-border-main max-lg:border-b lg:border-r"
            title={t('spaces.personal.title')}
            description={t('spaces.personal.description')}
            items={personalItems.map(key => ({
              key,
              name: t(`spaces.personal.items.${key}.name`),
              note: t(`spaces.personal.items.${key}.note`),
            }))}
          />
          <Space
            title={t('spaces.team.title')}
            description={t('spaces.team.description')}
            items={teamItems.map(key => ({
              key,
              name: `${key}@`,
              note: t(`spaces.team.items.${key}`),
            }))}
          />
        </div>
      </section>

      <section id="sending-api" className={cn('grid scroll-mt-14 lg:grid-cols-2', accentBand)}>
        <div className={cn(siteGutter, 'flex flex-col items-start py-10 lg:py-14')}>
          <h2 className={sectionTitleClassName}>{t('sample.title')}</h2>
          <p className="mt-4 mb-8 max-w-md text-base leading-7">{t('sample.description')}</p>
          <Link
            href={ROUTES.CONSOLE.DEVELOPERS}
            className="focus-ring mt-auto inline-flex h-11 items-center gap-2 rounded-md border border-current/40 px-4 text-sm font-medium hover:border-current focus-visible:outline-current!"
          >
            {t('sample.action')}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </div>
        <pre
          tabIndex={0}
          aria-label={t('sample.title')}
          className={cn(
            siteGutter,
            'focus-ring min-w-0 overflow-x-auto border-current/25 py-8 font-mono text-[12.5px] leading-6 focus-visible:-outline-offset-4! focus-visible:outline-current! max-lg:border-t lg:border-l lg:py-14'
          )}
        >
          <code>{receiptRequest}</code>
        </pre>
      </section>

      <HostingComparison />
    </>
  );
}

/** One kind of space, with the sort of thing that lives in it. */
function Space({
  title,
  description,
  items,
  className,
}: {
  title: string;
  description: string;
  items: ReadonlyArray<{ key: string; name: string; note: string }>;
  className?: string;
}) {
  return (
    <div className={cn(siteGutter, 'min-w-0 py-8 lg:py-10', className)}>
      <h3 className="text-2xl leading-8 font-medium tracking-[-0.03em]">{title}</h3>
      <p className="mt-1.5 text-[15px] leading-6 text-text-muted">{description}</p>
      <ul className="mt-8">
        {items.map(item => (
          <li
            key={item.key}
            className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-dashed border-border-main py-3.5 text-[15px] leading-6"
          >
            <span>{item.name}</span>
            <span className="text-sm text-text-muted">{item.note}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
