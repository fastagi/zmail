import { Logo } from '@/components/ui/icons';
import { getT } from '@/i18n/server';
import { cn } from '@/utils';

const mailboxAddress = 'support@atlas.example';
const addresses = ['support', 'billing', 'news'] as const;
const rows = ['maya', 'receipt', 'domain', 'thanks'] as const;

/**
 * A shared inbox drawn with theme tokens: the addresses, the list, and one conversation that
 * someone has taken. It is a picture, so assistive technology gets one label instead of its parts.
 */
export async function InboxPreview() {
  const t = await getT('site.preview');

  return (
    <div
      role="img"
      aria-label={t('label')}
      className="border border-b-0 border-border-strong bg-bg-surface text-[13px] leading-5 text-text-main select-none"
    >
      <div aria-hidden="true">
        <div className="flex h-11 items-center gap-2.5 border-b border-border-main px-4">
          <Logo className="size-4 text-brand" />
          <span className="font-medium">{mailboxAddress}</span>
          <span className="label-mono ml-auto text-text-muted">{t('shared')}</span>
        </div>
        <div className="grid md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-cols-[180px_minmax(0,5fr)_minmax(0,7fr)]">
          <div className="border-r border-border-main p-3 max-lg:hidden">
            <p className="label-mono px-2.5 py-2 text-text-muted">{t('addresses')}</p>
            {addresses.map((address, index) => (
              <p
                key={address}
                className={cn(
                  'rounded-md px-2.5 py-2',
                  index === 0 ? 'bg-block text-block-ink' : 'text-text-subtle'
                )}
              >
                {address}@
              </p>
            ))}
          </div>

          <div className="border-border-main md:border-r">
            {rows.map((row, index) => (
              <div
                key={row}
                className={cn(
                  'border-b border-dashed border-border-main px-4 py-3.5 last:border-b-0',
                  index === 0 && 'bg-row-selected'
                )}
              >
                <p className="flex items-baseline justify-between gap-3">
                  <span className={cn('truncate', index < 2 && 'font-semibold')}>
                    {t(`rows.${row}.from`)}
                  </span>
                  <span className="label-mono shrink-0 text-text-muted">
                    {t(`rows.${row}.state`)}
                  </span>
                </p>
                <p className="truncate text-text-muted">{t(`rows.${row}.subject`)}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-col max-md:hidden">
            <div className="flex items-center justify-between gap-4 border-b border-border-main px-6 py-4">
              <p className="truncate text-[17px] leading-6 font-medium tracking-[-0.02em]">
                {t('rows.maya.subject')}
              </p>
              <span className="label-mono shrink-0 text-brand">{t('assigned')}</span>
            </div>
            <Message from="support@" time="10:02" body={t('sent')} />
            <Message from={t('rows.maya.from')} time="10:24" body={t('reply')} />
            <div className="mt-auto px-6 py-5">
              <p className="flex items-center justify-between gap-4 rounded-md border border-border-strong py-1.5 pr-1.5 pl-3.5">
                <span className="truncate">
                  {t('draft')}
                  <span className="ml-0.5 inline-block h-4 w-px translate-y-[3px] bg-brand" />
                </span>
                <span className="shrink-0 rounded-md bg-block px-3 py-1.5 font-medium text-block-ink">
                  {t('send')}
                </span>
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Message({ from, time, body }: { from: string; time: string; body: string }) {
  return (
    <div className="border-b border-dashed border-border-main px-6 py-4">
      <p className="flex items-baseline justify-between gap-3">
        <span className="font-medium">{from}</span>
        <span className="label-mono text-text-muted">{time}</span>
      </p>
      <p className="mt-1 text-text-subtle">{body}</p>
    </div>
  );
}
