import type { Top10Entry } from './game.ts';

export type Top10Phase = 'playing' | 'tiebreaker' | 'completed';

export interface Top10TeamRef {
  id: string;
  name: string;
  color: string;
}

export interface Top10DiscoveredEntry {
  rank: number;
  answer: string;
  discoveredByTeamIndex: number;
  discoveredByTeamId: string;
  discoveredByTeamName: string;
  discoveredByRole?: 'host' | 'guest';
  pointsAwarded: number;
  submittedText?: string;
}

export interface Top10GuessFeedback {
  status: 'correct' | 'wrong' | 'duplicate' | 'timeout' | 'ended';
  actorTeamIndex: number;
  actorTeamName: string;
  actorRole?: 'host' | 'guest';
  submittedAnswer: string;
  matchedRank?: number;
  matchedAnswer?: string;
  pointsAwarded: number;
  message: string;
  isTiebreaker?: boolean;
  timestamp?: number;
}

export interface Top10RoundState {
  phase: Top10Phase;
  endedEarly?: boolean;
  totalEntries: number;
  discoveredEntries: Top10DiscoveredEntry[];
  internalScores: Record<string, number>;
  activeTurnTeamIndex: number;
  currentTurnRole?: 'host' | 'guest';
  turnCount: number;
  criteria?: string;
  relevantDate?: string;
  source?: string;
  tiedTeamIndices?: number[];
  tiebreakerCycleNumber?: number;
  tiebreakerCursorIndex?: number;
  tiebreakerCycleScores?: Record<string, number>;
  tiebreakerAttemptedTeamsInCycle?: number[];
  tiebreakerPromptId?: string;
  tiebreakerPrompt?: string;
  usedTiebreakerPromptIds?: string[];
  lastFeedback?: Top10GuessFeedback | null;
  winnerTeamIndex?: number | null;
  winnerTeamId?: string | null;
  winnerTeamName?: string | null;
  awardedMainPoints?: number;
  /** Populated when phase === 'completed' or endedEarly triggers tiebreaker */
  revealedAllEntries?: Top10Entry[];
}
