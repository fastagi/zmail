import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { toast as sonnerToast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ComposeDialog,
  emptyDraft,
  type ComposeDraft,
} from '@/features/mailbox/components/compose-dialog';
import { splitOwnText } from '@/features/mailbox/components/compose-drafts';
import { setUndoSendDelayMs } from '@/features/mailbox/components/undo-send';
import { mentionsAttachment } from '@/features/mailbox/utils/attachment-reminder';
import { messages } from '@/i18n/modules';

const state = vi.hoisted(() => ({
  send: { isPending: false, mutateAsync: vi.fn() },
  saveDraft: { isPending: false, mutateAsync: vi.fn() },
  signatures: {} as Record<number, string>,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('@/features/mailbox/components/mail-organization', () => ({
  useMailOrganizationId: () => 1,
}));
vi.mock('@/features/mailbox/hooks/use-mailbox', () => ({
  useSendMailMessage: () => state.send,
}));
vi.mock('@/features/mailbox/hooks/use-mail-organization', () => ({
  useChosenMemberFeatures: () => ({ templates: false }),
}));
vi.mock('@/features/mailbox/hooks/use-mail-triage', () => ({
  useMailTriageSetting: () => ({ data: undefined }),
}));
vi.mock('@/features/mailbox/hooks/use-mail-templates', () => ({
  useMailTemplates: () => ({ data: [] }),
}));
vi.mock('@/features/mailbox/hooks/use-mail-signature', () => ({
  useMailSignature: (_organizationId: number, mailboxId: number) => ({
    data:
      mailboxId in state.signatures
        ? { mailbox_id: mailboxId, body: state.signatures[mailboxId] }
        : undefined,
  }),
}));
vi.mock('@/features/mailbox/hooks/use-mail-drafts', () => ({
  useSaveMailDraft: () => state.saveDraft,
  useDeleteMailDraft: () => ({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(undefined),
  }),
}));

const toast = vi.mocked(sonnerToast);
const mailbox = { id: 1, address: 'hello@mail.example.com' };

function open(draft: ComposeDraft = emptyDraft) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
        <ComposeDialog mailbox={mailbox} draft={draft} onClose={vi.fn()} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function write(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => {
  window.localStorage.clear();
  setUndoSendDelayMs(0);
  state.signatures = {};
  state.send.mutateAsync.mockReset().mockResolvedValue({ id: 10, queued_reason: null });
  state.saveDraft.mutateAsync.mockReset().mockResolvedValue({ id: 99 });
});

describe('compose Bcc', () => {
  it('opens Bcc on request, focuses it, and sends the blind copies', async () => {
    open();
    expect(screen.queryByLabelText('Bcc')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add Bcc' }));
    expect(screen.getByLabelText('Bcc')).toHaveFocus();
    write('To', 'ann@example.com');
    write('Bcc', 'boss@example.com');
    write('Subject', 'Plan');
    write('Message', 'Hello');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(state.send.mutateAsync).toHaveBeenCalledWith({
        to: ['ann@example.com'],
        bcc: ['boss@example.com'],
        subject: 'Plan',
        text: 'Hello',
      })
    );
  });

  it('opens Bcc with Ctrl+Shift+B and goes to Cc with Ctrl+Shift+C', () => {
    open();
    fireEvent.keyDown(screen.getByLabelText('To'), { key: 'B', ctrlKey: true, shiftKey: true });
    expect(screen.getByLabelText('Bcc')).toHaveFocus();
    fireEvent.keyDown(screen.getByLabelText('Bcc'), { key: 'C', metaKey: true, shiftKey: true });
    expect(screen.getByLabelText('Cc')).toHaveFocus();
  });

  it('names a wrong Bcc address on its field and does not send', () => {
    open({ ...emptyDraft, to: 'ann@example.com', bcc: 'nobody', subject: 'Plan', body: 'Hello' });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText('Not a plain email address: nobody')).toBeInTheDocument();
    expect(screen.getByLabelText('Bcc')).toHaveFocus();
    expect(state.send.mutateAsync).not.toHaveBeenCalled();
  });

  it('keeps the blind copies in the saved draft', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Add Bcc' }));
    write('Bcc', 'boss@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(state.saveDraft.mutateAsync).toHaveBeenCalledWith({
        input: expect.objectContaining({ bcc: 'boss@example.com' }),
        id: null,
      })
    );
  });
});

