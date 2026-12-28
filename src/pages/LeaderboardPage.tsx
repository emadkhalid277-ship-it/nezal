import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  Crown,
  Medal,
  RefreshCw,
  Search,
  Sparkles,
  Swords,
  Target,
  Trophy,
} from 'lucide-react';
import {
  computeLevelFromXp,
  getTitleRewardLabel,
} from '../data/achievementsAndRewards';
import {
  DEFAULT_LEADERBOARD_SETTINGS,
  LEADERBOARD_UPDATED_EVENT,
  LeaderboardCategory,
  LeaderboardSettings,
  buildLeaderboardRanking,
  computeLeaderboardXp,
  fetchLeaderboardProfiles,
  fetchLeaderboardSettings,
} from '../services/leaderboardService';
import { isUserAdminEmail } from '../lib/firebase';
import type { PlayerProfile } from '../types/social';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { PinnedBadgesRow } from '../components/PinnedBadgesRow';
import { AlertBanner, EmptyState, LoadingState, UI_CLASSES } from '../components/ui';

interface LeaderboardPageProps {
  user: User | null;
  myProfile?: PlayerProfile | null;
  isAdmin?: boolean;
  onBack: () => void;
  onOpenAuthModal: () => void;
  onViewPlayerProfile?: (uid: string) => void;
  onOpenAchievements?: () => void;
}

const RANKING_TABS: Array<{
  id: LeaderboardCategory;
  label: string;
  unit: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'xp', label: 'المستوى والخبرة', unit: 'خبرة', icon: Sparkles },
  { id: 'wins', label: 'إجمالي الانتصارات', unit: 'فوز', icon: Swords },
  { id: 'highestScore', label: 'أعلى نتيجة في مباراة', unit: 'نقطة', icon: Target },
];

function getMetricValue(player: PlayerProfile, category: LeaderboardCategory): number {
  if (category === 'xp') return computeLeaderboardXp(player);
  if (category === 'wins') return player.stats?.wins || 0;
  return player.stats?.highestScore || 0;
}

