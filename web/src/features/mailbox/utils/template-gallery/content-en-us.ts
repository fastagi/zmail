import { button, footer, heading, text } from '@/features/mailbox/utils/template-gallery/blocks';
import type { LocalizedContent } from '@/features/mailbox/utils/template-gallery/types';

const firstName = { prompt: 'First name', sample: 'Ann' } as const;

export const content: LocalizedContent = {
  'signup-code': {
    name: 'Sign-up code',
    purpose: 'Confirms an email address at sign-up.',
    subject: 'Your [[brand]] code',
    blocks: [
      heading('Confirm your email'),
      text('Enter this code to continue:\n**{{code}}**\nIt works for {{minutes|10}} minutes.'),
      footer('Did not ask for this? You can ignore this email. Never share the code.'),
    ],
    samples: { code: '482913', minutes: '10' },
    prompts: { code: 'Code', minutes: 'Minutes it works' },
  },
  'password-reset': {
    name: 'Password reset',
    purpose: 'For people who ask for a new password.',
    subject: 'Reset your [[brand]] password',
    blocks: [
      heading('Choose a new password'),
      text(
        'We received a request to reset your password. The link below works for {{minutes|30}} minutes.'
      ),
      button('Reset password', '{{reset_url}}'),
      footer(
        'If you did not ask for this, your password stays the same and you can ignore this email.'
      ),
    ],
    samples: { reset_url: 'https://example.com/reset', minutes: '30' },
    prompts: { reset_url: 'Reset link', minutes: 'Minutes it works' },
  },
  'team-invitation': {
    name: 'Team invitation',
    purpose: 'Invites a colleague to a team in your product.',
    subject: '{{inviter}} invited you to {{team}}',
    blocks: [
      heading('Join {{team}} on [[brand]]'),
      text(
        '{{inviter}} would like to work with you in {{team}}. Accept the invitation to get access.'
      ),
      button('Accept invitation', '{{invite_url}}'),
      footer('Not expecting this? You can ignore this email and nothing will happen.'),
    ],
    samples: { inviter: 'Ben', team: 'Design', invite_url: 'https://example.com/invite' },
    prompts: { inviter: 'Who invites', team: 'Team name', invite_url: 'Invitation link' },
  },
  'new-sign-in': {
    name: 'New sign-in alert',
    purpose: 'Tells someone about a sign-in on a new device.',
    subject: 'New sign-in to your [[brand]] account',
    blocks: [
      heading('Was this you?'),
      text(
        'Device: {{device}}\nLocation: {{location|Unknown}}\nTime: {{signed_in_at}}\n\nIf this was you, there is nothing to do.'
      ),
      button('Secure my account', '{{secure_url}}'),
      footer('Use the button only if you do not recognize this sign-in.'),
    ],
    samples: {
      device: 'Chrome on a Mac',
      location: 'Example City',
      signed_in_at: 'Dec 1, 09:30 UTC',
      secure_url: 'https://example.com/security',
    },
    prompts: {
      device: 'Device',
      location: 'Location',
      signed_in_at: 'Sign-in time',
      secure_url: 'Security page link',
    },
  },
  'payment-receipt': {
    name: 'Payment receipt',
    purpose: 'Proof of a payment that went through.',
    subject: 'Your [[brand]] receipt, {{order_number}}',
    blocks: [
      heading('Payment received'),
      text(
        'Hi {{first_name|there}},\nThank you. We received your payment.\n\nAmount: **{{amount}}**\nOrder: {{order_number}}\nDate: {{paid_at}}'
      ),
      button('View receipt', '{{receipt_url}}'),
      footer('Questions about this payment? Contact the [[brand]] team.'),
    ],
    samples: {
      first_name: firstName.sample,
      amount: 'US$29.00',
      order_number: 'A-1042',
      paid_at: 'Dec 1, 2026',
      receipt_url: 'https://example.com/receipts/a-1042',
    },
    prompts: {
      first_name: firstName.prompt,
      amount: 'Amount with currency',
      order_number: 'Order number',
      paid_at: 'Payment date',
      receipt_url: 'Receipt link',
    },
  },
  'payment-failed': {
    name: 'Payment failed',
    purpose: 'A reminder after a renewal did not go through.',
    subject: 'We could not take your [[brand]] payment',
    blocks: [
      heading('Please check your payment method'),
      text(
        'Hi {{first_name|there}},\nYour payment of {{amount}} did not go through. We will try again on {{retry_date}}. Updating your payment method before then avoids an interruption.'
      ),
      button('Update payment method', '{{update_url}}'),
      footer('Already updated it? No further action is needed.'),
    ],
    samples: {
      first_name: firstName.sample,
      amount: 'US$29.00',
      retry_date: 'Dec 8',
      update_url: 'https://example.com/billing',
    },
    prompts: {
      first_name: firstName.prompt,
      amount: 'Amount with currency',
      retry_date: 'Next attempt',
      update_url: 'Payment settings link',
    },
  },
  'trial-ending': {
    name: 'Trial ending',
    purpose: 'A reminder before a trial ends.',
    subject: 'Your [[brand]] trial ends on {{trial_end_date}}',
    blocks: [
      heading('Your trial is almost over'),
      text(
        'Hi {{first_name|there}},\nYour {{plan}} trial ends on {{trial_end_date}}. Choose a plan before then to keep using it.'
      ),
      button('Choose a plan', '{{upgrade_url}}'),
      footer('If you do not want to continue, you can let the trial end.'),
    ],
    samples: {
      first_name: firstName.sample,
      plan: 'Pro',
      trial_end_date: 'Dec 15',
      upgrade_url: 'https://example.com/plans',
    },
    prompts: {
      first_name: firstName.prompt,
      plan: 'Plan name',
      trial_end_date: 'Trial end date',
      upgrade_url: 'Plans link',
    },
  },
  welcome: {
    name: 'Welcome',
    purpose: 'The first email after someone joins.',
    subject: 'Welcome to [[brand]]',
    blocks: [
      heading('Good to have you here'),
      text(
        'Hi {{first_name|there}},\nThanks for joining [[brand]]. Most people begin with one small step, and it takes about five minutes.\n\nIf you get stuck, contact us. A person will read it.'
      ),
      button('Take the first step', '{{action_url}}'),
    ],
    samples: { first_name: firstName.sample, action_url: 'https://example.com/start' },
    prompts: { first_name: firstName.prompt, action_url: 'Button link' },
  },
  'product-update': {
    name: 'Product update',
    purpose: 'Tells people about one new feature.',
    subject: 'New in [[brand]]: {{feature}}',
    blocks: [
      heading('{{feature}} is here'),
      text(
        'Hi {{first_name|there}},\n{{summary}}\n\nIt is available now, with nothing to install.'
      ),
      button('See how it works', '{{action_url}}'),
    ],
    samples: {
      first_name: firstName.sample,
      feature: 'CSV export',
      summary: 'You can now download any report as a CSV file.',
      action_url: 'https://example.com/reports',
    },
    prompts: {
      first_name: firstName.prompt,
      feature: 'Feature',
      summary: 'Summary',
      action_url: 'Button link',
    },
  },
  newsletter: {
    name: 'Newsletter',
    purpose: 'A regular round-up.',
    subject: '{{issue_title}}',
    blocks: [
      heading('{{issue_title}}'),
      text(
        'Hi {{first_name|there}},\n{{intro}}\n\n**First up**\n{{story_1}}\n\n**Also worth knowing**\n{{story_2}}'
      ),
      button('Read the full issue', '{{action_url}}'),
    ],
    samples: {
      first_name: firstName.sample,
      issue_title: 'What we shipped this month',
      intro: 'Two things changed this month, and both save you time.',
      story_1: 'Reports now open twice as fast.',
      story_2: 'You can share a report with a link.',
      action_url: 'https://example.com/news',
    },
    prompts: {
      first_name: firstName.prompt,
      issue_title: 'Issue title',
      intro: 'Introduction',
      story_1: 'First story',
      story_2: 'Second story',
      action_url: 'Button link',
    },
  },
  'event-invitation': {
    name: 'Event invitation',
    purpose: 'For an event online or in person.',
    subject: 'You are invited: {{event_name}}',
    blocks: [
      heading('{{event_name}}'),
      text('Hi {{first_name|there}},\n{{summary}}\n\nWhen: {{event_time}}\nWhere: {{event_place}}'),
      button('Save my place', '{{register_url}}'),
    ],
    samples: {
      first_name: firstName.sample,
      event_name: 'Winter open house',
      summary: 'Meet the team, see what we are building, and ask us anything.',
      event_time: 'Dec 10, 18:00 UTC',
      event_place: '12 Sample Street, Example City',
      register_url: 'https://example.com/open-house',
    },
    prompts: {
      first_name: firstName.prompt,
      event_name: 'Event name',
      summary: 'Summary',
      event_time: 'Time with time zone',
      event_place: 'Place or link',
      register_url: 'Registration link',
    },
  },
  'maintenance-notice': {
    name: 'Maintenance notice',
    purpose: 'For planned downtime or changes.',
    subject: '[[brand]] maintenance on {{start_time}}',
    blocks: [
      heading('Planned maintenance'),
      text(
        'Hi {{first_name|there}},\nWe will carry out planned maintenance.\n\nStarts: {{start_time}}\nEnds: {{end_time}}\nWhat to expect: {{impact}}'
      ),
      button('Check status', '{{status_url}}'),
    ],
    samples: {
      first_name: firstName.sample,
      start_time: 'Dec 24, 22:00 UTC',
      end_time: 'Dec 24, 23:00 UTC',
      impact: 'Reports are read-only for about an hour.',
      status_url: 'https://example.com/status',
    },
    prompts: {
      first_name: firstName.prompt,
      start_time: 'Start with time zone',
      end_time: 'End with time zone',
      impact: 'What to expect',
      status_url: 'Status page link',
    },
  },
  'holiday-notice': {
    name: 'Holiday notice',
    purpose: 'Tells customers when you are closed.',
    subject: '[[brand]] {{holiday}} hours',
    blocks: [
      heading('Our {{holiday}} schedule'),
      text(
        'Hi {{first_name|there}},\nWe will be closed from {{start_date}} and back on {{return_date}}. Replies may be slower during this time.\n\nFor anything urgent: {{contact}}'
      ),
    ],
    samples: {
      first_name: firstName.sample,
      holiday: 'New Year',
      start_date: 'Dec 31',
      return_date: 'Jan 4',
      contact: 'help@example.com',
    },
    prompts: {
      first_name: firstName.prompt,
      holiday: 'Holiday',
      start_date: 'First day closed',
      return_date: 'Back on',
      contact: 'Urgent contact',
    },
  },
  'support-received': {
    name: 'Support request received',
    purpose: 'Lets someone know you are looking into it.',
    subject: 'We received your request',
    blocks: [
      text(
        'Hi {{first_name|there}},\n\nThanks for getting in touch about {{topic}}. I am looking into it and will reply by {{reply_by}}.\n\nIf you have a screenshot or an error message, sending it now will help.\n\n[[brand]]'
      ),
    ],
    samples: { first_name: firstName.sample, topic: 'the CSV export', reply_by: 'tomorrow noon' },
    prompts: { first_name: firstName.prompt, topic: 'Topic', reply_by: 'Reply by' },
  },
  'quote-follow-up': {
    name: 'Quote follow-up',
    purpose: 'Checks whether there are questions about a quote.',
    subject: 'Following up on quote {{quote_number}}',
    blocks: [
      text(
        'Hi {{first_name|there}},\n\nI wanted to check whether you had any questions about quote {{quote_number}}. It is valid until {{valid_until}}.\n\nIf the scope or quantity has changed, tell me what you need and I will update it.\n\n[[brand]]'
      ),
    ],
    samples: { first_name: firstName.sample, quote_number: 'Q-1042', valid_until: 'Dec 31' },
    prompts: {
      first_name: firstName.prompt,
      quote_number: 'Quote number',
      valid_until: 'Valid until',
    },
  },
  'interview-invitation': {
    name: 'Interview invitation',
    purpose: 'Invites a candidate to an interview.',
    subject: 'Interview for {{position}} at [[brand]]',
    blocks: [
      text(
        'Hi {{first_name|there}},\n\nThank you for applying for the {{position}} role. We would like to invite you to an interview.\n\nTime: {{interview_time}}\nPlace or link: {{interview_place}}\n\nPlease reply to confirm, or suggest another time if this does not suit you.\n\n[[brand]]'
      ),
    ],
    samples: {
      first_name: firstName.sample,
      position: 'Designer',
      interview_time: 'Dec 10, 14:00 UTC',
      interview_place: 'https://example.com/meet',
    },
    prompts: {
      first_name: firstName.prompt,
      position: 'Position',
      interview_time: 'Interview time',
      interview_place: 'Place or link',
    },
  },
};
