'use client';

import { QueryClientContext } from '@tanstack/react-query';
import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';

import { AuthStoreContext } from '@/features/auth/store/auth-store';
import { AttachmentReminder } from '@/features/mailbox/components/attachment-reminder-dialog';
import { ComposeActionBar, ComposeRewrite } from '@/features/mailbox/components/compose-action-bar';
import {
  ComposeAttachButton,
  ComposeAttachmentsSection,
  ComposeDropOverlay,
  encodeComposeAttachments,
  useComposeAttachmentsInput,
  withUploadProgress,
} from '@/features/mailbox/components/compose-attachments-section';
import { ComposeContentFields } from '@/features/mailbox/components/compose-content-fields';
import {
  type StoredComposeDraft,
  composeDraftFilesKept,
  composeDraftKey,
  draftToKeep,
  readComposeDraft,
  readComposeDraftFiles,
  rememberSavedDraft,
  writeComposeDraft,
  writeComposeDraftFiles,
} from '@/features/mailbox/components/compose-draft-store';
import { splitOwnText, type ComposeDraft } from '@/features/mailbox/components/compose-drafts';
import { ComposeErrorAlert } from '@/features/mailbox/components/compose-error-alert';
import { ComposeFromRow, type ComposeSender } from '@/features/mailbox/components/compose-from-row';
import { ComposeInlineShell } from '@/features/mailbox/components/compose-inline-shell';
import { ComposeRecipientFields } from '@/features/mailbox/components/compose-recipient-fields';
import {
  ComposeWindowShell,
  type ComposeWindowMode,
} from '@/features/mailbox/components/compose-window-shell';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { useDateTimeFormat } from '@/features/mailbox/components/mail-shared';
import { useSendMailMessage } from '@/features/mailbox/hooks/use-mailbox';
import { useChosenMemberFeatures } from '@/features/mailbox/hooks/use-mail-organization';
import { useKeepComposeDraft } from '@/features/mailbox/hooks/use-keep-compose-draft';
import { useMailTemplates } from '@/features/mailbox/hooks/use-mail-templates';
import {
  normalizeMailMessage,
  normalizeRecipientLists,
  splitRecipients,
} from '@/features/mailbox/schemas';
import type { MailAttachment, SendMailMessageInput } from '@/features/mailbox/types';
import { mentionsAttachment } from '@/features/mailbox/utils/attachment-reminder';
import {
  invalidRecipients,
  noBadRecipients,
  type BadRecipients,
} from '@/features/mailbox/utils/bad-recipients';
import { composeShortcut } from '@/features/mailbox/utils/compose-shortcut';
import {
  isStoredSendFailure,
  resolveMailboxErrorKey,
  type MailboxErrorKey,
} from '@/features/mailbox/utils/mailbox-error';
import { useComposeDraftFiles } from '@/features/mailbox/hooks/use-compose-draft-files';
import { useComposerEscape, useReturnFocus } from '@/features/mailbox/hooks/use-composer-focus';
import { useComposeSignature } from '@/features/mailbox/hooks/use-compose-signature';
import { useDeleteMailDraft, useSaveMailDraft } from '@/features/mailbox/hooks/use-mail-drafts';
import {
  flushPendingSend,
  markReopenedCompose,
  scheduleUndoableSend,
  takeReopenedCompose,
  undoSendDelayMs,
  type ReopenedCompose,
} from '@/features/mailbox/components/undo-send';
import {
  collectCorrespondents,
  matchCorrespondents,
} from '@/features/mailbox/utils/recipient-suggestions';
import { useT } from '@/i18n';
import { cn } from '@/utils';

export type {
  ComposeMode,
  ComposeDraft,
  QuotedReplyCopy,
  ForwardDraftCopy,
} from '@/features/mailbox/components/compose-drafts';
export {
  emptyDraft,
  replyDraft,
  quotedReplyDraft,
  replyAllRecipients,
  replyAllDraft,
  forwardDraft,
} from '@/features/mailbox/components/compose-drafts';

