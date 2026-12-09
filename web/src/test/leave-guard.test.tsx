import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useLeaveGuard } from '@/features/mailbox/hooks/use-leave-guard';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

/** An editor with a sidebar link outside it, an own Back, and a discard confirmation. */
function Editor({ dirty, onBack }: { dirty: boolean; onBack: () => void }) {
  const [asking, setAsking] = useState(false);
  const guard = useLeaveGuard(dirty, () => setAsking(true));
  return (
    <>
      <nav>
        <a href="/console/mail-contacts?org=1">Contacts</a>
        <a href="https://example.com/help">Help</a>
        <a href="/console/emails" target="_blank" rel="noreferrer">
          Emails in a new tab
        </a>
      </nav>
      <button type="button" onClick={() => (dirty ? setAsking(true) : onBack())}>
        Back
      </button>
      {asking ? (
        <div role="dialog" aria-label="Discard changes?">
          <button
            type="button"
            onClick={() => {
              setAsking(false);
              guard.leave(onBack);
            }}
          >
            Discard
          </button>
          <button
            type="button"
            onClick={() => {
              setAsking(false);
              guard.stay();
            }}
          >
            Keep editing
          </button>
        </div>
      ) : null}
    </>
  );
}

/** Clicks a link and says whether the browser would still follow it. */
function clickLink(name: string): boolean {
  const link = screen.getByRole('link', { name });
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  act(() => {
    link.dispatchEvent(event);
  });
  return !event.defaultPrevented;
}

describe('useLeaveGuard', () => {
  beforeEach(() => push.mockReset());

  it('holds an in-app link while dirty and follows it after Discard', () => {
    const onBack = vi.fn();
    render(<Editor dirty onBack={onBack} />);
    expect(clickLink('Contacts')).toBe(false);
    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(push).toHaveBeenCalledWith('/console/mail-contacts?org=1');
    expect(onBack).not.toHaveBeenCalled();
  });

  it('stays on the page after Keep editing, and the own Back still goes back', () => {
    const onBack = vi.fn();
    render(<Editor dirty onBack={onBack} />);
    clickLink('Contacts');
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(push).not.toHaveBeenCalled();
    // The held link is forgotten: the next discard through Back goes back, not to Contacts.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });

  it('lets links through when clean, and leaves other sites and new tabs to the browser', () => {
    const { rerender } = render(<Editor dirty={false} onBack={vi.fn()} />);
    expect(clickLink('Contacts')).toBe(true);
    rerender(<Editor dirty onBack={vi.fn()} />);
    expect(clickLink('Help')).toBe(true);
    expect(clickLink('Emails in a new tab')).toBe(true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('warns before unload only while dirty', () => {
    const { rerender } = render(<Editor dirty={false} onBack={vi.fn()} />);
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    rerender(<Editor dirty onBack={vi.fn()} />);
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });
});
