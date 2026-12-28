import React, { useMemo, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import {
  Award,
  Check,
  Clock,
  Gift,
  Lock,
  Pin,
  PinOff,
  Sparkles,
  Store,
  Trophy,
  Zap,
} from 'lucide-react';
import {
  ACHIEVEMENT_CATEGORY_LABELS,
  RARITY_META,
  computeLevelFromXp,
  getAchievementById,
  getAllRewardItems,
  getRewardItemById,
  getRewardTypeLabel,
} from '../data/achievementsAndRewards';
import type {
  AchievementCategory,
  AchievementEvaluation,
  DailyChallengeEvaluation,
  PlayerPublicRewards,
  RewardItemDefinition,
} from '../types/rewards';
import { getTimeUntilNextDailyResetLabel } from '../data/dailyChallenges';
import type { RewardsSettings } from '../services/rewardsSettingsService';
import { PlayerAvatar } from './PlayerAvatar';
import { PinnedBadgesRow } from './PinnedBadgesRow';
import { renderRewardIcon } from './RewardIcon';
import { AlertBanner } from './ui';

type PanelTab = 'achievements' | 'shop' | 'locker';

interface RewardsAndAchievementsPanelProps {
  displayName: string;
  photoURL?: string | null;
  avatarPreset?: string | null;
  rewardsState: PlayerPublicRewards;
  evaluations: AchievementEvaluation[];
  dailyEvaluations?: DailyChallengeEvaluation[];
  rewardsSettings?: RewardsSettings;
  busyActionId?: string | null;
  feedback?: { type: 'success' | 'error'; text: string } | null;
  onDismissFeedback?: () => void;
  onClaimAchievement: (achievementId: string) => void;
  onClaimAll: (achievementIds: string[]) => void;
  onClaimDailyChallenge?: (challengeId: string) => void;
  onPurchaseReward: (rewardId: string) => void;
  onEquipReward: (type: 'title' | 'frame', rewardId: string | null) => void;
  onTogglePinBadge?: (rewardId: string) => void;
}

export const RewardsAndAchievementsPanel: React.FC<
  RewardsAndAchievementsPanelProps
> = ({
  displayName,
  photoURL,
  avatarPreset,
  rewardsState,
  evaluations,
  dailyEvaluations = [],
  rewardsSettings,
  busyActionId = null,
  feedback = null,
  onDismissFeedback,
  onClaimAchievement,
  onClaimAll,
  onClaimDailyChallenge,
  onPurchaseReward,
  onEquipReward,
  onTogglePinBadge,
}) => {
  const rewardsEnabled = rewardsSettings?.enabled !== false;
  const shopEnabled = rewardsEnabled && rewardsSettings?.shopEnabled !== false;
  const xpMultiplier =
    rewardsSettings && Number.isFinite(rewardsSettings.xpMultiplier)
      ? Math.min(5, Math.max(0.5, rewardsSettings.xpMultiplier))
      : 1;
  const pointsMultiplier =
    rewardsSettings && Number.isFinite(rewardsSettings.pointsMultiplier)
      ? Math.min(5, Math.max(0.5, rewardsSettings.pointsMultiplier))
      : 1;
  const hasMultiplierBonus = xpMultiplier !== 1 || pointsMultiplier !== 1;
  const announcementText = rewardsSettings?.announcementText?.trim() || '';

  const [activeTab, setActiveTab] = useState<PanelTab>('achievements');
  const [categoryFilter, setCategoryFilter] = useState<
    'all' | AchievementCategory
  >('all');

  const levelInfo = useMemo(
    () => computeLevelFromXp(rewardsState.xp),
    [rewardsState.xp]
  );

  const unlockedSet = useMemo(
    () => new Set(rewardsState.unlockedRewardIds),
    [rewardsState.unlockedRewardIds]
  );

  const claimableEvaluations = useMemo(
    () => evaluations.filter((e) => e.claimable),
    [evaluations]
  );

  const completedCount = useMemo(
    () => evaluations.filter((e) => e.unlocked).length,
    [evaluations]
  );

  const pinnedIds = useMemo(
    () => rewardsState.pinnedBadgeIds || [],
    [rewardsState.pinnedBadgeIds]
  );
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const claimableDailyCount = useMemo(
    () => dailyEvaluations.filter((d) => d.claimable).length,
    [dailyEvaluations]
  );
  const dailyResetLabel = useMemo(() => getTimeUntilNextDailyResetLabel(), []);

  const equippedTitleItem = getRewardItemById(rewardsState.equippedTitleId);
  const equippedFrameItem = getRewardItemById(rewardsState.equippedFrameId);

  const filteredEvaluations = useMemo(() => {
    const base =
      categoryFilter === 'all'
        ? evaluations
        : evaluations.filter((e) => e.definition.category === categoryFilter);
    // Prioritize claimable first, then in-progress closest to done, then claimed
    return [...base].sort((a, b) => {
      if (a.claimable !== b.claimable) return a.claimable ? -1 : 1;
      if (a.claimed !== b.claimed) return a.claimed ? 1 : -1;
      return b.progressPct - a.progressPct;
    });
  }, [evaluations, categoryFilter]);

  const allRewardItems = useMemo(
    () => getAllRewardItems(),
    [rewardsSettings?.customItems]
  );

  const shopItems = useMemo(
    () => allRewardItems.filter((item) => item.source === 'shop'),
    [allRewardItems]
  );
  const titleItems = useMemo(
    () => allRewardItems.filter((item) => item.type === 'title'),
    [allRewardItems]
  );
  const frameItems = useMemo(
    () => allRewardItems.filter((item) => item.type === 'frame'),
    [allRewardItems]
  );
  const badgeItems = useMemo(
    () => allRewardItems.filter((item) => item.type === 'badge'),
    [allRewardItems]
  );

  const isClaimAllBusy = busyActionId === '__claim_all__';

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6">
        {/* Admin Announcement / Status Banner */}
        {announcementText && (
          <div className="p-4 rounded-2xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-[#14543D] dark:text-[#5CE0A4] shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm font-bold text-[#14543D] dark:text-[#D9F4E7] leading-relaxed">
              {announcementText}
            </div>
          </div>
        )}

        {!rewardsEnabled && (
          <AlertBanner tone="warning">
            استلام المكافآت الجديدة متوقف مؤقتاً من قِبل الإدارة. يمكنك متابعة تقدمك وعناصر خزانتك بشكل طبيعي.
          </AlertBanner>
        )}

        {hasMultiplierBonus && rewardsEnabled && (
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#C24B18] dark:text-[#F69B71] bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/30 rounded-2xl px-4 py-2.5">
            <Zap className="w-4 h-4 shrink-0" />
            <span>
              مضاعف نشط حالياً:{' '}
              {xpMultiplier !== 1 && (
                <span className="font-mono tabular-nums mx-1">
                  الخبرة {xpMultiplier}×
                </span>
              )}
              {xpMultiplier !== 1 && pointsMultiplier !== 1 && '·'}
              {pointsMultiplier !== 1 && (
                <span className="font-mono tabular-nums mx-1">
                  نقاط نِزال {pointsMultiplier}×
                </span>
              )}
            </span>
          </div>
        )}

        {/* Level, XP & Balance Hero */}
        <section className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-5 sm:p-7 shadow-xs space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex items-center gap-4 min-w-0">
              <PlayerAvatar
                displayName={displayName}
                photoURL={photoURL}
                avatarPreset={avatarPreset}
                frameId={rewardsState.equippedFrameId}
                size="lg"
              />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-xl sm:text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                    {displayName}
                  </h2>
                  <span className="font-mono tabular-nums text-xs font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
                    المستوى {levelInfo.level}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#52574E] dark:text-[#B5BFB7]">
                  <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    {equippedTitleItem?.label || 'لاعب نِزال'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{levelInfo.rankLabel}</span>
                  {equippedFrameItem && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{equippedFrameItem.label}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Key Summary Figures (clean unboxed metrics with tabular numerals) */}
            <div className="flex flex-wrap items-center gap-5 sm:gap-7 lg:shrink-0">
              <div className="space-y-0.5">
                <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                  نقاط نِزال
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono tabular-nums text-2xl font-extrabold text-[#F07842]">
                    {rewardsState.rewardPoints.toLocaleString('en-US')}
                  </span>
                  <span className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92]">
                    نقطة
                  </span>
                </div>
              </div>

              <div className="w-px h-9 bg-[#E5E8DD] dark:bg-[#2B3830] hidden sm:block" />

              <div className="space-y-0.5">
                <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                  الإنجازات المفتوحة
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="font-mono tabular-nums text-2xl font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
                    {completedCount}
                  </span>
                  <span className="font-mono tabular-nums text-sm font-bold text-[#666B62] dark:text-[#8E9A92]">
                    / {evaluations.length}
                  </span>
                </div>
              </div>

              <div className="w-px h-9 bg-[#E5E8DD] dark:bg-[#2B3830] hidden sm:block" />

              <div className="space-y-0.5">
                <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                  نقاط الخبرة
                </div>
                <div className="font-mono tabular-nums text-2xl font-extrabold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  {levelInfo.totalXp.toLocaleString('en-US')}
                </div>
              </div>
            </div>
          </div>

          {/* XP Progress Bar */}
          <div className="space-y-2 pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                {levelInfo.isMaxLevel
                  ? 'وصلت إلى أعلى مستوى في نِزال!'
                  : `التقدّم نحو المستوى ${levelInfo.level + 1}`}
              </span>
              <span className="font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7] font-bold">
                {levelInfo.isMaxLevel
                  ? '100%'
                  : `${levelInfo.xpIntoLevel} / ${levelInfo.xpNeededForNext} خبرة (${levelInfo.progressPct}%)`}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#F3F5E9] dark:bg-[#1E2722] overflow-hidden border border-[#E5E8DD]/70 dark:border-[#2B3830]">
              <motion.div
                initial={false}
                animate={{ width: `${levelInfo.progressPct}%` }}
                transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                className="h-full rounded-full bg-gradient-to-l from-[#F07842] to-[#14543D]"
              />
            </div>
          </div>

          {/* Claimable Rewards Strip */}
          {claimableEvaluations.length > 0 && (
            <div className="p-4 rounded-2xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#F07842] text-white flex items-center justify-center shrink-0">
                  <Gift className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    لديك{' '}
                    <span className="font-mono tabular-nums text-[#C24B18] dark:text-[#F69B71]">
                      {claimableEvaluations.length}
                    </span>{' '}
                    {claimableEvaluations.length === 1
                      ? 'مكافأة جاهزة للاستلام'
                      : 'مكافآت جاهزة للاستلام'}
                  </div>
                  <div className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                    استلمها الآن لرفع مستواك وإضافة نقاط نِزال إلى رصيدك.
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(busyActionId) || !rewardsEnabled}
                onClick={() =>
                  onClaimAll(claimableEvaluations.map((e) => e.definition.id))
                }
                data-testid="claim-all-achievements-btn"
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#F07842] hover:bg-[#D9632E] disabled:opacity-55 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors shrink-0 shadow-xs"
              >
                <Sparkles className="w-4 h-4" />
                <span>
                  {!rewardsEnabled
                    ? 'متوقف مؤقتاً'
                    : isClaimAllBusy
                    ? 'جاري الاستلام...'
                    : 'استلام الكل'}
                </span>
              </button>
            </div>
          )}
        </section>

        {feedback && (
          <AlertBanner
            tone={feedback.type === 'success' ? 'success' : 'error'}
            onDismiss={onDismissFeedback}
          >
            {feedback.text}
          </AlertBanner>
        )}

        {/* Section Tabs */}
        <div
          role="tablist"
          aria-label="أقسام المكافآت والإنجازات"
          className="inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] shadow-xs w-full sm:w-auto"
        >
          {(
            [
              {
                id: 'achievements' as const,
                label: 'الإنجازات',
                icon: Trophy,
                count:
                  claimableEvaluations.length + claimableDailyCount > 0
                    ? claimableEvaluations.length + claimableDailyCount
                    : undefined,
              },
              { id: 'shop' as const, label: 'متجر المكافآت', icon: Store, count: undefined },
              {
                id: 'locker' as const,
                label: 'الألقاب والإطارات',
                icon: Award,
                count: undefined,
              },
            ] as Array<{
              id: PanelTab;
              label: string;
              icon: React.ComponentType<{ className?: string }>;
              count?: number;
            }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 sm:flex-initial min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#14543D] text-white shadow-xs'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] hover:bg-[#F3F5E9] dark:hover:bg-[#1E2722]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="whitespace-nowrap">{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded-md leading-none ${
                      active
                        ? 'bg-[#F07842] text-white'
                        : 'bg-[#FEF2EC] dark:bg-[#2F1D16] text-[#C24B18] dark:text-[#F69B71]'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TAB 1: ACHIEVEMENTS */}
        {activeTab === 'achievements' && (
          <div className="space-y-5">
            {/* Rotating Daily Challenges Strip */}
            {dailyEvaluations.length > 0 && (
              <section
                aria-label="تحديات اليوم المتجددة"
                className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-4 sm:p-5 space-y-4 shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/30 flex items-center justify-center shrink-0">
                      <Zap className="w-4 h-4 text-[#F07842]" />
                    </div>
                    <div>
                      <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                        تحديات اليوم
                      </h3>
                      <p className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                        3 تحديات متجددة يومياً لمكافآت خبرة ونقاط إضافية
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7] bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] px-3 py-1.5 rounded-xl font-mono tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-[#F07842]" />
                    <span>{dailyResetLabel}</span>
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {dailyEvaluations.map((ev) => {
                    const def = ev.definition;
                    const isBusy = busyActionId === `daily_${def.id}`;
                    return (
                      <article
                        key={def.id}
                        className={`rounded-2xl p-4 border flex flex-col justify-between gap-3 ${
                          ev.claimable
                            ? 'bg-[#FFFBF8] dark:bg-[#231B17] border-[#F07842]'
                            : ev.claimed
                            ? 'bg-[#F3F8F5] dark:bg-[#14251E] border-[#14543D]/30 dark:border-[#5CE0A4]/30'
                            : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830]'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center shrink-0 text-[#F07842]">
                            {renderRewardIcon(def.iconKey, 'w-4 h-4')}
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <h4 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                              {def.title}
                            </h4>
                            <p className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] leading-relaxed">
                              {def.description}
                            </p>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-bold font-mono tabular-nums">
                              <span className="text-[#1B1F1C] dark:text-[#F1F4EE]">
                                {ev.current.toLocaleString('en-US')} / {ev.target.toLocaleString('en-US')}
                              </span>
                              <span className="text-[#52574E] dark:text-[#B5BFB7]">
                                {ev.progressPct}%
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-[#FFFFFF] dark:bg-[#171E1A] overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  ev.completed
                                    ? 'bg-[#14543D] dark:bg-[#5CE0A4]'
                                    : 'bg-[#F07842]'
                                }`}
                                style={{ width: `${ev.progressPct}%` }}
                              />
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#E5E8DD]/70 dark:border-[#2B3830]">
                            <div className="text-[11px] font-bold font-mono tabular-nums flex items-center gap-1.5">
                              <span className="text-[#14543D] dark:text-[#5CE0A4]">
                                +{Math.max(1, Math.round(def.xpReward * xpMultiplier))} XP
                              </span>
                              <span className="text-[#666B62]">·</span>
                              <span className="text-[#C24B18] dark:text-[#F69B71]">
                                +{Math.max(1, Math.round(def.pointsReward * pointsMultiplier))} ن
                              </span>
                            </div>

                            {ev.claimable && onClaimDailyChallenge ? (
                              <button
                                type="button"
                                disabled={isBusy || !rewardsEnabled}
                                onClick={() => onClaimDailyChallenge(def.id)}
                                className="min-h-[34px] px-3 py-1 rounded-xl bg-[#F07842] hover:bg-[#D9632E] disabled:opacity-55 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <Gift className="w-3 h-3" />
                                <span>{isBusy ? 'جاري...' : 'استلام'}</span>
                              </button>
                            ) : ev.claimed ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4]">
                                <Check className="w-3.5 h-3.5" />
                                <span>تم</span>
                              </span>
                            ) : (
                              <span className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92]">
                                اليوم
                              </span>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Category Filters */}
            <div className="flex flex-wrap items-center gap-2">
              {(Object.keys(ACHIEVEMENT_CATEGORY_LABELS) as (
                | 'all'
                | AchievementCategory
              )[]).map((cat) => {
                const selected = categoryFilter === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#EAF2EE] dark:bg-[#143326] border-[#14543D]/30 dark:border-[#5CE0A4]/35 text-[#14543D] dark:text-[#5CE0A4]'
                        : 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7] hover:border-[#14543D]/25'
                    }`}
                  >
                    {ACHIEVEMENT_CATEGORY_LABELS[cat]}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredEvaluations.map((ev) => {
                const def = ev.definition;
                const rarity = RARITY_META[def.rarity];
                const unlockedReward = def.unlocksRewardId
                  ? getRewardItemById(def.unlocksRewardId)
                  : null;
                const isBusy = busyActionId === def.id || isClaimAllBusy;

                return (
                  <article
                    key={def.id}
                    className={`bg-[#FFFFFF] dark:bg-[#171E1A] rounded-2xl p-4 sm:p-5 border transition-shadow flex flex-col justify-between gap-4 ${
                      ev.claimable
                        ? 'border-[#F07842] shadow-sm'
                        : ev.claimed
                        ? 'border-[#14543D]/30 dark:border-[#5CE0A4]/30'
                        : 'border-[#E5E8DD] dark:border-[#2B3830]'
                    }`}
                  >
                    <div className="flex items-start gap-3.5">
                      <div
                        className={`w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0 ${rarity.accentBgClass} ${rarity.borderClass} ${rarity.textClass}`}
                      >
                        {renderRewardIcon(def.iconKey, 'w-6 h-6')}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                            {def.title}
                          </h3>
                          <span
                            className={`text-[11px] font-bold ${rarity.textClass}`}
                          >
                            {rarity.label}
                          </span>
                        </div>
                        <p className="text-xs text-[#52574E] dark:text-[#B5BFB7] leading-relaxed">
                          {def.description}
                        </p>
                      </div>
                    </div>

                    {/* Progress & Reward Footer */}
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-bold">
                          <span className="font-mono tabular-nums text-[#1B1F1C] dark:text-[#F1F4EE]">
                            {ev.current.toLocaleString('en-US')} /{' '}
                            {ev.target.toLocaleString('en-US')} {def.unitLabel}
                          </span>
                          <span className="font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                            {ev.progressPct}%
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-[#F3F5E9] dark:bg-[#1E2722] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              ev.unlocked
                                ? 'bg-[#14543D] dark:bg-[#5CE0A4]'
                                : 'bg-[#F07842]'
                            }`}
                            style={{ width: `${ev.progressPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-[#E5E8DD] dark:border-[#2B3830] flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                          <span className="font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4]">
                            +{Math.max(1, Math.round(def.xpReward * xpMultiplier))} خبرة
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-[#C24B18] dark:text-[#F69B71]">
                            +{Math.max(1, Math.round(def.pointsReward * pointsMultiplier))} نقطة
                          </span>
                          {unlockedReward && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#1B1F1C] dark:text-[#F1F4EE]">
                                {getRewardTypeLabel(unlockedReward.type)}:{' '}
                                {unlockedReward.label}
                              </span>
                            </>
                          )}
                        </div>

                        {ev.claimable ? (
                          <button
                            type="button"
                            disabled={isBusy || !rewardsEnabled}
                            onClick={() => onClaimAchievement(def.id)}
                            className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#F07842] hover:bg-[#D9632E] disabled:opacity-55 disabled:cursor-not-allowed text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
                          >
                            <Gift className="w-3.5 h-3.5" />
                            <span>
                              {!rewardsEnabled
                                ? 'متوقف مؤقتاً'
                                : isBusy
                                ? 'جاري...'
                                : 'استلام المكافأة'}
                            </span>
                          </button>
                        ) : ev.claimed ? (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4]">
                            <Check className="w-4 h-4" />
                            <span>مكتمل ومستلم</span>
                          </span>
                        ) : (
                          <span className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92]">
                            قيد التقدم
                          </span>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 2: REWARDS SHOP */}
        {activeTab === 'shop' && (
          <div className="space-y-4">
            {!shopEnabled && (
              <AlertBanner tone="warning">
                متجر المكافآت مغلق مؤقتاً من قِبل الإدارة. يمكنك الاستمرار في تفعيل العناصر التي تمتلكها بالفعل.
              </AlertBanner>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52574E] dark:text-[#B5BFB7]">
              <span>
                استبدل نقاط نِزال المكتسبة من الإنجازات لفتح ألقاب وإطارات حصرية.
              </span>
              <span className="font-mono tabular-nums font-bold text-[#C24B18] dark:text-[#F69B71]">
                رصيدك الحالي: {rewardsState.rewardPoints.toLocaleString('en-US')} نقطة
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {shopItems.map((item) => {
                const owned = unlockedSet.has(item.id);
                const equipped =
                  (item.type === 'title' &&
                    rewardsState.equippedTitleId === item.id) ||
                  (item.type === 'frame' &&
                    rewardsState.equippedFrameId === item.id);
                const cost = item.costPoints || 0;
                const canAfford = rewardsState.rewardPoints >= cost;
                const rarity = RARITY_META[item.rarity];
                const isBusy = busyActionId === item.id;

                return (
                  <article
                    key={item.id}
                    className={`bg-[#FFFFFF] dark:bg-[#171E1A] rounded-2xl p-5 border flex flex-col justify-between gap-4 ${
                      equipped
                        ? 'border-[#14543D] dark:border-[#5CE0A4]'
                        : 'border-[#E5E8DD] dark:border-[#2B3830]'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center gap-3.5">
                        {item.type === 'frame' ? (
                          <PlayerAvatar
                            displayName={displayName}
                            photoURL={photoURL}
                            avatarPreset={avatarPreset}
                            frameId={item.id}
                            size="md"
                          />
                        ) : (
                          <div
                            className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${rarity.accentBgClass} ${rarity.borderClass} ${rarity.textClass}`}
                          >
                            {renderRewardIcon(item.iconKey || (item.type === 'badge' ? 'trophy' : 'award'), 'w-5 h-5')}
                          </div>
                        )}
                        <div className="min-w-0">
                          <h3 className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                            {item.label}
                          </h3>
                          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7] flex items-center gap-1.5">
                            <span>{getRewardTypeLabel(item.type)}</span>
                            <span aria-hidden="true">·</span>
                            <span className={rarity.textClass}>{rarity.label}</span>
                          </div>
                        </div>
                      </div>
                      <p className="text-xs text-[#52574E] dark:text-[#B5BFB7] leading-relaxed">
                        {item.description}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-between gap-2">
                      {owned ? (
                        item.type === 'badge' ? (
                          <div className="w-full min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] border border-[#14543D]/30 dark:border-[#5CE0A4]/35">
                            <Check className="w-4 h-4" />
                            <span>مملوك في خزانتك</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              onEquipReward(
                                item.type === 'frame' ? 'frame' : 'title',
                                equipped ? null : item.id
                              )
                            }
                            className={`w-full min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                              equipped
                                ? 'bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] border border-[#14543D]/30 dark:border-[#5CE0A4]/35'
                                : 'bg-[#14543D] hover:bg-[#0E3F2D] text-white'
                            }`}
                          >
                            {equipped ? (
                              <>
                                <Check className="w-4 h-4" />
                                <span>مفعّل حالياً</span>
                              </>
                            ) : (
                              <span>تفعيل الآن</span>
                            )}
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          disabled={!canAfford || isBusy || !shopEnabled}
                          onClick={() => onPurchaseReward(item.id)}
                          className={`w-full min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors ${
                            canAfford && shopEnabled
                              ? 'bg-[#F07842] hover:bg-[#D9632E] text-white cursor-pointer shadow-xs'
                              : 'bg-[#F3F5E9] dark:bg-[#1E2722] text-[#666B62] dark:text-[#8E9A92] border border-[#E5E8DD] dark:border-[#2B3830] cursor-not-allowed'
                          }`}
                        >
                          {(!canAfford || !shopEnabled) && <Lock className="w-3.5 h-3.5" />}
                          <span className="font-mono tabular-nums">
                            {!shopEnabled
                              ? 'المتجر مغلق مؤقتاً'
                              : isBusy
                              ? 'جاري الفتح...'
                              : `فتح مقابل ${cost} نقطة`}
                          </span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: LOCKER (TITLES, FRAMES & PINNED SHOWCASE) */}
        {activeTab === 'locker' && (
          <div className="space-y-7">
            {/* Pinned Badges Showcase Preview */}
            {onTogglePinBadge && (
              <section className="p-4 sm:p-5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    <Pin className="w-4 h-4 text-[#F07842]" />
                    <span>واجهة العناصر المثبتة</span>
                    <span className="font-mono tabular-nums text-xs text-[#14543D] dark:text-[#5CE0A4]">
                      ({pinnedIds.length} / 3)
                    </span>
                  </div>
                  <p className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                    ثبّت حتى 3 أوسمة أو ألقاب أو إطارات مملوكة لتظهر بجانب اسمك في الملف الشخصي ولوحة المتصدرين.
                  </p>
                </div>
                {pinnedIds.length > 0 ? (
                  <PinnedBadgesRow badgeIds={pinnedIds} size="sm" showLabels />
                ) : (
                  <span className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92]">
                    لم تثبّت أي عناصر بعد
                  </span>
                )}
              </section>
            )}

            {/* Avatar Frames */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base sm:text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  إطارات الأفاتار
                </h3>
                {rewardsState.equippedFrameId && (
                  <button
                    type="button"
                    disabled={Boolean(busyActionId)}
                    onClick={() => onEquipReward('frame', null)}
                    className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                  >
                    إزالة الإطار الحالي
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {frameItems.map((item) => (
                  <LockerItemCard
                    key={item.id}
                    item={item}
                    owned={unlockedSet.has(item.id) || item.source === 'default'}
                    equipped={rewardsState.equippedFrameId === item.id}
                    pinned={pinnedSet.has(item.id)}
                    canPinMore={pinnedIds.length < 3}
                    busy={busyActionId === item.id || busyActionId === `pin_${item.id}`}
                    displayName={displayName}
                    photoURL={photoURL}
                    avatarPreset={avatarPreset}
                    onToggleEquip={() =>
                      onEquipReward(
                        'frame',
                        rewardsState.equippedFrameId === item.id ? null : item.id
                      )
                    }
                    onTogglePin={
                      onTogglePinBadge ? () => onTogglePinBadge(item.id) : undefined
                    }
                  />
                ))}
              </div>
            </section>

            {/* Titles */}
            <section className="space-y-3">
              <h3 className="font-display text-base sm:text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                ألقاب اللاعب
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {titleItems.map((item) => (
                  <LockerItemCard
                    key={item.id}
                    item={item}
                    owned={unlockedSet.has(item.id) || item.source === 'default'}
                    equipped={rewardsState.equippedTitleId === item.id}
                    pinned={pinnedSet.has(item.id)}
                    canPinMore={pinnedIds.length < 3}
                    busy={busyActionId === item.id || busyActionId === `pin_${item.id}`}
                    displayName={displayName}
                    photoURL={photoURL}
                    avatarPreset={avatarPreset}
                    onToggleEquip={() => onEquipReward('title', item.id)}
                    onTogglePin={
                      onTogglePinBadge ? () => onTogglePinBadge(item.id) : undefined
                    }
                  />
                ))}
              </div>
            </section>

            {/* Badges / Special Prizes */}
            {badgeItems.length > 0 && (
              <section className="space-y-3">
                <h3 className="font-display text-base sm:text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  الجوائز والأوسمة
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {badgeItems.map((item) => (
                    <LockerItemCard
                      key={item.id}
                      item={item}
                      owned={unlockedSet.has(item.id) || item.source === 'default'}
                      equipped={false}
                      pinned={pinnedSet.has(item.id)}
                      canPinMore={pinnedIds.length < 3}
                      busy={busyActionId === `pin_${item.id}`}
                      displayName={displayName}
                      photoURL={photoURL}
                      avatarPreset={avatarPreset}
                      onToggleEquip={() => {}}
                      onTogglePin={
                        onTogglePinBadge ? () => onTogglePinBadge(item.id) : undefined
                      }
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </MotionConfig>
  );
};

interface LockerItemCardProps {
  item: RewardItemDefinition;
  owned: boolean;
  equipped: boolean;
  pinned?: boolean;
  canPinMore?: boolean;
  busy: boolean;
  displayName: string;
  photoURL?: string | null;
  avatarPreset?: string | null;
  onToggleEquip: () => void;
  onTogglePin?: () => void;
}

const LockerItemCard: React.FC<LockerItemCardProps> = ({
  item,
  owned,
  equipped,
  pinned = false,
  canPinMore = true,
  busy,
  displayName,
  photoURL,
  avatarPreset,
  onToggleEquip,
  onTogglePin,
}) => {
  const rarity = RARITY_META[item.rarity];
  const reqAch = item.requiredAchievementId
    ? getAchievementById(item.requiredAchievementId)
    : null;

  return (
    <div
      className={`bg-[#FFFFFF] dark:bg-[#171E1A] rounded-2xl p-4 border flex flex-col justify-between gap-3.5 ${
        equipped
          ? 'border-[#14543D] dark:border-[#5CE0A4] shadow-xs'
          : pinned
          ? 'border-[#F07842]/60'
          : 'border-[#E5E8DD] dark:border-[#2B3830]'
      } ${!owned ? 'opacity-80' : ''}`}
    >
      <div className="flex items-center gap-3">
        {item.type === 'frame' ? (
          <PlayerAvatar
            displayName={displayName}
            photoURL={photoURL}
            avatarPreset={avatarPreset}
            frameId={item.id}
            size="md"
          />
        ) : (
          <div
            className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${rarity.accentBgClass} ${rarity.borderClass} ${rarity.textClass}`}
          >
            {renderRewardIcon(item.iconKey || (item.type === 'badge' ? 'trophy' : 'award'), 'w-5 h-5')}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
            {item.label}
          </div>
          <div className={`text-[11px] font-bold ${rarity.textClass}`}>
            {rarity.label}
          </div>
        </div>
      </div>

      {owned ? (
        <div className="flex items-center gap-2">
          {item.type === 'badge' ? (
            <div className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/30 dark:border-[#5CE0A4]/35 text-[#14543D] dark:text-[#5CE0A4]">
              <Check className="w-3.5 h-3.5" />
              <span>مكتسبة</span>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={onToggleEquip}
              className={`flex-1 min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                equipped
                  ? 'bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/30 dark:border-[#5CE0A4]/35 text-[#14543D] dark:text-[#5CE0A4]'
                  : 'bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#14543D] hover:text-white border border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C] dark:text-[#F1F4EE]'
              }`}
            >
              {equipped ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>مفعّل</span>
                </>
              ) : (
                <span>تفعيل</span>
              )}
            </button>
          )}
          {onTogglePin && (
            <button
              type="button"
              disabled={busy || (!pinned && !canPinMore)}
              onClick={onTogglePin}
              title={
                pinned
                  ? 'إلغاء التثبيت من الواجهة'
                  : canPinMore
                  ? 'تثبيت في واجهة ملفك الشخصي'
                  : 'يمكن تثبيت 3 عناصر كحد أقصى'
              }
              aria-label={pinned ? `إلغاء تثبيت ${item.label}` : `تثبيت ${item.label}`}
              className={`min-h-[40px] min-w-[40px] px-2.5 rounded-xl border inline-flex items-center justify-center cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                pinned
                  ? 'bg-[#FEF2EC] dark:bg-[#2F1D16] border-[#F07842]/50 text-[#C24B18] dark:text-[#F69B71]'
                  : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7] hover:border-[#F07842]/50 hover:text-[#F07842]'
              }`}
            >
              {pinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
            </button>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92]">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            {item.source === 'shop'
              ? `من المتجر (${item.costPoints} نقطة)`
              : reqAch
              ? `إنجاز: ${reqAch.title}`
              : 'مغلق'}
          </span>
        </div>
      )}
    </div>
  );
};
