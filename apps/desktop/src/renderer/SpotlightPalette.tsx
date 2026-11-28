import { useEffect, useMemo, useRef, useState } from 'react';
import type { UnreadOtpSummary } from '../main/otp-extractor.ts';
import type { CachedMailMessage, ZmailDesktopBridge } from '../shared/ipc-channels.ts';

export interface SpotlightPaletteProps {
  open: boolean;
  messages: readonly CachedMailMessage[];
  latestOtp: UnreadOtpSummary | null;
  bridge?: ZmailDesktopBridge;
  onClose: () => void;
  onCopyOtp: (otp: UnreadOtpSummary) => void;
  onAskAi: (question: string) => void;
  onJumpToMessage: (messageId: string, accountId: string) => void;
  onOpenBriefing: () => void;
  onOpenCompose: () => void;
  onSyncNow: () => void;
}

interface SpotlightActionItem {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  run: () => void;
}

export function SpotlightPalette({
  open,
  messages,
  latestOtp,
  bridge,
  onClose,
  onCopyOtp,
  onAskAi,
  onJumpToMessage,
  onOpenBriefing,
  onOpenCompose,
  onSyncNow,
}: SpotlightPaletteProps) {
  const [query, setQuery] = useState('');
  const [ftsHits, setFtsHits] = useState<CachedMailMessage[]>([]);
  const [elapsedMs, setElapsedMs] = useState<number>(0.2);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setFtsHits(messages.filter((m) => m.placement === 'default').slice(0, 4));
      setElapsedMs(0.2);
      return;
    }
    let cancelled = false;
    if (bridge) {
      void bridge.searchLocal({ query: trimmed, limit: 5 }).then((res) => {
        if (cancelled) return;
        setFtsHits(res.hits.map((h) => h.message));
        setElapsedMs(res.elapsedMs);
      });
    } else {
      const t0 = performance.now();
      const lower = trimmed.toLowerCase();
      const matched = messages
        .filter(
          (m) =>
            m.placement === 'default' &&
            (m.subject.toLowerCase().includes(lower) ||
              m.from.toLowerCase().includes(lower) ||
              m.bodyText.toLowerCase().includes(lower))
        )
        .slice(0, 5);
      setFtsHits(matched);
      setElapsedMs(Number((performance.now() - t0).toFixed(2)));
    }
    return () => {
      cancelled = true;
    };
  }, [bridge, messages, open, query]);

  const items = useMemo<SpotlightActionItem[]>(() => {
    const list: SpotlightActionItem[] = [];
    const trimmed = query.trim();

    if (latestOtp && (!trimmed || /验证码|otp|code|复制/i.test(trimmed))) {
      list.push({
        id: 'copy-latest-otp',
        badge: 'OTP 1-Enter',
        title: `复制最新验证码 ${latestOtp.code}（30 秒自动清空剪贴板）`,
        subtitle: `${latestOtp.from} · ${latestOtp.subject}`,
        run: () => {
          onCopyOtp(latestOtp);
          onClose();
        },
      });
    }

    if (trimmed) {
      list.push({
        id: 'ask-ai-query',
        badge: 'AI Copilot ⌘J',
        title: `向 AI 参谋提问：「${trimmed}」`,
        subtitle: '跨最多 30 个个人/工作邮箱智能检索、汇总账单与起草回复',
        run: () => {
          onAskAi(trimmed);
          onClose();
        },
      });
    } else {
      list.push(
        {
          id: 'preset-ai-important',
          badge: 'AI 参谋',
          title: '今天有哪些重要邮件？',
          subtitle: '一键唤醒 AI Mail Copilot 汇总高优待办',
          run: () => {
            onAskAi('今天有哪些重要邮件？');
            onClose();
          },
        },
        {
          id: 'preset-ai-bill',
          badge: 'AI 账单',
          title: '查 Cloudflare 账单与本月订阅费用',
          subtitle: '自动提取金额并定位原始邮件',
          run: () => {
            onAskAi('查 Cloudflare 账单');
            onClose();
          },
        }
      );
    }

    for (const hit of ftsHits) {
      list.push({
        id: `msg-${hit.accountId}-${hit.id}`,
        badge: hit.read ? '邮件' : '未读',
        title: hit.subject,
        subtitle: `${hit.from} — ${hit.snippet.slice(0, 68)}`,
        run: () => {
          onJumpToMessage(String(hit.id), hit.accountId);
          onClose();
        },
      });
    }

    list.push(
      {
        id: 'cmd-briefing',
        badge: 'Briefing',
        title: '打开今日参谋汇报 (Morning Briefing)',
        subtitle: '查看待办要务、账单提醒、共享邮箱 SLA 健康度与降噪统计',
        run: () => {
          onOpenBriefing();
          onClose();
        },
      },
      {
        id: 'cmd-compose',
        badge: 'Compose',
        title: '快速写信 (Quick Compose)',
        subtitle: '使用当前激活邮箱通过 /v1 直接发信',
        run: () => {
          onOpenCompose();
          onClose();
        },
      },
      {
        id: 'cmd-sync',
        badge: 'Sync',
        title: '立即同步收件箱 (Sync Now)',
        subtitle: '拉取最新增量邮件并更新离线全文索引',
        run: () => {
          onSyncNow();
          onClose();
        },
      }
    );

    return list;
  }, [ftsHits, latestOtp, onAskAi, onClose, onCopyOtp, onJumpToMessage, onOpenBriefing, onOpenCompose, onSyncNow, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, latestOtp?.messageId]);

  if (!open) return null;

  const safeIndex = Math.min(activeIndex, Math.max(0, items.length - 1));

  return (
    <div
      className="modal-backdrop spotlight-backdrop"
      role="dialog"
      aria-label="Zmail Spotlight Command Bar"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="spotlight-card">
        <div className="spotlight-input-row">
          <span className="spotlight-glyph">⌘</span>
          <input
            ref={inputRef}
            type="text"
            aria-label="Spotlight unified input"
            placeholder="提问 AI（如：今天有哪些重要邮件？查 Cloudflare 账单）、秒搜邮件或一键复制验证码..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                items[safeIndex]?.run();
              }
            }}
          />
          <span className="status-pill">FTS {elapsedMs.toFixed(1)} ms</span>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Esc
          </button>
        </div>

        <div className="spotlight-list" role="listbox">
          {items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={idx === safeIndex}
              className={idx === safeIndex ? 'spotlight-item active' : 'spotlight-item'}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={item.run}
            >
              <span className="spotlight-badge">{item.badge}</span>
              <span className="spotlight-item-body">
                <span className="spotlight-item-title">{item.title}</span>
                <span className="spotlight-item-sub">{item.subtitle}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
