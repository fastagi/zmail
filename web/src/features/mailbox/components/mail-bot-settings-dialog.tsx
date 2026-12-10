'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Bot, Send } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  MAIL_BOT_FILTER_MODES,
  type MailBotFilterMode,
  type MailBotSettingsInput,
} from '@/features/mailbox/ai-copilot-schemas';
import { ErrorAlert } from '@/features/mailbox/components/mail-shared';
import {
  useMailBotSettings,
  useSaveMailBotSettings,
  useTestMailBotSettings,
} from '@/features/mailbox/hooks/use-ai-copilot';
import { useT } from '@/i18n';

/** The viewer's IANA time zone, when the browser reports one. */
function viewerZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Feishu & Secretary Bot configuration dialog (`GET/PUT /api/mail-bot-settings` +
 * `POST /api/mail-bot-settings/test`).
 */
export function MailBotSettingsDialog({
  organizationId,
  open,
  onOpenChange,
}: {
  organizationId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT('mailbox');
  const idPrefix = useId();
  const settingsQuery = useMailBotSettings(organizationId, open);
  const saveMutation = useSaveMailBotSettings(organizationId);
  const testMutation = useTestMailBotSettings(organizationId);

  const [enabled, setEnabled] = useState(false);
  const [feishuWebhookUrl, setFeishuWebhookUrl] = useState('');
  const [feishuSecret, setFeishuSecret] = useState('');
  const [clearFeishuWebhook, setClearFeishuWebhook] = useState(false);
  const [whatsappWebhookUrl, setWhatsappWebhookUrl] = useState('');
  const [clearWhatsappWebhook, setClearWhatsappWebhook] = useState(false);
  const [filterMode, setFilterMode] = useState<MailBotFilterMode>('important_only');
  const [dndEnabled, setDndEnabled] = useState(true);
  const [dndStart, setDndStart] = useState('23:00');
  const [dndEnd, setDndEnd] = useState('08:00');
  const [timezone, setTimezone] = useState('Asia/Shanghai');
  const [morningBriefTime, setMorningBriefTime] = useState('09:30');
  const [eveningBriefTime, setEveningBriefTime] = useState('18:00');
  const hydratedForOpen = useRef(false);

  useEffect(() => {
    if (!open) {
      hydratedForOpen.current = false;
      return;
    }
    const data = settingsQuery.data;
    if (!data || hydratedForOpen.current) return;
    hydratedForOpen.current = true;
    setEnabled(data.enabled);
    setFeishuWebhookUrl('');
    setFeishuSecret('');
    setClearFeishuWebhook(false);
    setWhatsappWebhookUrl('');
    setClearWhatsappWebhook(false);
    setFilterMode(data.filter_mode);
    setDndEnabled(data.dnd_enabled);
    setDndStart(data.dnd_start);
    setDndEnd(data.dnd_end);
    // Until settings are first saved, the stored zone is only the server default: use the viewer's.
    setTimezone(data.updated_at ? data.timezone : (viewerZone() ?? data.timezone));
    setMorningBriefTime(data.morning_brief_time);
    setEveningBriefTime(data.evening_brief_time);
  }, [open, settingsQuery.data]);

  const buildPayload = (): MailBotSettingsInput => ({
    enabled,
    ...(!clearFeishuWebhook && feishuWebhookUrl.trim() !== ''
      ? { feishu_webhook_url: feishuWebhookUrl.trim() }
      : {}),
    ...(!clearFeishuWebhook && feishuSecret.trim() !== ''
      ? { feishu_secret: feishuSecret.trim() }
      : {}),
    ...(clearFeishuWebhook ? { clear_feishu_webhook: true } : {}),
    ...(!clearWhatsappWebhook && whatsappWebhookUrl.trim() !== ''
      ? { whatsapp_webhook_url: whatsappWebhookUrl.trim() }
      : {}),
    ...(clearWhatsappWebhook ? { clear_whatsapp_webhook: true } : {}),
    filter_mode: filterMode,
    dnd_enabled: dndEnabled,
    dnd_start: dndStart,
    dnd_end: dndEnd,
    timezone: timezone.trim() || 'Asia/Shanghai',
    morning_brief_time: morningBriefTime,
    evening_brief_time: eveningBriefTime,
  });

  const handleSave = () => {
    saveMutation.mutate(buildPayload(), {
      onSuccess: () => {
        toast.success(t('botSettings.saved'));
        onOpenChange(false);
      },
      onError: () => toast.error(t('botSettings.saveFailed')),
    });
  };

  const handleSendTest = async () => {
    try {
      if (feishuWebhookUrl.trim() !== '' || whatsappWebhookUrl.trim() !== '') {
        await saveMutation.mutateAsync(buildPayload());
      }
      await testMutation.mutateAsync({ kind: 'test' });
      toast.success(t('botSettings.testSuccess'));
    } catch {
      toast.error(t('botSettings.testFailed'));
    }
  };

  const current = settingsQuery.data;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="default" closeLabel={t('actions.close')} data-bot-settings-dialog="">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Bot className="size-5 text-brand" aria-hidden="true" />
            <DialogTitle>{t('botSettings.title')}</DialogTitle>
          </div>
          <DialogDescription>{t('botSettings.description')}</DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4 py-1">
          {settingsQuery.isPending && !current ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-44 w-full rounded-xl" />
              <Skeleton className="h-40 w-full rounded-xl" />
            </div>
          ) : settingsQuery.isError && !current ? (
            <ErrorAlert
              message={t('botSettings.loadFailed')}
              retryLabel={t('actions.retry')}
              onRetry={() => void settingsQuery.refetch()}
            />
          ) : (
            <>
              <div className="flex items-start justify-between gap-4 rounded-xl border border-border-main bg-bg-surface p-3.5">
                <div className="space-y-0.5">
                  <Label htmlFor={`${idPrefix}-enabled`} className="text-sm font-medium">
                    {t('botSettings.enabledLabel')}
                  </Label>
                  <p className="text-xs text-text-muted">{t('botSettings.enabledHint')}</p>
                </div>
                <Switch id={`${idPrefix}-enabled`} checked={enabled} onCheckedChange={setEnabled} />
              </div>

              <div className="space-y-3 rounded-xl border border-border-subtle p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold tracking-wide text-text-main uppercase">
                    {t('botSettings.feishuSection')}
                  </p>
                  {current?.feishu_webhook_configured && !clearFeishuWebhook ? (
                    <Badge variant="secondary" className="text-[11px]">
                      {t('botSettings.webhookConfigured', {
                        masked: current.feishu_webhook_masked || '••••',
                      })}
                    </Badge>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-webhook`} className="text-xs">
                    {t('botSettings.webhookLabel')}
                  </Label>
                  <Input
                    id={`${idPrefix}-webhook`}
                    type="url"
                    value={feishuWebhookUrl}
                    disabled={clearFeishuWebhook}
                    placeholder={t('botSettings.webhookPlaceholder')}
                    onChange={event => setFeishuWebhookUrl(event.target.value)}
                  />
                  {current?.feishu_webhook_configured ? (
                    <p className="text-[11px] text-text-muted">
                      {t('botSettings.webhookReplaceHint')}
                    </p>
                  ) : null}
                </div>

                {current?.feishu_webhook_configured ? (
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`${idPrefix}-clear-webhook`}
                      checked={clearFeishuWebhook}
                      onCheckedChange={checked => setClearFeishuWebhook(checked === true)}
                    />
                    <Label
                      htmlFor={`${idPrefix}-clear-webhook`}
                      className="text-xs text-text-muted"
                    >
                      {t('botSettings.clearWebhook')}
                    </Label>
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={`${idPrefix}-secret`} className="text-xs">
                      {t('botSettings.secretLabel')}
                    </Label>
                    {current?.feishu_secret_configured ? (
                      <span className="text-[11px] text-text-muted">
                        {t('botSettings.secretConfigured')}
                      </span>
                    ) : null}
                  </div>
                  <Input
                    id={`${idPrefix}-secret`}
                    type="password"
                    value={feishuSecret}
                    disabled={clearFeishuWebhook}
                    placeholder={t('botSettings.secretPlaceholder')}
                    onChange={event => setFeishuSecret(event.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-filter`} className="text-xs">
                    {t('botSettings.filterLabel')}
                  </Label>
                  <Select
                    value={filterMode}
                    onValueChange={value => setFilterMode(value as MailBotFilterMode)}
                  >
                    <SelectTrigger id={`${idPrefix}-filter`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MAIL_BOT_FILTER_MODES.map(mode => (
                        <SelectItem key={mode} value={mode}>
                          {t(`botSettings.filterModes.${mode}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-3 rounded-xl border border-border-subtle p-3.5">
                <p className="text-xs font-semibold tracking-wide text-text-main uppercase">
                  {t('botSettings.scheduleSection')}
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor={`${idPrefix}-morning`} className="text-xs">
                      {t('botSettings.morningLabel')}
                    </Label>
                    <Input
                      id={`${idPrefix}-morning`}
                      type="time"
                      value={morningBriefTime}
                      onChange={event => setMorningBriefTime(event.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${idPrefix}-evening`} className="text-xs">
                      {t('botSettings.eveningLabel')}
                    </Label>
                    <Input
                      id={`${idPrefix}-evening`}
                      type="time"
                      value={eveningBriefTime}
                      onChange={event => setEveningBriefTime(event.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${idPrefix}-tz`} className="text-xs">
                      {t('botSettings.timezoneLabel')}
                    </Label>
                    <Input
                      id={`${idPrefix}-tz`}
                      value={timezone}
                      placeholder={t('botSettings.timezonePlaceholder')}
                      onChange={event => setTimezone(event.target.value)}
                    />
                  </div>
                </div>

                <div className="flex items-start justify-between gap-4 pt-1">
                  <div className="space-y-0.5">
                    <Label htmlFor={`${idPrefix}-dnd`} className="text-xs font-medium">
                      {t('botSettings.dndLabel')}
                    </Label>
                    <p className="text-[11px] text-text-muted">{t('botSettings.dndHint')}</p>
                  </div>
                  <Switch
                    id={`${idPrefix}-dnd`}
                    checked={dndEnabled}
                    onCheckedChange={setDndEnabled}
                  />
                </div>

                {dndEnabled ? (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label htmlFor={`${idPrefix}-dnd-start`} className="text-xs">
                        {t('botSettings.dndStartLabel')}
                      </Label>
                      <Input
                        id={`${idPrefix}-dnd-start`}
                        type="time"
                        value={dndStart}
                        onChange={event => setDndStart(event.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`${idPrefix}-dnd-end`} className="text-xs">
                        {t('botSettings.dndEndLabel')}
                      </Label>
                      <Input
                        id={`${idPrefix}-dnd-end`}
                        type="time"
                        value={dndEnd}
                        onChange={event => setDndEnd(event.target.value)}
                      />
                    </div>
                  </div>
                ) : null}

                <div className="space-y-1.5 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor={`${idPrefix}-whatsapp`} className="text-xs">
                      {t('botSettings.whatsappLabel')}
                    </Label>
                    {current?.has_whatsapp_webhook && !clearWhatsappWebhook ? (
                      <Badge variant="secondary" className="text-[11px]">
                        {t('botSettings.webhookConfigured', {
                          masked: current.whatsapp_webhook_masked || '••••',
                        })}
                      </Badge>
                    ) : null}
                  </div>
                  <Input
                    id={`${idPrefix}-whatsapp`}
                    type="url"
                    value={whatsappWebhookUrl}
                    disabled={clearWhatsappWebhook}
                    placeholder={t('botSettings.whatsappPlaceholder')}
                    onChange={event => setWhatsappWebhookUrl(event.target.value)}
                  />
                  {current?.has_whatsapp_webhook ? (
                    <>
                      <p className="text-[11px] text-text-muted">
                        {t('botSettings.webhookReplaceHint')}
                      </p>
                      <div className="flex items-center gap-2">
                        <Checkbox
                          id={`${idPrefix}-clear-whatsapp`}
                          checked={clearWhatsappWebhook}
                          onCheckedChange={checked => setClearWhatsappWebhook(checked === true)}
                        />
                        <Label
                          htmlFor={`${idPrefix}-clear-whatsapp`}
                          className="text-xs text-text-muted"
                        >
                          {t('botSettings.clearWhatsappWebhook')}
                        </Label>
                      </div>
                    </>
                  ) : null}
                </div>
              </div>
            </>
          )}
        </DialogBody>

        <DialogFooter className="border-t border-border-subtle pt-3 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            icon={<Send className="size-3.5" />}
            disabled={testMutation.isPending || saveMutation.isPending}
            onClick={() => void handleSendTest()}
          >
            {testMutation.isPending ? t('botSettings.sendingTest') : t('botSettings.sendTest')}
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('actions.cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saveMutation.isPending || settingsQuery.isPending}
              onClick={handleSave}
            >
              {saveMutation.isPending ? t('botSettings.saving') : t('botSettings.save')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
