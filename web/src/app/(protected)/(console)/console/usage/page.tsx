import { redirect } from 'next/navigation';

import { ROUTES } from '@/constants/routes';

/** Usage is part of the overview now; old links still arrive here. */
export default function UsagePage() {
  redirect(ROUTES.CONSOLE.HOME);
}
