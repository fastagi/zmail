'use client';

import { useEffect, useState } from 'react';

import {
  MailOrganizationBoundary,
  MailPageHeader,
} from '@/features/mailbox/components/mail-organization';
import {
  LoadedTemplateEditor,
  TemplateEditor,
} from '@/features/mailbox/components/templates/template-editor';
import { TemplateList } from '@/features/mailbox/components/templates/template-list';
import type { LibraryStart } from '@/features/mailbox/components/templates/template-draft';
import { TemplateGallery } from '@/features/mailbox/components/templates/template-gallery';
import { useLibraryParams } from '@/features/mailbox/components/templates/use-library-params';
import {
  useMailOrganization,
  type MailOrganization,
} from '@/features/mailbox/hooks/use-mail-organization';
import { useMailTemplates } from '@/features/mailbox/hooks/use-mail-templates';
import {
  readTemplateBrand,
  type TemplateBrand,
} from '@/features/mailbox/utils/template-gallery/template-brand';
import { useT } from '@/i18n';

/**
 * Templates console: a list of the organization's templates, the library of built-in ones, and an
 * editor with sample values, a live preview, and test sends. The preview renders in the browser with the same rules
 * as the API; saving is checked again by the API.
 */
export function MailTemplates() {
  const t = useT('mailbox');
  const scope = useMailOrganization();
  return (
    <div className="flex flex-col gap-6">
      {scope.status === 'ready' ? null : (
        <MailPageHeader title={t('templates.title')} description={t('templates.description')} />
      )}
      <MailOrganizationBoundary scope={scope}>
        {organization => <TemplateWorkspace organization={organization} />}
      </MailOrganizationBoundary>
    </div>
  );
}

type Editing =
  | { kind: 'list' }
  | { kind: 'new'; start: LibraryStart | null }
  | { kind: 'edit'; templateId: number };

function TemplateWorkspace({ organization }: { organization: MailOrganization }) {
  const [editing, setEditing] = useState<Editing>({ kind: 'list' });
  // Held here so a brand the browser could not keep still lasts until the page closes.
  const [brand, setBrand] = useState<TemplateBrand | null>(() =>
    readTemplateBrand(organization.id)
  );
  const library = useLibraryParams();
  // The library names a new template around those the team already has.
  useMailTemplates(organization.id, 'standard');
  const back = () => setEditing({ kind: 'list' });

  // Back from the editor can land on the library: what was being edited was given up there.
  useEffect(() => {
    if (library.open) setEditing({ kind: 'list' });
  }, [library.open]);

  if (library.open) {
    return (
      <TemplateGallery
        organization={organization}
        brand={brand}
        params={library}
        onBrandChange={setBrand}
        onUse={start => {
          setEditing({ kind: 'new', start });
          library.closeLibrary('replace');
        }}
      />
    );
  }
  if (editing.kind === 'new') {
    return (
      <TemplateEditor
        template={null}
        start={editing.start}
        organization={organization}
        onBack={back}
      />
    );
  }
  if (editing.kind === 'edit') {
    return (
      <LoadedTemplateEditor
        templateId={editing.templateId}
        organization={organization}
        onBack={back}
      />
    );
  }
  return (
    <TemplateList
      onBrowse={library.openLibrary}
      onCreate={() => setEditing({ kind: 'new', start: null })}
      onOpen={templateId => setEditing({ kind: 'edit', templateId })}
    />
  );
}
