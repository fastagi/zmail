import Link from 'next/link';

import { SectionIntro, siteGutter } from '@/components/features/site/site-section';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { SELF_HOST_GUIDE_URL } from '@/constants/site';
import { getT } from '@/i18n/server';
import { cn } from '@/utils';

const rows = ['fit', 'care', 'need', 'cost'] as const;
const rowClassName =
  'grid grid-cols-2 border-b border-border-main md:grid-cols-[1fr_1.5fr_1.5fr]';
const cellClassName = 'px-5 py-4 sm:px-8 md:border-l md:border-border-main lg:px-12';

/**
 * The hosted service beside running Zmail yourself. A row's name sits above its two answers on a
 * phone, so the explicit roles keep it a table for assistive technology.
 */
export async function HostingComparison() {
  const t = await getT('site.hosting');

  return (
    <section id="hosting" className="scroll-mt-14">
      <SectionIntro id="hosting-title" title={t('heading')} />
      <div role="table" aria-labelledby="hosting-title" className="text-[15px] leading-6">
        <div role="row" className={rowClassName}>
          <span role="columnheader" className="max-md:sr-only" />
          <span role="columnheader" className={cn(cellClassName, 'text-lg font-medium')}>
            {t('hosted')}
          </span>
          <span role="columnheader" className={cn(cellClassName, 'text-lg font-medium')}>
            {t('selfHosted')}
          </span>
        </div>
        {rows.map(row => (
          <div key={row} role="row" className={cn(rowClassName, 'border-dashed last:border-solid')}>
            <span
              role="rowheader"
              className="label-mono px-5 pt-4 text-text-muted max-md:col-span-2 sm:px-8 md:py-5 lg:px-12"
            >
              {t(`rows.${row}.label`)}
            </span>
            <span role="cell" className={cn(cellClassName, 'max-md:pt-1.5')}>
              {t(`rows.${row}.hosted`)}
            </span>
            <span role="cell" className={cn(cellClassName, 'max-md:pt-1.5')}>
              {t(`rows.${row}.selfHosted`)}
            </span>
          </div>
        ))}
      </div>
      <div
        className={cn(
          siteGutter,
          'flex flex-col gap-5 py-8 lg:flex-row lg:items-center lg:justify-between'
        )}
      >
        <p className="max-w-[640px] text-[13.5px] leading-[22px] text-text-muted">{t('note')}</p>
        <div className="flex shrink-0 flex-wrap gap-2.5">
          <Button asChild variant="outline">
            <Link href={ROUTES.AUTH.REGISTER}>{t('start')}</Link>
          </Button>
          <Button asChild variant="outline">
            <a href={SELF_HOST_GUIDE_URL} target="_blank" rel="noopener noreferrer">
              {t('guide')}
            </a>
          </Button>
        </div>
      </div>
    </section>
  );
}
