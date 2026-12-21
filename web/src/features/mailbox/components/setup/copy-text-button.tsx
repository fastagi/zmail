'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';

/** A copy button with its word on it, large enough for a thumb; `label` names what it copies. */
export function CopyTextButton({
  value,
  text,
  copiedText,
  label,
  onCopied,
}: {
  value: string;
  text: string;
  copiedText: string;
  label?: string;
  onCopied?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      setCopied(false);
      return;
    }
    setCopied(true);
    onCopied?.();
    window.setTimeout(() => setCopied(false), 1_500);
  };
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      className="shrink-0 max-sm:h-10 max-sm:px-3.5"
      aria-label={copied ? copiedText : label}
      onClick={() => void copy()}
    >
      {copied ? copiedText : text}
    </Button>
  );
}
