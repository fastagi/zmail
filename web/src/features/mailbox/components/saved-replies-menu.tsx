'use client';

import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BookText } from 'lucide-react';
import { useLocale } from 'next-intl';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useCurrentUser } from '@/features/auth/store/auth-store';
import { ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { useLibraryContent } from '@/features/mailbox/components/templates/use-library-content';
import { mailTemplateKeys, useMailTemplates } from '@/features/mailbox/hooks/use-mail-templates';
import { mailCampaignService } from '@/features/mailbox/services/mail-campaign-service';
import type { MailTemplateSummary } from '@/features/mailbox/types';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { emptyDesign, renderDesignText } from '@/features/mailbox/utils/template-design';
import { templateCatalog } from '@/features/mailbox/utils/template-gallery/catalog';
import {
  greetingName,
  insertReply,
  replyText,
  type ReplyText,
} from '@/features/mailbox/utils/template-gallery/reply-text';
import { readTemplateBrand } from '@/features/mailbox/utils/template-gallery/template-brand';
import type { TemplateEntry } from '@/features/mailbox/utils/template-gallery/types';
import { useOrganizations } from '@/features/organization/hooks/use-organizations';
import { effectiveMemberFeatures } from '@/features/organization/utils/member-features';
import { locales, useT } from '@/i18n';

const builtInReplies = templateCatalog.filter(entry => entry.uses.includes('reply'));

const itemClassName =
  'block w-full rounded-lg px-2.5 py-2 text-left text-[13px] text-text-main hover:bg-row-hover focus-ring max-sm:min-h-11';

/**
 * Built-in replies and the team's templates, put into the quick reply at the cursor. It loads when
 * first asked for and opens at once.
 */
export function SavedRepliesMenu({
  organizationId,
  senderName,
  textareaRef,
  disabled,
  onBodyChange,
}: {
  organizationId: number;
  /** Display name of the person being answered. */
  senderName: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean;
  /** The new text, with the details the inserted reply leaves to fill in. */
  onBodyChange: (body: string, hints: readonly string[]) => void;
}) {
  const t = useT('mailbox');
  const interfaceLocale = useLocale();
  const locale = locales.find(item => item === interfaceLocale) ?? 'en-US';
  const queryClient = useQueryClient();
  const user = useCurrentUser();
  const organization = useOrganizations().data?.items.find(item => item.id === organizationId);
  const personal = organization?.kind === 'personal';
  const teamTemplates =
    organization !== undefined &&
    !personal &&
    effectiveMemberFeatures(organization.role, organization.features).templates;
  // No request without the grant, which the API would refuse.
  const templates = useMailTemplates(teamTemplates ? organizationId : 0, 'standard');
  const { content, failed, retry } = useLibraryContent();
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const inserting = useRef(false);
  const toastId = useId();
  const headings = { builtIn: useId(), team: useId() };

  // Undo belongs to this box: once the reply is sent or closed there is nothing to undo.
  useEffect(() => () => void toast.dismiss(toastId), [toastId]);

  const matches = (...values: string[]) =>
    values.some(value => value.toLowerCase().includes(query.trim().toLowerCase()));
  const builtIn = content
    ? builtInReplies.filter(entry => {
        const { name, purpose } = content[locale][entry.slug];
        return matches(name, purpose);
      })
    : [];
  const saved = (templates.data ?? []).filter(item => matches(item.name, item.subject));

  const insert = (reply: ReplyText | null) => {
    // Gone when the member moved on while the template was loading.
    const box = textareaRef.current;
    if (!box) return;
    if (!reply || reply.text === '') {
      toast.error(t('templates.replies.noText'));
      return;
    }
    const before = box.value;
    const next = insertReply(before, reply.text, box.selectionEnd);
    inserting.current = true;
    flushSync(() => {
      setOpen(false);
      onBodyChange(next.body, reply.hints);
    });
    const hint = reply.hints[0];
    const at = hint ? next.body.indexOf(hint, next.start) : next.end;
    box.focus();
    box.setSelectionRange(at, hint ? at + hint.length : at);
    // Selecting does not scroll; bring the detail to fill in, or the cursor, near the middle.
    box.scrollTop = (box.scrollHeight * at) / next.body.length - box.clientHeight / 2;
    toast(t('templates.replies.inserted'), {
      id: toastId,
      action: {
        label: t('compose.undo'),
        onClick: () => {
          const now = textareaRef.current?.value;
          if (now === undefined) return;
          // Words written before or after the reply stay; a reply already edited goes as a whole.
          const untouched = now.indexOf(reply.text);
          onBodyChange(
            now === next.body || untouched < 0
              ? before
              : now.slice(0, untouched) + now.slice(untouched + reply.text.length),
            []
          );
        },
      },
    });
  };

  const insertBuiltIn = (entry: TemplateEntry) => {
    if (!content) return;
    const { blocks, prompts } = content[locale][entry.slug];
    const signature = personal
      ? (user?.name ?? '')
      : (readTemplateBrand(organizationId)?.name ?? organization?.name ?? '');
    insert(
      replyText(renderDesignText(emptyDesign([...blocks])), {
        firstName: greetingName(senderName),
        signature,
        prompts,
      })
    );
  };

  const insertTemplate = async (template: MailTemplateSummary) => {
    setOpen(false);
    setLoading(true);
    try {
      const stored = await queryClient.fetchQuery({
        queryKey: mailTemplateKeys.detail(organizationId, template.id),
        queryFn: () => mailCampaignService.template(organizationId, template.id),
        staleTime: 30_000,
      });
      insert(replyText(stored.text_body, { firstName: greetingName(senderName) }));
    } catch {
      toast.error(t('templates.replies.loadFailed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-[30px] px-2.5 text-[12.5px]"
          disabled={disabled || loading}
          loading={loading}
        >
          <BookText className="size-[13px]" aria-hidden="true" />
          <span>{t(loading ? 'templates.replies.loading' : 'templates.replies.title')}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        aria-label={t('templates.replies.title')}
        className="w-80 max-w-[calc(100vw-2rem)] p-2"
        onCloseAutoFocus={event => {
          // After an insert the cursor belongs in the reply, not on the button.
          if (inserting.current) event.preventDefault();
          inserting.current = false;
        }}
      >
        <Input
          type="search"
          value={query}
          aria-label={t('templates.replies.search')}
          placeholder={t('templates.replies.search')}
          onChange={event => setQuery(event.target.value)}
        />
        <div className="mt-2 max-h-72 space-y-3 overflow-y-auto p-0.5">
          <section aria-labelledby={headings.builtIn}>
            <h3 id={headings.builtIn} className="px-2.5 py-1 text-xs text-text-muted">
              {t('templates.replies.builtIn')}
            </h3>
            {failed ? (
              <ErrorAlert
                message={t('templates.gallery.loadFailed')}
                retryLabel={t('templates.gallery.tryAgain')}
                onRetry={retry}
              />
            ) : content && builtIn.length === 0 ? (
              <p className="px-2.5 py-1 text-xs text-text-muted">{t('templates.noMatch')}</p>
            ) : (
              <ul>
                {builtIn.map(entry => (
                  <li key={entry.slug}>
                    <button
                      type="button"
                      className={itemClassName}
                      onClick={() => insertBuiltIn(entry)}
                    >
                      {content?.[locale][entry.slug].name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {teamTemplates ? (
            <section aria-labelledby={headings.team}>
              <h3 id={headings.team} className="px-2.5 py-1 text-xs text-text-muted">
                {t('templates.replies.team')}
              </h3>
              {templates.error ? (
                <ErrorAlert
                  message={t(resolveMailboxErrorKey(templates.error))}
                  retryLabel={t('actions.retry')}
                  onRetry={() => void templates.refetch()}
                />
              ) : templates.data && saved.length === 0 ? (
                <p className="px-2.5 py-1 text-xs text-text-muted">
                  {t(templates.data.length === 0 ? 'templates.replies.empty' : 'templates.noMatch')}
                </p>
              ) : (
                <ul>
                  {saved.map(template => (
                    <li key={template.id}>
                      <button
                        type="button"
                        className={itemClassName}
                        onClick={() => void insertTemplate(template)}
                      >
                        {template.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Asks before a reply goes out with bracketed details still in it. */
export function UnfilledReplyDialog({
  items,
  textareaRef,
  onClose,
  onSend,
}: {
  /** Never empty, in the order they appear in the reply. */
  items: readonly string[];
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onClose: () => void;
  onSend: () => void;
}) {
  const t = useT('mailbox');
  const keep = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent
        size="sm"
        onOpenAutoFocus={event => {
          event.preventDefault();
          keep.current?.focus();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const box = textareaRef.current;
          const hint = items[0] ?? '';
          const at = box?.value.indexOf(hint) ?? -1;
          if (!box || at < 0) return;
          box.focus();
          box.setSelectionRange(at, at + hint.length);
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('templates.replies.unfilledTitle')}</DialogTitle>
          <DialogDescription>
            {t('templates.replies.unfilled', { items: items.join(' ') })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button ref={keep} type="button" variant="outline" onClick={onClose}>
            {t('templates.replies.keepEditing')}
          </Button>
          <Button type="button" onClick={onSend}>
            {t('templates.replies.sendAnyway')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
