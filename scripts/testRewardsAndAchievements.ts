import assert from 'node:assert/strict';
import {
  ACHIEVEMENTS_CATALOG,
  DEFAULT_TITLE_ID,
  REWARD_ITEMS,
  computeLevelFromXp,
  getAllAchievements,
  getAllRewardItems,
  getFrameRingClass,
  getTitleRewardLabel,
  getTotalXpRequiredForLevel,
  registerCustomRewardsCatalog,
} from '../src/data/achievementsAndRewards.ts';
import {
  applyClaimAchievements,
  applyClaimDailyChallenge,
  applyEquipReward,
  applyPurchaseRewardItem,
  applyTogglePinnedBadge,
  buildRewardsContext,
  createEmptyRewardsState,
  evaluateAchievements,
  mergeRewardsSources,
} from '../src/services/rewardsService.ts';
import {
  DAILY_CHALLENGES_PER_DAY,
  buildDailyChallengeContext,
  evaluateDailyChallenges,
  getDailyChallengesForDate,
} from '../src/data/dailyChallenges.ts';
import {
  buildLeaderboardRanking,
  computeLeaderboardXp,
  isExcludedFromLeaderboard,
  sortProfilesForLeaderboard,
} from '../src/services/leaderboardService.ts';
import { computePlayerPublicStats } from '../src/services/profileService.ts';
import type { UserGameMatch } from '../src/types/match.ts';
import type { PlayerProfile } from '../src/types/social.ts';

