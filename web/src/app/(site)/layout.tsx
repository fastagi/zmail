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

const footerLinkClassName = 'focus-ring rounded-sm hover:text-text-main';

/** The public pages: a plain header, the page, and a footer with the quiet links and settings. */
export default async function SiteLayout({ children }: PropsWithChildren) {
  const t = await getT('site');
  const legal = await getT('legal');
  const common = await getT('common');

  return (
    <div className="flex min-h-screen flex-col bg-bg-surface text-text-main">
      <header className="sticky top-0 z-50 bg-bg-surface">
        <div className="container flex h-[72px] items-center justify-between gap-4">
          <Link href="/" className="focus-ring flex items-center gap-2.5 rounded-md">
            <Logo className="size-[30px] text-primary" aria-hidden="true" />
            <span className="text-base font-semibold tracking-[-0.02em]">Zmail</span>
          </Link>
          <SiteHeaderNav />
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="mt-16 border-t border-divider">
        <div className="container flex flex-col gap-4 py-8 text-[13px] text-text-muted md:flex-row md:items-center md:justify-between">
          <p>
            {t('footer.copyright', { year: new Date().getFullYear() })} · {t('footer.tagline')}
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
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
            <div className="flex items-center gap-2">
              {isLocaleSwitcherEnabled && <SiteLanguageSelect label={common('toggleLanguage')} />}
              <ThemeToggle />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
