import { act, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useMailShortcuts } from '@/features/mailbox/hooks/use-mail-shortcuts';

function Inbox({ next, mode }: { next: () => void; mode: 'docked' | 'expanded' | null }) {
  useMailShortcuts({ next }, { enabled: true });
  return mode ? (
    <div role="dialog" aria-label="New message" data-state="open" data-compose-mode={mode}>
      <button type="button">Send</button>
    </div>
  ) : null;
}

function press(key: string, target: Element = document.body) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe('useMailShortcuts scope', () => {
  it('keeps inbox keys working beside a docked compose window', () => {
    const next = vi.fn();
    const { getByRole } = render(<Inbox next={next} mode="docked" />);
    press('j');
    expect(next).toHaveBeenCalledTimes(1);
    // A key pressed inside the compose window is the window's.
    press('j', getByRole('button', { name: 'Send' }));
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('holds inbox keys while the compose window is expanded over the inbox', () => {
    const next = vi.fn();
    render(<Inbox next={next} mode="expanded" />);
    press('j');
    expect(next).not.toHaveBeenCalled();
  });

  it('leaves the arrow keys to the browser', () => {
    const next = vi.fn();
    render(<Inbox next={next} mode={null} />);
    expect(press('ArrowDown').defaultPrevented).toBe(false);
    expect(next).not.toHaveBeenCalled();
  });
});

function Keys({ bindings }: { bindings: Parameters<typeof useMailShortcuts>[0] }) {
  useMailShortcuts(bindings, { enabled: true });
  return <input aria-label="Search" />;
}

describe('Gmail keys', () => {
  it('goes to a view with g and a second key, without running that key alone', () => {
    const goArchive = vi.fn();
    const replyAll = vi.fn();
    render(<Keys bindings={{ goArchive, replyAll }} />);
    press('g');
    press('a');
    expect(goArchive).toHaveBeenCalledTimes(1);
    expect(replyAll).not.toHaveBeenCalled();
    // The place is read once; the next `a` is Reply all again.
    press('a');
    expect(replyAll).toHaveBeenCalledTimes(1);
  });

  it('runs an unrelated key after g as usual and ignores g in a field', () => {
    const next = vi.fn();
    const goInbox = vi.fn();
    const { getByRole } = render(<Keys bindings={{ next, goInbox }} />);
    press('g');
    press('j');
    expect(next).toHaveBeenCalledTimes(1);
    press('g', getByRole('textbox'));
    press('i');
    expect(goInbox).not.toHaveBeenCalled();
  });

  it('marks unread with Shift+U and selects with x', () => {
    const markUnread = vi.fn();
    const select = vi.fn();
    render(<Keys bindings={{ markUnread, select }} />);
    press('U');
    press('x');
    expect(markUnread).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledTimes(1);
  });
});
