'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Clock, Inbox, Save, Send, Trash2, Users } from 'lucide-react';

import { PageHeader } from '@/components/common/page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  BroadcastPreview,
  SharedValues,
} from '@/features/mailbox/components/broadcasts/broadcast-preview';
import {
  BackButton,
  ConfirmDialog,
  domainOf,
  localDateTimeValue,
  maxScheduleAheadMs,
} from '@/features/mailbox/components/broadcasts/broadcast-shared';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { TEMPLATE_LIBRARY_QUERY } from '@/features/mailbox/utils/template-gallery/library-address';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import { useBroadcastEditor } from '@/features/mailbox/components/broadcasts/use-broadcast-editor';
import {
  MAIL_BROADCAST_LABEL_MAX_LENGTH,
  MAIL_BROADCAST_NAME_MAX_LENGTH,
  MAIL_BROADCAST_TEST_MAX_PERCENT,
  MAIL_BROADCAST_TEST_WAIT_MAX_MINUTES,
  MAIL_BROADCAST_TEST_WAIT_MIN_MINUTES,
} from '@/features/mailbox/schemas';
import type { MailBroadcast } from '@/features/mailbox/types';
import { ROUTES } from '@/constants/routes';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const textLinkClassName = 'font-medium text-text-main underline-offset-4 hover:underline';

function scheduleMaxValue(): string {
  return localDateTimeValue(Date.now() + maxScheduleAheadMs);
}

