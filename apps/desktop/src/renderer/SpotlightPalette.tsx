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

    if (latestOtp && (!trimmed || /\u9a8c\u8bc1\u7801|otp|code|\u590d\u5236/i.test(trimmed))) {
      list.push({
        id: 'copy-latest-otp',
        badge: 'OTP 1-Enter',
        title: `\u590d\u5236\u6700\u65b0\u9a8c\u8bc1\u7801 ${latestOtp.code}\uff0830 \u79d2\u81ea\u52a8\u6e05\u7a7a\u526a\u8d34\u677f\uff09`,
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
        title: `\u5411 AI \u53c2\u8c0b\u63d0\u95ee\uff1a\u300c${trimmed}\u300d`,
        subtitle: '\u8de8\u6700\u591a 30 \u4e2a\u4e2a\u4eba/\u5de5\u4f5c\u90ae\u7bb1\u667a\u80fd\u68c0\u7d22\u3001\u6c47\u603b\u8d26\u5355\u4e0e\u8d77\u8349\u56de\u590d',
        run: () => {
          onAskAi(trimmed);
          onClose();
        },
      });
    } else {
      list.push(
        {
          id: 'preset-ai-important',
          badge: 'AI \u53c2\u8c0b',
          title: '\u4eca\u5929\u6709\u54ea\u4e9b\u91cd\u8981\u90ae\u4ef6\uff1f',
          subtitle: '\u4e00\u952e\u5524\u9192 AI Mail Copilot \u6c47\u603b\u9ad8\u4f18\u5f85\u529e',
          run: () => {
            onAskAi('\u4eca\u5929\u6709\u54ea\u4e9b\u91cd\u8981\u90ae\u4ef6\uff1f');
            onClose();
          },
        },
        {
          id: 'preset-ai-bill',
          badge: 'AI \u8d26\u5355',
          title: '\u67e5 Cloudflare \u8d26\u5355\u4e0e\u672c\u6708\u8ba2\u9605\u8d39\u7528',
          subtitle: '\u81ea\u52a8\u63d0\u53d6\u91d1\u989d\u5e76\u5b9a\u4f4d\u539f\u59cb\u90ae\u4ef6',
          run: () => {
            onAskAi('\u67e5 Cloudflare \u8d26\u5355');
            onClose();
          },
        }
      );
    }

    for (const hit of ftsHits) {
      list.push({
        id: `msg-${hit.accountId}-${hit.id}`,
        badge: hit.read ? '\u90ae\u4ef6' : '\u672a\u8bfb',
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
        title: '\u6253\u5f00\u4eca\u65e5\u53c2\u8c0b\u6c47\u62a5 (Morning Briefing)',
        subtitle: '\u67e5\u770b\u5f85\u529e\u8981\u52a1\u3001\u8d26\u5355\u63d0\u9192\u3001\u5171\u4eab\u90ae\u7bb1 SLA \u5065\u5eb7\u5ea6\u4e0e\u964d\u566a\u7edf\u8ba1',
        run: () => {
          onOpenBriefing();
          onClose();
        },
      },
      {
        id: 'cmd-compose',
        badge: 'Compose',
        title: '\u5feb\u901f\u5199\u4fe1 (Quick Compose)',
        subtitle: '\u4f7f\u7528\u5f53\u524d\u6fc0\u6d3b\u90ae\u7bb1\u901a\u8fc7 /v1 \u76f4\u63a5\u53d1\u4fe1',
        run: () => {
          onOpenCompose();
          onClose();
        },
      },
      {
        id: 'cmd-sync',
        badge: 'Sync',
        title: '\u7acb\u5373\u540c\u6b65\u6536\u4ef6\u7bb1 (Sync Now)',
        subtitle: '\u62c9\u53d6\u6700\u65b0\u589e\u91cf\u90ae\u4ef6\u5e76\u66f4\u65b0\u79bb\u7ebf\u5168\u6587\u7d22\u5f15',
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
            placeholder={'\u63d0\u95ee AI\uff08\u5982\uff1a\u4eca\u5929\u6709\u54ea\u4e9b\u91cd\u8981\u90ae\u4ef6\uff1f\u67e5 Cloudflare \u8d26\u5355\uff09\u3001\u79d2\u641c\u90ae\u4ef6\u6216\u4e00\u952e\u590d\u5236\u9a8c\u8bc1\u7801...'}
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
