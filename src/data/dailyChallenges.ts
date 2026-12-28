import type {
  DailyChallengeContext,
  DailyChallengeDefinition,
  DailyChallengeEvaluation,
  PlayerPublicRewards,
} from '../types/rewards';
import type { UserGameMatch } from '../types/match';

export const DAILY_CHALLENGES_PER_DAY = 3;

export const DAILY_CHALLENGES_POOL: DailyChallengeDefinition[] = [
  {
    id: 'daily_play_1',
    title: 'جولة اليوم',
    description: 'خُض مباراة واحدة على الأقل اليوم (محلية أو أونلاين).',
    iconKey: 'gamepad',
    target: 1,
    unitLabel: 'مباراة',
    xpReward: 70,
    pointsReward: 35,
    getCurrentValue: (ctx) => ctx.todayMatches,
  },
  {
    id: 'daily_complete_1',
    title: 'حتى الصافرة',
    description: 'أكمل مباراة واحدة اليوم حتى نهايتها.',
    iconKey: 'award',
    target: 1,
    unitLabel: 'مباراة مكتملة',
    xpReward: 90,
    pointsReward: 45,
    getCurrentValue: (ctx) => ctx.todayCompletedMatches,
  },
  {
    id: 'daily_play_2',
    title: 'حماس اليوم',
    description: 'العب مباراتين خلال اليوم لتعزيز مستواك.',
    iconKey: 'flame',
    target: 2,
    unitLabel: 'مباريات',
    xpReward: 120,
    pointsReward: 60,
    getCurrentValue: (ctx) => ctx.todayMatches,
  },
  {
    id: 'daily_win_1',
    title: 'انتصار اليوم',
    description: 'حقق فوزاً واحداً في مواجهة مكتملة اليوم (أونلاين أو محلية).',
    iconKey: 'trophy',
    target: 1,
    unitLabel: 'فوز',
    xpReward: 140,
    pointsReward: 70,
    getCurrentValue: (ctx) => ctx.todayWins,
  },
  {
    id: 'daily_online_1',
    title: 'مواجهة عن بُعد',
    description: 'شارك في مباراة أونلاين واحدة اليوم.',
    iconKey: 'swords',
    target: 1,
    unitLabel: 'مباراة أونلاين',
    xpReward: 95,
    pointsReward: 50,
    getCurrentValue: (ctx) => ctx.todayOnlineMatches,
  },
  {
    id: 'daily_questions_10',
    title: 'عشرة أسئلة',
    description: 'شارك في الإجابة على 10 أسئلة اليوم.',
    iconKey: 'book',
    target: 10,
    unitLabel: 'أسئلة',
    xpReward: 80,
    pointsReward: 40,
    getCurrentValue: (ctx) => ctx.todayQuestionsPlayed,
  },
  {
    id: 'daily_questions_20',
    title: 'تحدي المعرفة اليومي',
    description: 'خُض تجربة 20 سؤالاً خلال اليوم.',
    iconKey: 'sparkles',
    target: 20,
    unitLabel: 'سؤالاً',
    xpReward: 130,
    pointsReward: 65,
    getCurrentValue: (ctx) => ctx.todayQuestionsPlayed,
  },
  {
    id: 'daily_score_1000',
    title: 'نقطة انطلاق',
    description: 'سجّل 1,000 نقطة أو أكثر في مباراة واحدة اليوم.',
    iconKey: 'zap',
    target: 1000,
    unitLabel: 'نقطة',
    xpReward: 100,
    pointsReward: 50,
    getCurrentValue: (ctx) => ctx.todayBestScore,
  },
  {
    id: 'daily_score_2000',
    title: 'ذروة الأداء',
    description: 'حقّق 2,000 نقطة في مباراة واحدة اليوم.',
    iconKey: 'target',
    target: 2000,
    unitLabel: 'نقطة',
    xpReward: 150,
    pointsReward: 80,
    getCurrentValue: (ctx) => ctx.todayBestScore,
  },
  {
    id: 'daily_total_2500',
    title: 'حصاد اليوم',
    description: 'اجمع 2,500 نقطة إجمالية عبر مبارياتك اليوم.',
    iconKey: 'star',
    target: 2500,
    unitLabel: 'نقطة',
    xpReward: 125,
    pointsReward: 65,
    getCurrentValue: (ctx) => ctx.todayTotalPoints,
  },
  {
    id: 'daily_categories_3',
    title: 'تنوع الفئات',
    description: 'جرّب 3 فئات فرعية مختلفة خلال مباريات اليوم.',
    iconKey: 'compass',
    target: 3,
    unitLabel: 'فئات',
    xpReward: 85,
    pointsReward: 45,
    getCurrentValue: (ctx) => ctx.todayDistinctCategories,
  },
  {
    id: 'daily_local_1',
    title: 'جلسة الأصدقاء',
    description: 'خُض مباراة محلية واحدة اليوم مع فريقك.',
    iconKey: 'users',
    target: 1,
    unitLabel: 'مباراة محلية',
    xpReward: 80,
    pointsReward: 40,
    getCurrentValue: (ctx) => ctx.todayLocalMatches,
  },
];

