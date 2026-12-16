import Link from 'next/link';
import { ChevronRight, FileText, Inbox, KeyRound, Mail, Megaphone, Users } from 'lucide-react';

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
      icon: Mail,
    },
    {
      title: t('home.quickLinks.emails.title'),
      description: t('home.quickLinks.emails.description'),
      href: ROUTES.CONSOLE.EMAILS,
      icon: Inbox,
    },
    {
      title: t('home.quickLinks.broadcasts.title'),
      description: t('home.quickLinks.broadcasts.description'),
      href: ROUTES.CONSOLE.MAIL_BROADCASTS,
      icon: Megaphone,
    },
    {
      title: t('home.quickLinks.contacts.title'),
      description: t('home.quickLinks.contacts.description'),
      href: ROUTES.CONSOLE.MAIL_CONTACTS,
      icon: Users,
    },
    {
      title: t('home.quickLinks.templates.title'),
      description: t('home.quickLinks.templates.description'),
      href: ROUTES.CONSOLE.MAIL_TEMPLATES,
      icon: FileText,
    },
    {
      title: t('home.quickLinks.apiAccess.title'),
      description: t('home.quickLinks.apiAccess.description'),
      href: ROUTES.CONSOLE.SETTINGS,
      icon: KeyRound,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 md:px-8 md:py-12">
      {/* The way back to the site lives at the sidebar's foot; the header only greets. */}
      <header className="mb-8">
        <GreetingClock />
        <p className="mt-1.5 text-sm text-text-muted">{t('home.welcomeDescription')}</p>
      </header>

      <LazyOnboardingChecklist />

      <section aria-labelledby="console-shortcuts">
        <h2
          id="console-shortcuts"
          className="mb-3 text-xs font-medium tracking-wide text-text-muted uppercase"
        >
          {t('home.shortcuts')}
        </h2>
        <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {quickLinks.map(({ title, description, href, icon: Icon }, index) => (
            <li key={href} className="animate-enter" style={{ animationDelay: `${index * 30}ms` }}>
              {/* The whole tile is the link: one target, no separate "Open" button. */}
              <Link
                href={href}
                className="group flex h-full items-start gap-3 rounded-2xl bg-bg-surface p-4 shadow-card transition-[box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:shadow-card-hover active:scale-[0.99] focus-ring motion-reduce:transition-none"
              >
                <span
                  aria-hidden="true"
                  className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-tray text-text-main shadow-[inset_0_0_0_1px_var(--edge-card)]"
                >
                  <Icon className="size-[18px]" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium tracking-[-0.01em] text-text-main">{title}</span>
                  <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-text-muted">
                    {description}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-text-faint transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-text-muted motion-reduce:transition-none"
                />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
