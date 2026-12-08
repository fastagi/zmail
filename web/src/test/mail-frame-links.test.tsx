import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MailHtmlFrame, prepareMailFrameLinks } from '@/features/mailbox/components/mail-shared';

describe('MailHtmlFrame links', () => {
  it('opens every link in a new tab outside the frame', () => {
    render(
      <MailHtmlFrame
        html={'<p><a href="https://x.example/a" target="_self">Out</a></p>'}
        title="Message content"
      />
    );
    const frame = screen.getByTitle('Message content');
    expect(frame.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox');
    expect(frame.getAttribute('srcdoc')).toContain(
      '<a href="https://x.example/a" target="_blank" rel="noopener noreferrer">Out</a>'
    );
  });

  it('drops in-page anchors so a click cannot blank the message', () => {
    const out = prepareMailFrameLinks(
      '<style>p{color:red}</style><a href="#f3">Jump</a><h2 id="f3">Feature 3</h2><a href="mailto:a@b.example">Mail</a>'
    );
    expect(out).toContain('<a>Jump</a>');
    expect(out).toContain('id="f3"');
    expect(out).toContain('<style>p{color:red}</style>');
    expect(out).toContain(
      '<a href="mailto:a@b.example" target="_blank" rel="noopener noreferrer">Mail</a>'
    );
  });
});
