export type AchievementCategory =
  | 'matches'
  | 'wins'
  | 'score'
  | 'questions'
  | 'social'
  | 'modes';

export type AchievementRarity = 'common' | 'rare' | 'epic' | 'legendary';

export type RewardType = 'title' | 'frame' | 'badge';

export type RewardSource = 'default' | 'achievement' | 'shop';

export type FrameStylePresetKey =
  | 'emerald'
  | 'gold'
  | 'flame'
  | 'sapphire'
  | 'violet'
  | 'ruby'
  | 'cyan'
  | 'mint'
  | 'rose'
  | 'obsidian'
  | 'bronze'
  | 'sunset';

export type AchievementMetricKey =
  | 'totalMatches'
  | 'completedMatches'
  | 'localMatches'
  | 'onlineMatches'
  | 'wins'
  | 'winRate'
  | 'totalQuestionsPlayed'
  | 'highestScore'
  | 'totalPointsScored'
  | 'distinctSubcategoriesCount'
  | 'friendsCount'
  | 'profileCompletedSteps'
  | 'modesPlayedCount';

export type AchievementIconKey =
  | 'gamepad'
  | 'flame'
  | 'trophy'
  | 'crown'
  | 'target'
  | 'zap'
  | 'award'
  | 'book'
  | 'compass'
  | 'users'
  | 'sparkles'
  | 'shield'
  | 'swords'
  | 'star';

export interface PlayerRewardsContext {
  totalMatches: number;
  completedMatches: number;
  localMatches: number;
  onlineMatches: number;
  wins: number;
  winRate: number;
  completedOnlineWithOutcome: number;
  totalQuestionsPlayed: number;
  highestScore: number;
  totalPointsScored: number;
  distinctSubcategoriesCount: number;
  friendsCount: number;
  hasProfileBio: boolean;
  hasFavoriteCategory: boolean;
}

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  category: AchievementCategory;
  rarity: AchievementRarity;
  iconKey: AchievementIconKey;
  target: number;
  unitLabel: string;
  xpReward: number;
  pointsReward: number;
  unlocksRewardId?: string;
  metricKey?: AchievementMetricKey;
  isCustom?: boolean;
  isActive?: boolean;
  getCurrentValue: (ctx: PlayerRewardsContext) => number;
}

export interface AchievementEvaluation {
  definition: AchievementDefinition;
  current: number;
  target: number;
  progressPct: number;
  unlocked: boolean;
  claimed: boolean;
  claimable: boolean;
}

export interface RewardItemDefinition {
  id: string;
  type: RewardType;
  label: string;
  description: string;
  rarity: AchievementRarity;
  source: RewardSource;
  costPoints?: number;
  requiredAchievementId?: string;
  /** CSS ring/border classes used by PlayerAvatar when type === 'frame' */
  frameRingClass?: string;
  frameStyleKey?: FrameStylePresetKey;
  iconKey?: AchievementIconKey;
  /** Subtle badge text color classes when displaying the title */
  titleAccentClass?: string;
  /** Preview hex swatch for UI display */
  swatchHex: string;
  isCustom?: boolean;
  isActive?: boolean;
}

export interface CustomRewardItem {
  id: string;
  type: RewardType;
  label: string;
  description: string;
  rarity: AchievementRarity;
  source: RewardSource;
  costPoints?: number;
  frameStyleKey?: FrameStylePresetKey;
  iconKey?: AchievementIconKey;
  swatchHex: string;
  isActive: boolean;
  createdAt: number;
}

export interface CustomAchievementItem {
  id: string;
  title: string;
  description: string;
  category: AchievementCategory;
  rarity: AchievementRarity;
  iconKey: AchievementIconKey;
  metricKey: AchievementMetricKey;
  target: number;
  unitLabel: string;
  xpReward: number;
  pointsReward: number;
  unlocksRewardId?: string;
  isActive: boolean;
  createdAt: number;
}

export interface PlayerPublicRewards {
  xp: number;
  level: number;
  rewardPoints: number;
  claimedAchievementIds: string[];
  unlockedRewardIds: string[];
  equippedTitleId: string | null;
  equippedFrameId: string | null;
  pinnedBadgeIds?: string[];
  dailyChallengeKey?: string | null;
  claimedDailyIds?: string[];
  updatedAt: number;
}

export interface DailyChallengeContext {
  todayMatches: number;
  todayCompletedMatches: number;
  todayWins: number;
  todayOnlineMatches: number;
  todayLocalMatches: number;
  todayQuestionsPlayed: number;
  todayBestScore: number;
  todayTotalPoints: number;
  todayDistinctCategories: number;
}

export interface DailyChallengeDefinition {
  id: string;
  title: string;
  description: string;
  iconKey: AchievementIconKey;
  target: number;
  unitLabel: string;
  xpReward: number;
  pointsReward: number;
  getCurrentValue: (ctx: DailyChallengeContext) => number;
}

export interface DailyChallengeEvaluation {
  definition: DailyChallengeDefinition;
  current: number;
  target: number;
  progressPct: number;
  completed: boolean;
  claimed: boolean;
  claimable: boolean;
}

export interface LevelProgressInfo {
  level: number;
  rankLabel: string;
  totalXp: number;
  currentLevelStartXp: number;
  nextLevelXp: number;
  xpIntoLevel: number;
  xpNeededForNext: number;
  progressPct: number;
  isMaxLevel: boolean;
}
