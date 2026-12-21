import { redirect } from 'next/navigation';

export interface OrgSearchParams {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Moves on to another management page, keeping the chosen team. */
export async function redirectKeepingOrg(
  path: string,
  searchParams: OrgSearchParams['searchParams']
): Promise<never> {
  const { org } = await searchParams;
  redirect(typeof org === 'string' ? `${path}?${new URLSearchParams({ org }).toString()}` : path);
}
