import {
  privateMailboxResponse,
  testMailBotSettingsRoute,
} from '@/features/mailbox/server/mailbox-route';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return privateMailboxResponse(await testMailBotSettingsRoute(request));
}
