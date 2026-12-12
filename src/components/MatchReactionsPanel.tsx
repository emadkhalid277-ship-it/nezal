import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Sparkles } from 'lucide-react';
import { RoomReactionEntry } from '../types/multiplayer';
import {
  MATCH_EMOJI_REACTIONS,
  MATCH_PHRASE_REACTIONS,
  REACTION_MIN_COOLDOWN_MS,
} from '../utils/matchReactions';

interface MatchReactionsPanelProps {
  roomCode: string;
  reactions?: RoomReactionEntry[];
  disabled?: boolean;
  onSendReaction: (reactionId: string) => Promise<void>;
}

function formatReactionRoleLabel(role: RoomReactionEntry['senderRole']): string {
  if (role === 'host') return 'المضيف';
  if (role === 'guest') return 'الضيف';
  return 'مشاهد';
}

function formatReactionTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('ar-SA', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const MatchReactionsPanel: React.FC<MatchReactionsPanelProps> = ({
  roomCode,
  reactions = [],
  disabled = false,
  onSendReaction,
}) => {
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number>(0);
  const [cooldownLeftSec, setCooldownLeftSec] = useState<number>(0);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState<boolean>(true);
  const [floatingReaction, setFloatingReaction] = useState<RoomReactionEntry | null>(null);

  const lastSeenReactionIdRef = useRef<string | null>(null);
  const hasMountedForRoomRef = useRef<string | null>(null);

  useEffect(() => {
    hasMountedForRoomRef.current = null;
    lastSeenReactionIdRef.current = null;
    setFloatingReaction(null);
    setInlineError(null);
    setCooldownUntil(0);
    setCooldownLeftSec(0);
  }, [roomCode]);

  useEffect(() => {
    const latest = reactions.length > 0 ? reactions[reactions.length - 1] : null;
    if (hasMountedForRoomRef.current !== roomCode) {
      hasMountedForRoomRef.current = roomCode;
      lastSeenReactionIdRef.current = latest?.id || null;
      return;
    }
    if (!latest || latest.id === lastSeenReactionIdRef.current) {
      return;
    }
    lastSeenReactionIdRef.current = latest.id;
    setFloatingReaction(latest);
    const timer = window.setTimeout(() => {
      setFloatingReaction((curr) => (curr?.id === latest.id ? null : curr));
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [reactions, roomCode]);

  useEffect(() => {
    if (!cooldownUntil || cooldownUntil <= Date.now()) {
      setCooldownLeftSec(0);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, cooldownUntil - Date.now());
      setCooldownLeftSec(Math.ceil(remaining / 1000));
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [cooldownUntil]);

  const handleClickReaction = async (reactionId: string) => {
    const now = Date.now();
    if (disabled || sendingId || cooldownUntil > now) return;
    setSendingId(reactionId);
    setInlineError(null);
    try {
      await onSendReaction(reactionId);
      setCooldownUntil(Date.now() + REACTION_MIN_COOLDOWN_MS);
    } catch (err: unknown) {
      const apiErr = err as { status?: number; retryAfterMs?: number; message?: string };
      if (apiErr?.status === 429 && typeof apiErr.retryAfterMs === 'number' && apiErr.retryAfterMs > 0) {
        setCooldownUntil(Date.now() + apiErr.retryAfterMs);
      }
      setInlineError(apiErr?.message || 'تعذر إرسال التفاعل حالياً.');
    } finally {
      setSendingId(null);
    }
  };

  const recentReactions = [...reactions].slice(-4).reverse();
  const isCoolingDown = cooldownUntil > Date.now() && cooldownLeftSec > 0;

  return (
    <>
      {floatingReaction && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed bottom-4 left-4 sm:bottom-6 sm:left-6 z-40 max-w-[calc(100vw-2rem)] bg-[#1B1F1C]/95 text-[#FFFFFF] px-3.5 py-2.5 rounded-2xl shadow-lg border border-white/15 flex items-center gap-2.5"
        >
          <span className="text-lg leading-none shrink-0" aria-hidden="true">
            {floatingReaction.kind === 'emoji' ? floatingReaction.text : '💬'}
          </span>
          <div className="min-w-0 text-right">
            <div className="text-[11px] font-bold text-[#F07842] truncate">
              {floatingReaction.senderName} ({formatReactionRoleLabel(floatingReaction.senderRole)})
            </div>
            <div className="text-xs font-bold text-white truncate">
              {floatingReaction.text}
            </div>
          </div>
        </div>
      )}

      <section
        aria-label="التفاعلات السريعة في المباراة"
        className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-3.5 sm:p-5 shadow-xs space-y-3"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4 text-[#F07842]" />
            </span>
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                التفاعلات والرسائل السريعة
              </h2>
              <p className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                تفاعل برمز أو عبارة جاهزة مع اللاعبين والمشاهدين دون مقاطعة اللعب
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isCoolingDown && (
              <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-[#FEF2EC] dark:bg-[#2F1D16] text-[#D9632E] dark:text-[#FF9E70] border border-[#F07842]/25 font-mono tabular-nums">
                انتظر {cooldownLeftSec}ث
              </span>
            )}
            <button
              type="button"
              onClick={() => setIsExpanded((v) => !v)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#1B4232] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] cursor-pointer"
            >
              {isExpanded ? 'إخفاء الأزرار' : 'إظهار التفاعلات'}
            </button>
          </div>
        </div>

        {inlineError && (
          <div className="text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 rounded-xl px-3 py-2">
            {inlineError}
          </div>
        )}

        {isExpanded && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
              {MATCH_EMOJI_REACTIONS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled || Boolean(sendingId) || isCoolingDown}
                  aria-label={item.ariaLabel}
                  onClick={() => void handleClickReaction(item.id)}
                  className="min-h-[44px] rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#FEF2EC] dark:hover:bg-[#3A231B] border border-[#E5E8DD] dark:border-[#2B3830] hover:border-[#F07842]/50 text-xl flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span>{item.label}</span>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5 sm:gap-2">
              {MATCH_PHRASE_REACTIONS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled || Boolean(sendingId) || isCoolingDown}
                  onClick={() => void handleClickReaction(item.id)}
                  className="min-h-[44px] px-2.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#1B4232] border border-[#E5E8DD] dark:border-[#2B3830] hover:border-[#14543D]/40 text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center justify-center text-center transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {recentReactions.length > 0 && (
          <div className="pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830] grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {recentReactions.map((entry) => (
              <div
                key={entry.id}
                className="px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-[#F07842] shrink-0" />
                  <span className="font-bold text-[#14543D] dark:text-[#5CE0A4] shrink-0 truncate max-w-[110px]">
                    {entry.senderName}
                  </span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7] shrink-0">
                    {formatReactionRoleLabel(entry.senderRole)}
                  </span>
                  <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">{entry.text}</span>
                </div>
                <span className="text-[10px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7] shrink-0">
                  {formatReactionTime(entry.timestamp)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
};
