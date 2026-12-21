import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { DocsCodeTabs } from '@/components/features/site/docs-code-tabs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { getT } from '@/i18n/server';
import {
  DIRECT_SEND_CURL,
  DIRECT_SEND_GO,
  DIRECT_SEND_NODE,
  DIRECT_SEND_PYTHON,
  DIRECT_SEND_RESPONSE,
  IDEMPOTENCY_CURL,
  STATUS_QUERY_CURL,
  STATUS_QUERY_RESPONSE,
  TEMPLATE_SEND_CURL,
  TEMPLATE_SEND_GO,
  TEMPLATE_SEND_NODE,
  TEMPLATE_SEND_PYTHON,
} from './snippets';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT('docs');
  const title = t('meta.title');
  const description = t('meta.description');
  return {
    title,
    description,
    openGraph: { title: `Zmail · ${title}`, description },
  };
}

const STATUS_ITEMS = [
  { key: 'queued', variant: 'secondary' },
  { key: 'sent', variant: 'info' },
  { key: 'accepted', variant: 'success' },
  { key: 'bounced', variant: 'warning' },
  { key: 'failed', variant: 'danger' },
] as const;

const sectionClassName = 'scroll-mt-24 border-t border-divider py-10';
const bodyClassName = 'text-[14.5px] leading-[23px] text-text-subtle';

