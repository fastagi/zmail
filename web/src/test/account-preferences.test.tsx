import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountLanguageRow } from '@/app/(protected)/(console)/console/account/preferences/_components/account-language-row';
import {
  AppearanceRow,
  PaletteRow,
} from '@/app/(protected)/(console)/console/account/preferences/_components/display-rows';
import { messages } from '@/i18n/modules';

const mocks = vi.hoisted(() => ({ setLocale: vi.fn(), setTheme: vi.fn(), save: vi.fn() }));
vi.mock('@/hooks/use-locale', () => ({
  useLocale: () => ({ locale: 'en-US', setLocale: mocks.setLocale, isPending: false }),
}));
vi.mock('next-themes', () => ({
  useTheme: () => ({ theme: 'dark', setTheme: mocks.setTheme }),
}));
vi.mock('@/features/setting/hooks/use-settings', () => ({
  useUserSettings: () => ({ data: [{ key: 'localization.locale', value: 'en-US', version: 2 }] }),
  useSetUserSetting: () => ({ mutateAsync: mocks.save }),
}));

function renderRow(row: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      {row}
    </NextIntlClientProvider>
  );
}

function chooseChinese() {
  fireEvent.click(screen.getByRole('combobox', { name: 'Language' }));
  fireEvent.click(screen.getByRole('option', { name: '简体中文' }));
}

describe('account preferences', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
  });

  it('switches the language and remembers it on the account', async () => {
    renderRow(<AccountLanguageRow />);
    chooseChinese();
    await waitFor(() => expect(mocks.setLocale).toHaveBeenCalledWith('zh-Hans'));
    expect(mocks.save).toHaveBeenCalledWith({
      key: 'localization.locale',
      input: { value: 'zh-Hans' },
      expectedVersion: 2,
    });
  });

  it('still switches the language when the account cannot be updated', async () => {
    mocks.save.mockRejectedValue(new Error('offline'));
    renderRow(<AccountLanguageRow />);
    chooseChinese();
    await waitFor(() => expect(mocks.setLocale).toHaveBeenCalledWith('zh-Hans'));
  });

  it('applies a colour theme at once and remembers it on the device', () => {
    renderRow(<PaletteRow />);
    expect(screen.getByRole('radio', { name: 'Blueprint' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Forest' }));
    expect(screen.getByRole('radio', { name: 'Forest' })).toBeChecked();
    expect(document.documentElement.dataset.palette).toBe('forest');
    expect(localStorage.getItem('palette')).toBe('forest');
    localStorage.removeItem('palette');
    delete document.documentElement.dataset.palette;
  });

  it('offers light, dark, and the device appearance', () => {
    renderRow(<AppearanceRow />);
    const select = screen.getByRole('combobox', { name: 'Appearance' });
    expect(select).toHaveTextContent('Dark');
    fireEvent.click(select);
    fireEvent.click(screen.getByRole('option', { name: 'Same as device' }));
    expect(mocks.setTheme).toHaveBeenCalledWith('system');
  });
});
