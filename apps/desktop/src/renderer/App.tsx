import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MAIL_UI_MAX_CONNECTED_ACCOUNTS,
  MAIL_UI_PROVIDER_PRESETS,
  MailShell,
  buildReplyPayload,
  computeTotalUnread,
  computeUnreadByAccount,
  createMailUiAgent,
  detectProviderFromEmail,
  resolveReplySenderAccount,
  type MailUiAccount,
  type MailUiComposePayload,
  type MailUiMessage,
  type WorkspaceMode,
} from '@zmail/mail-ui';
import { findLatestUnreadOtp, type UnreadOtpSummary } from '../main/otp-extractor.ts';
import type { CachedMailMessage, MailPlacement, ZmailDesktopBridge } from '../shared/ipc-channels.ts';
import {
  INITIAL_ACCOUNTS,
  PRODUCTION_API_BASE,
  SEED_MESSAGES,
  buildLocalBriefing,
  fetchMailBriefingOnV1,
  loginWithPasswordOnV1,
  patchMessageOnV1,
  sendMessageOnV1,
  syncInboxFromV1,
  type AiMailCitation,
  type AiReplyDraftSuggestion,
  type DesktopAccountConfig,
  type MailBriefingSnapshot,
} from './api.ts';
import { BriefingView } from './BriefingView.tsx';
import { DesktopAiChatPane } from './DesktopAiChatPane.tsx';
import { DesktopTopbar } from './DesktopTopbar.tsx';
import { ComposeModal, QuickConnectModal, type QuickConnectSubmit } from './QuickConnectModal.tsx';
import { SpotlightPalette } from './SpotlightPalette.tsx';
import { useDesktopEffects } from './useDesktopEffects.ts';

declare global {
  interface Window {
    zmailDesktop?: ZmailDesktopBridge;
  }
}

function toMailUiAccount(acct: DesktopAccountConfig, syncing: boolean, activeId: string | null): MailUiAccount {
  return {
    id: acct.id,
    email: acct.email,
    displayName: acct.displayName,
    providerId: acct.providerId ?? detectProviderFromEmail(acct.email)?.preset.id ?? 'custom',
    kind: acct.workspace === 'work' ? 'hosted' : 'external',
    mode: acct.workspace,
    unreadCount: acct.unreadCount,
    syncStatus: syncing && (!activeId || activeId === acct.id) ? 'syncing' : 'synced',
    canSend: true,
  };
}

function toMailUiMessage(msg: CachedMailMessage, emailMap: ReadonlyMap<string, string>): MailUiMessage {
  return {
    id: String(msg.id),
    threadId: String(msg.threadId),
    accountId: msg.accountId,
    accountEmail: emailMap.get(msg.accountId),
    from: msg.from,
    to: msg.to,
    cc: msg.cc,
    subject: msg.subject,
    snippet: msg.snippet,
    bodyText: msg.bodyText,
    receivedAt: msg.createdAt,
    read: msg.read,
    starred: msg.starred,
    archived: msg.placement === 'archive',
    attachmentCount: msg.attachmentCount,
  };
}