export default async function DocsPage() {
  const t = await getT('docs');

  const tocItems = [
    { id: 'quickstart', name: t('toc.quickstart') },
    { id: 'templates', name: t('toc.templates') },
    { id: 'status-idempotency', name: t('toc.statusIdempotency') },
    { id: 'auth-permissions', name: t('toc.authPermissions') },
    { id: 'team-mail', name: t('toc.enterpriseMail') },
  ];

  const copyLabel = t('code.copy');
  const copiedLabel = t('code.copied');

  const directTabs = [
    { id: 'node', label: t('code.tabs.node'), code: DIRECT_SEND_NODE },
    { id: 'curl', label: t('code.tabs.curl'), code: DIRECT_SEND_CURL },
    { id: 'python', label: t('code.tabs.python'), code: DIRECT_SEND_PYTHON },
    { id: 'go', label: t('code.tabs.go'), code: DIRECT_SEND_GO },
  ];

  const templateTabs = [
    { id: 'node', label: t('code.tabs.node'), code: TEMPLATE_SEND_NODE },
    { id: 'curl', label: t('code.tabs.curl'), code: TEMPLATE_SEND_CURL },
    { id: 'python', label: t('code.tabs.python'), code: TEMPLATE_SEND_PYTHON },
    { id: 'go', label: t('code.tabs.go'), code: TEMPLATE_SEND_GO },
  ];

  const statusTabs = [
    { id: 'curl', label: t('code.tabs.curl'), code: STATUS_QUERY_CURL },
    { id: 'json', label: t('code.tabs.statusJson'), code: STATUS_QUERY_RESPONSE },
  ];

  const highlights = ['endpoint', 'auth', 'domain'] as const;
  const templateReasons = ['nonEngineer', 'masking'] as const;
  const idempotencyPoints = ['omit', 'reuse', 'conflict'] as const;
  const teamSteps = ['step1', 'step2', 'step3'] as const;

  return (
    <div className="container pt-8 lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-14">
      <aside className="hidden lg:block">
        <nav aria-label={t('toc.heading')} className="sticky top-24">
          <ul className="space-y-3.5 text-sm text-text-muted">
            {tocItems.map(item => (
              <li key={item.id}>
                <a
                  href={`#${item.id}`}
                  className="focus-ring block rounded-sm hover:text-text-main"
                >
                  {item.name}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </aside>

      <article className="min-w-0">
        <header className="pb-10">
          <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.03em]">
            {t('hero.title')}
          </h1>
          <p className="mt-2 max-w-[640px] text-[14.5px] leading-[22px] text-text-muted">
            {t('hero.description')}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button asChild>
              <Link href={ROUTES.CONSOLE.DEVELOPERS}>{t('hero.primaryCta')}</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={ROUTES.CONSOLE.MAILBOXES}>{t('hero.secondaryCta')}</Link>
            </Button>
          </div>

          <nav
            aria-label={t('toc.heading')}
            className="mt-7 flex flex-wrap gap-x-5 gap-y-2.5 text-sm text-text-muted lg:hidden"
          >
            {tocItems.map(item => (
              <a
                key={item.id}
                href={`#${item.id}`}
                className="focus-ring rounded-sm underline decoration-border underline-offset-[3px] hover:text-text-main"
              >
                {item.name}
              </a>
            ))}
          </nav>
        </header>

        <DocsSection
          id="quickstart"
          title={t('quickstart.heading')}
          summary={t('quickstart.summary')}
          aside={
            <>
              <DocsCodeTabs
                tabs={directTabs}
                copyLabel={copyLabel}
                copiedLabel={copiedLabel}
                ariaLabel={t('code.aria.directSend')}
              />
              <DocsCodeTabs
                tabs={[{ id: 'response', label: t('code.tabs.json'), code: DIRECT_SEND_RESPONSE }]}
                copyLabel={copyLabel}
                copiedLabel={copiedLabel}
                ariaLabel={t('code.aria.directResponse')}
              />
            </>
          }
        >
          <Endpoint method="POST" url="https://zmail.im/v1/emails" />
          {highlights.map(key => (
            <Point
              key={key}
              title={t(`quickstart.highlights.${key}Label`)}
              body={t(`quickstart.highlights.${key}Desc`)}
            />
          ))}
          <Point
            title={t('quickstart.responseHeading')}
            body={t('quickstart.responseNote', { id: '{id}' })}
          />
        </DocsSection>

        <DocsSection
          id="templates"
          title={t('templates.heading')}
          summary={t('templates.summary')}
          aside={
            <DocsCodeTabs
              tabs={templateTabs}
              copyLabel={copyLabel}
              copiedLabel={copiedLabel}
              ariaLabel={t('code.aria.templateSend')}
            />
          }
        >
          {templateReasons.map(key => (
            <Point
              key={key}
              title={t(`templates.reasons.${key}Title`)}
              body={t(`templates.reasons.${key}Desc`)}
            />
          ))}
        </DocsSection>

        <DocsSection
          id="status-idempotency"
          title={t('status.heading')}
          summary={t('status.summary')}
          aside={
            <>
              <DocsCodeTabs
                tabs={statusTabs}
                copyLabel={copyLabel}
                copiedLabel={copiedLabel}
                ariaLabel={t('code.aria.statusQuery')}
              />
              <DocsCodeTabs
                tabs={[{ id: 'idempotency', label: t('code.tabs.curl'), code: IDEMPOTENCY_CURL }]}
                copyLabel={copyLabel}
                copiedLabel={copiedLabel}
                ariaLabel={t('status.idempotencyHeading')}
              />
            </>
          }
        >
          <Endpoint method="GET" url="https://zmail.im/v1/emails/{id}" />
          <p className={bodyClassName}>{t('status.queryDesc', { id: '{id}' })}</p>
          <div>
            <h3 className="text-[15px] font-semibold">{t('status.lifecycleHeading')}</h3>
            <dl className="mt-1">
              {STATUS_ITEMS.map(({ key, variant }) => (
                <div
                  key={key}
                  className="flex flex-col gap-1.5 border-b border-divider py-3 sm:flex-row sm:gap-4"
                >
                  <dt className="w-24 shrink-0">
                    <Badge variant={variant} className="font-mono">
                      {t(`status.statuses.${key}.name`)}
                    </Badge>
                  </dt>
                  <dd className="text-[13.5px] leading-5 text-text-subtle">
                    {t(`status.statuses.${key}.desc`)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <div>
            <h3 className="text-[15px] font-semibold">{t('status.idempotencyHeading')}</h3>
            <ul className="mt-1.5 list-disc space-y-2 pl-5 text-[14.5px] leading-[23px] text-text-subtle marker:text-text-muted">
              {idempotencyPoints.map(key => (
                <li key={key}>{t(`status.idempotencyPoints.${key}`)}</li>
              ))}
            </ul>
          </div>
        </DocsSection>

        <DocsSection
          id="auth-permissions"
          title={t('auth.heading')}
          summary={t('auth.summary')}
          aside={
            <div>
              <h3 className="text-[15px] font-semibold">{t('auth.headersHeading')}</h3>
              <dl className="mt-1">
                <div className="border-b border-divider py-3">
                  <dt className="flex flex-wrap items-center gap-2">
                    <code className="font-mono text-[12.5px] break-all">
                      {t('auth.bearerTitle')}
                    </code>
                    <Badge variant="secondary">{t('auth.bearerBadge')}</Badge>
                  </dt>
                  <dd className="mt-1 text-[13.5px] leading-5 text-text-subtle">
                    {t('auth.bearerDesc')}
                  </dd>
                </div>
                <div className="border-b border-divider py-3">
                  <dt>
                    <code className="font-mono text-[12.5px] break-all">
                      {t('auth.xApiKeyTitle')}
                    </code>
                  </dt>
                  <dd className="mt-1 text-[13.5px] leading-5 text-text-subtle">
                    {t('auth.xApiKeyDesc')}
                  </dd>
                </div>
              </dl>
            </div>
          }
        >
          <div>
            <h3 className="text-[15px] font-semibold">{t('auth.orgScopeHeading')}</h3>
            <ul className="mt-1.5 list-disc space-y-2 pl-5 text-[14.5px] leading-[23px] text-text-subtle marker:text-text-muted">
              <li>{t('auth.orgBound')}</li>
              <li>{t('auth.legacyMultiOrg')}</li>
            </ul>
          </div>
          <div>
            <Point title={t('auth.grantHeading')} body={t('auth.grantDesc')} />
            <Button asChild variant="link" className="mt-1 px-0">
              <Link href={ROUTES.CONSOLE.ADMIN_MEMBERS}>
                {t('auth.grantCta')}
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </DocsSection>

        <section id="team-mail" className={sectionClassName}>
          <h2 className="text-[19px] leading-6 font-semibold tracking-[-0.02em]">
            {t('enterprise.heading')}
          </h2>
          <p className={`mt-2 max-w-[640px] ${bodyClassName}`}>{t('enterprise.summary')}</p>
          <ol className="mt-6 grid gap-6 md:grid-cols-3">
            {teamSteps.map((step, index) => (
              <li key={step} className="min-w-0">
                <h3 className="text-[15px] font-semibold">
                  <span className="text-text-muted tabular-nums">{index + 1}. </span>
                  {t(`enterprise.steps.${step}Title`)}
                </h3>
                <p className={`mt-1.5 ${bodyClassName}`}>{t(`enterprise.steps.${step}Desc`)}</p>
              </li>
            ))}
          </ol>
        </section>
      </article>
    </div>
  );
}

/** A topic: the explanation on the left, the request or reference it explains on the right. */
function DocsSection({
  id,
  title,
  summary,
  aside,
  children,
}: {
  id: string;
  title: string;
  summary: string;
  aside: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={`${sectionClassName} grid gap-x-14 gap-y-7 xl:grid-cols-[minmax(0,520px)_minmax(0,1fr)]`}
    >
      <div className="min-w-0 space-y-5">
        <div>
          <h2 className="text-[19px] leading-6 font-semibold tracking-[-0.02em]">{title}</h2>
          <p className={`mt-2 ${bodyClassName}`}>{summary}</p>
        </div>
        {children}
      </div>
      <div className="min-w-0 space-y-4">{aside}</div>
    </section>
  );
}

function Point({ title, body }: { title: string; body: string }) {
  return (
    <div>
      <h3 className="text-[15px] font-semibold">{title}</h3>
      <p className={`mt-1 ${bodyClassName}`}>{body}</p>
    </div>
  );
}

function Endpoint({ method, url }: { method: string; url: string }) {
  return (
    <p className="rounded-xl bg-well px-3.5 py-2.5 font-mono text-[12.5px] leading-5 break-all">
      <code>
        <span className="font-semibold">{method}</span> {url}
      </code>
    </p>
  );
}
