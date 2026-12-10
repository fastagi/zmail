import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import NotFound from '@/app/not-found';
import { messages } from '@/i18n/modules';

vi.mock('@/i18n/server', () => ({
  getT: async () => (key: string) =>
    key
      .split('.')
      .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], messages),
}));

describe('root not-found', () => {
  it('explains the missing page and offers home and the console', async () => {
    render(await NotFound());
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(
      screen.getByText('The link may be mistyped, or the page has moved.')
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Back to console' })).toHaveAttribute(
      'href',
      '/console'
    );
  });
});
