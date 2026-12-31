import { safeImageSource } from '@/features/mailbox/utils/template-design';

/**
 * A team's look for library templates. It is kept in this browser only and survives signing out,
 * so it holds nothing but what the team's emails show anyway.
 */
export interface TemplateBrand {
  name: string;
  /** A public https image; empty shows the name instead. */
  logoUrl: string;
  /** Six hex digits: buttons and links. */
  accent: string;
  /** Shown at the bottom of broadcasts; empty leaves it out. */
  address: string;
}

export const BRAND_NAME_MAX_LENGTH = 100;
export const BRAND_ADDRESS_MAX_LENGTH = 200;
export const BRAND_LOGO_MAX_LENGTH = 2_000;
export const DEFAULT_BRAND_ACCENT = '#2563eb';

const storageVersion = 1;
const accentPattern = /^#[0-9a-f]{6}$/iu;

function storageKey(organizationId: number): string {
  return `zmail.templateBrand.${organizationId}`;
}

/** What templates look like before the team sets its brand. */
export function defaultBrand(teamName: string): TemplateBrand {
  return {
    name: Array.from(teamName.trim()).slice(0, BRAND_NAME_MAX_LENGTH).join(''),
    logoUrl: '',
    accent: DEFAULT_BRAND_ACCENT,
    address: '',
  };
}

/** A public https address without placeholders, so the logo is the same for every reader. */
export function validLogoUrl(value: string): boolean {
  return value.length <= BRAND_LOGO_MAX_LENGTH && !value.includes('{{') && safeImageSource(value);
}

export function validAccent(value: string): boolean {
  return accentPattern.test(value);
}

function textWithin(value: unknown, limit: number): value is string {
  return typeof value === 'string' && Array.from(value).length <= limit;
}

/** The stored brand, or null when there is none or any part of it is not what was written. */
export function readTemplateBrand(organizationId: number): TemplateBrand | null {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(storageKey(organizationId)) ?? 'null'
    );
    if (typeof stored !== 'object' || stored === null) return null;
    const { version, name, logoUrl, accent, address } = stored as Record<string, unknown>;
    if (
      version !== storageVersion ||
      !textWithin(name, BRAND_NAME_MAX_LENGTH) ||
      name.trim() === '' ||
      typeof logoUrl !== 'string' ||
      (logoUrl !== '' && !validLogoUrl(logoUrl)) ||
      typeof accent !== 'string' ||
      !validAccent(accent) ||
      !textWithin(address, BRAND_ADDRESS_MAX_LENGTH)
    ) {
      return null;
    }
    return { name, logoUrl, accent: accent.toLowerCase(), address };
  } catch {
    return null;
  }
}

/** False when the browser refused to keep it. */
export function writeTemplateBrand(organizationId: number, brand: TemplateBrand): boolean {
  try {
    window.localStorage.setItem(
      storageKey(organizationId),
      JSON.stringify({ version: storageVersion, ...brand })
    );
    return true;
  } catch {
    return false;
  }
}
