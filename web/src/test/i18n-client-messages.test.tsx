import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { describe, expect, it } from 'vitest';

import { CLIENT_MESSAGE_NAMESPACES } from '@/i18n/client-message-namespaces';
import { selectMessageNamespaces } from '@/i18n/message-selection';
import { messages } from '@/i18n/modules';
import { RouteMessagesProvider } from '@/i18n/route-messages-provider';

import { PLUGIN_WEB_FEATURES } from './plugin-web-features';

const sourceRoot = resolve(process.cwd(), 'src');

function readSource(path: string): string {
  return readFileSync(resolve(sourceRoot, path), 'utf8');
}

function TranslationProbe() {
  const t = useTranslations();

  return <p>{`${t('common.save')} / ${t('auth.login')}`}</p>;
}

describe('client i18n message boundaries', () => {
  it('keeps global and route-owned namespaces explicit', () => {
    // A plugin feature owns exactly one namespace named after it; every other scope is listed here.
    const pluginFeatures = new Set(PLUGIN_WEB_FEATURES);
    const coreNamespaces = Object.fromEntries(
      Object.entries(CLIENT_MESSAGE_NAMESPACES).filter(([scope]) => !pluginFeatures.has(scope))
    );
    const pluginNamespaces = Object.fromEntries(
      Object.entries(CLIENT_MESSAGE_NAMESPACES).filter(([scope]) => pluginFeatures.has(scope))
    );
    expect(pluginNamespaces).toEqual(
      Object.fromEntries(Object.keys(pluginNamespaces).map(feature => [feature, [feature]]))
    );
    expect(coreNamespaces).toEqual({
      global: ['common', 'errors'],
      auth: ['auth'],
      // The first-run team setup card renders on the console home and inbox.
      console: ['auth', 'nav', 'console', 'organization'],
      settings: ['settings'],
      account: ['account', 'settings'],
      organization: ['organization'],
      permission: ['permission'],
      notification: ['notification'],
      asset: ['asset'],
      setting: ['setting'],
      usage: ['usage'],
      webhook: ['webhook'],
      i18nTest: ['test'],
      // The developer console reuses the mailbox copy for template errors and shared states, and
      // the settings copy for its API keys tab.
      developer: ['developer', 'mailbox', 'settings'],
    });
  });

  it('selects only the requested top-level namespaces', () => {
    const selected = selectMessageNamespaces(messages, ['errors', 'common']);

    expect(Object.keys(selected)).toEqual(['errors', 'common']);
    expect(selected).toEqual({
      errors: messages.errors,
      common: messages.common,
    });
  });

  it('merges route-owned messages with the inherited client context', () => {
    render(
      <NextIntlClientProvider
        locale="en-US"
        messages={selectMessageNamespaces(messages, CLIENT_MESSAGE_NAMESPACES.global)}
      >
        <RouteMessagesProvider
          additionalMessages={selectMessageNamespaces(messages, CLIENT_MESSAGE_NAMESPACES.auth)}
        >
          <TranslationProbe />
        </RouteMessagesProvider>
      </NextIntlClientProvider>
    );

    expect(screen.getByText('Save / Sign in')).toBeInTheDocument();
  });

  it('wires each client message scope at its owning route boundary', () => {
    const rootLayout = readSource('app/layout.tsx');
    const authLayout = readSource('app/(auth)/layout.tsx');
    const consoleLayout = readSource('app/(protected)/(console)/layout.tsx');
    const adminLayout = readSource('app/(protected)/(console)/console/admin/layout.tsx');
    const accountLayout = readSource('app/(protected)/(console)/console/account/layout.tsx');
    // Usage is part of the overview, so the home page provides its namespace.
    const overviewPage = readSource('app/(protected)/(console)/console/page.tsx');
    const i18nTestLayout = readSource('app/(protected)/(devtools)/i18n-test/layout.tsx');

    expect(rootLayout).toContain('CLIENT_MESSAGE_NAMESPACES.global');
    expect(rootLayout).not.toContain('messages={messages}');
    expect(authLayout).toContain('CLIENT_MESSAGE_NAMESPACES.auth');
    expect(consoleLayout).toContain('CLIENT_MESSAGE_NAMESPACES.console');
    expect(consoleLayout).toContain('CLIENT_MESSAGE_NAMESPACES.notification');
    expect(consoleLayout).toContain('CLIENT_MESSAGE_NAMESPACES.asset');
    expect(accountLayout).toContain('CLIENT_MESSAGE_NAMESPACES.account');
    expect(accountLayout).toContain('CLIENT_MESSAGE_NAMESPACES.setting');
    expect(adminLayout).toContain('CLIENT_MESSAGE_NAMESPACES.organization');
    expect(adminLayout).toContain('CLIENT_MESSAGE_NAMESPACES.setting');
    expect(adminLayout).toContain('CLIENT_MESSAGE_NAMESPACES.usage');
    expect(adminLayout).toContain('CLIENT_MESSAGE_NAMESPACES.permission');
    expect(adminLayout).toContain('CLIENT_MESSAGE_NAMESPACES.mailbox');
    expect(overviewPage).toContain('CLIENT_MESSAGE_NAMESPACES.usage');
    expect(i18nTestLayout).toContain('CLIENT_MESSAGE_NAMESPACES.i18nTest');
  });

  it('provides each plugin feature namespace from a console route layout', () => {
    const consoleRoot = resolve(sourceRoot, 'app/(protected)/(console)/console');
    const layouts = readdirSync(consoleRoot, { recursive: true, encoding: 'utf8' })
      .filter(file => file === 'layout.tsx' || file.endsWith(`${sep}layout.tsx`))
      .map(file => readFileSync(join(consoleRoot, file), 'utf8'));
    const namespaces = CLIENT_MESSAGE_NAMESPACES as Record<string, readonly string[]>;

    for (const feature of PLUGIN_WEB_FEATURES.filter(name => name in namespaces)) {
      expect(
        layouts.some(layout => layout.includes(`CLIENT_MESSAGE_NAMESPACES.${feature}`)),
        `no console layout provides CLIENT_MESSAGE_NAMESPACES.${feature}`
      ).toBe(true);
    }
  });
});