function run() {
  // 1. Catalog integrity checks
  const achIds = new Set<string>();
  for (const ach of ACHIEVEMENTS_CATALOG) {
    assert.ok(!achIds.has(ach.id), `Duplicate achievement id: ${ach.id}`);
    achIds.add(ach.id);
    assert.ok(ach.target > 0, `Target must be > 0 for ${ach.id}`);
    assert.ok(ach.xpReward > 0, `XP must be > 0 for ${ach.id}`);
    assert.ok(ach.pointsReward > 0, `Points must be > 0 for ${ach.id}`);
  }

  const rewardIds = new Set<string>();
  for (const item of REWARD_ITEMS) {
    assert.ok(!rewardIds.has(item.id), `Duplicate reward id: ${item.id}`);
    rewardIds.add(item.id);
    if (item.type === 'frame') {
      assert.ok(getFrameRingClass(item.id).length > 0, `Missing frame class for ${item.id}`);
    }
    if (item.type === 'title') {
      assert.ok(getTitleRewardLabel(item.id), `Missing title label for ${item.id}`);
    }
  }

  // Verify every unlocksRewardId references a valid reward item
  for (const ach of ACHIEVEMENTS_CATALOG) {
    if (ach.unlocksRewardId) {
      assert.ok(
        rewardIds.has(ach.unlocksRewardId),
        `Achievement ${ach.id} unlocks missing reward ${ach.unlocksRewardId}`
      );
    }
  }

  // 2. XP / Level curve monotonicity
  assert.equal(computeLevelFromXp(0).level, 1);
  assert.equal(computeLevelFromXp(0).progressPct, 0);
  const lvl2Xp = getTotalXpRequiredForLevel(2);
  assert.equal(computeLevelFromXp(lvl2Xp - 1).level, 1);
  assert.equal(computeLevelFromXp(lvl2Xp).level, 2);
  assert.ok(getTotalXpRequiredForLevel(5) > getTotalXpRequiredForLevel(4));

  // 3. Context derivation & achievement evaluation from real match records
  const sampleMatches: UserGameMatch[] = [
    {
      id: 'm1',
      userId: 'u1',
      userName: 'سعود',
      status: 'completed',
      mode: 'online',
      roomCode: 'ABCD',
      myTeamId: 't1',
      teams: [
        { id: 't1', name: 'طويق', color: '#14543D', players: ['سعود'], score: 2600 },
        { id: 't2', name: 'الصقور', color: '#F07842', players: ['خالد'], score: 1200 },
      ],
      selectedSubcategories: ['جغرافيا', 'تاريخ', 'علوم'],
      activeTeamIndex: 0,
      usedTileKeys: Array.from({ length: 12 }, (_, i) => `k${i}`),
    },
    {
      id: 'm2',
      userId: 'u1',
      userName: 'سعود',
      status: 'completed',
      mode: 'local',
      teams: [
        { id: 't1', name: 'طويق', color: '#14543D', players: ['سعود'], score: 1500 },
        { id: 't2', name: 'الصقور', color: '#F07842', players: ['فهد'], score: 900 },
      ],
      selectedSubcategories: ['رياضة', 'أفلام', 'أدب'],
      activeTeamIndex: 0,
      usedTileKeys: Array.from({ length: 40 }, (_, i) => `l${i}`),
    },
  ];

  const ctx = buildRewardsContext({
    matches: sampleMatches,
    profile: { bio: 'عاشق التحديات', favoriteCategory: 'عامة' },
    friendsCount: 2,
    displayName: 'سعود',
  });

  assert.equal(ctx.totalMatches, 2);
  assert.equal(ctx.completedMatches, 2);
  assert.equal(ctx.onlineMatches, 1);
  assert.equal(ctx.localMatches, 1);
  assert.equal(ctx.wins, 2);
  assert.equal(ctx.completedOnlineWithOutcome, 2);
  assert.equal(ctx.winRate, 100);
  assert.equal(ctx.highestScore, 2600);
  assert.equal(ctx.totalPointsScored, 4100);
  assert.equal(ctx.totalQuestionsPlayed, 52);
  assert.equal(ctx.distinctSubcategoriesCount, 6);
  assert.equal(ctx.friendsCount, 2);
  assert.equal(ctx.hasProfileBio, true);
  assert.equal(ctx.hasFavoriteCategory, true);

  const pubStats = computePlayerPublicStats(sampleMatches, { displayName: 'سعود' });
  assert.equal(pubStats.totalMatches, 2);
  assert.equal(pubStats.onlineMatches, 1);
  assert.equal(pubStats.localMatches, 1);
  assert.equal(pubStats.wins, 2);
  assert.equal(pubStats.winRate, 100);

  const initialState = createEmptyRewardsState(1000);
  const evals = evaluateAchievements(ctx, initialState);
  const claimable = evals.filter((e) => e.claimable).map((e) => e.definition.id);
  for (const expected of [
    'first_match',
    'first_win',
    'score_1000',
    'score_2500',
    'questions_50',
    'categories_6',
    'first_friend',
    'profile_complete',
    'both_modes',
  ]) {
    assert.ok(claimable.includes(expected), `Expected ${expected} to be claimable`);
  }
  assert.ok(!claimable.includes('matches_5'), 'matches_5 should NOT be claimable');

  // 4. Claiming awards XP, points, and unlocks attached rewards, and prevents double-claim
  const claimRes = applyClaimAchievements(
    initialState,
    ['first_match', 'score_2500', 'matches_5', 'first_match'],
    ctx,
    2000
  );
  assert.deepEqual(claimRes.claimedIds, ['first_match', 'score_2500']);
  assert.ok(claimRes.gainedXp === 60 + 220);
  assert.ok(claimRes.gainedPoints === 30 + 110);
  assert.ok(claimRes.unlockedRewards.includes('title_rookie_challenger'));
  assert.ok(claimRes.unlockedRewards.includes('title_point_hunter'));

  // Double-claim should be a no-op
  const repeatClaim = applyClaimAchievements(
    claimRes.nextState,
    ['first_match', 'score_2500'],
    ctx,
    3000
  );
  assert.equal(repeatClaim.claimedIds.length, 0);
  assert.equal(repeatClaim.gainedPoints, 0);

  // 5. Shop purchase checks balance & ownership
  const tooExpensive = applyPurchaseRewardItem(claimRes.nextState, 'title_grandmaster', 4000);
  assert.equal(tooExpensive.ok, false);

  const buyMint = applyPurchaseRewardItem(claimRes.nextState, 'frame_mint_spark', 4000);
  assert.equal(buyMint.ok, true);
  assert.equal(buyMint.nextState.rewardPoints, 140 - 90);
  assert.equal(buyMint.nextState.equippedFrameId, 'frame_mint_spark');

  // 6. Equip checks ownership
  const equipLocked = applyEquipReward(buyMint.nextState, 'frame', 'frame_legend_aura', 5000);
  assert.equal(equipLocked.ok, false);

  const equipUnlocked = applyEquipReward(buyMint.nextState, 'title', 'title_point_hunter', 5000);
  assert.equal(equipUnlocked.ok, true);
  assert.equal(equipUnlocked.nextState.equippedTitleId, 'title_point_hunter');

  const unequipFrame = applyEquipReward(equipUnlocked.nextState, 'frame', null, 6000);
  assert.equal(unequipFrame.ok, true);
  assert.equal(unequipFrame.nextState.equippedFrameId, null);

  // 7. Merge sources keeps union of claimed/unlocked and default title
  const merged = mergeRewardsSources(
    { ...claimRes.nextState, updatedAt: 2000 },
    { ...buyMint.nextState, updatedAt: 4000 }
  );
  assert.ok(merged.unlockedRewardIds.includes(DEFAULT_TITLE_ID));
  assert.ok(merged.unlockedRewardIds.includes('frame_mint_spark'));
  assert.ok(merged.claimedAchievementIds.includes('first_match'));

  // 8. Admin multipliers scale payouts & clamp out-of-range values (0.5..5)
  const boostedClaim = applyClaimAchievements(
    initialState,
    ['first_match'],
    ctx,
    7000,
    { xpMultiplier: 2, pointsMultiplier: 1.5 }
  );
  assert.equal(boostedClaim.gainedXp, 60 * 2);
  assert.equal(boostedClaim.gainedPoints, Math.round(30 * 1.5));

  const clampedClaim = applyClaimAchievements(
    initialState,
    ['first_match'],
    ctx,
    8000,
    { xpMultiplier: 99, pointsMultiplier: 0.01 }
  );
  assert.equal(clampedClaim.gainedXp, 60 * 5);
  assert.equal(clampedClaim.gainedPoints, Math.max(1, Math.round(30 * 0.5)));

  // 9. Admin-created custom frames, badges, titles, default items & challenges
  registerCustomRewardsCatalog(
    [
      {
        id: 'custom_frame_violet_test',
        type: 'frame',
        label: 'إطار بنفسجي خاص',
        description: 'إطار مضاف من المشرف',
        rarity: 'epic',
        source: 'achievement',
        frameStyleKey: 'violet',
        swatchHex: '#7C3AED',
        isActive: true,
        createdAt: 1000,
      },
      {
        id: 'custom_badge_winter_cup',
        type: 'badge',
        label: 'كأس الشتاء',
        description: 'جائزة موسمية خاصة',
        rarity: 'legendary',
        source: 'shop',
        costPoints: 50,
        iconKey: 'trophy',
        swatchHex: '#D97706',
        isActive: true,
        createdAt: 1000,
      },
      {
        id: 'custom_frame_free',
        type: 'frame',
        label: 'إطار مجاني',
        description: 'متاح للجميع',
        rarity: 'common',
        source: 'default',
        frameStyleKey: 'mint',
        swatchHex: '#10B981',
        isActive: true,
        createdAt: 1000,
      },
    ],
    [
      {
        id: 'custom_chal_one_win',
        title: 'تحدي الفوز الواحد',
        description: 'اربح مباراة واحدة أونلاين',
        category: 'wins',
        rarity: 'epic',
        iconKey: 'crown',
        metricKey: 'wins',
        target: 1,
        unitLabel: 'فوز',
        xpReward: 150,
        pointsReward: 80,
        unlocksRewardId: 'custom_frame_violet_test',
        isActive: true,
        createdAt: 1000,
      },
    ]
  );

  assert.equal(getAllAchievements().length, ACHIEVEMENTS_CATALOG.length + 1);
  assert.equal(getAllRewardItems().length, REWARD_ITEMS.length + 3);
  assert.ok(getFrameRingClass('custom_frame_violet_test').includes('ring-violet-500'));

  const customEval = evaluateAchievements(ctx, initialState).find(
    (e) => e.definition.id === 'custom_chal_one_win'
  );
  assert.ok(customEval?.claimable, 'Custom challenge should be claimable');

  const customClaim = applyClaimAchievements(
    initialState,
    ['custom_chal_one_win'],
    ctx,
    9000
  );
  assert.deepEqual(customClaim.claimedIds, ['custom_chal_one_win']);
  assert.equal(customClaim.gainedXp, 150);
  assert.equal(customClaim.gainedPoints, 80);
  assert.ok(customClaim.unlockedRewards.includes('custom_frame_violet_test'));

  const equipCustomFrame = applyEquipReward(
    customClaim.nextState,
    'frame',
    'custom_frame_violet_test',
    9100
  );
  assert.equal(equipCustomFrame.ok, true);
  assert.equal(equipCustomFrame.nextState.equippedFrameId, 'custom_frame_violet_test');

  const buyCustomBadge = applyPurchaseRewardItem(
    equipCustomFrame.nextState,
    'custom_badge_winter_cup',
    9200
  );
  assert.equal(buyCustomBadge.ok, true);
  assert.equal(buyCustomBadge.nextState.rewardPoints, 80 - 50);
  assert.ok(buyCustomBadge.nextState.unlockedRewardIds.includes('custom_badge_winter_cup'));

  const equipFreeCustomFrame = applyEquipReward(
    initialState,
    'frame',
    'custom_frame_free',
    9300
  );
  assert.equal(equipFreeCustomFrame.ok, true);
  assert.equal(equipFreeCustomFrame.nextState.equippedFrameId, 'custom_frame_free');

  // 10. Rotating daily challenges (deterministic 3/day, claim once per day, multipliers)
  const dateKey = '2026-12-19';
  const todays = getDailyChallengesForDate(dateKey);
  assert.equal(todays.length, DAILY_CHALLENGES_PER_DAY);
  assert.deepEqual(
    todays.map((d) => d.id),
    getDailyChallengesForDate(dateKey).map((d) => d.id),
    'Daily challenge rotation must be deterministic for the same date'
  );
  const dailyMs = new Date(2026, 11, 19, 14, 0, 0).getTime();
  const dailyMatches: UserGameMatch[] = [
    {
      ...sampleMatches[0],
      updatedAt: dailyMs,
    } as UserGameMatch,
    {
      ...sampleMatches[1],
      updatedAt: dailyMs + 1000,
    } as UserGameMatch,
  ];
  const dailyCtx = buildDailyChallengeContext({
    matches: dailyMatches,
    displayName: 'سعود',
    dateKey,
  });
  assert.equal(dailyCtx.todayMatches, 2);
  assert.equal(dailyCtx.todayWins, 2);
  assert.equal(dailyCtx.todayBestScore, 2600);
  assert.equal(dailyCtx.todayTotalPoints, 4100);
  assert.equal(dailyCtx.todayDistinctCategories, 6);

  const dailyEvals = evaluateDailyChallenges(dailyCtx, initialState, dateKey);
  assert.equal(dailyEvals.length, 3);
  const firstClaimableDaily = dailyEvals.find((d) => d.claimable);
  assert.ok(firstClaimableDaily, 'Expected at least one claimable daily challenge');
  const dailyClaimRes = applyClaimDailyChallenge(
    initialState,
    firstClaimableDaily.definition.id,
    dailyCtx,
    { dateKey, now: dailyMs, xpMultiplier: 2, pointsMultiplier: 1 }
  );
  assert.equal(dailyClaimRes.ok, true);
  assert.equal(dailyClaimRes.gainedXp, firstClaimableDaily.definition.xpReward * 2);
  assert.equal(dailyClaimRes.nextState.dailyChallengeKey, dateKey);
  const dailyRepeat = applyClaimDailyChallenge(
    dailyClaimRes.nextState,
    firstClaimableDaily.definition.id,
    dailyCtx,
    { dateKey, now: dailyMs + 500 }
  );
  assert.equal(dailyRepeat.ok, false, 'Double-claiming a daily challenge must fail');

  // 11. Pinned badges showcase (ownership required, max 3 cap, toggle unpin)
  const pinLocked = applyTogglePinnedBadge(initialState, 'frame_legend_aura');
  assert.equal(pinLocked.ok, false);
  const pinStateBase = {
    ...initialState,
    unlockedRewardIds: [
      DEFAULT_TITLE_ID,
      'title_rookie_challenger',
      'title_point_hunter',
      'frame_mint_spark',
    ],
  };
  const p1 = applyTogglePinnedBadge(pinStateBase, DEFAULT_TITLE_ID);
  assert.equal(p1.ok, true);
  assert.equal(p1.pinned, true);
  const p2 = applyTogglePinnedBadge(p1.nextState, 'title_rookie_challenger');
  assert.equal(p2.ok, true);
  const p3 = applyTogglePinnedBadge(p2.nextState, 'title_point_hunter');
  assert.equal(p3.ok, true);
  assert.equal(p3.nextState.pinnedBadgeIds?.length, 3);
  const p4 = applyTogglePinnedBadge(p3.nextState, 'frame_mint_spark');
  assert.equal(p4.ok, false, 'Pinning a 4th item must fail');
  const unpin = applyTogglePinnedBadge(p3.nextState, DEFAULT_TITLE_ID);
  assert.equal(unpin.ok, true);
  assert.equal(unpin.pinned, false);
  assert.equal(unpin.nextState.pinnedBadgeIds?.length, 2);

  // 12. Leaderboard filtering excludes automated/bot accounts and admins while keeping real players
  const makeProfile = (
    uid: string,
    displayName: string,
    extra?: Partial<PlayerProfile>
  ): PlayerProfile => ({
    uid,
    displayName,
    displayNameLower: displayName.toLowerCase(),
    acceptsInvites: true,
    presenceStatus: 'offline',
    isExplicitlyOnline: false,
    lastHeartbeat: 1000,
    ...extra,
  });

  const excludedCases: PlayerProfile[] = [
    makeProfile('abc123real1', 'المضيف الآلي'),
    makeProfile('abc123real2', 'المشاهد الآلي'),
    makeProfile('abc123real3', 'المضيفي الي'),
    makeProfile('abc123real4', 'المشاهد الي'),
    makeProfile('abc123real5', 'مضيف آلي'),
    makeProfile('abc123real6', 'مشاهد آلي'),
    makeProfile('abc123real7', 'الضيف الآلي'),
    makeProfile('abc123real8', 'لاعب آلي'),
    makeProfile('abc123real9', 'حساب تجريبي'),
    makeProfile('abc123real9b', 'مضيف تجريبي'),
    makeProfile('abc123real9c', 'المضيف التجريبي'),
    makeProfile('abc123real9d', 'مشاهد تجريبي'),
    makeProfile('abc123real9e', 'تجريبي'),
    makeProfile('abc123real10', 'روبوت'),
    makeProfile('abc123real11', 'بوت 1'),
    makeProfile('abc123real12', 'Auto Host'),
    makeProfile('abc123real13', 'Spectator Bot'),
    makeProfile('abc123real14', 'test_user_9'),
    makeProfile('uid_host_p6', 'فهد'),
    makeProfile('uid_spec_p7', 'نورة'),
    makeProfile('host_test_uid_999', 'أحمد'),
    makeProfile('smoke_42', 'خالد'),
    makeProfile('realAdminUid1', 'عماد', { hideFromLeaderboard: true }),
    makeProfile('realAdminUid2', 'عماد'),
  ];
  const adminSet = new Set(['realAdminUid2']);

  for (const p of excludedCases) {
    assert.equal(
      isExcludedFromLeaderboard(p, { excludeUids: adminSet }),
      true,
      `Expected ${p.displayName} (${p.uid}) to be excluded from leaderboard`
    );
  }

  const includedCases: PlayerProfile[] = [
    makeProfile('pReal001', 'علي'),
    makeProfile('pReal002', 'عالي'),
    makeProfile('pReal003', 'غالي'),
    makeProfile('pReal004', 'دالي'),
    makeProfile('pReal005', 'سالي'),
    makeProfile('pReal006', 'إلياس'),
    makeProfile('pReal007', 'خالد'),
    makeProfile('pReal008', 'فهد المضيف'),
    makeProfile('pReal009', 'سارة'),
    makeProfile('pReal010', 'Botanist'),
    makeProfile('pReal011', 'RoboticsFan'),
  ];

  for (const p of includedCases) {
    assert.equal(
      isExcludedFromLeaderboard(p, { excludeUids: adminSet }),
      false,
      `Expected real player ${p.displayName} (${p.uid}) to remain on leaderboard`
    );
  }

  const sortedFiltered = sortProfilesForLeaderboard(
    [...excludedCases, ...includedCases],
    'xp',
    { excludeUids: adminSet }
  );
  assert.equal(sortedFiltered.length, includedCases.length);

  // 13. Deduplication by normalized name & Admin Leaderboard overrides (add / hide / block name / force show)
  const dupProfiles: PlayerProfile[] = [
    makeProfile('dup1', 'أحمد', {
      rewards: {
        xp: 100,
        level: 1,
        rewardPoints: 0,
        claimedAchievementIds: [],
        unlockedRewardIds: [],
        equippedTitleId: null,
        equippedFrameId: null,
        updatedAt: 1000,
      },
    }),
    makeProfile('dup2', 'احمد  ', {
      rewards: {
        xp: 900,
        level: 3,
        rewardPoints: 0,
        claimedAchievementIds: [],
        unlockedRewardIds: [],
        equippedTitleId: null,
        equippedFrameId: null,
        updatedAt: 2000,
      },
    }),
    makeProfile('pBlockedByName', 'ضيف مشبوه'),
    makeProfile('pForceShown', 'مضيف تجريبي', {
      rewards: {
        xp: 400,
        level: 2,
        rewardPoints: 0,
        claimedAchievementIds: [],
        unlockedRewardIds: [],
        equippedTitleId: null,
        equippedFrameId: null,
        updatedAt: 1500,
      },
    }),
    makeProfile('pManualHide', 'سالم'),
  ];

  const curated = buildLeaderboardRanking(
    dupProfiles,
    {
      hiddenUids: ['pManualHide'],
      shownUids: ['pForceShown'],
      hiddenNames: ['ضيف مشبوه'],
      customEntries: [
        {
          id: 'custom_lb_king',
          displayName: 'البطل المضاف',
          xp: 1500,
          wins: 12,
          highestScore: 3200,
          titleLabel: 'بطل الموسم',
          createdAt: 5000,
        },
      ],
      dedupeByName: true,
    },
    'xp',
    adminSet
  );
  assert.deepEqual(
    curated.ranked.map((p) => p.uid),
    ['custom_lb_king', 'dup2', 'pForceShown']
  );
  assert.ok(curated.duplicateUids.has('dup1'));

  // 14. Combined online + offline/local leaderboard XP & custom entry preservation
  const realOfflineHeavy = makeProfile('realOffline1', 'ناصر', {
    stats: {
      totalMatches: 4,
      completedMatches: 4,
      wins: 3,
      winRate: 75,
      onlineMatches: 1,
      localMatches: 3,
      totalQuestionsPlayed: 80,
      highestScore: 1800,
      averageScore: 1200,
      totalPointsScored: 4800,
      updatedAt: 3000,
    },
    rewards: {
      xp: 100,
      level: 1,
      rewardPoints: 0,
      claimedAchievementIds: [],
      unlockedRewardIds: [],
      equippedTitleId: null,
      equippedFrameId: null,
      updatedAt: 3000,
    },
  });
  // base 100 + (4 * 30) + (3 * 20) + floor(4800 / 100) = 100 + 120 + 60 + 48 = 328
  assert.equal(computeLeaderboardXp(realOfflineHeavy), 328);

  const customEntryProfile = curated.ranked.find((p) => p.uid === 'custom_lb_king')!;
  assert.equal(computeLeaderboardXp(customEntryProfile), 1500);

  // Cleanup registry
  registerCustomRewardsCatalog([], []);

  console.log(
    'Rewards, Achievements, Daily Challenges, Pinned Badges & Leaderboard Admin/Filtering verification passed!'
  );
}

run();
