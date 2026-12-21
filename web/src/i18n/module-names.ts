export const AVAILABLE_MODULES = [
  'common',
  'auth',
  'nav',
  'site',
  'console',
  'organization',
  'permission',
  'notification',
  'asset',
  'setting',
  'usage',
  'webhook',
  'settings',
  'account',
  'errors',
  'metadata',
  'test',
  'mailbox',
  'developer',
  'legal',
  'docs',
  // fastbuild:slot web.i18n.modules
] as const;

export type ModuleName = (typeof AVAILABLE_MODULES)[number];
