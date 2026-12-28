import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import { ArrowLeft, Trophy } from 'lucide-react';
import { PageView } from '../types/game';
import { UserGameMatch } from '../types/match';
import { Friendship, PlayerProfile } from '../types/social';
import { PlayerPublicRewards } from '../types/rewards';
import { fetchAllMatchesForUser } from '../services/matchService';
import { subscribeToFriendships } from '../services/socialService';
import {
  applyClaimAchievements,
  applyClaimDailyChallenge,
  applyEquipReward,
  applyPurchaseRewardItem,
  applyTogglePinnedBadge,
  buildRewardsContext,
  buildRewardsPatchForProfile,
  evaluateAchievements,
  loadLocalRewardsState,
  mergeRewardsSources,
  syncRewardsToProfile,
} from '../services/rewardsService';
import {
  buildDailyChallengeContext,
  evaluateDailyChallenges,
} from '../data/dailyChallenges';
import {
  DEFAULT_REWARDS_SETTINGS,
  RewardsSettings,
  fetchRewardsSettingsFromFirestore,
  loadCachedRewardsSettings,
} from '../services/rewardsSettingsService';
import { getRewardItemById } from '../data/achievementsAndRewards';
import { RewardsAndAchievementsPanel } from '../components/RewardsAndAchievementsPanel';
import { LoadingState, UI_CLASSES } from '../components/ui';

interface AchievementsPageProps {
  user: User | null;
  myProfile: PlayerProfile | null;
  onProfileUpdated?: (profile: PlayerProfile) => void;
  onBack: () => void;
  onOpenAuthModal: () => void;
  onNavigate: (page: PageView) => void;
}

