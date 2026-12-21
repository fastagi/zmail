import { notFound } from 'next/navigation';

import { isWebFeatureEnabled } from '@/config/features';
import { AccountSpaces } from '@/features/organization/components/account-spaces';

/** `?accept=1`, where an invitation link leads, opens the dialog that accepts it. */
export default function AccountSpacesPage() {
  if (!isWebFeatureEnabled('organization')) notFound();
  return <AccountSpaces />;
}
