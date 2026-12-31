const messages = {
  nav: {
    label: 'Site',
    docs: 'Docs',
    templates: 'Templates',
    pricing: 'Pricing',
    console: 'Open Zmail',
  },
  footer: {
    tagline: 'Personal and team mail',
    copyright: '© {year} Zmail',
  },
  hero: {
    title: 'When customers reply, your team takes it from there.',
    // The search and link-preview text; the page itself shows the shorter `line`.
    description:
      'Send updates from your own domain and answer the replies together. Everyone with access can see who has it and what was said.',
    line: 'Send from your own domain. Answer the replies together.',
    primary: 'Create an account',
    secondary: 'Self-host it',
    license: 'Open source, MIT License',
  },
  preview: {
    label: 'A shared inbox in Zmail: a customer’s reply to support@, assigned to Sam',
    shared: 'Shared mailbox',
    addresses: 'Addresses',
    assigned: 'Assigned to Sam',
    sent: 'Your export is ready to download.',
    reply: 'Can I get a CSV?',
    draft: 'Of course. Here it is.',
    send: 'Send',
    rows: {
      maya: { from: 'Maya Chen', subject: 'Re: Your export is ready', state: 'Sam' },
      receipt: { from: 'lee@example.com', subject: 'Address on my receipt', state: 'Unassigned' },
      domain: { from: 'pat@example.org', subject: 'Adding a second domain', state: 'You' },
      thanks: { from: 'jo@example.net', subject: 'Thanks, that worked', state: 'Done' },
    },
  },
  spaces: {
    heading: 'Your mail and your team’s mail, kept apart.',
    description: 'Only you can open the personal accounts you connect. Team admins can’t.',
    personal: {
      title: 'Personal',
      description: 'All your accounts in one inbox.',
      items: {
        gmail: { name: 'Gmail', note: 'Read and reply' },
        outlook: { name: 'Outlook', note: 'Read and reply' },
        imap: { name: 'Any IMAP mailbox', note: 'iCloud, QQ, 163 and more' },
      },
    },
    team: {
      title: 'Team',
      description: 'Shared addresses on your domain. You choose who opens each one.',
      items: {
        help: 'Answer customers together',
        billing: 'Send receipts from your app',
        news: 'Broadcast product updates',
      },
    },
  },
  sample: {
    title: 'Send a receipt over HTTP',
    description:
      'Use your own sender address, a key with the mail:send scope, and a new idempotency key for each order.',
    action: 'Open Developers',
  },
  steps: {
    heading: 'One email, from sent to answered',
    send: {
      title: 'Your app or a teammate sends',
      from: 'support@',
      note: 'Your export is ready',
    },
    reply: {
      title: 'The customer replies',
      from: 'Maya Chen',
      note: 'Can I get a CSV?',
    },
    assign: {
      title: 'One person takes it',
      from: 'Sam Ortiz',
      note: 'Assigned to Sam',
    },
  },
  hosting: {
    heading: 'Use ours or run your own',
    hosted: 'Hosted',
    selfHosted: 'Self-hosted',
    rows: {
      fit: {
        label: 'Good when',
        hosted: 'You want to start today',
        selfHosted: 'You want to keep the data yourself',
      },
      care: {
        label: 'Who looks after it',
        hosted: 'We run the servers and updates',
        selfHosted: 'You run the server, updates and backups',
      },
      need: {
        label: 'What you need',
        hosted: 'A domain, if you want your own addresses',
        selfHosted: 'A Linux server, a domain, and a Cloudflare or Amazon SES account',
      },
      cost: {
        label: 'Cost',
        hosted: 'Free for now',
        selfHosted: 'The software is free. You pay for the server and sending',
      },
    },
    note: 'The self-host package doesn’t turn on mail apps, AI triage or app email templates yet. Mail still passes through Cloudflare or Amazon SES.',
    start: 'Create an account',
    guide: 'Read the setup guide',
  },
  pricing: {
    title: 'Free for now',
    description:
      'If we add paid plans, we’ll publish the prices first. We won’t charge you without your agreement.',
    hosted: {
      name: 'Hosted',
      price: 'Free for now',
      description:
        'Team mailboxes, your own domain, broadcasts and a sending API, with a daily sending limit per team.',
    },
    selfHosted: {
      name: 'Self-hosted',
      price: 'Free',
      description: 'MIT License. You pay your own providers for the server and sending.',
    },
    later: {
      question: 'What will you charge for?',
      answer: 'We haven’t decided.',
      action: 'Compare hosted and self-hosted',
    },
    more: {
      question: 'Need to send more?',
      answer: 'Tell us what you send, who gets it, and roughly how many a day.',
      action: 'Email us',
    },
  },
  templates: {
    title: 'Email templates',
    // The search text; the page itself shows the shorter `line`.
    description:
      'Ready-made emails for sign-up codes, receipts, product news, and replies. Pick one, add your brand, and send it from your own domain.',
    line: 'Pick one, add your brand, and send it from your own domain.',
    brand: 'Acme',
    all: 'All templates',
    preview: 'Email preview',
    start: 'Opens in Zmail for editing. You need an account and a team.',
    questions: 'Questions and ideas',
    questionsDescription: 'Found a mistake, or missing an email you send often?',
    issues: 'Open an issue on GitHub',
  },
} as const;

export default messages;
export type SiteMessages = typeof messages;
