'use client';

import { WandSparkles } from 'lucide-react';
import { useLocale } from 'next-intl';
import { toast } from 'sonner';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { assistErrorKey } from '@/features/mailbox/components/ai-assist-shared';
import { ComposeIconButton } from '@/features/mailbox/components/compose-icon-button';
import {
  assistLanguageForLocale,
  type MailAssistLanguage,
  type MailRewriteAction,
} from '@/features/mailbox/assist-schemas';
import { useMailRewrite } from '@/features/mailbox/hooks/use-mail-assist';
import { useT } from '@/i18n';

type RewriteChoice =
  | {
      key: 'shorter' | 'formal' | 'friendly' | 'fix';
      action: Exclude<MailRewriteAction, 'translate' | 'custom'>;
    }
  | {
      key: 'translateEnglish' | 'translateJapanese' | 'translateChinese';
      action: 'translate';
      language: MailAssistLanguage;
    };

const STYLE_CHOICES: readonly RewriteChoice[] = [
  { key: 'shorter', action: 'shorter' },
  { key: 'formal', action: 'formal' },
  { key: 'friendly', action: 'friendly' },
  { key: 'fix', action: 'fix' },
];

/**
 * Rewrites what the member is writing: shorter, more formal, friendlier, corrected, or translated
 * (the reader's own language is left out of the translation choices). The text is replaced and the
 * toast can bring the earlier text back; nothing is sent.
 */
export function AiRewriteMenu({
  organizationId,
  mailboxId,
  text,
  disabled = false,
  onRewritten,
}: {
  organizationId: number;
  mailboxId: number;
  text: string;
  disabled?: boolean;
  onRewritten: (next: string, previous: string) => void;
}) {
  const t = useT('mailbox');
  const reader = assistLanguageForLocale(useLocale());
  const rewrite = useMailRewrite(organizationId);
  const translations: RewriteChoice[] = [
    { key: 'translateEnglish', action: 'translate', language: 'en' },
    { key: 'translateJapanese', action: 'translate', language: 'ja' },
    { key: 'translateChinese', action: 'translate', language: 'zh-Hans' },
  ];
  const translateChoices = translations.filter(
    choice => choice.action !== 'translate' || choice.language.slice(0, 2) !== reader.slice(0, 2)
  );

  const run = (choice: RewriteChoice) => {
    const previous = text;
    if (previous.trim() === '') {
      toast(t('assist.rewrite.empty'));
      return;
    }
    rewrite.mutate(
      {
        mailboxId,
        text: previous,
        action: choice.action,
        ...(choice.action === 'translate' ? { language: choice.language } : {}),
      },
      {
        onSuccess: next => {
          onRewritten(next, previous);
          toast(t('assist.rewrite.done'), {
            action: { label: t('compose.undo'), onClick: () => onRewritten(previous, next) },
          });
        },
        onError: failure => toast.error(t(assistErrorKey(failure))),
      }
    );
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ComposeIconButton
          label={t(rewrite.isPending ? 'assist.rewrite.working' : 'assist.rewrite.menu')}
          icon={<WandSparkles className="size-4" aria-hidden="true" />}
          loading={rewrite.isPending}
          disabled={disabled}
          data-ai-rewrite=""
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {STYLE_CHOICES.map(choice => (
          <DropdownMenuItem key={choice.key} onSelect={() => run(choice)}>
            {t(`assist.rewrite.actions.${choice.key}`)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {translateChoices.map(choice => (
          <DropdownMenuItem key={choice.key} onSelect={() => run(choice)}>
            {t(`assist.rewrite.actions.${choice.key}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