export const AchievementsPage: React.FC<AchievementsPageProps> = ({
  user,
  myProfile,
  onProfileUpdated,
  onBack,
  onOpenAuthModal,
  onNavigate,
}) => {
  const [matches, setMatches] = useState<UserGameMatch[]>([]);
  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [loading, setLoading] = useState(false);
  const [localRewards, setLocalRewards] = useState<PlayerPublicRewards>(() =>
    loadLocalRewardsState(user?.uid)
  );
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [rewardsSettings, setRewardsSettings] = useState<RewardsSettings>(
    () => loadCachedRewardsSettings() || { ...DEFAULT_REWARDS_SETTINGS }
  );
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setLocalRewards(loadLocalRewardsState(user?.uid));
  }, [user?.uid]);

  useEffect(() => {
    let active = true;
    fetchRewardsSettingsFromFirestore({ force: true })
      .then((loaded) => {
        if (active) setRewardsSettings(loaded);
      })
      .catch(() => {
        // Keep cached or default settings silently
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user?.uid) {
      setMatches([]);
      setFriendships([]);
      return;
    }

    let active = true;
    setLoading(true);
    fetchAllMatchesForUser(user.uid)
      .then((loaded) => {
        if (active) setMatches(loaded);
      })
      .catch((err) => {
        console.warn('Could not load matches for achievements:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const unsubFriends = subscribeToFriendships(user.uid, (list) => {
      if (active) setFriendships(list);
    });

    return () => {
      active = false;
      unsubFriends();
    };
  }, [user?.uid]);

  const rewardsState = useMemo(
    () => mergeRewardsSources(myProfile?.rewards, localRewards),
    [myProfile?.rewards, localRewards]
  );

  const context = useMemo(
    () =>
      buildRewardsContext({
        matches,
        profile: myProfile,
        friendsCount: friendships.length,
        displayName: myProfile?.displayName || user?.displayName,
      }),
    [matches, myProfile, friendships.length, user?.displayName]
  );

  const evaluations = useMemo(
    () => evaluateAchievements(context, rewardsState),
    [context, rewardsState, rewardsSettings.customChallenges, rewardsSettings.customItems]
  );

  const dailyContext = useMemo(
    () =>
      buildDailyChallengeContext({
        matches,
        displayName: myProfile?.displayName || user?.displayName,
      }),
    [matches, myProfile?.displayName, user?.displayName]
  );

  const dailyEvaluations = useMemo(
    () => evaluateDailyChallenges(dailyContext, rewardsState),
    [dailyContext, rewardsState]
  );

  const persistNextState = async (next: PlayerPublicRewards) => {
    if (!user) return;
    setLocalRewards(next);
    const synced = await syncRewardsToProfile(user, next);
    setLocalRewards(synced);
    onProfileUpdated?.(buildRewardsPatchForProfile(myProfile, user, synced));
  };

  const handleClaimAchievement = async (achievementId: string) => {
    if (!user || busyActionId) return;
    if (!rewardsSettings.enabled) {
      setFeedback({
        type: 'error',
        text: 'استلام المكافآت متوقف مؤقتاً من قِبل الإدارة.',
      });
      return;
    }
    setBusyActionId(achievementId);
    setFeedback(null);
    try {
      const result = applyClaimAchievements(
        rewardsState,
        [achievementId],
        context,
        undefined,
        {
          xpMultiplier: rewardsSettings.xpMultiplier,
          pointsMultiplier: rewardsSettings.pointsMultiplier,
        }
      );
      if (result.claimedIds.length === 0) {
        setFeedback({
          type: 'error',
          text: 'هذا الإنجاز غير جاهز للاستلام بعد أو تم استلامه مسبقاً.',
        });
        return;
      }
      await persistNextState(result.nextState);
      const unlockedNames = result.unlockedRewards
        .map((id) => getRewardItemById(id)?.label)
        .filter(Boolean);
      setFeedback({
        type: 'success',
        text:
          unlockedNames.length > 0
            ? `تم استلام +${result.gainedXp} خبرة و+${result.gainedPoints} نقطة نِزال! وتم فتح: ${unlockedNames.join('، ')}.`
            : `تم استلام +${result.gainedXp} خبرة و+${result.gainedPoints} نقطة نِزال بنجاح.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        text: 'تعذر حفظ المكافأة حالياً. حاول مرة أخرى.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleClaimAll = async (achievementIds: string[]) => {
    if (!user || busyActionId || achievementIds.length === 0) return;
    if (!rewardsSettings.enabled) {
      setFeedback({
        type: 'error',
        text: 'استلام المكافآت متوقف مؤقتاً من قِبل الإدارة.',
      });
      return;
    }
    setBusyActionId('__claim_all__');
    setFeedback(null);
    try {
      const result = applyClaimAchievements(
        rewardsState,
        achievementIds,
        context,
        undefined,
        {
          xpMultiplier: rewardsSettings.xpMultiplier,
          pointsMultiplier: rewardsSettings.pointsMultiplier,
        }
      );
      if (result.claimedIds.length === 0) return;
      await persistNextState(result.nextState);
      setFeedback({
        type: 'success',
        text: `مبروك! تم استلام ${result.claimedIds.length} إنجازاً وحصلت على +${result.gainedXp} خبرة و+${result.gainedPoints} نقطة نِزال.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        text: 'تعذر استلام المكافآت حالياً. حاول مرة أخرى.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handlePurchaseReward = async (rewardId: string) => {
    if (!user || busyActionId) return;
    if (!rewardsSettings.enabled || !rewardsSettings.shopEnabled) {
      setFeedback({
        type: 'error',
        text: 'متجر المكافآت مغلق مؤقتاً للصيانة من قِبل الإدارة.',
      });
      return;
    }
    setBusyActionId(rewardId);
    setFeedback(null);
    try {
      const res = applyPurchaseRewardItem(rewardsState, rewardId);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error || 'تعذر فتح المكافأة.' });
        return;
      }
      await persistNextState(res.nextState);
      const item = getRewardItemById(rewardId);
      setFeedback({
        type: 'success',
        text: `تم فتح وتفعيل «${item?.label || 'المكافأة'}» بنجاح!`,
      });
    } catch {
      setFeedback({
        type: 'error',
        text: 'حدث خطأ أثناء فتح المكافأة. حاول مرة أخرى.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleEquipReward = async (
    type: 'title' | 'frame',
    rewardId: string | null
  ) => {
    if (!user || busyActionId) return;
    setBusyActionId(rewardId || `__unequip_${type}__`);
    setFeedback(null);
    try {
      const res = applyEquipReward(rewardsState, type, rewardId);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error || 'تعذر تفعيل العنصر.' });
        return;
      }
      await persistNextState(res.nextState);
      const item = rewardId ? getRewardItemById(rewardId) : null;
      setFeedback({
        type: 'success',
        text: item
          ? `تم تفعيل «${item.label}» في ملفك الشخصي.`
          : type === 'frame'
          ? 'تمت إزالة الإطار من صورتك الشخصية.'
          : 'تمت استعادة اللقب الأساسي.',
      });
    } catch {
      setFeedback({
        type: 'error',
        text: 'تعذر تحديث مظهر ملفك حالياً.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleClaimDailyChallenge = async (challengeId: string) => {
    if (!user || busyActionId) return;
    if (!rewardsSettings.enabled) {
      setFeedback({
        type: 'error',
        text: 'استلام المكافآت متوقف مؤقتاً من قِبل الإدارة.',
      });
      return;
    }
    setBusyActionId(`daily_${challengeId}`);
    setFeedback(null);
    try {
      const res = applyClaimDailyChallenge(rewardsState, challengeId, dailyContext, {
        xpMultiplier: rewardsSettings.xpMultiplier,
        pointsMultiplier: rewardsSettings.pointsMultiplier,
      });
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error || 'تعذر استلام مكافأة التحدي اليومي.' });
        return;
      }
      await persistNextState(res.nextState);
      setFeedback({
        type: 'success',
        text: `رائع! حصلت على +${res.gainedXp} خبرة و+${res.gainedPoints} نقطة نِزال من التحدي اليومي.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        text: 'تعذر حفظ مكافأة التحدي اليومي حالياً. حاول مرة أخرى.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleTogglePinBadge = async (rewardId: string) => {
    if (!user || busyActionId) return;
    setBusyActionId(`pin_${rewardId}`);
    setFeedback(null);
    try {
      const res = applyTogglePinnedBadge(rewardsState, rewardId);
      if (!res.ok) {
        setFeedback({ type: 'error', text: res.error || 'تعذر تحديث العناصر المثبتة.' });
        return;
      }
      await persistNextState(res.nextState);
      const item = getRewardItemById(rewardId);
      setFeedback({
        type: 'success',
        text: res.pinned
          ? `تم تثبيت «${item?.label || 'العنصر'}» في واجهة ملفك الشخصي.`
          : `تم إلغاء تثبيت «${item?.label || 'العنصر'}».`,
      });
    } catch {
      setFeedback({
        type: 'error',
        text: 'تعذر تحديث العناصر المثبتة حالياً.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  if (!user) {
    return (
      <div className="max-w-[700px] mx-auto px-3 sm:px-6 py-8 md:py-16 text-center space-y-6">
        <div className="w-16 h-16 rounded-3xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/20 dark:border-[#5CE0A4]/30 text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center mx-auto">
          <Trophy className="w-8 h-8 text-[#F07842]" />
        </div>
        <div className="space-y-2">
          <h1 className="font-display text-2xl md:text-3xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            المكافآت والإنجازات
          </h1>
          <p className="text-sm text-[#52574E] dark:text-[#B5BFB7] max-w-md mx-auto">
            سجّل دخولك لمتابعة إنجازاتك الحقيقية من المباريات، جمع نقاط نِزال، وفتح الألقاب وإطارات الأفاتار الخاصة بك.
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

  const displayName =
    myProfile?.displayName ||
    user.displayName ||
    user.email?.split('@')[0] ||
    'لاعب نِزال';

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
            المكافآت والإنجازات
          </h1>
          <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7]">
            كل إنجاز محسوب تلقائياً من مبارياتك الفعلية وإحصائياتك في نِزال.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('leaderboard')}
            className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-[#FEF2EC] dark:bg-[#2F1D16] hover:bg-[#FDE5D9] dark:hover:bg-[#3A241B] border border-[#F07842]/30 text-xs font-bold text-[#C24B18] dark:text-[#F69B71] cursor-pointer transition-colors"
          >
            لوحة المتصدرين
          </button>
          <button
            type="button"
            onClick={() => onNavigate('profile')}
            className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#143326] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] cursor-pointer transition-colors"
          >
            عرض ملفي الشخصي
          </button>
        </div>
      </div>

      {loading && matches.length === 0 ? (
        <LoadingState message="جاري تحديث تقدم إنجازاتك..." />
      ) : (
        <RewardsAndAchievementsPanel
          displayName={displayName}
          photoURL={myProfile?.photoURL ?? user.photoURL}
          avatarPreset={myProfile?.avatarPreset}
          rewardsState={rewardsState}
          evaluations={evaluations}
          dailyEvaluations={dailyEvaluations}
          rewardsSettings={rewardsSettings}
          busyActionId={busyActionId}
          feedback={feedback}
          onDismissFeedback={() => setFeedback(null)}
          onClaimAchievement={(id) => void handleClaimAchievement(id)}
          onClaimAll={(ids) => void handleClaimAll(ids)}
          onClaimDailyChallenge={(id) => void handleClaimDailyChallenge(id)}
          onPurchaseReward={(id) => void handlePurchaseReward(id)}
          onEquipReward={(type, id) => void handleEquipReward(type, id)}
          onTogglePinBadge={(id) => void handleTogglePinBadge(id)}
        />
      )}
    </div>
  );
};
