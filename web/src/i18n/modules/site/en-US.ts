const messages = {
  nav: {
    label: 'Site',
    docs: 'Docs',
    console: 'Open Zmail',
  },
  footer: {
    tagline: 'Personal and team mail',
    copyright: '© {year} Zmail',
  },
  hero: {
    title: 'Your mail and your team’s mail, kept apart.',
    description:
      'Read your own accounts in a private space. Run support, broadcasts and app mail from your team’s domain.',
    primary: 'Create an account',
    secondary: 'Read the docs',
  },
  spaces: {
    personal: {
      title: 'Personal',
      description: 'All your accounts in one inbox. Nobody else can open it.',
      items: {
        gmail: { name: 'Gmail', note: 'Read and reply' },
        outlook: { name: 'Outlook', note: 'Read and reply' },
        imap: { name: 'Any IMAP mailbox', note: 'iCloud, QQ, 163 and more' },
      },
    },
    team: {
      title: 'Team',
      description: 'Shared addresses on your domain, with clear access for each person.',
      items: {
        help: 'Answer customers together',
        billing: 'Send receipts from your app',
        news: 'Broadcast product updates',
      },
    },
  },
  sample: {
    title: 'An order receipt over HTTP',
    description:
      'Use your own sender address and a key with the mail:send scope. Give each order a unique idempotency key.',
    action: 'Open Developers',
  },
  flows: {
    heading: 'How teams use Zmail',
    inbox: {
      title: 'Share a team address',
      description:
        'Give the right people access to support@. Read the conversation and reply from the same address.',
    },
    broadcast: {
      title: 'Send a product update',
      description:
        'Build an email from a template and send it to a test group first. Zmail can pause the broadcast if bounces or spam complaints rise above your thresholds.',
    },
    api: {
      title: 'Deliver mail from your app',
      description:
        'Send receipts over HTTP with a scoped API key. Reuse an idempotency key when you retry a request to avoid sending a second copy.',
    },
  },
} as const;

export default messages;
export type SiteMessages = typeof messages;
