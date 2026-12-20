import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Braces, Inbox, Megaphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { getT } from '@/i18n/server';
import { cn } from '@/utils';

const receiptRequest = `POST /v1/outbound-mail-messages
X-API-Key: <key>
Organization-Id: <organization-id>
Idempotency-Key: receipt-1042
Content-Type: application/json

{
  "from": "billing@atlas.example",
  "to": ["maya@example.com"],
  "subject": "Receipt for order 1042",
  "text": "Thanks, Maya. We received your payment."
}`;
const personalItems = ['gmail', 'outlook', 'imap'] as const;
const teamItems = ['help', 'billing', 'news'] as const;

const workflows = [
  { key: 'inbox', icon: Inbox },
  { key: 'broadcast', icon: Megaphone },
  { key: 'api', icon: Braces },
] as const;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT('site');
  const title = t('hero.title');
  const description = t('hero.description');
  return { title, description, openGraph: { title: `Zmail · ${title}`, description } };
}

export default async function HomePage() {
  const t = await getT('site');

  return (
    <div className="container">
      <section className="pt-10 pb-14 md:pt-14">
        <h1 className="max-w-[820px] text-[40px] leading-[1.05] font-semibold tracking-[-0.045em] text-balance sm:text-5xl lg:text-[64px]">
          {t('hero.title')}
        </h1>
        <p className="mt-5 max-w-[560px] text-base leading-7 text-pretty text-text-muted sm:text-lg">
          {t('hero.description')}
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-2.5">
          <Button asChild size="xl">
            <Link href={ROUTES.AUTH.REGISTER}>{t('hero.primary')}</Link>
          </Button>
          <Button asChild variant="outline" size="xl">
            <Link href={ROUTES.SITE.DOCS}>{t('hero.secondary')}</Link>
          </Button>
        </div>

        <div className="mt-12 grid gap-6 lg:grid-cols-2">
          <SpacePanel
            className="bg-[#FBF3E8] dark:bg-[#7A4B00]/20"
            title={t('spaces.personal.title')}
            description={t('spaces.personal.description')}
            items={personalItems.map(key => ({
              key,
              name: t(`spaces.personal.items.${key}.name`),
              note: t(`spaces.personal.items.${key}.note`),
            }))}
          />
          <SpacePanel
            className="bg-[#E9F0F8] dark:bg-[#1F4B99]/20"
            title={t('spaces.team.title')}
            description={t('spaces.team.description')}
            items={teamItems.map(key => ({
              key,
              name: `${key}@`,
              note: t(`spaces.team.items.${key}`),
            }))}
          />
        </div>
      </section>

      <section className="border-t border-divider py-12">
        <h2 className="text-[22px] font-semibold tracking-[-0.025em]">{t('flows.heading')}</h2>
        <div className="mt-7 grid gap-8 md:grid-cols-3">
          {workflows.map(({ key, icon: Icon }) => (
            <div key={key}>
              <Icon className="mb-3 size-5 text-text-subtle" aria-hidden="true" />
              <h3 className="text-[15px] font-semibold">{t(`flows.${key}.title`)}</h3>
              <p className="mt-1.5 max-w-md text-[14.5px] leading-[23px] text-text-muted">
                {t(`flows.${key}.description`)}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section
        id="sending-api"
        className="grid scroll-mt-20 gap-6 border-t border-divider py-12 md:grid-cols-2"
      >
        <div>
          <h2 className="text-[22px] font-semibold tracking-[-0.025em]">{t('sample.title')}</h2>
          <p className="mt-2 max-w-md text-[14.5px] leading-[23px] text-text-muted">
            {t('sample.description')}
          </p>
          <Button asChild variant="link" className="mt-4 px-0">
            <Link href={ROUTES.CONSOLE.DEVELOPERS}>
              {t('sample.action')}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        </div>
        <pre
          tabIndex={0}
          aria-label={t('sample.title')}
          className="focus-ring min-w-0 overflow-x-auto rounded-xl bg-[#1C1B20] px-5 py-[18px] font-mono text-[12.5px] leading-5 text-[#EDEDEF]"
        >
          <code>{receiptRequest}</code>
        </pre>
      </section>
    </div>
  );
}

/** One kind of space, with the sort of thing that lives in it. */
function SpacePanel({
  title,
  description,
  items,
  className,
}: {
  title: string;
  description: string;
  items: ReadonlyArray<{ key: string; name: string; note: string }>;
  className: string;
}) {
  return (
    <div className={cn('min-w-0 rounded-[20px] p-5 sm:p-8', className)}>
      <h2 className="text-[22px] font-semibold tracking-[-0.025em]">{title}</h2>
      <p className="mt-2 text-[14.5px] leading-[22px] text-text-subtle">{description}</p>
      <ul className="mt-5 space-y-2">
        {items.map(item => (
          <li
            key={item.key}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 rounded-xl bg-bg-surface px-3.5 py-3 text-[13.5px]"
          >
            <span className="font-medium">{item.name}</span>
            <span className="text-text-muted">{item.note}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
