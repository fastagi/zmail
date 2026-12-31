import { ROUTES } from '@/constants/routes';
import { MAIL_ORGANIZATION_PARAM } from '@/features/mailbox/components/mailbox-params';

/** Names the app password connection to sign in to again; its address stays out of the URL. */
export const RECONNECT_PARAM = 'connection';

/** The connect page, on the form that restores one app password account. */
export function reconnectHref(organizationId: number, connectionId: number): string {
  const params = new URLSearchParams({
    [MAIL_ORGANIZATION_PARAM]: String(organizationId),
    [RECONNECT_PARAM]: String(connectionId),
  });
  return `${ROUTES.CONSOLE.ACCOUNT_CONNECT}?${params.toString()}`;
}
