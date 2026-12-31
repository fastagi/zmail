import { redirect } from 'next/navigation';

import { ROUTES } from '@/constants/routes';

export default function AccountPage() {
  redirect(ROUTES.CONSOLE.ACCOUNT_PROFILE);
}
