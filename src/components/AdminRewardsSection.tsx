import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Check,
  Circle,
  Eye,
  EyeOff,
  Gift,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Store,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import {
  ACHIEVEMENTS_CATALOG,
  ACHIEVEMENT_CATEGORY_LABELS,
  ACHIEVEMENT_ICON_OPTIONS,
  ACHIEVEMENT_METRIC_LIST,
  ACHIEVEMENT_METRIC_META,
  FRAME_STYLE_LIST,
  FRAME_STYLE_PRESETS,
  RARITY_META,
  REWARD_ITEMS,
  computeLevelFromXp,
  getAllAchievements,
  getAllRewardItems,
  getRewardItemById,
  getRewardTypeLabel,
  getTitleRewardLabel,
} from '../data/achievementsAndRewards';
import {
  AchievementCategory,
  AchievementIconKey,
  AchievementMetricKey,
  AchievementRarity,
  CustomAchievementItem,
  CustomRewardItem,
  FrameStylePresetKey,
  RewardSource,
  RewardType,
} from '../types/rewards';
import { PlayerProfile } from '../types/social';
import {
  DEFAULT_REWARDS_SETTINGS,
  MAX_CUSTOM_CHALLENGES,
  MAX_CUSTOM_REWARD_ITEMS,
  RewardsSettings,
  adminGrantPlayerBonusRewards,
  fetchAllPlayerProfilesForRewardsAdmin,
  fetchRewardsSettingsFromFirestore,
  saveRewardsSettingsToFirestore,
} from '../services/rewardsSettingsService';
import { PlayerAvatar } from './PlayerAvatar';
import { renderRewardIcon } from './RewardIcon';
import { AlertBanner, LoadingState } from './ui';

type AdminRewardsSubTab = 'settings_players' | 'challenges' | 'frames' | 'prizes';

interface AdminRewardsSectionProps {
  adminUid: string;
  onSettingsUpdated?: (settings: RewardsSettings) => void;
}

const MULTIPLIER_PRESETS = [1, 1.5, 2, 3];

const RARITY_OPTIONS: AchievementRarity[] = ['common', 'rare', 'epic', 'legendary'];

const CATEGORY_OPTIONS: AchievementCategory[] = [
  'matches',
  'wins',
  'score',
  'questions',
  'social',
  'modes',
];

const SOURCE_OPTIONS: Array<{ value: RewardSource; label: string }> = [
  { value: 'shop', label: 'في متجر النقاط' },
  { value: 'achievement', label: 'يُفتح عبر تحدٍّ' },
  { value: 'default', label: 'مجاني للجميع' },
];

interface ItemFormState {
  id: string | null;
  type: RewardType;
  label: string;
  description: string;
  rarity: AchievementRarity;
  source: RewardSource;
  costPoints: string;
  frameStyleKey: FrameStylePresetKey;
  iconKey: AchievementIconKey;
  isActive: boolean;
  createdAt: number;
}

interface ChallengeFormState {
  id: string | null;
  title: string;
  description: string;
  metricKey: AchievementMetricKey;
  category: AchievementCategory;
  rarity: AchievementRarity;
  iconKey: AchievementIconKey;
  target: string;
  unitLabel: string;
  xpReward: string;
  pointsReward: string;
  unlocksRewardId: string;
  isActive: boolean;
  createdAt: number;
}

function makeEmptyItemForm(type: RewardType): ItemFormState {
  return {
    id: null,
    type,
    label: '',
    description: '',
    rarity: 'rare',
    source: 'shop',
    costPoints: type === 'frame' ? '150' : '120',
    frameStyleKey: 'gold',
    iconKey: type === 'badge' ? 'trophy' : 'award',
    isActive: true,
    createdAt: Date.now(),
  };
}

function makeEmptyChallengeForm(): ChallengeFormState {
  return {
    id: null,
    title: '',
    description: '',
    metricKey: 'wins',
    category: 'wins',
    rarity: 'rare',
    iconKey: 'trophy',
    target: '3',
    unitLabel: ACHIEVEMENT_METRIC_META.wins.defaultUnit,
    xpReward: '200',
    pointsReward: '100',
    unlocksRewardId: '',
    isActive: true,
    createdAt: Date.now(),
  };
}

