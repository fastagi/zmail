'use client';

import type { ReactNode } from 'react';
import { LayoutTemplate, Send, Trash2, Type } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AiRewriteMenu } from '@/features/mailbox/components/ai-rewrite-menu';
import type { ComposeTemplateOption } from '@/features/mailbox/components/compose-content-fields';
import { ComposeIconButton } from '@/features/mailbox/components/compose-icon-button';
import { ScheduleSendMenu } from '@/features/mailbox/components/schedule-send-menu';
import { useMailTriageSetting } from '@/features/mailbox/hooks/use-mail-triage';
import { useT } from '@/i18n';

const NO_TEMPLATE = '__none__';

/**
 * The composer's one bar, always in view: Send with its schedule menu, then quiet tools, and
 * Discard at the far end.
 */
export function ComposeActionBar({
  sending,
  format,
  attach,
  rewrite,
  templates,
  templateId,
  onSchedule,
  onSelectTemplate,
  onDiscard,
}: {
  sending: boolean;
  /** The formatting buttons under the body; null when there is no body to format. */
  format: { open: boolean; controls: string; onToggle: () => void } | null;
  attach: ReactNode;
  rewrite: ReactNode;
  /** Templates a new message can be written from; none hides the choice. */
  templates: readonly ComposeTemplateOption[];
  templateId: number | null;
  onSchedule: (scheduledAtIso: string) => void;
  onSelectTemplate: (templateId: number | null) => void;
  onDiscard: () => void;
}) {
  const t = useT('mailbox');

  return (
    <div className="flex shrink-0 items-center gap-0.5 bg-bg-surface px-4 py-2.5 max-sm:pb-[max(0.625rem,env(safe-area-inset-bottom))]">
      <div className="mr-1.5 inline-flex items-center [&>button:first-child]:rounded-r-none [&>button:last-child]:rounded-l-none max-sm:[&>button]:h-10">
        <Button type="submit" loading={sending} icon={<Send className="size-4" />}>
          {t('actions.send')}
        </Button>
        <ScheduleSendMenu disabled={sending} onSchedule={onSchedule} />
      </div>
      {format ? (
        <ComposeIconButton
          label={t('compose.format')}
          icon={<Type className="size-4" aria-hidden="true" />}
          aria-expanded={format.open}
          aria-controls={format.open ? format.controls : undefined}
          disabled={sending}
          onClick={format.onToggle}
        />
      ) : null}
      {attach}
      {rewrite}
      {templates.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ComposeIconButton
              label={t('compose.template')}
              icon={<LayoutTemplate className="size-4" aria-hidden="true" />}
              disabled={sending}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="max-w-72">
            <DropdownMenuRadioGroup
              value={templateId === null ? NO_TEMPLATE : String(templateId)}
              onValueChange={value =>
                onSelectTemplate(value === NO_TEMPLATE ? null : Number(value))
              }
            >
              <DropdownMenuRadioItem value={NO_TEMPLATE}>
                {t('compose.templateNone')}
              </DropdownMenuRadioItem>
              {templates.map(option => (
                <DropdownMenuRadioItem key={option.id} value={String(option.id)}>
                  <span className="truncate">{option.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <ComposeIconButton
        label={t('compose.discard')}
        icon={<Trash2 className="size-4" aria-hidden="true" />}
        className="ml-auto"
        disabled={sending}
        onClick={onDiscard}
      />
    </div>
  );
}

/** Rewriting with AI, where the organization has it on for drafts (as in the quick reply). */
export function ComposeRewrite(props: Parameters<typeof AiRewriteMenu>[0]) {
  const setting = useMailTriageSetting(props.organizationId).data;
  if (!setting?.available || !setting.enabled || !setting.draft_enabled) return null;
  return <AiRewriteMenu {...props} />;
}
