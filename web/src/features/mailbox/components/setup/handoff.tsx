'use client';

import { lazy, Suspense, useState } from 'react';
import { Users } from 'lucide-react';

import { Button } from '@/components/ui/button';

import type { HandoffContent } from './handoff-dialog';

const HandoffDialog = lazy(() => import('./handoff-dialog'));

/** Opens the instructions for the colleague who manages DNS. */
export function HandoffButton({ label, content }: { label: string; content: HandoffContent }) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        icon={<Users className="size-4" />}
        onClick={() => {
          setOpened(true);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      {opened ? (
        <Suspense fallback={null}>
          <HandoffDialog open={open} onOpenChange={setOpen} content={content} />
        </Suspense>
      ) : null}
    </>
  );
}
