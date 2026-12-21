import type { Metadata } from 'next';
import Link from 'next/link';
import { Mail } from 'lucide-react';

import { LEGAL_CONTACT_EMAIL } from '@/components/features/site/legal-document';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { SELF_HOST_GUIDE_URL } from '@/constants/site';
import { getT } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT('site');
  return { title: t('nav.pricing'), description: t('pricing.description') };
}

/** What Zmail costs today: nothing. No prices are shown because none are set. */
export default async function PricingPage() {
  const t = await getT('site');

  return (
    <div className="container pt-10 pb-6 md:pt-14">
      <h1 className="text-[40px] leading-[1.05] font-semibold tracking-[-0.045em] sm:text-5xl lg:text-[56px]">
        {t('pricing.title')}
      </h1>
      <p className="mt-5 max-w-[620px] text-base leading-7 text-pretty text-text-muted sm:text-lg">
        {t('pricing.description')}
      </p>

      <div className="mt-10 grid max-w-[1120px] gap-6 md:grid-cols-2">
        <section className="flex flex-col items-start rounded-[20px] border border-divider p-6 sm:p-8">
          <h2 className="text-base font-semibold">{t('pricing.hosted.name')}</h2>
          <p className="mt-1.5 text-[32px] font-semibold tracking-[-0.03em]">
            {t('pricing.hosted.price')}
          </p>
          <p className="mt-2 mb-6 text-[15px] leading-6 text-text-muted">
            {t('pricing.hosted.description')}
          </p>
          <Button asChild className="mt-auto">
            <Link href={ROUTES.AUTH.REGISTER}>{t('hosting.start')}</Link>
          </Button>
        </section>
        <section className="flex flex-col items-start rounded-[20px] border border-divider p-6 sm:p-8">
          <h2 className="text-base font-semibold">{t('pricing.selfHosted.name')}</h2>
          <p className="mt-1.5 text-[32px] font-semibold tracking-[-0.03em]">
            {t('pricing.selfHosted.price')}
          </p>
          <p className="mt-2 mb-6 text-[15px] leading-6 text-text-muted">
            {t('pricing.selfHosted.description')}
          </p>
          <Button asChild variant="outline" className="mt-auto">
            <a href={SELF_HOST_GUIDE_URL} target="_blank" rel="noopener noreferrer">
              {t('hosting.guide')}
            </a>
          </Button>
        </section>

        <section className="pt-4">
          <h2 className="text-[15px] font-semibold">{t('pricing.later.question')}</h2>
          <p className="mt-1.5 text-[15px] leading-6 text-text-muted">
            {t('pricing.later.answer')}
          </p>
          <Button asChild variant="link" className="mt-1 px-0">
            <Link href={`${ROUTES.SITE.HOME}#hosting`}>{t('pricing.later.action')}</Link>
          </Button>
        </section>
        <section className="pt-4">
          <h2 className="text-[15px] font-semibold">{t('pricing.more.question')}</h2>
          <p className="mt-1.5 text-[15px] leading-6 text-text-muted">{t('pricing.more.answer')}</p>
          <Button asChild variant="outline" size="sm" className="mt-3">
            <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>
              <Mail aria-hidden="true" />
              {t('pricing.more.action')}
            </a>
          </Button>
        </section>
      </div>
    </div>
  );
}
