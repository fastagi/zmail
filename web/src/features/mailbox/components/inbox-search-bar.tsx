'use client';

import { useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from 'react';
import { CalendarDays, Search } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { INBOX_DATE_RANGES, MAIL_SEARCH_MAX_LENGTH } from '@/features/mailbox/schemas';
import type { SearchDateRange } from '@/features/mailbox/utils/search-query-parser';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const ANY_DATE_RANGE = '__all__';

// The phrase parser is its own chunk: it loads when the field gains focus, before any submit.
const loadParser = () => import('@/features/mailbox/utils/search-query-parser');

/**
 * The search line of the unified inbox: the field, joined to the date menu. Gmail-style operators
 * (`is:unread`, `has:attachment`, `after:7d`) and plain phrases ("unread from stripe this week")
 * turn into filters on submit. Unread and attachments have their own tabs below, so the menu holds
 * only the date, and its button names the range in use.
 */
export function InboxSearchBar({
  q,
  onSearch,
  onUnreadChange,
  onAttachmentsChange,
  dateRange = null,
  onDateRangeChange,
  searchRef,
}: {
  q: string;
  onSearch: (q: string) => void;
  onUnreadChange: (unread: boolean) => void;
  onAttachmentsChange?: (attachments: boolean) => void;
  dateRange?: SearchDateRange | null;
  onDateRangeChange?: (range: SearchDateRange | null) => void;
  searchRef?: Ref<HTMLInputElement>;
}) {
  const t = useT('mailbox');
  const [search, setSearch] = useState(q);
  const [committed, setCommitted] = useState(q);

  // A search changed from outside (a reset URL, another view) shows in the field.
  if (committed !== q) {
    setCommitted(q);
    setSearch(q);
  }

  const submits = useRef(0);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const raw = search;
    if (raw.trim() === '') {
      onSearch('');
      return;
    }
    const attempt = ++submits.current;
    const { parseSearchOperators } = await loadParser();
    // A later submit wins over one still waiting for the parser.
    if (attempt !== submits.current) return;
    const parsed = parseSearchOperators(raw);
    if (parsed.unread) onUnreadChange(true);
    if (parsed.attachments) onAttachmentsChange?.(true);
    if (parsed.dateRange) onDateRangeChange?.(parsed.dateRange);
    if (parsed.cleanQuery !== raw) setSearch(parsed.cleanQuery);
    onSearch(parsed.cleanQuery);
  };

  const change = (value: string) => {
    setSearch(value);
    if (value.trim() === '' && q !== '') onSearch('');
  };

  /** `Esc` clears the field; an empty field leaves `Esc` to the page. */
  const escape = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape' || search === '') return;
    event.preventDefault();
    change('');
  };

  const dateLabel = t('inbox.date.label');
  const dateValue = dateRange ? t(`inbox.date.${dateRange}`) : null;
  return (
    <form
      role="search"
      aria-label={t('inbox.search.label')}
      onSubmit={event => void submit(event)}
      className="flex h-10 border-t border-border-main"
    >
      <label className="flex min-w-0 flex-1 cursor-text items-center gap-2.5 pl-4 text-text-muted transition-colors focus-within:bg-row-hover focus-within:text-text-main sm:pl-5">
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <input
          ref={searchRef}
          type="search"
          value={search}
          maxLength={MAIL_SEARCH_MAX_LENGTH}
          aria-label={t('inbox.search.label')}
          placeholder={t('inbox.search.placeholder')}
          // 16px on a phone, where a smaller field makes the browser zoom in.
          className="h-full min-w-0 flex-1 bg-transparent pr-3 text-base text-ellipsis text-text-main focus-ring placeholder:text-text-muted focus-visible:-outline-offset-2! md:text-[13px] [&::-webkit-search-cancel-button]:appearance-none"
          onFocus={() => void loadParser()}
          onChange={event => change(event.target.value)}
          onKeyDown={escape}
        />
      </label>
      {onDateRangeChange ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={dateValue ? `${dateLabel}: ${dateValue}` : dateLabel}
              title={dateLabel}
              className={cn(
                'inline-flex min-w-10 shrink-0 items-center justify-center gap-1.5 border-l border-border-main px-2.5 text-xs focus-ring hover:bg-row-hover focus-visible:-outline-offset-2! data-[state=open]:bg-row-hover',
                dateValue ? 'font-medium text-brand' : 'text-text-muted hover:text-text-main'
              )}
            >
              <CalendarDays className="size-4" aria-hidden="true" />
              {dateValue}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={dateRange ?? ANY_DATE_RANGE}
              onValueChange={value =>
                onDateRangeChange(value === ANY_DATE_RANGE ? null : (value as SearchDateRange))
              }
            >
              <DropdownMenuRadioItem value={ANY_DATE_RANGE}>
                {t('inbox.date.any')}
              </DropdownMenuRadioItem>
              {INBOX_DATE_RANGES.map(range => (
                <DropdownMenuRadioItem key={range} value={range}>
                  {t(`inbox.date.${range}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </form>
  );
}
