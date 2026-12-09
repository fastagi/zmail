import {
  changeSESConnectionRoute,
  getSESConnectionRoute,
  privateMailboxResponse,
} from '@/features/mailbox/server/mailbox-route';

export async function GET(request: Request) {
  return privateMailboxResponse(await getSESConnectionRoute(request));
}

export async function PUT(request: Request) {
  return privateMailboxResponse(await changeSESConnectionRoute(request, 'connect'));
}

export async function DELETE(request: Request) {
  return privateMailboxResponse(await changeSESConnectionRoute(request, 'disconnect'));
}
