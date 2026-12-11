import type {
  Top10Entry,
  Top10TiebreakerPrompt,
  TriviaQuestion,
} from '../types/game.ts';
import type {
  Top10DiscoveredEntry,
  Top10GuessFeedback,
  Top10RoundState,
  Top10TeamRef,
} from '../types/top10.ts';
import {
  type AnswerVerificationResult,
  verifySubmittedAnswer,
} from './answerVerification.ts';

const MATCH_SPECIFICITY_PRIORITY: Record<
  NonNullable<AnswerVerificationResult['matchMethod']>,
  number
> = {
  exact_normalized: 1,
  article_stripped: 2,
  space_collapsed: 3,
  numeric_equivalent: 4,
  bilingual_equivalent: 5,
  short_entity_equivalent: 6,
  semantic_equivalent: 7,
  fuzzy_typo: 8,
  empty: 99,
  no_match: 99,
};

export interface Top10GuessOutcome {
  outcome: 'correct' | 'wrong' | 'duplicate' | 'tiebreaker_correct' | 'tiebreaker_wrong' | 'rejected';
  rejectionReason?: 'not_your_turn' | 'empty_answer' | 'already_completed' | 'duplicate';
  nextState: Top10RoundState;
  pointsAwarded: number;
  matchedRank?: number;
  matchedAnswer?: string;
  justCompleted: boolean;
}

const FALLBACK_TOP10_TIEBREAKERS: Top10TiebreakerPrompt[] = [
  {
    id: 'tb-fallback-1',
    prompt: 'سؤال كسر التعادل: ما هي أكبر قارة في العالم من حيث المساحة؟',
    correctAnswer: 'آسيا',
    acceptedAnswers: ['قارة آسيا', 'اسيا', 'Asia'],
  },
  {
    id: 'tb-fallback-2',
    prompt: 'سؤال كسر التعادل: ما هي عاصمة اليابان؟',
    correctAnswer: 'طوكيو',
    acceptedAnswers: ['Tokyo', 'طوكيو الكبرى'],
  },
  {
    id: 'tb-fallback-3',
    prompt: 'سؤال كسر التعادل: كم عدد سور القرآن الكريم؟',
    correctAnswer: '114',
    acceptedAnswers: ['114 سورة', 'مئة وأربع عشرة'],
  },
  {
    id: 'tb-fallback-4',
    prompt: 'سؤال كسر التعادل: ما هو أطول نهر في قارة أفريقيا؟',
    correctAnswer: 'نهر النيل',
    acceptedAnswers: ['النيل', 'Nile'],
  },
  {
    id: 'tb-fallback-5',
    prompt: 'سؤال كسر التعادل: في أي مدينة يقع المسجد الأقصى؟',
    correctAnswer: 'القدس',
    acceptedAnswers: ['بيت المقدس', 'Jerusalem'],
  },
  {
    id: 'tb-fallback-6',
    prompt: 'سؤال كسر التعادل: ما هو العنصر الكيميائي الذي رمزه Fe؟',
    correctAnswer: 'الحديد',
    acceptedAnswers: ['حديد', 'Iron'],
  },
  {
    id: 'tb-fallback-7',
    prompt: 'سؤال كسر التعادل: ما هو أكبر محيط في العالم؟',
    correctAnswer: 'المحيط الهادئ',
    acceptedAnswers: ['الهادئ', 'Pacific Ocean', 'Pacific'],
  },
  {
    id: 'tb-fallback-8',
    prompt: 'سؤال كسر التعادل: من هو أول منتخب فاز بكأس العالم لكرة القدم عام 1930؟',
    correctAnswer: 'الأوروغواي',
    acceptedAnswers: ['اوروغواي', 'أوروغواي', 'Uruguay'],
  },
];

export function isTop10Question(
  q: Partial<TriviaQuestion> | null | undefined
): boolean {
  return (
    Boolean(q) &&
    q?.questionType === 'top10' &&
    Array.isArray(q.top10Entries) &&
    q.top10Entries.length === 10
  );
}

export function getSortedTop10Entries(
  entries: Top10Entry[] | undefined | null
): Top10Entry[] {
  if (!Array.isArray(entries)) return [];
  return [...entries]
    .filter((e) => e && typeof e.rank === 'number' && typeof e.answer === 'string')
    .sort((a, b) => a.rank - b.rank);
}

