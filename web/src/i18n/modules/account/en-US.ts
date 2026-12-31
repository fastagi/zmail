const messages = {
  spaces: {
    title: 'Spaces',
    description:
      'Personal is yours alone. Each team is separate, with its own mail, people and settings.',
    create: 'Create a team',
    list: 'Your spaces',
    onlyYou: 'Only you',
    open: 'Open',
    openNamed: 'Open {name}',
    manage: 'Manage',
    manageNamed: 'Manage {name}',
    leave: 'Leave',
    leaveNamed: 'Leave {name}',
    noTeams: 'You are not in a team yet. Create one, or accept an invitation you received.',
    startTitle: 'Open Zmail in',
    startDescription: 'The space you land in after signing in. Remembered in this browser.',
    startLast: 'The last one I used',
    note: 'Leaving a team takes you out of its mailboxes. An owner has to hand the team to someone else first.',
  },
  preferences: {
    title: 'Preferences',
    description: 'How Zmail looks and works for you.',
    language: 'Language',
    languageDescription: 'Menus and messages from Zmail.',
    appearance: 'Appearance',
    appearanceDescription: 'Follow your device, or always light or dark.',
    appearanceSystem: 'Same as device',
    palette: 'Colour theme',
    paletteDescription: 'Works in light and dark. Saved on this device.',
    palettes: {
      blueprint: 'Blueprint',
      paper: 'Paper',
      forest: 'Forest',
      plum: 'Plum',
      graphite: 'Graphite',
      classic: 'Classic',
    },
  },
  notifications: {
    title: 'Notifications',
    description: 'How Zmail tells you about new mail, in every space.',
  },
  security: {
    title: 'Security',
    description: 'Protects your account in every space.',
    apiKeys: 'API keys',
    apiKeysDescription: 'Let your own code or an AI tool use Zmail as you.',
    manageApiKeys: 'Manage API keys',
  },
  apps: {
    title: 'Mail apps',
    description:
      'Read and send Zmail in Apple Mail, Outlook, Thunderbird or your phone. Each device gets its own password.',
    loadError: 'Your spaces could not be loaded.',
    retry: 'Retry',
    noSpaces: 'Create a mailbox first, then come back to add it to a mail app.',
    signIn: 'Sign in with',
  },
} as const;

export default messages;
export type AccountMessages = typeof messages;
