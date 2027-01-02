'use client';

import { useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';

import { Label } from '@/components/ui/label';
import {
  applyComposeFormat,
  ComposeFormatToolbar,
  type ComposeFormatAction,
} from '@/features/mailbox/components/compose-format-toolbar';
import { ComposeIconButton } from '@/features/mailbox/components/compose-icon-button';
import { ComposeRow, composeRuleClassName } from '@/features/mailbox/components/compose-row';
import { MAIL_SUBJECT_MAX_LENGTH } from '@/features/mailbox/schemas';
import type { MailTemplate } from '@/features/mailbox/types';
import { useT } from '@/i18n';
import { cn } from '@/utils';

export type ComposeTemplateOption = Pick<MailTemplate, 'id' | 'name' | 'variables'>;

const inputClassName =
  'h-10 w-full min-w-0 bg-transparent text-base text-text-main outline-none disabled:cursor-not-allowed disabled:opacity-50 md:text-[13.5px]';

/**
 * What the message says: a subject row and a body that fills the rest of the window, or the
 * chosen template with a row for each of its variables.
 */
export function ComposeContentFields({
  template,
  values,
  subject,
  body,
  formatOpen,
  formatId,
  disabled,
  onClearTemplate,
  onChangeValue,
  onChangeSubject,
  onChangeBody,
}: {
  template: ComposeTemplateOption | null;
  values: Record<string, string>;
  subject: string;
  body: string;
  /** Whether the formatting buttons show under the body. */
  formatOpen: boolean;
  formatId: string;
  disabled: boolean;
  onClearTemplate: () => void;
  onChangeValue: (name: string, value: string) => void;
  onChangeSubject: (value: string) => void;
  onChangeBody: (value: string) => void;
}) {
  const t = useT('mailbox');
  const templateHintId = useId();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);

  useLayoutEffect(() => {
    const pending = pendingSelectionRef.current;
    const textarea = bodyRef.current;
    if (!pending || !textarea) return;
    pendingSelectionRef.current = null;
    textarea.focus();
    textarea.setSelectionRange(pending.start, pending.end);
  }, [body]);

  const handleFormat = (action: ComposeFormatAction) => {
    if (disabled) return;
    const textarea = bodyRef.current;
    const start = textarea?.selectionStart ?? body.length;
    const end = textarea?.selectionEnd ?? body.length;
    const next = applyComposeFormat(body, start, end, action);
    pendingSelectionRef.current = { start: next.selectionStart, end: next.selectionEnd };
    onChangeBody(next.value);
  };

  const handleBodyKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      disabled ||
      !(event.metaKey || event.ctrlKey) ||
      event.altKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return;
    }
    const key = event.key.toLowerCase();
    if (key === 'b') {
      event.preventDefault();
      handleFormat('bold');
    } else if (key === 'i') {
      event.preventDefault();
      handleFormat('italic');
    }
  };

  if (template) {
    return (
      <>
        <ComposeRow
          label={t('compose.template')}
          trailing={
            <ComposeIconButton
              size="xs"
              label={t('compose.templateNone')}
              icon={<X className="size-3.5" aria-hidden="true" />}
              disabled={disabled}
              onClick={onClearTemplate}
            />
          }
        >
          <p className="truncate py-2.5 text-base leading-5 text-text-main md:text-[13.5px]">
            {template.name}
          </p>
        </ComposeRow>
        {template.variables.length > 0 ? (
          <fieldset aria-describedby={templateHintId} className="min-w-0 shrink-0">
            <legend className="px-4 pt-4 pb-1 label-mono text-text-muted">
              {t('templates.variables')}
            </legend>
            <p id={templateHintId} className="px-4 pb-1 text-xs text-text-muted">
              {t('compose.templateHint')}
            </p>
            {template.variables.map(name => (
              <ComposeRow
                key={name}
                label={name}
                htmlFor={`mail-compose-variable-${name}`}
                labelClassName="w-28 font-mono text-xs break-all"
              >
                <input
                  id={`mail-compose-variable-${name}`}
                  className={inputClassName}
                  value={values[name] ?? ''}
                  disabled={disabled}
                  onChange={event => onChangeValue(name, event.target.value)}
                />
              </ComposeRow>
            ))}
          </fieldset>
        ) : null}
        <div aria-hidden="true" className="min-h-4 flex-1 border-b border-border-main" />
      </>
    );
  }

  return (
    <>
      <ComposeRow label={t('compose.subject')} htmlFor="mail-compose-subject">
        <input
          id="mail-compose-subject"
          className={inputClassName}
          value={subject}
          maxLength={MAIL_SUBJECT_MAX_LENGTH}
          disabled={disabled}
          onChange={event => onChangeSubject(event.target.value)}
        />
      </ComposeRow>
      <div className={cn('flex min-h-40 flex-1 flex-col', composeRuleClassName)}>
        <Label htmlFor="mail-compose-body" className="sr-only">
          {t('compose.body')}
        </Label>
        <textarea
          ref={bodyRef}
          id="mail-compose-body"
          className="min-h-0 w-full flex-1 resize-none bg-transparent px-4 py-3 text-base leading-6 text-text-main outline-none placeholder:text-text-muted disabled:cursor-not-allowed disabled:opacity-50 md:text-sm md:leading-6"
          value={body}
          placeholder={t('compose.body')}
          disabled={disabled}
          onKeyDown={handleBodyKeyDown}
          onChange={event => onChangeBody(event.target.value)}
        />
      </div>
      {formatOpen ? (
        <ComposeFormatToolbar id={formatId} disabled={disabled} onFormat={handleFormat} />
      ) : null}
    </>
  );
}