export const AdminRewardsSection: React.FC<AdminRewardsSectionProps> = ({
  adminUid,
  onSettingsUpdated,
}) => {
  const [subTab, setSubTab] = useState<AdminRewardsSubTab>('settings_players');
  const [settings, setSettings] = useState<RewardsSettings>({
    ...DEFAULT_REWARDS_SETTINGS,
  });
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  const [players, setPlayers] = useState<PlayerProfile[]>([]);
  const [loadingPlayers, setLoadingPlayers] = useState(true);
  const [playersError, setPlayersError] = useState<string | null>(null);
  const [playerSearch, setPlayerSearch] = useState('');

  // Quick bonus grant state
  const [grantTargetUid, setGrantTargetUid] = useState<string | null>(null);
  const [grantXp, setGrantXp] = useState('0');
  const [grantPoints, setGrantPoints] = useState('50');
  const [grantingBusy, setGrantingBusy] = useState(false);

  // CRUD forms state
  const [frameForm, setFrameForm] = useState<ItemFormState | null>(null);
  const [prizeForm, setPrizeForm] = useState<ItemFormState | null>(null);
  const [challengeForm, setChallengeForm] = useState<ChallengeFormState | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [savingCatalog, setSavingCatalog] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const loadData = async (forceSettings = false) => {
    setLoadingSettings(true);
    setLoadingPlayers(true);
    setPlayersError(null);
    const [settingsRes, playersRes] = await Promise.allSettled([
      fetchRewardsSettingsFromFirestore({ force: forceSettings }),
      fetchAllPlayerProfilesForRewardsAdmin(),
    ]);

    if (settingsRes.status === 'fulfilled') {
      setSettings(settingsRes.value);
    } else {
      setFeedback({
        type: 'error',
        text: settingsRes.reason?.message || 'تعذر تحميل إعدادات المكافآت.',
      });
    }
    setLoadingSettings(false);

    if (playersRes.status === 'fulfilled') {
      setPlayers(playersRes.value);
    } else {
      setPlayersError(
        playersRes.reason?.message || 'تعذر تحميل قائمة اللاعبين حالياً.'
      );
    }
    setLoadingPlayers(false);
  };

  useEffect(() => {
    void loadData(true);
  }, [adminUid]);

  const customFrames = useMemo(
    () => settings.customItems.filter((item) => item.type === 'frame'),
    [settings.customItems]
  );
  const customPrizes = useMemo(
    () => settings.customItems.filter((item) => item.type !== 'frame'),
    [settings.customItems]
  );
  const builtinFrames = useMemo(
    () => REWARD_ITEMS.filter((item) => item.type === 'frame'),
    []
  );
  const builtinTitles = useMemo(
    () => REWARD_ITEMS.filter((item) => item.type !== 'frame'),
    []
  );

  const allRewardOptions = useMemo(
    () => getAllRewardItems({ includeInactive: true }),
    [settings.customItems]
  );
  const totalAchievementsCount = useMemo(
    () => getAllAchievements({ includeInactive: true }).length,
    [settings.customChallenges]
  );

  const summary = useMemo(() => {
    let activeWithRewards = 0;
    let totalClaimedAchievements = 0;
    let totalXp = 0;
    let totalPoints = 0;
    for (const p of players) {
      if (p.rewards) {
        activeWithRewards++;
        totalClaimedAchievements += p.rewards.claimedAchievementIds?.length || 0;
        totalXp += p.rewards.xp || 0;
        totalPoints += p.rewards.rewardPoints || 0;
      }
    }
    return {
      activeWithRewards,
      totalClaimedAchievements,
      totalXp,
      totalPoints,
    };
  }, [players]);

  const filteredPlayers = useMemo(() => {
    const q = playerSearch.trim().toLowerCase();
    if (!q) return players;
    return players.filter(
      (p) =>
        (p.displayName || '').toLowerCase().includes(q) ||
        p.uid.toLowerCase().includes(q)
    );
  }, [players, playerSearch]);

  const persistCatalogChanges = async (
    nextCustomItems: CustomRewardItem[],
    nextCustomChallenges: CustomAchievementItem[],
    successMsg: string
  ): Promise<boolean> => {
    setSavingCatalog(true);
    setFeedback(null);
    try {
      const saved = await saveRewardsSettingsToFirestore(adminUid, {
        enabled: settings.enabled,
        shopEnabled: settings.shopEnabled,
        xpMultiplier: settings.xpMultiplier,
        pointsMultiplier: settings.pointsMultiplier,
        announcementText: settings.announcementText,
        customItems: nextCustomItems,
        customChallenges: nextCustomChallenges,
      });
      setSettings(saved);
      onSettingsUpdated?.(saved);
      setFeedback({ type: 'success', text: successMsg });
      return true;
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر حفظ التغييرات. حاول مرة أخرى.',
      });
      return false;
    } finally {
      setSavingCatalog(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingSettings) return;
    setSavingSettings(true);
    setFeedback(null);
    try {
      const saved = await saveRewardsSettingsToFirestore(adminUid, {
        enabled: settings.enabled,
        shopEnabled: settings.shopEnabled,
        xpMultiplier: settings.xpMultiplier,
        pointsMultiplier: settings.pointsMultiplier,
        announcementText: settings.announcementText,
        customItems: settings.customItems,
        customChallenges: settings.customChallenges,
      });
      setSettings(saved);
      onSettingsUpdated?.(saved);
      setFeedback({
        type: 'success',
        text: 'تم حفظ إعدادات المكافآت والإنجازات وتطبيقها على المنصة.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر حفظ إعدادات المكافآت.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveCustomItem = async (
    form: ItemFormState,
    kind: 'frame' | 'prize'
  ) => {
    const label = form.label.trim();
    if (label.length < 2) {
      setFeedback({
        type: 'error',
        text: 'يرجى إدخال اسم لا يقل عن حرفين.',
      });
      return;
    }
    const isEditing = Boolean(form.id);
    if (!isEditing && settings.customItems.length >= MAX_CUSTOM_REWARD_ITEMS) {
      setFeedback({
        type: 'error',
        text: `وصلت للحد الأقصى (${MAX_CUSTOM_REWARD_ITEMS}) من العناصر المخصصة.`,
      });
      return;
    }

    const prefix =
      form.type === 'frame'
        ? 'custom_frame'
        : form.type === 'badge'
        ? 'custom_badge'
        : 'custom_title';
    const id =
      form.id ||
      `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const framePreset = FRAME_STYLE_PRESETS[form.frameStyleKey] || FRAME_STYLE_PRESETS.emerald;
    const costPoints = Math.max(0, Math.round(Number(form.costPoints) || 0));

    const item: CustomRewardItem = {
      id,
      type: form.type,
      label: label.slice(0, 60),
      description: form.description.trim().slice(0, 200),
      rarity: form.rarity,
      source: form.source,
      swatchHex:
        form.type === 'frame'
          ? framePreset.swatchHex
          : form.rarity === 'legendary'
          ? '#D97706'
          : form.rarity === 'epic'
          ? '#F07842'
          : '#14543D',
      isActive: form.isActive,
      createdAt: form.createdAt || Math.floor(Date.now()),
    };
    if (form.source === 'shop') {
      item.costPoints = costPoints;
    }
    if (form.type === 'frame') {
      item.frameStyleKey = framePreset.key;
    } else {
      item.iconKey = form.iconKey;
    }

    const nextItems = isEditing
      ? settings.customItems.map((existing) => (existing.id === id ? item : existing))
      : [item, ...settings.customItems];

    const ok = await persistCatalogChanges(
      nextItems,
      settings.customChallenges,
      isEditing
        ? `تم تحديث «${item.label}» وحفظه بنجاح.`
        : `تمت إضافة «${item.label}» وأصبح متاحاً للاعبين.`
    );
    if (ok) {
      if (kind === 'frame') setFrameForm(null);
      else setPrizeForm(null);
    }
  };

  const handleToggleItemActive = async (item: CustomRewardItem) => {
    const nextItems = settings.customItems.map((existing) =>
      existing.id === item.id ? { ...existing, isActive: !existing.isActive } : existing
    );
    await persistCatalogChanges(
      nextItems,
      settings.customChallenges,
      !item.isActive ? `تم تفعيل «${item.label}».` : `تم إخفاء «${item.label}» مؤقتاً.`
    );
  };

  const handleDeleteCustomItem = async (item: CustomRewardItem) => {
    const nextItems = settings.customItems.filter((existing) => existing.id !== item.id);
    // Also clear any custom challenge pointing to this deleted reward
    const nextChallenges = settings.customChallenges.map((ch) =>
      ch.unlocksRewardId === item.id ? { ...ch, unlocksRewardId: undefined } : ch
    );
    const ok = await persistCatalogChanges(
      nextItems,
      nextChallenges,
      `تم حذف «${item.label}» بنجاح.`
    );
    if (ok) setConfirmDeleteId(null);
  };

  const handleSaveCustomChallenge = async (form: ChallengeFormState) => {
    const title = form.title.trim();
    if (title.length < 2) {
      setFeedback({
        type: 'error',
        text: 'يرجى إدخال عنوان للتحدي لا يقل عن حرفين.',
      });
      return;
    }
    const isEditing = Boolean(form.id);
    if (!isEditing && settings.customChallenges.length >= MAX_CUSTOM_CHALLENGES) {
      setFeedback({
        type: 'error',
        text: `وصلت للحد الأقصى (${MAX_CUSTOM_CHALLENGES}) من التحديات المخصصة.`,
      });
      return;
    }

    const id =
      form.id ||
      `custom_chal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const metricMeta = ACHIEVEMENT_METRIC_META[form.metricKey];
    const target = Math.max(1, Math.round(Number(form.target) || 1));
    const xpReward = Math.max(1, Math.round(Number(form.xpReward) || 50));
    const pointsReward = Math.max(1, Math.round(Number(form.pointsReward) || 25));

    const challenge: CustomAchievementItem = {
      id,
      title: title.slice(0, 70),
      description: form.description.trim().slice(0, 220),
      metricKey: form.metricKey,
      category: form.category,
      rarity: form.rarity,
      iconKey: form.iconKey,
      target,
      unitLabel: form.unitLabel.trim().slice(0, 30) || metricMeta.defaultUnit,
      xpReward,
      pointsReward,
      isActive: form.isActive,
      createdAt: form.createdAt || Math.floor(Date.now()),
    };
    if (form.unlocksRewardId) {
      challenge.unlocksRewardId = form.unlocksRewardId;
    }

    const nextChallenges = isEditing
      ? settings.customChallenges.map((existing) =>
          existing.id === id ? challenge : existing
        )
      : [challenge, ...settings.customChallenges];

    const ok = await persistCatalogChanges(
      settings.customItems,
      nextChallenges,
      isEditing
        ? `تم تحديث تحدي «${challenge.title}» بنجاح.`
        : `تمت إضافة تحدي «${challenge.title}» وبدأ احتسابه تلقائياً للاعبين.`
    );
    if (ok) {
      setChallengeForm(null);
    }
  };

  const handleToggleChallengeActive = async (ch: CustomAchievementItem) => {
    const nextChallenges = settings.customChallenges.map((existing) =>
      existing.id === ch.id ? { ...existing, isActive: !existing.isActive } : existing
    );
    await persistCatalogChanges(
      settings.customItems,
      nextChallenges,
      !ch.isActive ? `تم تفعيل تحدي «${ch.title}».` : `تم إخفاء تحدي «${ch.title}» مؤقتاً.`
    );
  };

  const handleDeleteCustomChallenge = async (ch: CustomAchievementItem) => {
    const nextChallenges = settings.customChallenges.filter(
      (existing) => existing.id !== ch.id
    );
    const ok = await persistCatalogChanges(
      settings.customItems,
      nextChallenges,
      `تم حذف تحدي «${ch.title}» بنجاح.`
    );
    if (ok) setConfirmDeleteId(null);
  };

  const handleGrantBonus = async (player: PlayerProfile) => {
    if (grantingBusy) return;
    const xpDelta = Math.round(Number(grantXp) || 0);
    const pointsDelta = Math.round(Number(grantPoints) || 0);
    if (xpDelta === 0 && pointsDelta === 0) {
      setFeedback({
        type: 'error',
        text: 'أدخل قيمة للخبرة أو نقاط نِزال لمنحها للاعب.',
      });
      return;
    }

    setGrantingBusy(true);
    setFeedback(null);
    try {
      const nextRewards = await adminGrantPlayerBonusRewards(
        player.uid,
        player.rewards,
        { xpDelta, pointsDelta }
      );
      setPlayers((prev) =>
        prev
          .map((p) => (p.uid === player.uid ? { ...p, rewards: nextRewards } : p))
          .sort((a, b) => (b.rewards?.xp || 0) - (a.rewards?.xp || 0))
      );
      setGrantTargetUid(null);
      setGrantXp('0');
      setGrantPoints('50');
      setFeedback({
        type: 'success',
        text: `تم تحديث رصيد ${player.displayName} بنجاح (+${xpDelta} خبرة / +${pointsDelta} نقطة نِزال).`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر منح المكافأة للاعب.',
      });
    } finally {
      setGrantingBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Overview */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            لاعبون لديهم مكافآت
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] mt-1">
            {summary.activeWithRewards}
          </div>
          <div className="text-[11px] text-[#666B62] dark:text-[#8E9A92] font-mono tabular-nums">
            من أصل {players.length} ملف
          </div>
        </div>

        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            التحديات والإنجازات
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#14543D] dark:text-[#5CE0A4] mt-1">
            {totalAchievementsCount}
          </div>
          <div className="text-[11px] text-[#666B62] dark:text-[#8E9A92] font-mono tabular-nums">
            {settings.customChallenges.length} تحدٍّ مضاف · {summary.totalClaimedAchievements} مستلم
          </div>
        </div>

        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            الإطارات المتاحة
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] mt-1">
            {builtinFrames.length + customFrames.length}
          </div>
          <div className="text-[11px] text-[#666B62] dark:text-[#8E9A92] font-mono tabular-nums">
            {customFrames.length} إطار مضاف
          </div>
        </div>

        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            الجوائز والألقاب
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#F07842] mt-1">
            {builtinTitles.length + customPrizes.length}
          </div>
          <div className="text-[11px] text-[#666B62] dark:text-[#8E9A92] font-mono tabular-nums">
            {customPrizes.length} مضاف · مضاعف {settings.pointsMultiplier}×
          </div>
        </div>
      </div>

      {feedback && (
        <AlertBanner
          tone={feedback.type === 'success' ? 'success' : 'error'}
          onDismiss={() => setFeedback(null)}
        >
          {feedback.text}
        </AlertBanner>
      )}

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830]">
          {[
            { id: 'settings_players' as const, label: 'الإعدادات واللاعبون', icon: Settings },
            {
              id: 'challenges' as const,
              label: `التحديات (${totalAchievementsCount})`,
              icon: Trophy,
            },
            {
              id: 'frames' as const,
              label: `الإطارات (${builtinFrames.length + customFrames.length})`,
              icon: Circle,
            },
            {
              id: 'prizes' as const,
              label: `الجوائز والألقاب (${builtinTitles.length + customPrizes.length})`,
              icon: Award,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#14543D] text-white'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:bg-[#F3F5E9] dark:hover:bg-[#1E2722]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={loadingSettings || loadingPlayers}
          onClick={() => void loadData(true)}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${
              loadingSettings || loadingPlayers ? 'animate-spin' : ''
            }`}
          />
          <span>تحديث</span>
        </button>
      </div>

      {/* SUBTAB 1: GLOBAL SETTINGS & PLAYERS LEADERBOARD */}
      {subTab === 'settings_players' && (
        <div className="space-y-5">
          {/* Quick Action Shortcut Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => {
                setSubTab('frames');
                setFrameForm(makeEmptyItemForm('frame'));
              }}
              className="min-h-[48px] px-4 py-3 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] hover:border-[#14543D] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3 text-right cursor-pointer transition-colors"
            >
              <div className="w-9 h-9 rounded-xl bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center shrink-0">
                <Plus className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  إضافة إطار جديد
                </div>
                <div className="text-[11px] text-[#666B62] dark:text-[#8E9A92]">
                  اختر لوناً ونمطاً وسعراً للإطار
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('prizes');
                setPrizeForm(makeEmptyItemForm('badge'));
              }}
              className="min-h-[48px] px-4 py-3 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] hover:border-[#F07842] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3 text-right cursor-pointer transition-colors"
            >
              <div className="w-9 h-9 rounded-xl bg-[#FEF2EC] dark:bg-[#2F1D16] text-[#F07842] flex items-center justify-center shrink-0">
                <Gift className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  إضافة جائزة أو لقب
                </div>
                <div className="text-[11px] text-[#666B62] dark:text-[#8E9A92]">
                  وسام جديد أو لقب خاص للاعبين
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('challenges');
                setChallengeForm(makeEmptyChallengeForm());
              }}
              className="min-h-[48px] px-4 py-3 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] hover:border-amber-500 border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3 text-right cursor-pointer transition-colors"
            >
              <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
                <Trophy className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  إضافة تحدٍّ جديد
                </div>
                <div className="text-[11px] text-[#666B62] dark:text-[#8E9A92]">
                  حدد الهدف والجائزة والنقاط
                </div>
              </div>
            </button>
          </div>

          {/* Global Rewards Configuration */}
          <form
            onSubmit={(e) => void handleSaveSettings(e)}
            className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-5"
          >
            <div className="flex items-center gap-2.5 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-3.5">
              <Sparkles className="w-5 h-5 text-[#F07842]" />
              <div>
                <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  إعدادات نظام المكافآت والإنجازات
                </h3>
                <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                  تحكّم بتفعيل النظام، مضاعفات نقاط الفعاليات، والرسالة الإعلانية في صفحة المكافآت.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Toggle System Enabled */}
              <div className="p-4 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    تفعيل استلام المكافآت
                  </div>
                  <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                    السماح للاعبين باستلام الإنجازات وجمع النقاط.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.enabled}
                  onClick={() =>
                    setSettings((s) => ({ ...s, enabled: !s.enabled }))
                  }
                  className={`min-w-[68px] min-h-[38px] px-3 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                    settings.enabled
                      ? 'bg-[#14543D] border-[#14543D] text-white'
                      : 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]'
                  }`}
                >
                  {settings.enabled ? 'مفعّل' : 'متوقف'}
                </button>
              </div>

              {/* Toggle Shop Enabled */}
              <div className="p-4 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-between gap-3">
                <div className="flex items-start gap-2">
                  <Store className="w-4 h-4 text-[#F07842] mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      تفعيل متجر المكافآت
                    </div>
                    <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                      إتاحة استبدال نقاط نِزال بألقاب وإطارات وجوائز.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.shopEnabled}
                  onClick={() =>
                    setSettings((s) => ({ ...s, shopEnabled: !s.shopEnabled }))
                  }
                  className={`min-w-[68px] min-h-[38px] px-3 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                    settings.shopEnabled
                      ? 'bg-[#14543D] border-[#14543D] text-white'
                      : 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]'
                  }`}
                >
                  {settings.shopEnabled ? 'مفعّل' : 'متوقف'}
                </button>
              </div>

              {/* XP Multiplier */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  مضاعف نقاط الخبرة (XP):{' '}
                  <span className="font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4]">
                    {settings.xpMultiplier}×
                  </span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {MULTIPLIER_PRESETS.map((mult) => (
                    <button
                      key={`xp_${mult}`}
                      type="button"
                      onClick={() =>
                        setSettings((s) => ({ ...s, xpMultiplier: mult }))
                      }
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-xl font-mono tabular-nums text-xs font-bold border cursor-pointer ${
                        settings.xpMultiplier === mult
                          ? 'bg-[#14543D] text-white border-[#14543D]'
                          : 'bg-[#F7F8F1] dark:bg-[#1E2722] text-[#1B1F1C] dark:text-[#F1F4EE] border-[#E5E8DD] dark:border-[#2B3830]'
                      }`}
                    >
                      {mult}×
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0.5}
                    max={5}
                    step={0.5}
                    value={settings.xpMultiplier}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        xpMultiplier: Math.max(
                          0.5,
                          Math.min(5, Number(e.target.value) || 1)
                        ),
                      }))
                    }
                    className="w-20 min-h-[38px] px-2.5 py-1 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] font-mono tabular-nums text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                  />
                </div>
              </div>

              {/* Points Multiplier */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  مضاعف نقاط نِزال:{' '}
                  <span className="font-mono tabular-nums text-[#F07842]">
                    {settings.pointsMultiplier}×
                  </span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {MULTIPLIER_PRESETS.map((mult) => (
                    <button
                      key={`pts_${mult}`}
                      type="button"
                      onClick={() =>
                        setSettings((s) => ({ ...s, pointsMultiplier: mult }))
                      }
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-xl font-mono tabular-nums text-xs font-bold border cursor-pointer ${
                        settings.pointsMultiplier === mult
                          ? 'bg-[#F07842] text-white border-[#F07842]'
                          : 'bg-[#F7F8F1] dark:bg-[#1E2722] text-[#1B1F1C] dark:text-[#F1F4EE] border-[#E5E8DD] dark:border-[#2B3830]'
                      }`}
                    >
                      {mult}×
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0.5}
                    max={5}
                    step={0.5}
                    value={settings.pointsMultiplier}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        pointsMultiplier: Math.max(
                          0.5,
                          Math.min(5, Number(e.target.value) || 1)
                        ),
                      }))
                    }
                    className="w-20 min-h-[38px] px-2.5 py-1 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] font-mono tabular-nums text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                  />
                </div>
              </div>

              {/* Announcement Text */}
              <div className="md:col-span-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="rewards-announcement"
                    className="text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                  >
                    إعلان أو فعالية في صفحة المكافآت (اختياري)
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-[#666B62] dark:text-[#8E9A92]">
                    {settings.announcementText.length} / 240
                  </span>
                </div>
                <input
                  id="rewards-announcement"
                  type="text"
                  maxLength={240}
                  value={settings.announcementText}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      announcementText: e.target.value.slice(0, 240),
                    }))
                  }
                  placeholder="مثال: نهاية أسبوع مضاعفة النقاط! احصل على 2× على جميع التحديات."
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm text-[#1B1F1C] dark:text-[#F1F4EE] focus:outline-none focus:border-[#F07842]"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSettings}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#F07842] hover:bg-[#D9632E] disabled:opacity-55 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Check className="w-4 h-4" />
                <span>{savingSettings ? 'جاري الحفظ...' : 'حفظ الإعدادات'}</span>
              </button>
            </div>
          </form>

          {/* Players Leaderboard & Manual Bonus Grant */}
          <section className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-[#14543D] dark:text-[#5CE0A4]" />
                <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  ترتيب اللاعبين ومنح نقاط إضافية
                </h3>
              </div>

              <div className="relative min-w-[220px]">
                <Search className="w-4 h-4 text-[#666B62] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={playerSearch}
                  onChange={(e) => setPlayerSearch(e.target.value)}
                  placeholder="بحث باسم اللاعب..."
                  className="w-full min-h-[40px] pr-9 pl-3 py-1.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs text-[#1B1F1C] dark:text-[#F1F4EE] focus:outline-none focus:border-[#F07842]"
                />
              </div>
            </div>

            {playersError && (
              <AlertBanner tone="warning">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{playersError}</span>
                  <button
                    type="button"
                    onClick={() => void loadData(true)}
                    className="min-h-[34px] px-3 py-1 rounded-lg bg-white/80 dark:bg-[#171E1A] border border-amber-300/60 text-xs font-bold cursor-pointer"
                  >
                    إعادة المحاولة
                  </button>
                </div>
              </AlertBanner>
            )}

            {loadingPlayers ? (
              <LoadingState message="جاري تحميل قائمة اللاعبين..." />
            ) : filteredPlayers.length === 0 ? (
              <p className="text-xs text-[#52574E] dark:text-[#B5BFB7] py-4 text-center">
                {playersError
                  ? 'يمكنك الاستمرار في تعديل الإعدادات أو إضافة الإطارات والجوائز والتحديات.'
                  : 'لا توجد ملفات لاعبين مطابقة.'}
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[520px] overflow-y-auto pl-1">
                {filteredPlayers.slice(0, 50).map((player, idx) => {
                  const r = player.rewards;
                  const lvl = computeLevelFromXp(r?.xp || 0);
                  const title =
                    getTitleRewardLabel(r?.equippedTitleId) || 'لاعب نِزال';
                  const isGrantingHere = grantTargetUid === player.uid;

                  return (
                    <div
                      key={player.uid}
                      className="p-3.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="font-mono tabular-nums text-xs font-bold text-[#666B62] dark:text-[#8E9A92] w-6 text-center shrink-0">
                            #{idx + 1}
                          </span>
                          <PlayerAvatar
                            displayName={player.displayName}
                            photoURL={player.photoURL}
                            avatarPreset={player.avatarPreset}
                            frameId={r?.equippedFrameId}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                              {player.displayName}
                            </div>
                            <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] flex flex-wrap items-center gap-x-1.5">
                              <span>{title}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                مستوى {lvl.level}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {r?.claimedAchievementIds?.length || 0} إنجاز
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0 mr-auto">
                          <div className="text-left">
                            <div className="font-mono tabular-nums text-xs font-bold text-[#14543D] dark:text-[#5CE0A4]">
                              {(r?.xp || 0).toLocaleString('en-US')} خبرة
                            </div>
                            <div className="font-mono tabular-nums text-[11px] font-bold text-[#F07842]">
                              {(r?.rewardPoints || 0).toLocaleString('en-US')} نقطة
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setGrantTargetUid(isGrantingHere ? null : player.uid)
                            }
                            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] hover:bg-[#14543D] hover:text-white border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>منح مكافأة</span>
                          </button>
                        </div>
                      </div>

                      {isGrantingHere && (
                        <div className="pt-3 border-t border-[#E5E8DD] dark:border-[#2B3830] flex flex-wrap items-end gap-2.5">
                          <div className="space-y-1">
                            <label className="block text-[10px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                              خبرة (+/-)
                            </label>
                            <input
                              type="number"
                              value={grantXp}
                              onChange={(e) => setGrantXp(e.target.value)}
                              className="w-24 min-h-[36px] px-2.5 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] font-mono tabular-nums text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[10px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                              نقاط نِزال (+/-)
                            </label>
                            <input
                              type="number"
                              value={grantPoints}
                              onChange={(e) => setGrantPoints(e.target.value)}
                              className="w-24 min-h-[36px] px-2.5 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] font-mono tabular-nums text-xs"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={grantingBusy}
                            onClick={() => void handleGrantBonus(player)}
                            className="min-h-[36px] px-4 py-1 rounded-lg bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-55"
                          >
                            <Gift className="w-3.5 h-3.5" />
                            <span>{grantingBusy ? 'جاري...' : 'تطبيق'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setGrantTargetUid(null)}
                            className="min-h-[36px] px-3 py-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUBTAB 2: CHALLENGES & ACHIEVEMENTS */}
      {subTab === 'challenges' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                التحديات والإنجازات
              </h3>
              <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                أضف تحديات مخصصة بمكافآت نقاط أو خبرة أو إطار/جائزة تُفتح تلقائياً عند إكمال الهدف.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setChallengeForm(makeEmptyChallengeForm())}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة تحدٍّ جديد</span>
            </button>
          </div>

          {challengeForm && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveCustomChallenge(challengeForm);
              }}
              className="bg-[#FFFFFF] dark:bg-[#171E1A] border-2 border-[#F07842]/50 rounded-2xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-[#E5E8DD] dark:border-[#2B3830] pb-3">
                <h4 className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  {challengeForm.id ? 'تعديل التحدي' : 'إنشاء تحدٍّ جديد'}
                </h4>
                <button
                  type="button"
                  onClick={() => setChallengeForm(null)}
                  className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-[#52574E] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    عنوان التحدي *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={70}
                    value={challengeForm.title}
                    onChange={(e) =>
                      setChallengeForm((f) => f && { ...f, title: e.target.value })
                    }
                    placeholder="مثال: قاهر المواجهات"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    شرط الإكمال (المقياس)
                  </label>
                  <select
                    value={challengeForm.metricKey}
                    onChange={(e) => {
                      const nextKey = e.target.value as AchievementMetricKey;
                      const meta = ACHIEVEMENT_METRIC_META[nextKey];
                      setChallengeForm(
                        (f) =>
                          f && {
                            ...f,
                            metricKey: nextKey,
                            unitLabel: meta.defaultUnit,
                            category: meta.suggestedCategory,
                          }
                      );
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  >
                    {ACHIEVEMENT_METRIC_LIST.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2 space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    وصف التحدي
                  </label>
                  <input
                    type="text"
                    maxLength={220}
                    value={challengeForm.description}
                    onChange={(e) =>
                      setChallengeForm((f) => f && { ...f, description: e.target.value })
                    }
                    placeholder="اشرح للاعب كيف يحقق هذا التحدي..."
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    الهدف المطلوب
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={10000000}
                      value={challengeForm.target}
                      onChange={(e) =>
                        setChallengeForm((f) => f && { ...f, target: e.target.value })
                      }
                      className="w-28 min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] font-mono tabular-nums text-xs sm:text-sm"
                    />
                    <input
                      type="text"
                      maxLength={30}
                      value={challengeForm.unitLabel}
                      onChange={(e) =>
                        setChallengeForm((f) => f && { ...f, unitLabel: e.target.value })
                      }
                      placeholder="وحدة القياس"
                      className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      التصنيف
                    </label>
                    <select
                      value={challengeForm.category}
                      onChange={(e) =>
                        setChallengeForm(
                          (f) => f && { ...f, category: e.target.value as AchievementCategory }
                        )
                      }
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs"
                    >
                      {CATEGORY_OPTIONS.map((cat) => (
                        <option key={cat} value={cat}>
                          {ACHIEVEMENT_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      الندرة
                    </label>
                    <select
                      value={challengeForm.rarity}
                      onChange={(e) =>
                        setChallengeForm(
                          (f) => f && { ...f, rarity: e.target.value as AchievementRarity }
                        )
                      }
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs"
                    >
                      {RARITY_OPTIONS.map((r) => (
                        <option key={r} value={r}>
                          {RARITY_META[r].label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      مكافأة الخبرة (XP)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100000}
                      value={challengeForm.xpReward}
                      onChange={(e) =>
                        setChallengeForm((f) => f && { ...f, xpReward: e.target.value })
                      }
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] font-mono tabular-nums text-xs sm:text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      نقاط نِزال
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100000}
                      value={challengeForm.pointsReward}
                      onChange={(e) =>
                        setChallengeForm((f) => f && { ...f, pointsReward: e.target.value })
                      }
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] font-mono tabular-nums text-xs sm:text-sm"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    مكافأة إضافية تُفتح عند الإكمال (اختياري)
                  </label>
                  <select
                    value={challengeForm.unlocksRewardId}
                    onChange={(e) =>
                      setChallengeForm(
                        (f) => f && { ...f, unlocksRewardId: e.target.value }
                      )
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs"
                  >
                    <option value="">بدون عنصر إضافي</option>
                    {allRewardOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {getRewardTypeLabel(item.type)}: {item.label}
                        {item.isCustom ? ' (مضاف)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2 space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    الأيقونة
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ACHIEVEMENT_ICON_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() =>
                          setChallengeForm((f) => f && { ...f, iconKey: opt.key })
                        }
                        className={`min-h-[38px] px-3 py-1.5 rounded-xl border inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer ${
                          challengeForm.iconKey === opt.key
                            ? 'bg-[#14543D] text-white border-[#14543D]'
                            : 'bg-[#F7F8F1] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7] border-[#E5E8DD] dark:border-[#2B3830]'
                        }`}
                      >
                        {renderRewardIcon(opt.key, 'w-3.5 h-3.5')}
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830]">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={challengeForm.isActive}
                    onChange={(e) =>
                      setChallengeForm((f) => f && { ...f, isActive: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#14543D]"
                  />
                  <span>ظاهر ومفعّل للاعبين</span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setChallengeForm(null)}
                    className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={savingCatalog}
                    className="min-h-[40px] px-5 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>{savingCatalog ? 'جاري الحفظ...' : 'حفظ التحدي'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Custom Challenges List */}
          {settings.customChallenges.length > 0 && (
            <div className="space-y-3">
              <h4 className="text-xs font-bold text-[#14543D] dark:text-[#5CE0A4]">
                التحديات المضافة ({settings.customChallenges.length})
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {settings.customChallenges.map((ch) => {
                  const rarity = RARITY_META[ch.rarity];
                  const unlocked = ch.unlocksRewardId
                    ? getRewardItemById(ch.unlocksRewardId)
                    : null;
                  const isConfirmingDelete = confirmDeleteId === ch.id;
                  return (
                    <div
                      key={ch.id}
                      className={`bg-[#FFFFFF] dark:bg-[#171E1A] border rounded-2xl p-4 space-y-3 ${
                        ch.isActive
                          ? 'border-[#14543D]/35 dark:border-[#5CE0A4]/35'
                          : 'border-[#E5E8DD] dark:border-[#2B3830] opacity-70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${rarity.accentBgClass} ${rarity.borderClass} ${rarity.textClass}`}
                          >
                            {renderRewardIcon(ch.iconKey, 'w-5 h-5')}
                          </div>
                          <div className="min-w-0">
                            <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                              {ch.title}
                            </div>
                            <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7] flex flex-wrap items-center gap-1.5">
                              <span className={rarity.textClass}>{rarity.label}</span>
                              <span>·</span>
                              <span className="font-mono tabular-nums">
                                {ch.target} {ch.unitLabel}
                              </span>
                              {!ch.isActive && (
                                <span className="text-amber-600 dark:text-amber-400">
                                  · مخفي
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            title={ch.isActive ? 'إخفاء مؤقت' : 'تفعيل'}
                            disabled={savingCatalog}
                            onClick={() => void handleToggleChallengeActive(ch)}
                            className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-[#52574E] hover:text-[#14543D] cursor-pointer"
                          >
                            {ch.isActive ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            title="تعديل"
                            onClick={() =>
                              setChallengeForm({
                                id: ch.id,
                                title: ch.title,
                                description: ch.description,
                                metricKey: ch.metricKey,
                                category: ch.category,
                                rarity: ch.rarity,
                                iconKey: ch.iconKey,
                                target: String(ch.target),
                                unitLabel: ch.unitLabel,
                                xpReward: String(ch.xpReward),
                                pointsReward: String(ch.pointsReward),
                                unlocksRewardId: ch.unlocksRewardId || '',
                                isActive: ch.isActive,
                                createdAt: ch.createdAt,
                              })
                            }
                            className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-[#52574E] hover:text-[#14543D] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="حذف"
                            onClick={() =>
                              setConfirmDeleteId(isConfirmingDelete ? null : ch.id)
                            }
                            className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {ch.description && (
                        <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                          {ch.description}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                        <span className="font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4]">
                          +{ch.xpReward} خبرة
                        </span>
                        <span>·</span>
                        <span className="font-mono tabular-nums text-[#F07842]">
                          +{ch.pointsReward} نقطة
                        </span>
                        {unlocked && (
                          <>
                            <span>·</span>
                            <span className="text-[#1B1F1C] dark:text-[#F1F4EE]">
                              يفتح: {unlocked.label}
                            </span>
                          </>
                        )}
                      </div>

                      {isConfirmingDelete && (
                        <div className="pt-2.5 border-t border-rose-200 dark:border-rose-900/50 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                            تأكيد حذف التحدي؟
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={savingCatalog}
                              onClick={() => void handleDeleteCustomChallenge(ch)}
                              className="min-h-[32px] px-3 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                            >
                              نعم، حذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[32px] px-2.5 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] text-[11px] font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Built-in Achievements Table */}
          <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
              الإنجازات الأساسية ({ACHIEVEMENTS_CATALOG.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs border-collapse">
                <thead>
                  <tr className="bg-[#F7F8F1] dark:bg-[#1E2722] border-b border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]">
                    <th className="p-3.5 font-bold">الإنجاز</th>
                    <th className="p-3.5 font-bold">التصنيف</th>
                    <th className="p-3.5 font-bold">الندرة</th>
                    <th className="p-3.5 font-bold">الهدف</th>
                    <th className="p-3.5 font-bold">الخبرة</th>
                    <th className="p-3.5 font-bold">نقاط نِزال</th>
                    <th className="p-3.5 font-bold">مكافأة إضافية</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830]">
                  {ACHIEVEMENTS_CATALOG.map((ach) => {
                    const rarity = RARITY_META[ach.rarity];
                    const unlocked = ach.unlocksRewardId
                      ? getRewardItemById(ach.unlocksRewardId)
                      : null;
                    const effXp = Math.max(
                      1,
                      Math.round(ach.xpReward * settings.xpMultiplier)
                    );
                    const effPts = Math.max(
                      1,
                      Math.round(ach.pointsReward * settings.pointsMultiplier)
                    );
                    return (
                      <tr
                        key={ach.id}
                        className="hover:bg-[#F7F8F1]/60 dark:hover:bg-[#1E2722]/50"
                      >
                        <td className="p-3.5">
                          <div className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                            {ach.title}
                          </div>
                          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                            {ach.description}
                          </div>
                        </td>
                        <td className="p-3.5 whitespace-nowrap">
                          {ACHIEVEMENT_CATEGORY_LABELS[ach.category]}
                        </td>
                        <td className={`p-3.5 whitespace-nowrap font-bold ${rarity.textClass}`}>
                          {rarity.label}
                        </td>
                        <td className="p-3.5 whitespace-nowrap font-mono tabular-nums">
                          {ach.target.toLocaleString('en-US')} {ach.unitLabel}
                        </td>
                        <td className="p-3.5 whitespace-nowrap font-mono tabular-nums font-bold text-[#14543D] dark:text-[#5CE0A4]">
                          +{effXp}
                        </td>
                        <td className="p-3.5 whitespace-nowrap font-mono tabular-nums font-bold text-[#F07842]">
                          +{effPts}
                        </td>
                        <td className="p-3.5 whitespace-nowrap text-[#52574E] dark:text-[#B5BFB7]">
                          {unlocked
                            ? `${getRewardTypeLabel(unlocked.type)}: ${unlocked.label}`
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 3: FRAMES */}
      {subTab === 'frames' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                إطارات الأفاتار
              </h3>
              <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                أضف إطارات جديدة بألوان جاهزة متناسقة، واجعلها في متجر النقاط أو عبر تحدٍّ أو مجانية للجميع.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setFrameForm(makeEmptyItemForm('frame'))}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة إطار جديد</span>
            </button>
          </div>

          {frameForm && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveCustomItem(frameForm, 'frame');
              }}
              className="bg-[#FFFFFF] dark:bg-[#171E1A] border-2 border-[#14543D]/45 rounded-2xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-[#E5E8DD] dark:border-[#2B3830] pb-3">
                <h4 className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  {frameForm.id ? 'تعديل الإطار' : 'إضافة إطار أفاتار جديد'}
                </h4>
                <button
                  type="button"
                  onClick={() => setFrameForm(null)}
                  className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-[#52574E] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Live preview */}
              <div className="flex items-center gap-4 p-4 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830]">
                <div
                  className={`w-14 h-14 rounded-2xl bg-[#14543D] text-white flex items-center justify-center font-display font-bold text-lg shrink-0 ${
                    FRAME_STYLE_PRESETS[frameForm.frameStyleKey].ringClass
                  }`}
                >
                  ن
                </div>
                <div>
                  <div className="text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    {frameForm.label.trim() || 'معاينة الإطار'}
                  </div>
                  <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                    نمط: {FRAME_STYLE_PRESETS[frameForm.frameStyleKey].label} ·{' '}
                    {RARITY_META[frameForm.rarity].label}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    اسم الإطار *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={frameForm.label}
                    onChange={(e) =>
                      setFrameForm((f) => f && { ...f, label: e.target.value })
                    }
                    placeholder="مثال: إطار النخبة البنفسجي"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    الندرة
                  </label>
                  <select
                    value={frameForm.rarity}
                    onChange={(e) =>
                      setFrameForm(
                        (f) => f && { ...f, rarity: e.target.value as AchievementRarity }
                      )
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  >
                    {RARITY_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {RARITY_META[r].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2 space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    الوصف
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={frameForm.description}
                    onChange={(e) =>
                      setFrameForm((f) => f && { ...f, description: e.target.value })
                    }
                    placeholder="وصف قصير للإطار..."
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  />
                </div>

                <div className="md:col-span-2 space-y-2">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    لون ونمط الإطار
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
                    {FRAME_STYLE_LIST.map((preset) => {
                      const active = frameForm.frameStyleKey === preset.key;
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          onClick={() =>
                            setFrameForm(
                              (f) => f && { ...f, frameStyleKey: preset.key }
                            )
                          }
                          className={`min-h-[40px] px-2.5 py-2 rounded-xl border text-[11px] font-bold flex items-center gap-2 cursor-pointer transition-colors ${
                            active
                              ? 'border-[#14543D] bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4]'
                              : 'border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7]'
                          }`}
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/15"
                            style={{ backgroundColor: preset.swatchHex }}
                          />
                          <span className="truncate">{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    طريقة الحصول
                  </label>
                  <select
                    value={frameForm.source}
                    onChange={(e) =>
                      setFrameForm(
                        (f) => f && { ...f, source: e.target.value as RewardSource }
                      )
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  >
                    {SOURCE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {frameForm.source === 'shop' && (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      السعر بنقاط نِزال
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={frameForm.costPoints}
                      onChange={(e) =>
                        setFrameForm((f) => f && { ...f, costPoints: e.target.value })
                      }
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] font-mono tabular-nums text-xs sm:text-sm"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830]">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={frameForm.isActive}
                    onChange={(e) =>
                      setFrameForm((f) => f && { ...f, isActive: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#14543D]"
                  />
                  <span>ظاهر ومفعّل للاعبين</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFrameForm(null)}
                    className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={savingCatalog}
                    className="min-h-[40px] px-5 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>{savingCatalog ? 'جاري الحفظ...' : 'حفظ الإطار'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {customFrames.length > 0 && (
            <div className="space-y-3">
              <h4 className="text-xs font-bold text-[#14543D] dark:text-[#5CE0A4]">
                الإطارات المضافة ({customFrames.length})
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {customFrames.map((item) => {
                  const rarity = RARITY_META[item.rarity];
                  const preset =
                    FRAME_STYLE_PRESETS[item.frameStyleKey || 'emerald'] ||
                    FRAME_STYLE_PRESETS.emerald;
                  const isConfirmingDelete = confirmDeleteId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`bg-[#FFFFFF] dark:bg-[#171E1A] border rounded-2xl p-4 space-y-3 ${
                        item.isActive
                          ? 'border-[#14543D]/35 dark:border-[#5CE0A4]/35'
                          : 'border-[#E5E8DD] dark:border-[#2B3830] opacity-70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl bg-[#14543D] text-white flex items-center justify-center font-display font-bold text-sm shrink-0 ${preset.ringClass}`}
                          >
                            ن
                          </div>
                          <div className="min-w-0">
                            <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                              {item.label}
                            </div>
                            <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7] flex items-center gap-1.5">
                              <span className={rarity.textClass}>{rarity.label}</span>
                              {!item.isActive && (
                                <span className="text-amber-600">· مخفي</span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={savingCatalog}
                            onClick={() => void handleToggleItemActive(item)}
                            className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-[#52574E] cursor-pointer"
                          >
                            {item.isActive ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setFrameForm({
                                id: item.id,
                                type: 'frame',
                                label: item.label,
                                description: item.description,
                                rarity: item.rarity,
                                source: item.source,
                                costPoints: String(item.costPoints || 0),
                                frameStyleKey: item.frameStyleKey || 'emerald',
                                iconKey: 'star',
                                isActive: item.isActive,
                                createdAt: item.createdAt,
                              })
                            }
                            className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-[#52574E] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteId(isConfirmingDelete ? null : item.id)
                            }
                            className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {item.description && (
                        <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                          {item.description}
                        </p>
                      )}

                      <div className="text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4]">
                        {item.source === 'default'
                          ? 'مجاني للجميع'
                          : item.source === 'shop'
                          ? `في المتجر: ${item.costPoints || 0} نقطة نِزال`
                          : 'يُفتح عبر تحدٍّ'}
                      </div>

                      {isConfirmingDelete && (
                        <div className="pt-2 border-t border-rose-200 dark:border-rose-900/50 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                            حذف الإطار؟
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={savingCatalog}
                              onClick={() => void handleDeleteCustomItem(item)}
                              className="min-h-[30px] px-2.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                            >
                              حذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[30px] px-2 rounded-lg border border-[#E5E8DD] text-[11px] font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-3">
            <h4 className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
              الإطارات الأساسية ({builtinFrames.length})
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {builtinFrames.map((item) => {
                const rarity = RARITY_META[item.rarity];
                return (
                  <div
                    key={item.id}
                    className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4 space-y-2.5"
                  >
                    <div className="flex items-center gap-3">
                      <PlayerAvatar
                        displayName="ن"
                        avatarPreset="emerald_falcon"
                        frameId={item.id}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                          {item.label}
                        </div>
                        <div className={`text-[11px] font-bold ${rarity.textClass}`}>
                          {rarity.label}
                        </div>
                      </div>
                    </div>
                    <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                      {item.description}
                    </p>
                    <div className="text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4]">
                      {item.source === 'default'
                        ? 'متاح افتراضياً للجميع'
                        : item.source === 'shop'
                        ? `في المتجر: ${item.costPoints} نقطة نِزال`
                        : 'يُفتح عبر إنجاز'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 4: PRIZES, BADGES & TITLES */}
      {subTab === 'prizes' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                الجوائز والأوسمة والألقاب
              </h3>
              <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                أضف جوائز وأوسمة تذكارية أو ألقاباً جديدة للاعبين لعرضها في المتجر والخزانة وربطها بالتحديات.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPrizeForm(makeEmptyItemForm('badge'))}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة جائزة أو لقب</span>
            </button>
          </div>

          {prizeForm && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveCustomItem(prizeForm, 'prize');
              }}
              className="bg-[#FFFFFF] dark:bg-[#171E1A] border-2 border-[#F07842]/45 rounded-2xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-[#E5E8DD] dark:border-[#2B3830] pb-3">
                <h4 className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  {prizeForm.id ? 'تعديل الجائزة / اللقب' : 'إضافة جائزة أو لقب جديد'}
                </h4>
                <button
                  type="button"
                  onClick={() => setPrizeForm(null)}
                  className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-[#52574E] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    نوع العنصر
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: 'badge' as const, label: 'جائزة / وسام' },
                      { value: 'title' as const, label: 'لقب لاعب' },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setPrizeForm((f) => f && { ...f, type: opt.value })
                        }
                        className={`min-h-[40px] px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                          prizeForm.type === opt.value
                            ? 'bg-[#14543D] text-white border-[#14543D]'
                            : 'bg-[#F7F8F1] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7] border-[#E5E8DD] dark:border-[#2B3830]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    الندرة
                  </label>
                  <select
                    value={prizeForm.rarity}
                    onChange={(e) =>
                      setPrizeForm(
                        (f) => f && { ...f, rarity: e.target.value as AchievementRarity }
                      )
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  >
                    {RARITY_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {RARITY_META[r].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2 space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    الاسم *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={prizeForm.label}
                    onChange={(e) =>
                      setPrizeForm((f) => f && { ...f, label: e.target.value })
                    }
                    placeholder={
                      prizeForm.type === 'badge'
                        ? 'مثال: كأس الموسم الشتوي'
                        : 'مثال: فارس الثقافة'
                    }
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  />
                </div>

                <div className="md:col-span-2 space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    الوصف
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={prizeForm.description}
                    onChange={(e) =>
                      setPrizeForm((f) => f && { ...f, description: e.target.value })
                    }
                    placeholder="وصف مختصر يوضح قيمة الجائزة أو اللقب..."
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    طريقة الحصول
                  </label>
                  <select
                    value={prizeForm.source}
                    onChange={(e) =>
                      setPrizeForm(
                        (f) => f && { ...f, source: e.target.value as RewardSource }
                      )
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm"
                  >
                    {SOURCE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {prizeForm.source === 'shop' && (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      السعر بنقاط نِزال
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={prizeForm.costPoints}
                      onChange={(e) =>
                        setPrizeForm((f) => f && { ...f, costPoints: e.target.value })
                      }
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] font-mono tabular-nums text-xs sm:text-sm"
                    />
                  </div>
                )}

                <div className="md:col-span-2 space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    الأيقونة
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ACHIEVEMENT_ICON_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() =>
                          setPrizeForm((f) => f && { ...f, iconKey: opt.key })
                        }
                        className={`min-h-[38px] px-3 py-1.5 rounded-xl border inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer ${
                          prizeForm.iconKey === opt.key
                            ? 'bg-[#F07842] text-white border-[#F07842]'
                            : 'bg-[#F7F8F1] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7] border-[#E5E8DD] dark:border-[#2B3830]'
                        }`}
                      >
                        {renderRewardIcon(opt.key, 'w-3.5 h-3.5')}
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830]">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prizeForm.isActive}
                    onChange={(e) =>
                      setPrizeForm((f) => f && { ...f, isActive: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#14543D]"
                  />
                  <span>ظاهر ومفعّل للاعبين</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPrizeForm(null)}
                    className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={savingCatalog}
                    className="min-h-[40px] px-5 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>{savingCatalog ? 'جاري الحفظ...' : 'حفظ العنصر'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {customPrizes.length > 0 && (
            <div className="space-y-3">
              <h4 className="text-xs font-bold text-[#F07842]">
                الجوائز والألقاب المضافة ({customPrizes.length})
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {customPrizes.map((item) => {
                  const rarity = RARITY_META[item.rarity];
                  const isConfirmingDelete = confirmDeleteId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`bg-[#FFFFFF] dark:bg-[#171E1A] border rounded-2xl p-4 space-y-3 ${
                        item.isActive
                          ? 'border-[#F07842]/35'
                          : 'border-[#E5E8DD] dark:border-[#2B3830] opacity-70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${rarity.accentBgClass} ${rarity.borderClass} ${rarity.textClass}`}
                          >
                            {renderRewardIcon(item.iconKey, 'w-5 h-5')}
                          </div>
                          <div className="min-w-0">
                            <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                              {item.label}
                            </div>
                            <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7] flex items-center gap-1.5">
                              <span>{getRewardTypeLabel(item.type)}</span>
                              <span>·</span>
                              <span className={rarity.textClass}>{rarity.label}</span>
                              {!item.isActive && (
                                <span className="text-amber-600">· مخفي</span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={savingCatalog}
                            onClick={() => void handleToggleItemActive(item)}
                            className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-[#52574E] cursor-pointer"
                          >
                            {item.isActive ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPrizeForm({
                                id: item.id,
                                type: item.type,
                                label: item.label,
                                description: item.description,
                                rarity: item.rarity,
                                source: item.source,
                                costPoints: String(item.costPoints || 0),
                                frameStyleKey: 'emerald',
                                iconKey: item.iconKey || 'trophy',
                                isActive: item.isActive,
                                createdAt: item.createdAt,
                              })
                            }
                            className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-[#52574E] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteId(isConfirmingDelete ? null : item.id)
                            }
                            className="w-8 h-8 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {item.description && (
                        <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                          {item.description}
                        </p>
                      )}

                      <div className="text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4]">
                        {item.source === 'default'
                          ? 'مجاني للجميع'
                          : item.source === 'shop'
                          ? `في المتجر: ${item.costPoints || 0} نقطة نِزال`
                          : 'يُفتح عبر تحدٍّ'}
                      </div>

                      {isConfirmingDelete && (
                        <div className="pt-2 border-t border-rose-200 dark:border-rose-900/50 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                            حذف العنصر؟
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={savingCatalog}
                              onClick={() => void handleDeleteCustomItem(item)}
                              className="min-h-[30px] px-2.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                            >
                              حذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[30px] px-2 rounded-lg border border-[#E5E8DD] text-[11px] font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-3">
            <h4 className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
              الألقاب الأساسية ({builtinTitles.length})
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {builtinTitles.map((item) => {
                const rarity = RARITY_META[item.rarity];
                return (
                  <div
                    key={item.id}
                    className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4 space-y-2.5"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${rarity.accentBgClass} ${rarity.borderClass} ${rarity.textClass}`}
                      >
                        <Award className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                          {item.label}
                        </div>
                        <div className={`text-[11px] font-bold ${rarity.textClass}`}>
                          {rarity.label}
                        </div>
                      </div>
                    </div>
                    <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                      {item.description}
                    </p>
                    <div className="text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4]">
                      {item.source === 'default'
                        ? 'متاح افتراضياً للجميع'
                        : item.source === 'shop'
                        ? `في المتجر: ${item.costPoints} نقطة نِزال`
                        : 'يُفتح عبر إنجاز'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
