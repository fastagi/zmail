'use client';

import { useId } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  Code2,
  Copy,
  LayoutTemplate,
  Megaphone,
  MoreHorizontal,
  Save,
  Send,
  Trash2,
} from 'lucide-react';

import { PageHeader, PageNote } from '@/components/common/page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ROUTES } from '@/constants/routes';
import { ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { BROADCAST_TEMPLATE_PARAM } from '@/features/mailbox/components/broadcasts/broadcast-params';
import { TemplateVisualEditor } from '@/features/mailbox/components/template-visual-editor';
import {
  DeleteTemplateDialog,
  DiscardChangesDialog,
  SwitchModeDialog,
  TemplateTestDialog,
} from '@/features/mailbox/components/templates/template-dialogs';
import type { LibraryStart } from '@/features/mailbox/components/templates/template-draft';
import { TemplatePreview } from '@/features/mailbox/components/templates/template-preview';
import { useTemplateEditor } from '@/features/mailbox/components/templates/use-template-editor';
import {
  mailOrganizationHref,
  type MailOrganization,
} from '@/features/mailbox/hooks/use-mail-organization';
import { useMailTemplate } from '@/features/mailbox/hooks/use-mail-templates';
import { MAIL_SUBJECT_MAX_LENGTH, MAIL_TEMPLATE_NAME_MAX_LENGTH } from '@/features/mailbox/schemas';
import type { MailTemplate } from '@/features/mailbox/types';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

/** Placeholder forms shown as examples; they are template syntax, not interface copy. */
const valueExample = '{{first_name}}';
const fallbackExample = '{{first_name|there}}';

export function LoadedTemplateEditor({
  templateId,
  organization,
  onBack,
}: {
  templateId: number;
  organization: MailOrganization;
  onBack: () => void;
}) {
  const t = useT('mailbox');
  const template = useMailTemplate(organization.id, templateId);
  if (template.isPending) return <Skeleton className="h-96 w-full" aria-hidden="true" />;
  if (template.error || !template.data) {
    return (
      <div className="space-y-3">
        <BackButton onBack={onBack} />
        <ErrorAlert
          message={t(resolveMailboxErrorKey(template.error))}
          retryLabel={t('actions.retry')}
          onRetry={() => void template.refetch()}
        />
      </div>
    );
  }
  return <TemplateEditor template={template.data} organization={organization} onBack={onBack} />;
}

function BackButton({ onBack }: { onBack: () => void }) {
  const t = useT('mailbox');
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="-ml-2 w-fit text-text-subtle"
      icon={<ArrowLeft className="size-4" />}
      onClick={onBack}
    >
      {t('templates.back')}
    </Button>
  );
}