export function getTop10TiebreakerPool(
  question: Pick<TriviaQuestion, 'top10Tiebreakers'> | null | undefined
): Top10TiebreakerPrompt[] {
  const custom = Array.isArray(question?.top10Tiebreakers)
    ? question.top10Tiebreakers.filter(
        (t) => t && t.id && t.prompt && t.correctAnswer
      )
    : [];
  const seen = new Set(custom.map((t) => t.id));
  const pool = [...custom];
  for (const fb of FALLBACK_TOP10_TIEBREAKERS) {
    if (!seen.has(fb.id)) {
      seen.add(fb.id);
      pool.push(fb);
    }
  }
  return pool;
}

function pickNextTiebreakerPrompt(
  pool: Top10TiebreakerPrompt[],
  usedIds: string[]
): Top10TiebreakerPrompt {
  const usedSet = new Set(usedIds);
  const unused = pool.find((item) => !usedSet.has(item.id));
  if (unused) return unused;
  return pool[usedIds.length % Math.max(1, pool.length)];
}

export function createInitialTop10State(params: {
  teams: Top10TeamRef[];
  startingTeamIndex: number;
  startingRole?: 'host' | 'guest';
  question: Pick<
    TriviaQuestion,
    'top10Entries' | 'top10Criteria' | 'top10RelevantDate' | 'source'
  >;
}): Top10RoundState {
  const safeTeams = params.teams.length > 0
    ? params.teams
    : [
        { id: 'team_1', name: 'الفريق 1', color: '#14543D' },
        { id: 'team_2', name: 'الفريق 2', color: '#F07842' },
      ];
  const safeStartIdx =
    params.startingTeamIndex >= 0 && params.startingTeamIndex < safeTeams.length
      ? params.startingTeamIndex
      : 0;

  const internalScores: Record<string, number> = {};
  for (const team of safeTeams) {
    internalScores[team.id] = 0;
  }

  return {
    phase: 'playing',
    totalEntries: getSortedTop10Entries(params.question.top10Entries).length || 10,
    discoveredEntries: [],
    internalScores,
    activeTurnTeamIndex: safeStartIdx,
    currentTurnRole: params.startingRole || (safeStartIdx === 0 ? 'host' : 'guest'),
    turnCount: 0,
    criteria: params.question.top10Criteria || '',
    relevantDate: params.question.top10RelevantDate || '',
    source: params.question.source || '',
    lastFeedback: null,
  };
}

/**
 * Matches a team's submitted guess against all 10 ranked entries.
 * Selects the entry with the highest verification specificity
 * (exact_normalized -> article_stripped -> space_collapsed -> ... -> fuzzy_typo)
 * so similar names like "تيتان" and "تيتانيا" never collide across ranks.
 */
export function findMatchingTop10Entry(
  submittedText: string,
  entries: Top10Entry[],
  questionText = ''
): Top10Entry | null {
  const clean = submittedText.trim();
  if (!clean) return null;

  const sorted = getSortedTop10Entries(entries);
  let bestEntry: Top10Entry | null = null;
  let bestPriority = 999;

  for (const entry of sorted) {
    const candidates = [entry.answer, ...(entry.acceptedAnswers || [])].filter(
      (c): c is string => typeof c === 'string' && c.trim().length > 0
    );
    for (const candidate of candidates) {
      const res = verifySubmittedAnswer({
        submittedAnswer: clean,
        correctAnswer: candidate,
        questionText,
      });
      if (res.isCorrect) {
        const priority =
          MATCH_SPECIFICITY_PRIORITY[res.matchMethod || 'no_match'] ?? 90;
        if (priority < bestPriority) {
          bestPriority = priority;
          bestEntry = entry;
          if (priority === 1) {
            return bestEntry;
          }
        }
      }
    }
  }

  return bestEntry;
}

function finalizeCompletedState(params: {
  baseState: Top10RoundState;
  winnerTeamIndex: number;
  teams: Top10TeamRef[];
  authoritativeEntries: Top10Entry[];
  mainQuestionPoints: number;
  lastFeedback: Top10GuessFeedback;
}): Top10RoundState {
  const winnerTeam = params.teams[params.winnerTeamIndex];
  return {
    ...params.baseState,
    phase: 'completed',
    winnerTeamIndex: params.winnerTeamIndex,
    winnerTeamId: winnerTeam?.id || null,
    winnerTeamName: winnerTeam?.name || `الفريق ${params.winnerTeamIndex + 1}`,
    awardedMainPoints: params.mainQuestionPoints,
    revealedAllEntries: getSortedTop10Entries(params.authoritativeEntries).map((e) => ({
      rank: e.rank,
      answer: e.answer,
    })),
    lastFeedback: params.lastFeedback,
  };
}