export const LeaderboardPage: React.FC<LeaderboardPageProps> = ({
  user,
  myProfile,
  isAdmin = false,
  onBack,
  onOpenAuthModal,
  onViewPlayerProfile,
  onOpenAchievements,
}) => {
  const [category, setCategory] = useState<LeaderboardCategory>('xp');
  const [profiles, setProfiles] = useState<PlayerProfile[]>([]);
  const [leaderboardSettings, setLeaderboardSettings] = useState<LeaderboardSettings>({
    ...DEFAULT_LEADERBOARD_SETTINGS,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const isCurrentUserAdmin = isAdmin || isUserAdminEmail(user?.email);

  const excludeUids = useMemo(() => {
    const set = new Set<string>();
    if (isCurrentUserAdmin && user?.uid) {
      set.add(user.uid);
    }
    return set;
  }, [isCurrentUserAdmin, user?.uid]);

  const loadLeaderboard = async (force = false) => {
    if (!user?.uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [loadedProfiles, loadedSettings] = await Promise.all([
        fetchLeaderboardProfiles({ force, includeAllRaw: true }),
        fetchLeaderboardSettings({ force }),
      ]);
      setProfiles(loadedProfiles);
      setLeaderboardSettings(loadedSettings);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل لوحة المتصدرين حالياً.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLeaderboard(true);
    const onUpdated = () => {
      void loadLeaderboard(true);
    };
    window.addEventListener(LEADERBOARD_UPDATED_EVENT, onUpdated);
    return () => {
      window.removeEventListener(LEADERBOARD_UPDATED_EVENT, onUpdated);
    };
  }, [user?.uid, isCurrentUserAdmin]);

  const rankedProfiles = useMemo(() => {
    const mergedList = [...profiles];
    if (myProfile?.uid && !isCurrentUserAdmin) {
      const idx = mergedList.findIndex((p) => p.uid === myProfile.uid);
      if (idx >= 0) {
        mergedList[idx] = { ...mergedList[idx], ...myProfile };
      } else {
        mergedList.push(myProfile);
      }
    }
    return buildLeaderboardRanking(
      mergedList,
      leaderboardSettings,
      category,
      excludeUids
    ).ranked;
  }, [profiles, myProfile, leaderboardSettings, category, excludeUids, isCurrentUserAdmin]);

  const myRankIndex = useMemo(() => {
    if (!user?.uid || isCurrentUserAdmin) return -1;
    return rankedProfiles.findIndex((p) => p.uid === user.uid);
  }, [rankedProfiles, user?.uid, isCurrentUserAdmin]);

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rankedProfiles.slice(0, 50);
    return rankedProfiles
      .filter((p) => (p.displayName || '').toLowerCase().includes(q))
      .slice(0, 50);
  }, [rankedProfiles, searchQuery]);

  const activeTabMeta = RANKING_TABS.find((t) => t.id === category) || RANKING_TABS[0];

  if (!user) {
    return (
      <div className="max-w-[700px] mx-auto px-3 sm:px-6 py-8 md:py-16 text-center space-y-6">
        <div className="w-16 h-16 rounded-3xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/30 text-[#F07842] flex items-center justify-center mx-auto">
          <Trophy className="w-8 h-8" />
        </div>
        <div className="space-y-2">
          <h1 className="font-display text-2xl md:text-3xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            لوحة المتصدرين
          </h1>
          <p className="text-sm text-[#52574E] dark:text-[#B5BFB7] max-w-md mx-auto">
            سجّل دخولك لمشاهدة ترتيب أفضل اللاعبين حسب المستوى والخبرة، إجمالي الانتصارات، وأعلى نتيجة في مباراة واحدة (أونلاين ومحلي).
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={onOpenAuthModal}
            className={`${UI_CLASSES.btnGreen} w-full sm:w-auto px-7 min-h-[46px] rounded-2xl`}
          >
            تسجيل الدخول / إنشاء حساب
          </button>
          <button
            type="button"
            onClick={onBack}
            className={`${UI_CLASSES.btnOutline} w-full sm:w-auto px-6 min-h-[46px] rounded-2xl text-[#52574E] dark:text-[#B5BFB7]`}
          >
            العودة للرئيسية
          </button>
        </div>
      </div>
    );
  }

  const topThree = searchQuery.trim() ? [] : rankedProfiles.slice(0, 3);

  return (
    <div className="max-w-[1080px] mx-auto px-3 sm:px-6 py-5 md:py-10 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-2 -mr-2 rounded-xl text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] hover:text-[#14543D] dark:hover:text-[#5CE0A4] cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-4 h-4 rotate-180" />
            <span>العودة</span>
          </button>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            لوحة المتصدرين
          </h1>
          <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7]">
            تنافس مع لاعبي نِزال عبر المستوى، إجمالي الانتصارات، وأعلى نتيجة — تُحتسب مباريات الأونلاين والمحلية معاً.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onOpenAchievements && (
            <button
              type="button"
              onClick={onOpenAchievements}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FEF2EC] dark:bg-[#2F1D16] hover:bg-[#FDE5DA] border border-[#F07842]/30 text-xs font-bold text-[#C24B18] dark:text-[#F69B71] cursor-pointer transition-colors"
            >
              التحديات والمكافآت
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadLeaderboard(true)}
            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Category Tabs & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="تصنيفات المتصدرين"
          className="inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] shadow-xs"
        >
          {RANKING_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(tab.id)}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#14543D] text-white shadow-xs'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:bg-[#F3F5E9] dark:hover:bg-[#1E2722]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="relative min-w-[220px]">
          <Search className="w-4 h-4 text-[#666B62] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث باسم اللاعب..."
            className="w-full min-h-[42px] pr-9 pl-3 py-2 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-xs text-[#1B1F1C] dark:text-[#F1F4EE] focus:outline-none focus:border-[#F07842]"
          />
        </div>
      </div>

      {/* Current Player Rank Highlight */}
      {myRankIndex >= 0 && (
        <div className="bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-mono tabular-nums text-base font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
              #{myRankIndex + 1}
            </span>
            <PlayerAvatar
              displayName={rankedProfiles[myRankIndex].displayName}
              photoURL={rankedProfiles[myRankIndex].photoURL}
              avatarPreset={rankedProfiles[myRankIndex].avatarPreset}
              frameId={rankedProfiles[myRankIndex].rewards?.equippedFrameId}
              size="sm"
            />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-[#14543D] dark:text-[#D9F4E7] truncate">
                ترتيبك الحالي ({rankedProfiles[myRankIndex].displayName})
              </div>
              <div className="text-[11px] font-bold text-[#14543D]/80 dark:text-[#5CE0A4]">
                {getTitleRewardLabel(rankedProfiles[myRankIndex].rewards?.equippedTitleId) ||
                  'لاعب نِزال'}
              </div>
            </div>
          </div>
          <div className="font-mono tabular-nums text-sm font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
            {getMetricValue(rankedProfiles[myRankIndex], category).toLocaleString('en-US')}{' '}
            <span className="text-xs font-bold">{activeTabMeta.unit}</span>
          </div>
        </div>
      )}

      {error && (
        <AlertBanner tone="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadLeaderboard(true)}
              className="min-h-[34px] px-3 py-1 rounded-lg bg-white/80 dark:bg-[#171E1A] border border-rose-300/60 text-xs font-bold cursor-pointer"
            >
              إعادة المحاولة
            </button>
          </div>
        </AlertBanner>
      )}

      {loading && profiles.length === 0 ? (
        <LoadingState message="جاري تحميل ترتيب المتصدرين..." />
      ) : filteredProfiles.length === 0 ? (
        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-6">
          <EmptyState
            icon={<Trophy className="w-7 h-7 text-[#F07842]" />}
            title="لا توجد بيانات مطابقة حالياً"
            description="العب مبارياتك واطلب مكافآتك ليظهر اسمك في قائمة متصدري نِزال."
          />
        </div>
      ) : (
        <div className="space-y-5">
          {/* Top 3 Podium Cards */}
          {topThree.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {topThree.map((player, idx) => {
                const lvl = computeLevelFromXp(computeLeaderboardXp(player));
                const val = getMetricValue(player, category);
                const title =
                  player.customTitleLabel ||
                  getTitleRewardLabel(player.rewards?.equippedTitleId) ||
                  'لاعب نِزال';
                const accent =
                  idx === 0
                    ? 'border-amber-400/70 bg-amber-50/50 dark:bg-amber-950/20'
                    : idx === 1
                    ? 'border-slate-300 dark:border-slate-600 bg-[#FFFFFF] dark:bg-[#171E1A]'
                    : 'border-orange-300/70 dark:border-orange-700/60 bg-[#FFFFFF] dark:bg-[#171E1A]';
                const badgeIcon =
                  idx === 0 ? (
                    <Crown className="w-5 h-5 text-amber-500" />
                  ) : idx === 1 ? (
                    <Medal className="w-5 h-5 text-slate-400" />
                  ) : (
                    <Medal className="w-5 h-5 text-orange-500" />
                  );
                return (
                  <button
                    key={player.uid}
                    type="button"
                    disabled={Boolean(player.isCustomLeaderboardEntry)}
                    onClick={() => {
                      if (!player.isCustomLeaderboardEntry) {
                        onViewPlayerProfile?.(player.uid);
                      }
                    }}
                    className={`text-center p-5 rounded-3xl border flex flex-col items-center gap-3 transition-shadow ${
                      player.isCustomLeaderboardEntry
                        ? 'cursor-default'
                        : 'cursor-pointer hover:shadow-md'
                    } ${accent}`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      {badgeIcon}
                      <span className="font-mono tabular-nums">المركز {idx + 1}</span>
                    </div>
                    <PlayerAvatar
                      displayName={player.displayName}
                      photoURL={player.photoURL}
                      avatarPreset={player.avatarPreset}
                      frameId={player.rewards?.equippedFrameId}
                      size="lg"
                    />
                    <div className="space-y-1 min-w-0 max-w-full">
                      <div className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                        {player.displayName}
                      </div>
                      <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7] truncate">
                        {title} · مستوى {lvl.level}
                      </div>
                    </div>
                    <PinnedBadgesRow badgeIds={player.rewards?.pinnedBadgeIds} size="xs" />
                    <div className="pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830] w-full font-mono tabular-nums text-lg font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
                      {val.toLocaleString('en-US')}{' '}
                      <span className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92]">
                        {activeTabMeta.unit}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Full Ranking List */}
          <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl divide-y divide-[#E5E8DD] dark:divide-[#2B3830] overflow-hidden">
            {filteredProfiles.map((player) => {
              const globalRank =
                rankedProfiles.findIndex((p) => p.uid === player.uid) + 1;
              const isMe = user.uid === player.uid;
              const lvl = computeLevelFromXp(computeLeaderboardXp(player));
              const title =
                player.customTitleLabel ||
                getTitleRewardLabel(player.rewards?.equippedTitleId) ||
                'لاعب نِزال';
              const value = getMetricValue(player, category);

              return (
                <button
                  key={player.uid}
                  type="button"
                  disabled={Boolean(player.isCustomLeaderboardEntry)}
                  onClick={() => {
                    if (!player.isCustomLeaderboardEntry) {
                      onViewPlayerProfile?.(player.uid);
                    }
                  }}
                  className={`w-full text-right px-4 py-3.5 flex items-center justify-between gap-3 transition-colors ${
                    player.isCustomLeaderboardEntry ? 'cursor-default' : 'cursor-pointer'
                  } ${
                    isMe
                      ? 'bg-[#EAF2EE]/70 dark:bg-[#143326]/55'
                      : player.isCustomLeaderboardEntry
                      ? ''
                      : 'hover:bg-[#F7F8F1] dark:hover:bg-[#1E2722]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-8 text-center font-mono tabular-nums text-sm font-extrabold shrink-0 ${
                        globalRank === 1
                          ? 'text-amber-600 dark:text-amber-400'
                          : globalRank === 2
                          ? 'text-slate-500'
                          : globalRank === 3
                          ? 'text-orange-600'
                          : 'text-[#666B62] dark:text-[#8E9A92]'
                      }`}
                    >
                      #{globalRank}
                    </span>
                    <PlayerAvatar
                      displayName={player.displayName}
                      photoURL={player.photoURL}
                      avatarPreset={player.avatarPreset}
                      frameId={player.rewards?.equippedFrameId}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                          {player.displayName}
                        </span>
                        <PinnedBadgesRow
                          badgeIds={player.rewards?.pinnedBadgeIds}
                          size="xs"
                        />
                      </div>
                      <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] flex flex-wrap items-center gap-x-1.5">
                        <span>{title}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          مستوى {lvl.level}
                        </span>
                        {!player.isCustomLeaderboardEntry &&
                          (player.stats?.localMatches || 0) + (player.stats?.onlineMatches || 0) > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {player.stats?.localMatches || 0} محلي · {player.stats?.onlineMatches || 0} أونلاين
                              </span>
                            </>
                          )}
                        {category === 'wins' && (player.stats?.winRate || 0) > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              نسبة فوز {player.stats?.winRate}%
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="text-left shrink-0">
                    <div className="font-mono tabular-nums text-sm sm:text-base font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
                      {value.toLocaleString('en-US')}
                    </div>
                    <div className="text-[10px] font-bold text-[#666B62] dark:text-[#8E9A92]">
                      {activeTabMeta.unit}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
