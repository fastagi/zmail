export const featureManifest = {
  system: {
    kind: 'core',
    routes: ['/console'],
  },
  preferences: {
    kind: 'core',
    routes: ['/console/preferences'],
  },
  operatorSession: {
    kind: 'optional',
    routes: ['/login'],
  },
  users: {
    kind: 'optional',
    routes: ['/console/users'],
  },
  audit: {
    kind: 'optional',
    routes: ['/console/audit'],
  },
  backups: {
    kind: 'optional',
    routes: ['/console/backups'],
  },
  mailProviders: {
    kind: 'optional',
    routes: ['/console/mail-providers'],
  },
  appSettings: {
    kind: 'optional',
    routes: ['/console/settings'],
  },
  organizations: {
    kind: 'optional',
    routes: ['/console/organizations', '/console/organizations/$organizationId'],
  },
  webhooks: {
    kind: 'optional',
    routes: ['/console/organizations/$organizationId'],
  },
  mailOperations: {
    kind: 'optional',
    routes: [
      '/console/operations',
      '/console/operations/organizations',
      '/console/operations/messages',
    ],
  },
  notificationDeliveries: {
    kind: 'optional',
    routes: ['/console/notifications'],
  },
} as const;

export type FeatureName = keyof typeof featureManifest;
