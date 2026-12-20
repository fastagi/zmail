'use client';

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type HTMLAttributes,
  type ReactNode,
} from 'react';

import { PageHeader } from '@/components/common/page';
import {
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/utils';

/** Where the connect steps show: the inbox's dialog, or a page of their own. */
export type ExternalConnectFrame = 'dialog' | 'page';

export const ExternalConnectFrameContext = createContext<ExternalConnectFrame>('dialog');

/** A step's title. On a page, a new step's title takes focus, since nothing else announces it. */
export function FlowHeader({ title, description }: { title: string; description: ReactNode }) {
  const frame = useContext(ExternalConnectFrameContext);
  const ref = useRef<HTMLDivElement | null>(null);
  const shown = useRef(title);
  useEffect(() => {
    if (shown.current === title) return;
    shown.current = title;
    ref.current?.focus();
  }, [title]);

  if (frame === 'page') {
    return (
      <div ref={ref} tabIndex={-1} className="outline-none">
        <PageHeader title={title} description={description} />
      </div>
    );
  }
  return (
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{description}</DialogDescription>
    </DialogHeader>
  );
}

/** A step's content. `scrollClassName` limits its height, which only a dialog needs. */
export function FlowBody({
  className,
  scrollClassName,
  ...props
}: HTMLAttributes<HTMLDivElement> & { scrollClassName?: string }) {
  const frame = useContext(ExternalConnectFrameContext);
  if (frame === 'page') return <div className={className} {...props} />;
  return <DialogBody className={cn(scrollClassName, className)} {...props} />;
}

/** A step's actions: Back, then the primary one. */
export function FlowFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const frame = useContext(ExternalConnectFrameContext);
  if (frame === 'page') {
    return <div className={cn('mt-6 flex flex-wrap items-center gap-2', className)} {...props} />;
  }
  return <DialogFooter className={className} {...props} />;
}
