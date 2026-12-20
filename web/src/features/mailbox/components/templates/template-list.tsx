'use client';

import { useState, type ReactNode } from 'react';
import { FileText, LayoutTemplate, Plus, Search } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  MailPageHeader,
  OrganizationLostState,
  useMailOrganizationId,
} from '@/features/mailbox/components/mail-organization';
import {
  EmptyState,
  ErrorAlert,
  useDateTimeFormat,
} from '@/features/mailbox/components/mail-shared';
import { useMailTemplates } from '@/features/mailbox/hooks/use-mail-templates';
import { isOrganizationLost, resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

export function TemplateList({
  onBrowse,
  onCreate,
  onOpen,
}: {
  onBrowse: () => void;
  onCreate: () => void;
  onOpen: (templateId: number) => void;
}) {
  const t = useT('mailbox');
  const templates = useMailTemplates(useMailOrganizationId(), 'standard');
  const formatter = useDateTimeFormat();
  const [query, setQuery] = useState('');

  const browse = (
    <Button type="button" icon={<LayoutTemplate className="size-4" />} onClick={onBrowse}>
      {t('templates.browse')}
    </Button>
  );

  // The empty state carries the actions itself, so the page never shows them twice.
  const header = (action: ReactNode) => (
    <MailPageHeader title={t('templates.title')} description={t('templates.description')}>
      {action}
    </MailPageHeader>
  );

  if (templates.isPending) {
    return (
      <>
        {header(null)}
        <Skeleton className="h-48 w-full" aria-hidden="true" />
      </>
    );
  }
  if (templates.error) {
    if (isOrganizationLost(templates.error)) return <OrganizationLostState />;
    return (
      <>
        {header(null)}
        <ErrorAlert
          message={t(resolveMailboxErrorKey(templates.error))}
          retryLabel={t('actions.retry')}
          onRetry={() => void templates.refetch()}
        />
      </>
    );
  }
  if (templates.data.length === 0) {
    return (
      <>
        {header(null)}
        <EmptyState
          icon={<FileText className="size-5" />}
          title={t('templates.emptyTitle')}
          description={t('templates.emptyDescription')}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button type="button" variant="outline" onClick={onCreate}>
                {t('templates.startBlank')}
              </Button>
              {browse}
            </div>
          }
        />
      </>
    );
  }

  const needle = query.trim().toLowerCase();
  const shown = templates.data.filter(
    template =>
      needle === '' ||
      template.name.toLowerCase().includes(needle) ||
      template.subject.toLowerCase().includes(needle)
  );

  return (
    <>
      {header(
        <>
          <Button
            type="button"
            variant="outline"
            icon={<Plus className="size-4" />}
            onClick={onCreate}
          >
            {t('templates.new')}
          </Button>
          {browse}
        </>
      )}
      <div className="relative sm:max-w-80">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-muted"
          aria-hidden="true"
        />
        <Input
          type="search"
          value={query}
          className="pl-9"
          aria-label={t('templates.search')}
          placeholder={t('templates.search')}
          onChange={event => setQuery(event.target.value)}
        />
      </div>
      {shown.length === 0 ? (
        <p role="status" className="py-8 text-center text-sm text-text-muted">
          {t('templates.noMatch')}
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map(template => (
            <li key={template.id} className="min-w-0">
              <button
                type="button"
                aria-label={t('templates.edit', { name: template.name })}
                className="flex h-full w-full flex-col overflow-hidden rounded-2xl border border-divider text-left transition-colors hover:bg-row-hover focus-ring"
                onClick={() => onOpen(template.id)}
              >
                <span className="flex min-h-28 w-full flex-1 items-center bg-well px-5 py-4">
                  <span className="line-clamp-3 text-sm font-medium break-words text-text-main">
                    {template.subject}
                  </span>
                </span>
                <span className="block w-full space-y-1.5 px-4 py-3">
                  <span className="block truncate text-sm font-medium text-text-main">
                    {template.name}
                  </span>
                  <span className="block text-xs text-text-muted">
                    {t('templates.updatedAt', {
                      time: formatter.format(new Date(template.updated_at)),
                    })}
                  </span>
                  {template.variables.length > 0 ? (
                    <span className="flex flex-wrap gap-1">
                      {template.variables.map(name => (
                        <Badge key={name} variant="secondary" className="font-mono">
                          {name}
                        </Badge>
                      ))}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
