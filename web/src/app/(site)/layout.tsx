import { PropsWithChildren } from 'react';
import Link from 'next/link';
import { SiteHeaderNav } from '@/components/features/site/site-header-nav';
import { SiteLanguageSelect } from '@/components/features/site/site-language-select';
import { isLocaleSwitcherEnabled } from '@/i18n/config';
import { ThemeToggle } from '@/components/theme-toggle';
import { Logo } from '@/components/ui/icons';
import { ROUTES } from '@/constants/routes';
import { REPOSITORY_URL } from '@/constants/site';
import { getT } from '@/i18n/server';

const footerLinkClassName = 'focus-ring rounded-sm py-1 hover:text-text-main';

/** The public pages inside one hairline frame: a ruled header, the page, and a ruled footer. */
export default async function SiteLayout({ children }: PropsWithChildren) {
  const t = await getT('site');
  const legal = await getT('legal');
  const common = await getT('common');

  return (
    <div className="bg-bg-canvas text-text-main sm:p-2">
      <div className="mx-auto flex min-h-screen max-w-[1520px] flex-col border-border-main sm:min-h-[calc(100vh-1rem)] sm:border">
        <header className="sticky top-0 z-50 flex h-14 items-stretch justify-between border-b border-border-main bg-bg-canvas">
          <Link
            href="/"
            className="focus-ring flex items-center gap-2.5 px-5 focus-visible:-outline-offset-2! sm:px-8 lg:px-12"
          >
            <Logo className="size-6 text-text-main" aria-hidden="true" />
            <span className="text-lg font-medium tracking-[-0.03em]">Zmail</span>
          </Link>
          <SiteHeaderNav />
        </header>

        <main className="flex-1">{children}</main>

        <footer className="flex flex-col border-t border-border-main text-[13px] leading-5 text-text-muted lg:flex-row">
          <p className="px-5 pt-5 sm:px-8 lg:py-5 lg:pl-12">
            {t('footer.copyright', { year: new Date().getFullYear() })} · {t('footer.tagline')} ·{' '}
            {t('hero.license')}
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-4 sm:px-8 lg:ml-auto lg:px-6">
            <Link href={ROUTES.SITE.DOCS} className={footerLinkClassName}>
              {t('nav.docs')}
            </Link>
            <Link href={ROUTES.SITE.TEMPLATES} className={footerLinkClassName}>
              {t('nav.templates')}
            </Link>
            <Link href={ROUTES.SITE.PRICING} className={footerLinkClassName}>
              {t('nav.pricing')}
            </Link>
            <Link href="/privacy" className={footerLinkClassName}>
              {legal('footer.privacy')}
            </Link>
            <Link href="/terms" className={footerLinkClassName}>
              {legal('footer.terms')}
            </Link>
            <a
              href={REPOSITORY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={footerLinkClassName}
            >
              GitHub
            </a>
          </div>
          <div className="flex items-stretch border-border-main max-lg:border-t lg:border-l">
            {isLocaleSwitcherEnabled && (
              <div className="flex items-center px-2 py-2 sm:px-5 lg:px-2">
                <SiteLanguageSelect label={common('toggleLanguage')} />
              </div>
            )}
            <div className="flex items-center border-x border-border-main px-3 lg:border-r-0">
              <ThemeToggle />
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
