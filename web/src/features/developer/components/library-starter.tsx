'use client';

import { useEffect, useMemo, useState } from 'react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { starterDraft } from '@/features/developer/utils/library-starter';
import { readDraft, type Draft } from '@/features/developer/utils/transactional-draft';
import { ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { useLibraryContent } from '@/features/mailbox/components/templates/use-library-content';
import type { MailTemplateSummary } from '@/features/mailbox/types';
import { templateCatalog } from '@/features/mailbox/utils/template-gallery/catalog';
import {
  defaultBrand,
  readTemplateBrand,
} from '@/features/mailbox/utils/template-gallery/template-brand';
import { locales, useT } from '@/i18n';

/**
 * Turns the library template the address names into a draft for the dialog. A template already
 * being written is never replaced without asking.
 */
export function LibraryStarter({
  organization,
  slug,
  language,
  existing,
  onStart,
  onKeep,
}: {
  organization: { id: number; name: string };
  slug: string;
  language: string | null;
  existing: readonly MailTemplateSummary[];
  onStart: (draft: Draft) => void;
  /** Goes on with the template already being written. */
  onKeep: () => void;
}) {
  const t = useT('developer');
  const tm = useT('mailbox');
  const { content, failed, retry } = useLibraryContent();
  const [unfinished] = useState(() => readDraft(organization.id) !== null);
  const entry = templateCatalog.find(item => item.slug === slug && item.kind === 'transactional');
  const draft = useMemo(() => {
    if (!content || !entry) return null;
    const locale = locales.find(item => item === language) ?? 'en-US';
    const brand = readTemplateBrand(organization.id) ?? defaultBrand(organization.name);
    return starterDraft(entry, content[locale][entry.slug], brand, existing);
  }, [content, entry, existing, language, organization.id, organization.name]);

  useEffect(() => {
    if (draft && !unfinished) onStart(draft);
    // The draft is handed over once; the tab then drops this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, unfinished]);

  if (!entry) {
    return (
      <Alert>
        <AlertDescription>{tm('templates.gallery.unknown')}</AlertDescription>
      </Alert>
    );
  }
  if (failed) {
    return (
      <ErrorAlert
        message={tm('templates.gallery.loadFailed')}
        retryLabel={tm('templates.gallery.tryAgain')}
        onRetry={retry}
      />
    );
  }
  if (!draft || !unfinished) return null;
  return (
    <Dialog open onOpenChange={open => !open && onKeep()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{t('starter.title')}</DialogTitle>
          <DialogDescription>{t('starter.description', { name: draft.name })}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onKeep}>
            {t('starter.keep')}
          </Button>
          <Button type="button" variant="destructive" onClick={() => onStart(draft)}>
            {t('starter.replace')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
