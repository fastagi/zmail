'use client';

import { useMemo, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { PageNote } from '@/components/common/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { MailHtmlFrame } from '@/features/mailbox/components/mail-html-frame';
import { phoneFullScreen } from '@/features/mailbox/components/templates/brand-dialog';
import { usageKey } from '@/features/mailbox/components/templates/template-sketch';
import { renderDesignHtml } from '@/features/mailbox/utils/template-design';
import {
  applyBrand,
  darkPreviewSettings,
} from '@/features/mailbox/utils/template-gallery/apply-brand';
import type { TemplateBrand } from '@/features/mailbox/utils/template-gallery/template-brand';
import type {
  TemplateContent,
  TemplateEntry,
} from '@/features/mailbox/utils/template-gallery/types';
import { renderTemplate } from '@/features/mailbox/utils/template-render';
import { useT } from '@/i18n';
import { cn } from '@/utils';

type Device = 'desktop' | 'phone';

const deviceKey = {
  desktop: 'templates.gallery.desktop',
  phone: 'templates.gallery.phone',
} as const satisfies Record<Device, string>;

const darkSwitchId = 'template-dark-preview';

function startingDevice(): Device {
  return window.innerWidth < 640 ? 'phone' : 'desktop';
}

/** One library template in the team's brand, with what it needs and the way to use it. */
export function GalleryPreview({
  entry,
  content,
  brand,
  hasBrand,
  apiHref,
  previous,
  next,
  onMove,
  onUse,
  onEditBrand,
  onClose,
  onClosed,
}: {
  entry: TemplateEntry;
  content: TemplateContent;
  brand: TemplateBrand;
  hasBrand: boolean;
  /** Where a transactional template becomes one of the team's; null without the right to add it. */
  apiHref: string | null;
  previous: TemplateEntry | undefined;
  next: TemplateEntry | undefined;
  onMove: (entry: TemplateEntry) => void;
  onUse: () => void;
  onEditBrand: (button: HTMLElement) => void;
  onClose: () => void;
  onClosed: () => void;
}) {
  const t = useT('mailbox');
  const transactional = entry.kind === 'transactional';
  const [device, setDevice] = useState(startingDevice);
  const [dark, setDark] = useState(false);

  const rendered = useMemo(() => {
    const branded = applyBrand(entry, content, brand);
    const settings = dark ? darkPreviewSettings(branded.design.settings) : branded.design.settings;
    const html = renderDesignHtml({ ...branded.design, settings });
    const email = renderTemplate({ subject: branded.subject, html, text: '' }, content.samples);
    if (!email) return null;
    // The frame drops the email's body element, and its background would end at the content.
    return {
      subject: email.subject,
      html: `<style>body{margin:0;background:${settings.background}}</style>${email.html}`,
    };
  }, [brand, content, dark, entry]);

  const moveWithArrows = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select')) {
      return;
    }
    const target =
      event.key === 'ArrowLeft' ? previous : event.key === 'ArrowRight' ? next : undefined;
    if (!target) return;
    event.preventDefault();
    onMove(target);
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent
        size="xl"
        className={cn('gap-0 overflow-hidden p-0 sm:h-[calc(100dvh-4rem)]', phoneFullScreen)}
        onKeyDown={moveWithArrows}
        onCloseAutoFocus={event => {
          event.preventDefault();
          onClosed();
        }}
      >
        <header className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-divider py-3 pr-14 pl-5">
          <DialogTitle className="min-w-0 truncate max-sm:w-full">{content.name}</DialogTitle>
          <div
            role="group"
            aria-label={t('templates.gallery.device')}
            className="inline-flex rounded-xl bg-tray p-[3px]"
          >
            {(['desktop', 'phone'] as const).map(option => (
              <Button
                key={option}
                type="button"
                size="sm"
                variant={device === option ? 'outline' : 'ghost'}
                aria-pressed={device === option}
                className="max-sm:h-11"
                onClick={() => setDevice(option)}
              >
                {t(deviceKey[option])}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-2 max-sm:min-h-11">
            <Switch id={darkSwitchId} checked={dark} onCheckedChange={setDark} />
            <Label htmlFor={darkSwitchId}>{t('templates.gallery.dark')}</Label>
          </div>
          <div className="flex gap-1 sm:ml-auto">
            <Button
              type="button"
              size="sm"
              isIcon
              variant="ghost"
              className="max-sm:size-11"
              aria-label={t('templates.gallery.previous')}
              disabled={!previous}
              icon={<ChevronLeft className="size-4" />}
              onClick={() => previous && onMove(previous)}
            />
            <Button
              type="button"
              size="sm"
              isIcon
              variant="ghost"
              className="max-sm:size-11"
              aria-label={t('templates.gallery.next')}
              disabled={!next}
              icon={<ChevronRight className="size-4" />}
              onClick={() => next && onMove(next)}
            />
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[minmax(0,1fr)_auto]">
          <div className="min-h-0 flex-1 overflow-y-auto lg:contents">
            <div className="space-y-3 overflow-x-auto bg-well p-3 sm:p-6 lg:row-span-2 lg:overflow-auto">
              <div
                data-testid="template-frame"
                className={cn('mx-auto', device === 'phone' && 'max-w-full')}
                style={{ width: device === 'phone' ? 375 : 600 }}
              >
                {rendered ? (
                  <MailHtmlFrame
                    html={rendered.html}
                    title={t('templates.previewFrame')}
                    allowRemoteImages
                    className="rounded-lg"
                  />
                ) : null}
              </div>
              {dark ? (
                <p className="text-center text-xs text-text-muted">
                  {t('templates.gallery.darkHint')}
                </p>
              ) : null}
            </div>
            <div className="space-y-5 p-5 lg:overflow-y-auto lg:border-l lg:border-divider">
              <div className="space-y-2">
                <DialogDescription>{content.purpose}</DialogDescription>
                <div className="flex flex-wrap gap-1">
                  {entry.uses.map(use => (
                    <Badge key={use} variant="secondary">
                      {t(usageKey[use])}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <h3 className="text-xs font-medium text-text-muted">{t('templates.subject')}</h3>
                <p className="text-sm break-words text-text-main">{rendered?.subject}</p>
              </div>
              <div>
                <h3 className="text-xs font-medium text-text-muted">
                  {t('templates.gallery.variables')}
                </h3>
                <dl className="text-[13px] leading-[19px]">
                  {Object.entries(content.samples).map(([name, sample]) => (
                    <div
                      key={name}
                      className="flex justify-between gap-4 border-b border-divider py-2"
                    >
                      <dt className="shrink-0 text-text-main">{content.prompts[name] ?? name}</dt>
                      <dd className="min-w-0 text-right break-words text-text-muted">{sample}</dd>
                    </div>
                  ))}
                </dl>
                {entry.uses.includes('broadcast') && 'first_name' in content.samples ? (
                  <p className="mt-3 text-[13px] leading-[19px] text-text-muted">
                    {t('templates.gallery.variablesHint')}
                  </p>
                ) : null}
              </div>
              {transactional ? <PageNote>{t('templates.gallery.apiNotice')}</PageNote> : null}
              {entry.uses.includes('reply') ? (
                <PageNote>{t('templates.gallery.replyNotice')}</PageNote>
              ) : null}
              {content.note ? <PageNote>{content.note}</PageNote> : null}
              {entry.uses.includes('broadcast') ? (
                <PageNote>{t('templates.gallery.adsNotice')}</PageNote>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col gap-2 border-t border-divider p-4 lg:border-l">
            {!transactional ? (
              <Button type="button" className="w-full max-sm:h-11" onClick={onUse}>
                {t('templates.gallery.use')}
              </Button>
            ) : apiHref ? (
              <Button asChild className="w-full max-sm:h-11">
                <Link href={apiHref}>{t('templates.gallery.useWithApi')}</Link>
              </Button>
            ) : (
              <p className="text-[13px] leading-[19px] text-text-muted">
                {t('templates.gallery.askToAdd')}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              className="w-full max-sm:h-11"
              onClick={event => onEditBrand(event.currentTarget)}
            >
              {t(hasBrand ? 'templates.brand.edit' : 'templates.brand.setUp')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
