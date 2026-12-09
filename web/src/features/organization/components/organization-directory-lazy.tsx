'use client';

import dynamic from 'next/dynamic';

/**
 * The organization directory inside Settings, rendered in the browser only: its list comes from
 * the client's query cache, so a server render would show a skeleton the client then replaces.
 */
export const LazyOrganizationDirectory = dynamic(
  () =>
    import('@/features/organization/components/organization-directory').then(feature => {
      const Directory = feature.OrganizationDirectory;
      return function EmbeddedOrganizationDirectory() {
        return <Directory embedded />;
      };
    }),
  { ssr: false }
);
