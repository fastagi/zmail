'use client';

import { useState } from 'react';
import { Copy, Download, Mail } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { saveFile } from '@/features/mailbox/hooks/use-mailbox-admin';
import { handoffMailto } from '@/features/mailbox/utils/dns-handoff';
import { useT } from '@/i18n';

export interface HandoffContent {
  domain: string;
  subject: string;
  text: string;
}

/** The text to pass on, to copy, mail from the reader's own program, or save. */
export default function HandoffDialog({
  open,
  onOpenChange,
  content,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  content: HandoffContent;
}) {
  const t = useT('mailbox');
  const [copied, setCopied] = useState<boolean | null>(null);
  const mailto = handoffMailto(content.subject, content.text);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content.text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        setCopied(null);
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('setup.handoff.dialogTitle')}</DialogTitle>
          <DialogDescription>{t('setup.handoff.dialogHint')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-2">
          <Label htmlFor="setup-handoff-text">{t('setup.handoff.textLabel')}</Label>
          <Textarea
            id="setup-handoff-text"
            readOnly
            rows={12}
            className="font-mono text-xs md:text-xs"
            value={content.text}
          />
          <p role="status" className="min-h-5 text-[13px] text-text-muted">
            {copied === null
              ? null
              : t(copied ? 'setup.handoff.copied' : 'setup.handoff.copyFailed')}
          </p>
        </DialogBody>
        <DialogFooter className="flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            icon={<Download className="size-4" />}
            onClick={() =>
              saveFile(
                new Blob([content.text], { type: 'text/plain;charset=utf-8' }),
                `${content.domain}-dns.txt`
              )
            }
          >
            {t('setup.handoff.download')}
          </Button>
          {mailto ? (
            <Button asChild variant="outline">
              <a href={mailto}>
                <Mail className="size-4" aria-hidden="true" />
                {t('setup.handoff.mail')}
              </a>
            </Button>
          ) : null}
          <Button type="button" icon={<Copy className="size-4" />} onClick={() => void copy()}>
            {t('setup.handoff.copy')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
