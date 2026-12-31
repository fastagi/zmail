import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Mail } from 'lucide-react';

import { LEGAL_CONTACT_EMAIL } from '@/components/features/site/legal-document';
import { PageIntro, siteGutter } from '@/components/features/site/site-section';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { SELF_HOST_GUIDE_URL } from '@/constants/site';
import { getT } from '@/i18n/server';
import { cn } from '@/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT('site');
  return { title: t('nav.pricing'), description: t('pricing.description') };
}

/** What Zmail costs today: nothing. No prices are shown because none are set. */
export default async function PricingPage() {
  const t = await getT('site');

  return (
    <>
      <PageIntro title={t('pricing.title')} description={t('pricing.description')} />

      <div className="grid border-t border-border-main md:grid-cols-2 [&>*]:border-border-main [&>*:not(:last-child)]:max-md:border-b [&>*:nth-child(-n+2)]:md:border-b [&>*:nth-child(odd)]:md:border-r">
        <Plan
          name={t('pricing.hosted.name')}
          price={t('pricing.hosted.price')}
          description={t('pricing.hosted.description')}
        >
          <Button asChild size="lg">
            <Link href={ROUTES.AUTH.REGISTER}>{t('hosting.start')}</Link>
          </Button>
        </Plan>
        <Plan
          name={t('pricing.selfHosted.name')}
          price={t('pricing.selfHosted.price')}
          description={t('pricing.selfHosted.description')}
        >
          <Button asChild variant="outline" size="lg">
            <a href={SELF_HOST_GUIDE_URL} target="_blank" rel="noopener noreferrer">
              {t('hosting.guide')}
            </a>
          </Button>
        </Plan>

        <Question title={t('pricing.later.question')} answer={t('pricing.later.answer')}>
          <Link href={`${ROUTES.SITE.HOME}#hosting`} className={questionLinkClassName}>
            {t('pricing.later.action')}
          </Link>
        </Question>
        <Question title={t('pricing.more.question')} answer={t('pricing.more.answer')}>
          <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className={questionLinkClassName}>
            <Mail aria-hidden="true" className="size-4" />
            {t('pricing.more.action')}
          </a>
        </Question>
      </div>
    </>
  );
}

const questionLinkClassName =
  'focus-ring mt-3 inline-flex items-center gap-2 rounded-sm py-1 text-[15px] text-brand underline-offset-4 hover:underline';

function Plan({
  name,
  price,
  description,
  children,
}: {
  name: string;
  price: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className={cn(siteGutter, 'flex flex-col items-start py-8 lg:py-10')}>
      <h2 className="label-mono text-text-muted">{name}</h2>
      <p className="mt-8 text-[36px] leading-tight font-medium tracking-[-0.04em] lg:mt-12 lg:text-[44px]">
        {price}
      </p>
      <p className="mt-3 mb-8 max-w-[480px] text-[15px] leading-6 text-text-subtle">
        {description}
      </p>
      <div className="mt-auto">{children}</div>
    </section>
  );
}

function Question({
  title,
  answer,
  children,
}: {
  title: string;
  answer: string;
  children: ReactNode;
}) {
  return (
    <section className={cn(siteGutter, 'py-8')}>
      <h2 className="text-lg leading-6 font-medium tracking-[-0.02em]">{title}</h2>
      <p className="mt-1.5 text-[15px] leading-6 text-text-subtle">{answer}</p>
      {children}
    </section>
  );
}
