import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, MotionConfig } from 'motion/react';
import {
  Check,
  Clock,
  Eye,
  RotateCcw,
  Trophy,
  Pause,
  Play,
  Users,
  Sparkles,
  Layers,
  Image as ImageIcon,
  ZoomIn,
  X,
  Lock,
  Volume2,
  VolumeX,
  ShieldAlert,
  RefreshCw,
  SlidersHorizontal,
  Send,
  Smartphone,
  Sliders,
} from 'lucide-react';
import {
  MainCategoryMeta,
  PointValue,
  QuestionDedupSettings,
  SubcategoryItem,
  TeamConfig,
  TriviaQuestion,
  VisualEffectsSettings,
} from '../types/game';
import { MAIN_CATEGORIES } from '../data/categoriesAndSeed';
import { CategoryIcon } from '../components/CategoryIcon';
import { QuestionAudioPlayer } from '../components/QuestionAudioPlayer';
import {
  AnimatedScoreCounter,
  AnswerFeedbackBanner,
  AnswerFeedbackFlash,
  getQuestionCardFeedbackAnimation,
  useEffectiveVisualEffects,
} from '../components/GameVisualEffects';
import {
  getNormalizedCategoryAliasPartners,
  inferQuestionMediaType,
  matchesSubcategoryQuestion,
  normalizeArabicCategoryName,
} from '../services/questionService';
import { flushPendingSeenQuestions } from '../services/seenQuestionsService';
import { soundFX } from '../services/soundEffects';
import { TeamAvatarBadge, TeamAvatarIcon } from '../utils/teamAvatars';
import {
  DEFAULT_QUESTION_DEDUP_SETTINGS,
  selectNextQuestionForSlot,
  SlotSelectionResult,
} from '../utils/questionDedupLogic';
import {
  DEFAULT_WALA_KALIMA_SETTINGS,
  isWalaKalimaCategory,
  WalaKalimaSettings,
} from '../types/walaKalima';
import { WalaKalimaBoardModal } from '../components/WalaKalimaBoardModal';
import { WhoAnsweredCorrectlyPanel } from '../components/WhoAnsweredCorrectlyPanel';
import { EndGameConfirmModal } from '../components/EndGameConfirmModal';
import { POINT_TO_DIFFICULTY } from '../types/game';
import {
  AnswerVerificationResult,
  verifySubmittedAnswer,
} from '../utils/answerVerification';
import { normalizeQuestionTimerDuration } from '../utils/timerDuration';
import type { Top10RoundState } from '../types/top10';
import { Top10RoundModal } from '../components/Top10RoundModal';
import {
  applyTop10Guess,
  createInitialTop10State,
  endTop10RoundEarly,
  isTop10Question,
  passTop10TurnOnTimeout,
} from '../utils/top10Logic';
import {
  getAdaptiveCategorySurface,
  getAdaptiveTextColor,
  useThemeMode,
} from '../services/themeService';
import {
  ActiveLifelineEffect,
  LifelineDefinition,
  LifelineUsageMap,
  LifelinesSettings,
} from '../types/lifelines';
import {
  LIFELINES_UPDATED_EVENT,
  buildAnswerHint,
  fetchLifelinesSettingsFromFirestore,
  getActiveLifelinesForMode,
  getEffectiveQuestionPoints,
  getTeamSelectedLifelines,
  incrementLifelineUsage,
  loadCachedLifelinesSettings,
} from '../services/lifelinesService';
import { LifelinesBar } from '../components/LifelinesBar';

interface OrderedTeamSelectionItem {
  subcategoryId: string;
  subcategoryName: string;
  teamId: string;
  teamName: string;
  teamColor: string;
  teamIndex: number;
}

interface GameBoardPageProps {
  teams: TeamConfig[];
  mainCategories?: MainCategoryMeta[];
  orderedTeamSelections?: OrderedTeamSelectionItem[];
  selectedSubcategories: string[];
  subcategories: SubcategoryItem[];
  activeTeamIndex: number;
  usedTileKeys: string[];
  roundUsedQuestionIds?: string[];
  usedQuestionIds: string[];
  timerDuration: number;
  approvedQuestions: TriviaQuestion[];
  isGameLocked?: boolean;
  userId?: string | null;
  seenQuestionIds?: Set<string>;
  questionDedupSettings?: QuestionDedupSettings;
  onRecordQuestionSeen?: (params: {
    questionId: string;
    category: string;
    subcategoryId?: string;
    mode: 'local' | 'online';
    displayKey?: string;
  }) => Promise<void> | void;
  onAwardPoints: (
    teamIndex: number,
    points: number,
    tileKey: string,
    questionId: string,
    playableTilesCount?: number
  ) => void;
  onMarkTileUsedNoPoints: (
    tileKey: string,
    questionId: string,
    playableTilesCount?: number
  ) => void;
  onSelectTurn: (teamIndex: number) => void;
  onFinishGame: () => void;
  onResetBoard: () => void;
  onGoToSetup: () => void;
  onGoToCategories: () => void;
  isAdmin: boolean;
  onSeedQuestions: () => Promise<void>;
  seeding: boolean;
  onActiveQuestionChange?: (state: any) => void;
  visualEffectsSettings?: VisualEffectsSettings;
  matchId?: string;
  walaKalimaSettings?: WalaKalimaSettings;
  onRefreshQuestions?: () => Promise<unknown> | void;
}

const POINT_TIERS: PointValue[] = [100, 200, 300, 400, 500];
const PINNED_TILES_STORAGE_KEY = 'nizal_pinned_tile_questions_v1';
const ACTIVE_MODAL_STORAGE_KEY = 'nizal_active_question_modal_v1';

interface ActiveSelectionState {
  tileKey: string;
  subcategoryId?: string;
  subcategoryName: string;
  mainCategoryName: string;
  points: PointValue;
  question: TriviaQuestion;
  isRepeatedFallback?: boolean;
}

