'use client';

import { Plus, Upload } from 'lucide-react';

import {
  MailOrganizationBoundary,
  MailPageHeader,
  OrganizationLostState,
} from '@/features/mailbox/components/mail-organization';
import { Button } from '@/components/ui/button';
import { useMailOrganization } from '@/features/mailbox/hooks/use-mail-organization';
import { isOrganizationLost } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

import { ContactDialog } from './contacts/contact-dialog';
import { ContactsTable } from './contacts/contacts-table';
import { ContactsToolbar } from './contacts/contacts-toolbar';
import { ImportDialog } from './contacts/import-dialog';
import { ListsPanel, SelectedListActions } from './contacts/lists-panel';
import { useContactsWorkspace } from './contacts/use-contacts-workspace';

/**
 * Contacts console: the organization's contacts with search and filters, lists on the side, a
 * contact editor, and CSV import with a per-row report.
 */
export function MailContacts() {
  const t = useT('mailbox');
  const scope = useMailOrganization();
  return (
    <div className="flex flex-col gap-6">
      {scope.status === 'ready' ? null : (
        <MailPageHeader title={t('contacts.title')} description={t('contacts.description')} />
      )}
      <MailOrganizationBoundary scope={scope}>
        {() => <ContactsWorkspace />}
      </MailOrganizationBoundary>
    </div>
  );
}

function ContactsWorkspace() {
  const t = useT('mailbox');
  const {
    lists,
    allLists,
    selectedList,
    listId,
    query,
    status,
    contacts,
    editing,
    importing,
    hasSearchOrStatus,
    hasDeferredSearchOrStatus,
    isFilteredEmpty,
    setPage,
    setEditing,
    setImporting,
    clearFilters,
    selectList,
    updateQuery,
    updateStatus,
  } = useContactsWorkspace();

  if (contacts.error && isOrganizationLost(contacts.error)) return <OrganizationLostState />;

  return (
    <div className="flex flex-col gap-6">
      <MailPageHeader title={t('contacts.title')} description={t('contacts.description')}>
        <Button
          type="button"
          variant="outline"
          icon={<Upload className="size-4" aria-hidden="true" />}
          onClick={() => setImporting(true)}
        >
          {t('contacts.import')}
        </Button>
        <Button
          type="button"
          icon={<Plus className="size-4" aria-hidden="true" />}
          onClick={() => setEditing('new')}
        >
          {t('contacts.add')}
        </Button>
      </MailPageHeader>
      <div className="grid gap-7 lg:grid-cols-[200px_minmax(0,1fr)]">
        <ListsPanel
          lists={allLists}
          loading={lists.isPending}
          selectedId={listId}
          onSelect={selectList}
        />
        <section className="min-w-0 space-y-4">
          <ContactsToolbar
            query={query}
            status={status}
            showClearFilters={hasSearchOrStatus && !isFilteredEmpty}
            onQuery={updateQuery}
            onStatus={updateStatus}
            onClearFilters={clearFilters}
          />
          {selectedList ? (
            <SelectedListActions
              key={selectedList.id}
              list={selectedList}
              onDeleted={() => selectList(undefined)}
            />
          ) : null}
          <ContactsTable
            query={contacts}
            lists={allLists}
            selectedListId={listId}
            filtered={hasDeferredSearchOrStatus}
            onClearFilters={clearFilters}
            onEdit={contact => setEditing(contact)}
            onAdd={() => setEditing('new')}
            onPage={setPage}
          />
        </section>
      </div>
      {editing ? (
        <ContactDialog
          contact={editing === 'new' ? null : editing}
          lists={allLists}
          defaultListId={listId}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {importing ? (
        <ImportDialog lists={allLists} defaultListId={listId} onClose={() => setImporting(false)} />
      ) : null}
    </div>
  );
}
