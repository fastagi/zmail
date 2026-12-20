import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function source(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf8');
}

describe('console public boundary', () => {
  it('uses real product routes without coupling the console to a source host', () => {
    const page = source('src/app/(protected)/(console)/console/page.tsx');
    const overview = source('src/features/mailbox/components/team-overview.tsx');
    const navigation = source(
      'src/app/(protected)/(console)/console/_components/console-nav-items.ts'
    );
    const english = source('src/i18n/modules/console/en-US.ts');
    const chinese = source('src/i18n/modules/console/zh-Hans.ts');

    expect(page).toContain('LazyTeamOverview');
    for (const route of ['MAILBOXES', 'EMAILS', 'MAIL_DOMAIN', 'ADMIN_MEMBERS']) {
      expect(overview).toContain(`ROUTES.CONSOLE.${route}`);
    }
    // API access is a page of the sidebar, not a tile on the overview.
    expect(navigation).toContain('CONSOLE.DEVELOPERS');
    // The site link lives in the sidebar, not twice on the overview.
    expect(`${page}\n${overview}`).not.toContain('ROUTES.SITE.HOME');
    expect(`${page}\n${overview}\n${english}\n${chinese}`).not.toMatch(/github\.com|OpenAPI/i);
  });

  it('loads the overview after the console shell, within the first-load budget', () => {
    const page = source('src/app/(protected)/(console)/console/page.tsx');
    expect(page).not.toMatch(/components\/team-overview'/u);
    expect(source('src/features/mailbox/components/team-overview-lazy.tsx')).toContain(
      "import('@/features/mailbox/components/team-overview')"
    );
  });
});