function advanceTiebreakerTurnOrResolve(params: {
  state: Top10RoundState;
  teams: Top10TeamRef[];
  actorTeamIndex: number;
  scoredPoint: 0 | 1;
  authoritativeEntries: Top10Entry[];
  tiebreakerPool: Top10TiebreakerPrompt[];
  mainQuestionPoints: number;
  feedbackBase: Omit<Top10GuessFeedback, 'message'>;
  turnActionLabel: string;
}): { nextState: Top10RoundState; justCompleted: boolean } {
  const {
    state,
    teams,
    actorTeamIndex,
    scoredPoint,
    authoritativeEntries,
    tiebreakerPool,
    mainQuestionPoints,
    feedbackBase,
    turnActionLabel,
  } = params;
  const tiedIndices = state.tiedTeamIndices || [0, 1];
  const cursor = state.tiebreakerCursorIndex ?? 0;
  const actorTeam = teams[actorTeamIndex];
  const nextCycleScores: Record<string, number> = {
    ...(state.tiebreakerCycleScores || {}),
    [actorTeam.id]: (state.tiebreakerCycleScores?.[actorTeam.id] || 0) + scoredPoint,
  };
  const nextAttempted = [
    ...(state.tiebreakerAttemptedTeamsInCycle || []),
    actorTeamIndex,
  ];
  const usedPromptIds = [...(state.usedTiebreakerPromptIds || [])];
  const currentTurnCount = (state.turnCount || 0) + 1;

  // Cycle completed across all tied teams: check if tie is broken
  if (nextAttempted.length >= tiedIndices.length) {
    const maxCycleScore = Math.max(
      ...tiedIndices.map((idx) => nextCycleScores[teams[idx].id] || 0)
    );
    const remainingTied = tiedIndices.filter(
      (idx) => (nextCycleScores[teams[idx].id] || 0) === maxCycleScore
    );

    if (remainingTied.length === 1) {
      const winnerIdx = remainingTied[0];
      const winnerName = teams[winnerIdx]?.name || `الفريق ${winnerIdx + 1}`;
      const nextState = finalizeCompletedState({
        baseState: {
          ...state,
          turnCount: currentTurnCount,
          tiebreakerCycleScores: nextCycleScores,
          tiebreakerAttemptedTeamsInCycle: nextAttempted,
        },
        winnerTeamIndex: winnerIdx,
        teams,
        authoritativeEntries,
        mainQuestionPoints,
        lastFeedback: {
          ...feedbackBase,
          message: `${turnActionLabel} حُسم التعادل وفاز ${winnerName} بقيمة السؤال (+${mainQuestionPoints} نقطة)!`,
        },
      });
      return { nextState, justCompleted: true };
    }

    // Still tied after a full cycle -> advance to next cycle alternating cleanly
    const nextPrompt = pickNextTiebreakerPrompt(tiebreakerPool, usedPromptIds);
    const nextCycleScoresReset = Object.fromEntries(
      remainingTied.map((idx) => [teams[idx].id, 0])
    );
    const nextTeamIdx = remainingTied[0];
    const nextTeamName = teams[nextTeamIdx]?.name || `الفريق ${nextTeamIdx + 1}`;
    return {
      justCompleted: false,
      nextState: {
        ...state,
        phase: 'tiebreaker',
        turnCount: currentTurnCount,
        tiedTeamIndices: remainingTied,
        tiebreakerCycleNumber: (state.tiebreakerCycleNumber || 1) + 1,
        tiebreakerCursorIndex: 0,
        tiebreakerCycleScores: nextCycleScoresReset,
        tiebreakerAttemptedTeamsInCycle: [],
        activeTurnTeamIndex: nextTeamIdx,
        currentTurnRole: nextTeamIdx === 0 ? 'host' : 'guest',
        tiebreakerPromptId: nextPrompt.id,
        tiebreakerPrompt: nextPrompt.prompt,
        usedTiebreakerPromptIds: [...usedPromptIds, nextPrompt.id],
        lastFeedback: {
          ...feedbackBase,
          message: `${turnActionLabel} استمر التعادل! جولة كسر التعادل ${(state.tiebreakerCycleNumber || 1) + 1} — الدور على ${nextTeamName}.`,
        },
      },
    };
  }

  // Advance to next tied team inside current cycle with a fresh prompt
  const nextCursor = cursor + 1;
  const nextTeamIdx = tiedIndices[nextCursor];
  const nextTeamName = teams[nextTeamIdx]?.name || `الفريق ${nextTeamIdx + 1}`;
  const nextPrompt = pickNextTiebreakerPrompt(tiebreakerPool, usedPromptIds);
  return {
    justCompleted: false,
    nextState: {
      ...state,
      phase: 'tiebreaker',
      turnCount: currentTurnCount,
      tiebreakerCursorIndex: nextCursor,
      tiebreakerCycleScores: nextCycleScores,
      tiebreakerAttemptedTeamsInCycle: nextAttempted,
      activeTurnTeamIndex: nextTeamIdx,
      currentTurnRole: nextTeamIdx === 0 ? 'host' : 'guest',
      tiebreakerPromptId: nextPrompt.id,
      tiebreakerPrompt: nextPrompt.prompt,
      usedTiebreakerPromptIds: [...usedPromptIds, nextPrompt.id],
      lastFeedback: {
        ...feedbackBase,
        message: `${turnActionLabel} انتقل دور كسر التعادل إلى ${nextTeamName}.`,
      },
    },
  };
}

