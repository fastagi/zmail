'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import {
  defaultScheduleValue,
  domainOf,
  scheduleProblem,
  viewerTimeZone,
  type EditorErrorKey,
} from '@/features/mailbox/components/broadcasts/broadcast-shared';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import {
  useDeleteMailBroadcast,
  useSaveMailBroadcast,
  useSendMailBroadcast,
} from '@/features/mailbox/hooks/use-mail-broadcasts';
import { useMailContactLists } from '@/features/mailbox/hooks/use-mail-contacts';
import {
  useMailTemplate,
  useMailTemplates,
  useSaveMailTemplate,
} from '@/features/mailbox/hooks/use-mail-templates';
import { useLeaveGuard } from '@/features/mailbox/hooks/use-leave-guard';
import { useMailboxes } from '@/features/mailbox/hooks/use-mailbox';
import {
  MAIL_BROADCAST_NAME_MAX_LENGTH,
  MAIL_BROADCAST_TEST_WAIT_DEFAULT_MINUTES,
  MAIL_TEMPLATE_NAME_MAX_LENGTH,
} from '@/features/mailbox/schemas';
import type { MailBroadcast, MailBroadcastInput, MailTemplate } from '@/features/mailbox/types';
import { broadcastBodyHtml } from '@/features/mailbox/components/broadcasts/broadcast-body';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

export type EditorConfirmKind = 'send' | 'schedule' | 'delete' | 'discard' | null;

/**
 * Where a broadcast's content comes from: written here (`write`, the default for a new broadcast;
 * the editor saves it as a standard template behind the scenes, since the API sends templates), or
 * an existing template (`template`).
 */
export type BroadcastContentMode = 'write' | 'template';

/** The minute a template was written, for the name of a template the editor creates. */
function stamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface UseBroadcastEditorOptions {
  broadcast: MailBroadcast | null;
  /** The template a new broadcast was opened with; null when the address named none that can be. */
  requestedTemplate?: number | null;
  /** Writing here saves a template, so it needs the templates grant like any template. */
  canWrite: boolean;
  onBack: () => void;
  onSaved: (broadcastId: number) => void;
}

