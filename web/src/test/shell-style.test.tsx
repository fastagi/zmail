import { fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Segmented } from '@/components/ui/segmented';
import { CommandPalette } from '@/features/mailbox/components/command-palette';
import { ShortcutHelpDialog } from '@/features/mailbox/components/shortcut-help-dialog';
import { messages } from '@/i18n/modules';

function show(children: ReactNode) {
  render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      {children}
    </NextIntlClientProvider>
  );
}

describe('colour themes in the command palette', () => {
  afterEach(() => {
    localStorage.removeItem('palette');
    delete document.documentElement.dataset.palette;
  });

  it('finds a theme by name, applies it and closes', () => {
    const onOpenChange = vi.fn();
    show(
      <CommandPalette
        open
        onOpenChange={onOpenChange}
        organizationId={1}
        timeZone="UTC"
        mailboxes={[]}
        roles={[]}
        canManage={false}
        canCompose={false}
        onCommand={vi.fn()}
      />
    );
    const themes = screen.getByRole('group', { name: 'Colour theme' });
    expect(within(themes).getAllByRole('option')).toHaveLength(6);
    expect(within(themes).getByRole('option', { name: /Blueprint/u })).toHaveTextContent('In use');

    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'plum' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(document.documentElement.dataset.palette).toBe('plum');
    expect(localStorage.getItem('palette')).toBe('plum');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('shortcut help', () => {
  it('lists every shortcut once, under the group it belongs to', () => {
    show(<ShortcutHelpDialog open onOpenChange={vi.fn()} />);

    const { groups, title, description, or, ...shortcuts } =
      messages.mailbox.inbox.shortcuts;
    expect([title, description, or].every(Boolean)).toBe(true);
    for (const name of Object.values(groups)) {
      expect(screen.getByRole('region', { name })).toBeInTheDocument();
    }
    expect(screen.getAllByRole('term').map(term => term.textContent).sort()).toEqual(
      Object.values(shortcuts).sort()
    );
  });
});

describe('Segmented', () => {
  it('marks the chosen option pressed and reports another one', () => {
    const onChange = vi.fn();
    show(
      <Segmented
        label="Language"
        options={[
          { value: 'curl', label: 'cURL' },
          { value: 'node', label: 'Node.js' },
        ]}
        value="curl"
        onChange={onChange}
      />
    );
    const group = screen.getByRole('group', { name: 'Language' });
    expect(within(group).getByRole('button', { pressed: true })).toHaveTextContent('cURL');
    fireEvent.click(within(group).getByRole('button', { name: 'Node.js' }));
    expect(onChange).toHaveBeenCalledWith('node');
  });
});