export function BroadcastEditor({
  broadcast,
  requestedTemplate,
  enabled,
  canWrite,
  onBack,
  onSaved,
}: {
  broadcast: MailBroadcast | null;
  /** The template the address asked for; null when it named none that can exist. */
  requestedTemplate?: number | null;
  enabled: boolean;
  /** Whether the member may write content here, which saves it as a template. */
  canWrite: boolean;
  onBack: () => void;
  onSaved: (broadcastId: number) => void;
}) {
  const t = useT('mailbox');
  const editor = useBroadcastEditor({
    broadcast,
    requestedTemplate,
    canWrite,
    onBack,
    onSaved,
  });
  const organizationId = useMailOrganizationId();
  const libraryHref = `${mailOrganizationHref(ROUTES.CONSOLE.MAIL_TEMPLATES, organizationId)}&${TEMPLATE_LIBRARY_QUERY}`;
  const [scheduleMax, setScheduleMax] = useState(scheduleMaxValue);
  const ids = {
    name: useId(),
    contentHeading: useId(),
    subject: useId(),
    body: useId(),
    bodyHint: useId(),
    from: useId(),
    template: useId(),
    list: useId(),
    label: useId(),
    labelHint: useId(),
    at: useId(),
    atHint: useId(),
    domain: useId(),
    staged: useId(),
    percent: useId(),
    wait: useId(),
    stagedHint: useId(),
    form: useId(),
    peopleHeading: useId(),
    sendingHeading: useId(),
  };

  const select = (
    id: string,
    labelText: string,
    value: number | null,
    onChange: (value: number) => void,
    options: { id: number; label: string }[]
  ) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{labelText}</Label>
      <Select
        value={value === null ? '' : String(value)}
        disabled={editor.pending}
        onValueChange={next => onChange(Number(next))}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={t('broadcasts.choose')} />
        </SelectTrigger>
        <SelectContent>
          {options.map(option => (
            <SelectItem key={option.id} value={String(option.id)}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="space-y-2">
        <BackButton onBack={editor.requestBack} />
        <PageHeader
          title={broadcast?.name ?? t('broadcasts.new')}
          description={t(
            editor.savedId === null || editor.dirty
              ? 'broadcasts.draftUnsaved'
              : 'broadcasts.draftSaved'
          )}
        >
          {editor.savedId !== null ? (
            <Button
              type="button"
              variant="ghost"
              icon={<Trash2 className="size-4" />}
              disabled={editor.pending}
              onClick={() => editor.setConfirm('delete')}
            >
              {t('broadcasts.delete')}
            </Button>
          ) : null}
          <Button
            type="submit"
            form={ids.form}
            variant={editor.canSend ? 'outline' : 'default'}
            loading={editor.saving && editor.confirm === null}
            disabled={(!editor.dirty && editor.savedId !== null) || !editor.ready || editor.pending}
            icon={<Save className="size-4" />}
          >
            {t('broadcasts.save')}
          </Button>
          {editor.canSend ? (
            <Button
              type="button"
              loading={(editor.saving || editor.sending) && editor.confirm === 'send'}
              disabled={!editor.ready || !enabled || editor.pending}
              icon={<Send className="size-4" />}
              onClick={editor.requestSend}
            >
              {t('broadcasts.sendNow')}
            </Button>
          ) : null}
        </PageHeader>
      </div>
      {editor.errorKey ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>{t(editor.errorKey)}</AlertDescription>
        </Alert>
      ) : null}
      {!editor.loading && (editor.missingMailbox || editor.missingList) ? (
        <SetupChecklist missingMailbox={editor.missingMailbox} missingList={editor.missingList} />
      ) : null}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
        <form id={ids.form} onSubmit={editor.submit} className="min-w-0 space-y-6">
          <section className="space-y-3" aria-labelledby={ids.contentHeading}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={ids.contentHeading} className="text-[15px] font-medium text-text-main">
                {t('broadcasts.content')}
              </h2>
              {canWrite ? (
                <ToggleGroup
                  type="single"
                  size="sm"
                  variant="outline"
                  value={editor.mode}
                  disabled={editor.pending}
                  aria-label={t('broadcasts.contentSource')}
                  onValueChange={value => {
                    if (value === 'write' || value === 'template') editor.setMode(value);
                  }}
                >
                  <ToggleGroupItem value="write">{t('broadcasts.writeHere')}</ToggleGroupItem>
                  <ToggleGroupItem value="template">{t('broadcasts.useTemplate')}</ToggleGroupItem>
                </ToggleGroup>
              ) : null}
            </div>
            {editor.mode === 'write' ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor={ids.subject}>{t('broadcasts.subject')}</Label>
                  <Input
                    id={ids.subject}
                    value={editor.subject}
                    placeholder={t('broadcasts.subjectPlaceholder')}
                    disabled={editor.pending}
                    onChange={event => editor.setSubject(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={ids.body}>{t('broadcasts.body')}</Label>
                  <Textarea
                    id={ids.body}
                    rows={10}
                    value={editor.body}
                    placeholder={t('broadcasts.bodyPlaceholder', { name: '{{first_name}}' })}
                    aria-describedby={ids.bodyHint}
                    disabled={editor.pending}
                    onChange={event => editor.setBody(event.target.value)}
                  />
                  <p id={ids.bodyHint} className="text-xs text-muted-foreground">
                    {t('broadcasts.bodyHint', { first: '{{first_name}}', last: '{{last_name}}' })}
                  </p>
                </div>
              </>
            ) : (
              <>
                {editor.templates.length === 0 && !editor.loading ? (
                  <p className="text-sm text-muted-foreground">
                    {t('broadcasts.noTemplates')}{' '}
                    {canWrite ? (
                      <Link href={libraryHref} className={textLinkClassName}>
                        {t('templates.browse')}
                      </Link>
                    ) : (
                      t('templates.askForTemplate')
                    )}
                  </p>
                ) : (
                  <>
                    {select(
                      ids.template,
                      t('broadcasts.template'),
                      editor.templateId,
                      editor.setTemplateId,
                      editor.templates.map(template => ({ id: template.id, label: template.name }))
                    )}
                    {editor.templateGone ? (
                      <p role="status" className="text-sm text-warning">
                        {t('templates.gone')}
                      </p>
                    ) : null}
                    {canWrite ? (
                      <Link href={libraryHref} className={cn('text-sm', textLinkClassName)}>
                        {t('templates.browse')}
                      </Link>
                    ) : null}
                  </>
                )}
                {editor.activeTemplate === null ? null : (
                  <SharedValues
                    template={editor.activeTemplate}
                    values={editor.variables}
                    disabled={editor.pending}
                    onChange={editor.setVariable}
                  />
                )}
              </>
            )}
          </section>
          <section
            aria-labelledby={ids.peopleHeading}
            className="space-y-4 border-t border-border-main pt-5"
          >
            <h2 id={ids.peopleHeading} className="text-[15px] font-medium text-text-main">
              {t('broadcasts.peopleSection')}
            </h2>
            {select(
              ids.list,
              t('broadcasts.list'),
              editor.listId,
              editor.setListId,
              editor.lists.map(list => ({
                id: list.id,
                label: t('broadcasts.listOption', { name: list.name, count: list.contact_count }),
              }))
            )}
            {select(
              ids.from,
              t('broadcasts.from'),
              editor.mailboxId,
              editor.setMailboxId,
              editor.senderMailboxes
                .filter(
                  mailbox =>
                    editor.currentDomain === null ||
                    domainOf(mailbox.address) === editor.currentDomain
                )
                .map(mailbox => ({ id: mailbox.id, label: mailbox.address }))
            )}
          </section>
          <details className="group border-t border-border-main pt-5">
            <summary className="cursor-pointer text-sm font-medium text-text-subtle select-none">
              {t('broadcasts.moreSettings')}
            </summary>
            <div className="mt-3 space-y-4">
              <div className="space-y-2">
                <Label htmlFor={ids.name}>{t('broadcasts.name')}</Label>
                <Input
                  id={ids.name}
                  value={editor.name}
                  maxLength={MAIL_BROADCAST_NAME_MAX_LENGTH}
                  placeholder={editor.effectiveName || t('broadcasts.namePlaceholder')}
                  disabled={editor.pending}
                  onChange={event => editor.setName(event.target.value)}
                />
              </div>
              {editor.senderDomains.length > 1 ? (
                <div className="space-y-2">
                  <Label htmlFor={ids.domain}>{t('broadcasts.fromDomain')}</Label>
                  <Select
                    value={editor.currentDomain ?? ''}
                    disabled={editor.pending || editor.senderDomains.length === 0}
                    onValueChange={value => editor.selectDomain(value)}
                  >
                    <SelectTrigger id={ids.domain} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {editor.senderDomains.map(domain => (
                        <SelectItem key={domain} value={domain}>
                          {domain}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              <div className="space-y-2">
                <Label htmlFor={ids.label}>{t('broadcasts.label')}</Label>
                <Input
                  id={ids.label}
                  value={editor.label}
                  maxLength={MAIL_BROADCAST_LABEL_MAX_LENGTH}
                  placeholder={t('broadcasts.labelPlaceholder')}
                  aria-describedby={ids.labelHint}
                  disabled={editor.pending}
                  onChange={event => editor.setLabel(event.target.value)}
                />
                <p id={ids.labelHint} className="text-xs text-muted-foreground">
                  {t('broadcasts.labelHint')}
                </p>
              </div>
              <fieldset className="space-y-3">
                <div className="flex items-center gap-2">
                  <input
                    id={ids.staged}
                    type="checkbox"
                    className="size-4"
                    checked={editor.testPercent > 0}
                    disabled={editor.pending}
                    aria-describedby={ids.stagedHint}
                    onChange={event => editor.setTestPercent(event.target.checked ? 10 : 0)}
                  />
                  <Label htmlFor={ids.staged}>{t('broadcasts.staged')}</Label>
                </div>
                <p id={ids.stagedHint} className="text-xs text-muted-foreground">
                  {t('broadcasts.stagedHint')}
                </p>
                {editor.testPercent > 0 ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor={ids.percent}>{t('broadcasts.testPercent')}</Label>
                      <Input
                        id={ids.percent}
                        type="number"
                        min={1}
                        max={MAIL_BROADCAST_TEST_MAX_PERCENT}
                        value={editor.testPercent}
                        disabled={editor.pending}
                        onChange={event =>
                          editor.setTestPercent(
                            Math.min(
                              MAIL_BROADCAST_TEST_MAX_PERCENT,
                              Math.max(1, Number(event.target.value) || 1)
                            )
                          )
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={ids.wait}>{t('broadcasts.testWait')}</Label>
                      <Input
                        id={ids.wait}
                        type="number"
                        min={MAIL_BROADCAST_TEST_WAIT_MIN_MINUTES}
                        max={MAIL_BROADCAST_TEST_WAIT_MAX_MINUTES}
                        value={editor.testWait}
                        disabled={editor.pending}
                        onChange={event =>
                          editor.setTestWait(
                            Math.min(
                              MAIL_BROADCAST_TEST_WAIT_MAX_MINUTES,
                              Math.max(
                                MAIL_BROADCAST_TEST_WAIT_MIN_MINUTES,
                                Number(event.target.value) || 0
                              )
                            )
                          )
                        }
                      />
                    </div>
                  </div>
                ) : null}
              </fieldset>
            </div>
          </details>
          <section
            aria-labelledby={ids.sendingHeading}
            className="space-y-3 border-t border-border-main pt-5"
          >
            <h2 id={ids.sendingHeading} className="text-[15px] font-medium text-text-main">
              {t('broadcasts.sendingSection')}
            </h2>
            <p className="text-[13px] leading-[19px] text-text-muted">
              {t('broadcasts.safetyHint')}
            </p>
            {editor.canSend ? (
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <Label htmlFor={ids.at}>{t('broadcasts.scheduleAt')}</Label>
                    <span id={ids.atHint} className="text-xs text-muted-foreground">
                      {t('broadcasts.timezoneHint', { zone: editor.zone })}
                    </span>
                  </div>
                  <Input
                    id={ids.at}
                    type="datetime-local"
                    value={editor.scheduleAt}
                    max={scheduleMax}
                    aria-describedby={ids.atHint}
                    disabled={editor.pending}
                    onFocus={() => setScheduleMax(scheduleMaxValue())}
                    onChange={event => editor.setScheduleAt(event.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  loading={(editor.saving || editor.sending) && editor.confirm === 'schedule'}
                  disabled={!editor.ready || !enabled || editor.pending || editor.scheduleAt === ''}
                  icon={<Clock className="size-4" />}
                  onClick={editor.requestSchedule}
                >
                  {t('broadcasts.schedule')}
                </Button>
              </div>
            ) : (
              <p className="text-sm text-text-subtle">{t('broadcasts.needsSenderAccess')}</p>
            )}
          </section>
        </form>
        {editor.previewSource !== null ? (
          <BroadcastPreview
            key={editor.mode === 'template' ? (editor.templateId ?? 'none') : 'written'}
            template={editor.previewSource}
            values={editor.variables}
          />
        ) : (
          <p className="hidden min-h-72 items-center justify-center self-start rounded-lg border border-dashed border-border-main p-6 text-center text-sm text-text-muted lg:flex">
            {t('broadcasts.previewEmpty')}
          </p>
        )}
      </div>
      {editor.confirm === 'send' || editor.confirm === 'schedule' ? (
        <ConfirmDialog
          title={t(editor.confirm === 'send' ? 'broadcasts.sendTitle' : 'broadcasts.scheduleTitle')}
          description={t(
            editor.confirm === 'send'
              ? 'broadcasts.sendDescription'
              : 'broadcasts.scheduleDescription'
          )}
          confirmLabel={t(editor.confirm === 'send' ? 'broadcasts.sendNow' : 'broadcasts.schedule')}
          pending={editor.saving || editor.sending}
          onCancel={() => editor.setConfirm(null)}
          onConfirm={() => void editor.start(editor.confirm === 'schedule')}
        />
      ) : null}
      {editor.confirm === 'delete' ? (
        <ConfirmDialog
          title={t('broadcasts.deleteTitle')}
          description={t('broadcasts.deleteDescription', { name: broadcast?.name ?? editor.name })}
          confirmLabel={t('actions.delete')}
          destructive
          pending={editor.removing}
          onCancel={() => editor.setConfirm(null)}
          onConfirm={() => void editor.confirmDelete()}
        />
      ) : null}
      {editor.confirm === 'discard' ? (
        <ConfirmDialog
          title={t('broadcasts.unsavedTitle')}
          description={t('broadcasts.unsavedDescription')}
          confirmLabel={t('broadcasts.discard')}
          cancelLabel={t('broadcasts.keep')}
          destructive
          pending={false}
          onCancel={() => {
            editor.setConfirm(null);
            editor.stay();
          }}
          onConfirm={() => {
            editor.setConfirm(null);
            editor.leave(onBack);
          }}
        />
      ) : null}
    </div>
  );
}

/** What a broadcast still needs before it can be sent, each with the page that creates it. */
function SetupChecklist({
  missingMailbox,
  missingList,
}: {
  missingMailbox: boolean;
  missingList: boolean;
}) {
  const t = useT('mailbox');
  const items = [
    missingMailbox
      ? { icon: Inbox, label: t('broadcasts.needMailbox'), href: ROUTES.CONSOLE.MAILBOXES }
      : null,
    missingList
      ? { icon: Users, label: t('broadcasts.needList'), href: ROUTES.CONSOLE.MAIL_CONTACTS }
      : null,
  ].filter(item => item !== null);
  return (
    <Alert>
      <AlertCircle className="size-4" aria-hidden="true" />
      <AlertDescription className="space-y-2">
        <p>{t('broadcasts.needsSetup')}</p>
        <ul className="flex flex-wrap gap-2">
          {items.map(item => (
            <li key={item.href}>
              <Link
                href={item.href}
                className="inline-flex items-center gap-1.5 rounded-lg border bg-bg-surface px-2.5 py-1 text-sm font-medium text-text-main hover:bg-row-hover focus-ring"
              >
                <item.icon className="size-3.5" aria-hidden="true" />
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