/** Headless state and mutation orchestration for creating or editing a broadcast draft. */
export function useBroadcastEditor({
  broadcast,
  requestedTemplate,
  canWrite,
  onBack,
  onSaved,
}: UseBroadcastEditorOptions) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const mailboxes = useMailboxes(organizationId);
  const templates = useMailTemplates(organizationId, 'standard');
  const lists = useMailContactLists(organizationId);
  const save = useSaveMailBroadcast(organizationId);
  const saveTemplate = useSaveMailTemplate(organizationId);
  const send = useSendMailBroadcast(organizationId);
  const remove = useDeleteMailBroadcast(organizationId);

  const [name, setName] = useState(broadcast?.name ?? '');
  const [mode, setMode] = useState<BroadcastContentMode>(
    broadcast === null && canWrite && requestedTemplate === undefined ? 'write' : 'template'
  );
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  // The template this editor created for written content; later saves replace it.
  const [ownTemplateId, setOwnTemplateId] = useState<number | null>(null);
  const [chosenMailboxId, setMailboxId] = useState<number | null>(broadcast?.mailbox_id ?? null);
  const [chosenTemplateId, setTemplateId] = useState<number | null>(
    broadcast?.template_id ?? requestedTemplate ?? null
  );
  const [chosenListId, setListId] = useState<number | null>(broadcast?.list_id ?? null);
  const [label, setLabel] = useState(broadcast?.unsubscribe_label ?? '');
  const [variables, setVariables] = useState<Record<string, string>>(broadcast?.variables ?? {});
  const [testPercent, setTestPercent] = useState(broadcast?.test_percent ?? 0);
  const [testWait, setTestWait] = useState(
    broadcast?.test_wait_minutes || MAIL_BROADCAST_TEST_WAIT_DEFAULT_MINUTES
  );
  const [fromDomain, setFromDomain] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<number | null>(broadcast?.id ?? null);
  const [dirty, setDirty] = useState(false);
  const [errorKey, setErrorKey] = useState<EditorErrorKey | null>(null);
  const [confirm, setConfirm] = useState<EditorConfirmKind>(null);
  const [scheduleAt, setScheduleAt] = useState(defaultScheduleValue);
  const zone = useMemo(() => viewerTimeZone(), []);

  const leaveGuard = useLeaveGuard(dirty, () => setConfirm('discard'));

  // Senders are picked by domain first: the shared domain and every domain the organization uses.
  // A broadcast needs `send` on its sender mailbox.
  const senderMailboxes = (mailboxes.data ?? []).filter(mailbox => mailbox.access.send);
  // A new broadcast starts on the only sender, template, or list when there is just one to pick.
  const sole = (items: readonly { id: number }[] | undefined) =>
    broadcast === null && items?.length === 1 ? items[0]!.id : null;
  const mailboxId = chosenMailboxId ?? sole(senderMailboxes);
  // The address may name a template deleted since, or one of another team. The list can be an
  // earlier copy without a template saved just now, so it decides only once it is up to date.
  const templateGone =
    requestedTemplate !== undefined &&
    chosenTemplateId === requestedTemplate &&
    (requestedTemplate === null ||
      (templates.data !== undefined &&
        !templates.isFetching &&
        !templates.data.some(template => template.id === requestedTemplate)));
  const templateId = templateGone
    ? null
    : (chosenTemplateId ?? (requestedTemplate === undefined ? sole(templates.data) : null));
  const listId = chosenListId ?? sole(lists.data);
  const selectedTemplate = useMailTemplate(organizationId, templateId);
  const senderDomains = [...new Set(senderMailboxes.map(mailbox => domainOf(mailbox.address)))];
  const currentDomain =
    fromDomain ??
    senderMailboxes.find(mailbox => mailbox.id === mailboxId)?.address.split('@')[1] ??
    senderDomains[0] ??
    null;
  // A stored draft can have a sender the member may read but not send from.
  const canSend =
    mailboxes.data === undefined ||
    chosenMailboxId === null ||
    senderMailboxes.some(mailbox => mailbox.id === chosenMailboxId);
  const missingMailbox = !mailboxes.isPending && senderMailboxes.length === 0;
  const missingList = !lists.isPending && (lists.data?.length ?? 0) === 0;
  const ready =
    senderMailboxes.length > 0 &&
    canSend &&
    (lists.data?.length ?? 0) > 0 &&
    (mode === 'write' || (templates.data?.length ?? 0) > 0);
  const loading = mailboxes.isPending || templates.isPending || lists.isPending;
  const pending = save.isPending || saveTemplate.isPending || send.isPending || remove.isPending;
  const chosenTemplate = templateId !== null ? (selectedTemplate.data ?? null) : null;
  const bodyHtml = useMemo(() => broadcastBodyHtml(body), [body]);
  // Written content previews like a template, so the preview pane serves both modes.
  const writtenPreview: Pick<
    MailTemplate,
    'subject' | 'html_body' | 'text_body' | 'sample_variables'
  > | null =
    subject.trim() !== '' || body.trim() !== ''
      ? { subject, html_body: bodyHtml, text_body: body, sample_variables: {} }
      : null;
  const activeTemplate = mode === 'template' ? chosenTemplate : null;
  const previewSource = mode === 'template' ? chosenTemplate : writtenPreview;
  // The name is optional: it falls back to the subject, or to the chosen template's name.
  const effectiveName = (
    name.trim() ||
    (mode === 'write'
      ? subject.trim()
      : (templates.data?.find(template => template.id === templateId)?.name ?? ''))
  ).slice(0, MAIL_BROADCAST_NAME_MAX_LENGTH);

  const change =
    <T>(setter: (value: T) => void) =>
    (value: T) => {
      setErrorKey(null);
      setDirty(true);
      setter(value);
    };

  const requestBack = () => {
    if (dirty) {
      setConfirm('discard');
      return;
    }
    onBack();
  };

  // Only values for variables the chosen template uses, and only filled ones, are saved.
  const templateNames = new Set(
    activeTemplate?.variables ??
      templates.data?.find(template => template.id === templateId)?.variables ??
      []
  );
  const sharedValues = Object.fromEntries(
    Object.entries(variables).filter(
      ([variableName, value]) => templateNames.has(variableName) && value !== ''
    )
  );

  const hasValidDraftFields = (): boolean =>
    effectiveName !== '' &&
    mailboxId !== null &&
    listId !== null &&
    (mode === 'template' ? templateId !== null : subject.trim() !== '' && body.trim() !== '');

  /** The template to send: the chosen one, or written content saved as a template. */
  const ensureTemplate = async (): Promise<number> => {
    if (mode === 'template') return templateId!;
    const base = `${effectiveName.slice(0, MAIL_TEMPLATE_NAME_MAX_LENGTH - 30)} \u00b7 ${stamp(new Date())}`;
    const input = { subject, text: body, html: bodyHtml };
    const store = (templateName: string) =>
      saveTemplate.mutateAsync({
        input: { ...input, name: templateName },
        ...(ownTemplateId === null ? {} : { templateId: ownTemplateId }),
      });
    let stored;
    try {
      stored = await store(base);
    } catch (failure) {
      // Two drafts named alike in the same minute: add a short suffix once.
      if (resolveMailboxErrorKey(failure) !== 'errors.templateNameTaken') throw failure;
      stored = await store(`${base} ${Math.random().toString(36).slice(2, 6)}`);
    }
    setOwnTemplateId(stored.id);
    return stored.id;
  };

  const draftInput = (template: number): MailBroadcastInput => ({
    name: effectiveName,
    mailbox_id: mailboxId!,
    template_id: template,
    list_id: listId!,
    unsubscribe_label: label,
    test_percent: testPercent,
    test_wait_minutes: testWait,
    variables: mode === 'template' ? sharedValues : {},
  });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!hasValidDraftFields()) {
      setErrorKey('errors.broadcastInvalid');
      return;
    }
    try {
      const template = await ensureTemplate();
      const stored = await save.mutateAsync({
        input: draftInput(template),
        ...(savedId === null ? {} : { broadcastId: savedId }),
      });
      toast.success(t(savedId === null ? 'broadcasts.created' : 'broadcasts.saved'));
      setSavedId(stored.id);
      setDirty(false);
      onSaved(stored.id);
    } catch (failure) {
      setErrorKey(resolveMailboxErrorKey(failure));
    }
  };

  const requestSend = () => {
    setErrorKey(null);
    if (!hasValidDraftFields()) {
      setErrorKey('errors.broadcastInvalid');
      return;
    }
    setConfirm('send');
  };

  const requestSchedule = () => {
    setErrorKey(null);
    if (!hasValidDraftFields()) {
      setErrorKey('errors.broadcastInvalid');
      return;
    }
    const problem = scheduleProblem(scheduleAt);
    if (problem) {
      setErrorKey(problem);
      return;
    }
    setConfirm('schedule');
  };

  const start = async (scheduled: boolean) => {
    if (scheduled) {
      const problem = scheduleProblem(scheduleAt);
      if (problem) {
        setConfirm(null);
        setErrorKey(problem);
        return;
      }
    }
    let sending = false;
    try {
      let targetId = savedId;
      if (targetId === null || dirty) {
        if (!hasValidDraftFields()) {
          setConfirm(null);
          setErrorKey('errors.broadcastInvalid');
          return;
        }
        const template = await ensureTemplate();
        const stored = await save.mutateAsync({
          input: draftInput(template),
          ...(targetId === null ? {} : { broadcastId: targetId }),
        });
        targetId = stored.id;
        setSavedId(stored.id);
        setDirty(false);
      }
      sending = true;
      await send.mutateAsync({
        broadcastId: targetId,
        input: scheduled ? { scheduled_at: new Date(scheduleAt).toISOString() } : {},
      });
      toast.success(t(scheduled ? 'broadcasts.scheduled' : 'broadcasts.started'));
      setConfirm(null);
      onSaved(targetId);
    } catch (failure) {
      setConfirm(null);
      const key = resolveMailboxErrorKey(failure);
      // A scheduled send's only own field is scheduled_at, so BROADCAST_INVALID there names the
      // date (for example when the viewer's clock is behind), not the draft.
      setErrorKey(
        scheduled && sending && key === 'errors.broadcastInvalid'
          ? 'broadcasts.scheduleTooFar'
          : key
      );
    }
  };

  const confirmDelete = async () => {
    if (savedId === null) return;
    try {
      await remove.mutateAsync(savedId);
      toast.success(t('broadcasts.deleted'));
      setConfirm(null);
      onBack();
    } catch (failure) {
      setConfirm(null);
      toast.error(t(resolveMailboxErrorKey(failure)));
    }
  };

  const selectDomain = (next: string) => {
    change(setFromDomain)(next);
    // Keep the sender only when it is on the chosen domain.
    const current = senderMailboxes.find(mailbox => mailbox.id === mailboxId);
    if (!current || domainOf(current.address) !== next) setMailboxId(null);
  };

  return {
    leave: leaveGuard.leave,
    stay: leaveGuard.stay,
    name,
    setName: change(setName),
    effectiveName,
    mode,
    setMode: change(setMode),
    subject,
    setSubject: change(setSubject),
    body,
    setBody: change(setBody),
    previewSource,
    canSend,
    templateGone,
    missingMailbox,
    missingList,
    mailboxId,
    setMailboxId: change(setMailboxId),
    templateId,
    setTemplateId: change(setTemplateId),
    listId,
    setListId: change(setListId),
    label,
    setLabel: change(setLabel),
    variables,
    setVariable: (variableName: string, value: string) =>
      change(setVariables)({ ...variables, [variableName]: value }),
    testPercent,
    setTestPercent: change(setTestPercent),
    testWait,
    setTestWait: change(setTestWait),
    selectDomain,
    savedId,
    dirty,
    errorKey,
    confirm,
    setConfirm,
    scheduleAt,
    setScheduleAt: (value: string) => {
      setErrorKey(null);
      setScheduleAt(value);
    },
    zone,
    senderMailboxes,
    senderDomains,
    currentDomain,
    templates: templates.data ?? [],
    lists: lists.data ?? [],
    activeTemplate,
    ready,
    loading,
    pending,
    saving: save.isPending || saveTemplate.isPending,
    sending: send.isPending,
    removing: remove.isPending,
    requestBack,
    submit,
    requestSend,
    requestSchedule,
    start,
    confirmDelete,
  };
}
