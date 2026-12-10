'use client';

import { useState, type KeyboardEvent } from 'react';
import { Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
 * Compact AI reply intent pills (polite confirm / polite decline / ask for details / reply in English /
 * concise reply) plus an optional 1-line custom instruction field, shared by `InboxTriagePanel` and `InlineQuickReply`.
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
    <div className={cn('space-y-2', className)} data-ai-reply-intents="">
      <div
        role="group"
        aria-label={t('triage.draft.intentsLabel')}
        className="flex flex-wrap items-center gap-1.5"
      >
        <span className="inline-flex items-center gap-1 pr-0.5 text-[11px] font-medium text-text-muted">
          <Sparkles className="size-3 text-brand" aria-hidden="true" />
          {t('triage.draft.aiAssist')}
        </span>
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
                'inline-flex h-6 items-center rounded-full border px-2.5 text-[11px] font-medium transition-colors focus-ring disabled:pointer-events-none disabled:opacity-50',
                isActive
                  ? 'border-brand/40 bg-brand/10 text-brand'
                  : 'border-border-subtle bg-bg-canvas text-text-subtle hover:border-border-main hover:bg-nav-hover hover:text-text-main'
              )}
            >
              {t(`triage.draft.tones.${tone}`)}
            </button>
          );
        })}
      </div>

      {showInstructionInput ? (
        <div className="flex items-center gap-1.5">
          <Input
            value={instructions}
            maxLength={MAIL_REPLY_DRAFT_INSTRUCTIONS_MAX}
            disabled={disabled}
            aria-label={t('triage.draft.instructionAria')}
            placeholder={t('triage.draft.instructionPlaceholder')}
            className="h-7 flex-1 text-xs"
            onChange={event => setInstructions(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          {instructions.trim() !== '' ? (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={disabled}
              onClick={triggerCustom}
            >
              {t('triage.draft.applyWithInstruction')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
