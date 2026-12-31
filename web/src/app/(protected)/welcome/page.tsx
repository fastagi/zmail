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
      <main className="mx-auto w-full max-w-[960px] flex-1 border-border-main bg-bg-canvas sm:border-x">
        <FirstRun />
      </main>
    </EntryFrame>
  );
}
