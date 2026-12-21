import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { SELF_HOST_GUIDE_URL } from '@/constants/site';
import { getT } from '@/i18n/server';

const rows = ['fit', 'care', 'need', 'cost'] as const;
const rowClassName =
  'grid grid-cols-2 gap-x-6 gap-y-1.5 border-b border-divider py-4 md:grid-cols-[200px_1fr_1fr]';

/**
 * The hosted service beside running Zmail yourself. A row's name sits above its two answers on a
 * phone, so the explicit roles keep it a table for assistive technology.
 */
export async function HostingComparison() {
  const t = await getT('site.hosting');

  return (
    <section id="hosting" className="scroll-mt-20 py-10">
      <h2
        id="hosting-title"
        className="text-[26px] font-semibold tracking-[-0.03em] text-balance sm:text-[32px]"
      >
        {t('heading')}
      </h2>
      <div role="table" aria-labelledby="hosting-title" className="mt-5 max-w-[1120px] text-[15px]">
        <div role="row" className={rowClassName}>
          <span role="columnheader" className="max-md:sr-only" />
          <span role="columnheader" className="text-[13px] font-medium text-text-subtle">
            {t('hosted')}
          </span>
          <span role="columnheader" className="text-[13px] font-medium text-text-subtle">
            {t('selfHosted')}
          </span>
        </div>
        {rows.map(row => (
          <div key={row} role="row" className={rowClassName}>
            <span
              role="rowheader"
              className="font-medium max-md:col-span-2 max-md:text-[13px] max-md:text-text-subtle"
            >
              {t(`rows.${row}.label`)}
            </span>
            <span role="cell">{t(`rows.${row}.hosted`)}</span>
            <span role="cell">{t(`rows.${row}.selfHosted`)}</span>
          </div>
        ))}
      </div>
      <div className="mt-5 flex flex-wrap gap-2.5">
        <Button asChild variant="outline">
          <Link href={ROUTES.AUTH.REGISTER}>{t('start')}</Link>
        </Button>
        <Button asChild variant="outline">
          <a href={SELF_HOST_GUIDE_URL} target="_blank" rel="noopener noreferrer">
            {t('guide')}
          </a>
        </Button>
      </div>
      <p className="mt-5 max-w-[720px] text-[13.5px] leading-[22px] text-text-muted">{t('note')}</p>
    </section>
  );
}