export function getTodayDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function hashDateKey(dateKey: string): number {
  let h = 2166136261;
  for (let i = 0; i < dateKey.length; i++) {
    h ^= dateKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministically rotates 3 daily challenges per calendar day (zero extra DB writes). */
export function getDailyChallengesForDate(
  dateKey = getTodayDateKey()
): DailyChallengeDefinition[] {
  const pool = [...DAILY_CHALLENGES_POOL];
  let seed = hashDateKey(dateKey);
  const picked: DailyChallengeDefinition[] = [];
  while (picked.length < DAILY_CHALLENGES_PER_DAY && pool.length > 0) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const idx = seed % pool.length;
    const [chosen] = pool.splice(idx, 1);
    picked.push(chosen);
  }
  return picked;
}

function extractMatchTimestampMs(match: UserGameMatch): number {
  const candidate = (match as { updatedAt?: unknown; createdAt?: unknown; startedAt?: unknown }).updatedAt ??
    (match as { createdAt?: unknown }).createdAt ??
    (match as { startedAt?: unknown }).startedAt;
  if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
  if (typeof candidate === 'string') {
    const parsed = Date.parse(candidate);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (candidate && typeof (candidate as { toMillis?: () => number }).toMillis === 'function') {
    try {
      return (candidate as { toMillis: () => number }).toMillis();
    } catch {
      return 0;
    }
  }
  return 0;
}

export function buildDailyChallengeContext(params: {
  matches: UserGameMatch[];
  displayName?: string | null;
  dateKey?: string;
}): DailyChallengeContext {
  const { matches, displayName, dateKey = getTodayDateKey() } = params;
  const normalizedDisplay = (displayName || '').trim().toLowerCase();

  let todayMatches = 0;
  let todayCompletedMatches = 0;
  let todayWins = 0;
  let todayOnlineMatches = 0;
  let todayLocalMatches = 0;
  let todayQuestionsPlayed = 0;
  let todayBestScore = 0;
  let todayTotalPoints = 0;
  const categories = new Set<string>();

  for (const match of matches) {
    const ts = extractMatchTimestampMs(match);
    if (!ts) continue;
    if (getTodayDateKey(new Date(ts)) !== dateKey) continue;

    todayMatches++;
    const isOnline = match.mode === 'online' || Boolean(match.roomCode);
    if (isOnline) todayOnlineMatches++;
    else todayLocalMatches++;

    const isCompleted = match.status === 'completed';
    if (isCompleted) todayCompletedMatches++;

    const tiles =
      Array.isArray(match.usedTileKeys) && match.usedTileKeys.length > 0
        ? match.usedTileKeys.length
        : Math.max(0, Math.round(Number(match.totalQuestionsPlayed) || 0));
    todayQuestionsPlayed += tiles;

    const teams = Array.isArray(match.teams) ? match.teams : [];
    const userNameLower = (match.userName || '').trim().toLowerCase();
    const matchedTeam =
      (match.myTeamId && teams.find((t) => t.id === match.myTeamId)) ||
      (normalizedDisplay
        ? teams.find((t) =>
            (t.players || []).some(
              (p) => String(p || '').trim().toLowerCase() === normalizedDisplay
            )
          )
        : undefined) ||
      (userNameLower
        ? teams.find((t) =>
            (t.players || []).some(
              (p) => String(p || '').trim().toLowerCase() === userNameLower
            )
          )
        : undefined);

    const score = matchedTeam
      ? Math.max(0, Math.round(Number(matchedTeam.score) || 0))
      : teams.length > 0
      ? Math.max(0, ...teams.map((t) => Math.max(0, Math.round(Number(t.score) || 0))))
      : 0;
    if (score > todayBestScore) todayBestScore = score;
    todayTotalPoints += score;

    if (isCompleted && teams.length >= 2 && matchedTeam) {
      const sorted = [...teams].sort(
        (a, b) => (Number(b.score) || 0) - (Number(a.score) || 0)
      );
      const topScore = Number(sorted[0]?.score) || 0;
      const secondScore = Number(sorted[1]?.score) || 0;
      if (sorted[0]?.id === matchedTeam.id && topScore > secondScore && topScore > 0) {
        todayWins++;
      }
    }

    for (const cat of match.selectedSubcategories || []) {
      const clean = String(cat || '').trim().toLowerCase();
      if (clean) categories.add(clean);
    }
  }

  return {
    todayMatches,
    todayCompletedMatches,
    todayWins,
    todayOnlineMatches,
    todayLocalMatches,
    todayQuestionsPlayed,
    todayBestScore,
    todayTotalPoints,
    todayDistinctCategories: categories.size,
  };
}

export function evaluateDailyChallenges(
  context: DailyChallengeContext,
  state: PlayerPublicRewards,
  dateKey = getTodayDateKey()
): DailyChallengeEvaluation[] {
  const claimedSet = new Set(
    state.dailyChallengeKey === dateKey ? state.claimedDailyIds || [] : []
  );
  return getDailyChallengesForDate(dateKey).map((definition) => {
    const raw = Math.max(0, Math.floor(definition.getCurrentValue(context)));
    const current = Math.min(raw, definition.target);
    const progressPct =
      definition.target > 0
        ? Math.min(100, Math.round((current / definition.target) * 100))
        : 100;
    const completed = raw >= definition.target;
    const claimed = claimedSet.has(definition.id);
    return {
      definition,
      current,
      target: definition.target,
      progressPct,
      completed,
      claimed,
      claimable: completed && !claimed,
    };
  });
}

export function getTimeUntilNextDailyResetLabel(now = new Date()): string {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  const diffMs = Math.max(0, next.getTime() - now.getTime());
  const hours = Math.floor(diffMs / 3600000);
  const mins = Math.floor((diffMs % 3600000) / 60000);
  if (hours === 0) return `يتجدد خلال ${mins} دقيقة`;
  return `يتجدد خلال ${hours} س و${mins} د`;
}
