import { redirect } from 'next/navigation';

import { EntryFrame } from '@/components/features/site/entry-frame';
import { isWebFeatureEnabled } from '@/config/features';
import { ROUTES } from '@/constants/routes';
import { FirstRun } from '@/features/organization/components/first-run';

export const metadata = { robots: { index: false, follow: false } };

/** The first page of a new account, outside the console: start alone, or with a team. */
export default function WelcomePage() {
  if (!isWebFeatureEnabled('organization')) redirect(ROUTES.CONSOLE.HOME);
  return (
    <EntryFrame>
      <main className="m-auto w-full max-w-[860px] px-5 pt-8 pb-16">
        <FirstRun />
      </main>
    </EntryFrame>
  );
}
