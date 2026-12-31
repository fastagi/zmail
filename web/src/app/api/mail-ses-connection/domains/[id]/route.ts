import {
  changeSESConnectionRoute,
  privateMailboxResponse,
} from '@/features/mailbox/server/mailbox-route';

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return privateMailboxResponse(await changeSESConnectionRoute(request, 'bind', (await params).id));
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return privateMailboxResponse(
    await changeSESConnectionRoute(request, 'unbind', (await params).id)
  );
}