export function applyTop10Guess(params: {
  state: Top10RoundState;
  teams: Top10TeamRef[];
  actorTeamIndex: number;
  actorRole?: 'host' | 'guest';
  submittedText: string;
  authoritativeQuestion: Pick<
    TriviaQuestion,
    'questionText' | 'points' | 'top10Entries' | 'top10Tiebreakers' | 'source' | 'top10Criteria' | 'top10RelevantDate'
  >;
  now?: number;
}): Top10GuessOutcome {
  const { state, teams, actorTeamIndex, actorRole, authoritativeQuestion } = params;
  const now = params.now ?? Date.now();
  const safeTeams = teams.length > 0
    ? teams
    : [
        { id: 'team_1', name: 'الفريق 1', color: '#14543D' },
        { id: 'team_2', name: 'الفريق 2', color: '#F07842' },
      ];

  if (state.phase === 'completed') {
    return {
      outcome: 'rejected',
      rejectionReason: 'already_completed',
      nextState: state,
      pointsAwarded: 0,
      justCompleted: false,
    };
  }

  if (actorTeamIndex !== state.activeTurnTeamIndex || actorTeamIndex < 0 || actorTeamIndex >= safeTeams.length) {
    return {
      outcome: 'rejected',
      rejectionReason: 'not_your_turn',
      nextState: state,
      pointsAwarded: 0,
      justCompleted: false,
    };
  }

  const trimmed = params.submittedText.trim();
  if (!trimmed) {
    return {
      outcome: 'rejected',
      rejectionReason: 'empty_answer',
      nextState: state,
      pointsAwarded: 0,
      justCompleted: false,
    };
  }

  const actorTeam = safeTeams[actorTeamIndex];
  const authoritativeEntries = getSortedTop10Entries(authoritativeQuestion.top10Entries);
  const mainPoints = Number(authoritativeQuestion.points || 100);
  const tiebreakerPool = getTop10TiebreakerPool(authoritativeQuestion);

  // TIE-BREAKER PHASE
  if (state.phase === 'tiebreaker') {
    const promptObj =
      tiebreakerPool.find((p) => p.id === state.tiebreakerPromptId) || tiebreakerPool[0];
    const verify = verifySubmittedAnswer({
      submittedAnswer: trimmed,
      correctAnswer: promptObj.correctAnswer,
      acceptedAnswers: promptObj.acceptedAnswers,
      questionText: promptObj.prompt,
    });
    const scoredPoint: 0 | 1 = verify.isCorrect ? 1 : 0;
    const actionLabel = verify.isCorrect
      ? `أجاب ${actorTeam.name} إجابة صحيحة في كسر التعادل!`
      : `إجابة خاطئة من ${actorTeam.name} («${trimmed}») في كسر التعادل.`;

    const resolved = advanceTiebreakerTurnOrResolve({
      state,
      teams: safeTeams,
      actorTeamIndex,
      scoredPoint,
      authoritativeEntries,
      tiebreakerPool,
      mainQuestionPoints: mainPoints,
      turnActionLabel: actionLabel,
      feedbackBase: {
        status: verify.isCorrect ? 'correct' : 'wrong',
        actorTeamIndex,
        actorTeamName: actorTeam.name,
        actorRole,
        submittedAnswer: trimmed,
        matchedAnswer: verify.isCorrect ? promptObj.correctAnswer : undefined,
        pointsAwarded: scoredPoint,
        isTiebreaker: true,
        timestamp: now,
      },
    });

    return {
      outcome: verify.isCorrect ? 'tiebreaker_correct' : 'tiebreaker_wrong',
      nextState: resolved.nextState,
      pointsAwarded: scoredPoint,
      justCompleted: resolved.justCompleted,
    };
  }

  // MAIN TOP 10 DISCOVERY PHASE
  const matched = findMatchingTop10Entry(
    trimmed,
    authoritativeEntries,
    authoritativeQuestion.questionText
  );

  if (matched) {
    const alreadyDiscovered = state.discoveredEntries.find(
      (d) => d.rank === matched.rank
    );
    if (alreadyDiscovered) {
      const feedback: Top10GuessFeedback = {
        status: 'duplicate',
        actorTeamIndex,
        actorTeamName: actorTeam.name,
        actorRole,
        submittedAnswer: trimmed,
        matchedRank: matched.rank,
        matchedAnswer: matched.answer,
        pointsAwarded: 0,
        message: `تم رفض الإجابة: «${matched.answer}» (المركز #${matched.rank}) سبق اكتشافها بواسطة ${alreadyDiscovered.discoveredByTeamName}. أدخل إجابة أخرى لم تُكتشف بعد.`,
        timestamp: now,
      };
      return {
        outcome: 'duplicate',
        rejectionReason: 'duplicate',
        nextState: {
          ...state,
          lastFeedback: feedback,
        },
        pointsAwarded: 0,
        matchedRank: matched.rank,
        matchedAnswer: matched.answer,
        justCompleted: false,
      };
    }

    const internalPointsEarned = matched.rank;
    const discoveredItem: Top10DiscoveredEntry = {
      rank: matched.rank,
      answer: matched.answer,
      discoveredByTeamIndex: actorTeamIndex,
      discoveredByTeamId: actorTeam.id,
      discoveredByTeamName: actorTeam.name,
      ...(actorRole ? { discoveredByRole: actorRole } : {}),
      pointsAwarded: internalPointsEarned,
      submittedText: trimmed,
    };

    const nextDiscovered = [...state.discoveredEntries, discoveredItem];
    const nextInternalScores: Record<string, number> = {
      ...(state.internalScores || {}),
      [actorTeam.id]: (state.internalScores?.[actorTeam.id] || 0) + internalPointsEarned,
    };
    const nextTurnCount = (state.turnCount || 0) + 1;

    // Check if all 10 entries have been discovered
    if (nextDiscovered.length >= authoritativeEntries.length) {
      const maxInternal = Math.max(
        ...safeTeams.map((t) => nextInternalScores[t.id] || 0)
      );
      const topTeamIndices = safeTeams
        .map((_, idx) => idx)
        .filter((idx) => (nextInternalScores[safeTeams[idx].id] || 0) === maxInternal);

      if (topTeamIndices.length === 1) {
        const winnerIdx = topTeamIndices[0];
        const winnerTeam = safeTeams[winnerIdx];
        const finalState = finalizeCompletedState({
          baseState: {
            ...state,
            discoveredEntries: nextDiscovered,
            internalScores: nextInternalScores,
            turnCount: nextTurnCount,
          },
          winnerTeamIndex: winnerIdx,
          teams: safeTeams,
          authoritativeEntries,
          mainQuestionPoints: mainPoints,
          lastFeedback: {
            status: 'correct',
            actorTeamIndex,
            actorTeamName: actorTeam.name,
            actorRole,
            submittedAnswer: trimmed,
            matchedRank: matched.rank,
            matchedAnswer: matched.answer,
            pointsAwarded: internalPointsEarned,
            message: `اكتملت القائمة 10/10! آخر إجابة «${matched.answer}» (المركز ${matched.rank}) — الفائز بجولة Top 10: ${winnerTeam.name} (+${mainPoints} نقطة في النتيجة الرئيسية)!`,
            timestamp: now,
          },
        });
        return {
          outcome: 'correct',
          nextState: finalState,
          pointsAwarded: internalPointsEarned,
          matchedRank: matched.rank,
          matchedAnswer: matched.answer,
          justCompleted: true,
        };
      }

      // Tie detected -> launch alternating tie-breaker phase among tied teams
      const firstPrompt = pickNextTiebreakerPrompt(tiebreakerPool, []);
      const firstTiedIdx = topTeamIndices[0];
      const tiedNames = topTeamIndices
        .map((i) => safeTeams[i]?.name || `الفريق ${i + 1}`)
        .join(' و');

      return {
        outcome: 'correct',
        pointsAwarded: internalPointsEarned,
        matchedRank: matched.rank,
        matchedAnswer: matched.answer,
        justCompleted: false,
        nextState: {
          ...state,
          phase: 'tiebreaker',
          discoveredEntries: nextDiscovered,
          internalScores: nextInternalScores,
          turnCount: nextTurnCount,
          tiedTeamIndices: topTeamIndices,
          tiebreakerCycleNumber: 1,
          tiebreakerCursorIndex: 0,
          tiebreakerCycleScores: Object.fromEntries(
            topTeamIndices.map((idx) => [safeTeams[idx].id, 0])
          ),
          tiebreakerAttemptedTeamsInCycle: [],
          activeTurnTeamIndex: firstTiedIdx,
          currentTurnRole: firstTiedIdx === 0 ? 'host' : 'guest',
          tiebreakerPromptId: firstPrompt.id,
          tiebreakerPrompt: firstPrompt.prompt,
          usedTiebreakerPromptIds: [firstPrompt.id],
          lastFeedback: {
            status: 'correct',
            actorTeamIndex,
            actorTeamName: actorTeam.name,
            actorRole,
            submittedAnswer: trimmed,
            matchedRank: matched.rank,
            matchedAnswer: matched.answer,
            pointsAwarded: internalPointsEarned,
            message: `اكتملت الـ 10 إجابات بتعادل (${maxInternal} نقطة ترتيب) بين ${tiedNames}! بدأت جولة كسر التعادل — الدور على ${safeTeams[firstTiedIdx]?.name}.`,
            timestamp: now,
          },
        },
      };
    }

    // Move turn dynamically to next team
    const nextTeamIdx = (actorTeamIndex + 1) % safeTeams.length;
    const nextTeam = safeTeams[nextTeamIdx];
    return {
      outcome: 'correct',
      pointsAwarded: internalPointsEarned,
      matchedRank: matched.rank,
      matchedAnswer: matched.answer,
      justCompleted: false,
      nextState: {
        ...state,
        discoveredEntries: nextDiscovered,
        internalScores: nextInternalScores,
        activeTurnTeamIndex: nextTeamIdx,
        currentTurnRole: nextTeamIdx === 0 ? 'host' : 'guest',
        turnCount: nextTurnCount,
        lastFeedback: {
          status: 'correct',
          actorTeamIndex,
          actorTeamName: actorTeam.name,
          actorRole,
          submittedAnswer: trimmed,
          matchedRank: matched.rank,
          matchedAnswer: matched.answer,
          pointsAwarded: internalPointsEarned,
          message: `صحيح! ${actorTeam.name} كشف «${matched.answer}» في المركز #${matched.rank} (+${internalPointsEarned} نقطة ترتيب). الدور الآن على ${nextTeam.name}.`,
          timestamp: now,
        },
      },
    };
  }

  // Incorrect guess: 0 internal points, turn passes to next team (team stays eligible)
  const nextTeamIdx = (actorTeamIndex + 1) % safeTeams.length;
  const nextTeam = safeTeams[nextTeamIdx];
  return {
    outcome: 'wrong',
    pointsAwarded: 0,
    justCompleted: false,
    nextState: {
      ...state,
      activeTurnTeamIndex: nextTeamIdx,
      currentTurnRole: nextTeamIdx === 0 ? 'host' : 'guest',
      turnCount: (state.turnCount || 0) + 1,
      lastFeedback: {
        status: 'wrong',
        actorTeamIndex,
        actorTeamName: actorTeam.name,
        actorRole,
        submittedAnswer: trimmed,
        pointsAwarded: 0,
        message: `إجابة غير مدرجة في القائمة («${trimmed}») — 0 نقاط. انتقل الدور إلى ${nextTeam.name}.`,
        timestamp: now,
      },
    },
  };
}

