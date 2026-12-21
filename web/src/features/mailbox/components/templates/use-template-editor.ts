'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import {
  draftFromLibrary,
  draftOf,
  inputOf,
  sameDraft,
  validDraft,
  withDesign,
  type Draft,
  type LibraryStart,
} from '@/features/mailbox/components/templates/template-draft';
import { useLeaveGuard } from '@/features/mailbox/hooks/use-leave-guard';
import { useMailboxes } from '@/features/mailbox/hooks/use-mailbox';
import { useMailTemplates, useSaveMailTemplate } from '@/features/mailbox/hooks/use-mail-templates';
import { MAIL_TEMPLATE_NAME_MAX_LENGTH } from '@/features/mailbox/schemas';
import type { MailTemplate } from '@/features/mailbox/types';
import {
  resolveMailboxErrorKey,
  type MailboxErrorKey,
} from '@/features/mailbox/utils/mailbox-error';
import { emptyDesign, type TemplateDesign } from '@/features/mailbox/utils/template-design';
import { apiExample } from '@/features/mailbox/utils/template-gallery/api-example';
import { freeTemplateName } from '@/features/mailbox/utils/template-gallery/apply-brand';
import { renderTemplate, templateVariables } from '@/features/mailbox/utils/template-render';
import { useT } from '@/i18n';

/** Saving has two answers of its own, which say what to do about a name and the team's limit. */
export type TemplateEditorErrorKey =
  MailboxErrorKey | 'templates.nameSuggested' | 'templates.limitReached';

export function useTemplateEditor({
  template,
  start = null,
  onBack,
  onSaved,
}: {
  template: MailTemplate | null;
  /** A library template to start a new one from; the draft counts as unsaved work. */
  start?: LibraryStart | null;
  onBack: () => void;
  onSaved?: (templateId: number) => void;
}) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const mailboxes = useMailboxes(organizationId);
  const save = useSaveMailTemplate(organizationId);
  const templates = useMailTemplates(organizationId, 'standard');
  const takenNames = () => (templates.data ?? []).map(item => item.name);
  const [draft, setDraft] = useState<Draft>(() =>
    start ? draftFromLibrary(start, takenNames()) : draftOf(template)
  );
  const [saved, setSaved] = useState<Draft>(() => draftOf(template));
  const [savedId, setSavedId] = useState<number | null>(template?.id ?? null);
  const [errorKey, setErrorKey] = useState<TemplateEditorErrorKey | null>(null);
  const [testing, setTesting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [switching, setSwitching] = useState<'visual' | 'html' | null>(null);
  const [tab, setTab] = useState<'html' | 'text'>('html');
  const visual = draft.design !== null;
  const noMailboxes = mailboxes.isSuccess && (mailboxes.data?.length ?? 0) === 0;

  const source = { subject: draft.subject, html: draft.html, text: draft.text };
  const variables = useMemo(
    () => templateVariables({ subject: draft.subject, html: draft.html, text: draft.text }),
    [draft.subject, draft.html, draft.text]
  );
  const rendered = useMemo(
    () => renderTemplate(source, draft.samples),
    // The source fields and samples fully determine the render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft.subject, draft.html, draft.text, draft.samples]
  );
  const dirty = !sameDraft(draft, saved);

  const leaveGuard = useLeaveGuard(dirty, () => setDiscarding(true));

  const requestBack = () => {
    if (dirty) setDiscarding(true);
    else onBack();
  };

  const update = (change: Partial<Draft>) => {
    setErrorKey(null);
    setDraft(current => ({ ...current, ...change }));
  };

  const updateDesign = (design: TemplateDesign) => {
    setErrorKey(null);
    setDraft(current => withDesign(current, design));
  };

  /** Visual to HTML keeps the rendered HTML; HTML to visual starts a new design. */
  const switchTo = (mode: 'visual' | 'html') => {
    setSwitching(null);
    setErrorKey(null);
    setDraft(current =>
      mode === 'html' ? { ...current, design: null } : withDesign(current, emptyDesign())
    );
  };

  const requestMode = (mode: 'visual' | 'html') => {
    if ((mode === 'visual') === visual) return;
    const empty = draft.html.trim() === '' && draft.text.trim() === '';
    if (mode === 'visual' && empty) switchTo('visual');
    else setSwitching(mode);
  };

  const persist = async (): Promise<number | null> => {
    if (!validDraft(draft, variables)) {
      setErrorKey('errors.templateInvalid');
      return null;
    }
    try {
      const stored = await save.mutateAsync({
        input: inputOf(draft, variables),
        ...(savedId === null ? {} : { templateId: savedId }),
      });
      const next = draftOf(stored);
      setDraft(next);
      setSaved(next);
      toast.success(t(savedId === null ? 'templates.created' : 'templates.saved'));
      setSavedId(stored.id);
      onSaved?.(stored.id);
      return stored.id;
    } catch (failure) {
      const key = resolveMailboxErrorKey(failure);
      if (key === 'errors.templateNameTaken' && savedId === null) {
        // The list may not have the name yet, or it belongs to a developer template.
        const name = freeTemplateName(
          draft.name,
          [...takenNames(), draft.name],
          MAIL_TEMPLATE_NAME_MAX_LENGTH
        );
        setDraft(current => ({ ...current, name }));
        setErrorKey('templates.nameSuggested');
      } else {
        setErrorKey(key === 'errors.templateLimitReached' ? 'templates.limitReached' : key);
      }
      return null;
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await persist();
  };

  const openTest = async () => {
    setErrorKey(null);
    if (!noMailboxes && (savedId === null || dirty)) {
      const id = await persist();
      if (id === null) return;
    }
    setTesting(true);
  };

  const copyApiExample = async () => {
    if (savedId === null) return;
    const sender = (mailboxes.data ?? []).find(mailbox => mailbox.access.send);
    try {
      await navigator.clipboard.writeText(
        apiExample({
          from: sender?.address,
          templateId: savedId,
          variables: variables ?? [],
          samples: draft.samples,
        })
      );
      toast.success(t('templates.apiExampleCopied'));
    } catch {
      toast.error(t('templates.apiExampleCopyFailed'));
    }
  };

  return {
    copyApiExample,
    leave: leaveGuard.leave,
    stay: leaveGuard.stay,
    draft,
    saved,
    savedId,
    errorKey,
    testing,
    setTesting,
    deleting,
    setDeleting,
    discarding,
    setDiscarding,
    switching,
    setSwitching,
    tab,
    setTab,
    visual,
    variables,
    rendered,
    dirty,
    saving: save.isPending,
    requestBack,
    update,
    updateDesign,
    switchTo,
    requestMode,
    submit,
    openTest,
  };
}
