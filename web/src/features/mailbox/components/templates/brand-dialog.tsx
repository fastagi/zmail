'use client';

import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { PageNote } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { contrastText } from '@/features/mailbox/utils/template-design';
import {
  BRAND_ADDRESS_MAX_LENGTH,
  BRAND_LOGO_MAX_LENGTH,
  BRAND_NAME_MAX_LENGTH,
  DEFAULT_BRAND_ACCENT,
  validAccent,
  validLogoUrl,
  writeTemplateBrand,
  type TemplateBrand,
} from '@/features/mailbox/utils/template-gallery/template-brand';
import { useT } from '@/i18n';

/** Fills the screen on a phone, where a centered dialog would leave too little room. */
export const phoneFullScreen =
  'max-sm:top-0 max-sm:left-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none';

/** The team's name, logo, button color, and address for library templates, kept in this browser. */
export function BrandDialog({
  organizationId,
  brand,
  onSaved,
  onClose,
  onClosed,
}: {
  organizationId: number;
  brand: TemplateBrand;
  onSaved: (brand: TemplateBrand) => void;
  onClose: () => void;
  /** The dialog is gone and the focus has to go somewhere. */
  onClosed: () => void;
}) {
  const t = useT('mailbox');
  const [draft, setDraft] = useState(brand);
  const [checked, setChecked] = useState(false);
  // The address to try loading: set when the field is left, not on every letter typed.
  const [probe, setProbe] = useState(brand.logoUrl);
  const [brokenLogo, setBrokenLogo] = useState<string | null>(null);
  const ids = {
    form: useId(),
    name: useId(),
    nameError: useId(),
    logo: useId(),
    logoHint: useId(),
    color: useId(),
    colorError: useId(),
    address: useId(),
    addressHint: useId(),
  };

  const logo = draft.logoUrl.trim();
  const nameMissing = draft.name.trim() === '';
  const logoInvalid = logo !== '' && !validLogoUrl(logo);
  const colorInvalid = !validAccent(draft.accent);
  const accent = colorInvalid ? DEFAULT_BRAND_ACCENT : draft.accent;
  const change = (part: Partial<TemplateBrand>) => setDraft(current => ({ ...current, ...part }));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setChecked(true);
    if (nameMissing || logoInvalid || colorInvalid) return;
    const next: TemplateBrand = {
      name: draft.name.trim(),
      logoUrl: logo,
      accent: draft.accent.toLowerCase(),
      address: draft.address.trim(),
    };
    if (writeTemplateBrand(organizationId, next)) toast.success(t('templates.brand.saved'));
    else toast.error(t('templates.brand.notKept'));
    onSaved(next);
    onClose();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent
        className={phoneFullScreen}
        aria-describedby={undefined}
        onCloseAutoFocus={event => {
          event.preventDefault();
          onClosed();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('templates.brand.title')}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <form id={ids.form} noValidate className="space-y-4 py-1" onSubmit={submit}>
            <div className="space-y-2">
              <Label htmlFor={ids.name}>{t('templates.brand.name')}</Label>
              <Input
                id={ids.name}
                value={draft.name}
                maxLength={BRAND_NAME_MAX_LENGTH}
                aria-invalid={checked && nameMissing}
                aria-describedby={checked && nameMissing ? ids.nameError : undefined}
                onChange={event => change({ name: event.target.value })}
              />
              {checked && nameMissing ? (
                <FieldError id={ids.nameError}>{t('templates.brand.nameRequired')}</FieldError>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.logo}>{t('templates.brand.logo')}</Label>
              <Input
                id={ids.logo}
                type="url"
                value={draft.logoUrl}
                maxLength={BRAND_LOGO_MAX_LENGTH}
                placeholder="https://"
                spellCheck={false}
                aria-invalid={checked && logoInvalid}
                aria-describedby={ids.logoHint}
                onChange={event => change({ logoUrl: event.target.value })}
                onBlur={() => setProbe(logo)}
              />
              <div id={ids.logoHint} className="space-y-2">
                <p className="text-xs text-muted-foreground">{t('templates.brand.logoHint')}</p>
                {checked && logoInvalid ? (
                  <FieldError>{t('templates.brand.logoInvalid')}</FieldError>
                ) : null}
                {brokenLogo !== null && brokenLogo === logo ? (
                  <p role="status" className="text-xs text-warning">
                    {t('templates.brand.logoNotLoaded')}
                  </p>
                ) : null}
              </div>
              {probe !== '' && probe === logo && brokenLogo !== probe && validLogoUrl(probe) ? (
                // An address the member typed, shown as it is: there is nothing to optimize.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={probe}
                  src={probe}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="max-h-12 max-w-40 object-contain"
                  onError={() => setBrokenLogo(probe)}
                />
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.color}>{t('templates.brand.color')}</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id={ids.color}
                  value={draft.accent}
                  maxLength={7}
                  spellCheck={false}
                  className="w-32 font-mono"
                  aria-invalid={checked && colorInvalid}
                  aria-describedby={checked && colorInvalid ? ids.colorError : undefined}
                  onChange={event => change({ accent: event.target.value.trim() })}
                />
                <input
                  type="color"
                  value={accent}
                  aria-label={t('templates.brand.pickColor')}
                  className="h-9 w-11 cursor-pointer rounded-lg border bg-transparent p-0.5 focus-ring max-sm:h-11"
                  onChange={event => change({ accent: event.target.value })}
                />
                <span
                  aria-hidden="true"
                  className="inline-flex h-9 items-center rounded-md px-3.5 text-[13px] font-semibold"
                  style={{ backgroundColor: accent, color: contrastText(accent) }}
                >
                  {t('templates.brand.sampleButton')}
                </span>
              </div>
              {checked && colorInvalid ? (
                <FieldError id={ids.colorError}>{t('templates.brand.colorInvalid')}</FieldError>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.address}>{t('templates.brand.address')}</Label>
              <Input
                id={ids.address}
                value={draft.address}
                maxLength={BRAND_ADDRESS_MAX_LENGTH}
                aria-describedby={ids.addressHint}
                onChange={event => change({ address: event.target.value })}
              />
              <p id={ids.addressHint} className="text-xs text-muted-foreground">
                {t('templates.brand.addressHint')}
              </p>
            </div>
            <PageNote>{t('templates.brand.scope')}</PageNote>
          </form>
        </DialogBody>
        <DialogFooter className="max-sm:rounded-none">
          <Button type="button" variant="outline" className="max-sm:h-11" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={ids.form} className="max-sm:h-11">
            {t('templates.brand.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FieldError({ id, children }: { id?: string; children: string }) {
  return (
    <p id={id} role="alert" className="text-xs text-error">
      {children}
    </p>
  );
}
