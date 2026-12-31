'use client';

import { QueryClientContext } from '@tanstack/react-query';
import {
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { X } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AuthStoreContext } from '@/features/auth/store/auth-store';
import { ComposeActionBar, ComposeRewrite } from '@/features/mailbox/components/compose-action-bar';
import {
  ComposeAttachButton,
  ComposeAttachmentsSection,
  ComposeDropOverlay,
  createUploadProgressToast,
  encodeComposeAttachments,
  sendNeedsUploadProgress,
  useComposeAttachmentsInput,
} from '@/features/mailbox/components/compose-attachments-section';
import { ComposeContentFields } from '@/features/mailbox/components/compose-content-fields';
import {
  type StoredComposeDraft,
  composeDraftFilesKept,
  composeDraftKey,
  draftToKeep,
  loadComposeDraftFiles,
  readComposeDraft,
  readComposeDraftFiles,
  writeComposeDraft,
  writeComposeDraftFiles,
} from '@/features/mailbox/components/compose-draft-store';
import { splitOwnText, type ComposeDraft } from '@/features/mailbox/components/compose-drafts';
import { ComposeErrorAlert } from '@/features/mailbox/components/compose-error-alert';
import { ComposeRecipientFields } from '@/features/mailbox/components/compose-recipient-fields';
import { ComposeRow } from '@/features/mailbox/components/compose-row';
import { ConfirmDialog } from '@/features/mailbox/components/confirm-dialog';
import {
  ComposeWindowShell,
  type ComposeWindowMode,
} from '@/features/mailbox/components/compose-window-shell';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { useDateTimeFormat } from '@/features/mailbox/components/mail-shared';
import { useSendMailMessage } from '@/features/mailbox/hooks/use-mailbox';
import { useChosenMemberFeatures } from '@/features/mailbox/hooks/use-mail-organization';
import { useMailTemplates } from '@/features/mailbox/hooks/use-mail-templates';
import {
  normalizeMailMessage,
  normalizeRecipient,
  normalizeRecipientLists,
  splitRecipients,
} from '@/features/mailbox/schemas';
import type { MailAttachment, Mailbox, SendMailMessageInput } from '@/features/mailbox/types';
import { mentionsAttachment } from '@/features/mailbox/utils/attachment-reminder';
import {
  isStoredSendFailure,
  resolveMailboxErrorKey,
  type MailboxErrorKey,
} from '@/features/mailbox/utils/mailbox-error';
import { useMailSignature } from '@/features/mailbox/hooks/use-mail-signature';
import { useDeleteMailDraft, useSaveMailDraft } from '@/features/mailbox/hooks/use-mail-drafts';
import {
  flushPendingSend,
  markReopenedCompose,
  scheduleUndoableSend,
  takeReopenedCompose,
  undoSendDelayMs,
  type ReopenedCompose,
} from '@/features/mailbox/components/undo-send';
import { mailSignatureBlock } from '@/features/mailbox/signature-schemas';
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