export function TemplateEditor({
  template,
  start = null,
  organization,
  onBack,
  onSaved,
}: {
  template: MailTemplate | null;
  /** The library template a new one starts from. */
  start?: LibraryStart | null;
  organization: MailOrganization;
  onBack: () => void;
  onSaved?: (templateId: number) => void;
}) {
  const t = useT('mailbox');
  const editor = useTemplateEditor({ template, start, onBack, onSaved });
  const canBroadcast =
    editor.savedId !== null &&
    !editor.dirty &&
    organization.features.broadcasts &&
    start?.broadcast !== false;
  const ids = {
    name: useId(),
    subject: useId(),
    html: useId(),
    text: useId(),
    textHint: useId(),
    form: useId(),
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="space-y-2">
        <BackButton onBack={editor.requestBack} />
        <PageHeader
          title={
            editor.savedId === null
              ? (start && editor.draft.name.trim()) || t('templates.new')
              : editor.saved.name
          }
          description={t(
            editor.savedId === null || editor.dirty
              ? 'templates.stateUnsaved'
              : 'templates.stateSaved'
          )}
        >
          {editor.savedId !== null ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={editor.saving}
                  icon={<MoreHorizontal className="size-4" />}
                >
                  {t('templates.more')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {organization.features.api_keys && !editor.dirty ? (
                  <DropdownMenuItem onSelect={() => void editor.copyApiExample()}>
                    <Copy className="size-4" aria-hidden="true" />
                    {t('templates.copyApiExample')}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem variant="destructive" onSelect={() => editor.setDeleting(true)}>
                  <Trash2 className="size-4" aria-hidden="true" />
                  {t('templates.delete')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <Button
            type="button"
            variant="outline"
            disabled={editor.saving}
            icon={<Send className="size-4" />}
            onClick={() => void editor.openTest()}
          >
            {t('templates.test')}
          </Button>
          {canBroadcast ? (
            <Button asChild variant="outline" icon={<Megaphone className="size-4" />}>
              <Link
                href={`${mailOrganizationHref(ROUTES.CONSOLE.MAIL_BROADCASTS, organization.id)}&${BROADCAST_TEMPLATE_PARAM}=${editor.savedId}`}
              >
                {t('templates.useInBroadcast')}
              </Link>
            </Button>
          ) : null}
          <Button
            type="submit"
            form={ids.form}
            loading={editor.saving}
            disabled={!editor.dirty && editor.savedId !== null}
            icon={<Save className="size-4" />}
          >
            {t('templates.save')}
          </Button>
        </PageHeader>
      </div>
      {editor.errorKey ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>{t(editor.errorKey)}</AlertDescription>
        </Alert>
      ) : null}
      {start && editor.savedId === null ? (
        <PageNote>{t('templates.startedFrom', { name: start.name })}</PageNote>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,460px)_minmax(0,1fr)]">
        <form id={ids.form} onSubmit={editor.submit} className="min-w-0 space-y-5">
          <div className="space-y-2">
            <Label htmlFor={ids.name}>{t('templates.name')}</Label>
            <Input
              id={ids.name}
              value={editor.draft.name}
              maxLength={MAIL_TEMPLATE_NAME_MAX_LENGTH}
              placeholder={t('templates.namePlaceholder')}
              disabled={editor.saving}
              onChange={event => editor.update({ name: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={ids.subject}>{t('templates.subject')}</Label>
            <Input
              id={ids.subject}
              value={editor.draft.subject}
              maxLength={MAIL_SUBJECT_MAX_LENGTH}
              spellCheck={false}
              disabled={editor.saving}
              onChange={event => editor.update({ subject: event.target.value })}
            />
          </div>
          <div
            role="group"
            aria-label={t('templates.visual.mode')}
            className="inline-flex divide-x divide-border-main overflow-hidden rounded-md border border-border-main"
          >
            <Button
              type="button"
              size="xs"
              variant={editor.visual ? 'default' : 'ghost'}
              className="rounded-none"
              aria-pressed={editor.visual}
              icon={<LayoutTemplate className="size-3.5" />}
              disabled={editor.saving}
              onClick={() => editor.requestMode('visual')}
            >
              {t('templates.visual.modeVisual')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant={editor.visual ? 'ghost' : 'default'}
              className="rounded-none"
              aria-pressed={!editor.visual}
              icon={<Code2 className="size-3.5" />}
              disabled={editor.saving}
              onClick={() => editor.requestMode('html')}
            >
              {t('templates.visual.modeHtml')}
            </Button>
          </div>
          {editor.draft.design ? (
            <>
              <TemplateVisualEditor
                design={editor.draft.design}
                variables={editor.variables ?? []}
                disabled={editor.saving}
                onChange={editor.updateDesign}
              />
              <p className="text-xs text-muted-foreground">{t('templates.visual.textGenerated')}</p>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <Label htmlFor={ids.html}>{t('templates.html')}</Label>
                <Textarea
                  id={ids.html}
                  value={editor.draft.html}
                  rows={14}
                  spellCheck={false}
                  className="font-mono text-xs"
                  disabled={editor.saving}
                  onChange={event => editor.update({ html: event.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor={ids.text}>{t('templates.text')}</Label>
                <Textarea
                  id={ids.text}
                  value={editor.draft.text}
                  rows={5}
                  aria-describedby={ids.textHint}
                  disabled={editor.saving}
                  onChange={event => editor.update({ text: event.target.value })}
                />
                <p id={ids.textHint} className="text-xs text-muted-foreground">
                  {t('templates.textHint')}
                </p>
              </div>
            </>
          )}

          <section className="space-y-2 border-t border-border-main pt-5 text-[13px] leading-[19px]">
            <h3 className="font-medium">{t('templates.syntaxTitle')}</h3>
            <p>
              <code className="font-mono text-xs">{valueExample}</code> {t('templates.syntaxValue')}
            </p>
            <p>
              <code className="font-mono text-xs">{fallbackExample}</code>{' '}
              {t('templates.syntaxFallback')}
            </p>
            <p className="text-muted-foreground">{t('templates.syntaxEscape')}</p>
          </section>

          <SampleValues
            variables={editor.variables}
            samples={editor.draft.samples}
            disabled={editor.saving}
            onChange={samples => editor.update({ samples })}
          />
        </form>

        <TemplatePreview rendered={editor.rendered} tab={editor.tab} onTabChange={editor.setTab} />
      </div>

      {editor.testing ? (
        <TemplateTestDialog
          templateId={editor.savedId}
          unsaved={editor.dirty && editor.savedId !== null}
          canManage={organization.canManage}
          onClose={() => editor.setTesting(false)}
        />
      ) : null}
      {editor.discarding ? (
        <DiscardChangesDialog
          onConfirm={() => {
            editor.setDiscarding(false);
            editor.leave(onBack);
          }}
          onClose={() => {
            editor.setDiscarding(false);
            editor.stay();
          }}
        />
      ) : null}
      {editor.switching ? (
        <SwitchModeDialog
          mode={editor.switching}
          onConfirm={() => {
            if (editor.switching) editor.switchTo(editor.switching);
          }}
          onClose={() => editor.setSwitching(null)}
        />
      ) : null}
      {editor.deleting && editor.savedId !== null ? (
        <DeleteTemplateDialog
          templateId={editor.savedId}
          name={editor.saved.name}
          onClose={() => editor.setDeleting(false)}
          onDeleted={onBack}
        />
      ) : null}
    </div>
  );
}

function SampleValues({
  variables,
  samples,
  disabled,
  onChange,
}: {
  variables: string[] | null;
  samples: Record<string, string>;
  disabled: boolean;
  onChange: (samples: Record<string, string>) => void;
}) {
  const t = useT('mailbox');
  const hintId = useId();
  const baseId = useId();
  if (!variables) return null;
  return (
    <fieldset className="space-y-2 border-t border-border-main pt-5" aria-describedby={hintId}>
      <legend className="float-left w-full text-sm font-medium">{t('templates.samples')}</legend>
      <p id={hintId} className="text-xs text-muted-foreground">
        {t('templates.samplesHint')}
      </p>
      {variables.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('templates.noVariables')}</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] sm:items-center">
          {variables.map(name => (
            <div key={name} className="contents">
              <Label htmlFor={`${baseId}-${name}`} className="font-mono text-xs">
                {name}
              </Label>
              <Input
                id={`${baseId}-${name}`}
                value={samples[name] ?? ''}
                disabled={disabled}
                onChange={event => onChange({ ...samples, [name]: event.target.value })}
              />
            </div>
          ))}
        </div>
      )}
    </fieldset>
  );
}
