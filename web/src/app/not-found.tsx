import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { getT } from '@/i18n/server';

/** Renders for any URL no route matches, outside the console shell, in the app's own look. */
export default async function NotFound() {
  const t = await getT();

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-md flex-col items-start justify-center px-6 py-16">
      <span className="font-mono text-sm font-semibold text-primary">404</span>
      <h1 className="mt-3 text-2xl font-semibold text-text-main">{t('errors.notFound')}</h1>
      <p className="mt-3 text-sm leading-6 text-text-subtle">{t('errors.notFoundDescription')}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Button asChild>
          <Link href={ROUTES.SITE.HOME}>
            <ArrowLeft aria-hidden="true" className="size-4" />
            {t('errors.backHome')}
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={ROUTES.CONSOLE.HOME}>{t('console.boundary.backToConsole')}</Link>
        </Button>
      </div>
    </main>
  );
}