type Sender = Pick<Mailbox, 'id' | 'address'>;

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
  mailbox: Sender;
  /** When given, the dialog shows a From picker over these mailboxes. */
  fromOptions?: readonly Sender[];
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
  // A new message starts with the writer's signature for the sending mailbox; choosing another
  // mailbox swaps it while the signature is still the last thing written.
  const startsBlank = !isReplyOrForward && !kept && !draft.body;
  const signature = useMailSignature(organizationId, from.id, startsBlank);
  const [signed, setSigned] = useState<{ mailboxId: number; block: string } | null>(null);
  if (
    startsBlank &&
    signature.data &&
    signature.data.mailbox_id === from.id &&
    signed?.mailboxId !== from.id
  ) {
    const block = mailSignatureBlock(signature.data.body);
    const previous = signed?.block ?? '';
    if (body.endsWith(previous)) {
      setSigned({ mailboxId: from.id, block });
      setBody(body.slice(0, body.length - previous.length) + block);
    } else {
      // Written past or edited, the signature is the writer's text now: it is neither swapped nor
      // added a second time when they come back to a mailbox.
      setSigned({ mailboxId: from.id, block: previous });
    }
  }
  // A body holding only the signature is as untouched as an empty one.
  const startingDraft = useMemo(
    () => (signed?.block ? { ...draft, body: signed.block } : draft),
    [draft, signed]
  );
  // What is written is kept as it changes, so leaving the page any way (the global sidebar, the
  // browser's back button, a reload) keeps the draft as closing the dialog does. Sending clears it.
  const sentRef = useRef(false);
  const [keptFiles] = useState<readonly File[]>(() =>
    restored ? restored.files : flushed ? [] : readComposeDraftFiles(draftKey)
  );
  const [files, setFiles] = useState<File[]>(() => [...keptFiles]);
  // Files named by a draft kept before a reload, which this page no longer holds.
  const [lostFiles, setLostFiles] = useState(() =>
    keptFiles.length > 0 ? [] : (kept?.attachments ?? [])
  );
  // After a reload the files come back from where this browser kept them; until that read ends,
  // they are neither reported lost nor forgotten.
  const [restoringFiles, setRestoringFiles] = useState(() => lostFiles.length > 0);
  useEffect(() => {
    if (!restoringFiles) return;
    let live = true;
    void loadComposeDraftFiles(draftKey).then(found => {
      if (!live) return;
      setRestoringFiles(false);
      if (found.length === 0) return;
      // Files attached meanwhile already settled the draft.
      setFiles(current => (current.length > 0 ? current : found));
      setLostFiles([]);
    });
    return () => {
      live = false;
    };
  }, [draftKey, restoringFiles]);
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
  useEffect(() => {
    if (sentRef.current) return;
    const keep = draftToKeep(
      {
        to,
        cc,
        ...(bcc === '' ? {} : { bcc }),
        subject,
        body,
        ...(files.length > 0
          ? { attachments: files.map(file => file.name) }
          : lostFiles.length > 0
            ? { attachments: lostFiles }
            : {}),
      },
      startingDraft
    );
    const pending = readComposeDraft(draftKey)?.pending;
    writeComposeDraft(
      draftKey,
      keep && {
        ...keep,
        ...(knownSavedId !== undefined && { savedId: knownSavedId }),
        ...(pending && { pending }),
      }
    );
    // Files still being read back are not forgotten in the meantime.
    if (!restoringFiles || files.length > 0) writeComposeDraftFiles(draftKey, files);
  }, [
    draftKey,
    startingDraft,
    to,
    cc,
    bcc,
    subject,
    body,
    files,
    lostFiles,
    knownSavedId,
    restoringFiles,
  ]);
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
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [windowMode, setWindowMode] = useState<ComposeWindowMode>('docked');
  const titleId = useId();
  const descriptionId = useId();
  const formatId = useId();
  // Addresses a recipient field holds that are not plain email addresses, shown on that field.
  const [badTo, setBadTo] = useState<string[]>([]);
  const [badCc, setBadCc] = useState<string[]>([]);
  const [badBcc, setBadBcc] = useState<string[]>([]);
  // The send held back because the text speaks of an attachment and there is none.
  const [heldSend, setHeldSend] = useState<{ scheduledAt?: string } | null>(null);

  // Remember the trigger element before moving focus into To so closing restores focus to it.
  useLayoutEffect(() => {
    if (inline) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) {
      previousFocusRef.current = active;
    }
  }, [inline]);

  // Focus the To field as the composer opens (both inline and floating docked).
  useEffect(() => {
    toInput.current?.focus();
  }, [inline]);

  const closeComposer = () => {
    onClose();
    if (!inline && previousFocusRef.current?.isConnected) {
      previousFocusRef.current.focus();
    }
  };

  /**
   * Names every address of To, Cc, and Bcc that is not a plain email address on its own field and
   * focuses the first such field; false when there is one.
   */
  const checkRecipients = (): boolean => {
    const invalid = (value: string) =>
      splitRecipients(value).filter(address => normalizeRecipient(address) === null);
    const toInvalid = invalid(to);
    const ccInvalid = invalid(cc);
    const bccInvalid = invalid(bcc);
    setBadTo(toInvalid);
    setBadCc(ccInvalid);
    setBadBcc(bccInvalid);
    if (toInvalid.length > 0) toInput.current?.focus();
    else if (ccInvalid.length > 0) ccInput.current?.focus();
    else if (bccInvalid.length > 0) bccInput.current?.focus();
    return toInvalid.length + ccInvalid.length + bccInvalid.length === 0;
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
        // A large send uploads in the background after the composer closed: show how far it is.
        const progress = sendNeedsUploadProgress(input.attachments)
          ? createUploadProgressToast(percent => t('compose.sendingProgress', { percent }))
          : null;
        return mutate({ ...input, onUploadProgress: progress?.report }).then(
          result => {
            progress?.done();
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
            progress?.done();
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
      const progress = sendNeedsUploadProgress(input.attachments)
        ? createUploadProgressToast(percent => t('compose.sendingProgress', { percent }))
        : null;
      const stored = await send
        .mutateAsync({ ...input, onUploadProgress: progress?.report })
        .finally(() => progress?.done());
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

  /** Shows the Cc field and starts writing in it. */
  const openCc = () => {
    flushSync(() => setCcOpen(true));
    ccInput.current?.focus();
  };

  /** Shows the Bcc field and starts writing in it. */
  const openBcc = () => {
    flushSync(() => setBccOpen(true));
    bccInput.current?.focus();
  };

  const handleFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (
      event.key === 'Enter' &&
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.nativeEvent.isComposing &&
      !send.isPending
    ) {
      event.preventDefault();
      void submitForm();
      return;
    }
    // As in Gmail: Ctrl/⌘ Shift C opens Cc and Ctrl/⌘ Shift B opens Bcc.
    if (
      (event.metaKey || event.ctrlKey) &&
      event.shiftKey &&
      !event.altKey &&
      !event.nativeEvent.isComposing &&
      !send.isPending
    ) {
      const key = event.key.toLowerCase();
      if (key !== 'c' && key !== 'b') return;
      event.preventDefault();
      if (key === 'c') openCc();
      else openBcc();
    }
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
          const current = readComposeDraft(draftKey);
          const textOf = (value: StoredComposeDraft | null) =>
            JSON.stringify({ ...value, savedId: undefined, pending: undefined });
          if (textOf(current) === textOf(keep)) {
            writeComposeDraft(draftKey, { ...keep, savedId: saved.id });
          }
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

  const handleEscape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    const target = event.target;
    const insideComposer =
      target instanceof Node && dialogRef.current !== null && dialogRef.current.contains(target);
    const onDocument = target === document.body || target === document || target === window;
    if (windowMode === 'expanded' || insideComposer || onDocument) {
      event.preventDefault();
      dismiss();
    }
  });

  useEffect(() => {
    if (inline || windowMode === 'minimized') return;
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [inline, windowMode]);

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
        {fromOptions && fromOptions.length > 1 ? (
          <ComposeRow label={t('compose.from')} htmlFor="mail-compose-from">
            <Select
              value={String(from.id)}
              disabled={send.isPending}
              onValueChange={value => setFromId(Number(value))}
            >
              <SelectTrigger
                id="mail-compose-from"
                variant="ghost"
                className="-ml-2 max-w-full px-2 data-[size=default]:h-10"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {fromOptions.map(option => (
                  <SelectItem key={option.id} value={String(option.id)}>
                    {option.address}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ComposeRow>
        ) : (
          <ComposeRow label={t('compose.from')}>
            <p className="truncate py-2.5 text-base leading-5 text-text-main md:text-[13.5px]">
              {from.address}
            </p>
          </ComposeRow>
        )}
        <ComposeRecipientFields
          toRef={toInput}
          ccRef={ccInput}
          bccRef={bccInput}
          to={to}
          cc={cc}
          bcc={bcc}
          badTo={badTo}
          badCc={badCc}
          badBcc={badBcc}
          ccOpen={ccOpen}
          bccOpen={bccOpen}
          onOpenCc={openCc}
          onOpenBcc={openBcc}
          disabled={send.isPending}
          suggest={suggest}
          onChangeTo={next => {
            setBadTo([]);
            setTo(next);
          }}
          onChangeCc={next => {
            setBadCc([]);
            setCc(next);
            // Clearing the field keeps it in place while it is being edited.
            setCcOpen(true);
          }}
          onChangeBcc={next => {
            setBadBcc([]);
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
    <ConfirmDialog
      open={heldSend !== null}
      title={t('compose.attachmentReminder.title')}
      description={t('compose.attachmentReminder.description')}
      confirmLabel={t('compose.attachmentReminder.send')}
      confirmVariant="default"
      cancelLabel={t('compose.attachmentReminder.back')}
      pending={false}
      onConfirm={() => {
        const held = heldSend;
        setHeldSend(null);
        void submitForm(held?.scheduledAt, true);
      }}
      onCancel={() => setHeldSend(null)}
    />
  );
  if (inline)
    return (
      <section
        aria-label={defaultTitle}
        className="mx-auto flex h-full min-h-[min(36rem,calc(100dvh-8rem))] w-full max-w-3xl flex-col bg-bg-surface"
      >
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border-main py-2 pr-2 pl-4">
          <h1 className="truncate text-xl font-medium tracking-[-0.03em]">{defaultTitle}</h1>
          <Button
            type="button"
            size="sm"
            isIcon
            variant="ghost"
            className="max-sm:size-10"
            disabled={send.isPending}
            aria-label={t('actions.close')}
            icon={<X className="size-4" aria-hidden="true" />}
            onClick={dismiss}
          />
        </header>
        {form}
        {attachmentReminder}
      </section>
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
