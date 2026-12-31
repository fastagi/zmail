'use client';

import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ROUTES } from '@/constants/routes';
import { StepRuler } from '@/features/mailbox/components/admin/parts';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import type { SetupStage } from '@/features/mailbox/utils/setup-step';
import { useT } from '@/i18n';
import { cn } from '@/utils';

/** Whether the reader moved here from another step, so its title should take focus. */
export const SetupMovedContext = createContext(false);

const gutter = 'px-4 sm:px-8 lg:px-11';

/** The setup's own header: what this is, how far along, and the way out. */
export function SetupFrame({
  organizationId,
  stages,
  stage,
  children,
}: {
  organizationId: number;
  stages: readonly SetupStage[];
  stage: SetupStage;
  children: ReactNode;
}) {
  const t = useT('mailbox');
  const current = stages.indexOf(stage);
  return (
    <div className="flex min-h-full flex-col">
      <header className={cn('space-y-4 border-b border-border-main py-4', gutter)}>
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-[15px] font-medium text-text-main">{t('setup.entry.title')}</p>
          <Button asChild variant="outline" size="sm">
            <Link href={mailOrganizationHref(ROUTES.CONSOLE.HOME, organizationId)}>
              {t('setup.nav.later')}
            </Link>
          </Button>
        </div>
        <StepRuler
          label={t('setup.nav.progress')}
          steps={stages.map(item => ({ key: item, label: t(`setup.stage.${item}`) }))}
          current={current}
          doneLabel={t('setup.nav.stepDone')}
          className="max-md:hidden"
        />
        <p className="label-mono text-text-muted md:hidden">
          {t('setup.nav.position', {
            current: current + 1,
            total: stages.length,
            name: t(`setup.stage.${stage}`),
          })}
        </p>
      </header>
      {children}
    </div>
  );
}

/**
 * One screen of the setup: a title that takes focus when the step changes, the content with an
 * optional side column, and the actions, which stay at the bottom edge while the page scrolls.
 */
export function StepScreen({
  title,
  description,
  aside,
  actions,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
  /** The primary action first; on a phone they stack in the same order. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const moved = useContext(SetupMovedContext);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (moved) heading.current?.focus();
    // Only when the screen opens: a later change of its content keeps the reader's place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      <div className={cn('flex-1 space-y-6 py-6 lg:pt-8', gutter)}>
        <div>
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-[28px] leading-[34px] font-medium tracking-[-0.03em] break-words text-text-main outline-none"
          >
            {title}
          </h1>
          {description ? (
            <p className="mt-1.5 max-w-[640px] text-sm leading-[21px] text-text-muted">
              {description}
            </p>
          ) : null}
        </div>
        {aside ? (
          <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0 space-y-4">{children}</div>
            <aside className="min-w-0 space-y-6">{aside}</aside>
          </div>
        ) : (
          <div className="max-w-[760px] space-y-4">{children}</div>
        )}
      </div>
      {actions ? (
        <footer
          className={cn(
            'sticky bottom-0 z-10 flex flex-col gap-2 border-t border-border-main bg-bg-surface py-3 max-sm:[&>*]:h-11 max-sm:[&>*]:w-full sm:flex-row sm:items-center sm:py-4',
            gutter
          )}
        >
          {actions}
        </footer>
      ) : null}
    </>
  );
}

/** A short note beside or above the content. */
export function SetupNote({
  tone = 'plain',
  role,
  children,
}: {
  tone?: 'plain' | 'warning' | 'success';
  role?: 'status' | 'alert';
  children: ReactNode;
}) {
  return (
    <div
      role={role}
      className={cn(
        'border-l-2 py-0.5 pl-3 text-[13px] leading-5 break-words',
        tone === 'plain' && 'border-border-strong text-text-subtle',
        tone === 'warning' && 'border-warning text-warning',
        tone === 'success' && 'border-success text-success'
      )}
    >
      {children}
    </div>
  );
}

export function AsideSection({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h2 className="label-mono font-normal text-text-muted">{title}</h2>
      {children}
    </section>
  );
}

/** A confirmation the reader ticks; the whole line is the target. */
export function CheckLine({
  checked,
  disabled = false,
  onChange,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5 text-[13px] leading-5">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={value => onChange(value === true)}
      />
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer break-words">
        {children}
      </label>
    </div>
  );
}
