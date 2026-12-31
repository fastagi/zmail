import 'server-only';

import type { OrganizationPage } from '@/features/organization/types';

/** One page of a mock list, with the meta and links of the shared envelope. */
export function paginated<T>(
  values: T[],
  page: number,
  perPage: number,
  path: string
): { items: T[]; meta: OrganizationPage['meta']; links: OrganizationPage['links'] } {
  const start = (page - 1) * perPage;
  const total = values.length;
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  const items = values.slice(start, start + perPage);
  const from = items.length === 0 ? 0 : start + 1;
  const to = items.length === 0 ? 0 : start + items.length;

  return {
    items,
    meta: {
      current_page: page,
      per_page: perPage,
      total,
      last_page: lastPage,
      from,
      to,
    },
    links: {
      first: paginationLink(path, 1, perPage),
      last: paginationLink(path, lastPage, perPage),
      prev: page > 1 ? paginationLink(path, page - 1, perPage) : null,
      next: page < lastPage ? paginationLink(path, page + 1, perPage) : null,
    },
  };
}

function paginationLink(path: string, page: number, perPage: number): string {
  return `${path}?page=${page}&per_page=${perPage}`;
}
