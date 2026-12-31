'use client';

import { useId } from 'react';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import type { MailShortcut } from '@/features/mailbox/hooks/use-mail-shortcuts';
import { useT } from '@/i18n';

type ShortcutRow = readonly [MailShortcut, readonly string[]];

/** Every shortcut with its key caps, grouped by what it is for. */
const groups = [
  [
    'read',
    [
      ['next', ['J', '↓']],
      ['previous', ['K', '↑']],
      ['open', ['↵']],
      ['escape', ['Esc']],
    ],
  ],
  [
    'organize',
    [
      ['archive', ['E']],
      ['trash', ['#']],
      ['star', ['S']],
      ['markUnread', ['⇧U']],
      ['select', ['X']],
      ['triage', ['⇧F']],
    ],
  ],
  [
    'write',
    [
      ['compose', ['C']],
      ['reply', ['R']],
      ['replyAll', ['A']],
      ['forward', ['F']],
    ],
  ],
  [
    'go',
    [
      ['goInbox', ['G I']],
      ['goSnoozed', ['G B']],
      ['goSent', ['G T']],
      ['goArchive', ['G A']],
      ['goDrafts', ['G D']],
    ],
  ],
  [
    'tools',
    [
      ['search', ['/']],
      ['palette', ['⌘K', 'Ctrl K']],
      ['copilot', ['⌘J', 'Ctrl J']],
      ['help', ['?']],
    ],
  ],
] as const satisfies readonly (readonly [string, readonly ShortcutRow[]])[];

/** The keys of the unified inbox (§11.7), opened by `?` and the sidebar's Shortcuts link. */
export function ShortcutHelpDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const t = useT('mailbox');
  const baseId = useId();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" closeLabel={t('actions.close')} onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{t('inbox.shortcuts.title')}</DialogTitle>
          <DialogDescription>{t('inbox.shortcuts.description')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="gap-x-10 sm:columns-2">
            {groups.map(([group, rows]) => (
              <section
                key={group}
                aria-labelledby={`${baseId}-${group}`}
                className="break-inside-avoid pb-5"
              >
                <h3
                  id={`${baseId}-${group}`}
                  className="label-mono border-b border-border-main pb-1.5 text-text-muted"
                >
                  {t(`inbox.shortcuts.groups.${group}`)}
                </h3>
                <dl className="divide-y divide-dashed divide-border-main text-[13px]">
                  {rows.map(([shortcut, keys]) => (
                    <div key={shortcut} className="flex items-center justify-between gap-4 py-1.5">
                      <dt className="text-text-main">{t(`inbox.shortcuts.${shortcut}`)}</dt>
                      <dd className="flex shrink-0 items-center gap-1.5 text-xs text-text-muted">
                        {keys.map((key, index) => (
                          <span key={key} className="flex items-center gap-1.5">
                            {index > 0 ? t('inbox.shortcuts.or') : null}
                            <Kbd>{key}</Kbd>
                          </span>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
