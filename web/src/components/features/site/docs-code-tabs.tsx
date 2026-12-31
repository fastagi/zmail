'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/utils';

export interface DocsCodeTab {
  id: string;
  label: string;
  code: string;
}

interface DocsCodeTabsProps {
  tabs: readonly DocsCodeTab[];
  copyLabel: string;
  copiedLabel: string;
  ariaLabel: string;
}

/**
 * Lightweight tabbed code block with one-click copy for public documentation pages.
 * Keeps client JS minimal so /docs stays well within route bundle budgets.
 */
export function DocsCodeTabs({ tabs, copyLabel, copiedLabel, ariaLabel }: DocsCodeTabsProps) {
  const [activeId, setActiveId] = useState(tabs[0]?.id ?? '');
  const [copied, setCopied] = useState(false);

  const activeTab = tabs.find(tab => tab.id === activeId) ?? tabs[0];
  if (!activeTab) return null;

  async function handleCopy() {
    if (!activeTab) return;
    try {
      await navigator.clipboard.writeText(activeTab.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts.
    }
  }

  return (
    <div className="border border-border-main bg-bg-surface text-text-main">
      <div className="flex min-h-10 items-stretch justify-between border-b border-border-main">
        {tabs.length > 1 ? (
          <div role="tablist" aria-label={ariaLabel} className="flex items-stretch overflow-x-auto">
            {tabs.map(tab => {
              const selected = tab.id === activeTab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setActiveId(tab.id);
                    setCopied(false);
                  }}
                  className={cn(
                    'label-mono focus-ring shrink-0 border-r border-border-main px-3.5 focus-visible:-outline-offset-4!',
                    selected
                      ? 'bg-block text-block-ink focus-visible:outline-current!'
                      : 'text-text-muted hover:bg-row-hover hover:text-text-main'
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="label-mono flex items-center px-3.5 text-text-muted">
            {activeTab.label}
          </span>
        )}

        <button
          type="button"
          onClick={handleCopy}
          aria-label={copied ? copiedLabel : copyLabel}
          className="label-mono focus-ring inline-flex shrink-0 items-center gap-1.5 border-l border-border-main px-3.5 text-text-muted hover:bg-row-hover hover:text-text-main focus-visible:-outline-offset-4!"
        >
          {copied ? (
            <Check className="size-3.5 text-success" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )}
          <span className="max-sm:sr-only">{copied ? copiedLabel : copyLabel}</span>
        </button>
      </div>

      <pre
        tabIndex={0}
        aria-label={ariaLabel}
        className="focus-ring overflow-x-auto p-4 font-mono text-[12.5px] leading-5 focus-visible:-outline-offset-4! sm:px-5"
      >
        <code>{activeTab.code}</code>
      </pre>
    </div>
  );
}
