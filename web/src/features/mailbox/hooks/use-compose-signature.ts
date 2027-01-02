import { useState } from 'react';

import { useMailSignature } from '@/features/mailbox/hooks/use-mail-signature';
import { mailSignatureBlock } from '@/features/mailbox/signature-schemas';

/**
 * Starts a new message with the writer's signature for the sending mailbox; choosing another
 * mailbox swaps it while the signature is still the last thing written. Returns the signature the
 * body holds, or null before one was added.
 */
export function useComposeSignature({
  organizationId,
  mailboxId,
  enabled,
  body,
  setBody,
}: {
  organizationId: number;
  mailboxId: number;
  enabled: boolean;
  body: string;
  setBody: (body: string) => void;
}): { mailboxId: number; block: string } | null {
  const signature = useMailSignature(organizationId, mailboxId, enabled);
  const [signed, setSigned] = useState<{ mailboxId: number; block: string } | null>(null);
  if (
    enabled &&
    signature.data &&
    signature.data.mailbox_id === mailboxId &&
    signed?.mailboxId !== mailboxId
  ) {
    const block = mailSignatureBlock(signature.data.body);
    const previous = signed?.block ?? '';
    if (body.endsWith(previous)) {
      setSigned({ mailboxId, block });
      setBody(body.slice(0, body.length - previous.length) + block);
    } else {
      // Written past or edited, the signature is the writer's text now: it is neither swapped nor
      // added a second time when they come back to a mailbox.
      setSigned({ mailboxId, block: previous });
    }
  }
  return signed;
}
