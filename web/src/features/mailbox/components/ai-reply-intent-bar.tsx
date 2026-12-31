'use client';

import { useState, type KeyboardEvent } from 'react';
import { Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  MAIL_REPLY_DRAFT_INSTRUCTIONS_MAX,
  MAIL_REPLY_DRAFT_TONES,
  type MailReplyDraftInput,
  type MailReplyDraftTone,
} from '@/features/mailbox/triage-schemas';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const QUICK_INTENT_TONES: readonly MailReplyDraftTone[] = MAIL_REPLY_DRAFT_TONES;

/**
 * Compact AI reply intents (polite confirm / polite decline / ask for details / reply in English /
 * concise reply) on one line with an optional custom instruction, shared by `InboxTriagePanel` and `InlineQuickReply`.
 */
export function AiReplyIntentBar({
  disabled = false,
  activeTone = null,
  showInstructionInput = true,
  className,
  onGenerate,
}: {
  disabled?: boolean;
  activeTone?: MailReplyDraftTone | null;
  showInstructionInput?: boolean;
  className?: string;
  onGenerate: (input: MailReplyDraftInput) => void;
}) {
  const t = useT('mailbox');
  const [instructions, setInstructions] = useState('');

  const triggerTone = (tone: MailReplyDraftTone) => {
    const trimmed = instructions.trim();
    onGenerate({
      tone,
      ...(trimmed ? { instructions: trimmed } : {}),
    });
  };

  const triggerCustom = () => {
    const trimmed = instructions.trim();
    onGenerate({
      ...(activeTone ? { tone: activeTone } : {}),
      ...(trimmed ? { instructions: trimmed } : {}),
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (!disabled) triggerCustom();
    }
  };

  return (
    <div
      className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', className)}
      data-ai-reply-intents=""
    >
      <div
        role="group"
        aria-label={t('triage.draft.intentsLabel')}
        className="relative flex flex-wrap items-center gap-1 pl-5"
      >
        <Sparkles
          className="absolute top-1.75 left-0 size-3.5 text-brand max-sm:top-3.25"
          aria-hidden="true"
        />
        {QUICK_INTENT_TONES.map(tone => {
          const isActive = activeTone === tone;
          return (
            <button
              key={tone}
              type="button"
              disabled={disabled}
              aria-pressed={isActive}
              onClick={() => triggerTone(tone)}
              className={cn(
                'inline-flex h-7 cursor-pointer items-center rounded-sm px-2 text-xs focus-ring disabled:pointer-events-none disabled:opacity-50 max-sm:h-10',
                isActive
                  ? 'bg-block text-block-ink'
                  : 'text-text-subtle hover:bg-tray hover:text-text-main'
              )}
            >
              {t(`triage.draft.tones.${tone}`)}
            </button>
          );
        })}
      </div>

      {showInstructionInput ? (
        <div className="flex min-w-48 flex-1 items-center gap-1.5">
          <input
            value={instructions}
            maxLength={MAIL_REPLY_DRAFT_INSTRUCTIONS_MAX}
            disabled={disabled}
            aria-label={t('triage.draft.instructionAria')}
            placeholder={t('triage.draft.instructionPlaceholder')}
            className="h-7 w-full min-w-0 flex-1 border-b border-transparent bg-transparent text-base text-text-main transition-colors duration-150 outline-none placeholder:text-text-muted focus:border-text-main disabled:cursor-not-allowed disabled:opacity-50 max-sm:h-10 md:text-xs"
            onChange={event => setInstructions(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          {instructions.trim() !== '' ? (
            <Button type="button" size="xs" disabled={disabled} onClick={triggerCustom}>
              {t('triage.draft.applyWithInstruction')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
