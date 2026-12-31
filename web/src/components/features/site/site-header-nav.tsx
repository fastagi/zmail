/**
 * @component SiteHeaderNav
 * @category Feature
 * @status Stable
 * @description The main navigation of the public site header: one ruled cell per link.
 * @usage Place in the site header for global navigation.
 * @example
 * <SiteHeaderNav />
 */
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { ROUTES } from '@/constants/routes';
import { cn } from '@/utils';

const cellClassName =
  'label-mono focus-ring inline-flex items-center border-l border-border-main px-4 whitespace-nowrap hover:bg-row-hover focus-visible:-outline-offset-2! lg:px-6';

/**
 * Static public navigation. Authenticated state belongs to the console shell,
 * so the public site does not hydrate the auth store on first load.
 */
export async function SiteHeaderNav() {
  const t = await getTranslations();
  const links = [
    { href: ROUTES.CONSOLE.HOME, label: t('site.nav.console'), className: 'max-md:hidden' },
    { href: ROUTES.SITE.DOCS, label: t('site.nav.docs') },
    { href: ROUTES.SITE.TEMPLATES, label: t('site.nav.templates'), className: 'max-md:hidden' },
    { href: ROUTES.SITE.PRICING, label: t('site.nav.pricing'), className: 'max-sm:hidden' },
    { href: ROUTES.AUTH.LOGIN, label: t('auth.signIn') },
  ];

  return (
    <nav aria-label={t('site.nav.label')} className="flex items-stretch">
      {links.map(link => (
        <Link
          key={link.href}
          href={link.href}
          className={cn(cellClassName, 'text-text-subtle hover:text-text-main', link.className)}
        >
          {link.label}
        </Link>
      ))}
      <Link
        href={ROUTES.AUTH.REGISTER}
        className={cn(cellClassName, 'text-brand max-sm:hidden')}
      >
        {t('auth.createAnAccount')}
      </Link>
    </nav>
  );
}
