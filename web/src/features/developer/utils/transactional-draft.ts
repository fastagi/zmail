import type { MailTemplate } from '@/features/mailbox/types';

export interface Definition {
  secret: boolean;
  required: boolean;
}

/** A transactional template being written; a new one is kept for the session. */
export interface Draft {
  name: string;
  key: string;
  localPart: string;
  domain: string;
  fromName: string;
  subject: string;
  html: string;
  text: string;
  samples: Record<string, string>;
  definitions: Record<string, Definition>;
}

export function draftOf(template: MailTemplate | null): Draft {
  if (!template) {
    return {
      name: '',
      key: '',
      localPart: '',
      domain: '',
      fromName: '',
      subject: '',
      html: '',
      text: '',
      samples: {},
      definitions: {},
    };
  }
  const address = template.from?.address ?? '';
  const at = address.lastIndexOf('@');
  return {
    name: template.name,
    key: template.key ?? '',
    localPart: at < 0 ? address : address.slice(0, at),
    domain: at < 0 ? '' : address.slice(at + 1),
    fromName: template.from?.name ?? '',
    subject: template.subject,
    html: template.html_body,
    text: template.text_body,
    samples: { ...template.sample_variables },
    definitions: Object.fromEntries(
      template.variable_definitions.map(({ name, secret, required }) => [
        name,
        { secret, required },
      ])
    ),
  };
}

const DRAFT_STORAGE_PREFIX = 'zmail.transactionalTemplateDraft.';

function draftStorageKey(organizationId: number): string {
  return `${DRAFT_STORAGE_PREFIX}${organizationId}`;
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isEmptyDraft(draft: Draft): boolean {
  return (
    draft.name === '' &&
    draft.key === '' &&
    draft.localPart === '' &&
    draft.domain === '' &&
    draft.fromName === '' &&
    draft.subject === '' &&
    draft.html === '' &&
    draft.text === '' &&
    Object.values(draft.samples).every(value => value === '') &&
    Object.keys(draft.definitions).length === 0
  );
}

export function readDraft(organizationId: number): Draft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(draftStorageKey(organizationId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return null;

    const samples: Record<string, string> = {};
    if (isPlainRecord(parsed.samples)) {
      for (const [k, v] of Object.entries(parsed.samples)) {
        if (typeof v === 'string') samples[k] = v;
      }
    }

    const definitions: Record<string, Definition> = {};
    if (isPlainRecord(parsed.definitions)) {
      for (const [k, v] of Object.entries(parsed.definitions)) {
        if (isPlainRecord(v) && typeof v.secret === 'boolean' && typeof v.required === 'boolean') {
          definitions[k] = { secret: v.secret, required: v.required };
        }
      }
    }

    return {
      name: readString(parsed.name),
      key: readString(parsed.key),
      localPart: readString(parsed.localPart),
      domain: readString(parsed.domain),
      fromName: readString(parsed.fromName),
      subject: readString(parsed.subject),
      html: readString(parsed.html),
      text: readString(parsed.text),
      samples,
      definitions,
    };
  } catch {
    return null;
  }
}

export function writeDraft(organizationId: number, draft: Draft): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(draftStorageKey(organizationId), JSON.stringify(draft));
  } catch {
    // Storage may be unavailable in restricted contexts; the dialog still works without persistence.
  }
}

export function clearDraft(organizationId: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(draftStorageKey(organizationId));
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}
