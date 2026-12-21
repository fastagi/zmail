const messages = {
  meta: {
    title: 'Documentation and API guide',
    description:
      'Send email from your app with POST /v1/emails, use templates that mask one-time codes, check delivery status, and set up mail for your team.',
  },
  hero: {
    title: 'Send a message',
    description:
      'Send a receipt or a code from your server with one request, or set up mailboxes for your team on your own domain.',
    primaryCta: 'Create a key in Developers',
    secondaryCta: 'Open your inbox',
  },
  toc: {
    heading: 'On this page',
    quickstart: 'Send a message',
    templates: 'Templates',
    statusIdempotency: 'Status and safe retries',
    authPermissions: 'Keys and access',
    enterpriseMail: 'Mail for your team',
  },
  code: {
    copy: 'Copy',
    copied: 'Copied',
    tabs: {
      node: 'Node.js / TS',
      curl: 'curl',
      python: 'Python',
      go: 'Go',
      http: 'HTTP',
      json: 'Response (202)',
      statusJson: 'Response (200)',
    },
    aria: {
      directSend: 'Direct email send code examples',
      directResponse: 'Direct email send JSON response',
      templateSend: 'Template email send code examples',
      statusQuery: 'Query email status request and response',
    },
  },
  quickstart: {
    heading: 'Send your first message',
    summary:
      'Send HTML or plain text from your code through one endpoint. You need a verified sending domain, but no mailbox and no template.',
    highlights: {
      endpointLabel: 'Endpoint',
      endpointDesc: 'Accepts direct HTML/text or template payloads on the same URL.',
      authLabel: 'A key belongs to one team',
      authDesc:
        'Create it under Developers in your team and pass Authorization: Bearer ZMAIL_API_KEY. The key names the team, so no Organization-Id header is needed.',
      domainLabel: 'Verified domain only',
      domainDesc:
        'Send from any address on your verified domain, such as noreply@yourdomain.com.',
    },
    responseHeading: 'Response',
    responseNote:
      'Returns 202 Accepted with a Location header pointing to /v1/emails/{id} so you can poll delivery status.',
  },
  templates: {
    heading: 'Templates, with one-time codes masked',
    summary:
      'Switch to template mode on the exact same POST /v1/emails endpoint by passing template and variables instead of from, subject, and html.',
    reasons: {
      nonEngineerTitle: 'Copy edits without a deploy',
      nonEngineerDesc:
        'Anyone who can edit the team’s Templates changes the text and subject there. Your backend stays as it is.',
      maskingTitle: 'One-time codes are masked (••••••)',
      maskingDesc:
        'Variables marked as sensitive, such as login codes, reach the recipient in full and appear as •••••• in the team’s Delivery log.',
    },
  },
  status: {
    heading: 'Status and safe retries',
    summary:
      'Follow each message through delivery, and retry a request that timed out without sending a second email.',
    queryDesc: 'Poll GET /v1/emails/{id} using the id returned by POST /v1/emails.',
    lifecycleHeading: 'What each status means',
    statuses: {
      queued: {
        name: 'queued',
        desc: 'Accepted by Zmail and queued for outbound SMTP/provider delivery.',
      },
      sent: {
        name: 'sent',
        desc: 'Handed off to the upstream mail relay or recipient MX server.',
      },
      accepted: {
        name: 'accepted',
        desc: 'Confirmed accepted by the receiving mail server.',
      },
      bounced: {
        name: 'bounced',
        desc: 'Rejected by the recipient server (invalid address, full inbox, or policy block).',
      },
      failed: {
        name: 'failed',
        desc: 'Delivery could not complete after retries; the reason is in the team’s Delivery log.',
      },
    },
    idempotencyHeading: 'Idempotency-Key header (optional)',
    idempotencyPoints: {
      omit: 'Omit Idempotency-Key for regular new sends — Zmail automatically treats each request as a new message.',
      reuse:
        'Set a stable Idempotency-Key (for example, order-1042-receipt) and reuse the exact same key when retrying after a network timeout. Zmail returns 200 OK with the original message instead of sending twice.',
      conflict:
        'Reusing an existing Idempotency-Key with a different request body returns 409 Conflict to protect against accidental payload mismatches.',
    },
  },
  auth: {
    heading: 'Keys and access',
    summary:
      'Every API call carries an API key with limited scopes. Each team decides who can create them.',
    headersHeading: 'Authentication headers',
    bearerTitle: 'Authorization: Bearer ZMAIL_API_KEY',
    bearerBadge: 'Recommended',
    bearerDesc: 'Standard HTTP bearer token header used across all examples above.',
    xApiKeyTitle: 'X-API-Key: ZMAIL_API_KEY',
    xApiKeyDesc: 'Alternative header supported for legacy clients and proxies.',
    orgScopeHeading: 'Which team a request is for',
    orgBound:
      'A key made for one team (the default for new keys) already names it. Leave out the Organization-Id header.',
    legacyMultiOrg:
      'An older key that covers several teams must send Organization-Id: ORG_ID with every request. The value is the team’s id.',
    grantHeading: 'Give someone developer access',
    grantDesc:
      'A team owner or admin opens Members under Manage team and gives a member developer access for chosen domains. That person can then create API keys and send from those domains without becoming an admin.',
    grantCta: 'Open Members',
  },
  enterprise: {
    heading: 'Mail for your team',
    summary:
      'Beyond the API, a team can run all of its email on its own domain. It takes three steps.',
    steps: {
      step1Title: 'Connect your domain',
      step1Desc:
        'Under Manage team, open Domains and sending. Connect the domain through Cloudflare and choose send only (for app mail) or send and receive (for mailboxes). The SPF, DKIM, DMARC and MX records are set up for you.',
      step2Title: 'Invite colleagues and give them addresses',
      step2Desc:
        'Invite people under Members, then create their addresses under Mailboxes, such as alice@yourdomain.com or a shared support@yourdomain.com.',
      step3Title: 'Read mail where you like',
      step3Desc:
        'Use Zmail on the web, or add Apple Mail, Outlook or Thunderbird under Account settings, Mail apps. To bring in your own Gmail, Feishu, 163 or QQ mailbox, open Manage accounts in Personal.',
    },
  },
} as const;

export default messages;
export type DocsMessages = typeof messages;