describe('compose Cc', () => {
  it('stays behind its button until asked for, and shows when the draft has copies', () => {
    open();
    expect(screen.queryByLabelText('Cc')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add Cc' }));
    expect(screen.getByLabelText('Cc')).toHaveFocus();
    cleanup();
    open({ ...emptyDraft, cc: 'carol@example.com' });
    expect(screen.getByLabelText('Cc')).toHaveValue('carol@example.com');
    expect(screen.queryByRole('button', { name: 'Add Cc' })).toBeNull();
  });
});

describe('discarding a message', () => {
  it('keeps no draft, and Undo brings the text back', () => {
    const onClose = vi.fn();
    const onReopen = vi.fn();
    const tree = (key: string) => (
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider
          locale="en-US"
          messages={messages as unknown as AbstractIntlMessages}
        >
          <ComposeDialog
            key={key}
            mailbox={mailbox}
            draft={emptyDraft}
            onClose={onClose}
            onReopen={onReopen}
          />
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
    const view = render(tree('first'));
    write('Subject', 'Plan');
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(state.saveDraft.mutateAsync).not.toHaveBeenCalled();

    view.rerender(tree('second'));
    expect(screen.getByLabelText('Subject')).toHaveValue('');

    const options = toast.mock.calls.at(-1)?.[1] as unknown as { action: { onClick: () => void } };
    options.action.onClick();
    expect(onReopen).toHaveBeenCalledTimes(1);
    view.rerender(tree('third'));
    expect(screen.getByLabelText('Subject')).toHaveValue('Plan');
  });
});

describe('splitOwnText', () => {
  const end = { forwardedHeader: '--- Forwarded ---', signature: '\n\n-- \nAnn' };

  it.each([
    ['a plain message', 'Hello', 'Hello'],
    ['a signature', 'Hello\n\n-- \nAnn', 'Hello'],
    ['a quoted reply', 'Thanks\n\nOn Monday, Bob wrote:\n> Hi', 'Thanks'],
    ['a forward', 'See below\n\n--- Forwarded ---\nFrom: Bob', 'See below'],
  ])('leaves out what follows the writer in %s', (_name, body, own) => {
    const parts = splitOwnText(body, end);
    expect(parts.own).toBe(own);
    expect(parts.own + parts.rest).toBe(body);
  });
});

describe('signature when changing the sender', () => {
  const second = { id: 2, address: 'desk@mail.example.com' };
  const tree = (from: typeof mailbox) => (
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
        <ComposeDialog mailbox={from} draft={emptyDraft} onClose={vi.fn()} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const text = () => (screen.getByLabelText('Message') as HTMLTextAreaElement).value;

  it('returns after a mailbox without one, and is never added twice', () => {
    state.signatures = { 1: 'Ann', 2: '' };
    const view = render(tree(mailbox));
    const signature = text();
    expect(signature).toContain('Ann');
    write('Message', `Hello${signature}`);
    view.rerender(tree(second));
    expect(text()).toBe('Hello');
    view.rerender(tree(mailbox));
    expect(text()).toBe(`Hello${signature}`);

    write('Message', `Hello${signature} PS`);
    view.rerender(tree(second));
    view.rerender(tree(mailbox));
    expect(text()).toBe(`Hello${signature} PS`);
  });
});

describe('attachment reminder', () => {
  const draft = { ...emptyDraft, to: 'ann@example.com', subject: 'Plan' };

  it('asks before sending text that mentions a missing attachment', async () => {
    open(draft);
    write('Message', 'The plan is attached.');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('No file is attached');
    expect(state.send.mutateAsync).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(state.send.mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Message')).toHaveValue('The plan is attached.');

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send anyway' }));
    await waitFor(() => expect(state.send.mutateAsync).toHaveBeenCalledTimes(1));
  });

  it('sends at once with a file attached', async () => {
    open(draft);
    write('Message', 'The plan is attached.');
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['x'], 'plan.txt', { type: 'text/plain' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(state.send.mutateAsync).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('reads only what the writer wrote', () => {
    expect(mentionsAttachment('', '\u8bf7\u89c1\u9644\u4ef6')).toBe(true);
    expect(mentionsAttachment('Attached: plan', '')).toBe(true);
    expect(mentionsAttachment('', 'Thanks!\n> see the attached file')).toBe(false);
    expect(mentionsAttachment('', 'Thanks!\n\nSee attachment', ['\n\nSee attachment'])).toBe(false);
    expect(mentionsAttachment('', 'The unattached shed')).toBe(false);
  });
});