export function App() {
  const bridge = window.zmailDesktop;
  const [surface, setSurface] = useState<'inbox' | 'briefing'>('inbox');
  const [mode, setMode] = useState<WorkspaceMode>('work');
  const [accounts, setAccounts] = useState<DesktopAccountConfig[]>(INITIAL_ACCOUNTS);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [searchElapsedMs, setSearchElapsedMs] = useState<number | null>(null);
  const [messages, setMessages] = useState<CachedMailMessage[]>(SEED_MESSAGES);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(SEED_MESSAGES[1] ? String(SEED_MESSAGES[1].id) : null);
  const [syncStatus, setSyncStatus] = useState(`Ready · ${PRODUCTION_API_BASE}`);
  const [isSyncing, setIsSyncing] = useState(false);
  const [composeDraft, setComposeDraft] = useState<MailUiComposePayload | null>(null);
  const [composeToText, setComposeToText] = useState('');
  const [connectOpen, setConnectOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotPrompt, setCopilotPrompt] = useState<{ id: number; text: string } | null>(null);
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [liveBriefing, setLiveBriefing] = useState<MailBriefingSnapshot | null>(null);

  const emailMap = useMemo(() => new Map(accounts.map((a) => [a.id, a.email])), [accounts]);
  const mailUiAccounts = useMemo(() => accounts.map((a) => toMailUiAccount(a, isSyncing, selectedAccountId)), [accounts, isSyncing, selectedAccountId]);
  const mailUiMessages = useMemo(() => messages.map((m) => toMailUiMessage(m, emailMap)), [messages, emailMap]);
  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) ?? accounts.find((a) => a.workspace === mode) ?? accounts[0] ?? null,
    [accounts, mode, selectedAccountId]
  );
  const totalUnread = useMemo(() => computeTotalUnread(computeUnreadByAccount(mailUiMessages, mailUiAccounts), mailUiAccounts), [mailUiAccounts, mailUiMessages]);
  const latestOtp = useMemo(() => findLatestUnreadOtp(messages), [messages]);
  const briefing = useMemo(() => liveBriefing ?? buildLocalBriefing(messages, accounts), [accounts, liveBriefing, messages]);

  useEffect(() => {
    if (bridge) void bridge.setBadgeCount(totalUnread);
  }, [bridge, totalUnread]);

  const loadLocalMessages = useCallback(async (accountId: string | null, queryText: string) => {
    const trimmed = queryText.trim();
    if (bridge) {
      if (trimmed) {
        const result = await bridge.searchLocal({ query: trimmed, accountId: accountId ?? undefined, limit: 80 });
        setMessages(result.hits.map((hit) => hit.message));
        setSearchElapsedMs(result.elapsedMs);
      } else {
        setMessages(await bridge.listMessages({ accountId: accountId ?? undefined, limit: 80 }));
        setSearchElapsedMs(null);
      }
      return;
    }
    const lower = trimmed.toLowerCase();
    setMessages(SEED_MESSAGES.filter((m) => (!accountId || m.accountId === accountId) && (!lower || `${m.subject} ${m.from} ${m.bodyText}`.toLowerCase().includes(lower))));
    setSearchElapsedMs(lower ? 0.2 : null);
  }, [bridge]);

  const patchCachedMessage = useCallback(async (messageId: string, patch: { read?: boolean; starred?: boolean; placement?: MailPlacement }) => {
    const target = messages.find((item) => String(item.id) === messageId);
    if (!target) return;
    const updated: CachedMailMessage = { ...target, ...patch };
    setMessages((prev) => prev.map((item) => (item.id === target.id ? updated : item)));
    setLiveBriefing(null);
    if (!bridge) return;
    await bridge.upsertMessages([updated]);
    const token = await bridge.getAuthToken(target.accountId);
    const acct = accounts.find((item) => item.id === target.accountId);
    if (token && acct) {
      await patchMessageOnV1({ apiBaseUrl: acct.apiBaseUrl, bearerToken: token, organizationId: acct.organizationId, messageId: target.id, patch }).catch(() => undefined);
    }
  }, [accounts, bridge, messages]);

  const handleSelectMessage = useCallback((messageId: string) => {
    setSelectedMessageId(messageId);
    const found = messages.find((item) => String(item.id) === messageId);
    if (found && !found.read) void patchCachedMessage(messageId, { read: true });
  }, [messages, patchCachedMessage]);

  const jumpToMessage = useCallback((messageId: string, fallbackAccountId?: string) => {
    const agent = createMailUiAgent({ accounts: mailUiAccounts, messages: mailUiMessages, initialMode: mode });
    const res = agent.act({ type: 'focus_message', messageId });
    agent.destroy();
    setSurface('inbox');
    setSearchText('');
    if (res.ok) {
      setMode(res.snapshot.mode);
      setSelectedAccountId(res.snapshot.activeAccountId);
    } else if (fallbackAccountId) {
      const acct = accounts.find((a) => a.id === fallbackAccountId);
      if (acct) setMode(acct.workspace);
      setSelectedAccountId(fallbackAccountId);
    }
    handleSelectMessage(messageId);
  }, [accounts, handleSelectMessage, mailUiAccounts, mailUiMessages, mode]);

  const handleCopyOtp = useCallback(async (otp: UnreadOtpSummary) => {
    if (bridge) {
      await bridge.copySecretToClipboard({ text: otp.code, clearAfterMs: 30_000 });
      await bridge.notify({ title: `\u5df2\u590d\u5236\u9a8c\u8bc1\u7801 ${otp.code}`, body: '30 \u79d2\u540e\u81ea\u52a8\u6e05\u7a7a\u526a\u8d34\u677f', silent: true });
    } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(otp.code).catch(() => undefined);
    }
    void patchCachedMessage(String(otp.messageId), { read: true });
    setSyncStatus(`\u5df2\u590d\u5236\u9a8c\u8bc1\u7801 ${otp.code}\uff0830s \u81ea\u52a8\u6e05\u7406\u526a\u8d34\u677f\uff09`);
  }, [bridge, patchCachedMessage]);

  const handleSyncNow = useCallback(async () => {
    if (!activeAccount || isSyncing) return;
    setIsSyncing(true);
    setSyncStatus(`Syncing ${activeAccount.email} via ${activeAccount.apiBaseUrl}...`);
    try {
      const token = bridge ? await bridge.getAuthToken(activeAccount.id) : null;
      if (!token) {
        setLiveBriefing(await fetchMailBriefingOnV1({ apiBaseUrl: activeAccount.apiBaseUrl, bearerToken: null, fallbackMessages: messages, fallbackAccounts: accounts }));
        setSyncStatus('Local smart index refreshed (sign in via + Connect for live /v1 sync).');
        return;
      }
      const cursor = bridge ? await bridge.getDeltaCursor(activeAccount.id) : { accountId: activeAccount.id, token: null, updatedAt: null };
      const synced = await syncInboxFromV1({ accountId: activeAccount.id, apiBaseUrl: activeAccount.apiBaseUrl, bearerToken: token, organizationId: activeAccount.organizationId, cursor: cursor.token });
      if (bridge && synced.messages.length > 0) {
        await bridge.upsertMessages(synced.messages);
        await bridge.setDeltaCursor({ accountId: activeAccount.id, token: synced.nextCursor, updatedAt: new Date().toISOString() });
      }
      await loadLocalMessages(selectedAccountId, searchText);
      setLiveBriefing(await fetchMailBriefingOnV1({ apiBaseUrl: activeAccount.apiBaseUrl, bearerToken: token, organizationId: activeAccount.organizationId, fallbackMessages: messages, fallbackAccounts: accounts }));
      setSyncStatus(`Synced ${synced.messages.length} messages from ${activeAccount.apiBaseUrl}`);
    } catch (err) {
      setSyncStatus(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setIsSyncing(false);
    }
  }, [accounts, activeAccount, bridge, isSyncing, loadLocalMessages, messages, searchText, selectedAccountId]);

  const openNewCompose = useCallback(() => {
    setComposeDraft({ mode: 'new', fromAccountId: activeAccount?.id ?? '', fromEmail: activeAccount?.email ?? '', to: [], subject: '', bodyText: '' });
    setComposeToText('');
  }, [activeAccount]);

  const onSyncCallback = useCallback(() => void handleSyncNow(), [handleSyncNow]);
  const onToggleCopilot = useCallback(() => setCopilotOpen((prev) => !prev), []);
  const onOpenCopilot = useCallback(() => setCopilotOpen(true), []);
  const onToggleSpotlight = useCallback(() => setSpotlightOpen((prev) => !prev), []);
  const onOpenBriefing = useCallback(() => setSurface('briefing'), []);

  useDesktopEffects({
    bridge,
    activeAccount,
    selectedAccountId,
    searchText,
    totalUnread,
    briefing,
    loadLocalMessages,
    openNewCompose,
    onSyncNow: onSyncCallback,
    onToggleCopilot,
    onOpenCopilot,
    onToggleSpotlight,
    onOpenBriefing,
    onStatusChange: setSyncStatus,
  });

  const openReplyOrForward = useCallback((message: MailUiMessage, replyMode: 'reply' | 'forward') => {
    const sender = resolveReplySenderAccount(message, mailUiAccounts);
    const payload = buildReplyPayload(message, mailUiAccounts, replyMode);
    if (!payload) return;
    setComposeDraft({ ...payload, fromAccountId: sender?.id ?? payload.fromAccountId, fromEmail: sender?.email ?? payload.fromEmail });
    setComposeToText(payload.to.join(', '));
  }, [mailUiAccounts]);

  const handleOpenAiReplyDraft = useCallback((draft: AiReplyDraftSuggestion) => {
    setComposeDraft({ mode: 'reply', fromAccountId: draft.accountId, fromEmail: draft.fromEmail, to: draft.to, subject: draft.subject, bodyText: draft.bodyText, inReplyToMessageId: draft.messageId });
    setComposeToText(draft.to.join(', '));
  }, []);

  const handleBulkArchive = useCallback(async (messageIds: string[]) => {
    const idSet = new Set(messageIds);
    const updated = messages.filter((m) => idSet.has(String(m.id))).map((m) => ({ ...m, placement: 'archive' as MailPlacement, read: true }));
    if (updated.length === 0) return;
    setMessages((prev) => prev.map((m) => (idSet.has(String(m.id)) ? { ...m, placement: 'archive', read: true } : m)));
    setLiveBriefing(null);
    if (bridge) await bridge.upsertMessages(updated);
    setSyncStatus(`\u5df2\u6279\u91cf\u5f52\u6863 ${updated.length} \u5c01\u90ae\u4ef6`);
  }, [bridge, messages]);

  const handleQuickConnect = async (submit: QuickConnectSubmit) => {
    if (accounts.length >= MAIL_UI_MAX_CONNECTED_ACCOUNTS) return;
    const email = submit.email.trim().toLowerCase();
    if (!email.includes('@')) return setSyncStatus('Enter a valid email address to connect.');
    const accountId = `acct-${submit.preset.id}-${Date.now()}`;
    let tokenToStore = submit.secret.trim();
    let orgId = submit.organizationId || undefined;
    if (submit.useV1PasswordLogin && tokenToStore) {
      try {
        const res = await loginWithPasswordOnV1({ apiBaseUrl: submit.apiBaseUrl, email, password: submit.secret });
        tokenToStore = res.accessToken;
        orgId = orgId ?? res.organizationId;
      } catch (err) {
        return setSyncStatus(err instanceof Error ? err.message : 'Direct /v1 login failed');
      }
    }
    setAccounts((prev) => [...prev, { id: accountId, email, displayName: `${email.split('@')[0]} (${submit.preset.shortLabel})`, workspace: submit.mode, providerId: submit.preset.id, organizationId: orgId, apiBaseUrl: submit.apiBaseUrl, unreadCount: 0 }]);
    setMode(submit.mode);
    setSelectedAccountId(accountId);
    setConnectOpen(false);
    if (bridge && tokenToStore) await bridge.setAuthToken({ accountId, token: tokenToStore });
    if (bridge && !submit.useV1PasswordLogin && submit.preset.authStrategy === 'oauth2') {
      await bridge.openOAuthUrl({ url: `${submit.apiBaseUrl}/v1/auth/oauth/start?provider=${encodeURIComponent(submit.preset.id)}&redirect_uri=${encodeURIComponent('zmail://oauth/callback')}&account=${encodeURIComponent(accountId)}` });
    }
    setSyncStatus(`Connected ${email} -> ${submit.apiBaseUrl}`);
  };

  const handleSendCompose = async () => {
    const recipients = composeToText.split(',').map((s) => s.trim()).filter(Boolean);
    if (!composeDraft?.subject.trim() || recipients.length === 0) return;
    const senderAcct = accounts.find((a) => a.id === composeDraft.fromAccountId) ?? activeAccount;
    const token = senderAcct && bridge ? await bridge.getAuthToken(senderAcct.id) : null;
    if (senderAcct && token) {
      await sendMessageOnV1({ apiBaseUrl: senderAcct.apiBaseUrl, bearerToken: token, organizationId: senderAcct.organizationId, to: recipients, subject: composeDraft.subject.trim(), bodyText: composeDraft.bodyText });
    }
    setSyncStatus(`Sent "${composeDraft.subject.trim()}" from ${composeDraft.fromEmail}`);
    setComposeDraft(null);
    setComposeToText('');
  };

  const askCopilot = (text: string) => { setCopilotOpen(true); setCopilotPrompt({ id: Date.now(), text }); };

  return (
    <div className="desktop-root">
      <DesktopTopbar
        surface={surface}
        totalUnread={totalUnread}
        actionRequiredCount={briefing.kpis.actionRequiredCount}
        syncStatus={syncStatus}
        searchElapsedMs={searchElapsedMs}
        latestOtp={latestOtp}
        copilotOpen={copilotOpen}
        onChangeSurface={setSurface}
        onCopyOtp={(otp) => void handleCopyOtp(otp)}
        onOpenSpotlight={() => setSpotlightOpen(true)}
        onToggleCopilot={onToggleCopilot}
        onOpenConnect={() => setConnectOpen(true)}
        onOpenCompose={openNewCompose}
      />
      <div className="desktop-workspace-row">
        <div className="desktop-shell-host">
          {surface === 'briefing' ? (
            <BriefingView briefing={briefing} isRefreshing={isSyncing} onRefresh={onSyncCallback} onOpenMessage={jumpToMessage} onDraftReply={handleOpenAiReplyDraft} onArchiveNoise={(ids) => void handleBulkArchive(ids)} onAskCopilot={askCopilot} />
          ) : (
            <MailShell
              mode={mode}
              onModeChange={(nextMode) => { setMode(nextMode); setSelectedAccountId(null); }}
              accounts={mailUiAccounts}
              messages={mailUiMessages}
              selectedAccountId={selectedAccountId}
              onSelectAccount={setSelectedAccountId}
              selectedMessageId={selectedMessageId}
              onSelectMessage={handleSelectMessage}
              searchQuery={searchText}
              onSearchChange={setSearchText}
              isSyncing={isSyncing}
              onSyncNow={onSyncCallback}
              onConnectAccount={() => setConnectOpen(true)}
              onReply={(m) => openReplyOrForward(m, 'reply')}
              onForward={(m) => openReplyOrForward(m, 'forward')}
              onArchive={(m) => void patchCachedMessage(m.id, { placement: 'archive' })}
              onToggleStar={(m) => void patchCachedMessage(m.id, { starred: !m.starred })}
              maxConnectedAccounts={MAIL_UI_MAX_CONNECTED_ACCOUNTS}
            />
          )}
        </div>
        <DesktopAiChatPane
          open={copilotOpen}
          accounts={accounts}
          messages={messages}
          activeApiBaseUrl={activeAccount?.apiBaseUrl ?? PRODUCTION_API_BASE}
          activeOrgId={activeAccount?.organizationId}
          getBearerToken={async () => (bridge && activeAccount ? bridge.getAuthToken(activeAccount.id) : null)}
          externalPrompt={copilotPrompt}
          onClose={() => setCopilotOpen(false)}
          onSelectCitation={(cit: AiMailCitation) => jumpToMessage(cit.messageId, cit.accountId)}
          onConfirmBulkArchive={(ids) => void handleBulkArchive(ids)}
          onOpenReplyDraft={handleOpenAiReplyDraft}
        />
      </div>
      <SpotlightPalette open={spotlightOpen} messages={messages} latestOtp={latestOtp} bridge={bridge} onClose={() => setSpotlightOpen(false)} onCopyOtp={(otp) => void handleCopyOtp(otp)} onAskAi={askCopilot} onJumpToMessage={jumpToMessage} onOpenBriefing={onOpenBriefing} onOpenCompose={openNewCompose} onSyncNow={onSyncCallback} />
      {connectOpen && <QuickConnectModal presets={MAIL_UI_PROVIDER_PRESETS} accountCount={accounts.length} maxAccounts={MAIL_UI_MAX_CONNECTED_ACCOUNTS} defaultApiBaseUrl={activeAccount?.apiBaseUrl ?? PRODUCTION_API_BASE} onClose={() => setConnectOpen(false)} onSubmit={(p) => void handleQuickConnect(p)} />}
      {composeDraft && <ComposeModal draft={composeDraft} toText={composeToText} onToTextChange={setComposeToText} onChangeDraft={setComposeDraft} onClose={() => setComposeDraft(null)} onSend={() => void handleSendCompose()} />}
    </div>
  );
}
