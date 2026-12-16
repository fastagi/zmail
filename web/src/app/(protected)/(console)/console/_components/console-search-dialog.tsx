'use client';

import { useId, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useT } from '@/i18n';
import { cn } from '@/utils';

import { GO_KEYCAP, type ConsoleJumpTarget } from './console-shortcuts';

/** The console's ⌘K palette: type to filter the console pages, Enter to go. */
export function ConsoleSearchDialog({
  open,
  onOpenChange,
  targets,
  onGo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targets: readonly ConsoleJumpTarget[];
  onGo: (href: string) => void;
}) {
  const t = useT('console');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideCloseButton
        className="top-[120px] max-w-[min(520px,calc(100vw-2rem))] translate-y-0 gap-0 overflow-hidden rounded-2xl p-0 data-[state=closed]:slide-out-to-top-0 data-[state=open]:slide-in-from-top-0"
      >
        <DialogTitle className="sr-only">{t('search.title')}</DialogTitle>
        <DialogDescription className="sr-only">{t('search.description')}</DialogDescription>
        {open ? (
          <SearchBody
            targets={targets}
            onGo={href => {
              onOpenChange(false);
              onGo(href);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function SearchBody({
  targets,
  onGo,
}: {
  targets: readonly ConsoleJumpTarget[];
  onGo: (href: string) => void;
}) {
  const t = useT('console');
  const listId = useId();
  const [input, setInput] = useState('');
  const [active, setActive] = useState(0);
  const query = input.trim().toLocaleLowerCase();
  const matches = targets.filter(target => target.label.toLocaleLowerCase().includes(query));
  const activeIndex = matches.length === 0 ? -1 : Math.min(active, matches.length - 1);
  const optionId = (index: number) => `${listId}-${index}`;

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (matches.length === 0) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActive((activeIndex + delta + matches.length) % matches.length);
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault();
      onGo(matches[activeIndex].href);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-divider px-4 py-3">
        <Search className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
        <input
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
          aria-label={t('search.label')}
          placeholder={t('search.placeholder')}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={input}
          onChange={event => {
            setInput(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-text-main outline-none placeholder:text-text-faint"
        />
      </div>
      <ul id={listId} role="listbox" aria-label={t('search.title')} className="max-h-80 overflow-y-auto p-1.5">
        {matches.map((target, index) => (
          <li
            key={target.href}
            id={optionId(index)}
            role="option"
            aria-selected={index === activeIndex}
            onMouseMove={() => setActive(index)}
            onClick={() => onGo(target.href)}
            className={cn(
              'flex h-9 cursor-pointer items-center gap-2 rounded-[10px] px-2.5 text-[13.5px] text-text-main',
              index === activeIndex && 'bg-tray dark:bg-white/[0.06]'
            )}
          >
            <span className="flex-1 truncate">{target.label}</span>
            {target.key ? (
              <span aria-hidden="true" className="text-[11.5px] text-text-faint">
                {GO_KEYCAP} {target.key}
              </span>
            ) : null}
            {index === activeIndex ? (
              <CornerDownLeft className="size-3.5 text-text-faint" aria-hidden="true" />
            ) : null}
          </li>
        ))}
        {matches.length === 0 ? (
          <li className="px-2.5 py-6 text-center text-[13px] text-text-muted">{t('search.empty')}</li>
        ) : null}
      </ul>
    </>
  );
}
