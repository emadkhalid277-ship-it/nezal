import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  Flame,
  Layers,
  RefreshCw,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import {
  AdminPlayerMatchRecord,
  AdminPlayerSummary,
} from '../services/adminAnalyticsService';
import { formatPresenceLabel } from '../services/presenceService';
import {
  fetchSinglePlayerSeenSummaryForAdmin,
  SinglePlayerSeenSummaryForAdmin,
} from '../services/seenQuestionsService';

interface AdminPlayerDetailModalProps {
  player: AdminPlayerSummary | null;
  onClose: () => void;
}

type HistoryFilter = 'all' | 'completed' | 'online' | 'local';

function formatDateAr(millis: number | null | undefined): string {
  if (!millis) return '—';
  try {
    return new Date(millis).toLocaleDateString('ar-SA', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '—';
  }
}

function formatDateTimeAr(millis: number | null | undefined): string {
  if (!millis) return '—';
  try {
    return new Date(millis).toLocaleDateString('ar-SA', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function getOutcomeLabel(outcome: AdminPlayerMatchRecord['outcome']): {
  label: string;
  className: string;
} {
  switch (outcome) {
    case 'win':
      return { label: 'فوز', className: 'text-[#16A34A] font-bold' };
    case 'loss':
      return { label: 'خسارة', className: 'text-[#DC2626] font-bold' };
    case 'draw':
      return { label: 'تعادل', className: 'text-[#52574E] dark:text-[#B5BFB7] font-bold' };
    case 'incomplete':
    default:
      return { label: 'غير مكتملة', className: 'text-[#D97706] font-bold' };
  }
}

export const AdminPlayerDetailModal: React.FC<AdminPlayerDetailModalProps> = ({
  player,
  onClose,
}) => {
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [copiedUid, setCopiedUid] = useState(false);
  const [seenSummary, setSeenSummary] =
    useState<SinglePlayerSeenSummaryForAdmin | null>(null);
  const [loadingSeen, setLoadingSeen] = useState(false);
  const [seenError, setSeenError] = useState<string | null>(null);

  useEffect(() => {
    setHistoryFilter('all');
    setCopiedUid(false);
    setSeenSummary(null);
    setSeenError(null);
    setLoadingSeen(false);
  }, [player?.userId]);

  useEffect(() => {
    if (!player) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [player, onClose]);

  const filteredHistory = useMemo(() => {
    if (!player) return [];
    const list = player.matchHistory || [];
    if (historyFilter === 'completed') {
      return list.filter((m) => m.status === 'completed');
    }
    if (historyFilter === 'online') {
      return list.filter((m) => m.mode === 'online');
    }
    if (historyFilter === 'local') {
      return list.filter((m) => m.mode === 'local');
    }
    return list;
  }, [player, historyFilter]);

  if (!player) return null;

  const handleCopyUid = async () => {
    try {
      await navigator.clipboard.writeText(player.userId);
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleLoadSeenQuestions = async (forceRefresh = false) => {
    if (!player.isRegisteredAccount) return;
    setLoadingSeen(true);
    setSeenError(null);
    try {
      const summary = await fetchSinglePlayerSeenSummaryForAdmin(
        player.userId,
        forceRefresh
      );
      setSeenSummary(summary);
    } catch (err) {
      console.warn('Failed to fetch player seen summary:', err);
      setSeenError('تعذر جلب سجل الأسئلة المشاهدة لهذا الحساب.');
    } finally {
      setLoadingSeen(false);
    }
  };

  const roleLabel =
    player.role === 'admin'
      ? 'مشرف'
      : player.isRegisteredAccount
      ? 'حساب مسجل'
      : 'ضيف / غير مصنف';

  const presenceLabel = player.isRegisteredAccount
    ? formatPresenceLabel(player.presenceStatus)
    : 'جلسة ضيف';

  const maxCatCount = Math.max(
    1,
    ...(player.topCategories || []).map((c) => c.count)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#1B1F1C]/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`ملف اللاعب: ${player.userName}`}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-t-3xl rounded-b-none sm:rounded-2xl overflow-hidden shadow-2xl max-h-[94dvh] sm:max-h-[90dvh] flex flex-col"
      >
        {/* Top Modal Bar */}
        <div className="bg-[#1B1F1C] dark:bg-[#26322B] text-white px-4 sm:px-6 py-4 flex items-start justify-between gap-4 shrink-0">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#D5DBD0]">
              <span className="font-bold text-[#F07842]">{roleLabel}</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  player.presenceStatus !== 'offline'
                    ? 'text-[#6EE7B7] font-bold'
                    : 'text-[#D5DBD0]'
                }
              >
                {presenceLabel}
                {player.currentRoomCode ? ` (${player.currentRoomCode})` : ''}
              </span>
              {player.registeredAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    انضم {formatDateAr(player.registeredAt)}
                  </span>
                </>
              )}
            </div>
            <h3 className="font-display text-lg sm:text-xl font-bold truncate">
              {player.userName}
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#D5DBD0] font-mono">
              <span>{player.userEmail}</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={handleCopyUid}
                className="inline-flex items-center gap-1 text-[#D5DBD0] hover:text-white cursor-pointer"
                title="نسخ معرف المستخدم"
              >
                <span>{player.userId.slice(0, 14)}</span>
                {copiedUid ? (
                  <Check className="w-3 h-3 text-[#6EE7B7]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
            <span>إغلاق</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-6 bg-[#F7F8F1] dark:bg-[#1E2722]">
          {/* Timestamps Strip */}
          <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#52574E] dark:text-[#B5BFB7]">
            <div className="flex flex-wrap items-center gap-2">
              <span>
                آخر دخول:{' '}
                <strong className="font-mono tabular-nums text-[#1B1F1C] dark:text-[#F1F4EE]">
                  {formatDateTimeAr(player.lastLoginAt)}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                آخر مباراة:{' '}
                <strong className="font-mono tabular-nums text-[#1B1F1C] dark:text-[#F1F4EE]">
                  {formatDateTimeAr(player.lastPlayedAt)}
                </strong>
              </span>
            </div>
            <div className="font-mono tabular-nums">
              آخر 7 أيام:{' '}
              <strong className="text-[#14543D] dark:text-[#5CE0A4]">{player.matchesLast7d}</strong>
              {' · '}
              آخر 30 يوماً:{' '}
              <strong className="text-[#14543D] dark:text-[#5CE0A4]">{player.matchesLast30d}</strong>
            </div>
          </div>

          {/* 6-Card Personal Performance Grid */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3.5">
            <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7]">
                <span>إجمالي المباريات</span>
                <Trophy className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4]" />
              </div>
              <div className="font-mono tabular-nums text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                {player.totalMatches}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                محلي {player.localMatches} · أونلاين {player.onlineMatches} · إتمام{' '}
                {player.completionRate}%
              </div>
            </div>

            <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7]">
                <span>نسبة الفوز والنتائج</span>
                <Target className="w-3.5 h-3.5 text-[#16A34A]" />
              </div>
              <div className="font-mono tabular-nums text-2xl font-bold text-[#14543D] dark:text-[#5CE0A4]">
                {player.winRate}%
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                <span className="text-[#16A34A] font-bold">{player.winsCount} ف</span>
                {' · '}
                <span className="text-[#DC2626]">{player.lossesCount} خ</span>
                {' · '}
                <span>{player.drawsCount} ت</span>
              </div>
            </div>

            <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7]">
                <span>مجموع النقاط المسجلة</span>
                <Layers className="w-3.5 h-3.5 text-[#F07842]" />
              </div>
              <div className="font-mono tabular-nums text-2xl font-bold text-[#F07842]">
                {player.totalPointsScored.toLocaleString('en-US')}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                متوسط {player.avgPointsPerMatch} · أعلى نتيجة{' '}
                {player.highestMatchScore}
              </div>
            </div>

            <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7]">
                <span>سلاسل الانتصار</span>
                <Flame className="w-3.5 h-3.5 text-[#D97706]" />
              </div>
              <div className="font-mono tabular-nums text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                {player.bestWinStreak}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                أطول سلسلة {player.bestWinStreak} · الحالية {player.currentWinStreak}
              </div>
            </div>

            <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7]">
                <span>دقة إجابات الأونلاين</span>
                <Target className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4]" />
              </div>
              <div className="font-mono tabular-nums text-2xl font-bold text-[#14543D] dark:text-[#5CE0A4]">
                {player.onlineAccuracyRate !== null
                  ? `${player.onlineAccuracyRate}%`
                  : '—'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                {player.onlineQuestionsAnswered > 0 ? (
                  <>
                    صح {player.onlineCorrectAnswers} · خطأ{' '}
                    {player.onlineWrongAnswers} · وقت {player.onlineTimeouts}
                  </>
                ) : (
                  'لا توجد جولات أونلاين مسجلة'
                )}
              </div>
            </div>

            <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7]">
                <span>نشاط المحتوى والمشاهدة</span>
                <Eye className="w-3.5 h-3.5 text-[#52574E] dark:text-[#B5BFB7]" />
              </div>
              <div className="font-mono tabular-nums text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                {player.contributionsCount}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                مقبولة {player.approvedContributionsCount} · قوائم{' '}
                {player.customListsCount} · مشاهدة {player.spectatedMatchesCount}
              </div>
            </div>
          </div>

          {/* Favorite Categories + Seen Questions Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Top Categories */}
            <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  أكثر الفئات التي لعبها
                </h4>
                <span className="font-mono tabular-nums text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                  أعلى {player.topCategories.length}
                </span>
              </div>
              {player.topCategories.length === 0 ? (
                <p className="text-xs text-[#52574E] dark:text-[#B5BFB7] py-4 text-center">
                  لم يختر هذا الحساب أي فئات بعد في الفترة المحددة.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {player.topCategories.map((cat) => {
                    const widthPct = Math.round((cat.count / maxCatCount) * 100);
                    return (
                      <div key={cat.categoryName} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                            {cat.categoryName}
                          </span>
                          <span className="font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4] font-bold">
                            {cat.count}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#F3F5E9] dark:bg-[#1E2722] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#14543D]"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* On-demand Seen Questions Card */}
            <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl p-4 space-y-3 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    سجل الأسئلة المشاهدة للحساب
                  </h4>
                  <p className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                    استعلام مستهدف عند الطلب للحفاظ على حصة قاعدة البيانات.
                  </p>
                </div>
                {player.isRegisteredAccount && (
                  <button
                    type="button"
                    disabled={loadingSeen}
                    onClick={() => handleLoadSeenQuestions(Boolean(seenSummary))}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F3F5E9] dark:bg-[#1E2722] hover:bg-[#E5E8DD]/60 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${loadingSeen ? 'animate-spin' : ''}`}
                    />
                    <span>{seenSummary ? 'تحديث' : 'جلب الإحصائية'}</span>
                  </button>
                )}
              </div>

              {!player.isRegisteredAccount ? (
                <p className="text-xs text-[#52574E] dark:text-[#B5BFB7] py-4 text-center">
                  لا يتوفر تتبع أسئلة لحسابات الضيوف غير المسجلة.
                </p>
              ) : seenError ? (
                <p className="text-xs text-[#DC2626] py-3">{seenError}</p>
              ) : !seenSummary ? (
                <p className="text-xs text-[#52574E] dark:text-[#B5BFB7] py-4 text-center">
                  اضغط «جلب الإحصائية» لعرض عدد الأسئلة الفريدة التي شاهدها اللاعب.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-center bg-[#F3F5E9] dark:bg-[#1E2722] rounded-lg p-2.5">
                    <div>
                      <div className="text-[10px] text-[#52574E] dark:text-[#B5BFB7]">أسئلة فريدة</div>
                      <div className="font-mono tabular-nums text-base font-bold text-[#14543D] dark:text-[#5CE0A4]">
                        {seenSummary.uniqueSeenCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#52574E] dark:text-[#B5BFB7]">مرات الظهور</div>
                      <div className="font-mono tabular-nums text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                        {seenSummary.totalAppearances}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#52574E] dark:text-[#B5BFB7]">فئات متفاعلة</div>
                      <div className="font-mono tabular-nums text-base font-bold text-[#F07842]">
                        {seenSummary.categoriesCount}
                      </div>
                    </div>
                  </div>
                  {seenSummary.topCategories.length > 0 && (
                    <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] flex flex-wrap gap-x-3 gap-y-1">
                      {seenSummary.topCategories.map((tc) => (
                        <span key={tc.category}>
                          {tc.category}:{' '}
                          <strong className="font-mono tabular-nums text-[#1B1F1C] dark:text-[#F1F4EE]">
                            {tc.count}
                          </strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Match History Section */}
          <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  سجل المباريات ({filteredHistory.length})
                </h4>
                <p className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                  جميع المباريات المطابقة للفلاتر الزمنية ونوع اللعب المختار حالياً.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1 bg-[#F3F5E9] dark:bg-[#1E2722] p-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830]">
                {(
                  [
                    { id: 'all', label: 'الكل' },
                    { id: 'completed', label: 'المكتملة' },
                    { id: 'online', label: 'أونلاين' },
                    { id: 'local', label: 'محلي' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setHistoryFilter(tab.id)}
                    className={`min-h-[36px] sm:min-h-[30px] px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      historyFilter === tab.id
                        ? 'bg-[#14543D] text-white'
                        : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredHistory.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#52574E] dark:text-[#B5BFB7]">
                لا توجد مباريات مسجلة لهذا اللاعب ضمن هذا التصفية.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-right text-xs whitespace-nowrap">
                  <thead className="sticky top-0 bg-[#F3F5E9] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7] border-b border-[#E5E8DD] dark:border-[#2B3830]">
                    <tr>
                      <th className="py-2 px-3 font-bold">التاريخ</th>
                      <th className="py-2 px-3 font-bold">الوضع</th>
                      <th className="py-2 px-3 font-bold">الفريق / الخصم</th>
                      <th className="py-2 px-3 font-bold">النتيجة</th>
                      <th className="py-2 px-3 font-bold">الحالة</th>
                      <th className="py-2 px-3 font-bold">الأسئلة</th>
                      <th className="py-2 px-3 font-bold">الفئات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830]">
                    {filteredHistory.slice(0, 50).map((m) => {
                      const outcomeMeta = getOutcomeLabel(m.outcome);
                      return (
                        <tr
                          key={m.matchKey}
                          className="hover:bg-[#F3F5E9]/40 transition-colors"
                        >
                          <td className="py-2 px-3 font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                            {formatDateTimeAr(m.date)}
                          </td>
                          <td className="py-2 px-3 font-bold">
                            <span
                              className={
                                m.mode === 'online'
                                  ? 'text-[#F07842]'
                                  : 'text-[#14543D] dark:text-[#5CE0A4]'
                              }
                            >
                              {m.mode === 'online' ? 'أونلاين' : 'محلي'}
                            </span>
                            {m.roomCode ? (
                              <span className="font-mono text-[10px] text-[#52574E] dark:text-[#B5BFB7] mr-1">
                                ({m.roomCode})
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2 px-3 text-[#1B1F1C] dark:text-[#F1F4EE]">
                            <span className="font-bold">{m.teamName}</span>
                            <span className="text-[#52574E] dark:text-[#B5BFB7]"> ضد </span>
                            <span>{m.opponentLabel}</span>
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                            {m.playerScore} - {m.opponentScore}
                          </td>
                          <td className={`py-2 px-3 ${outcomeMeta.className}`}>
                            {outcomeMeta.label}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                            {m.questionsPlayed}
                            {m.correctAnswers + m.wrongAnswers + m.timeoutsCount > 0 && (
                              <span className="text-[10px] text-[#14543D] dark:text-[#5CE0A4] mr-1">
                                ({m.correctAnswers}✓)
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-[#52574E] dark:text-[#B5BFB7] max-w-[220px] truncate">
                            {m.categories.length > 0
                              ? m.categories.join('، ')
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
