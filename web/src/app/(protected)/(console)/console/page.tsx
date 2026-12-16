import Link from 'next/link';
import { FileText, Inbox, KeyRound, Mail, Megaphone, Users } from 'lucide-react';

import { ROUTES } from '@/constants/routes';
import { LazyOnboardingChecklist } from '@/features/mailbox/components/onboarding-checklist-lazy';
import { getT } from '@/i18n/server';

import { GreetingClock } from './_components/greeting-clock';

/**
 * Console home (RSC): the setup guide first, until the team is set up, then the Zmail areas a
 * member works in.
 *
 * Pattern: page is a Server Component; the client islands are `GreetingClock`, which greets the
 * signed-in user by name and re-renders the wall-clock every minute, and the lazy setup guide.
 */
export default async function ConsoleHomePage() {
  const t = await getT('console');

  const quickLinks = [
    {
      title: t('home.quickLinks.mailboxes.title'),
      description: t('home.quickLinks.mailboxes.description'),
      href: ROUTES.CONSOLE.MAILBOXES,
      goKey: 'M',
      icon: Mail,
    },
    {
      title: t('home.quickLinks.emails.title'),
      description: t('home.quickLinks.emails.description'),
      href: ROUTES.CONSOLE.EMAILS,
      goKey: 'E',
      icon: Inbox,
    },
    {
      title: t('home.quickLinks.broadcasts.title'),
      description: t('home.quickLinks.broadcasts.description'),
      href: ROUTES.CONSOLE.MAIL_BROADCASTS,
      goKey: 'B',
      icon: Megaphone,
    },
    {
      title: t('home.quickLinks.contacts.title'),
      description: t('home.quickLinks.contacts.description'),
      href: ROUTES.CONSOLE.MAIL_CONTACTS,
      goKey: 'C',
      icon: Users,
    },
    {
      title: t('home.quickLinks.templates.title'),
      description: t('home.quickLinks.templates.description'),
      href: ROUTES.CONSOLE.MAIL_TEMPLATES,
      goKey: 'T',
      icon: FileText,
    },
    {
      title: t('home.quickLinks.apiAccess.title'),
      description: t('home.quickLinks.apiAccess.description'),
      href: ROUTES.CONSOLE.SETTINGS,
      goKey: 'K',
      icon: KeyRound,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-[944px] px-4 py-8 md:px-8 md:pt-11 md:pb-10">
      {/* The way back to the site lives at the sidebar's foot; the header only greets. */}
      <header className="mb-7">
        <GreetingClock />
        <p className="mt-1.5 text-sm leading-[21px] text-text-muted">{t('home.welcomeDescription')}</p>
      </header>

      <LazyOnboardingChecklist />

      <section aria-labelledby="console-shortcuts">
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <h2 id="console-shortcuts" className="text-[13px] font-semibold text-text-subtle">
            {t('home.shortcuts')}
          </h2>
          <p className="hidden text-xs text-text-muted md:block">{t('home.shortcutsHint')}</p>
        </div>
        {/* Flat rows on the panel: spacing groups them, a fill marks the one under the pointer. */}
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {quickLinks.map(({ title, description, href, goKey, icon: Icon }, index) => (
            <li key={href} className="animate-enter" style={{ animationDelay: `${index * 30}ms` }}>
              {/* The whole row is the link: one target, no separate "Open" button. */}
              <Link
                href={href}
                aria-keyshortcuts={`G ${goKey}`}
                className="group -m-0.5 flex h-full items-start gap-3 rounded-xl p-3 transition-colors duration-150 hover:bg-well focus-ring motion-reduce:transition-none"
              >
                <span
                  aria-hidden="true"
                  className="flex size-[34px] shrink-0 items-center justify-center rounded-[10px] bg-tray text-text-main dark:bg-white/[0.06]"
                >
                  <Icon className="size-[17px]" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-sm font-medium tracking-[-0.012em] text-text-main">
                    {title}
                    <span aria-hidden="true" className="text-[11.5px] font-normal text-text-faint">
                      {goKey}
                    </span>
                  </span>
                  <span className="mt-[3px] line-clamp-2 block text-[12.5px] leading-[18px] text-text-muted">
                    {description}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