export function passTop10TurnOnTimeout(params: {
  state: Top10RoundState;
  teams: Top10TeamRef[];
  authoritativeQuestion: Pick<
    TriviaQuestion,
    'points' | 'top10Entries' | 'top10Tiebreakers'
  >;
  reason: 'timeout' | 'skip';
  now?: number;
}): { nextState: Top10RoundState; justCompleted: boolean } {
  const { state, teams, authoritativeQuestion, reason } = params;
  const now = params.now ?? Date.now();
  const safeTeams = teams.length > 0
    ? teams
    : [
        { id: 'team_1', name: 'الفريق 1', color: '#14543D' },
        { id: 'team_2', name: 'الفريق 2', color: '#F07842' },
      ];

  if (state.phase === 'completed') {
    return { nextState: state, justCompleted: false };
  }

  const actorTeamIndex =
    state.activeTurnTeamIndex >= 0 && state.activeTurnTeamIndex < safeTeams.length
      ? state.activeTurnTeamIndex
      : 0;
  const actorTeam = safeTeams[actorTeamIndex];
  const actorRole: 'host' | 'guest' = actorTeamIndex === 0 ? 'host' : 'guest';
  const reasonLabel = reason === 'timeout' ? 'انتهى وقت الدور' : 'تم تخطي الدور';

  if (state.phase === 'tiebreaker') {
    const entries = getSortedTop10Entries(authoritativeQuestion.top10Entries);
    const pool = getTop10TiebreakerPool(authoritativeQuestion);
    return advanceTiebreakerTurnOrResolve({
      state,
      teams: safeTeams,
      actorTeamIndex,
      scoredPoint: 0,
      authoritativeEntries: entries,
      tiebreakerPool: pool,
      mainQuestionPoints: Number(authoritativeQuestion.points || 100),
      turnActionLabel: `${reasonLabel} لفريق ${actorTeam.name} (0 نقطة).`,
      feedbackBase: {
        status: reason === 'timeout' ? 'timeout' : 'wrong',
        actorTeamIndex,
        actorTeamName: actorTeam.name,
        actorRole,
        submittedAnswer: reason === 'timeout' ? 'انتهى الوقت' : 'تم التخطي',
        pointsAwarded: 0,
        isTiebreaker: true,
        timestamp: now,
      },
    });
  }

  const nextTeamIdx = (actorTeamIndex + 1) % safeTeams.length;
  const nextTeam = safeTeams[nextTeamIdx];
  return {
    justCompleted: false,
    nextState: {
      ...state,
      activeTurnTeamIndex: nextTeamIdx,
      currentTurnRole: nextTeamIdx === 0 ? 'host' : 'guest',
      turnCount: (state.turnCount || 0) + 1,
      lastFeedback: {
        status: reason === 'timeout' ? 'timeout' : 'wrong',
        actorTeamIndex,
        actorTeamName: actorTeam.name,
        actorRole,
        submittedAnswer: reason === 'timeout' ? 'انتهى الوقت' : 'تم التخطي',
        pointsAwarded: 0,
        message: `${reasonLabel} لـ ${actorTeam.name} (0 نقاط). انتقل الدور إلى ${nextTeam.name}.`,
        timestamp: now,
      },
    },
  };
}

