import {
  getMailBotSettingsRoute,
  privateMailboxResponse,
  updateMailBotSettingsRoute,
} from '@/features/mailbox/server/mailbox-route';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return privateMailboxResponse(await getMailBotSettingsRoute(request));
}

export async function PUT(request: Request) {
  return privateMailboxResponse(await updateMailBotSettingsRoute(request));
}
