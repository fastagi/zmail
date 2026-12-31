import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { assistLanguageFor } from '@/features/mailbox/assist-schemas';
import { AiSummaryCard } from '@/features/mailbox/components/ai-summary-card';
import type { MailMessage } from '@/features/mailbox/types';
import { messages } from '@/i18n/modules';

const state = vi.hoisted(() => ({
  translationEnabled: [] as boolean[],
  rewrite: vi.fn(),
}));

vi.mock('@/features/mailbox/hooks/use-mail-assist', () => ({
  useMailSummary: () => ({
    data: {
      points: ['Maria cannot sign in'],
      asks: [],
      quick_replies: ['Je regarde ça'],
      source_language: 'fr-FR',
    },
    isPending: false,
    error: null,
    refetch: vi.fn(),
  }),
  useMailTranslation: (...args: unknown[]) => {
    state.translationEnabled.push(args[4] as boolean);
    return {
      data: { source_language: 'fr', subject: 'Cannot sign in', body: 'Hi, I cannot sign in.' },
      isPending: false,
      error: null,
    };
  },
  useMailRewrite: () => ({ mutate: state.rewrite, isPending: false }),
}));

const mail = {
  id: 9,
  mailbox_id: 3,
  subject: 'Impossible de me connecter',
  text_body:
    "Bonjour, je n'arrive plus à me connecter depuis ce matin. Pouvez-vous regarder vite ?",
  html_body: '',
} as unknown as MailMessage;

function renderCard(onQuickReply = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      <AiSummaryCard organizationId={1} mailboxId={3} message={mail} onQuickReply={onQuickReply} />
    </NextIntlClientProvider>
  );
  return onQuickReply;
}

describe('AI summary on mail in another language', () => {
  beforeEach(() => {
    state.translationEnabled = [];
    state.rewrite.mockReset();
  });

  it('translates the mail straight away', () => {
    renderCard();
    expect(state.translationEnabled).toContain(true);
    expect(screen.getByText('Hi, I cannot sign in.')).toBeInTheDocument();
    expect(screen.getByText('Translated from French')).toBeInTheDocument();
  });

  it('puts a quick reply into the sender language before it reaches the reply box', () => {
    const onQuickReply = renderCard();
    expect(
      screen.getByText('Pick a reply and it goes into the reply box in French')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Je regarde ça' }));

    expect(onQuickReply).not.toHaveBeenCalled();
    expect(state.rewrite).toHaveBeenCalledWith(
      { mailboxId: 3, text: 'Je regarde ça', action: 'translate', language: 'fr' },
      expect.anything()
    );
    const { onSuccess } = state.rewrite.mock.calls[0]![1] as { onSuccess: (text: string) => void };
    onSuccess('Je vais regarder.');
    expect(onQuickReply).toHaveBeenCalledWith('Je vais regarder.');
  });
});

describe('assistLanguageFor', () => {
  it('maps reported codes onto assist languages', () => {
    expect(assistLanguageFor('en-US')).toBe('en');
    expect(assistLanguageFor('zh-TW')).toBe('zh-Hant');
    expect(assistLanguageFor('zh-CN')).toBe('zh-Hans');
    expect(assistLanguageFor('pt-BR')).toBeUndefined();
    expect(assistLanguageFor(undefined)).toBeUndefined();
  });
});