export interface Top10EarlyEndOutcome {
  outcome: 'completed' | 'tiebreaker' | 'rejected';
  rejectionReason?: 'already_completed' | 'already_in_tiebreaker';
  nextState: Top10RoundState;
  justCompleted: boolean;
}

/**
 * Ends an active Top 10 discovery round early ("إنهاء السؤال").
 * - Never awards points for undiscovered entries.
 * - Never resets or modifies previously earned internal ranking points.
 * - Reveals all 10 entries and their actual rankings.
 * - Determines the winner using existing internal score comparison and tie-breaker logic.
 */
export function endTop10RoundEarly(params: {
  state: Top10RoundState;
  teams: Top10TeamRef[];
  actorTeamIndex?: number;
  actorRole?: 'host' | 'guest';
  actorName?: string;
  authoritativeQuestion: Pick<
    TriviaQuestion,
    'points' | 'top10Entries' | 'top10Tiebreakers' | 'source' | 'top10Criteria' | 'top10RelevantDate'
  >;
  now?: number;
}): Top10EarlyEndOutcome {
  const { state, teams, actorRole, authoritativeQuestion } = params;
  const now = params.now ?? Date.now();
  const safeTeams = teams.length > 0
    ? teams
    : [
        { id: 'team_1', name: 'الفريق 1', color: '#14543D' },
        { id: 'team_2', name: 'الفريق 2', color: '#F07842' },
      ];

  if (state.phase === 'completed') {
    return {
      outcome: 'rejected',
      rejectionReason: 'already_completed',
      nextState: state,
      justCompleted: false,
    };
  }

  if (state.phase === 'tiebreaker') {
    return {
      outcome: 'rejected',
      rejectionReason: 'already_in_tiebreaker',
      nextState: state,
      justCompleted: false,
    };
  }

  const fallbackTurnIdx =
    state.activeTurnTeamIndex >= 0 && state.activeTurnTeamIndex < safeTeams.length
      ? state.activeTurnTeamIndex
      : 0;
  const actorIdx =
    typeof params.actorTeamIndex === 'number' &&
    params.actorTeamIndex >= 0 &&
    params.actorTeamIndex < safeTeams.length
      ? params.actorTeamIndex
      : fallbackTurnIdx;
  const actorTeam = safeTeams[actorIdx];
  const actorLabel = params.actorName?.trim() || actorTeam.name;

  // Preserve previously earned internal points verbatim; ensure every team key exists
  const preservedScores: Record<string, number> = {};
  for (const team of safeTeams) {
    preservedScores[team.id] = Number(state.internalScores?.[team.id] || 0);
  }

  const authoritativeEntries = getSortedTop10Entries(authoritativeQuestion.top10Entries);
  const revealedAll = authoritativeEntries.map((e) => ({
    rank: e.rank,
    answer: e.answer,
  }));
  const mainPoints = Number(authoritativeQuestion.points || 100);
  const discoveredCount = state.discoveredEntries.length;
  const totalCount = authoritativeEntries.length || state.totalEntries || 10;

  const maxInternal = Math.max(
    ...safeTeams.map((t) => preservedScores[t.id] || 0)
  );
  const topTeamIndices = safeTeams
    .map((_, idx) => idx)
    .filter((idx) => (preservedScores[safeTeams[idx].id] || 0) === maxInternal);

  if (topTeamIndices.length === 1) {
    const winnerIdx = topTeamIndices[0];
    const winnerTeam = safeTeams[winnerIdx];
    const completedState = finalizeCompletedState({
      baseState: {
        ...state,
        endedEarly: true,
        internalScores: preservedScores,
        turnCount: (state.turnCount || 0) + 1,
      },
      winnerTeamIndex: winnerIdx,
      teams: safeTeams,
      authoritativeEntries,
      mainQuestionPoints: mainPoints,
      lastFeedback: {
        status: 'ended',
        actorTeamIndex: actorIdx,
        actorTeamName: actorLabel,
        actorRole,
        submittedAnswer: 'إنهاء السؤال',
        pointsAwarded: 0,
        message: `تم إنهاء السؤال مبكراً (${discoveredCount}/${totalCount}) وكشف جميع الإجابات. الفائز: ${winnerTeam.name} (+${mainPoints} نقطة في النتيجة الرئيسية)!`,
        timestamp: now,
      },
    });
    return {
      outcome: 'completed',
      nextState: completedState,
      justCompleted: true,
    };
  }

  // Tied internal scores -> reveal all 10 entries and launch alternating tie-breaker among tied teams only
  const tiebreakerPool = getTop10TiebreakerPool(authoritativeQuestion);
  const firstPrompt = pickNextTiebreakerPrompt(tiebreakerPool, state.usedTiebreakerPromptIds || []);
  const firstTiedIdx = topTeamIndices[0];
  const tiedNames = topTeamIndices
    .map((i) => safeTeams[i]?.name || `الفريق ${i + 1}`)
    .join(' و');

  return {
    outcome: 'tiebreaker',
    justCompleted: false,
    nextState: {
      ...state,
      phase: 'tiebreaker',
      endedEarly: true,
      internalScores: preservedScores,
      revealedAllEntries: revealedAll,
      turnCount: (state.turnCount || 0) + 1,
      tiedTeamIndices: topTeamIndices,
      tiebreakerCycleNumber: 1,
      tiebreakerCursorIndex: 0,
      tiebreakerCycleScores: Object.fromEntries(
        topTeamIndices.map((idx) => [safeTeams[idx].id, 0])
      ),
      tiebreakerAttemptedTeamsInCycle: [],
      activeTurnTeamIndex: firstTiedIdx,
      currentTurnRole: firstTiedIdx === 0 ? 'host' : 'guest',
      tiebreakerPromptId: firstPrompt.id,
      tiebreakerPrompt: firstPrompt.prompt,
      usedTiebreakerPromptIds: [
        ...(state.usedTiebreakerPromptIds || []),
        firstPrompt.id,
      ],
      lastFeedback: {
        status: 'ended',
        actorTeamIndex: actorIdx,
        actorTeamName: actorLabel,
        actorRole,
        submittedAnswer: 'إنهاء السؤال',
        pointsAwarded: 0,
        isTiebreaker: true,
        message: `تم إنهاء السؤال مبكراً (${discoveredCount}/${totalCount}) وكشف الإجابات المتبقية. تعادل ${tiedNames} بـ ${maxInternal} نقطة ترتيب — بدأت جولة كسر التعادل، الدور على ${safeTeams[firstTiedIdx]?.name}.`,
        timestamp: now,
      },
    },
  };
}