export function ComposeDialog({
  mailbox,
  fromOptions,
  inline = false,
  draft,
  onClose,
  onStored,
  onReopen,
}: {
  /** The sending mailbox, or the initial choice when `fromOptions` lets the user pick. */
  mailbox: ComposeSender;
  /** When given, the dialog shows a From picker over these mailboxes. */
  fromOptions?: readonly ComposeSender[];
  inline?: boolean;
  draft: ComposeDraft;
  onClose: () => void;
  /** The sent folder has a new entry: a delivered message, or one stored as failed. */
  onStored?: () => void;
  /**
   * Opens this composer again on the same draft. Given, Send closes the composer and waits a few
   * seconds with Undo before sending; Undo or a failed send reopens it as written.
   */
  onReopen?: () => void;
}) {
  const t = useT('mailbox');
  const formatDateTime = useDateTimeFormat();
  const organizationId = useMailOrganizationId();
  const queryClient = useContext(QueryClientContext);
  // Who to suggest as recipients: people in mail this tab already loaded, read once on open.
  const [correspondents] = useState(() =>
    queryClient
      ? collectCorrespondents(queryClient, organizationId, [
          mailbox.address,
          ...(fromOptions ?? []).map(option => option.address),
        ])
      : []
  );
  const suggest = (query: string, taken: readonly string[]) =>
    matchCorrespondents(correspondents, query, taken);
  // A draft kept when the dialog last closed takes the place of the starting text.
  // Drafts belong to the signed-in user; the composer reads them once as it opens.
  const userId = useContext(AuthStoreContext)?.getState().user?.id ?? 'anonymous';
  // A saved draft this browser still keeps as its new message (with its files) continues there.
  const [draftKey] = useState(() => {
    const own = composeDraftKey(userId, organizationId, draft);
    if (draft.savedId === undefined) return own;
    const fresh = composeDraftKey(userId, organizationId, { ...draft, savedId: undefined });
    return readComposeDraft(fresh)?.savedId === draft.savedId ? fresh : own;
  });
  // A send of this draft still waiting to be undone goes now, and this composer starts afresh.
  const [flushed] = useState(() => flushPendingSend(draftKey));
  const [restored] = useState(() => takeReopenedCompose(draftKey));
  const [fromId, setFromId] = useState(() => {
    const id = restored?.fromId;
    return id !== undefined && (fromOptions?.some(option => option.id === id) ?? id === mailbox.id)
      ? id
      : mailbox.id;
  });
  const from = fromOptions?.find(option => option.id === fromId) ?? mailbox;
  const send = useSendMailMessage(organizationId, from.id);
  // Replies and forwards quote an existing message, so they are always written by hand.
  const isReplyOrForward = draft.reply || draft.mode === 'reply' || draft.mode === 'forward';
  // Writing from a template needs the templates grant; without it the picker stays hidden.
  const canUseTemplates = useChosenMemberFeatures()?.templates ?? false;
  const templates = useMailTemplates(
    isReplyOrForward || !canUseTemplates ? 0 : organizationId,
    'standard'
  );
  // New messages are also kept by the API as drafts, so they show in the list on every device.
  const saveDraft = useSaveMailDraft(organizationId);
  const removeDraft = useDeleteMailDraft(organizationId).mutateAsync;
  /** A sent message is no longer a draft. */
  const forgetSaved = () => {
    const id = knownSavedId;
    if (id !== undefined) void removeDraft(id).catch(() => undefined);
  };
  const [templateId, setTemplateId] = useState<number | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const template = templates.data?.find(candidate => candidate.id === templateId) ?? null;
  const [kept] = useState(() => restored?.draft ?? (flushed ? null : readComposeDraft(draftKey)));
  const knownSavedId = draft.savedId ?? kept?.savedId;
  // A draft opened from the list starts from the API's text, which another device may have changed,
  // unless this browser holds a close the API never took (made offline); this browser's copy still
  // lends it its files.
  const keptText = draft.savedId !== undefined && !restored && !kept?.pending ? null : kept;
  const [to, setTo] = useState(keptText?.to ?? draft.to);
  const [cc, setCc] = useState(keptText?.cc ?? draft.cc ?? '');
  const [bcc, setBcc] = useState((keptText ? keptText.bcc : draft.bcc) ?? '');
  const [ccOpen, setCcOpen] = useState(false);
  const [bccOpen, setBccOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [subject, setSubject] = useState(keptText?.subject ?? draft.subject);
  const [body, setBody] = useState(keptText?.body ?? draft.body ?? '');
  const signed = useComposeSignature({
    organizationId,
    mailboxId: from.id,
    enabled: !isReplyOrForward && !kept && !draft.body,
    body,
    setBody,
  });
  // A body holding only the signature is as untouched as an empty one.
  const startingDraft = useMemo(
    () => (signed?.block ? { ...draft, body: signed.block } : draft),
    [draft, signed]
  );
  // What is written is kept as it changes, so leaving the page any way (the global sidebar, the
  // browser's back button, a reload) keeps the draft as closing the dialog does. Sending clears it.
  const sentRef = useRef(false);
  const { files, setFiles, lostFiles, setLostFiles, restoringFiles } = useComposeDraftFiles(
    draftKey,
    () => (restored ? restored.files : flushed ? [] : readComposeDraftFiles(draftKey)),
    kept?.attachments
  );
  // Until they are attached again, the names of lost files stay with the draft as a reminder.
  const attachments = files.length > 0 ? files.map(file => file.name) : lostFiles;
  const written = () => ({
    to,
    cc,
    ...(bcc === '' ? {} : { bcc }),
    subject,
    body,
    ...(attachments.length > 0 ? { attachments } : {}),
  });
  useKeepComposeDraft({
    draftKey,
    startingDraft,
    to,
    cc,
    bcc,
    subject,
    body,
    files,
    lostFiles,
    savedId: knownSavedId,
    restoringFiles,
    sentRef,
  });
  // The forwarded message's files, carried along unless removed; read only when sending.
  const [carried, setCarried] = useState<readonly MailAttachment[]>(
    () => draft.forwarded?.attachments ?? []
  );
  const [errorKey, setErrorKey] = useState<MailboxErrorKey | null>(() =>
    restored?.failure === undefined ? null : resolveMailboxErrorKey(restored.failure)
  );
  const toInput = useRef<HTMLTextAreaElement>(null);
  const ccInput = useRef<HTMLTextAreaElement>(null);
  const bccInput = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [windowMode, setWindowMode] = useState<ComposeWindowMode>('docked');
  const titleId = useId();
  const descriptionId = useId();
  const formatId = useId();
  // Addresses a recipient field holds that are not plain email addresses, shown on that field.
  const [bad, setBad] = useState<BadRecipients>(noBadRecipients);
  // The send held back because the text speaks of an attachment and there is none.
  const [heldSend, setHeldSend] = useState<{ scheduledAt?: string } | null>(null);

  const returnFocus = useReturnFocus(!inline);

  // Focus the To field as the composer opens (both inline and floating docked).
  useEffect(() => {
    toInput.current?.focus();
  }, [inline]);

  const closeComposer = () => {
    onClose();
    returnFocus();
  };

  /**
   * Names every address of To, Cc, and Bcc that is not a plain email address on its own field and
   * focuses the first such field; false when there is one.
   */
  const checkRecipients = (): boolean => {
    const found = {
      to: invalidRecipients(to),
      cc: invalidRecipients(cc),
      bcc: invalidRecipients(bcc),
    };
    setBad(found);
    const first = found.to.length ? toInput : found.cc.length ? ccInput : bccInput;
    if (found.to.length + found.cc.length + found.bcc.length === 0) return true;
    first.current?.focus();
    return false;
  };
  const { filesTooMany, filesTooLarge, isDragOver, addFiles, formAttachmentProps } =
    useComposeAttachmentsInput({
      files,
      carried,
      disabled: send.isPending,
      setFiles,
      setLostFiles,
      onClearError: () => setErrorKey(null),
      onInvalidAttachments: () => setErrorKey('errors.attachmentsInvalid'),
    });

  const progressLabel = (percent: number) => t('compose.sendingProgress', { percent });
  const encodeAttachments = () =>
    encodeComposeAttachments({ organizationId, forwarded: draft.forwarded, carried, files });

  /**
   * A refused send. When the session ended, what is written is kept as this browser's draft, so
   * signing in again and coming back (see `ComposeErrorAlert`) opens it once more.
   */
  const failed = (failure: unknown) => {
    const key = resolveMailboxErrorKey(failure);
    setErrorKey(key);
    if (key === 'errors.sessionEnded') {
      writeComposeDraft(draftKey, draftToKeep(written(), startingDraft));
    }
    if (isStoredSendFailure(failure)) {
      // The parent may close the composer for its sent folder; the toast still tells the writer.
      toast.error(t(key));
      onStored?.();
    }
  };

  const completeSent = (
    stored: { queued_reason?: string | null; scheduled_at?: string | null },
    scheduledAt?: string
  ) => {
    const targetIso = stored.scheduled_at ?? scheduledAt;
    if (targetIso || stored.queued_reason === 'scheduled') {
      toast.success(
        t('compose.scheduleSend.scheduled', {
          time: formatDateTime.format(new Date(targetIso ?? Date.now())),
        })
      );
    } else {
      toast.success(t(stored.queued_reason === 'send_limit' ? 'messages.queued' : 'messages.sent'));
    }
    sentRef.current = true;
    forgetSaved();
    writeComposeDraft(draftKey, null);
    writeComposeDraftFiles(draftKey, null);
    onStored?.();
    closeComposer();
  };

  const submitTemplate = async (scheduledAt?: string) => {
    if (!template || !checkRecipients()) return;
    const recipients = normalizeRecipientLists(
      splitRecipients(to),
      splitRecipients(cc),
      splitRecipients(bcc)
    );
    if (!recipients) {
      setErrorKey('errors.messageInvalid');
      return;
    }
    if (filesTooMany || filesTooLarge || files.some(file => file.size === 0)) {
      setErrorKey('errors.attachmentsInvalid');
      return;
    }
    const variables = Object.fromEntries(
      template.variables
        .map(name => [name, (values[name] ?? '').trim()] as const)
        .filter(([, value]) => value !== '')
    );
    try {
      const attachments = await encodeAttachments();
      const stored = await send.mutateAsync({
        to: recipients.to,
        ...(recipients.cc.length > 0 ? { cc: recipients.cc } : {}),
        ...(recipients.bcc.length > 0 ? { bcc: recipients.bcc } : {}),
        template: { id: template.id, variables },
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(scheduledAt ? { scheduled_at: scheduledAt } : {}),
      });
      completeSent(stored, scheduledAt);
    } catch (failure) {
      failed(failure);
    }
  };

  /**
   * Closes the composer and sends after `delayMs` unless Undo is chosen. What is written is held
   * in memory, so Undo or a failure reopens the composer as it was even where the browser keeps
   * no draft; the stored draft stays until the send succeeds, for a reload. `onStored` is not
   * called: by then the page may show another message or composer.
   */
  const sendLater = (input: SendMailMessageInput, delayMs: number, reopen: () => void) => {
    const sender = from.id;
    const mutate = send.mutateAsync;
    const snapshot = { draft: written(), files: [...files] };
    const reopenWith = (state: Omit<ReopenedCompose, 'draft' | 'files'>) => {
      markReopenedCompose(draftKey, { ...snapshot, ...state });
      reopen();
    };
    closeComposer();
    scheduleUndoableSend(draftKey, {
      delayMs,
      sending: t('compose.sending'),
      undoLabel: t('compose.undo'),
      undo: () => reopenWith({ fromId: sender }),
      run: () => {
        const stored = JSON.stringify(readComposeDraft(draftKey));
        return withUploadProgress(input, progressLabel, mutate).then(
          result => {
            toast.success(
              t(result.queued_reason === 'send_limit' ? 'messages.queued' : 'messages.sent')
            );
            forgetSaved();
            // A composer opened meanwhile may have kept a draft of its own; that one stays.
            if (JSON.stringify(readComposeDraft(draftKey)) === stored) {
              writeComposeDraft(draftKey, null);
              writeComposeDraftFiles(draftKey, null);
            }
          },
          (failure: unknown) => {
            toast.error(t('compose.notSent'), {
              action: {
                label: t('compose.openDraft'),
                onClick: () => reopenWith({ fromId: sender, failure }),
              },
            });
          }
        );
      },
    });
  };

  /** The text speaks of an attachment while the message carries none. */
  const attachmentForgotten = () =>
    files.length === 0 &&
    carried.length === 0 &&
    mentionsAttachment(subject === draft.subject ? '' : subject, body, [
      draft.body ?? '',
      signed?.block ?? '',
    ]);

  const submitForm = async (scheduledAt?: string, withoutFiles = false) => {
    setErrorKey(null);
    if (template) {
      await submitTemplate(scheduledAt);
      return;
    }
    if (!checkRecipients()) return;
    const normalized = normalizeMailMessage({
      to: splitRecipients(to),
      cc: splitRecipients(cc),
      bcc: splitRecipients(bcc),
      subject,
      text: body,
      in_reply_to: draft.inReplyTo,
    });
    if (!normalized) {
      setErrorKey('errors.messageInvalid');
      return;
    }
    if (filesTooMany || filesTooLarge || files.some(file => file.size === 0)) {
      setErrorKey('errors.attachmentsInvalid');
      return;
    }
    if (!withoutFiles && attachmentForgotten()) {
      setHeldSend({ scheduledAt });
      return;
    }
    try {
      const attachments = await encodeAttachments();
      const input: SendMailMessageInput = {
        to: normalized.to,
        ...(normalized.cc.length > 0 ? { cc: normalized.cc } : {}),
        ...(normalized.bcc.length > 0 ? { bcc: normalized.bcc } : {}),
        subject: normalized.subject,
        text: normalized.text,
        ...(normalized.in_reply_to === '' ? {} : { in_reply_to: normalized.in_reply_to }),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(scheduledAt ? { scheduled_at: scheduledAt } : {}),
      };
      const delayMs = undoSendDelayMs();
      if (!scheduledAt && onReopen && delayMs > 0 && !isReplyOrForward) {
        sendLater(input, delayMs, onReopen);
        return;
      }
      const stored = await withUploadProgress(input, progressLabel, send.mutateAsync);
      completeSent(stored, scheduledAt);
    } catch (failure) {
      // The dialog stays open so the failure cannot be missed or mistaken for a delivery.
      failed(failure);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await submitForm();
  };

  const selectTemplate = (nextTemplateId: number | null) => {
    setErrorKey(null);
    setValues({});
    setTemplateId(nextTemplateId);
  };

  // AI rewrites only what the writer wrote, never the signature or the message quoted below it.
  const ownTextEnd = {
    forwardedHeader: t('compose.forwardedHeader'),
    signature: signed?.block ?? '',
  };

  /** Shows the Cc or Bcc field and starts writing in it. */
  const openField = (field: 'cc' | 'bcc') => {
    flushSync(() => (field === 'cc' ? setCcOpen : setBccOpen)(true));
    (field === 'cc' ? ccInput : bccInput).current?.focus();
  };

  const handleFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (send.isPending) return;
    const action = composeShortcut(event.nativeEvent);
    if (!action) return;
    event.preventDefault();
    if (action === 'send') void submitForm();
    else openField(action);
  };

  /**
   * Saves a closed new message as a draft of the API too. The browser copy remembers the saved
   * id, so closing again updates that draft rather than adding another one.
   */
  const keepOnServer = (keep: StoredComposeDraft, sayKept: () => void) => {
    saveDraft
      .mutateAsync({
        input: {
          mailbox_id: from.id,
          to: keep.to,
          cc: keep.cc,
          ...(keep.bcc ? { bcc: keep.bcc } : {}),
          subject: keep.subject,
          body: keep.body,
          in_reply_to: draft.inReplyTo,
        },
        id: knownSavedId ?? null,
      })
      .then(
        saved => {
          rememberSavedDraft(draftKey, keep, saved.id);
          sayKept();
        },
        () => toast.error(t('drafts.saveFailed'))
      );
  };

  /**
   * Closing never asks: what was written is kept as this browser's draft and the dialog says so.
   * Nothing written, or only the starting text, keeps no draft.
   */
  const dismiss = () => {
    if (send.isPending) return;
    const found = draftToKeep(written(), startingDraft);
    const known = knownSavedId;
    const keep = found && known !== undefined ? { ...found, savedId: known } : found;
    writeComposeDraft(draftKey, keep && !isReplyOrForward ? { ...keep, pending: true } : keep);
    const blank =
      files.length === 0 &&
      lostFiles.length === 0 &&
      [to, cc, bcc, subject, body].every(value => value.trim() === '');
    // Clearing a saved draft and closing it discards it everywhere.
    if (blank && !isReplyOrForward) forgetSaved();
    // Files still being read back after a reload stay where this browser kept them.
    if (!restoringFiles || files.length > 0) writeComposeDraftFiles(draftKey, files);
    // The toast says whether attached files outlive this page: the API keeps none of them.
    const filesKept = files.length > 0 ? composeDraftFilesKept(draftKey) : null;
    const sayKept = () => {
      if (!filesKept) {
        toast.success(t('compose.draftSaved'));
        return;
      }
      void filesKept.then(stored =>
        toast.success(
          t(stored ? 'compose.draftSavedWithStoredFiles' : 'compose.draftSavedWithFiles')
        )
      );
    };
    // A new message says it is saved once the API has it; a refusal says it stays in this browser.
    if (keep && !isReplyOrForward) keepOnServer(keep, sayKept);
    else if (keep) sayKept();
    closeComposer();
  };

  /**
   * Throws the message away: this browser's draft and files, and the saved draft. While the toast
   * shows, Undo opens the composer again as it was; only after that is the saved draft deleted.
   */
  const discard = () => {
    if (send.isPending) return;
    const anything = draftToKeep(written(), startingDraft) !== null;
    const snapshot: ReopenedCompose = {
      fromId: from.id,
      draft: { ...written(), ...(knownSavedId !== undefined && { savedId: knownSavedId }) },
      files: [...files],
    };
    sentRef.current = true;
    writeComposeDraft(draftKey, null);
    writeComposeDraftFiles(draftKey, null);
    closeComposer();
    if (!anything && knownSavedId === undefined) return;
    const undo = () => {
      if (onReopen) {
        markReopenedCompose(draftKey, snapshot);
        onReopen();
        return;
      }
      // Nothing can open the composer from here; the next one on this draft finds it again.
      writeComposeDraft(draftKey, snapshot.draft);
      writeComposeDraftFiles(draftKey, snapshot.files);
    };
    if (knownSavedId === undefined) {
      toast(t('compose.discarded'), { action: { label: t('compose.undo'), onClick: undo } });
      return;
    }
    scheduleUndoableSend(draftKey, {
      delayMs: undoSendDelayMs(),
      sending: t('compose.discarded'),
      undoLabel: t('compose.undo'),
      undo,
      run: forgetSaved,
    });
  };

  useComposerEscape({
    enabled: !inline && windowMode !== 'minimized',
    expanded: windowMode === 'expanded',
    dialogRef,
    onDismiss: dismiss,
  });

  const titleKey =
    draft.mode === 'forward'
      ? 'compose.forwardTitle'
      : draft.reply
        ? 'compose.replyTitle'
        : 'compose.title';
  const defaultTitle = t(titleKey);
  const displayTitle = subject.trim() || defaultTitle;
  const descriptionCopy = fromOptions
    ? t('compose.descriptionPick')
    : t('compose.description', { address: from.address });
  const isMinimized = !inline && windowMode === 'minimized';

  const form = (
    // Keep the form mounted across docked/minimized/expanded so draft state and files stay intact.
    <form
      onSubmit={submit}
      onKeyDown={handleFormKeyDown}
      {...formAttachmentProps}
      className={cn('relative flex min-h-0 flex-1 flex-col', isMinimized && 'hidden')}
    >
      {isDragOver ? <ComposeDropOverlay /> : null}
      {inline ? null : (
        <p id={descriptionId} className="sr-only">
          {descriptionCopy}
        </p>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <ComposeFromRow
          from={from}
          options={fromOptions}
          disabled={send.isPending}
          onChange={setFromId}
        />
        <ComposeRecipientFields
          toRef={toInput}
          ccRef={ccInput}
          bccRef={bccInput}
          to={to}
          cc={cc}
          bcc={bcc}
          badTo={bad.to}
          badCc={bad.cc}
          badBcc={bad.bcc}
          ccOpen={ccOpen}
          bccOpen={bccOpen}
          onOpenCc={() => openField('cc')}
          onOpenBcc={() => openField('bcc')}
          disabled={send.isPending}
          suggest={suggest}
          onChangeTo={next => {
            setBad(current => ({ ...current, to: [] }));
            setTo(next);
          }}
          onChangeCc={next => {
            setBad(current => ({ ...current, cc: [] }));
            setCc(next);
            // Clearing the field keeps it in place while it is being edited.
            setCcOpen(true);
          }}
          onChangeBcc={next => {
            setBad(current => ({ ...current, bcc: [] }));
            setBcc(next);
            setBccOpen(true);
          }}
        />
        <ComposeContentFields
          template={template}
          values={values}
          subject={subject}
          body={body}
          formatOpen={formatOpen}
          formatId={formatId}
          disabled={send.isPending}
          onClearTemplate={() => selectTemplate(null)}
          onChangeValue={(name, value) => setValues(current => ({ ...current, [name]: value }))}
          onChangeSubject={setSubject}
          onChangeBody={setBody}
        />
      </div>
      <ComposeAttachmentsSection
        files={files}
        carried={carried}
        lostFiles={lostFiles}
        restoringFiles={restoringFiles}
        overLimit={filesTooMany || filesTooLarge}
        disabled={send.isPending}
        onRemoveCarried={attachmentId =>
          setCarried(current => current.filter(file => file.id !== attachmentId))
        }
        onRemoveFile={index =>
          setFiles(current => current.filter((_, position) => position !== index))
        }
      />
      {errorKey ? <ComposeErrorAlert errorKey={errorKey} mode={draft.mode} /> : null}
      <ComposeActionBar
        sending={send.isPending}
        format={
          template
            ? null
            : {
                open: formatOpen,
                controls: formatId,
                onToggle: () => setFormatOpen(current => !current),
              }
        }
        attach={<ComposeAttachButton disabled={send.isPending} onAddFiles={addFiles} />}
        rewrite={
          queryClient && !template ? (
            <ComposeRewrite
              organizationId={organizationId}
              mailboxId={from.id}
              text={splitOwnText(body, ownTextEnd).own}
              disabled={send.isPending}
              onRewritten={next =>
                setBody(current => next + splitOwnText(current, ownTextEnd).rest)
              }
            />
          ) : null
        }
        templates={isReplyOrForward ? [] : (templates.data ?? [])}
        templateId={templateId}
        onSchedule={iso => void submitForm(iso)}
        onSelectTemplate={selectTemplate}
        onDiscard={discard}
      />
    </form>
  );
  // Outside the form, whose keys would otherwise act on the message behind the question.
  const attachmentReminder = (
    <AttachmentReminder
      open={heldSend !== null}
      onSend={() => {
        const held = heldSend;
        setHeldSend(null);
        void submitForm(held?.scheduledAt, true);
      }}
      onBack={() => setHeldSend(null)}
    />
  );
  if (inline)
    return (
      <ComposeInlineShell title={defaultTitle} closeDisabled={send.isPending} onDismiss={dismiss}>
        {form}
        {attachmentReminder}
      </ComposeInlineShell>
    );
  return (
    <>
      <ComposeWindowShell
        dialogRef={dialogRef}
        windowMode={windowMode}
        onWindowModeChange={setWindowMode}
        titleId={titleId}
        descriptionId={descriptionId}
        accessibleTitle={defaultTitle}
        displayTitle={displayTitle}
        closeDisabled={send.isPending}
        onDismiss={dismiss}
      >
        {form}
      </ComposeWindowShell>
      {attachmentReminder}
    </>
  );
}