export const GameBoardPage: React.FC<GameBoardPageProps> = ({
  teams,
  mainCategories = MAIN_CATEGORIES,
  orderedTeamSelections = [],
  selectedSubcategories,
  subcategories,
  activeTeamIndex,
  visualEffectsSettings,
  usedTileKeys,
  roundUsedQuestionIds = [],
  usedQuestionIds,
  timerDuration,
  approvedQuestions,
  isGameLocked = false,
  userId = null,
  seenQuestionIds,
  questionDedupSettings = DEFAULT_QUESTION_DEDUP_SETTINGS,
  onRecordQuestionSeen,
  onAwardPoints,
  onMarkTileUsedNoPoints,
  onSelectTurn,
  onFinishGame,
  onResetBoard,
  onGoToSetup,
  onGoToCategories,
  isAdmin,
  onSeedQuestions,
  seeding,
  onActiveQuestionChange,
  matchId = 'local_match',
  walaKalimaSettings = DEFAULT_WALA_KALIMA_SETTINGS,
  onRefreshQuestions,
}) => {
  const autoRefreshedEmptyColsRef = useRef<Set<string>>(new Set());
  const { isDark } = useThemeMode();
  const LIFELINE_USAGE_STORAGE_KEY = `nizal_local_lifeline_usage_${matchId}`;
  const [lifelinesSettings, setLifelinesSettings] = useState<LifelinesSettings>(() =>
    loadCachedLifelinesSettings()
  );
  const [lifelineUsage, setLifelineUsage] = useState<LifelineUsageMap>(() => {
    try {
      const saved = localStorage.getItem(LIFELINE_USAGE_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore
    }
    return {};
  });
  const [activeLifelines, setActiveLifelines] = useState<ActiveLifelineEffect[]>([]);
  const [lifelineNotice, setLifelineNotice] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const refreshLifelines = (force = false) => {
      void fetchLifelinesSettingsFromFirestore({ force }).then((res) => {
        if (mounted) setLifelinesSettings(res);
      });
    };
    refreshLifelines(false);
    const onUpdated = () => setLifelinesSettings(loadCachedLifelinesSettings());
    window.addEventListener(LIFELINES_UPDATED_EVENT, onUpdated);
    return () => {
      mounted = false;
      window.removeEventListener(LIFELINES_UPDATED_EVENT, onUpdated);
    };
  }, []);

  useEffect(() => {
    try {
      if (usedTileKeys.length === 0 && Object.keys(lifelineUsage).length > 0) {
        // Fresh match board reset clears saved usage only if caller explicitly resets
      } else {
        localStorage.setItem(LIFELINE_USAGE_STORAGE_KEY, JSON.stringify(lifelineUsage));
      }
    } catch {
      // ignore
    }
  }, [LIFELINE_USAGE_STORAGE_KEY, lifelineUsage, usedTileKeys.length]);

  const localLifelines = useMemo(
    () => getActiveLifelinesForMode(lifelinesSettings, 'local'),
    [lifelinesSettings]
  );

  const [activeWalaKalimaTile, setActiveWalaKalimaTile] = useState<{
    tileKey: string;
    subcategoryId?: string;
    subcategoryName: string;
    mainCategoryName: string;
    points: PointValue;
  } | null>(null);
  const [showMobileBoardMenu, setShowMobileBoardMenu] = useState(false);
  const [confirmBoardAction, setConfirmBoardAction] = useState<'finish' | 'reset' | null>(null);
  // Pinned question IDs per tileKey for the current round so closing & reopening a tile keeps the same question
  const [pinnedTileQuestions, setPinnedTileQuestions] = useState<
    Record<string, string>
  >(() => {
    try {
      const saved = localStorage.getItem(PINNED_TILES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  });

  const safeTimerDuration = normalizeQuestionTimerDuration(timerDuration, 60);

  const [activeSelection, setActiveSelection] =
    useState<ActiveSelectionState | null>(() => {
      try {
        const saved = localStorage.getItem(ACTIVE_MODAL_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (
            parsed?.activeSelection?.tileKey &&
            !usedTileKeys.includes(parsed.activeSelection.tileKey)
          ) {
            return parsed.activeSelection;
          }
        }
      } catch {
        // ignore storage errors
      }
      return null;
    });

  const [top10State, setTop10State] = useState<Top10RoundState | null>(() => {
    try {
      const saved = localStorage.getItem(ACTIVE_MODAL_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        const sel = parsed?.activeSelection as ActiveSelectionState | undefined;
        if (sel?.tileKey && !usedTileKeys.includes(sel.tileKey) && isTop10Question(sel.question)) {
          if (parsed?.top10State && typeof parsed.top10State === 'object') {
            return parsed.top10State as Top10RoundState;
          }
          return createInitialTop10State({
            teams: teams.map((t, i) => ({
              id: t.id,
              name: t.name?.trim() || `الفريق ${i + 1}`,
              color: t.color || '#14543D',
            })),
            startingTeamIndex: activeTeamIndex,
            question: sel.question,
          });
        }
      }
    } catch {
      // ignore storage errors
    }
    return null;
  });

  const [answerRevealed, setAnswerRevealed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(ACTIVE_MODAL_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          parsed?.activeSelection?.tileKey &&
          !usedTileKeys.includes(parsed.activeSelection.tileKey)
        ) {
          return Boolean(parsed?.answerRevealed);
        }
      }
    } catch {
      // ignore
    }
    return false;
  });

  const [timeLeft, setTimeLeft] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(ACTIVE_MODAL_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          parsed?.activeSelection?.tileKey &&
          !usedTileKeys.includes(parsed.activeSelection.tileKey) &&
          typeof parsed?.timeLeft === 'number' &&
          Number.isFinite(parsed.timeLeft)
        ) {
          return Math.max(
            0,
            Math.min(safeTimerDuration, Math.round(parsed.timeLeft))
          );
        }
      }
    } catch {
      // ignore
    }
    return safeTimerDuration;
  });
  const timeLeftRef = useRef<number>(timeLeft);
  timeLeftRef.current = timeLeft;

  useEffect(() => {
    if (!activeSelection) {
      setTimeLeft(safeTimerDuration);
      prevTimeLeftRef.current = safeTimerDuration;
    }
  }, [activeSelection, safeTimerDuration]);

  const [timerPaused, setTimerPaused] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(ACTIVE_MODAL_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return Boolean(parsed?.timerPaused);
      }
    } catch {
      // ignore
    }
    return false;
  });

  const [zoomedImageUrl, setZoomedImageUrl] = useState<string | null>(null);
  const [imageLoadFailed, setImageLoadFailed] = useState<boolean>(false);
  const [imageRetryNonce, setImageRetryNonce] = useState<number>(0);
  const [mediaAudioReady, setMediaAudioReady] = useState<boolean>(true);
  const [audioPlaysUsed, setAudioPlaysUsed] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(ACTIVE_MODAL_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed?.audioPlaysUsed === 'number') {
          return Math.max(0, parsed.audioPlaysUsed);
        }
      }
    } catch {
      // ignore
    }
    return 0;
  });

  useEffect(() => {
    setZoomedImageUrl(null);
    setImageLoadFailed(false);
    setImageRetryNonce(0);
    const mType = inferQuestionMediaType(activeSelection?.question);
    setMediaAudioReady(mType !== 'audio');
  }, [
    activeSelection?.question?.id,
    activeSelection?.question?.imageUrl,
    activeSelection?.question?.audioUrl,
  ]);

  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'correct' | 'wrong';
    text: string;
  } | null>(null);
  const [pendingJudgmentChoice, setPendingJudgmentChoice] = useState<
    number | 'none' | null
  >(null);
  const [localTypedAnswer, setLocalTypedAnswer] = useState<string>('');
  const [localVerificationResult, setLocalVerificationResult] = useState<{
    submitted: string;
    result: AnswerVerificationResult;
  } | null>(null);

  const isSubmittingRef = useRef(false);
  const top10TimeoutHandledTurnRef = useRef<string | null>(null);
  const onActiveQuestionChangeRef = useRef(onActiveQuestionChange);
  onActiveQuestionChangeRef.current = onActiveQuestionChange;
  const onRecordQuestionSeenRef = useRef(onRecordQuestionSeen);
  onRecordQuestionSeenRef.current = onRecordQuestionSeen;
  const effects = useEffectiveVisualEffects(visualEffectsSettings);
  const judgmentTimeoutRef = useRef<number | null>(null);
  const prevTimeLeftRef = useRef<number>(timeLeft);
  const prevTeamScoresRef = useRef<Record<string, number>>(
    Object.fromEntries(teams.map((t) => [t.id, t.score]))
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    soundFX.isEnabled()
  );
  const [soundVolume, setSoundVolume] = useState<number>(() =>
    soundFX.getVolume()
  );
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>(() =>
    soundFX.isHapticsEnabled()
  );
  const [showSoundSettings, setShowSoundSettings] = useState(false);
  const soundSettingsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsubEnabled = soundFX.subscribe(setSoundEnabled);
    const unsubVol = soundFX.subscribeVolume(setSoundVolume);
    const unsubHap = soundFX.subscribeHaptics(setHapticsEnabled);
    return () => {
      unsubEnabled();
      unsubVol();
      unsubHap();
    };
  }, []);

  useEffect(() => {
    if (!showSoundSettings) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        soundSettingsRef.current &&
        !soundSettingsRef.current.contains(e.target as Node)
      ) {
        setShowSoundSettings(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [showSoundSettings]);

  useEffect(() => {
    const prevScores = prevTeamScoresRef.current;
    let scoredTeamIdx = -1;
    teams.forEach((team, idx) => {
      const prevScore = prevScores[team.id];
      if (typeof prevScore === 'number' && team.score > prevScore && scoredTeamIdx === -1) {
        scoredTeamIdx = idx;
      }
    });

    prevTeamScoresRef.current = Object.fromEntries(
      teams.map((t) => [t.id, t.score])
    );

    if (scoredTeamIdx >= 0) {
      soundFX.playTeamScore(scoredTeamIdx);
    }
  }, [teams]);

  useEffect(() => {
    return () => {
      if (judgmentTimeoutRef.current) {
        window.clearTimeout(judgmentTimeoutRef.current);
      }
      if (userId) {
        flushPendingSeenQuestions(userId).catch(() => {});
      }
    };
  }, [userId]);

  // Clear pinned questions if board is reset (usedTileKeys becomes empty and no modal open)
  useEffect(() => {
    if (usedTileKeys.length === 0 && !activeSelection) {
      setPinnedTileQuestions({});
      try {
        localStorage.removeItem(PINNED_TILES_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  }, [usedTileKeys.length, activeSelection]);

  // Persist pinned tile questions
  useEffect(() => {
    try {
      localStorage.setItem(
        PINNED_TILES_STORAGE_KEY,
        JSON.stringify(pinnedTileQuestions)
      );
    } catch {
      // ignore
    }
  }, [pinnedTileQuestions]);

  // Persist active question modal state locally every second so refreshing mid-question restores cleanly
  useEffect(() => {
    try {
      if (!activeSelection) {
        localStorage.removeItem(ACTIVE_MODAL_STORAGE_KEY);
      } else {
        localStorage.setItem(
          ACTIVE_MODAL_STORAGE_KEY,
          JSON.stringify({
            activeSelection,
            top10State,
            answerRevealed,
            timeLeft,
            timerPaused,
            audioPlaysUsed,
          })
        );
      }
    } catch {
      // ignore
    }
  }, [
    activeSelection,
    top10State,
    answerRevealed,
    timeLeft,
    timerPaused,
    audioPlaysUsed,
  ]);

  // Notify parent App only on discrete question modal state transitions (not every 1s countdown tick)
  useEffect(() => {
    if (!activeSelection) {
      onActiveQuestionChangeRef.current?.(null);
      return;
    }
    onActiveQuestionChangeRef.current?.({
      tileKey: activeSelection.tileKey,
      subcategoryId: activeSelection.subcategoryId,
      subcategoryName: activeSelection.subcategoryName,
      mainCategoryName: activeSelection.mainCategoryName,
      points: activeSelection.points,
      questionId: activeSelection.question.id,
      questionText: activeSelection.question.questionText,
      correctAnswer: activeSelection.question.correctAnswer,
      mediaType: inferQuestionMediaType(activeSelection.question),
      imageUrl: activeSelection.question.imageUrl,
      answerImageUrl: activeSelection.question.answerImageUrl,
      audioUrl: activeSelection.question.audioUrl,
      audioMaxPlays: activeSelection.question.audioMaxPlays ?? null,
      audioPlaysUsed,
      explanation: activeSelection.question.explanation,
      answerRevealed,
      timeLeft: timeLeftRef.current,
      timerPaused,
      top10State,
    });
  }, [
    activeSelection,
    top10State,
    answerRevealed,
    timerPaused,
    audioPlaysUsed,
  ]);

  // If the currently open tile was already marked used (e.g. from another tab/action), close modal
  useEffect(() => {
    if (activeSelection && usedTileKeys.includes(activeSelection.tileKey)) {
      setActiveSelection(null);
      setTop10State(null);
      setFeedbackBanner(null);
      setPendingJudgmentChoice(null);
      isSubmittingRef.current = false;
    }
  }, [activeSelection, usedTileKeys]);

  const activeMediaType = inferQuestionMediaType(activeSelection?.question);
  const isWaitingForAudioReady =
    Boolean(activeSelection) && activeMediaType === 'audio' && !mediaAudioReady;

  const isTop10ActiveModal = Boolean(
    activeSelection && isTop10Question(activeSelection.question) && top10State
  );

  // Primary countdown timer effect (paused automatically while audio is loading/failed or Top 10 completed)
  useEffect(() => {
    if (
      !activeSelection ||
      timerPaused ||
      isWaitingForAudioReady ||
      answerRevealed ||
      feedbackBanner ||
      top10State?.phase === 'completed'
    ) {
      prevTimeLeftRef.current = timeLeft;
      return;
    }

    if (prevTimeLeftRef.current > 0 && timeLeft === 0) {
      soundFX.playTimeUp();
    } else if (
      prevTimeLeftRef.current !== timeLeft &&
      timeLeft > 0 &&
      timeLeft <= 10
    ) {
      soundFX.playTimerTick(timeLeft);
    }
    prevTimeLeftRef.current = timeLeft;

    if (timeLeft <= 0) return;

    const interval = window.setInterval(() => {
      setTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => window.clearInterval(interval);
  }, [
    activeSelection,
    timerPaused,
    isWaitingForAudioReady,
    answerRevealed,
    feedbackBanner,
    timeLeft,
    top10State?.phase,
  ]);

  // Resolve visual styling for each selected subcategory from its parent Main Category & selecting team
  const boardColumns = useMemo(() => {
    if (orderedTeamSelections.length > 0) {
      return orderedTeamSelections.map((sel) => {
        const subObj =
          subcategories.find((s) => s.id === sel.subcategoryId) ||
          subcategories.find((s) => s.name === sel.subcategoryName);
        const parentMain =
          mainCategories.find(
            (m) =>
              (subObj?.mainCategoryId && m.id === subObj.mainCategoryId) ||
              m.name === subObj?.mainCategory
          ) ||
          mainCategories[0] ||
          MAIN_CATEGORIES[0];

        return {
          subId: subObj?.id || sel.subcategoryId,
          subName: subObj?.name || sel.subcategoryName,
          teamName: sel.teamName,
          teamColor: sel.teamColor,
          mainCategoryName: parentMain.name,
          accentColor: parentMain.accentColor,
          bgTint: parentMain.bgTint,
          borderTint: parentMain.borderTint,
          iconName: parentMain.iconName,
        };
      });
    }

    return selectedSubcategories.map((subName) => {
      const subObj = subcategories.find((s) => s.name === subName);
      const parentMain =
        mainCategories.find(
          (m) =>
            (subObj?.mainCategoryId && m.id === subObj.mainCategoryId) ||
            m.name === subObj?.mainCategory
        ) ||
        mainCategories[0] ||
        MAIN_CATEGORIES[0];

      return {
        subId: subObj?.id,
        subName,
        teamName: '',
        teamColor: '',
        mainCategoryName: parentMain.name,
        accentColor: parentMain.accentColor,
        bgTint: parentMain.bgTint,
        borderTint: parentMain.borderTint,
        iconName: parentMain.iconName,
      };
    });
  }, [
    orderedTeamSelections,
    selectedSubcategories,
    subcategories,
    mainCategories,
  ]);

  // Fast pre-indexed lookup map for questions by subcategory and point value
  const questionsBySlotMap = useMemo(() => {
    const map = new Map<string, TriviaQuestion[]>();
    for (const q of approvedQuestions) {
      if (q.subcategoryId) {
        const keyId = `id:${q.subcategoryId}__${q.points}`;
        if (!map.has(keyId)) map.set(keyId, []);
        map.get(keyId)!.push(q);
      }
      const normCat = normalizeArabicCategoryName(q.category || '');
      if (normCat) {
        const keyNorm = `norm:${normCat}__${q.points}`;
        if (!map.has(keyNorm)) map.set(keyNorm, []);
        map.get(keyNorm)!.push(q);
      }
    }
    return map;
  }, [approvedQuestions]);

  const [exhaustionAlert, setExhaustionAlert] = useState<string | null>(null);

  // Find an available approved question for a subcategory + point tier while excluding seen history per UID
  const getSlotSelection = (
    subcategoryName: string,
    points: PointValue,
    subcategoryId?: string
  ): SlotSelectionResult => {
    const tileKey = `${subcategoryName}__${points}`;

    const seenIds = new Set<string>();
    const matching: TriviaQuestion[] = [];
    const addBucket = (bucket?: TriviaQuestion[]) => {
      if (!bucket) return;
      for (const q of bucket) {
        if (!seenIds.has(q.id)) {
          seenIds.add(q.id);
          matching.push(q);
        }
      }
    };

    if (subcategoryId) {
      addBucket(questionsBySlotMap.get(`id:${subcategoryId}__${points}`));
    }
    for (const normKey of getNormalizedCategoryAliasPartners(subcategoryName)) {
      addBucket(questionsBySlotMap.get(`norm:${normKey}__${points}`));
    }

    if (matching.length === 0) {
      for (const q of approvedQuestions) {
        if (
          q.points === points &&
          matchesSubcategoryQuestion(
            q.category,
            subcategoryName,
            q.subcategoryId,
            subcategoryId
          )
        ) {
          matching.push(q);
        }
      }
    }

    return selectNextQuestionForSlot({
      candidates: matching || [],
      tileKey,
      pinnedTileQuestions,
      currentlyOpenTileKey: activeSelection?.tileKey || null,
      roundUsedQuestionIds,
      sessionUsedQuestionIds: usedQuestionIds,
      userSeenQuestionIds: seenQuestionIds || new Set<string>(),
      allowRepeatAfterExhaustion: true,
    });
  };

  // Count how many tiles on this board are actually playable and detect exhausted or empty columns
  const {
    playableTilesCount,
    exhaustedColumnNames,
    exhaustedSubKeySet,
    emptyBankColumnKeys,
  } = useMemo(() => {
    let count = 0;
    const exhaustedNames: string[] = [];
    const exhaustedKeys = new Set<string>();
    const emptyKeys: string[] = [];

    for (const col of boardColumns) {
      let colPlayableUnused = 0;
      let colHasExhaustedUnused = false;
      let colHasUnusedTile = false;
      let colHasAnyBankQuestions = false;
      const colKey = col.subId || col.subName;
      const isWkCol = isWalaKalimaCategory({
        subcategoryId: col.subId,
        subcategoryName: col.subName,
        mainCategoryName: col.mainCategoryName,
      });

      for (const pts of POINT_TIERS) {
        const tileKey = `${col.subName}__${pts}`;
        if (usedTileKeys.includes(tileKey)) {
          count++;
        } else if (isWkCol) {
          count++;
          colPlayableUnused++;
          colHasUnusedTile = true;
          colHasAnyBankQuestions = true;
        } else {
          colHasUnusedTile = true;
          const slot = getSlotSelection(col.subName, pts, col.subId);
          if (slot.hasAnyBankQuestions) {
            colHasAnyBankQuestions = true;
          }
          if (slot.question) {
            count++;
            colPlayableUnused++;
          } else if (slot.isExhausted) {
            colHasExhaustedUnused = true;
          }
        }
      }

      if (colPlayableUnused === 0 && colHasExhaustedUnused) {
        exhaustedNames.push(col.subName);
        exhaustedKeys.add(colKey);
      }
      if (!isWkCol && colHasUnusedTile && !colHasAnyBankQuestions) {
        emptyKeys.push(colKey);
      }
    }

    return {
      playableTilesCount: count,
      exhaustedColumnNames: exhaustedNames,
      exhaustedSubKeySet: exhaustedKeys,
      emptyBankColumnKeys: emptyKeys,
    };
  }, [
    boardColumns,
    usedTileKeys,
    approvedQuestions,
    roundUsedQuestionIds,
    usedQuestionIds,
    pinnedTileQuestions,
    seenQuestionIds,
    activeSelection?.tileKey,
  ]);

  useEffect(() => {
    if (!onRefreshQuestions || emptyBankColumnKeys.length === 0) return;
    const unretried = emptyBankColumnKeys.filter(
      (key) => !autoRefreshedEmptyColsRef.current.has(key)
    );
    if (unretried.length === 0) return;
    for (const key of unretried) {
      autoRefreshedEmptyColsRef.current.add(key);
    }
    void onRefreshQuestions();
  }, [emptyBankColumnKeys, onRefreshQuestions]);

  const handleTileClick = (
    subcategoryName: string,
    mainCategoryName: string,
    points: PointValue,
    subcategoryId?: string
  ) => {
    const tileKey = `${subcategoryName}__${points}`;
    if (usedTileKeys.includes(tileKey)) return;

    if (
      isWalaKalimaCategory({
        subcategoryId,
        subcategoryName,
        mainCategoryName,
      })
    ) {
      setExhaustionAlert(null);
      soundFX.playTileOpen();
      setActiveWalaKalimaTile({
        tileKey,
        subcategoryId,
        subcategoryName,
        mainCategoryName,
        points,
      });
      return;
    }

    const slot = getSlotSelection(subcategoryName, points, subcategoryId);
    if (!slot.question) {
      if (slot.isExhausted) {
        setExhaustionAlert(
          `خلصت الأسئلة الجديدة في هذي الفئة (${subcategoryName} - ${points} نقطة).`
        );
      }
      return;
    }

    const q = slot.question;
    setExhaustionAlert(null);
    soundFX.playTileOpen();
    isSubmittingRef.current = false;
    top10TimeoutHandledTurnRef.current = null;
    setPinnedTileQuestions((prev) =>
      prev[tileKey] === q.id ? prev : { ...prev, [tileKey]: q.id }
    );
    setActiveSelection({
      tileKey,
      subcategoryId,
      subcategoryName,
      mainCategoryName,
      points,
      question: q,
      isRepeatedFallback: slot.isRepeatedFallback,
    });
    if (isTop10Question(q)) {
      setTop10State(
        createInitialTop10State({
          teams: teams.map((t, i) => ({
            id: t.id,
            name: t.name?.trim() || `الفريق ${i + 1}`,
            color: t.color || '#14543D',
          })),
          startingTeamIndex: safeTeamIndex,
          question: q,
        })
      );
    } else {
      setTop10State(null);
    }
    setAnswerRevealed(false);
    setTimeLeft(safeTimerDuration);
    prevTimeLeftRef.current = safeTimerDuration;
    setTimerPaused(false);
    setAudioPlaysUsed(0);
    setMediaAudioReady(inferQuestionMediaType(q) !== 'audio');
    setFeedbackBanner(null);
    setPendingJudgmentChoice(null);
    setLocalTypedAnswer('');
    setLocalVerificationResult(null);
    setActiveLifelines([]);
    setLifelineNotice(null);
  };

  const totalTiles = boardColumns.length * POINT_TIERS.length;
  const remainingPlayableTiles = Math.max(
    0,
    playableTilesCount - usedTileKeys.length
  );
  const safeTeamIndex =
    activeTeamIndex >= 0 && activeTeamIndex < teams.length
      ? activeTeamIndex
      : 0;
  const activeTeam = teams[safeTeamIndex] || teams[0];

  const top10TeamsRefList = useMemo(
    () =>
      teams.map((t, idx) => ({
        id: t.id,
        name: t.name?.trim() || `الفريق ${idx + 1}`,
        color: t.color || '#14543D',
      })),
    [teams]
  );

  // Sync top10State initialization inside handleTileClick via helper below
  const handleTop10GuessLocal = (guess: string) => {
    if (!activeSelection || !top10State || !isTop10Question(activeSelection.question)) return;
    if (top10State.phase === 'completed') return;

    const result = applyTop10Guess({
      state: top10State,
      teams: top10TeamsRefList,
      actorTeamIndex: top10State.activeTurnTeamIndex,
      submittedText: guess,
      authoritativeQuestion: activeSelection.question,
    });

    if (result.outcome === 'correct' || result.outcome === 'tiebreaker_correct') {
      soundFX.playCorrect();
    } else if (
      result.outcome === 'wrong' ||
      result.outcome === 'tiebreaker_wrong' ||
      result.outcome === 'duplicate'
    ) {
      soundFX.playWrong();
    }

    if (result.outcome !== 'duplicate' && !result.justCompleted && result.outcome !== 'rejected') {
      setTimeLeft(safeTimerDuration);
      prevTimeLeftRef.current = safeTimerDuration;
    }

    setTop10State(result.nextState);
  };

  const handleTop10TimeoutOrSkipLocal = (reason: 'timeout' | 'skip') => {
    if (!activeSelection || !top10State || !isTop10Question(activeSelection.question)) return;
    if (top10State.phase === 'completed') return;

    const result = passTop10TurnOnTimeout({
      state: top10State,
      teams: top10TeamsRefList,
      authoritativeQuestion: activeSelection.question,
      reason,
    });

    if (reason === 'skip') {
      soundFX.playWrong();
    }
    if (!result.justCompleted) {
      setTimeLeft(safeTimerDuration);
      prevTimeLeftRef.current = safeTimerDuration;
    }
    setTop10State(result.nextState);
  };

  const handleEndTop10EarlyLocal = () => {
    if (!activeSelection || !top10State || !isTop10Question(activeSelection.question)) return;
    if (top10State.phase !== 'playing' || isSubmittingRef.current) return;

    const result = endTop10RoundEarly({
      state: top10State,
      teams: top10TeamsRefList,
      actorTeamIndex: top10State.activeTurnTeamIndex,
      authoritativeQuestion: activeSelection.question,
    });

    if (result.outcome === 'rejected') return;

    if (result.justCompleted) {
      setTimerPaused(true);
      soundFX.playCorrect();
    } else if (result.outcome === 'tiebreaker') {
      setTimeLeft(safeTimerDuration);
      prevTimeLeftRef.current = safeTimerDuration;
      setTimerPaused(false);
      soundFX.playTimeUp();
    }

    setTop10State(result.nextState);
  };

  const handleCompleteTop10RoundLocal = () => {
    if (
      !activeSelection ||
      !top10State ||
      top10State.phase !== 'completed' ||
      top10State.winnerTeamIndex == null ||
      isSubmittingRef.current ||
      usedTileKeys.includes(activeSelection.tileKey)
    ) {
      return;
    }

    isSubmittingRef.current = true;
    const winnerIdx = top10State.winnerTeamIndex;
    const capturedSelection = activeSelection;
    soundFX.playCorrect();
    onAwardPoints(
      winnerIdx,
      capturedSelection.points,
      capturedSelection.tileKey,
      capturedSelection.question.id,
      playableTilesCount
    );
    setActiveSelection(null);
    setTop10State(null);
    setFeedbackBanner(null);
    setPendingJudgmentChoice(null);
    isSubmittingRef.current = false;
  };

  // Auto-pass turn in local Top 10 mode when countdown reaches 0
  useEffect(() => {
    if (
      !isTop10ActiveModal ||
      !activeSelection ||
      !top10State ||
      top10State.phase === 'completed' ||
      timerPaused ||
      timeLeft > 0
    ) {
      return;
    }
    const turnSig = `${activeSelection.tileKey}_${top10State.turnCount}`;
    if (top10TimeoutHandledTurnRef.current === turnSig) return;
    top10TimeoutHandledTurnRef.current = turnSig;
    const timer = window.setTimeout(() => {
      handleTop10TimeoutOrSkipLocal('timeout');
    }, 350);
    return () => window.clearTimeout(timer);
  }, [isTop10ActiveModal, activeSelection, top10State, timerPaused, timeLeft]);

  const handleSelectWinnerTeam = (teamIndex: number) => {
    if (
      !activeSelection ||
      !answerRevealed ||
      feedbackBanner ||
      isSubmittingRef.current
    ) {
      return;
    }
    if (teamIndex < 0 || teamIndex >= teams.length) return;
    if (usedTileKeys.includes(activeSelection.tileKey)) return;

    isSubmittingRef.current = true;
    setPendingJudgmentChoice(teamIndex);
    const capturedSelection = activeSelection;
    const capturedTeamIndex = teamIndex;
    const winnerTeam = teams[capturedTeamIndex];
    const { effectivePoints, multiplier } = getEffectiveQuestionPoints(
      capturedSelection.points,
      activeLifelines,
      10000
    );

    soundFX.playCorrect();
    setFeedbackBanner({
      type: 'correct',
      text: `إجابة صحيحة لفريق ${
        winnerTeam?.name || `الفريق ${capturedTeamIndex + 1}`
      }! كسبوا +${effectivePoints} نقطة${multiplier > 1 ? ` (مضاعفة ×${multiplier})` : ''}!`,
    });

    judgmentTimeoutRef.current = window.setTimeout(() => {
      onAwardPoints(
        capturedTeamIndex,
        effectivePoints,
        capturedSelection.tileKey,
        capturedSelection.question.id,
        playableTilesCount
      );
      setActiveSelection(null);
      setActiveLifelines([]);
      setLifelineNotice(null);
      setFeedbackBanner(null);
      setPendingJudgmentChoice(null);
      isSubmittingRef.current = false;
      judgmentTimeoutRef.current = null;
    }, 850);
  };

  const handleActivateLocalLifeline = (lifeline: LifelineDefinition) => {
    if (!activeSelection || feedbackBanner || isSubmittingRef.current || !activeTeam) {
      return;
    }
    const usedOnTeam = lifelineUsage[activeTeam.id]?.[lifeline.id] || 0;
    if (usedOnTeam >= 1) return;
    if (activeLifelines.length >= (lifelinesSettings.maxPerQuestion || 2)) return;
    if (activeLifelines.some((e) => e.lifelineId === lifeline.id)) return;

    const nextUsage = incrementLifelineUsage(lifelineUsage, activeTeam.id, lifeline.id);
    setLifelineUsage(nextUsage);
    try {
      localStorage.setItem(LIFELINE_USAGE_STORAGE_KEY, JSON.stringify(nextUsage));
    } catch {
      // ignore
    }

    const baseEffect: ActiveLifelineEffect = {
      lifelineId: lifeline.id,
      name: lifeline.name,
      effectType: lifeline.effectType,
      effectValue: lifeline.effectValue,
      teamId: activeTeam.id,
      appliedAt: Date.now(),
      colorHex: lifeline.colorHex,
      iconKey: lifeline.iconKey,
    };

    soundFX.playTileOpen();

    if (lifeline.effectType === 'extra_time') {
      const addSec = Math.max(5, Math.round(lifeline.effectValue || 20));
      setTimeLeft((prev) => prev + addSec);
      prevTimeLeftRef.current = prevTimeLeftRef.current + addSec;
      setLifelineNotice(`تم تمديد الوقت +${addSec} ثانية!`);
      setActiveLifelines((prev) => [...prev, baseEffect]);
      return;
    }

    if (lifeline.effectType === 'freeze_timer') {
      setTimerPaused(true);
      setLifelineNotice('تم تجميد المؤقت لهذا السؤال!');
      setActiveLifelines((prev) => [...prev, baseEffect]);
      return;
    }

    if (lifeline.effectType === 'hint') {
      const hintText = buildAnswerHint(
        activeSelection.question.correctAnswer,
        activeSelection.question.id,
        activeSelection.question
      );
      setLifelineNotice('تم كشف تلميح بسيط.');
      setActiveLifelines((prev) => [...prev, { ...baseEffect, hintText }]);
      return;
    }

    if (lifeline.effectType === 'switch_question') {
      const alt = getSlotSelection(
        activeSelection.subcategoryName,
        activeSelection.points,
        activeSelection.subcategoryId
      );
      const excludeIds = new Set<string>([
        ...roundUsedQuestionIds,
        ...usedQuestionIds,
        activeSelection.question.id,
      ]);
      const candidates = approvedQuestions.filter(
        (q) =>
          q.id !== activeSelection.question.id &&
          !excludeIds.has(q.id) &&
          q.points === activeSelection.points &&
          matchesSubcategoryQuestion(
            q.category,
            activeSelection.subcategoryName,
            q.subcategoryId,
            activeSelection.subcategoryId
          )
      );
      const nextQ =
        candidates[Math.floor(Math.random() * candidates.length)] ||
        (alt.question && alt.question.id !== activeSelection.question.id
          ? alt.question
          : null);
      if (nextQ) {
        setPinnedTileQuestions((prev) => ({
          ...prev,
          [activeSelection.tileKey]: nextQ.id,
        }));
        setActiveSelection((prev) =>
          prev ? { ...prev, question: nextQ } : null
        );
        setTimeLeft(safeTimerDuration);
        prevTimeLeftRef.current = safeTimerDuration;
        setTimerPaused(false);
        setAnswerRevealed(false);
        setLocalTypedAnswer('');
        setLocalVerificationResult(null);
        setLifelineNotice('تم تبديل السؤال بسؤال جديد!');
      } else {
        setLifelineNotice('لا يوجد سؤال بديل متاح في نفس الفئة والقيمة حالياً.');
      }
      setActiveLifelines((prev) => [...prev, baseEffect]);
      return;
    }

    if (lifeline.effectType === 'shield') {
      setActiveLifelines((prev) => [...prev, baseEffect]);
      setLifelineNotice('تم تفعيل الحماية وتخطي السؤال بأمان!');
      onMarkTileUsedNoPoints(
        activeSelection.tileKey,
        activeSelection.question.id,
        playableTilesCount
      );
      setActiveSelection(null);
      setActiveLifelines([]);
      setFeedbackBanner(null);
      setPendingJudgmentChoice(null);
      return;
    }

    if (lifeline.effectType === 'double_points') {
      setLifelineNotice(`تم تفعيل مضاعفة النقاط ×${lifeline.effectValue}!`);
    } else if (lifeline.effectType === 'call_friend') {
      setLifelineNotice(`بدأت استشارة لمدة ${lifeline.effectValue || 30} ثانية!`);
    } else {
      setLifelineNotice(`تم تفعيل «${lifeline.name}»!`);
    }
    setActiveLifelines((prev) => [...prev, baseEffect]);
  };

  const handleVerifyTypedAnswer = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeSelection || answerRevealed || isSubmittingRef.current) return;
    const trimmed = localTypedAnswer.trim();
    if (!trimmed) return;

    const result = verifySubmittedAnswer({
      submittedAnswer: trimmed,
      correctAnswer: activeSelection.question.correctAnswer,
      acceptedAnswers: activeSelection.question.acceptedAnswers,
      questionText: activeSelection.question.questionText,
    });

    setLocalVerificationResult({
      submitted: trimmed,
      result,
    });
    setAnswerRevealed(true);
    if (result.isCorrect) {
      soundFX.playCorrect();
    } else {
      soundFX.playWrong();
    }
  };

  const handleNoTeamAnswered = () => {
    if (
      !activeSelection ||
      !answerRevealed ||
      feedbackBanner ||
      isSubmittingRef.current
    ) {
      return;
    }
    if (usedTileKeys.includes(activeSelection.tileKey)) return;

    isSubmittingRef.current = true;
    setPendingJudgmentChoice('none');
    const capturedSelection = activeSelection;

    soundFX.playWrong();
    setFeedbackBanner({
      type: 'wrong',
      text: 'ولا فريق أجاب صح! لم تُضف أي نقاط وينتقل الدور للفريق التالي.',
    });

    judgmentTimeoutRef.current = window.setTimeout(() => {
      onMarkTileUsedNoPoints(
        capturedSelection.tileKey,
        capturedSelection.question.id,
        playableTilesCount
      );
      setActiveSelection(null);
      setFeedbackBanner(null);
      setPendingJudgmentChoice(null);
      isSubmittingRef.current = false;
      judgmentTimeoutRef.current = null;
    }, 850);
  };

  // Record displayed question to persistent UID seen-history ONLY after it actually renders to the player
  useEffect(() => {
    if (!activeSelection?.question?.id || !userId || !onRecordQuestionSeenRef.current) {
      return;
    }
    void onRecordQuestionSeenRef.current({
      questionId: activeSelection.question.id,
      category:
        activeSelection.subcategoryName ||
        activeSelection.question.category ||
        'عام',
      subcategoryId:
        activeSelection.subcategoryId ||
        activeSelection.question.subcategoryId ||
        '',
      mode: 'local',
      displayKey: `local_${matchId}_${activeSelection.tileKey}_${activeSelection.question.id}`,
    });
  }, [
    matchId,
    activeSelection?.question?.id,
    activeSelection?.tileKey,
    activeSelection?.subcategoryName,
    activeSelection?.subcategoryId,
    activeSelection?.question?.category,
    activeSelection?.question?.subcategoryId,
    userId,
  ]);

  const handleCloseModalWithoutScoring = () => {
    if (feedbackBanner || isSubmittingRef.current) {
      return;
    }
    if (top10State && top10State.turnCount > 0) {
      return;
    }
    const closingTileKey = activeSelection?.tileKey;
    if (closingTileKey) {
      setPinnedTileQuestions((prev) => {
        if (!prev[closingTileKey]) return prev;
        const copy = { ...prev };
        delete copy[closingTileKey];
        return copy;
      });
    }
    setActiveSelection(null);
    setTop10State(null);
    setFeedbackBanner(null);
    setPendingJudgmentChoice(null);
    setLocalTypedAnswer('');
    setLocalVerificationResult(null);
  };

  useEffect(() => {
    if (!zoomedImageUrl && !activeSelection) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (zoomedImageUrl) {
        setZoomedImageUrl(null);
        return;
      }
      if (
        activeSelection &&
        !feedbackBanner &&
        !isSubmittingRef.current &&
        (!top10State || top10State.turnCount === 0)
      ) {
        handleCloseModalWithoutScoring();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomedImageUrl, activeSelection, feedbackBanner, top10State]);

  const timerRatio = Math.max(
    0,
    Math.min(100, (timeLeft / Math.max(1, safeTimerDuration)) * 100)
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="max-w-[1420px] mx-auto px-3 sm:px-6 py-4 md:py-7 space-y-4 md:space-y-6">
        {/* 1. PERSISTENT ARENA SCOREBOARD BAR */}
        <section
          aria-label="لوحة النتائج والفرق"
          className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl sm:rounded-3xl p-3 sm:p-4 lg:p-6 shadow-xs space-y-3 sm:space-y-4"
        >
          {/* Top Utility & Turn Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-3 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-2.5 sm:pb-3.5">
            <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                  الدور الحين على:
                </span>
                {activeTeam && (
                  <div
                    className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold text-white shadow-xs"
                    style={{ backgroundColor: activeTeam.color || '#14543D' }}
                  >
                    <TeamAvatarIcon
                      avatarId={activeTeam.avatarId}
                      fallbackIndex={safeTeamIndex}
                      className="w-3.5 h-3.5 shrink-0"
                    />
                    <span className="truncate max-w-[140px] sm:max-w-none">
                      {activeTeam.name || `الفريق ${safeTeamIndex + 1}`}
                    </span>
                  </div>
                )}
              </div>
              <span className="text-xs text-[#52574E] dark:text-[#B5BFB7] font-mono tabular-nums bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] px-2.5 py-1 rounded-lg">
                المتبقي: {remainingPlayableTiles} /{' '}
                {playableTilesCount > 0 ? playableTilesCount : totalTiles}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5 sm:gap-2">
              <div className="relative flex items-center gap-1.5" ref={soundSettingsRef}>
                <button
                  type="button"
                  onClick={() => soundFX.toggle()}
                  title={soundEnabled ? 'كتم المؤثرات الصوتية' : 'تفعيل المؤثرات الصوتية'}
                  aria-label={soundEnabled ? 'كتم المؤثرات الصوتية' : 'تفعيل المؤثرات الصوتية'}
                  className={`min-h-[42px] sm:min-h-[40px] min-w-[42px] sm:min-w-0 px-2.5 sm:px-3 py-1.5 text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer border ${
                    soundEnabled
                      ? 'bg-[#EAF2EE] dark:bg-[#143326] border-[#14543D]/20 dark:border-[#5CE0A4]/30 text-[#14543D] dark:text-[#5CE0A4] hover:bg-[#DDECE4]'
                      : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                  }`}
                >
                  {soundEnabled ? (
                    <>
                      <Volume2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                      <span className="hidden sm:inline">الأصوات مفعّلة</span>
                    </>
                  ) : (
                    <>
                      <VolumeX className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                      <span className="hidden sm:inline">الأصوات مكتومة</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowSoundSettings((prev) => !prev)}
                  title="إعدادات الصوت والاهتزاز"
                  aria-label="إعدادات الصوت والاهتزاز"
                  aria-expanded={showSoundSettings}
                  className={`min-h-[42px] sm:min-h-[40px] min-w-[42px] sm:min-w-[40px] px-2 rounded-xl border transition-colors flex items-center justify-center cursor-pointer ${
                    showSoundSettings
                      ? 'bg-[#14543D] border-[#14543D] text-white'
                      : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                  }`}
                >
                  <Sliders className="w-3.5 h-3.5" />
                </button>

                {showSoundSettings && (
                  <div className="absolute top-full right-0 mt-2 w-60 p-3.5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] shadow-xl z-40 space-y-3 text-right">
                    <div className="flex items-center justify-between text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      <span>مستوى المؤثرات</span>
                      <span className="font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4]">
                        {Math.round(soundVolume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(soundVolume * 100)}
                      onChange={(e) => {
                        const next = Number(e.target.value) / 100;
                        soundFX.setVolume(next);
                        if (!soundEnabled && next > 0) soundFX.setEnabled(true);
                      }}
                      onMouseUp={() => soundFX.playTileOpen()}
                      onTouchEnd={() => soundFX.playTileOpen()}
                      aria-label="مستوى صوت المؤثرات"
                      className="w-full accent-[#F07842] cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => soundFX.setHapticsEnabled(!hapticsEnabled)}
                      className={`w-full min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                        hapticsEnabled
                          ? 'bg-[#EAF2EE] dark:bg-[#143326] border-[#14543D]/25 dark:border-[#5CE0A4]/30 text-[#14543D] dark:text-[#5CE0A4]'
                          : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>اهتزاز الجهاز</span>
                      </span>
                      <span className="font-mono text-[11px]">
                        {hapticsEnabled ? 'مفعّل' : 'مغلق'}
                      </span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setShowMobileBoardMenu((prev) => !prev)}
                  aria-expanded={showMobileBoardMenu}
                  data-testid="mobile-board-options-toggle"
                  className={`md:hidden min-h-[44px] px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors flex items-center gap-1.5 cursor-pointer ${
                    showMobileBoardMenu
                      ? 'bg-[#14543D] border-[#14543D] dark:border-[#5CE0A4]/50 text-white'
                      : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C] dark:text-[#F1F4EE]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                  <span>خيارات</span>
                </button>
              </div>

              <div
                className={`${
                  showMobileBoardMenu
                    ? 'order-last w-full grid grid-cols-3 gap-1.5 pt-1 md:order-none md:w-auto md:flex md:pt-0'
                    : 'hidden md:flex items-center gap-2'
                }`}
              >
                {isGameLocked ? (
                  <>
                    <button
                      type="button"
                      onClick={onGoToCategories}
                      title="عرض فئات الجولة الـ 6 المختارة (مقفلة للقراءة فقط)"
                      className="min-h-[44px] md:min-h-[40px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#52574E] dark:text-[#B5BFB7] bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#E5E8DD] dark:hover:bg-[#2B3830] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5 text-[#F07842] shrink-0" />
                      <span className="truncate">الفئات</span>
                    </button>

                    <button
                      type="button"
                      onClick={onGoToSetup}
                      title="عرض بيانات الفرق (مقفلة للقراءة فقط)"
                      className="min-h-[44px] md:min-h-[40px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#52574E] dark:text-[#B5BFB7] bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#E5E8DD] dark:hover:bg-[#2B3830] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4] shrink-0" />
                      <span className="truncate">الفرق</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onGoToCategories}
                      className="min-h-[44px] md:min-h-[40px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#1B1F1C] dark:text-[#F1F4EE] bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#E5E8DD] dark:hover:bg-[#2B3830] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5 text-[#F07842] shrink-0" />
                      <span className="truncate">تغيير الفئات</span>
                    </button>

                    <button
                      type="button"
                      onClick={onGoToSetup}
                      className="min-h-[44px] md:min-h-[40px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#1B1F1C] dark:text-[#F1F4EE] bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#E5E8DD] dark:hover:bg-[#2B3830] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4] shrink-0" />
                      <span className="truncate">تعديل الفرق</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowMobileBoardMenu(false);
                    setConfirmBoardAction('reset');
                  }}
                  className="min-h-[44px] md:min-h-[40px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#E5E8DD] dark:hover:bg-[#2B3830] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">تصفير اللوحة</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowMobileBoardMenu(false);
                  setConfirmBoardAction('finish');
                }}
                className="min-h-[44px] sm:min-h-[40px] px-3.5 sm:px-4 py-1.5 text-xs font-bold text-white bg-[#1B1F1C] dark:bg-[#26322B] hover:bg-[#2F3530] rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0"
              >
                <Trophy className="w-3.5 h-3.5 text-[#F07842] shrink-0" />
                <span>إنهاء الجولة والنتائج</span>
              </button>
            </div>
          </div>

          {/* Teams Score Cards */}
          <div
            className={`grid grid-cols-1 sm:grid-cols-2 ${
              teams.length === 3
                ? 'lg:grid-cols-3'
                : teams.length >= 4
                ? 'lg:grid-cols-4'
                : 'lg:grid-cols-2'
            } gap-2.5 sm:gap-3.5`}
          >
            {teams.map((team, idx) => {
              const isCurrent = idx === safeTeamIndex;
              const displayTeamName = team.name?.trim() || `الفريق ${idx + 1}`;
              return (
                <button
                  key={team.id}
                  type="button"
                  onClick={() => onSelectTurn(idx)}
                  title="اضغط لتحديد الدور على هذا الفريق"
                  className={`relative overflow-hidden text-right p-2.5 sm:p-4 rounded-2xl border-2 transition-all flex items-center justify-between gap-2 sm:gap-3 cursor-pointer active:scale-[0.99] ${
                    teams.length === 3 && idx === 2 ? 'sm:col-span-2 lg:col-span-1' : ''
                  } ${
                    isCurrent
                      ? 'bg-[#FFFDF9] dark:bg-[#1E2722] shadow-md'
                      : 'bg-[#F7F8F1]/80 dark:bg-[#1E2722]/80 border-[#E5E8DD] dark:border-[#2B3830] opacity-85 hover:opacity-100 hover:bg-[#FFFFFF] dark:hover:bg-[#1E2722]'
                  }`}
                  style={{
                    borderColor: isCurrent ? team.color : isDark ? '#2B3830' : '#E5E8DD',
                  }}
                >
                  {/* Top Color Accent Strip */}
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 top-0 h-1"
                    style={{
                      backgroundColor: isCurrent ? team.color : 'transparent',
                    }}
                  />

                  <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                    <TeamAvatarBadge
                      color={team.color}
                      avatarId={team.avatarId}
                      fallbackIndex={idx}
                      size="sm"
                    />
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                          {displayTeamName}
                        </span>
                        {isCurrent && (
                          <span className="text-[10px] font-bold text-[#F07842] bg-[#FEF2EC] dark:bg-[#2F1D16] px-1.5 py-0.5 rounded-md shrink-0">
                            دوركم
                          </span>
                        )}
                      </div>
                      {team.players.length > 0 && (
                        <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] truncate">
                          {team.players.join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="text-left shrink-0">
                    <AnimatedScoreCounter
                      value={team.score}
                      animateOnMount={false}
                      motionEnabled={effects.motion && effects.correct}
                      showDeltaBadge={effects.correct}
                      className="font-mono text-2xl sm:text-3xl font-extrabold leading-none"
                      style={{ color: getAdaptiveTextColor(team.color, isDark) }}
                    />
                    <div className="text-[10px] sm:text-[11px] font-medium text-[#52574E] dark:text-[#B5BFB7] mt-1">
                      نقطة
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Notice if database has 0 questions */}
        {approvedQuestions.length === 0 && (
          <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border-2 border-[#F07842] rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                لا توجد أسئلة معتمدة في قاعدة البيانات حالياً
              </h2>
              <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                لتفعيل خانات اللوحة، قم بتعبئة الحزمة التأسيسية المعتمدة في Firestore أو أضف أسئلتك من لوحة المشرف.
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={onSeedQuestions}
                disabled={seeding}
                className="px-5 py-2.5 text-xs font-bold text-white bg-[#14543D] hover:bg-[#0E3F2D] rounded-xl flex items-center gap-2 shrink-0 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>
                  {seeding ? 'جاري التعبئة...' : 'تعبئة الحزمة التأسيسية في Firestore'}
                </span>
              </button>
            )}
          </div>
        )}

        {/* Exhaustion notice omitted: exhausted slots automatically repeat normally */}

        {/* 2. DYNAMIC SUBCATEGORIES GAME BOARD (Responsive across Mobile, Tablet, Laptop & Large TV) */}
        {boardColumns.length === 0 ? (
          <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-8 sm:p-12 text-center space-y-4">
            <p className="font-display text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              لم يتم اختيار أي فئات فرعية للوحة اللعب بعد
            </p>
            <button
              type="button"
              onClick={onGoToCategories}
              className="min-h-[44px] px-6 py-3 text-xs font-bold text-white bg-[#F07842] hover:bg-[#D9632E] rounded-xl cursor-pointer"
            >
              اختر الفئات الفرعية الآن
            </button>
          </div>
        ) : (
          <section
            aria-label="لوحة الأسئلة حسب الفئات الفرعية المختارة"
            className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl sm:rounded-3xl p-3 sm:p-5 lg:p-6 shadow-xs space-y-4"
          >
            {/* MOBILE & TABLET VERTICAL GRID BOARD (2 cols on phone, 3 cols on tablet — Zero horizontal scrolling) */}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2 sm:gap-3 lg:hidden" data-testid="mobile-game-board">
              {boardColumns.map((col) => {
                const isColExhausted = exhaustedSubKeySet.has(
                  col.subId || col.subName
                );
                const isWkColumn = isWalaKalimaCategory({
                  subcategoryId: col.subId,
                  subcategoryName: col.subName,
                  mainCategoryName: col.mainCategoryName,
                });
                const colSurface = getAdaptiveCategorySurface(
                  col.accentColor,
                  col.bgTint,
                  col.borderTint,
                  isDark
                );
                return (
                  <div
                    key={`mobile_${col.subId || col.subName}`}
                    className="flex flex-col gap-1.5 sm:gap-2 min-w-0"
                  >
                    {/* Subcategory Card Header */}
                    <div
                      className="relative overflow-hidden rounded-2xl px-2 py-2.5 sm:px-2.5 sm:py-3 text-center border flex flex-col items-center justify-between gap-1 sm:gap-1.5 min-h-[88px] sm:min-h-[100px]"
                      style={{
                        backgroundColor: colSurface.backgroundColor,
                        borderColor: colSurface.borderColor,
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 top-0 h-1"
                        style={{
                          backgroundColor: isWkColumn ? '#F07842' : col.accentColor,
                        }}
                      />
                      <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4] max-w-full pt-0.5">
                        <CategoryIcon
                          iconName={col.iconName}
                          color={colSurface.accentTextColor}
                          className="w-3.5 h-3.5 shrink-0"
                        />
                        <span className="leading-tight truncate">{col.mainCategoryName}</span>
                      </div>

                      <h2 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] leading-snug line-clamp-2 text-center">
                        {col.subName}
                      </h2>

                      {isWkColumn ? (
                        <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/30 text-[10px] font-bold text-[#D9602B] dark:text-[#FF9E70]">
                          تمثيل صامت · QR
                        </div>
                      ) : (
                        col.teamName && (
                          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FFFFFF]/90 dark:bg-[#171E1A]/90 border border-[#E5E8DD] dark:border-[#2B3830] text-[10px] font-bold text-[#1B1F1C] dark:text-[#F1F4EE] max-w-full">
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{
                                backgroundColor: col.teamColor || '#14543D',
                              }}
                            />
                            <span className="truncate">{col.teamName}</span>
                          </div>
                        )
                      )}
                    </div>

                    {/* 5 Point Tiles (100 to 500) with >=44px touch height */}
                    <div className="flex flex-col gap-1.5">
                      {POINT_TIERS.map((pts) => {
                        const tileKey = `${col.subName}__${pts}`;
                        const isUsed = usedTileKeys.includes(tileKey);
                        const isActiveSelected =
                          activeSelection?.tileKey === tileKey ||
                          activeWalaKalimaTile?.tileKey === tileKey;
                        const slot =
                          isUsed || isWkColumn
                            ? null
                            : getSlotSelection(col.subName, pts, col.subId);
                        const availableQ = isWkColumn ? true : Boolean(slot?.question);
                        const isTileExhausted = Boolean(
                          !isWkColumn && slot && !slot.question && slot.isExhausted
                        );
                        const isDisabled = isUsed || !availableQ;

                        return (
                          <button
                            key={`mobile_${pts}`}
                            type="button"
                            disabled={isDisabled}
                            onClick={() =>
                              handleTileClick(
                                col.subName,
                                col.mainCategoryName,
                                pts,
                                col.subId
                              )
                            }
                            aria-label={
                              isUsed
                                ? `${col.subName} ${pts} نقطة - تم استخدامه`
                                : isTileExhausted
                                ? `${col.subName} ${pts} نقطة - خلصت الأسئلة الجديدة في هذي الفئة`
                                : !availableQ
                                ? `${col.subName} ${pts} نقطة - غير متوفر`
                                : `${col.subName} ${pts} نقطة`
                            }
                            className={`min-h-[46px] h-12 rounded-xl font-mono tabular-nums text-base font-extrabold border transition-all flex items-center justify-center gap-1.5 ${
                              isUsed
                                ? 'bg-[#F3F5E9]/65 dark:bg-[#1E2722]/65 border-[#E5E8DD]/70 dark:border-[#2B3830]/70 text-[#666B62]/50 dark:text-[#8E9A92]/50 cursor-not-allowed'
                                : isActiveSelected
                                ? 'bg-[#FEF2EC] dark:bg-[#2F1D16] border-[#F07842] text-[#D9602B] dark:text-[#FF9E70] ring-2 ring-[#F07842]/30 shadow-sm cursor-pointer'
                                : !availableQ
                                ? 'bg-[#F7F8F1]/60 dark:bg-[#1E2722]/60 border-dashed border-[#E5E8DD] dark:border-[#2B3830] text-[#666B62]/75 dark:text-[#8E9A92]/75 cursor-not-allowed text-[11px] font-sans'
                                : 'bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#F07842] text-[#1B1F1C] dark:text-[#F1F4EE] hover:text-white border-[#E5E8DD] dark:border-[#2B3830] hover:border-[#F07842] shadow-2xs cursor-pointer active:scale-[0.98]'
                            }`}
                          >
                            {isUsed ? (
                              <>
                                <Check className="w-3.5 h-3.5 shrink-0 opacity-60" />
                                <span className="line-through text-sm">{pts}</span>
                              </>
                            ) : isTileExhausted ? (
                              <span className="text-[10px] font-sans font-bold text-[#F07842] px-1 text-center leading-tight">
                                خلصت الجديدة
                              </span>
                            ) : !availableQ ? (
                              <span className="text-[10px] font-sans font-normal">
                                غير متوفر
                              </span>
                            ) : (
                              <span>{pts}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* DESKTOP CLASSIC MULTI-COLUMN BOARD (>= 1024px) */}
            <div className="hidden lg:block space-y-3" data-testid="desktop-game-board">
              {boardColumns.length > 4 && (
                <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7] pb-1">
                  <span>
                    استعراض الفئات المختارة ({boardColumns.length} فئات)
                  </span>
                  <span className="font-mono tabular-nums">100 — 500 نقطة</span>
                </div>
              )}

              <div className="overflow-x-auto pb-1">
                <div className="flex items-stretch gap-3 w-full min-w-max">
                  {boardColumns.map((col) => {
                    const isColExhausted = exhaustedSubKeySet.has(
                      col.subId || col.subName
                    );
                    const isWkColumn = isWalaKalimaCategory({
                      subcategoryId: col.subId,
                      subcategoryName: col.subName,
                      mainCategoryName: col.mainCategoryName,
                    });
                    const colSurface = getAdaptiveCategorySurface(
                      col.accentColor,
                      col.bgTint,
                      col.borderTint,
                      isDark
                    );
                    return (
                      <div
                        key={col.subId || col.subName}
                        className="w-[168px] sm:w-[186px] flex-1 min-w-[158px] sm:min-w-[172px] flex flex-col gap-2.5"
                      >
                        {/* Subcategory Column Header */}
                        <div
                          className="relative overflow-hidden rounded-2xl p-3.5 text-center border flex flex-col items-center justify-between gap-2 min-h-[122px]"
                          style={{
                            backgroundColor: colSurface.backgroundColor,
                            borderColor: colSurface.borderColor,
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="absolute inset-x-0 top-0 h-1"
                            style={{
                              backgroundColor: isWkColumn ? '#F07842' : col.accentColor,
                            }}
                          />

                          <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] pt-0.5">
                            <CategoryIcon
                              iconName={col.iconName}
                              color={colSurface.accentTextColor}
                              className="w-3.5 h-3.5 shrink-0"
                            />
                            <span className="leading-tight">
                              {col.mainCategoryName}
                            </span>
                          </div>

                          <h2 className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE] leading-snug line-clamp-2 text-center">
                            {col.subName}
                          </h2>

                          {isWkColumn ? (
                            <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/30 text-[10px] font-bold text-[#D9602B] dark:text-[#FF9E70]">
                              تمثيل صامت · QR
                            </div>
                          ) : (
                            col.teamName && (
                              <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#FFFFFF]/90 dark:bg-[#171E1A]/90 border border-[#E5E8DD] dark:border-[#2B3830] text-[10px] font-bold text-[#1B1F1C] dark:text-[#F1F4EE] max-w-full">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{
                                    backgroundColor: col.teamColor || '#14543D',
                                  }}
                                />
                                <span className="truncate max-w-[105px]">
                                  {col.teamName}
                                </span>
                              </div>
                            )
                          )}
                        </div>

                        {/* 5 Point Tiles (100 to 500) */}
                        {POINT_TIERS.map((pts) => {
                          const tileKey = `${col.subName}__${pts}`;
                          const isUsed = usedTileKeys.includes(tileKey);
                          const isActiveSelected =
                            activeSelection?.tileKey === tileKey ||
                            activeWalaKalimaTile?.tileKey === tileKey;
                          const slot =
                            isUsed || isWkColumn
                              ? null
                              : getSlotSelection(col.subName, pts, col.subId);
                          const availableQ = isWkColumn ? true : Boolean(slot?.question);
                          const isTileExhausted = Boolean(
                            !isWkColumn && slot && !slot.question && slot.isExhausted
                          );
                          const isDisabled = isUsed || !availableQ;

                          return (
                            <button
                              key={pts}
                              type="button"
                              disabled={isDisabled}
                              onClick={() =>
                                handleTileClick(
                                  col.subName,
                                  col.mainCategoryName,
                                  pts,
                                  col.subId
                                )
                              }
                              title={
                                isTileExhausted
                                  ? 'خلصت الأسئلة الجديدة في هذي الفئة'
                                  : undefined
                              }
                              aria-label={
                                isUsed
                                  ? `${col.subName} ${pts} نقطة - تم استخدامه`
                                  : isTileExhausted
                                  ? `${col.subName} ${pts} نقطة - خلصت الأسئلة الجديدة في هذي الفئة`
                                  : !availableQ
                                  ? `${col.subName} ${pts} نقطة - غير متوفر`
                                  : `${col.subName} ${pts} نقطة`
                              }
                              className={`h-16 md:h-20 rounded-2xl font-mono tabular-nums text-xl md:text-2xl font-extrabold border transition-all duration-150 flex flex-col items-center justify-center ${
                                isUsed
                                  ? 'bg-[#F3F5E9]/65 dark:bg-[#1E2722]/65 border-[#E5E8DD]/70 dark:border-[#2B3830]/70 text-[#666B62]/50 dark:text-[#8E9A92]/50 cursor-not-allowed'
                                  : isActiveSelected
                                  ? 'bg-[#FEF2EC] dark:bg-[#2F1D16] border-[#F07842] text-[#D9602B] dark:text-[#FF9E70] ring-2 ring-[#F07842]/30 shadow-sm cursor-pointer'
                                  : !availableQ
                                  ? 'bg-[#F7F8F1]/60 dark:bg-[#1E2722]/60 border-dashed border-[#E5E8DD] dark:border-[#2B3830] text-[#666B62]/75 dark:text-[#8E9A92]/75 cursor-not-allowed text-xs font-sans'
                                  : 'bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#F07842] text-[#1B1F1C] dark:text-[#F1F4EE] hover:text-white border-[#E5E8DD] dark:border-[#2B3830] hover:border-[#F07842] hover:-translate-y-0.5 hover:shadow-md cursor-pointer active:translate-y-0 active:scale-[0.98]'
                              }`}
                            >
                              {isUsed ? (
                                <div className="flex flex-col items-center leading-none gap-1">
                                  <span className="line-through text-base md:text-xl">
                                    {pts}
                                  </span>
                                  <span className="text-[10px] font-sans font-semibold no-underline inline-flex items-center gap-0.5">
                                    <Check className="w-3 h-3" />
                                    مُستخدم
                                  </span>
                                </div>
                              ) : isTileExhausted ? (
                                <span className="text-[10px] font-sans font-bold text-[#F07842] px-1 text-center leading-tight">
                                  خلصت الأسئلة الجديدة
                                </span>
                              ) : !availableQ ? (
                                <span className="text-[11px] font-sans font-normal">
                                  غير متوفر
                                </span>
                              ) : (
                                <span>{pts}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* 3. TOP 10 OR NORMAL QUESTION STAGE MODAL */}
        {activeSelection && isTop10ActiveModal && top10State ? (
          <Top10RoundModal
            mode="local"
            tileKey={activeSelection.tileKey}
            subcategoryName={activeSelection.subcategoryName}
            mainCategoryName={activeSelection.mainCategoryName}
            points={activeSelection.points}
            questionText={activeSelection.question.questionText}
            difficulty={activeSelection.question.difficulty}
            top10State={top10State}
            teams={top10TeamsRefList}
            timeLeft={timeLeft}
            timerDuration={safeTimerDuration}
            timerPaused={timerPaused}
            onToggleTimerPause={() => setTimerPaused((p) => !p)}
            onResetTimer={() => {
              setTimeLeft(safeTimerDuration);
              prevTimeLeftRef.current = safeTimerDuration;
              setTimerPaused(false);
            }}
            canInteract={top10State.phase !== 'completed'}
            canEndEarly={top10State.phase === 'playing'}
            onSubmitGuess={handleTop10GuessLocal}
            onSkipTurn={() => handleTop10TimeoutOrSkipLocal('skip')}
            onEndQuestionEarly={handleEndTop10EarlyLocal}
            onFinishRound={handleCompleteTop10RoundLocal}
            onCloseBeforeStart={handleCloseModalWithoutScoring}
          />
        ) : activeSelection ? (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#1B1F1C]/75 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="active-question-heading"
          >
            <motion.div
              {...getQuestionCardFeedbackAnimation(feedbackBanner?.type, effects)}
              className={`relative w-full max-w-3xl max-h-[94dvh] flex flex-col bg-[#FFFFFF] dark:bg-[#171E1A] border rounded-t-3xl rounded-b-none sm:rounded-3xl overflow-hidden shadow-2xl transition-colors duration-200 ${
                feedbackBanner?.type === 'correct' && effects.correct
                  ? 'border-emerald-500 ring-4 ring-emerald-500/30'
                  : feedbackBanner?.type === 'wrong' && effects.wrong
                  ? 'border-rose-500 ring-4 ring-rose-500/25'
                  : 'border-[#E5E8DD] dark:border-[#2B3830]'
              }`}
            >
              <AnswerFeedbackFlash
                type={feedbackBanner?.type ?? null}
                effects={effects}
              />

              {/* Dark Charcoal Arena Modal Header */}
              <div className="bg-[#1B1F1C] dark:bg-[#26322B] text-white px-3.5 sm:px-6 py-2.5 sm:py-4 flex flex-wrap items-center justify-between gap-2 sm:gap-3 shrink-0">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
                  <span className="hidden sm:inline text-xs text-white/65">
                    {activeSelection.mainCategoryName} /
                  </span>
                  <span className="font-display text-xs sm:text-base font-bold text-white truncate max-w-[160px] sm:max-w-none">
                    {activeSelection.subcategoryName}
                  </span>
                  <span className="text-white/40" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono tabular-nums text-xs sm:text-sm font-bold text-white bg-[#F07842] px-2 sm:px-2.5 py-0.5 rounded-lg shadow-2xs">
                    {activeSelection.points} نقطة
                  </span>
                  <span className="text-[11px] sm:text-xs text-white/75 flex items-center gap-1">
                    {activeMediaType === 'audio' ? (
                      <>
                        <Volume2 className="w-3.5 h-3.5 text-[#F07842]" />
                        <span>({activeSelection.question.difficulty} · صوتي)</span>
                      </>
                    ) : activeMediaType === 'image' ? (
                      <>
                        <ImageIcon className="w-3.5 h-3.5 text-[#F07842]" />
                        <span>({activeSelection.question.difficulty} · صورة)</span>
                      </>
                    ) : (
                      <span>({activeSelection.question.difficulty})</span>
                    )}
                  </span>
                </div>

                {/* Countdown Timer Controls */}
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <div
                    className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl font-mono tabular-nums text-xs sm:text-sm font-bold transition-colors ${
                      timeLeft === 0
                        ? 'bg-rose-600 text-white'
                        : timeLeft <= 10
                        ? 'bg-[#F07842] text-white'
                        : 'bg-white/12 text-white'
                    }`}
                  >
                    <Clock className="w-4 h-4" />
                    <span>
                      {timeLeft === 0 ? 'انتهى (0ث)' : `${timeLeft}ث`}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setTimerPaused((p) => !p)}
                    className="min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] p-2 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
                    aria-label={timerPaused ? 'استئناف المؤقت' : 'إيقاف مؤقت'}
                    title={timerPaused ? 'استئناف المؤقت' : 'إيقاف مؤقت'}
                  >
                    {timerPaused ? (
                      <Play className="w-4 h-4" />
                    ) : (
                      <Pause className="w-4 h-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setTimeLeft(safeTimerDuration);
                      prevTimeLeftRef.current = safeTimerDuration;
                      setTimerPaused(false);
                    }}
                    className="min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] p-2 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
                    aria-label="إعادة ضبط المؤقت"
                    title="إعادة ضبط المؤقت"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Remaining Time Visual Progress Track */}
              <div
                aria-hidden="true"
                className="h-1.5 w-full bg-[#E5E8DD] dark:bg-[#26322B] overflow-hidden shrink-0"
              >
                <div
                  className={`h-full transition-all duration-500 ease-linear ${
                    timeLeft === 0
                      ? 'bg-rose-600'
                      : timeLeft <= 10
                      ? 'bg-[#F07842]'
                      : 'bg-[#14543D]'
                  }`}
                  style={{ width: `${timerRatio}%` }}
                />
              </div>

              {/* Active Team Banner */}
              <div className="bg-[#F7F8F1] dark:bg-[#1E2722] border-b border-[#E5E8DD] dark:border-[#2B3830] px-3.5 sm:px-6 py-2 flex items-center justify-between gap-2 text-xs shrink-0">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
                  <span className="text-[#52574E] dark:text-[#B5BFB7]">السؤال موجه إلى:</span>
                  <span
                    className="inline-flex items-center gap-1.5 font-bold truncate"
                    style={{ color: getAdaptiveTextColor(activeTeam?.color || '#14543D', isDark) }}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: activeTeam?.color || '#14543D' }}
                    />
                    <span className="truncate">
                      {activeTeam?.name?.trim() || `الفريق ${safeTeamIndex + 1}`}
                    </span>
                  </span>
                  {timeLeft === 0 && !answerRevealed && (
                    <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 font-bold text-[11px]">
                      انتهى وقت الإجابة
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!!feedbackBanner}
                  onClick={handleCloseModalWithoutScoring}
                  className="min-h-[44px] sm:min-h-[36px] px-3 text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] disabled:opacity-40 font-semibold cursor-pointer shrink-0 transition-colors"
                >
                  إغلاق بدون احتساب
                </button>
              </div>

              {/* Scrollable Question Body */}
              <div className="p-3.5 sm:p-6 md:p-8 space-y-3.5 sm:space-y-5 overflow-y-auto flex-1">
                <div className="bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4 sm:p-8 text-center">
                  <h3
                    id="active-question-heading"
                    className="font-display text-base sm:text-xl md:text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] leading-relaxed"
                  >
                    {activeSelection.question.questionText}
                  </h3>
                  {getEffectiveQuestionPoints(activeSelection.points, activeLifelines, 10000).multiplier > 1 && (
                    <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/40 text-xs font-extrabold text-[#C24B18] dark:text-[#F69B71] font-mono tabular-nums">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        قيمة السؤال الآن:{' '}
                        {getEffectiveQuestionPoints(activeSelection.points, activeLifelines, 10000).effectivePoints}{' '}
                        نقطة (×
                        {getEffectiveQuestionPoints(activeSelection.points, activeLifelines, 10000).multiplier}
                        )
                      </span>
                    </div>
                  )}
                </div>

                {/* Tactical Lifelines Bar */}
                {activeTeam && (() => {
                  const activeTeamLifelines = getTeamSelectedLifelines(
                    localLifelines,
                    activeTeam.selectedLifelineIds
                  );
                  if (activeTeamLifelines.length === 0 && activeLifelines.length === 0) return null;
                  return (
                    <div className="space-y-2">
                      <LifelinesBar
                        lifelines={activeTeamLifelines}
                        teamId={activeTeam.id}
                        teamName={activeTeam.name?.trim() || `الفريق ${safeTeamIndex + 1}`}
                        usageMap={lifelineUsage}
                        activeEffects={activeLifelines}
                        maxPerQuestion={lifelinesSettings.maxPerQuestion || 2}
                        disabled={Boolean(feedbackBanner) || answerRevealed}
                        onActivate={handleActivateLocalLifeline}
                      />
                      {lifelineNotice && (
                        <div className="px-3 py-2 rounded-xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] text-center">
                          {lifelineNotice}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Optional Question Image Display — Hidden once answer is revealed so only the answer image appears (NO captions) */}
                {!answerRevealed && activeSelection.question.imageUrl && (
                  imageLoadFailed ? (
                    <div className="bg-[#F7F8F1] dark:bg-[#1E2722] border border-rose-200 dark:border-rose-800/60 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-3">
                      <div className="text-right space-y-1">
                        <div className="text-xs sm:text-sm font-bold text-rose-800 dark:text-rose-200">
                          تعذر تحميل صورة السؤال
                        </div>
                        <p className="text-[11px] text-rose-700/90">
                          تحقق من اتصال الإنترنت ثم اضغط على «إعادة المحاولة».
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setImageLoadFailed(false);
                          setImageRetryNonce((n) => n + 1);
                        }}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>إعادة المحاولة</span>
                      </button>
                    </div>
                  ) : (
                    <div className="bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-2.5 sm:p-4 flex flex-col items-center">
                      <div className="relative w-full flex items-center justify-center">
                        <img
                          key={`${activeSelection.question.imageUrl}_${imageRetryNonce}`}
                          src={activeSelection.question.imageUrl}
                          referrerPolicy="no-referrer"
                          alt="صورة السؤال"
                          onError={() => setImageLoadFailed(true)}
                          onClick={() =>
                            setZoomedImageUrl(
                              activeSelection.question.imageUrl || null
                            )
                          }
                          className="max-h-[175px] sm:max-h-[270px] md:max-h-[320px] xl:max-h-[360px] w-auto max-w-full object-contain rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] shadow-xs cursor-zoom-in"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setZoomedImageUrl(
                              activeSelection.question.imageUrl || null
                            )
                          }
                          className="absolute bottom-2 left-2 min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#1B1F1C]/85 hover:bg-[#1B1F1C] dark:hover:bg-[#26322B] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          title="تكبير الصورة"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                          <span>تكبير</span>
                        </button>
                      </div>
                    </div>
                  )
                )}

                {/* Question Audio Player (for Audio Questions) */}
                {activeMediaType === 'audio' && activeSelection.question.audioUrl && (
                  <QuestionAudioPlayer
                    audioUrl={activeSelection.question.audioUrl}
                    maxPlays={activeSelection.question.audioMaxPlays ?? null}
                    initialPlaysUsed={audioPlaysUsed}
                    onPlaysUsedChange={setAudioPlaysUsed}
                    onReadyChange={setMediaAudioReady}
                    questionKey={`${activeSelection.tileKey}_${activeSelection.question.id}`}
                  />
                )}

                {/* ANSWER & JUDGMENT CONTROLS */}
                {!answerRevealed ? (
                  <div className="pt-1 sm:pt-2 flex flex-col items-center gap-3 sm:gap-4">
                    <form
                      onSubmit={handleVerifyTypedAnswer}
                      className="w-full max-w-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-3 sm:p-4 space-y-2.5"
                    >
                      <label
                        htmlFor="local-typed-answer-input"
                        className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                      >
                        التحقق التلقائي من إجابة مكتوبة (اختياري)
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id="local-typed-answer-input"
                          type="text"
                          value={localTypedAnswer}
                          onChange={(e) => setLocalTypedAnswer(e.target.value)}
                          maxLength={300}
                          placeholder="اكتب إجابة الفريق للتحقق الذكي (عربي/إنجليزي/أرقام)..."
                          className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-[#D8DDD0] bg-white dark:bg-[#171E1A] text-sm text-[#1B1F1C] dark:text-[#F1F4EE] placeholder:text-[#84897E] focus:outline-none focus:border-[#14543D]"
                        />
                        <button
                          type="submit"
                          disabled={!localTypedAnswer.trim()}
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-[#14543D] hover:bg-[#0F4230] disabled:opacity-45 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>تحقق من الإجابة</span>
                        </button>
                      </div>
                    </form>

                    <button
                      type="button"
                      onClick={() => {
                        soundFX.playAnswerReveal();
                        setAnswerRevealed(true);
                      }}
                      className="w-full sm:w-auto min-h-[52px] px-7 sm:px-9 py-3.5 text-sm sm:text-base font-bold text-white bg-[#F07842] hover:bg-[#D9632E] rounded-xl transition-colors flex items-center justify-center gap-2.5 shadow-sm cursor-pointer"
                    >
                      <Eye className="w-4 h-4 text-white" />
                      <span>إظهار الإجابة</span>
                    </button>
                    <span className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] text-center">
                      يمكنك التحقق من إجابة مكتوبة أعلاه أو الضغط على «إظهار الإجابة» بعد استماعك لإجابة الفريق
                    </span>
                  </div>
                ) : (
                  <div className="space-y-4 sm:space-y-5">
                    {localVerificationResult && (
                      <div
                        className={`rounded-2xl p-3.5 sm:p-4 border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 ${
                          localVerificationResult.result.isCorrect
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/60 text-emerald-900'
                            : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/60 text-rose-900'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <span
                            className={`mt-0.5 w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                              localVerificationResult.result.isCorrect
                                ? 'bg-emerald-600 text-white'
                                : 'bg-rose-600 text-white'
                            }`}
                          >
                            {localVerificationResult.result.isCorrect ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <X className="w-3.5 h-3.5" />
                            )}
                          </span>
                          <div className="space-y-0.5">
                            <div className="text-xs sm:text-sm font-bold">
                              {localVerificationResult.result.isCorrect
                                ? `إجابة مقبولة وصحيحة! («${localVerificationResult.submitted}»)`
                                : `الإجابة المكتوبة غير مطابقة («${localVerificationResult.submitted}»)`}
                            </div>
                            <p className="text-[11px] opacity-85">
                              {localVerificationResult.result.isCorrect
                                ? 'يمكنك اعتماد النقاط للفريق المجيب أدناه مباشرة.'
                                : 'يمكن لفريق آخر المحاولة أو اختيار «ولا فريق أجاب صح» أدناه.'}
                            </p>
                          </div>
                        </div>
                        {localVerificationResult.result.isCorrect && !feedbackBanner && (
                          <button
                            type="button"
                            onClick={() => handleSelectWinnerTeam(safeTeamIndex)}
                            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer shrink-0"
                          >
                            اعتماد لـ {activeTeam?.name?.trim() || `الفريق ${safeTeamIndex + 1}`} (+
                            {getEffectiveQuestionPoints(activeSelection.points, activeLifelines, 10000).effectivePoints})
                          </button>
                        )}
                      </div>
                    )}

                    <div className="bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/30 dark:border-[#5CE0A4]/35 rounded-2xl p-4 sm:p-5 space-y-2 text-center sm:text-right">
                      <div className="text-xs font-bold text-[#14543D] dark:text-[#5CE0A4]">
                        الإجابة الصحيحة المعتمدة:
                      </div>
                      <div className="font-display text-lg sm:text-xl md:text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                        {activeSelection.question.correctAnswer}
                      </div>
                      {activeSelection.question.answerImageUrl && (
                        <div className="pt-2 flex justify-center sm:justify-start">
                          <div className="relative inline-flex items-center justify-center rounded-xl overflow-hidden border border-[#14543D]/25 dark:border-[#5CE0A4]/30 bg-[#FFFFFF] dark:bg-[#171E1A] p-2">
                            <img
                              src={activeSelection.question.answerImageUrl}
                              referrerPolicy="no-referrer"
                              alt="صورة الإجابة"
                              onClick={() =>
                                setZoomedImageUrl(
                                  activeSelection.question.answerImageUrl || null
                                )
                              }
                              className="max-h-[180px] sm:max-h-[260px] md:max-h-[300px] w-auto max-w-full object-contain rounded-lg cursor-zoom-in"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setZoomedImageUrl(
                                  activeSelection.question.answerImageUrl || null
                                )
                              }
                              className="absolute bottom-2.5 left-2.5 min-h-[36px] px-2.5 py-1 rounded-lg bg-[#1B1F1C]/85 hover:bg-[#1B1F1C] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                              title="تكبير صورة الإجابة"
                            >
                              <ZoomIn className="w-3.5 h-3.5" />
                              <span>تكبير</span>
                            </button>
                          </div>
                        </div>
                      )}
                      {activeSelection.question.explanation && (
                        <p className="text-xs text-[#52574E] dark:text-[#B5BFB7] leading-relaxed pt-1">
                          {activeSelection.question.explanation}
                        </p>
                      )}
                      {activeSelection.question.source && (
                        <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                          المصدر: {activeSelection.question.source}
                        </div>
                      )}
                    </div>

                    {/* Feedback Banner on Judgment */}
                    {feedbackBanner && (
                      <AnswerFeedbackBanner
                        type={feedbackBanner.type}
                        headline={
                          feedbackBanner.type === 'correct'
                            ? 'إجابة صحيحة!'
                            : 'إجابة خاطئة'
                        }
                        detailText={feedbackBanner.text}
                        effectKey={`${activeSelection.tileKey}_${feedbackBanner.type}`}
                        effects={effects}
                      />
                    )}

                    {/* Unified Winner Selection Panel (Shown only AFTER answer is revealed) */}
                    <div className="pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830]">
                      <WhoAnsweredCorrectlyPanel
                        teams={teams}
                        points={getEffectiveQuestionPoints(activeSelection.points, activeLifelines, 10000).effectivePoints}
                        disabled={Boolean(feedbackBanner)}
                        pendingChoice={pendingJudgmentChoice}
                        onSelectTeam={handleSelectWinnerTeam}
                        onSelectNoTeam={handleNoTeamAnswered}
                      />
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        ) : null}

        {/* 4. FULLSCREEN IMAGE LIGHTBOX MODAL (Does not reveal answer) */}
        {zoomedImageUrl && activeSelection && (
          <div
            className="fixed inset-0 z-60 flex items-center justify-center p-3 sm:p-4 bg-[#1B1F1C]/92 backdrop-blur-xs"
            onClick={() => setZoomedImageUrl(null)}
            role="dialog"
            aria-modal="true"
            aria-label="عرض صورة السؤال بالحجم الكامل"
          >
            <div
              className="relative max-w-5xl max-h-[92dvh] flex flex-col items-center gap-3"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setZoomedImageUrl(null)}
                className="self-end min-h-[44px] px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>إغلاق التكبير</span>
              </button>
              <img
                src={zoomedImageUrl}
                alt="معاينة الصورة مكبرة"
                referrerPolicy="no-referrer"
                className="max-h-[82dvh] max-w-[94vw] w-auto object-contain rounded-2xl border border-white/20 bg-[#FFFFFF] dark:bg-[#171E1A] p-2 shadow-2xl"
              />
            </div>
          </div>
        )}
      {/* 5. WALA KALIMA INTERACTIVE QR MODAL (Secret word strictly stays on player phone) */}
      {activeWalaKalimaTile && activeTeam && (
        <WalaKalimaBoardModal
          matchId={matchId}
          tileKey={activeWalaKalimaTile.tileKey}
          subcategoryId={activeWalaKalimaTile.subcategoryId}
          subcategoryName={activeWalaKalimaTile.subcategoryName}
          initialPoints={activeWalaKalimaTile.points}
          preferredDifficulty={POINT_TO_DIFFICULTY[activeWalaKalimaTile.points]}
          activeTeam={{
            id: activeTeam.id,
            name: activeTeam.name || `الفريق ${safeTeamIndex + 1}`,
            color: activeTeam.color,
            players: activeTeam.players,
          }}
          teams={teams}
          canControl={true}
          settings={walaKalimaSettings}
          onCommitResult={({ awardedTeamIndex, earnedPoints, tileKey, sessionId }) => {
            if (awardedTeamIndex !== null && earnedPoints > 0) {
              soundFX.playCorrect();
              onAwardPoints(
                awardedTeamIndex,
                earnedPoints,
                tileKey,
                sessionId,
                playableTilesCount
              );
            } else {
              onMarkTileUsedNoPoints(tileKey, sessionId, playableTilesCount);
            }
            setActiveWalaKalimaTile(null);
          }}
          onCancel={() => {
            setActiveWalaKalimaTile(null);
          }}
        />
      )}
      <EndGameConfirmModal
        isOpen={confirmBoardAction !== null}
        onClose={() => setConfirmBoardAction(null)}
        title={confirmBoardAction === 'reset' ? 'تصفير اللوحة' : 'إنهاء اللعبة'}
        message={
          confirmBoardAction === 'reset'
            ? 'هل أنت متأكد من تصفير اللوحة وإعادة بدء النقاط؟'
            : 'هل أنت متأكد من إنهاء هذه اللعبة؟'
        }
        confirmLabel={confirmBoardAction === 'reset' ? 'تصفير' : 'إنهاء'}
        cancelLabel="إلغاء"
        onConfirm={() => {
          const action = confirmBoardAction;
          setConfirmBoardAction(null);
          if (action === 'reset') {
            setPinnedTileQuestions({});
            setActiveSelection(null);
            onResetBoard();
          } else if (action === 'finish') {
            onFinishGame();
          }
        }}
      />
      </div>
    </MotionConfig>
  );
};
