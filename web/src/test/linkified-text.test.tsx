import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { LinkifiedText, splitLinks } from '@/features/mailbox/components/linkified-text';

describe('LinkifiedText', () => {
  it('turns web addresses in a plain-text body into links that open a new tab', () => {
    const { container } = render(
      <pre>
        <LinkifiedText text={'The PDF is at https://client.example/files/inv-118.pdf.\nThanks'} />
      </pre>
    );
    const link = screen.getByRole('link', { name: 'https://client.example/files/inv-118.pdf' });
    expect(link).toHaveAttribute('href', 'https://client.example/files/inv-118.pdf');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // The sentence's full stop and the rest of the text stay text.
    expect(container.textContent).toBe(
      'The PDF is at https://client.example/files/inv-118.pdf.\nThanks'
    );
  });

  it('leaves masked links and other schemes as text and never parses HTML', () => {
    const { container } = render(
      <pre>
        <LinkifiedText text={'app.acme.example/••• javascript:alert(1) <b>bold</b>'} />
      </pre>
    );
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<b>bold</b>');
  });

  it('keeps Chinese punctuation after a link out of it', () => {
    expect(splitLinks('\u89c1 https://a.example/x\uff0c\u8c22\u8c22')).toEqual([
      { text: '见 ' },
      { text: 'https://a.example/x', href: 'https://a.example/x' },
      { text: '，谢谢' },
    ]);
  });
});
