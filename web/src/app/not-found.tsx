import { ROUTES } from '@/constants/routes';
import { getT } from '@/i18n/server';

// Plain links styled like the root error page's button: `buttonVariants` or `next/link` here would
// add JavaScript to every route's first load, because the root not-found ships with each of them.
const linkBase =
  'inline-flex h-10 items-center justify-center rounded-md px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';

/** Renders for any URL no route matches, outside the console shell, in the app's own look. */
export default async function NotFound() {
  const t = await getT();

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-md flex-col items-start justify-center px-6 py-16">
      <span className="font-mono text-sm font-semibold text-primary">404</span>
      <h1 className="mt-3 text-2xl font-semibold text-text-main">{t('errors.notFound')}</h1>
      <p className="mt-3 text-sm leading-6 text-text-subtle">{t('errors.notFoundDescription')}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <a
          href={ROUTES.SITE.HOME}
          className={`${linkBase} bg-primary text-primary-foreground hover:bg-primary/90`}
        >
          {t('errors.backHome')}
        </a>
        <a
          href={ROUTES.CONSOLE.HOME}
          className={`${linkBase} border border-border-main text-text-main hover:bg-accent`}
        >
          {t('console.boundary.backToConsole')}
        </a>
      </div>
    </main>
  );
}
