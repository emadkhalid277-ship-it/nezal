import React, { useMemo, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import { RotateCcw, Users, Home, Award, Share2, Check, Copy, Sparkles } from 'lucide-react';
import { TeamConfig, VisualEffectsSettings } from '../types/game';
import { evaluateMatchOutcome } from '../utils/matchOutcome';
import {
  AnimatedScoreCounter,
  MatchCelebrationHeader,
  useEffectiveVisualEffects,
} from '../components/GameVisualEffects';
import { getAdaptiveTextColor, useThemeMode } from '../services/themeService';
import { TeamAvatarBadge } from '../utils/teamAvatars';

interface ResultsPageProps {
  teams: TeamConfig[];
  usedCount: number;
  celebrationKey?: string;
  visualEffectsSettings?: VisualEffectsSettings;
  onPlayAgainSameTeams: () => void;
  onEditTeamsNewGame: () => void;
  onBackHome: () => void;
  onOpenAchievements?: () => void;
  rewardsLevel?: number | null;
  claimableAchievementsCount?: number;
}

export const ResultsPage: React.FC<ResultsPageProps> = ({
  teams,
  usedCount,
  celebrationKey,
  visualEffectsSettings,
  onPlayAgainSameTeams,
  onEditTeamsNewGame,
  onBackHome,
  onOpenAchievements,
  rewardsLevel = null,
  claimableAchievementsCount = 0,
}) => {
  const { isDark } = useThemeMode();
  const effects = useEffectiveVisualEffects(visualEffectsSettings);
  const outcome = evaluateMatchOutcome(teams);
  const [shareFeedback, setShareFeedback] = useState<'shared' | 'copied' | 'error' | null>(null);
  const [showSharePreview, setShowSharePreview] = useState(false);

  const resolvedCelebrationKey =
    celebrationKey ||
    `local_${usedCount}_${outcome.sortedTeams
      .map((t) => `${t.id}:${t.score}`)
      .join('_')}`;

  const recapStats = useMemo(() => {
    const top = outcome.sortedTeams[0]?.score ?? 0;
    const second = outcome.sortedTeams[1]?.score ?? 0;
    const leadMargin = outcome.isTie || outcome.isZeroScore ? 0 : Math.max(0, top - second);
    const totalPoints = outcome.sortedTeams.reduce((sum, t) => sum + (t.score || 0), 0);
    return {
      topScore: top,
      leadMargin,
      totalPoints,
    };
  }, [outcome.sortedTeams, outcome.isTie, outcome.isZeroScore]);

  const xpBreakdown = useMemo(() => {
    const matchCompleteXp = usedCount > 0 ? 30 : 0;
    const winBonusXp = !outcome.isTie && !outcome.isZeroScore && outcome.singleWinner ? 20 : 0;
    const performanceXp = Math.max(0, Math.floor((outcome.topScore || 0) / 100));
    return {
      matchCompleteXp,
      winBonusXp,
      performanceXp,
      total: matchCompleteXp + winBonusXp + performanceXp,
    };
  }, [usedCount, outcome.isTie, outcome.isZeroScore, outcome.singleWinner, outcome.topScore]);

  const shareSummaryText = useMemo(() => {
    const header = outcome.isTie
      ? `انتهت مواجهة نِزال بتعادل مثير!`
      : outcome.isZeroScore
      ? `انتهت جولة نِزال (${usedCount} سؤال)`
      : `🏆 فاز فريق «${outcome.winnerTeamName}» في نِزال!`;
    const ranksLines = outcome.sortedTeams.map((team, idx) => {
      const rank = outcome.teamRanks[idx] ?? idx + 1;
      const name = team.name?.trim() || `الفريق ${idx + 1}`;
      return `#${rank} ${name}: ${team.score} نقطة`;
    });
    const xpLine = xpBreakdown.total > 0 ? `✨ خبرة المباراة: +${xpBreakdown.total} XP` : '';
    const urlLine = typeof window !== 'undefined' ? window.location.origin : '';
    return [header, ...ranksLines, `📊 الأسئلة الملعوبة: ${usedCount}`, xpLine, urlLine]
      .filter(Boolean)
      .join('\n');
  }, [outcome, usedCount, xpBreakdown.total]);

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(shareSummaryText);
      setShareFeedback('copied');
      window.setTimeout(() => setShareFeedback(null), 2600);
    } catch {
      setShowSharePreview(true);
      setShareFeedback('error');
    }
  };

  const handleShareSummary = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'نتيجة مواجهة نِزال',
          text: shareSummaryText,
        });
        setShareFeedback('shared');
        window.setTimeout(() => setShareFeedback(null), 2600);
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }
    await handleCopySummary();
  };

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        initial={effects.motion ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="max-w-[960px] mx-auto px-3 sm:px-6 py-6 md:py-14 space-y-6"
      >
        {/* Winner / Tie Celebration Card */}
        <div
          className={`relative overflow-hidden bg-[#FFFFFF] dark:bg-[#171E1A] rounded-3xl p-4 sm:p-8 md:p-11 text-center space-y-6 shadow-xl border ${
            outcome.isTie
              ? 'border-amber-300 dark:border-amber-700/60'
              : outcome.isZeroScore
              ? 'border-[#E5E8DD] dark:border-[#2B3830]'
              : 'border-[#E5E8DD] dark:border-[#2B3830]'
          }`}
        >
          {/* Subtle Top Accent Bar */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-1.5"
            style={{
              backgroundColor: outcome.isTie
                ? '#F59E0B'
                : outcome.isZeroScore
                ? isDark ? '#2B3830' : '#E5E8DD'
                : outcome.singleWinner?.color || '#F07842',
            }}
          />

          <MatchCelebrationHeader
            outcome={outcome}
            celebrationKey={resolvedCelebrationKey}
            subtitleMeta={`تم لعب ${usedCount} سؤال`}
            effects={effects}
          />

          {/* Final Rankings List */}
          <div className="max-w-2xl mx-auto pt-1 space-y-3 text-right">
            {outcome.sortedTeams.map((team, index) => {
              const isWinner =
                team.score === outcome.topScore && outcome.topScore > 0;
              const rankNumber = outcome.teamRanks[index] ?? index + 1;
              const displayTeamName =
                team.name?.trim() || `الفريق ${index + 1}`;

              return (
                <motion.div
                  key={team.id}
                  initial={
                    effects.motion && effects.winner
                      ? { opacity: 0, y: 10 }
                      : false
                  }
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.28,
                    delay: effects.motion ? Math.min(index * 0.08, 0.32) : 0,
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  className={`relative overflow-hidden p-3.5 sm:p-5 rounded-2xl border flex items-center justify-between gap-2.5 sm:gap-4 transition-shadow ${
                    isWinner
                      ? outcome.isTie
                        ? 'bg-[#FFFBEB] dark:bg-amber-950/40 border-amber-300 dark:border-amber-700/60 shadow-sm'
                        : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#F07842]/50 shadow-sm'
                      : 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#E5E8DD] dark:border-[#2B3830]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
                    <div className="relative shrink-0">
                      <TeamAvatarBadge
                        color={team.color}
                        avatarId={team.avatarId}
                        fallbackIndex={index}
                        size="lg"
                      />
                      <span
                        className="absolute -bottom-1 -left-1 min-w-[20px] h-5 px-1 rounded-md bg-[#1B1F1C] dark:bg-[#F1F4EE] text-white dark:text-[#1B1F1C] font-mono tabular-nums text-[10px] font-extrabold flex items-center justify-center ring-2 ring-white dark:ring-[#171E1A]"
                      >
                        #{rankNumber}
                      </span>
                    </div>
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                        <span className="font-display text-sm sm:text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                          {displayTeamName}
                        </span>
                        {isWinner && (
                          <span
                            className={`text-[11px] sm:text-xs font-bold px-2 py-0.5 rounded-md shrink-0 ${
                              outcome.isTie
                                ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200'
                                : 'bg-[#FEF2EC] dark:bg-[#2F1D16] text-[#F07842]'
                            }`}
                          >
                            {outcome.isTie ? '★ متصدر مشترك' : '★ الفائز'}
                          </span>
                        )}
                      </div>
                      {team.players.length > 0 && (
                        <div className="text-[11px] sm:text-xs text-[#52574E] dark:text-[#B5BFB7] truncate">
                          اللاعبون: {team.players.join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="text-left shrink-0">
                    <AnimatedScoreCounter
                      value={team.score}
                      animateOnMount
                      motionEnabled={effects.motion && effects.winner}
                      durationMs={620}
                      className="font-mono text-xl sm:text-3xl font-extrabold"
                      style={{ color: getAdaptiveTextColor(team.color, isDark) }}
                    />
                    <div className="text-[10px] sm:text-[11px] font-medium text-[#52574E] dark:text-[#B5BFB7]">
                      نقطة
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>

          {/* Match Quick Recap Stats */}
          <div className="max-w-2xl mx-auto grid grid-cols-3 gap-2 sm:gap-3 text-center">
            <div className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830]">
              <div className="text-[10px] sm:text-[11px] font-semibold text-[#52574E] dark:text-[#B5BFB7]">
                الأسئلة الملعوبة
              </div>
              <div className="font-mono tabular-nums text-lg sm:text-2xl font-extrabold text-[#1B1F1C] dark:text-[#F1F4EE] mt-0.5">
                {usedCount}
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830]">
              <div className="text-[10px] sm:text-[11px] font-semibold text-[#52574E] dark:text-[#B5BFB7]">
                {outcome.isTie ? 'حالة المواجهة' : 'فارق الصدارة'}
              </div>
              <div className="font-mono tabular-nums text-lg sm:text-2xl font-extrabold text-[#F07842] mt-0.5">
                {outcome.isTie ? 'تعادل' : outcome.isZeroScore ? '—' : `+${recapStats.leadMargin}`}
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830]">
              <div className="text-[10px] sm:text-[11px] font-semibold text-[#52574E] dark:text-[#B5BFB7]">
                إجمالي النقاط
              </div>
              <div className="font-mono tabular-nums text-lg sm:text-2xl font-extrabold text-[#14543D] dark:text-[#5CE0A4] mt-0.5">
                {recapStats.totalPoints}
              </div>
            </div>
          </div>

          {/* Match XP Breakdown Card */}
          {xpBreakdown.total > 0 && (
            <div className="max-w-2xl mx-auto p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-right space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-[#14543D] dark:text-[#5CE0A4]">
                  <Sparkles className="w-4 h-4 text-[#F07842]" />
                  <span>الخبرة المكتسبة من هذه المباراة</span>
                </div>
                <span className="font-mono tabular-nums text-base sm:text-lg font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
                  +{xpBreakdown.total} XP
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div className="px-3 py-2 rounded-xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-between gap-2">
                  <span className="text-[#52574E] dark:text-[#B5BFB7]">إكمال المباراة</span>
                  <span className="font-mono tabular-nums font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    +{xpBreakdown.matchCompleteXp} XP
                  </span>
                </div>
                <div className="px-3 py-2 rounded-xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-between gap-2">
                  <span className="text-[#52574E] dark:text-[#B5BFB7]">مكافأة الفوز</span>
                  <span className="font-mono tabular-nums font-bold text-[#F07842]">
                    +{xpBreakdown.winBonusXp} XP
                  </span>
                </div>
                <div className="px-3 py-2 rounded-xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-between gap-2">
                  <span className="text-[#52574E] dark:text-[#B5BFB7]">نقاط الأداء</span>
                  <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300">
                    +{xpBreakdown.performanceXp} XP
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Shareable Result Summary */}
          <div className="max-w-2xl mx-auto p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-3 text-right">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  مشاركة نتيجة المواجهة
                </div>
                <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                  أرسل ملخص النقاط والخبرة لأصدقائك أو انسخه بضغطة واحدة.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleShareSummary()}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  {shareFeedback === 'shared' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Share2 className="w-3.5 h-3.5" />
                  )}
                  <span>{shareFeedback === 'shared' ? 'تمت المشاركة!' : 'مشاركة النتيجة'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopySummary()}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {shareFeedback === 'copied' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{shareFeedback === 'copied' ? 'تم النسخ!' : 'نسخ الملخص'}</span>
                </button>
              </div>
            </div>

            {shareFeedback === 'error' && (
              <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                تعذر النسخ التلقائي — يمكنك نسخ النص مباشرة من الصندوق أدناه.
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowSharePreview((v) => !v)}
              className="text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4] hover:underline cursor-pointer"
            >
              {showSharePreview ? 'إخفاء معاينة الملخص' : 'معاينة نص المشاركة'}
            </button>

            {showSharePreview && (
              <pre className="p-3 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs leading-relaxed text-[#1B1F1C] dark:text-[#F1F4EE] whitespace-pre-wrap font-sans select-all">
                {shareSummaryText}
              </pre>
            )}
          </div>

          {onOpenAchievements && (
            <div className="max-w-2xl mx-auto p-4 rounded-2xl bg-[#EAF2EE]/75 dark:bg-[#143326]/65 border border-[#14543D]/20 dark:border-[#5CE0A4]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-right">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#14543D] text-white flex items-center justify-center shrink-0">
                  <Award className="w-5 h-5 text-[#F07842]" />
                </div>
                <div className="space-y-0.5">
                  <div className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    {claimableAchievementsCount > 0
                      ? `لديك ${claimableAchievementsCount} إنجاز جاهز للاستلام الآن!`
                      : 'تفقّد إنجازاتك ومكافآتك بعد هذه الجولة'}
                  </div>
                  <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                    {rewardsLevel
                      ? `مستواك الحالي: ${rewardsLevel} · استلم النقاط وافتح الألقاب والإطارات.`
                      : 'اجمع نقاط الخبرة وافتح ألقاباً وإطارات مميزة لملفك.'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAchievements}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] hover:bg-[#14543D] hover:text-white border border-[#14543D]/25 dark:border-[#5CE0A4]/30 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] cursor-pointer transition-colors shrink-0"
              >
                المكافآت والإنجازات
              </button>
            </div>
          )}

          {/* Action Buttons */}
          <div className="pt-6 border-t border-[#E5E8DD] dark:border-[#2B3830] flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-center gap-3">
            <button
              type="button"
              onClick={onPlayAgainSameTeams}
              className="w-full sm:w-auto min-h-[48px] px-7 py-3.5 text-sm font-bold text-white bg-[#F07842] hover:bg-[#D9632E] rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-sm"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إعادة بنفس الفرق والمساعدات — فئات جديدة</span>
            </button>

            <button
              type="button"
              onClick={onEditTeamsNewGame}
              className="w-full sm:w-auto min-h-[48px] px-6 py-3.5 text-sm font-bold text-white bg-[#1B1F1C] dark:bg-[#26322B] hover:bg-[#2F3530] rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Users className="w-4 h-4 text-[#F07842]" />
              <span>تعديل الفرق وتحدي جديد</span>
            </button>

            <button
              type="button"
              onClick={onBackHome}
              className="w-full sm:w-auto min-h-[46px] px-5 py-3.5 text-sm font-semibold text-[#1B1F1C] dark:text-[#F1F4EE] bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#E5E8DD] dark:hover:bg-[#2B3830] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Home className="w-4 h-4 text-[#52574E] dark:text-[#B5BFB7]" />
              <span>الرئيسية</span>
            </button>
          </div>
        </div>
      </motion.div>
    </MotionConfig>
  );
};
