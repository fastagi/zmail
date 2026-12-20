import {
  AtSign,
  Bell,
  Code2,
  FileText,
  Globe,
  Home,
  Inbox,
  List,
  Mail,
  Megaphone,
  Settings,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  User,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';

import { isWebFeatureEnabled } from '@/config/features';
import { ROUTES } from '@/constants/routes';
import type { MemberFeatures, Organization } from '@/features/organization/types';
import type { AllTranslationKeys } from '@/i18n';

export interface NavItem {
  titleKey: Exclude<
    Extract<AllTranslationKeys, `nav.${string}`>,
    'nav.backTo' | 'nav.unread' | 'nav.space.switch'
  >;
  href: string;
  icon: LucideIcon;
  /** Shown only to members granted one of these features in the active team. */
  features?: readonly (keyof MemberFeatures)[];
  /** The letter pressed after `G` to go here. */
  goKey?: string;
}

const { CONSOLE } = ROUTES;

const workItems: readonly NavItem[] = [
  { titleKey: 'nav.inbox', href: CONSOLE.MAILBOXES, icon: Inbox, goKey: 'M' },
  { titleKey: 'nav.emails', href: CONSOLE.EMAILS, icon: List, goKey: 'E' },
];

const outreachItems: readonly NavItem[] = [
  {
    titleKey: 'nav.mailBroadcasts',
    href: CONSOLE.MAIL_BROADCASTS,
    icon: Megaphone,
    goKey: 'B',
    features: ['broadcasts'],
  },
  {
    titleKey: 'nav.mailContacts',
    href: CONSOLE.MAIL_CONTACTS,
    icon: Users,
    goKey: 'C',
    features: ['contacts'],
  },
  {
    titleKey: 'nav.mailTemplates',
    href: CONSOLE.MAIL_TEMPLATES,
    icon: FileText,
    goKey: 'T',
    features: ['templates'],
  },
  {
    titleKey: 'nav.developers',
    href: CONSOLE.DEVELOPERS,
    icon: Code2,
    goKey: 'K',
    features: ['developer', 'api_keys'],
  },
];

const manageItems: readonly NavItem[] = [
  { titleKey: 'nav.adminMembers', href: CONSOLE.ADMIN_MEMBERS, icon: User },
  { titleKey: 'nav.adminMailboxes', href: CONSOLE.ADMIN_MAILBOXES, icon: Mail },
  { titleKey: 'nav.adminDomains', href: CONSOLE.MAIL_DOMAIN, icon: Globe },
  { titleKey: 'nav.adminAiTriage', href: CONSOLE.ADMIN_AI_TRIAGE, icon: Sparkles },
  { titleKey: 'nav.adminPlatformAccounts', href: CONSOLE.ADMIN_PLATFORM_ACCOUNTS, icon: AtSign },
  { titleKey: 'nav.adminSettings', href: CONSOLE.ADMIN_SETTINGS, icon: Settings },
];

/** Settings of the signed-in person, the same in every space. */
export function accountNavItems(): NavItem[] {
  return [
    { titleKey: 'nav.accountProfile', href: CONSOLE.ACCOUNT_PROFILE, icon: UserRound },
    ...(isWebFeatureEnabled('organization')
      ? [
          {
            titleKey: 'nav.accountSpaces' as const,
            href: CONSOLE.ACCOUNT_SPACES,
            icon: SlidersHorizontal,
          },
        ]
      : []),
    { titleKey: 'nav.accountPreferences', href: CONSOLE.ACCOUNT_PREFERENCES, icon: Settings },
    ...(isWebFeatureEnabled('notification')
      ? [
          {
            titleKey: 'nav.accountNotifications' as const,
            href: CONSOLE.ACCOUNT_NOTIFICATIONS,
            icon: Bell,
          },
        ]
      : []),
    { titleKey: 'nav.accountSecurity', href: CONSOLE.ACCOUNT_SECURITY, icon: Shield },
    ...(isWebFeatureEnabled('mailbox')
      ? [{ titleKey: 'nav.accountApps' as const, href: CONSOLE.ACCOUNT_APPS, icon: Smartphone }]
      : []),
  ];
}

export interface TeamNav {
  main: NavItem[];
  outreach: NavItem[];
  manage: NavItem[];
}

/**
 * A team's menu. Until the member's grants are known every outreach entry shows; the pages gate
 * themselves. Managing is listed only for owners and admins, whom the API admits there.
 */
export function teamNav(
  team: Pick<Organization, 'role'> | undefined,
  features: MemberFeatures | undefined,
  pluginItems: readonly NavItem[] = []
): TeamNav {
  const mailbox = isWebFeatureEnabled('mailbox');
  return {
    main: [
      { titleKey: 'nav.overview', href: CONSOLE.HOME, icon: Home },
      ...(mailbox ? workItems : []),
      ...pluginItems,
    ],
    outreach: mailbox
      ? outreachItems.filter(
          item => !item.features || !features || item.features.some(feature => features[feature])
        )
      : [],
    manage: mailbox && team && team.role !== 'member' ? [...manageItems] : [],
  };
}

export function isNavigationItemActive(pathname: string, href: string): boolean {
  return pathname === href || (href !== CONSOLE.HOME && pathname.startsWith(`${href}/`));
}

/** Whether a page belongs to the signed-in person rather than to a space. */
export function isAccountPath(pathname: string): boolean {
  return pathname.startsWith('/console/account/') || pathname === CONSOLE.SETTINGS;
}

/** Pages the personal space has; every other space page is a team's. */
export function isPersonalPath(pathname: string): boolean {
  return (
    isNavigationItemActive(pathname, CONSOLE.MAILBOXES) ||
    isNavigationItemActive(pathname, CONSOLE.ACCOUNTS)
  );
}

/** Pages only a team has, which send the personal space back to its inbox. */
export function isTeamPath(pathname: string): boolean {
  return (
    !isPersonalPath(pathname) &&
    !isAccountPath(pathname) &&
    // Someone without a team makes and revokes their API keys here too; account security links to it.
    !isNavigationItemActive(pathname, CONSOLE.DEVELOPERS) &&
    // These name their own organization or move on to a page that does.
    !isNavigationItemActive(pathname, CONSOLE.ORGANIZATIONS)
  );
}
