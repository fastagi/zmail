import type {
  InboxItem,
  MailDomain,
  MailDomainCapability,
  MailDomainPreview,
  Mailbox,
} from '@/features/mailbox/types';

/**
 * The steps of the company mail setup. They are derived from what the server holds and never
 * stored: anyone who manages the team can open the setup and carry on where it stands.
 */
export const SETUP_STEPS = [
  'domain',
  'found',
  'records',
  'check',
  'mailboxes',
  'switch',
  'test',
  'done',
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** The entries of the progress bar; several screens share one. */
export type SetupStage = 'domain' | 'records' | 'mailboxes' | 'switch' | 'test';

const stageOfStep: Record<SetupStep, SetupStage> = {
  domain: 'domain',
  found: 'domain',
  records: 'records',
  check: 'records',
  mailboxes: 'mailboxes',
  switch: 'switch',
  test: 'test',
  done: 'test',
};

export const stageOf = (step: SetupStep): SetupStage => stageOfStep[step];

/** Moving mail here is a step only for a domain whose mail arrives elsewhere. */
export function setupStages(withSwitch: boolean): SetupStage[] {
  return ['domain', 'records', 'mailboxes', ...(withSwitch ? (['switch'] as const) : []), 'test'];
}

export interface SetupFacts {
  domain: MailDomain | undefined;
  /** Zmail mailboxes on the domain, without the outside accounts connected for reading. */
  mailboxCount: number;
  /** Mail from outside the domain arrived, and an answer went out. */
  received: boolean;
  sent: boolean;
}

export function isReady(domain: MailDomain): boolean {
  return domain.status === 'verified' && !domain.setting_up;
}

/**
 * Receiving was turned on for a domain that worked, and only its receiving records are missing.
 * The server cannot tell this from someone having deleted them, but the repair is the same.
 */
export function isSwitching(domain: MailDomain): boolean {
  if (isReady(domain) || domain.verified_at === null || domain.capability !== 'send_receive') {
    return false;
  }
  const broken = domain.records.filter(record => record.status !== 'ok');
  return (
    (broken.length > 0 || domain.setting_up) &&
    broken.every(record => record.purpose === 'receiving')
  );
}

/** The first thing left to do. */
export function deriveStep({ domain, mailboxCount, received, sent }: SetupFacts): SetupStep {
  if (!domain) return 'domain';
  if (isSwitching(domain)) return 'switch';
  if (!isReady(domain)) {
    const waitsForPerson =
      domain.zone?.status === 'pending' || domain.dns_mode === 'external_dns_ses';
    return domain.verified_at === null && !domain.setting_up && waitsForPerson
      ? 'records'
      : 'check';
  }
  if (mailboxCount === 0) return 'mailboxes';
  if (domain.capability === 'send_only') return 'switch';
  return received && sent ? 'done' : 'test';
}

/** Whether the screen has what it needs; finished steps may always be looked at again. */
export function canOpenStep(step: SetupStep, { domain, mailboxCount }: SetupFacts): boolean {
  switch (step) {
    case 'domain':
    case 'found':
      return true;
    case 'records':
    case 'check':
      return domain !== undefined;
    // Without a mailbox the switch opens too: the screen says why it cannot start.
    case 'mailboxes':
    case 'switch':
      return domain !== undefined && (isReady(domain) || domain.verified_at !== null);
    case 'test':
    case 'done':
      return (
        domain !== undefined && (isReady(domain) || domain.verified_at !== null) && mailboxCount > 0
      );
  }
}

/** The step a link asks for when it can be opened, else the derived one. */
export function resolveStep(
  requested: SetupStep | null,
  derived: SetupStep,
  facts: SetupFacts
): { step: SetupStep; blocked: boolean } {
  if (requested === null) return { step: derived, blocked: false };
  return canOpenStep(requested, facts)
    ? { step: requested, blocked: false }
    : { step: derived, blocked: true };
}

export function readStep(value: string | null): SetupStep | null {
  return SETUP_STEPS.find(step => step === value) ?? null;
}

/**
 * The domain to carry on with: the one a link names, else an unfinished one, furthest along first,
 * else the team's default.
 */
export function chooseDomain(
  domains: readonly MailDomain[],
  requestedId: number | null
): MailDomain | undefined {
  const requested = domains.find(domain => domain.id === requestedId);
  if (requested) return requested;
  const rank = (domain: MailDomain) =>
    domain.setting_up ? 3 : domain.zone?.status === 'pending' ? 1 : 2;
  const [unfinished] = domains
    .filter(domain => !isReady(domain))
    .sort((left, right) => rank(right) - rank(left));
  return unfinished ?? domains.find(domain => domain.default) ?? domains[0];
}

export type ExistingMailAnswer = 'yes' | 'no' | 'unsure';

/**
 * How to connect a domain without touching mail that arrives elsewhere today. Null until the
 * question is answered: an empty MX list is what a failed lookup looks like too, so it never
 * counts as "no mail".
 */
export function capabilityFor(
  preview: MailDomainPreview | null,
  answer: ExistingMailAnswer | null
): MailDomainCapability | null {
  if (preview && preview.existing_mx.length > 0) return preview.suggested_capability;
  if (answer === null) return null;
  return answer === 'no' ? 'send_receive' : 'send_only';
}

const domainOf = (address: string) => address.trim().toLowerCase().split('@').pop() ?? '';

/** The Zmail mailboxes with an address on the domain. */
export function mailboxesOn(mailboxes: readonly Mailbox[], domain: string): Mailbox[] {
  return mailboxes.filter(
    mailbox => mailbox.origin !== 'connected' && domainOf(mailbox.address) === domain
  );
}

type ProofItem = Pick<
  InboxItem,
  'id' | 'mailbox_id' | 'direction' | 'status' | 'from' | 'to' | 'created_at'
>;

/** Mail a person outside the domain sent to one of its Zmail mailboxes. */
export function isOutsideMail(
  item: ProofItem,
  domain: string,
  mailboxIds: ReadonlySet<number>
): boolean {
  const sender = domainOf(item.from.address);
  return (
    item.direction === 'inbound' &&
    mailboxIds.has(item.mailbox_id) &&
    sender !== '' &&
    sender !== domain
  );
}

/** Mail that left one of the domain's mailboxes for someone outside; queued mail has not left. */
export function isSentOutside(
  item: ProofItem,
  domain: string,
  mailboxIds: ReadonlySet<number>
): boolean {
  return (
    item.direction === 'outbound' &&
    item.status === 'sent' &&
    mailboxIds.has(item.mailbox_id) &&
    item.to.some(address => domainOf(address) !== domain)
  );
}

const publicMailDomains = new Set([
  '126.com',
  '139.com',
  '163.com',
  'aol.com',
  'foxmail.com',
  'gmail.com',
  'gmx.com',
  'googlemail.com',
  'hotmail.com',
  'icloud.com',
  'live.com',
  'mail.com',
  'me.com',
  'msn.com',
  'outlook.com',
  'proton.me',
  'protonmail.com',
  'qq.com',
  'sina.com',
  'sohu.com',
  'vip.qq.com',
  'yahoo.com',
  'yandex.com',
  'yeah.net',
]);

export const isPublicMailDomain = (domain: string) => publicMailDomains.has(domain);

/** The domain in what someone typed or pasted: a name, a web address, or an email address. */
export function extractDomain(raw: string): string {
  const value = raw.trim().toLowerCase();
  const host = value
    .replace(/^[a-z][a-z0-9+.-]*:\/\//u, '')
    .replace(/[/?#].*$/u, '')
    .replace(/^.*@/u, '')
    .replace(/:\d+$/u, '')
    .replace(/[>\s.]+$/u, '');
  return host.replace(/^www\.(?=[^.]+\.)/u, '');
}

const domainPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/u;

/** A rough shape check for the field; the API decides. Other scripts are left to it. */
export function looksLikeDomain(domain: string): boolean {
  if (domain.length > 253 || /\s/u.test(domain)) return false;
  return /[^\p{ASCII}]/u.test(domain) ? domain.includes('.') : domainPattern.test(domain);
}
