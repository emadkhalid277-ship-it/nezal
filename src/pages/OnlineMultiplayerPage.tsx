import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { User } from 'firebase/auth';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import {
  Users,
  Copy,
  Check,
  Share2,
  Crown,
  Play,
  RotateCcw,
  LogOut,
  AlertCircle,
  Clock,
  Sparkles,
  Volume2,
  VolumeX,
  Radio,
  Eye,
  BellRing,
  Layers,
  Search,
  X,
  CheckCircle2,
  Lock,
  Flame,
  ShieldAlert,
  Image as ImageIcon,
  ZoomIn,
  RefreshCw,
  Trophy,
  Send,
  History,
  ArrowLeftRight,
  SkipForward,
  Edit3,
  Globe,
  UserPlus,
  UserCheck,
  UserCircle,
  Award,
  ChevronRight,
} from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  getAdaptiveCategorySurface,
  getAdaptiveTextColor,
  useThemeMode,
} from '../services/themeService';
import {
  ActiveQuestionState,
  OnlineGameRoom,
  PublicRoomListing,
  RoomEventEntry,
  RoomVisibility,
  TurnRole,
} from '../types/multiplayer';
import { EndGameConfirmModal } from '../components/EndGameConfirmModal';
import {
  MainCategoryMeta,
  PageView,
  PointValue,
  POINT_TO_DIFFICULTY,
  QuestionDedupSettings,
  QuestionMediaType,
  SubcategoryItem,
  TriviaQuestion,
  VisualEffectsSettings,
} from '../types/game';
import {
  claimOnlineHost,
  clearActiveOnlineRoomCode,
  commitOnlineWalaKalimaResult,
  confirmOnlineCategories,
  createOnlineRoom,
  DEFAULT_ONLINE_TEAMS,
  dismissResolvedOnlineQuestion,
  endTop10OnlineQuestion,
  fetchOnlineRoom,
  fetchPublicOnlineRooms,
  getActiveOnlineRoomSession,
  getLatestRoomClockOffsetMs,
  getOrCreatePlayerProfile,
  hostFinishGame,
  hostRestartGame,
  hostStartGame,
  joinOnlineRoom,
  joinOnlineRoomAsSpectator,
  leaveOnlineRoom,
  saveActiveOnlineRoomCode,
  savePlayerName,
  selectOnlineQuestion,
  sendRoomReaction,
  submitOnlineAnswer,
  subscribeToOnlineRoom,
  syncOnlineWalaKalimaState,
  selectOnlineTeamLifelines,
  timeoutOrSkipOnlineQuestion,
  toggleOnlineSubcategoryPick,
  updateOnlinePlayerPresence,
  useOnlineLifeline,
} from '../services/multiplayerService';
import {
  LIFELINES_UPDATED_EVENT,
  fetchLifelinesSettingsFromFirestore,
  getActiveLifelinesForMode,
  getEffectiveQuestionPoints,
  getTeamSelectedLifelines,
  loadCachedLifelinesSettings,
} from '../services/lifelinesService';
import {
  MAX_LIFELINES_PER_TEAM,
  type LifelineDefinition,
  type LifelinesSettings,
} from '../types/lifelines';
import { LifelinesBar } from '../components/LifelinesBar';
import { TeamLifelinesPicker } from '../components/TeamLifelinesPicker';
import { fetchWalaKalimaServerTimeOffset } from '../services/walaKalimaService';
import {
  computeSyncedRemainingSeconds,
  normalizeQuestionTimerDuration,
  QUESTION_TIMER_PRESETS,
} from '../utils/timerDuration';
import { DEFAULT_SUBCATEGORIES } from '../data/categoriesAndSeed';
import { CategoryIcon } from '../components/CategoryIcon';
import { InviteFriendsModal } from '../components/InviteFriendsModal';
import { MatchReactionsPanel } from '../components/MatchReactionsPanel';
import { GuestDisplayNameEditor } from '../components/GuestDisplayNameEditor';
import { QuestionAudioPlayer } from '../components/QuestionAudioPlayer';
import { validatePlayerDisplayName } from '../utils/playerDisplayName';
import {
  getNormalizedCategoryAliasPartners,
  inferQuestionMediaType,
  matchesSubcategoryQuestion,
  normalizeArabicCategoryName,
} from '../services/questionService';
import {
  fetchAllMatchesForUser,
  saveMatchProgressToFirestore,
} from '../services/matchService';
import { subscribeToPlayerProfile, syncMyProfileStats } from '../services/profileService';
import type { PlayerProfile } from '../types/social';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { PinnedBadgesRow } from '../components/PinnedBadgesRow';
import { PlayerProfileModal } from '../components/PlayerProfileModal';
import {
  computeLevelFromXp,
  getTitleRewardLabel,
} from '../data/achievementsAndRewards';
import { flushPendingSeenQuestions } from '../services/seenQuestionsService';
import { soundFX } from '../services/soundEffects';
import {
  DEFAULT_QUESTION_DEDUP_SETTINGS,
  selectNextQuestionForSlot,
  shouldRecordQuestionSeenForParticipant,
  SlotSelectionResult,
} from '../utils/questionDedupLogic';
import { evaluateMatchOutcome } from '../utils/matchOutcome';
import {
  AnimatedScoreCounter,
  AnswerFeedbackBanner,
  MatchCelebrationHeader,
  useEffectiveVisualEffects,
} from '../components/GameVisualEffects';
import {
  DEFAULT_WALA_KALIMA_SETTINGS,
  isWalaKalimaCategory,
  WalaKalimaSettings,
} from '../types/walaKalima';
import { WalaKalimaBoardModal } from '../components/WalaKalimaBoardModal';
import { Top10RoundModal } from '../components/Top10RoundModal';
import { AlertBanner, StatusBadge } from '../components/ui';
import {
  FIRESTORE_QUOTA_EXCEEDED_MESSAGE,
  FirestoreQuotaState,
  getFirestoreQuotaState,
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  resetFirestoreQuotaCooldown,
  subscribeFirestoreQuotaState,
  trackFirestoreOp,
} from '../utils/firestoreDiagnostics';
import { FriendRequest, Friendship, UserBlock } from '../types/social';
import {
  acceptFriendRequest,
  formatSocialErrorMessage,
  sendFriendRequest,
  subscribeToBlockedUsers,
  subscribeToFriendRequests,
  subscribeToFriendships,
} from '../services/socialService';

interface OnlineMultiplayerPageProps {
  user: User | null;
  mainCategories: MainCategoryMeta[];
  subcategories: SubcategoryItem[];
  approvedQuestions: TriviaQuestion[];
  seenQuestionIds?: Set<string>;
  questionDedupSettings?: QuestionDedupSettings;
  onRecordQuestionSeen?: (params: {
    questionId: string;
    category: string;
    subcategoryId?: string;
    mode: 'local' | 'online';
    displayKey?: string;
  }) => Promise<void> | void;
  onNavigateHome: () => void;
  onNavigate?: (page: PageView) => void;
  onOpenAuthModal?: () => void;
  initialRoomCode?: string | null;
  initialJoinRole?: 'player' | 'spectator';
  autoJoinNonce?: number;
  onAutoJoinConsumed?: () => void;
  onPresenceActivityChange?: (
    status: 'online' | 'in_lobby' | 'in_match',
    roomCode?: string | null
  ) => void;
  visualEffectsSettings?: VisualEffectsSettings;
  walaKalimaSettings?: WalaKalimaSettings;
}

const POINT_TIERS: PointValue[] = [100, 200, 300, 400, 500];
const DISMISSED_RESOLVED_TURNS_KEY = 'nizal_dismissed_resolved_turns_v1';

function readDismissedTurnsMap(): Record<string, string[]> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(DISMISSED_RESOLVED_TURNS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function isResolvedTurnDismissed(roomCode: string, turnId: string): boolean {
  if (!roomCode || !turnId) return false;
  const map = readDismissedTurnsMap();
  const list = map[roomCode.trim().toUpperCase()];
  return Array.isArray(list) && list.includes(turnId);
}

function markResolvedTurnDismissed(roomCode: string, turnId: string): void {
  if (!roomCode || !turnId) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const cleanCode = roomCode.trim().toUpperCase();
    const map = readDismissedTurnsMap();
    const prevList = Array.isArray(map[cleanCode]) ? map[cleanCode] : [];
    if (!prevList.includes(turnId)) {
      const nextList = [...prevList, turnId].slice(-40);
      map[cleanCode] = nextList;
    }
    const keys = Object.keys(map);
    if (keys.length > 10) {
      for (const oldKey of keys.slice(0, keys.length - 10)) {
        if (oldKey !== cleanCode) delete map[oldKey];
      }
    }
    localStorage.setItem(DISMISSED_RESOLVED_TURNS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function isBlockingActiveQuestion(aq: ActiveQuestionState | null | undefined): boolean {
  if (!aq) return false;
  if (aq.isWalaKalima || aq.isTop10) return true;
  return aq.submissionStatus !== 'resolved' && !aq.isAnswerRevealed;
}

function formatEventTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('ar-SA', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const OnlineMultiplayerPage: React.FC<OnlineMultiplayerPageProps> = ({
  user,
  mainCategories,
  subcategories,
  approvedQuestions,
  seenQuestionIds,
  questionDedupSettings = DEFAULT_QUESTION_DEDUP_SETTINGS,
  onRecordQuestionSeen,
  onNavigateHome,
  onNavigate,
  onOpenAuthModal,
  initialRoomCode,
  initialJoinRole = 'player',
  autoJoinNonce = 0,
  onAutoJoinConsumed,
  onPresenceActivityChange,
  visualEffectsSettings,
  walaKalimaSettings = DEFAULT_WALA_KALIMA_SETTINGS,
}) => {
  const { isOnline } = useOnlineStatus();
  const { isDark } = useThemeMode();
  const effects = useEffectiveVisualEffects(visualEffectsSettings);
  const [activeOnlineWkTile, setActiveOnlineWkTile] = useState<{
    subId: string;
    subName: string;
    points: PointValue;
    tileKey: string;
  } | null>(null);

  const [playerProfile, setPlayerProfile] = useState(() =>
    getOrCreatePlayerProfile(user)
  );
  const [lifelinesSettings, setLifelinesSettings] = useState<LifelinesSettings>(() =>
    loadCachedLifelinesSettings()
  );
  const [isUsingLifeline, setIsUsingLifeline] = useState(false);
  const [isSavingLifelinePicks, setIsSavingLifelinePicks] = useState(false);

  useEffect(() => {
    let mounted = true;
    void fetchLifelinesSettingsFromFirestore({ force: false }).then((res) => {
      if (mounted) setLifelinesSettings(res);
    });
    const onUpdated = () => setLifelinesSettings(loadCachedLifelinesSettings());
    window.addEventListener(LIFELINES_UPDATED_EVENT, onUpdated);
    return () => {
      mounted = false;
      window.removeEventListener(LIFELINES_UPDATED_EVENT, onUpdated);
    };
  }, []);

  const onlineLifelines = useMemo(
    () => getActiveLifelinesForMode(lifelinesSettings, 'online'),
    [lifelinesSettings]
  );

  // Entry screen state
  const [entryMode, setEntryMode] = useState<'create' | 'join' | 'browse'>('create');
  const [roomVisibility, setRoomVisibility] = useState<RoomVisibility>('private');
  const [publicRooms, setPublicRooms] = useState<PublicRoomListing[]>([]);
  const [publicRoomsLoading, setPublicRoomsLoading] = useState<boolean>(false);
  const [publicRoomsError, setPublicRoomsError] = useState<string | null>(null);
  const [publicLastRefreshedAt, setPublicLastRefreshedAt] = useState<number>(0);
  const skipNextAutoPublicLoadRef = useRef<boolean>(false);
  const loadPublicRoomsListRef = useRef<
    ((opts?: { force?: boolean; bypassQuotaCooldown?: boolean }) => Promise<void>) | null
  >(null);
  const [joiningPublicCode, setJoiningPublicCode] = useState<string | null>(null);
  const [pendingPublicJoin, setPendingPublicJoin] = useState<{
    listing: PublicRoomListing;
    role: 'player' | 'spectator';
  } | null>(null);
  const [invitePreviewCode, setInvitePreviewCode] = useState<string | null>(null);
  const [roomCodeInput, setRoomCodeInput] = useState<string>(
    initialRoomCode ? initialRoomCode.toUpperCase() : ''
  );
  const [playerNameInput, setPlayerNameInput] = useState<string>(
    playerProfile.name || ''
  );
  const [timerDuration, setTimerDuration] = useState<number>(60);
  const [customTeams, setCustomTeams] = useState<{ name: string; color: string }[]>(
    DEFAULT_ONLINE_TEAMS.map((t) => ({ name: t.name, color: t.color }))
  );
  const [joinRole, setJoinRole] = useState<'player' | 'spectator'>(initialJoinRole);

  // Active room state
  const [currentRoom, setCurrentRoom] = useState<OnlineGameRoom | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [isReconnecting, setIsReconnecting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [toastNotification, setToastNotification] = useState<string | null>(null);

  // Lobby selection & search state
  const [categoryFilterMainId, setCategoryFilterMainId] = useState<string>('all');
  const [categorySearchQuery, setCategorySearchQuery] = useState<string>('');
  const [isTogglingSubId, setIsTogglingSubId] = useState<string | null>(null);
  const [optimisticMyPicks, setOptimisticMyPicks] = useState<string[] | null>(null);
  const [categoryBrowserError, setCategoryBrowserError] = useState<string | null>(null);
  const [isConfirmingBusy, setIsConfirmingBusy] = useState<boolean>(false);
  const [isClaimingHost, setIsClaimingHost] = useState<boolean>(false);
  const [isFinishingGame, setIsFinishingGame] = useState<boolean>(false);
  const [isLeavingRoom, setIsLeavingRoom] = useState<boolean>(false);
  const [confirmRoomAction, setConfirmRoomAction] = useState<
    'finish' | 'leave_match' | 'leave_lobby' | null
  >(null);
  const [isRestartingGame, setIsRestartingGame] = useState<boolean>(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState<boolean>(false);

  // Active question interaction & timer
  const [answerDraft, setAnswerDraft] = useState<string>('');
  const [isSubmittingAnswer, setIsSubmittingAnswer] = useState<boolean>(false);
  const [activeResultModalTurn, setActiveResultModalTurn] = useState<RoomEventEntry | null>(null);
  const [dismissedLegacyKeys, setDismissedLegacyKeys] = useState<string[]>([]);
  const [modalTimeLeft, setModalTimeLeft] = useState<number>(60);
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(
    () => getLatestRoomClockOffsetMs() ?? 0
  );
  const [onlineImageLoadFailed, setOnlineImageLoadFailed] = useState<boolean>(false);
  const [onlineImageRetryNonce, setOnlineImageRetryNonce] = useState<number>(0);
  const [onlineZoomedImageUrl, setOnlineZoomedImageUrl] = useState<string | null>(null);
  const [onlineAudioReady, setOnlineAudioReady] = useState<boolean>(true);
  const [onlineAudioLoadWaitMs, setOnlineAudioLoadWaitMs] = useState<number>(0);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => soundFX.isEnabled());
  const [onlineAnswerFeedback, setOnlineAnswerFeedback] = useState<{
    type: 'correct' | 'wrong';
    headline: string;
    detail: string;
    eventKey: string;
  } | null>(null);

  const [quotaState, setQuotaState] = useState<FirestoreQuotaState>(() =>
    getFirestoreQuotaState('online')
  );
  const [isRetryingQuota, setIsRetryingQuota] = useState<boolean>(false);

  // Opponent friend request / relationship state
  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [incomingFriendRequests, setIncomingFriendRequests] = useState<FriendRequest[]>([]);
  const [outgoingFriendRequests, setOutgoingFriendRequests] = useState<FriendRequest[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<UserBlock[]>([]);
  const [isFriendActionBusy, setIsFriendActionBusy] = useState<boolean>(false);
  const [optimisticSentFriendUids, setOptimisticSentFriendUids] = useState<string[]>([]);
  const [optimisticAcceptedFriendUids, setOptimisticAcceptedFriendUids] = useState<string[]>([]);
  const [inspectingOpponentOpen, setInspectingOpponentOpen] = useState<boolean>(false);
  const [peekResolvedQuestion, setPeekResolvedQuestion] = useState<boolean>(false);

  const unsubscribeRef = useRef<(() => void) | null>(null);
  const subscribedRoomCodeRef = useRef<string | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const lastRoomMutationAtRef = useRef<number>(0);
  const lastManualRetryAtRef = useRef<number>(0);
  const lastMatchSyncSigRef = useRef<string>('');
  const matchSyncTimerRef = useRef<number | null>(null);
  const userRef = useRef<User | null>(user);
  const currentRoomRef = useRef<OnlineGameRoom | null>(currentRoom);
  currentRoomRef.current = currentRoom;
  const playerProfileIdRef = useRef<string>(playerProfile.id);
  const audioLoadingStartedAtRef = useRef<number | null>(null);
  const onlineFeedbackTimerRef = useRef<number | null>(null);
  const autoTimeoutFiredKeyRef = useRef<string | null>(null);
  const autoReconnectAttemptedRef = useRef<boolean>(false);
  const lastHandledAutoJoinNonceRef = useRef<number>(0);
  const playerNameInputRef = useRef<string>(playerNameInput);
  const prevModalTimeLeftRef = useRef<number>(60);
  const categoryQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingCategoryOpsRef = useRef<number>(0);
  const categoryQueueGenerationRef = useRef<number>(0);
  const optimisticPicksRef = useRef<string[] | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastOpenedQuestionMetaRef = useRef<
    Map<
      string,
      {
        mediaType?: QuestionMediaType;
        imageUrl?: string;
        answerImageUrl?: string;
      }
    >
  >(new Map());
  const prevRoomSyncRef = useRef<{
    code: string;
    status: string;
    openedAt: number | null;
    submissionStatus: string | null;
    lastResolvedTurnId: string | null;
    top10FeedbackKey: string | null;
    lastActionAt: number;
    totalScore: number;
    teamScores: number[];
  } | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    playerProfileIdRef.current = playerProfile.id;
  }, [playerProfile.id]);

  useEffect(() => {
    playerNameInputRef.current = playerNameInput;
  }, [playerNameInput]);

  useEffect(() => {
    return subscribeFirestoreQuotaState((nextState) => {
      setQuotaState(nextState);
      if (nextState.paused) {
        if (unsubscribeRef.current) {
          unsubscribeRef.current();
          unsubscribeRef.current = null;
          subscribedRoomCodeRef.current = null;
        }
        if (heartbeatRef.current) {
          window.clearInterval(heartbeatRef.current);
          heartbeatRef.current = null;
        }
      }
    }, 'online');
  }, []);

  useEffect(() => {
    return soundFX.subscribe(setSoundEnabled);
  }, []);

  useEffect(() => {
    if (!onlineZoomedImageUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOnlineZoomedImageUrl(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onlineZoomedImageUrl]);

  useEffect(() => {
    const p = getOrCreatePlayerProfile(user);
    setPlayerProfile(p);
    if (!currentRoomRef.current && (!playerNameInput || (user?.displayName && p.name))) {
      setPlayerNameInput(p.name);
    }
  }, [user, user?.displayName]);

  useEffect(() => {
    if (initialRoomCode && initialRoomCode.trim()) {
      setRoomCodeInput(initialRoomCode.trim().toUpperCase());
      setJoinRole(initialJoinRole || 'player');
      setEntryMode('join');
    }
  }, [initialRoomCode, initialJoinRole]);

  useEffect(() => {
    categoryQueueGenerationRef.current += 1;
    optimisticPicksRef.current = null;
    setOptimisticMyPicks(null);
    setCategoryBrowserError(null);
    pendingCategoryOpsRef.current = 0;
    setActiveOnlineWkTile(null);
    setOnlineZoomedImageUrl(null);
    setActiveResultModalTurn(null);
    setDismissedLegacyKeys([]);
  }, [currentRoom?.code]);

  const showTransientToast = useCallback((msg: string) => {
    setToastNotification(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastNotification((prev) => (prev === msg ? null : prev));
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (onlineFeedbackTimerRef.current !== null) {
        window.clearTimeout(onlineFeedbackTimerRef.current);
      }
      if (matchSyncTimerRef.current !== null) {
        window.clearTimeout(matchSyncTimerRef.current);
      }
    };
  }, []);

  const disconnectRoomStream = useCallback(() => {
    if (unsubscribeRef.current) {
      unsubscribeRef.current();
      unsubscribeRef.current = null;
    }
    subscribedRoomCodeRef.current = null;
  }, []);

  const reconcileIncomingRoomState = useCallback(
    (prev: OnlineGameRoom | null, updatedRoom: OnlineGameRoom): OnlineGameRoom => {
      if (
        prev &&
        prev.code === updatedRoom.code &&
        typeof prev.updatedAt === 'number' &&
        typeof updatedRoom.updatedAt === 'number' &&
        prev.updatedAt > 0 &&
        updatedRoom.updatedAt <= prev.updatedAt
      ) {
        return prev;
      }

      if (
        prev &&
        prev.code === updatedRoom.code &&
        Array.isArray(prev.eventLog) &&
        Array.isArray(updatedRoom.eventLog) &&
        prev.eventLog.length === updatedRoom.eventLog.length
      ) {
        const len = prev.eventLog.length;
        if (len === 0) {
          return { ...updatedRoom, eventLog: prev.eventLog };
        }
        const prevFirst = prev.eventLog[0];
        const nextFirst = updatedRoom.eventLog[0];
        const prevLast = prev.eventLog[len - 1];
        const nextLast = updatedRoom.eventLog[len - 1];
        if (
          prevFirst?.id === nextFirst?.id &&
          prevLast?.id === nextLast?.id &&
          prevLast?.timestamp === nextLast?.timestamp
        ) {
          return { ...updatedRoom, eventLog: prev.eventLog };
        }
      }

      return updatedRoom;
    },
    []
  );

  const applyRoomMutationSuccess = useCallback(
    (updatedRoom: OnlineGameRoom) => {
      lastRoomMutationAtRef.current = Date.now();
      const latestOffset = getLatestRoomClockOffsetMs();
      if (latestOffset !== null) {
        setClockOffsetMs(latestOffset);
      }
      setCurrentRoom((prev) => reconcileIncomingRoomState(prev, updatedRoom));
    },
    [reconcileIncomingRoomState]
  );

  const handleRoomActionError = useCallback((err: any, fallback: string) => {
    if (isFirestoreQuotaExceededError(err)) {
      setErrorMsg(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
      return;
    }
    setErrorMsg(err?.message || fallback);
  }, []);

  // Connect to room stream (reuses existing active subscription for same roomCode)
  const connectToRoomStream = useCallback((roomCode: string) => {
    const cleanCode = (roomCode || '').trim().toUpperCase();
    if (!cleanCode) return;

    if (isFirestoreQuotaPaused('online')) {
      trackFirestoreOp('online_room', 'dedup_skip', 1, `quota_paused_stream:${cleanCode}`);
      setErrorMsg(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
      return;
    }

    if (subscribedRoomCodeRef.current === cleanCode && unsubscribeRef.current) {
      trackFirestoreOp('online_room', 'dedup_skip', 1, `reuse_stream:${cleanCode}`);
      return;
    }

    if (unsubscribeRef.current) {
      unsubscribeRef.current();
      unsubscribeRef.current = null;
    }

    subscribedRoomCodeRef.current = cleanCode;
    const unsub = subscribeToOnlineRoom(
      cleanCode,
      (updatedRoom) => {
        if (!updatedRoom) {
          setErrorMsg('تم إغلاق الغرفة أو أنها لم تعد متوفرة.');
          clearActiveOnlineRoomCode();
          disconnectRoomStream();
          setCurrentRoom(null);
          return;
        }
        setCurrentRoom((prev) => reconcileIncomingRoomState(prev, updatedRoom));
      },
      (err) => {
        console.error('Room subscription error:', err);
        if (isFirestoreQuotaExceededError(err)) {
          disconnectRoomStream();
          setErrorMsg(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
        } else {
          setErrorMsg('حدث خطأ أثناء مزامنة الغرفة. يرجى التحقق من الاتصال.');
        }
      }
    );
    unsubscribeRef.current = unsub;
  }, [disconnectRoomStream, reconcileIncomingRoomState]);

  const handleManualQuotaRetry = useCallback(async () => {
    const now = Date.now();
    if (now - lastManualRetryAtRef.current < 1500 || isRetryingQuota) {
      return;
    }
    lastManualRetryAtRef.current = now;
    setIsRetryingQuota(true);
    setErrorMsg(null);
    setPublicRoomsError(null);
    if (!currentRoom && entryMode === 'browse') {
      skipNextAutoPublicLoadRef.current = true;
    }
    resetFirestoreQuotaCooldown();
    try {
      const targetCode = currentRoom?.code || roomCodeInput.trim().toUpperCase();
      if (targetCode) {
        const refreshed = await fetchOnlineRoom(targetCode, { bypassQuotaCooldown: true });
        if (refreshed && currentRoom?.code) {
          applyRoomMutationSuccess(refreshed);
          connectToRoomStream(refreshed.code);
        } else if (!refreshed && currentRoom?.code) {
          connectToRoomStream(currentRoom.code);
        }
      } else if (entryMode === 'browse' && loadPublicRoomsListRef.current) {
        await loadPublicRoomsListRef.current({ force: true, bypassQuotaCooldown: true });
      }
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        setErrorMsg(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
      }
    } finally {
      setIsRetryingQuota(false);
    }
  }, [currentRoom?.code, entryMode, roomCodeInput, isRetryingQuota, applyRoomMutationSuccess, connectToRoomStream]);

  // Sync online match record only on match start and match finish (never on every question/turn)
  useEffect(() => {
    if (!user || !currentRoom || quotaState.paused) return;
    const activeUid = user.uid || playerProfileIdRef.current;
    if (!currentRoom.players?.[activeUid]) return;

    const isFinished =
      currentRoom.status === 'finished' || currentRoom.status === 'completed';
    const isPlaying =
      currentRoom.status === 'playing' || currentRoom.status === 'in_game';
    if (!isPlaying && !isFinished) return;

    const syncPhase = isFinished ? 'completed' : 'started';
    const syncSig = `${currentRoom.code}|${syncPhase}`;

    if (lastMatchSyncSigRef.current === syncSig) {
      return;
    }
    lastMatchSyncSigRef.current = syncSig;

    if (matchSyncTimerRef.current !== null) {
      window.clearTimeout(matchSyncTimerRef.current);
      matchSyncTimerRef.current = null;
    }

    const flushMatchSync = () => {
      if (isFirestoreQuotaPaused()) return;
      const latestRoom = currentRoomRef.current;
      if (!latestRoom || latestRoom.code !== currentRoom.code) return;
      const sorted = [...latestRoom.teams].sort((a, b) => b.score - a.score);
      const playersList = Object.values(latestRoom.players || {});
      const myPlayerInLatest =
        latestRoom.players?.[user.uid] ||
        Object.values(latestRoom.players || {}).find((p) => p.userId === user.uid);
      const myTeamId =
        myPlayerInLatest?.teamId ||
        (latestRoom.hostUid === user.uid || latestRoom.hostId === user.uid
          ? latestRoom.teams[0]?.id
          : latestRoom.guestUid === user.uid || latestRoom.guestId === user.uid
          ? latestRoom.teams[1]?.id
          : undefined);
      saveMatchProgressToFirestore({
        id: `online_${latestRoom.code}_${user.uid}`,
        userId: user.uid,
        userEmail: user.email || null,
        status: isFinished ? 'completed' : 'in_progress',
        mode: 'online',
        roomCode: latestRoom.code,
        myTeamId,
        teams: latestRoom.teams.map((t) => ({
          id: t.id,
          name: t.name,
          color: t.color,
          score: t.score,
          players: playersList
            .filter((p) => p.teamId === t.id)
            .map((p) => p.name),
        })),
        selectedSubcategories: latestRoom.selectedSubcategoryIds || [],
        usedTileKeys: latestRoom.usedTileKeys || [],
        activeTeamIndex: latestRoom.activeTeamIndex || 0,
        activeQuestionState: null,
        winnerTeamName: isFinished ? sorted[0]?.name : undefined,
        winnerScore: isFinished ? sorted[0]?.score : undefined,
      })
        .then(() => {
          if (isFinished && !isFirestoreQuotaPaused()) {
            const subMap = new Map(subcategories.map((s) => [s.id, s.name]));
            void fetchAllMatchesForUser(user.uid)
              .then((ms) =>
                syncMyProfileStats(user, ms, {
                  resolveCategoryName: (token) => subMap.get(token) || token,
                })
              )
              .catch(() => {});
          }
        })
        .catch(() => {});
    };

    if (isFinished) {
      flushMatchSync();
    } else {
      matchSyncTimerRef.current = window.setTimeout(flushMatchSync, 1500);
    }

    return () => {
      if (matchSyncTimerRef.current !== null) {
        window.clearTimeout(matchSyncTimerRef.current);
        matchSyncTimerRef.current = null;
      }
    };
  }, [currentRoom, user, quotaState.paused]);

  // Seamless reconnection after reload/disconnect
  useEffect(() => {
    if (
      !user ||
      autoJoinNonce ||
      initialRoomCode ||
      currentRoom ||
      autoReconnectAttemptedRef.current ||
      quotaState.paused
    ) {
      return;
    }
    const saved = getActiveOnlineRoomSession();
    if (!saved || (saved.uid && saved.uid !== user.uid)) {
      return;
    }
    // Expire stale saved session older than 12 hours
    if (saved.savedAt && Date.now() - saved.savedAt > 12 * 60 * 60 * 1000) {
      clearActiveOnlineRoomCode();
      return;
    }

    autoReconnectAttemptedRef.current = true;
    let cancelled = false;

    const tryReconnect = async () => {
      setIsReconnecting(true);
      try {
        const existing = await fetchOnlineRoom(saved.code);
        if (!existing || cancelled) {
          clearActiveOnlineRoomCode();
          return;
        }
        const isMember =
          existing.hostUid === user.uid ||
          existing.hostId === user.uid ||
          existing.guestUid === user.uid ||
          existing.guestId === user.uid ||
          Boolean(existing.players?.[user.uid]);

        const displayName =
          user.displayName || user.email?.split('@')[0] || playerProfile.name || 'لاعب';

        if (saved.role === 'spectator' && !isMember) {
          if (existing.status === 'finished' || existing.status === 'completed') {
            clearActiveOnlineRoomCode();
            return;
          }
          const { room } = await joinOnlineRoomAsSpectator({
            code: saved.code,
            spectatorName: displayName,
            user,
          });
          if (!cancelled) {
            applyRoomMutationSuccess(room);
            connectToRoomStream(room.code);
          }
        } else if (isMember) {
          if (existing.status === 'finished' || existing.status === 'completed') {
            if (!cancelled) {
              applyRoomMutationSuccess(existing);
              connectToRoomStream(existing.code);
            }
          } else {
            const { room } = await joinOnlineRoom({
              code: saved.code,
              playerName: existing.players?.[user.uid]?.name || displayName,
              user,
            });
            if (!cancelled) {
              applyRoomMutationSuccess(room);
              connectToRoomStream(room.code);
            }
          }
        } else {
          clearActiveOnlineRoomCode();
        }
      } catch (err) {
        if (isFirestoreQuotaExceededError(err)) {
          setErrorMsg(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
        } else {
          clearActiveOnlineRoomCode();
        }
      } finally {
        if (!cancelled) setIsReconnecting(false);
      }
    };

    void tryReconnect();
    return () => {
      cancelled = true;
    };
  }, [user, autoJoinNonce, initialRoomCode, currentRoom, connectToRoomStream, applyRoomMutationSuccess, playerProfile.name, quotaState.paused]);

  // Prepare invitation/URL join screen so guest can review & edit their display name before entering
  useEffect(() => {
    if (!user || !autoJoinNonce || !initialRoomCode) return;
    if (lastHandledAutoJoinNonceRef.current === autoJoinNonce) return;

    const cleanCode = initialRoomCode.trim().toUpperCase();
    if (!cleanCode) {
      onAutoJoinConsumed?.();
      return;
    }

    lastHandledAutoJoinNonceRef.current = autoJoinNonce;

    if (subscribedRoomCodeRef.current && subscribedRoomCodeRef.current !== cleanCode) {
      disconnectRoomStream();
    }

    const fallbackName =
      playerNameInputRef.current.trim() ||
      user.displayName ||
      user.email?.split('@')[0] ||
      '';
    if (fallbackName && !playerNameInputRef.current.trim()) {
      setPlayerNameInput(fallbackName);
    }

    setRoomCodeInput(cleanCode);
    setJoinRole(initialJoinRole || 'player');
    setEntryMode('join');
    setInvitePreviewCode(cleanCode);
    setErrorMsg(
      isFirestoreQuotaPaused('online') ? FIRESTORE_QUOTA_EXCEEDED_MESSAGE : null
    );
    onAutoJoinConsumed?.();
  }, [
    user,
    autoJoinNonce,
    initialRoomCode,
    initialJoinRole,
    onAutoJoinConsumed,
    disconnectRoomStream,
  ]);

  // Cleanup active room stream & local state immediately if user signs out
  useEffect(() => {
    if (!user?.uid) {
      disconnectRoomStream();
      if (heartbeatRef.current) {
        window.clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }
      autoReconnectAttemptedRef.current = false;
      if (currentRoomRef.current) {
        setCurrentRoom(null);
        if (onPresenceActivityChange) onPresenceActivityChange('online', null);
      }
    }
  }, [user?.uid, disconnectRoomStream]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      disconnectRoomStream();
      if (heartbeatRef.current) {
        window.clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }
      if (onPresenceActivityChange) onPresenceActivityChange('online', null);
    };
  }, [disconnectRoomStream]);

  // Computed identities & roles
  const myUid = user?.uid || playerProfile.id;
  const hostUid = currentRoom ? currentRoom.hostUid || currentRoom.hostId : '';
  const guestUid = currentRoom ? currentRoom.guestUid || currentRoom.guestId || null : null;

  const myPlayerRecord = currentRoom
    ? currentRoom.players?.[myUid] ||
      Object.values(currentRoom.players || {}).find(
        (p) => p.userId && (p.userId === user?.uid || p.userId === myUid)
      ) ||
      null
    : null;

  const isHost = Boolean(
    currentRoom &&
      (myUid === hostUid ||
        myPlayerRecord?.isHost ||
        (myPlayerRecord?.teamId && myPlayerRecord.teamId === (currentRoom.teams?.[0]?.id || 'team_1')))
  );
  const isGuest = Boolean(
    currentRoom &&
      !isHost &&
      ((guestUid && myUid === guestUid) || (myPlayerRecord && !myPlayerRecord.isHost))
  );
  const myRole: TurnRole | null = isHost ? 'host' : isGuest ? 'guest' : null;
  const isSpectator = Boolean(
    currentRoom && !myRole && currentRoom.spectators?.[myUid]
  );

  const activeTurnRole: TurnRole = useMemo(() => {
    if (!currentRoom) return 'host';
    if (currentRoom.activeTurnRole === 'host' || currentRoom.activeTurnRole === 'guest') {
      return currentRoom.activeTurnRole;
    }
    return (currentRoom.activeTeamIndex || 0) % 2 === 0 ? 'host' : 'guest';
  }, [currentRoom]);

  const isMyTurn = Boolean(myRole && myRole === activeTurnRole);
  const effectiveActiveTurnRole: TurnRole = useMemo(() => {
    const aq = currentRoom?.activeQuestion;
    if (aq?.isTop10 && aq.top10State?.currentTurnRole) {
      return aq.top10State.currentTurnRole;
    }
    return activeTurnRole;
  }, [currentRoom?.activeQuestion, activeTurnRole]);
  const isMyActiveQuestionTurn = Boolean(myRole && myRole === effectiveActiveTurnRole);

  // Calibrate client-to-server clock offset for online rooms on entry, focus, and reconnect
  useEffect(() => {
    if (!currentRoom?.code) return;
    let cancelled = false;
    const syncOffset = async () => {
      const apiMeasured = getLatestRoomClockOffsetMs();
      if (!cancelled && apiMeasured !== null) {
        setClockOffsetMs(apiMeasured);
      }
      const measured = await fetchWalaKalimaServerTimeOffset();
      if (!cancelled && measured !== null) {
        setClockOffsetMs(measured);
      }
    };
    void syncOffset();
    const handleReSync = () => {
      if (document.visibilityState === 'visible') {
        void syncOffset();
      }
    };
    window.addEventListener('focus', handleReSync);
    window.addEventListener('online', handleReSync);
    document.addEventListener('visibilitychange', handleReSync);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleReSync);
      window.removeEventListener('online', handleReSync);
      document.removeEventListener('visibilitychange', handleReSync);
    };
  }, [currentRoom?.code]);

  // Active question timer (clock-offset calibrated against server timestamps)
  useEffect(() => {
    const aq = currentRoom?.activeQuestion;
    const qDuration = normalizeQuestionTimerDuration(
      aq?.timerDuration ?? currentRoom?.timerDuration,
      60
    );
    if (!aq || aq.submissionStatus === 'resolved') {
      prevModalTimeLeftRef.current = qDuration;
      setModalTimeLeft(qDuration);
      return;
    }
    const isAudioQ = inferQuestionMediaType(aq) === 'audio';

    if (isAudioQ && !onlineAudioReady) {
      prevModalTimeLeftRef.current = qDuration;
      setModalTimeLeft(qDuration);
      return;
    }

    const updateTimer = () => {
      const remaining = computeSyncedRemainingSeconds({
        durationSeconds: qDuration,
        openedAt: aq.openedAt,
        expiresAt: aq.expiresAt,
        clockOffsetMs,
        audioWaitMs: isAudioQ ? onlineAudioLoadWaitMs : 0,
      });
      setModalTimeLeft(remaining);
    };

    updateTimer();
    const interval = window.setInterval(updateTimer, 250);
    return () => window.clearInterval(interval);
  }, [
    currentRoom?.activeQuestion,
    currentRoom?.timerDuration,
    clockOffsetMs,
    onlineAudioReady,
    onlineAudioLoadWaitMs,
  ]);

  // Timer tick & auto-timeout close
  useEffect(() => {
    const q = currentRoom?.activeQuestion;
    const isAudioWaiting = Boolean(q) && inferQuestionMediaType(q) === 'audio' && !onlineAudioReady;
    if (!q || q.isWalaKalima || q.submissionStatus === 'resolved' || q.isAnswerRevealed || isAudioWaiting) {
      prevModalTimeLeftRef.current = modalTimeLeft;
      return;
    }

    const qDuration = normalizeQuestionTimerDuration(
      q.timerDuration ?? currentRoom?.timerDuration,
      60
    );
    const liveRemaining = computeSyncedRemainingSeconds({
      durationSeconds: qDuration,
      openedAt: q.openedAt,
      expiresAt: q.expiresAt,
      clockOffsetMs,
      audioWaitMs: inferQuestionMediaType(q) === 'audio' ? onlineAudioLoadWaitMs : 0,
    });

    if (prevModalTimeLeftRef.current > 0 && modalTimeLeft === 0 && liveRemaining === 0) {
      soundFX.playTimeUp();
    } else if (
      prevModalTimeLeftRef.current !== modalTimeLeft &&
      modalTimeLeft > 0 &&
      modalTimeLeft <= 5
    ) {
      soundFX.playTimerTick();
    }
    prevModalTimeLeftRef.current = modalTimeLeft;

    // Auto-resolve on timeout only when calibrated server-synced countdown reaches 0
    if (
      modalTimeLeft === 0 &&
      liveRemaining === 0 &&
      currentRoom?.code &&
      !isSpectator &&
      myRole &&
      !quotaState.paused
    ) {
      const timeoutKey = q.isTop10
        ? `${currentRoom.code}__${q.tileKey}__${q.openedAt}__t10_${q.top10State?.turnCount ?? 0}`
        : `${currentRoom.code}__${q.tileKey}__${q.openedAt}`;
      if (autoTimeoutFiredKeyRef.current !== timeoutKey) {
        const delayMs = isMyActiveQuestionTurn ? 150 : 2000;
        const expectedTurnCount = q.top10State?.turnCount ?? 0;
        const t = window.setTimeout(() => {
          if (autoTimeoutFiredKeyRef.current === timeoutKey || isFirestoreQuotaPaused('online')) return;
          const latestQ = currentRoomRef.current?.activeQuestion;
          if (
            !latestQ ||
            latestQ.tileKey !== q.tileKey ||
            latestQ.openedAt !== q.openedAt ||
            (q.isTop10 && (latestQ.top10State?.turnCount ?? 0) !== expectedTurnCount)
          ) {
            return;
          }
          const verifiedRemaining = computeSyncedRemainingSeconds({
            durationSeconds: normalizeQuestionTimerDuration(
              latestQ.timerDuration ?? currentRoomRef.current?.timerDuration,
              60
            ),
            openedAt: latestQ.openedAt,
            expiresAt: latestQ.expiresAt,
            clockOffsetMs,
            audioWaitMs: inferQuestionMediaType(latestQ) === 'audio' ? onlineAudioLoadWaitMs : 0,
          });
          if (verifiedRemaining > 0) return;

          autoTimeoutFiredKeyRef.current = timeoutKey;
          void timeoutOrSkipOnlineQuestion(currentRoom.code, 'timeout')
            .then((updated) => applyRoomMutationSuccess(updated))
            .catch((err) => {
              if (err?.code === 'room/timer-not-expired') {
                autoTimeoutFiredKeyRef.current = null;
                void fetchWalaKalimaServerTimeOffset().then((offset) => {
                  if (offset !== null) setClockOffsetMs(offset);
                });
                return;
              }
              if (isFirestoreQuotaExceededError(err)) {
                setErrorMsg(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
              }
            });
        }, delayMs);
        return () => window.clearTimeout(t);
      }
    }
  }, [
    modalTimeLeft,
    currentRoom?.activeQuestion,
    currentRoom?.timerDuration,
    currentRoom?.code,
    clockOffsetMs,
    onlineAudioReady,
    onlineAudioLoadWaitMs,
    isMyActiveQuestionTurn,
    isSpectator,
    myRole,
    quotaState.paused,
    applyRoomMutationSuccess,
  ]);

  // Reset question draft & media readiness when active question changes
  useEffect(() => {
    setAnswerDraft('');
    setIsSubmittingAnswer(false);
    setOnlineImageLoadFailed(false);
    setOnlineImageRetryNonce(0);
    setOnlineZoomedImageUrl(null);
    setPeekResolvedQuestion(false);
    const aq = currentRoom?.activeQuestion;
    if (aq && currentRoom?.code && !aq.isWalaKalima) {
      lastOpenedQuestionMetaRef.current.set(`${currentRoom.code}__${aq.tileKey}`, {
        mediaType: inferQuestionMediaType(aq),
        imageUrl: aq.imageUrl || undefined,
      });
    }
    const isAudioQ = inferQuestionMediaType(aq) === 'audio';
    setOnlineAudioReady(!isAudioQ);
    setOnlineAudioLoadWaitMs(0);
    audioLoadingStartedAtRef.current = isAudioQ ? Date.now() : null;
  }, [currentRoom?.code, currentRoom?.activeQuestion?.tileKey, currentRoom?.activeQuestion?.openedAt]);

  // Real-time SFX, answer feedback overlays & client-local resolved-result modal across both clients
  useEffect(() => {
    if (!currentRoom) {
      prevRoomSyncRef.current = null;
      setActiveResultModalTurn(null);
      return;
    }

    const teamScores = (currentRoom.teams || []).map((t) => t.score || 0);
    const totalScore = teamScores.reduce((sum, s) => sum + s, 0);
    const aqTop10 = currentRoom.activeQuestion?.isTop10
      ? currentRoom.activeQuestion.top10State
      : null;
    const top10FeedbackKey = aqTop10?.lastFeedback
      ? `${aqTop10.turnCount}_${aqTop10.lastFeedback.status}_${aqTop10.lastFeedback.timestamp || 0}`
      : null;
    const currentSnapshot = {
      code: currentRoom.code,
      status: currentRoom.status,
      openedAt: currentRoom.activeQuestion?.openedAt || null,
      submissionStatus: currentRoom.activeQuestion?.submissionStatus || null,
      lastResolvedTurnId: currentRoom.lastResolvedTurn?.id || null,
      top10FeedbackKey,
      lastActionAt: currentRoom.lastActionAt || 0,
      totalScore,
      teamScores,
    };

    const prev = prevRoomSyncRef.current;

    if (
      prev &&
      prev.code === currentSnapshot.code &&
      prev.status === currentSnapshot.status &&
      prev.openedAt === currentSnapshot.openedAt &&
      prev.submissionStatus === currentSnapshot.submissionStatus &&
      prev.lastResolvedTurnId === currentSnapshot.lastResolvedTurnId &&
      prev.top10FeedbackKey === currentSnapshot.top10FeedbackKey &&
      prev.lastActionAt === currentSnapshot.lastActionAt &&
      prev.totalScore === currentSnapshot.totalScore &&
      prev.teamScores[0] === teamScores[0] &&
      prev.teamScores[1] === teamScores[1]
    ) {
      return;
    }

    prevRoomSyncRef.current = currentSnapshot;

    // On initial mount / browser refresh / room attach: mark any pre-existing resolved turn as seen
    // so refreshing the browser never re-opens an already-resolved question modal.
    if (!prev || prev.code !== currentSnapshot.code) {
      if (currentRoom.lastResolvedTurn?.id) {
        markResolvedTurnDismissed(currentRoom.code, currentRoom.lastResolvedTurn.id);
      }
      setActiveResultModalTurn(null);
      return;
    }

    const wasPlaying = prev.status === 'playing' || prev.status === 'in_game';
    const isNowPlaying =
      currentSnapshot.status === 'playing' || currentSnapshot.status === 'in_game';
    if (!wasPlaying && isNowPlaying) {
      soundFX.playChallengeStart();
    }

    const wasFinished = prev.status === 'finished' || prev.status === 'completed';
    const isNowFinished =
      currentSnapshot.status === 'finished' || currentSnapshot.status === 'completed';
    if (!wasFinished && isNowFinished) {
      soundFX.playMatchWin();
    }

    if (currentSnapshot.openedAt && currentSnapshot.openedAt !== prev.openedAt) {
      soundFX.playTileOpen();
    }

    if (
      top10FeedbackKey &&
      top10FeedbackKey !== prev.top10FeedbackKey &&
      aqTop10?.lastFeedback &&
      aqTop10.phase !== 'completed'
    ) {
      if (aqTop10.lastFeedback.status === 'correct') {
        soundFX.playCorrect();
      } else if (aqTop10.lastFeedback.status === 'ended') {
        soundFX.playTimeUp();
      } else {
        soundFX.playWrong();
      }
    }

    // If a new active question opened or match stopped playing, dismiss any lingering local result modal
    if (isBlockingActiveQuestion(currentRoom.activeQuestion) || !isNowPlaying) {
      setActiveResultModalTurn((curr) => {
        if (curr?.id) {
          markResolvedTurnDismissed(currentRoom.code, curr.id);
        }
        return null;
      });
    }

    const nextResolvedTurn = currentRoom.lastResolvedTurn;
    const hasNewResolvedTurn = Boolean(
      nextResolvedTurn?.id &&
        nextResolvedTurn.id !== prev.lastResolvedTurnId &&
        !nextResolvedTurn.id.startsWith('evt_wk')
    );
    const hasLegacyResolvedAq =
      prev.submissionStatus !== 'resolved' &&
      currentSnapshot.submissionStatus === 'resolved' &&
      Boolean(currentRoom.activeQuestion);

    if (hasNewResolvedTurn || hasLegacyResolvedAq) {
      const legacyAq = currentRoom.activeQuestion;
      const isCorrect = hasNewResolvedTurn
        ? Boolean(nextResolvedTurn?.isCorrect)
        : Boolean(legacyAq?.isCorrect);
      const earnedPoints = hasNewResolvedTurn
        ? Number(nextResolvedTurn?.earnedPoints || nextResolvedTurn?.points || 0)
        : Number(legacyAq?.earnedPoints || legacyAq?.points || 0);
      const submittedByName = hasNewResolvedTurn
        ? nextResolvedTurn?.actorName || ''
        : legacyAq?.submittedByName || '';
      const correctAnswer = hasNewResolvedTurn
        ? nextResolvedTurn?.correctAnswer || ''
        : legacyAq?.correctAnswer || '';

      if (onlineFeedbackTimerRef.current !== null) {
        window.clearTimeout(onlineFeedbackTimerRef.current);
      }
      if (isCorrect) {
        soundFX.playCorrect();
        setOnlineAnswerFeedback({
          type: 'correct',
          headline: nextResolvedTurn?.isTop10Summary ? 'حُسمت جولة Top 10!' : 'إجابة صحيحة!',
          detail: `${submittedByName} +${earnedPoints} نقطة`,
          eventKey: `${currentSnapshot.code}_${currentSnapshot.lastActionAt}_correct`,
        });
      } else {
        soundFX.playWrong();
        setOnlineAnswerFeedback({
          type: 'wrong',
          headline: 'إجابة خاطئة',
          detail: `الإجابة الصحيحة: ${correctAnswer}`,
          eventKey: `${currentSnapshot.code}_${currentSnapshot.lastActionAt}_wrong`,
        });
      }
      onlineFeedbackTimerRef.current = window.setTimeout(() => {
        setOnlineAnswerFeedback(null);
        onlineFeedbackTimerRef.current = null;
      }, 2100);

      if (
        !currentRoom.activeQuestion &&
        isNowPlaying &&
        nextResolvedTurn &&
        !nextResolvedTurn.isTop10Summary &&
        !isResolvedTurnDismissed(currentRoom.code, nextResolvedTurn.id)
      ) {
        setActiveResultModalTurn(nextResolvedTurn);
      }
    }
  }, [currentRoom]);

  // Toast notifications
  useEffect(() => {
    if (currentRoom?.lastActionMessage) {
      setToastNotification(currentRoom.lastActionMessage);
      const timer = window.setTimeout(() => setToastNotification(null), 4000);
      return () => window.clearTimeout(timer);
    }
  }, [currentRoom?.lastActionAt, currentRoom?.lastActionMessage]);

  // Throttled, visibility-gated & snapshot-aware presence heartbeat (75s, skips if finished, recent room action, or synced lastSeen < 65s)
  useEffect(() => {
    const roomCode = currentRoom?.code;
    const roomStatus = currentRoom?.status;
    const uid = user?.uid;
    const isEnded = roomStatus === 'finished' || roomStatus === 'completed';
    if (!roomCode || !uid || quotaState.paused || isEnded) return;

    const pingIfNeeded = () => {
      if (isFirestoreQuotaPaused('online')) return;
      const latestStatus = currentRoomRef.current?.status;
      if (latestStatus === 'finished' || latestStatus === 'completed') return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      const now = Date.now();
      if (now - lastRoomMutationAtRef.current < 60_000) {
        trackFirestoreOp('online_presence', 'dedup_skip', 1, 'recent_room_mutation');
        return;
      }
      const syncedRoom = currentRoomRef.current;
      const syncedMember =
        syncedRoom?.players?.[myUid] ||
        syncedRoom?.players?.[uid] ||
        syncedRoom?.spectators?.[myUid] ||
        syncedRoom?.spectators?.[uid];
      if (
        syncedMember &&
        syncedMember.connectionStatus === 'online' &&
        now - Number(syncedMember.lastSeen || 0) < 65_000
      ) {
        trackFirestoreOp('online_presence', 'dedup_skip', 1, 'synced_lastSeen_fresh');
        return;
      }
      void updateOnlinePlayerPresence(roomCode, myUid, 'online');
    };

    const interval = window.setInterval(pingIfNeeded, 75_000);
    heartbeatRef.current = interval;
    return () => {
      window.clearInterval(interval);
      if (heartbeatRef.current === interval) {
        heartbeatRef.current = null;
      }
    };
  }, [currentRoom?.code, currentRoom?.status, myUid, user?.uid, quotaState.paused]);

  // Notify parent app of global presence state
  useEffect(() => {
    if (!onPresenceActivityChange) return;
    if (!currentRoom) {
      onPresenceActivityChange('online', null);
      return;
    }
    const isPlayingNow =
      currentRoom.status === 'playing' || currentRoom.status === 'in_game';
    const isEndedNow =
      currentRoom.status === 'finished' || currentRoom.status === 'completed';
    if (isPlayingNow) {
      onPresenceActivityChange('in_match', currentRoom.code);
    } else if (isEndedNow) {
      onPresenceActivityChange('online', null);
      if (user?.uid) {
        flushPendingSeenQuestions(user.uid).catch(() => {});
      }
    } else {
      onPresenceActivityChange('in_lobby', currentRoom.code);
    }
  }, [currentRoom?.code, currentRoom?.status, user?.uid, onPresenceActivityChange]);

  // Record seen questions when question opens
  useEffect(() => {
    const aq = currentRoom?.activeQuestion;
    if (!aq?.questionId || aq.isWalaKalima || !currentRoom?.code || !onRecordQuestionSeen) return;
    const canRecord = shouldRecordQuestionSeenForParticipant({
      userId: user?.uid || null,
      isSpectator,
      trackSpectators: Boolean(questionDedupSettings?.trackSpectators),
    });
    if (!canRecord) return;
    void onRecordQuestionSeen({
      questionId: aq.questionId,
      category: aq.subcategoryName || aq.category || 'عام',
      subcategoryId: aq.subcategoryId || '',
      mode: 'online',
      displayKey: `online_${currentRoom.code}_${aq.tileKey}_${aq.openedAt || aq.questionId}`,
    });
  }, [
    currentRoom?.code,
    currentRoom?.activeQuestion?.questionId,
    currentRoom?.activeQuestion?.isWalaKalima,
    currentRoom?.activeQuestion?.tileKey,
    currentRoom?.activeQuestion?.openedAt,
    currentRoom?.activeQuestion?.subcategoryName,
    currentRoom?.activeQuestion?.subcategoryId,
    currentRoom?.activeQuestion?.category,
    user?.uid,
    isSpectator,
    questionDedupSettings?.trackSpectators,
    onRecordQuestionSeen,
  ]);

  // Question lookup helpers
  const questionsBySlotMap = useMemo(() => {
    const map = new Map<string, TriviaQuestion[]>();
    for (const q of approvedQuestions) {
      if (q.subcategoryId) {
        const idKey = `id:${q.subcategoryId}__${q.points}`;
        if (!map.has(idKey)) map.set(idKey, []);
        map.get(idKey)!.push(q);
      }
      const normCat = normalizeArabicCategoryName(q.category || '');
      if (normCat) {
        const normKey = `norm:${normCat}__${q.points}`;
        if (!map.has(normKey)) map.set(normKey, []);
        map.get(normKey)!.push(q);
      }
    }
    return map;
  }, [approvedQuestions]);

  const findSlotForTile = useCallback(
    (
      subId: string,
      subName: string,
      points: PointValue,
      tileKey: string
    ): SlotSelectionResult => {
      const seenIds = new Set<string>();
      const candidates: TriviaQuestion[] = [];
      const addBucket = (bucket?: TriviaQuestion[]) => {
        if (!bucket) return;
        for (const q of bucket) {
          if (!seenIds.has(q.id)) {
            seenIds.add(q.id);
            candidates.push(q);
          }
        }
      };

      if (subId) {
        addBucket(questionsBySlotMap.get(`id:${subId}__${points}`));
      }
      for (const normKey of getNormalizedCategoryAliasPartners(subName)) {
        addBucket(questionsBySlotMap.get(`norm:${normKey}__${points}`));
      }

      if (candidates.length === 0) {
        for (const q of approvedQuestions) {
          if (
            q.points === points &&
            matchesSubcategoryQuestion(q.category, subName, q.subcategoryId, subId)
          ) {
            candidates.push(q);
          }
        }
      }

      return selectNextQuestionForSlot({
        candidates,
        tileKey,
        currentlyOpenTileKey: currentRoom?.activeQuestion?.tileKey || null,
        roundUsedQuestionIds: currentRoom?.roundUsedQuestionIds || [],
        userSeenQuestionIds: seenQuestionIds || new Set<string>(),
        allowRepeatAfterExhaustion: true,
      });
    },
    [
      questionsBySlotMap,
      approvedQuestions,
      currentRoom?.roundUsedQuestionIds,
      currentRoom?.activeQuestion?.tileKey,
      seenQuestionIds,
    ]
  );

  // Active subcategories filtered cleanly
  const activeSubcategories = useMemo(() => {
    const visibleMainCategoryIds = new Set(
      mainCategories.filter((m) => m.isActive && !m.isDeleted).map((m) => m.id)
    );
    const visibleMainCategoryNames = new Set(
      mainCategories.filter((m) => m.isActive && !m.isDeleted).map((m) => m.name)
    );
    return subcategories.filter(
      (s) =>
        s.isActive &&
        !s.isDeleted &&
        ((s.mainCategoryId && visibleMainCategoryIds.has(s.mainCategoryId)) ||
          visibleMainCategoryNames.has(s.mainCategory))
    );
  }, [subcategories, mainCategories]);

  const comingSoonMainIds = useMemo(
    () => new Set(mainCategories.filter((m) => m.isComingSoon).map((m) => m.id)),
    [mainCategories]
  );
  const comingSoonMainNames = useMemo(
    () => new Set(mainCategories.filter((m) => m.isComingSoon).map((m) => m.name)),
    [mainCategories]
  );

  const isSubComingSoon = (sub: SubcategoryItem) =>
    Boolean(
      sub.isComingSoon ||
        (sub.mainCategoryId && comingSoonMainIds.has(sub.mainCategoryId)) ||
        comingSoonMainNames.has(sub.mainCategory)
    );

  const triggerComingSoonAlert = () => {
    const msg = 'هذه الفئة قادمة قريباً، ترقبوا!';
    setErrorMsg(msg);
    setCategoryBrowserError(msg);
    setToastNotification(msg);
    window.setTimeout(() => {
      setToastNotification((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const playersList = useMemo(
    () => (currentRoom?.players ? Object.values(currentRoom.players) : []),
    [currentRoom?.players]
  );
  const spectatorsList = useMemo(
    () => (currentRoom?.spectators ? Object.values(currentRoom.spectators) : []),
    [currentRoom?.spectators]
  );

  const hostTeam = currentRoom?.teams[0] || {
    id: 'team_1',
    name: currentRoom?.hostName || 'المضيف',
    color: '#14543D',
    score: 0,
  };
  const guestTeam = currentRoom?.teams[1] || {
    id: 'team_2',
    name: currentRoom?.guestName || 'الضيف',
    color: '#F07842',
    score: 0,
  };

  const hostPlayerObj =
    (currentRoom && (currentRoom.players?.[hostUid] || playersList.find((p) => p.teamId === hostTeam.id || p.isHost))) ||
    null;
  const guestPlayerObj =
    (currentRoom &&
      ((guestUid && currentRoom.players?.[guestUid]) ||
        playersList.find((p) => p.teamId === guestTeam.id && !p.isHost))) ||
    null;

  const hostDisplayName = hostPlayerObj?.name || currentRoom?.hostName || hostTeam.name;
  const guestDisplayName = guestPlayerObj?.name || currentRoom?.guestName || 'بانتظار الضيف';

  const isHostOnlineNow = Boolean(
    hostPlayerObj &&
      hostPlayerObj.connectionStatus !== 'offline' &&
      Date.now() - (hostPlayerObj.lastSeen || 0) <= 150000
  );
  const isGuestOnlineNow = Boolean(
    guestPlayerObj &&
      guestPlayerObj.connectionStatus !== 'offline' &&
      Date.now() - (guestPlayerObj.lastSeen || 0) <= 150000
  );

  const serverHostPicks = currentRoom?.teamSubcategoryIds?.[hostTeam.id] || [];
  const serverGuestPicks = currentRoom?.teamSubcategoryIds?.[guestTeam.id] || [];
  const hostPicks = isHost && optimisticMyPicks !== null ? optimisticMyPicks : serverHostPicks;
  const guestPicks = isGuest && optimisticMyPicks !== null ? optimisticMyPicks : serverGuestPicks;
  const hasGuest = Boolean(guestUid || guestPlayerObj || playersList.length >= 2);
  const hostConfirmed = Boolean(currentRoom?.categoryConfirmations?.host);
  const guestConfirmed = Boolean(currentRoom?.categoryConfirmations?.guest);
  const isBothCategoriesConfirmed =
    hasGuest && hostPicks.length === 3 && guestPicks.length === 3 && hostConfirmed && guestConfirmed;

  const resolvedHostUid =
    hostUid && !hostUid.startsWith('player_')
      ? hostUid
      : hostPlayerObj?.userId && !hostPlayerObj.userId.startsWith('player_')
      ? hostPlayerObj.userId
      : null;
  const resolvedGuestUid = hasGuest
    ? guestUid && !guestUid.startsWith('player_')
      ? guestUid
      : guestPlayerObj?.userId && !guestPlayerObj.userId.startsWith('player_')
      ? guestPlayerObj.userId
      : null
    : null;
  const rawOpponentUid =
    !isSpectator && (isHost || isGuest)
      ? isHost
        ? resolvedGuestUid
        : resolvedHostUid
      : null;
  const validOpponentUid =
    rawOpponentUid && rawOpponentUid !== user?.uid && rawOpponentUid !== myUid
      ? rawOpponentUid
      : null;
  const opponentDisplayName = isHost ? guestDisplayName : hostDisplayName;

  const [hostPublicProfile, setHostPublicProfile] = useState<PlayerProfile | null>(null);
  const [guestPublicProfile, setGuestPublicProfile] = useState<PlayerProfile | null>(null);

  useEffect(() => {
    if (!user?.uid || !resolvedHostUid || quotaState.paused) {
      setHostPublicProfile(null);
      return;
    }
    const unsub = subscribeToPlayerProfile(
      resolvedHostUid,
      (prof) => setHostPublicProfile(prof),
      user.uid
    );
    return () => unsub();
  }, [user?.uid, resolvedHostUid, quotaState.paused]);

  useEffect(() => {
    if (!user?.uid || !resolvedGuestUid || quotaState.paused) {
      setGuestPublicProfile(null);
      return;
    }
    const unsub = subscribeToPlayerProfile(
      resolvedGuestUid,
      (prof) => setGuestPublicProfile(prof),
      user.uid
    );
    return () => unsub();
  }, [user?.uid, resolvedGuestUid, quotaState.paused]);

  useEffect(() => {
    if (!user?.uid || !validOpponentUid || quotaState.paused) {
      return;
    }
    const unsubFriends = subscribeToFriendships(user.uid, setFriendships);
    const unsubReqs = subscribeToFriendRequests(user.uid, ({ incoming, outgoing }) => {
      setIncomingFriendRequests(incoming);
      setOutgoingFriendRequests(outgoing);
    });
    const unsubBlocks = subscribeToBlockedUsers(user.uid, setBlockedUsers);
    return () => {
      unsubFriends();
      unsubReqs();
      unsubBlocks();
    };
  }, [user?.uid, validOpponentUid, quotaState.paused]);

  useEffect(() => {
    setOptimisticSentFriendUids([]);
    setOptimisticAcceptedFriendUids([]);
    setIsFriendActionBusy(false);
    setInspectingOpponentOpen(false);
    if (!user?.uid) {
      setFriendships([]);
      setIncomingFriendRequests([]);
      setOutgoingFriendRequests([]);
      setBlockedUsers([]);
    }
  }, [user?.uid, currentRoom?.code]);

  const opponentIncomingRequest = useMemo(
    () =>
      validOpponentUid
        ? incomingFriendRequests.find(
            (r) => r.fromUid === validOpponentUid && r.status === 'pending'
          ) || null
        : null,
    [incomingFriendRequests, validOpponentUid]
  );

  const opponentRelation = useMemo<
    'none' | 'friends' | 'outgoing_pending' | 'incoming_pending' | 'blocked'
  >(() => {
    if (!user?.uid || !validOpponentUid) return 'none';
    if (blockedUsers.some((b) => b.blockedUid === validOpponentUid)) {
      return 'blocked';
    }
    const isAlreadyFriend =
      optimisticAcceptedFriendUids.includes(validOpponentUid) ||
      friendships.some(
        (f) =>
          (f.user1 === user.uid && f.user2 === validOpponentUid) ||
          (f.user2 === user.uid && f.user1 === validOpponentUid)
      );
    if (isAlreadyFriend) return 'friends';
    if (opponentIncomingRequest) return 'incoming_pending';
    const hasOutgoingPending =
      optimisticSentFriendUids.includes(validOpponentUid) ||
      outgoingFriendRequests.some(
        (r) => r.toUid === validOpponentUid && r.status === 'pending'
      );
    if (hasOutgoingPending) return 'outgoing_pending';
    return 'none';
  }, [
    user?.uid,
    validOpponentUid,
    blockedUsers,
    optimisticAcceptedFriendUids,
    friendships,
    opponentIncomingRequest,
    optimisticSentFriendUids,
    outgoingFriendRequests,
  ]);

  const handleSendOpponentFriendRequest = useCallback(async () => {
    if (!validOpponentUid || isFriendActionBusy) return;
    if (!user) {
      onOpenAuthModal?.();
      return;
    }
    const targetUid = validOpponentUid;
    setIsFriendActionBusy(true);
    try {
      await sendFriendRequest(user, {
        uid: targetUid,
        displayName: opponentDisplayName,
      });
      setOptimisticSentFriendUids((prev) =>
        prev.includes(targetUid) ? prev : [...prev, targetUid]
      );
      window.setTimeout(() => {
        setOptimisticSentFriendUids((prev) => prev.filter((id) => id !== targetUid));
      }, 4000);
      showTransientToast(`تم إرسال طلب صداقة إلى ${opponentDisplayName}`);
    } catch (err) {
      showTransientToast(formatSocialErrorMessage(err, 'تعذر إرسال طلب الصداقة.'));
    } finally {
      setIsFriendActionBusy(false);
    }
  }, [
    validOpponentUid,
    isFriendActionBusy,
    user,
    opponentDisplayName,
    onOpenAuthModal,
    showTransientToast,
  ]);

  const handleAcceptOpponentFriendRequest = useCallback(async () => {
    if (!validOpponentUid || !opponentIncomingRequest || isFriendActionBusy) return;
    if (!user) {
      onOpenAuthModal?.();
      return;
    }
    const targetUid = validOpponentUid;
    setIsFriendActionBusy(true);
    try {
      await acceptFriendRequest(user, opponentIncomingRequest);
      setOptimisticAcceptedFriendUids((prev) =>
        prev.includes(targetUid) ? prev : [...prev, targetUid]
      );
      window.setTimeout(() => {
        setOptimisticAcceptedFriendUids((prev) => prev.filter((id) => id !== targetUid));
      }, 4000);
      showTransientToast(`أصبحتما أصدقاء مع ${opponentDisplayName}!`);
    } catch (err) {
      showTransientToast(formatSocialErrorMessage(err, 'تعذر قبول طلب الصداقة.'));
    } finally {
      setIsFriendActionBusy(false);
    }
  }, [
    validOpponentUid,
    opponentIncomingRequest,
    isFriendActionBusy,
    user,
    opponentDisplayName,
    onOpenAuthModal,
    showTransientToast,
  ]);

  const renderOpponentFriendButton = (compact = false) => {
    if (!validOpponentUid || isSpectator || opponentRelation === 'blocked') {
      return null;
    }
    const sizeClasses = compact
      ? 'min-h-[32px] px-2.5 py-1 text-[11px] rounded-lg'
      : 'min-h-[36px] px-3 py-1.5 text-xs rounded-xl';

    if (opponentRelation === 'friends') {
      return (
        <span
          className={`${sizeClasses} font-bold inline-flex items-center gap-1.5 bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 shrink-0`}
        >
          <UserCheck className="w-3.5 h-3.5 shrink-0" />
          <span>أصدقاء</span>
        </span>
      );
    }

    if (opponentRelation === 'outgoing_pending') {
      return (
        <span
          className={`${sizeClasses} font-bold inline-flex items-center gap-1.5 bg-[#F7F8F1] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7] border border-[#E5E8DD] dark:border-[#2B3830] shrink-0`}
        >
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>تم إرسال الطلب</span>
        </span>
      );
    }

    if (opponentRelation === 'incoming_pending') {
      return (
        <button
          type="button"
          disabled={isFriendActionBusy}
          onClick={(e) => {
            e.stopPropagation();
            void handleAcceptOpponentFriendRequest();
          }}
          className={`${sizeClasses} font-bold inline-flex items-center gap-1.5 bg-[#F07842] hover:bg-[#D9632E] text-white transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0 shadow-2xs`}
        >
          <UserCheck className="w-3.5 h-3.5 shrink-0" />
          <span>{isFriendActionBusy ? 'جاري القبول...' : 'قبول الصداقة'}</span>
        </button>
      );
    }

    return (
      <button
        type="button"
        disabled={isFriendActionBusy}
        onClick={(e) => {
          e.stopPropagation();
          void handleSendOpponentFriendRequest();
        }}
        className={`${sizeClasses} font-bold inline-flex items-center gap-1.5 bg-[#EAF2EE] hover:bg-[#14543D] text-[#14543D] hover:text-white dark:bg-[#143326] dark:hover:bg-[#1D4A37] dark:text-[#5CE0A4] dark:hover:text-white border border-[#14543D]/30 dark:border-[#5CE0A4]/35 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0`}
      >
        <UserPlus className="w-3.5 h-3.5 shrink-0" />
        <span>{isFriendActionBusy ? 'جاري الإرسال...' : 'إضافة صديق'}</span>
      </button>
    );
  };

  const renderOpponentProfileButton = (compact = false) => {
    if (!validOpponentUid || isSpectator) return null;
    const sizeClasses = compact
      ? 'min-h-[32px] px-2.5 py-1 text-[11px] rounded-lg'
      : 'min-h-[36px] px-3 py-1.5 text-xs rounded-xl';
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setInspectingOpponentOpen(true);
        }}
        title={`عرض ملف ${opponentDisplayName} وإحصائياته`}
        className={`${sizeClasses} font-bold inline-flex items-center gap-1.5 bg-[#F7F8F1] hover:bg-[#EAF2EE] text-[#1B1F1C] hover:text-[#14543D] dark:bg-[#1E2722] dark:hover:bg-[#143326] dark:text-[#F1F4EE] dark:hover:text-[#5CE0A4] border border-[#E5E8DD] dark:border-[#2B3830] transition-colors cursor-pointer shrink-0`}
      >
        <UserCircle className="w-3.5 h-3.5 text-[#F07842] shrink-0" />
        <span>الملف</span>
      </button>
    );
  };

  const renderOpponentProfileModal = () => (
    <PlayerProfileModal
      isOpen={inspectingOpponentOpen && Boolean(validOpponentUid)}
      onClose={() => setInspectingOpponentOpen(false)}
      targetUid={validOpponentUid}
      initialProfile={
        validOpponentUid
          ? {
              uid: validOpponentUid,
              displayName: opponentDisplayName,
            }
          : null
      }
      currentUser={user}
      relationHint={opponentRelation}
      disableFullPageNavigation
      onSendFriendRequestOverride={handleSendOpponentFriendRequest}
      onAcceptFriendRequestOverride={
        opponentIncomingRequest ? handleAcceptOpponentFriendRequest : undefined
      }
    />
  );

  const filteredSubcategories = useMemo(() => {
    return activeSubcategories.filter((sub) => {
      if (categoryFilterMainId !== 'all') {
        const parentMain = mainCategories.find(
          (m) => m.id === categoryFilterMainId || m.name === categoryFilterMainId
        );
        const matchesMain =
          (sub.mainCategoryId && sub.mainCategoryId === categoryFilterMainId) ||
          (parentMain && sub.mainCategory === parentMain.name);
        if (!matchesMain) return false;
      }
      if (categorySearchQuery.trim()) {
        const q = categorySearchQuery.trim().toLowerCase();
        const matchesName = (sub.name || '').toLowerCase().includes(q);
        const matchesMain = (sub.mainCategory || '').toLowerCase().includes(q);
        if (!matchesName && !matchesMain) return false;
      }
      return true;
    });
  }, [activeSubcategories, categoryFilterMainId, categorySearchQuery, mainCategories]);

  const filteredComingSoonMainCards = useMemo(() => {
    const q = categorySearchQuery.trim().toLowerCase();
    return mainCategories.filter((m) => {
      if (!m.isActive || m.isDeleted || !m.isComingSoon) return false;
      const hasSubs = activeSubcategories.some(
        (s) => s.mainCategoryId === m.id || s.mainCategory === m.name
      );
      if (hasSubs) return false;
      if (
        categoryFilterMainId !== 'all' &&
        categoryFilterMainId !== m.id &&
        categoryFilterMainId !== m.name
      ) {
        return false;
      }
      if (q) {
        const matchesName = m.name.toLowerCase().includes(q);
        const matchesDesc = (m.description || m.tagline || '').toLowerCase().includes(q);
        if (!matchesName && !matchesDesc) return false;
      }
      return true;
    });
  }, [mainCategories, activeSubcategories, categoryFilterMainId, categorySearchQuery]);

  const onlineBoardColumns = useMemo(() => {
    if (!currentRoom || !currentRoom.selectedSubcategoryIds) return [];
    return currentRoom.selectedSubcategoryIds.map((subId) => {
      const subObj =
        subcategories.find((s) => s.id === subId) ||
        subcategories.find((s) => s.name === subId);
      const parentMain =
        mainCategories.find(
          (m) =>
            (subObj?.mainCategoryId && m.id === subObj.mainCategoryId) ||
            m.name === subObj?.mainCategory
        ) || mainCategories[0];

      const isHostPick = (currentRoom.teamSubcategoryIds?.[hostTeam.id] || []).includes(subId);
      const ownerName = isHostPick ? hostDisplayName : guestDisplayName;
      const ownerColor = isHostPick ? hostTeam.color : guestTeam.color;

      return {
        subId: subObj?.id || subId,
        subName: subObj?.name || 'تصنيف',
        ownerLabel: isHostPick ? `المضيف: ${ownerName}` : `الضيف: ${ownerName}`,
        ownerColor,
        mainCategoryName: parentMain?.name || '',
        accentColor: parentMain?.accentColor || '#14543D',
        bgTint: parentMain?.bgTint || '#EAF2EE',
        borderTint: parentMain?.borderTint || '#14543D',
        iconName: parentMain?.iconName || 'compass',
      };
    });
  }, [currentRoom, subcategories, mainCategories, hostTeam, guestTeam, hostDisplayName, guestDisplayName]);

  const totalPlayableTiles = onlineBoardColumns.length * 5;
  const recentEvents: RoomEventEntry[] = useMemo(() => {
    const list = currentRoom?.eventLog || [];
    return [...list].reverse();
  }, [currentRoom?.eventLog]);

  // Action Handlers
  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setErrorMsg(null);
    setCategoryBrowserError(null);

    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      setErrorMsg('يتطلب اللعب عن بُعد اتصالاً نشطاً بالإنترنت لإنشاء غرفة.');
      return;
    }

    const rawCandidate = playerNameInput.trim()
      ? playerNameInput
      : user?.displayName || user?.email?.split('@')[0] || '';
    const nameCheck = validatePlayerDisplayName(rawCandidate);
    if (!nameCheck.valid) {
      setErrorMsg(nameCheck.error || 'يرجى إدخال اسم صالح لإنشاء الغرفة.');
      return;
    }
    const name = nameCheck.normalized;
    if (playerNameInput !== name) {
      setPlayerNameInput(name);
    }

    setLoading(true);
    savePlayerName(name);

    try {
      const newRoom = await createOnlineRoom({
        hostName: name,
        user,
        teamCount: 2,
        timerDuration,
        visibility: roomVisibility,
        customTeams: [
          { name, color: customTeams[0]?.color || '#14543D' },
          { name: customTeams[1]?.name || 'الضيف', color: customTeams[1]?.color || '#F07842' },
        ],
      });
      setPlayerProfile(getOrCreatePlayerProfile(user, name));
      applyRoomMutationSuccess(newRoom);
      connectToRoomStream(newRoom.code);
    } catch (err: any) {
      handleRoomActionError(err, 'فشل إنشاء الغرفة. يرجى المحاولة مجدداً.');
    } finally {
      setLoading(false);
    }
  };

  const loadPublicRoomsList = useCallback(
    async (opts?: { force?: boolean; bypassQuotaCooldown?: boolean }) => {
      if (!user || !isOnline) return;
      if (!opts?.bypassQuotaCooldown && isFirestoreQuotaPaused('online')) {
        setPublicRoomsError(null);
        return;
      }
      const now = Date.now();
      if (!opts?.bypassQuotaCooldown) {
        if (opts?.force && publicLastRefreshedAt > 0 && now - publicLastRefreshedAt < 3_000) {
          return;
        }
        if (!opts?.force && publicLastRefreshedAt > 0 && now - publicLastRefreshedAt < 15_000) {
          return;
        }
      }
      setPublicRoomsLoading(true);
      setPublicRoomsError(null);
      try {
        const list = await fetchPublicOnlineRooms(user, {
          bypassQuotaCooldown: Boolean(opts?.bypassQuotaCooldown),
        });
        setPublicRooms(list);
        setPublicLastRefreshedAt(Date.now());
      } catch (err: any) {
        if (isFirestoreQuotaExceededError(err)) {
          setPublicRoomsError(null);
        } else {
          setPublicRoomsError(err?.message || 'تعذر تحميل الغرف العامة حالياً.');
        }
      } finally {
        setPublicRoomsLoading(false);
      }
    },
    [user, isOnline, publicLastRefreshedAt]
  );

  loadPublicRoomsListRef.current = loadPublicRoomsList;

  useEffect(() => {
    if (quotaState.paused) {
      skipNextAutoPublicLoadRef.current = false;
      setPublicRoomsError(null);
      return;
    }
    if (!currentRoom && entryMode === 'browse' && user && isOnline) {
      if (skipNextAutoPublicLoadRef.current) {
        skipNextAutoPublicLoadRef.current = false;
        return;
      }
      void loadPublicRoomsList();
    }
  }, [currentRoom, entryMode, user, isOnline, quotaState.paused, loadPublicRoomsList]);

  const handleJoinPublicListing = async (
    listing: PublicRoomListing,
    role: 'player' | 'spectator'
  ) => {
    if (loading || joiningPublicCode) return;
    setErrorMsg(null);
    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      setErrorMsg('يتطلب اللعب عن بُعد اتصالاً نشطاً بالإنترنت للانضمام إلى غرفة.');
      return;
    }

    const rawCandidate = playerNameInput.trim()
      ? playerNameInput
      : user?.displayName || user?.email?.split('@')[0] || '';
    const nameCheck = validatePlayerDisplayName(rawCandidate);
    if (!nameCheck.valid) {
      setErrorMsg(nameCheck.error || 'يرجى إدخال اسم عرض صالح قبل الانضمام.');
      return;
    }
    const name = nameCheck.normalized;
    if (playerNameInput !== name) {
      setPlayerNameInput(name);
    }

    setJoiningPublicCode(listing.code);
    setLoading(true);
    savePlayerName(name);
    try {
      if (role === 'spectator') {
        const { room } = await joinOnlineRoomAsSpectator({
          code: listing.code,
          spectatorName: name,
          user,
          source: 'public_browser',
        });
        setPlayerProfile(getOrCreatePlayerProfile(user, name));
        setPendingPublicJoin(null);
        applyRoomMutationSuccess(room);
        connectToRoomStream(room.code);
      } else {
        const { room } = await joinOnlineRoom({
          code: listing.code,
          playerName: name,
          user,
          source: 'public_browser',
        });
        setPlayerProfile(getOrCreatePlayerProfile(user, name));
        setPendingPublicJoin(null);
        applyRoomMutationSuccess(room);
        connectToRoomStream(room.code);
      }
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر الانضمام إلى الغرفة العامة.');
      if (!isFirestoreQuotaExceededError(err) && !isFirestoreQuotaPaused('online')) {
        void loadPublicRoomsList({ force: true });
      }
    } finally {
      setJoiningPublicCode(null);
      setLoading(false);
    }
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setErrorMsg(null);
    setCategoryBrowserError(null);

    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      setErrorMsg('يتطلب اللعب عن بُعد اتصالاً نشطاً بالإنترنت للانضمام إلى غرفة.');
      return;
    }

    const rawCandidate = playerNameInput.trim()
      ? playerNameInput
      : user?.displayName || user?.email?.split('@')[0] || '';
    const nameCheck = validatePlayerDisplayName(rawCandidate);
    if (!nameCheck.valid) {
      setErrorMsg(nameCheck.error || 'يرجى إدخال اسم عرض صالح.');
      return;
    }
    const name = nameCheck.normalized;
    if (playerNameInput !== name) {
      setPlayerNameInput(name);
    }
    const code = roomCodeInput.trim().toUpperCase();
    if (!code || code.length < 5) {
      setErrorMsg('يرجى إدخال رمز غرفة صحيح مكون من 6 خانات.');
      return;
    }

    setLoading(true);
    savePlayerName(name);

    try {
      const joinSource = invitePreviewCode === code ? 'invite' : 'manual';
      if (joinRole === 'spectator') {
        const { room } = await joinOnlineRoomAsSpectator({
          code,
          spectatorName: name,
          user,
          source: joinSource,
        });
        setPlayerProfile(getOrCreatePlayerProfile(user, name));
        setInvitePreviewCode(null);
        applyRoomMutationSuccess(room);
        connectToRoomStream(room.code);
      } else {
        const { room } = await joinOnlineRoom({
          code,
          playerName: name,
          user,
          source: joinSource,
        });
        setPlayerProfile(getOrCreatePlayerProfile(user, name));
        setInvitePreviewCode(null);
        applyRoomMutationSuccess(room);
        connectToRoomStream(room.code);
      }
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر الانضمام إلى الغرفة.');
    } finally {
      setLoading(false);
    }
  };

  const handleLeaveRoom = async () => {
    if (!currentRoom) return;
    setIsLeavingRoom(true);
    if (user?.uid) {
      flushPendingSeenQuestions(user.uid).catch(() => {});
    }
    try {
      disconnectRoomStream();
      await leaveOnlineRoom(currentRoom.code, myUid);
    } catch {
      clearActiveOnlineRoomCode();
    } finally {
      setIsLeavingRoom(false);
      setConfirmRoomAction(null);
      setCurrentRoom(null);
      if (onPresenceActivityChange) onPresenceActivityChange('online', null);
    }
  };

  const renderExitConfirmModal = () => {
    const isSpectatorView = isSpectator;
    const isFinish = confirmRoomAction === 'finish';
    const isLeaveMatch = confirmRoomAction === 'leave_match';
    const title = isFinish
      ? 'إنهاء اللعبة'
      : isLeaveMatch
      ? isSpectatorView
        ? 'مغادرة المشاهدة'
        : 'إنهاء اللعبة'
      : isSpectatorView
      ? 'مغادرة المشاهدة'
      : 'مغادرة الغرفة';
    const message = isFinish
      ? 'هل أنت متأكد من إنهاء هذه اللعبة؟'
      : isLeaveMatch
      ? isSpectatorView
        ? 'هل أنت متأكد من مغادرة مشاهدة هذه اللعبة؟'
        : 'هل أنت متأكد من الخروج من هذه اللعبة؟'
      : isSpectatorView
      ? 'هل أنت متأكد من مغادرة مشاهدة هذه الغرفة؟'
      : 'هل أنت متأكد من مغادرة الغرفة؟';
    const confirmLabel = isFinish
      ? 'إنهاء'
      : isLeaveMatch
      ? isSpectatorView
        ? 'مغادرة'
        : 'خروج'
      : 'مغادرة';

    return (
      <EndGameConfirmModal
        isOpen={confirmRoomAction !== null}
        onClose={() => {
          if (!isFinishingGame && !isLeavingRoom) setConfirmRoomAction(null);
        }}
        title={title}
        message={message}
        confirmLabel={confirmLabel}
        cancelLabel="إلغاء"
        loading={isFinish ? isFinishingGame : isLeavingRoom}
        onConfirm={() => {
          if (!currentRoom) return;
          if (isFinish) {
            if (isFinishingGame) return;
            setIsFinishingGame(true);
            setErrorMsg(null);
            void hostFinishGame(currentRoom.code)
              .then((updated) => {
                setConfirmRoomAction(null);
                applyRoomMutationSuccess(updated);
              })
              .catch((e) => {
                setConfirmRoomAction(null);
                handleRoomActionError(e, 'تعذر إنهاء المباراة.');
              })
              .finally(() => setIsFinishingGame(false));
          } else {
            void handleLeaveRoom();
          }
        }}
      />
    );
  };

  const handleCopyCode = () => {
    if (!currentRoom) return;
    navigator.clipboard.writeText(currentRoom.code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleShareInviteLink = () => {
    if (!currentRoom) return;
    const shareUrl = `${window.location.origin}?room=${currentRoom.code}`;
    navigator.clipboard.writeText(shareUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleToggleCategoryPick = (subcategoryId: string) => {
    if (!currentRoom || !myRole) {
      const msg = 'تعذر تحديد دورك في الغرفة حالياً. يرجى تحديث الصفحة أو إعادة الدخول للغرفة.';
      setCategoryBrowserError(msg);
      setErrorMsg(msg);
      return;
    }

    const matchedSub = activeSubcategories.find((s) => s.id === subcategoryId);
    const matchedMain = mainCategories.find(
      (m) => m.id === subcategoryId || m.name === subcategoryId
    );
    if ((matchedSub && isSubComingSoon(matchedSub)) || matchedMain?.isComingSoon) {
      triggerComingSoonAlert();
      return;
    }

    const isRoleConfirmed =
      myRole === 'host'
        ? Boolean(currentRoom.categoryConfirmations?.host)
        : Boolean(currentRoom.categoryConfirmations?.guest);
    if (isRoleConfirmed) {
      const msg = 'أكّدت فئاتك الثلاث بالفعل. اضغط «تعديل اختياراتي» في بطاقتك أولاً لتغيير الاختيار.';
      setCategoryBrowserError(msg);
      showTransientToast(msg);
      return;
    }

    const opponentPicks = myRole === 'host' ? serverGuestPicks : serverHostPicks;
    if (opponentPicks.includes(subcategoryId)) {
      const msg = 'هذه الفئة اختارها خصمك بالفعل! يرجى اختيار فئة أخرى.';
      setCategoryBrowserError(msg);
      showTransientToast(msg);
      return;
    }

    const serverMyPicks = myRole === 'host' ? serverHostPicks : serverGuestPicks;
    const basePicks = optimisticPicksRef.current ?? serverMyPicks;
    const isAlreadyPicked = basePicks.includes(subcategoryId);

    if (!isAlreadyPicked && basePicks.length >= 3) {
      const msg = 'اخترت 3 فئات بالفعل! اضغط على إحدى فئاتك المحددة لإلغائها ثم اختر فئة أخرى.';
      setCategoryBrowserError(msg);
      showTransientToast(msg);
      return;
    }

    const nextOptimistic = isAlreadyPicked
      ? basePicks.filter((id) => id !== subcategoryId)
      : [...basePicks, subcategoryId];

    optimisticPicksRef.current = nextOptimistic;
    setOptimisticMyPicks(nextOptimistic);
    setCategoryBrowserError(null);
    setErrorMsg(null);
    setIsTogglingSubId(subcategoryId);

    const targetRoomCode = currentRoom.code;
    const opGeneration = categoryQueueGenerationRef.current;
    pendingCategoryOpsRef.current += 1;

    categoryQueueRef.current = categoryQueueRef.current
      .catch(() => {})
      .then(async () => {
        try {
          if (opGeneration !== categoryQueueGenerationRef.current) {
            return;
          }
          const updated = await toggleOnlineSubcategoryPick(
            targetRoomCode,
            subcategoryId,
            user,
            myRole
          );
          if (opGeneration !== categoryQueueGenerationRef.current) {
            return;
          }
          pendingCategoryOpsRef.current = Math.max(0, pendingCategoryOpsRef.current - 1);
          applyRoomMutationSuccess(updated);
          if (pendingCategoryOpsRef.current === 0) {
            optimisticPicksRef.current = null;
            setOptimisticMyPicks(null);
          }
        } catch (err: any) {
          categoryQueueGenerationRef.current += 1;
          pendingCategoryOpsRef.current = 0;
          optimisticPicksRef.current = null;
          setOptimisticMyPicks(null);
          const friendly = isFirestoreQuotaExceededError(err)
            ? FIRESTORE_QUOTA_EXCEEDED_MESSAGE
            : err?.message || 'حدث خطأ أثناء تعديل اختيار الفئة.';
          setCategoryBrowserError(friendly);
          handleRoomActionError(err, 'حدث خطأ أثناء تعديل اختيار الفئة.');
          showTransientToast(friendly);
        } finally {
          setIsTogglingSubId((curr) => (curr === subcategoryId ? null : curr));
        }
      });
  };

  const handleConfirmMyCategories = async (confirmed: boolean) => {
    if (!currentRoom || !myRole || isConfirmingBusy) return;
    setErrorMsg(null);
    setCategoryBrowserError(null);
    setIsConfirmingBusy(true);
    try {
      if (pendingCategoryOpsRef.current > 0) {
        await categoryQueueRef.current.catch(() => {});
      }
      const updated = await confirmOnlineCategories(
        currentRoom.code,
        confirmed,
        user,
        myRole
      );
      optimisticPicksRef.current = null;
      setOptimisticMyPicks(null);
      applyRoomMutationSuccess(updated);
    } catch (err: any) {
      const friendly = isFirestoreQuotaExceededError(err)
        ? FIRESTORE_QUOTA_EXCEEDED_MESSAGE
        : err?.message || 'تعذر تحديث تأكيد الفئات.';
      setCategoryBrowserError(friendly);
      handleRoomActionError(err, 'تعذر تحديث تأكيد الفئات.');
    } finally {
      setIsConfirmingBusy(false);
    }
  };

  const handleHostStartGameClick = async () => {
    if (!currentRoom || !isHost || loading) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const updated = await hostStartGame(currentRoom.code);
      applyRoomMutationSuccess(updated);
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر بدء المباراة.');
    } finally {
      setLoading(false);
    }
  };

  const handleTurnTileClick = async (
    subId: string,
    subName: string,
    points: PointValue,
    tileKey: string
  ) => {
    if (!currentRoom || !isMyTurn || isBlockingActiveQuestion(currentRoom.activeQuestion)) return;
    if ((currentRoom.usedTileKeys || []).includes(tileKey)) return;

    const colMeta = onlineBoardColumns.find((c) => c.subId === subId);
    const subMeta = subcategories.find((s) => s.id === subId);
    if (
      isWalaKalimaCategory({
        subcategoryId: subId,
        subcategoryName: subName,
        mainCategoryId: subMeta?.mainCategoryId,
        mainCategoryName: colMeta?.mainCategoryName || subMeta?.mainCategory,
      })
    ) {
      setErrorMsg(null);
      setActiveOnlineWkTile({ subId, subName, points, tileKey });
      return;
    }

    const slot = findSlotForTile(subId, subName, points, tileKey);
    const matchedQ = slot.question;
    if (!matchedQ) {
      const msg = slot.isExhausted
        ? `خلصت الأسئلة الجديدة في هذي الفئة (${subName} - ${points} نقطة).`
        : 'لا يتوفر سؤال مخصص لهذه الخانة حالياً.';
      setErrorMsg(msg);
      return;
    }

    setErrorMsg(null);
    try {
      const updated = await selectOnlineQuestion({
        code: currentRoom.code,
        tileKey,
        questionId: matchedQ.id,
        subcategoryName: subName,
      });
      applyRoomMutationSuccess(updated);
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر فتح السؤال.');
    }
  };

  const handleSubmitPlayerAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentRoom || !isMyTurn || !currentRoom.activeQuestion || isSubmittingAnswer) {
      return;
    }
    const trimmed = answerDraft.trim();
    if (!trimmed) {
      setErrorMsg('يرجى كتابة إجابتك أولاً.');
      return;
    }

    setErrorMsg(null);
    setIsSubmittingAnswer(true);
    try {
      const updated = await submitOnlineAnswer({
        code: currentRoom.code,
        answer: trimmed,
      });
      applyRoomMutationSuccess(updated);
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر إرسال الإجابة.');
    } finally {
      setIsSubmittingAnswer(false);
    }
  };

  const handleUseOnlineLifelineAction = async (lifeline: LifelineDefinition) => {
    if (!currentRoom || !isMyTurn || !currentRoom.activeQuestion || isUsingLifeline) {
      return;
    }
    setErrorMsg(null);
    setIsUsingLifeline(true);
    try {
      const updated = await useOnlineLifeline({
        code: currentRoom.code,
        lifelineId: lifeline.id,
      });
      applyRoomMutationSuccess(updated);
      soundFX.playTileOpen();
      if (lifeline.effectType === 'shield') {
        const skipped = await timeoutOrSkipOnlineQuestion(currentRoom.code, 'skip');
        applyRoomMutationSuccess(skipped);
      }
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر تفعيل المساعدة التكتيكية.');
    } finally {
      setIsUsingLifeline(false);
    }
  };

  const handleSelectMyOnlineLifelines = async (nextIds: string[]) => {
    if (!currentRoom || !myRole || isSavingLifelinePicks) return;
    setErrorMsg(null);
    setIsSavingLifelinePicks(true);
    try {
      const updated = await selectOnlineTeamLifelines({
        code: currentRoom.code,
        lifelineIds: Array.from(new Set(nextIds)).slice(0, MAX_LIFELINES_PER_TEAM),
      });
      applyRoomMutationSuccess(updated);
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر حفظ اختيارات المساعدات.');
    } finally {
      setIsSavingLifelinePicks(false);
    }
  };

  const handleSkipCurrentQuestion = async () => {
    if (!currentRoom || !isMyTurn || !currentRoom.activeQuestion || isSubmittingAnswer) {
      return;
    }
    setErrorMsg(null);
    setIsSubmittingAnswer(true);
    try {
      const updated = await timeoutOrSkipOnlineQuestion(currentRoom.code);
      applyRoomMutationSuccess(updated);
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر تخطي السؤال.');
    } finally {
      setIsSubmittingAnswer(false);
    }
  };

  const handleDismissResult = () => {
    if (!currentRoom) return;
    if (activeResultModalTurn?.id) {
      markResolvedTurnDismissed(currentRoom.code, activeResultModalTurn.id);
    }
    if (currentRoom.lastResolvedTurn?.id) {
      markResolvedTurnDismissed(currentRoom.code, currentRoom.lastResolvedTurn.id);
    }
    const aq = currentRoom.activeQuestion;
    if (aq && !isBlockingActiveQuestion(aq)) {
      const legacyKey = `${currentRoom.code}__${aq.tileKey}__${aq.openedAt}`;
      setDismissedLegacyKeys((prev) => (prev.includes(legacyKey) ? prev : [...prev, legacyKey]));
    }
    setActiveResultModalTurn(null);
  };

  const handleTop10SubmitOnline = async (guess: string) => {
    if (!currentRoom || !isMyActiveQuestionTurn || !currentRoom.activeQuestion?.isTop10 || isSubmittingAnswer) {
      return;
    }
    const trimmed = guess.trim();
    if (!trimmed) return;
    setErrorMsg(null);
    setIsSubmittingAnswer(true);
    try {
      const updated = await submitOnlineAnswer({
        code: currentRoom.code,
        answer: trimmed,
      });
      applyRoomMutationSuccess(updated);
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر إرسال الإجابة في جولة Top 10.');
    } finally {
      setIsSubmittingAnswer(false);
    }
  };

  const handleTop10SkipOnline = async () => {
    if (!currentRoom || !isMyActiveQuestionTurn || !currentRoom.activeQuestion?.isTop10 || isSubmittingAnswer) {
      return;
    }
    setErrorMsg(null);
    setIsSubmittingAnswer(true);
    try {
      const updated = await timeoutOrSkipOnlineQuestion(currentRoom.code, 'skip');
      applyRoomMutationSuccess(updated);
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر تخطي الدور.');
    } finally {
      setIsSubmittingAnswer(false);
    }
  };

  const handleEndTop10EarlyOnline = async () => {
    if (
      !currentRoom ||
      isSpectator ||
      !myRole ||
      !currentRoom.activeQuestion?.isTop10 ||
      currentRoom.activeQuestion.top10State?.phase !== 'playing' ||
      isSubmittingAnswer
    ) {
      return;
    }
    setErrorMsg(null);
    setIsSubmittingAnswer(true);
    try {
      const updated = await endTop10OnlineQuestion(currentRoom.code);
      applyRoomMutationSuccess(updated);
    } catch (err: any) {
      if (err?.code === 'room/already-answered') {
        try {
          const latest = await fetchOnlineRoom(currentRoom.code);
          if (latest) applyRoomMutationSuccess(latest);
        } catch {
          // active snapshot listener will sync state
        }
      } else {
        handleRoomActionError(err, 'تعذر إنهاء سؤال Top 10.');
      }
    } finally {
      setIsSubmittingAnswer(false);
    }
  };

  const handleTop10DismissOnline = async () => {
    if (!currentRoom || isSpectator || isSubmittingAnswer) return;
    if (currentRoom.lastResolvedTurn?.id) {
      markResolvedTurnDismissed(currentRoom.code, currentRoom.lastResolvedTurn.id);
    }
    setErrorMsg(null);
    setIsSubmittingAnswer(true);
    try {
      const updated = await dismissResolvedOnlineQuestion(currentRoom.code);
      applyRoomMutationSuccess(updated);
    } catch (err: any) {
      handleRoomActionError(err, 'تعذر متابعة اللوحة.');
    } finally {
      setIsSubmittingAnswer(false);
    }
  };

  // Persist active online room code cleanly in an effect instead of render body
  useEffect(() => {
    if (currentRoom?.code && currentRoom.status !== 'finished') {
      saveActiveOnlineRoomCode(
        currentRoom.code,
        isSpectator ? 'spectator' : 'player',
        myUid
      );
    }
  }, [currentRoom?.code, currentRoom?.status, isSpectator, myUid]);

  const renderQuotaBanner = () => {
    if (!quotaState.paused) return null;
    return (
      <AlertBanner tone="error">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 text-right">
            <div className="font-bold text-xs sm:text-sm">
              تم تجاوز حصة قاعدة البيانات مؤقتاً (Quota Exceeded)
            </div>
            <p className="text-[11px] sm:text-xs opacity-90 leading-relaxed">
              تم إيقاف المزامنة والطلبات المتكررة تلقائياً لحماية الحصة. يرجى الانتظار قليلاً ثم المحاولة مجدداً. تتجدد الحصة المجانية (Spark) تلقائياً في اليوم التالي، كما يمكنك اللعب المحلي بدون إنترنت أو ترقية الخطة في Firebase.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] font-bold">
              <a
                href="https://console.firebase.google.com/project/nezal-4ea44/firestore/databases/(default)/data?openUpgradeDialog=true"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:opacity-80"
              >
                ترقية قاعدة البيانات في Firebase Console
              </a>
              <a
                href="https://firebase.google.com/pricing#cloud-firestore"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:opacity-80"
              >
                تفاصيل حصص Spark / Blaze
              </a>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleManualQuotaRetry()}
            disabled={isRetryingQuota}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white text-xs font-bold shrink-0 cursor-pointer flex items-center justify-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRetryingQuota ? 'animate-spin' : ''}`} />
            <span>{isRetryingQuota ? 'جاري التحقق...' : 'إعادة المحاولة الآن'}</span>
          </button>
        </div>
      </AlertBanner>
    );
  };

  // Mandatory Login Gate
  if (!user) {
    return (
      <div className="max-w-[700px] mx-auto px-3 sm:px-4 py-10 md:py-16 text-center space-y-5 sm:space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/25 text-[#F07842] flex items-center justify-center mx-auto shadow-2xs">
          <Radio className="w-8 h-8 text-[#F07842]" />
        </div>
        <div className="space-y-2.5">
          <StatusBadge tone="green">تسجيل الدخول إلزامي</StatusBadge>
          <h1 className="font-display text-xl sm:text-2xl md:text-3xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            اللعب عن بُعد يتطلب تسجيل الدخول واتصالاً بالإنترنت
          </h1>
          <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7] max-w-md mx-auto leading-relaxed">
            لإنشاء غرفة أو الانضمام لمنافسة مباشرة مع خصمك من جهازين مختلفين، يرجى تسجيل الدخول إلى حسابك.
          </p>
        </div>
        <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
          {isOnline && (
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="min-h-[48px] px-8 py-3.5 rounded-xl bg-[#14543D] text-[#FFFFFF] text-sm font-bold hover:bg-[#0E3F2D] cursor-pointer shadow-sm transition-colors flex items-center justify-center"
            >
              تسجيل الدخول / إنشاء حساب
            </button>
          )}
          <button
            type="button"
            onClick={onNavigateHome}
            className="min-h-[48px] px-6 py-3.5 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] text-sm font-bold hover:bg-[#F7F8F1] dark:hover:bg-[#232D27] cursor-pointer transition-colors flex items-center justify-center"
          >
            العودة للرئيسية
          </button>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------
  // 1. ENTRY SCREEN (Create or Join Host-vs-Guest Duel Room)
  // -------------------------------------------------------------
  if (!currentRoom) {
    return (
      <div className="max-w-[1000px] mx-auto px-3 sm:px-4 py-5 md:py-12 space-y-6 md:space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-4 sm:pb-5">
          <div className="space-y-1.5">
            <StatusBadge tone="green">
              <Radio className="w-3.5 h-3.5 text-[#F07842]" />
              <span>منافسة ثنائية مباشرة • المضيف ضد الضيف</span>
            </StatusBadge>
            <h1 className="font-display text-xl sm:text-2xl md:text-3xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              تحدّوا بعض أونلاين بالدور من أجهزتكم!
            </h1>
          </div>
          <button
            type="button"
            onClick={onNavigateHome}
            className="self-start sm:self-auto min-h-[44px] px-4 py-2 text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl hover:bg-[#F7F8F1] dark:hover:bg-[#232D27] transition-colors cursor-pointer"
          >
            العودة للرئيسية
          </button>
        </div>

        {isReconnecting && (
          <AlertBanner tone="info">
            <div className="flex items-center gap-2 text-xs font-bold">
              <span className="w-4 h-4 border-2 border-[#14543D] dark:border-[#5CE0A4]/50 border-t-transparent rounded-full animate-spin" />
              <span>جاري استعادة جلستك النشطة في الغرفة...</span>
            </div>
          </AlertBanner>
        )}

        {renderQuotaBanner()}

        {!isOnline && (
          <AlertBanner tone="warning">
            يتطلب اللعب عن بُعد اتصالاً بالإنترنت للمزامنة المباشرة بين اللاعبين.
          </AlertBanner>
        )}

        {errorMsg && !quotaState.paused && (
          <AlertBanner tone="error" onDismiss={() => setErrorMsg(null)}>
            {errorMsg}
          </AlertBanner>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-2xl mx-auto p-1.5 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl shadow-2xs">
          <button
            type="button"
            onClick={() => {
              setEntryMode('create');
              setErrorMsg(null);
              setPublicRoomsError(null);
            }}
            className={`min-h-[44px] py-2.5 px-4 rounded-xl text-sm font-bold transition-colors cursor-pointer flex items-center justify-center gap-2 ${
              entryMode === 'create'
                ? 'bg-[#14543D] text-[#FFFFFF] shadow-xs'
                : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] hover:bg-[#F7F8F1] dark:hover:bg-[#232D27]'
            }`}
          >
            <Crown className="w-4 h-4" />
            <span>إنشاء غرفة جديدة</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEntryMode('join');
              setErrorMsg(null);
              setPublicRoomsError(null);
            }}
            className={`min-h-[44px] py-2.5 px-4 rounded-xl text-sm font-bold transition-colors cursor-pointer flex items-center justify-center gap-2 ${
              entryMode === 'join'
                ? 'bg-[#14543D] text-[#FFFFFF] shadow-xs'
                : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] hover:bg-[#F7F8F1] dark:hover:bg-[#232D27]'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>الانضمام برمز</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEntryMode('browse');
              setErrorMsg(null);
              setPublicRoomsError(null);
            }}
            className={`min-h-[44px] py-2.5 px-4 rounded-xl text-sm font-bold transition-colors cursor-pointer flex items-center justify-center gap-2 ${
              entryMode === 'browse'
                ? 'bg-[#14543D] text-[#FFFFFF] shadow-xs'
                : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] hover:bg-[#F7F8F1] dark:hover:bg-[#232D27]'
            }`}
          >
            <Globe className="w-4 h-4" />
            <span>الغرف العامة</span>
          </button>
        </div>

        {entryMode === 'create' && (
          <form
            onSubmit={handleCreateRoom}
            className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-4 sm:p-6 md:p-10 max-w-xl mx-auto space-y-5 sm:space-y-6 shadow-xs"
          >
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/20 dark:border-[#5CE0A4]/30 text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center mx-auto">
                <Crown className="w-7 h-7" />
              </div>
              <h2 className="font-display text-xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                إنشاء غرفة نِزال (المضيف ضد الضيف)
              </h2>
              <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                يختار المضيف 3 فئات والضيف 3 فئات، وتتناوبان الأدوار مع التحقق التلقائي من الإجابات.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                اسمك (المضيف):
              </label>
              <input
                type="text"
                value={playerNameInput}
                onChange={(e) => setPlayerNameInput(e.target.value)}
                placeholder="مثال: سعود، نورة، أبو فهد..."
                className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] focus:bg-[#FFFFFF] dark:focus:bg-[#171E1A] focus:border-[#F07842] focus:ring-2 focus:ring-[#F07842]/15 outline-none text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                required
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                نوع الغرفة والخصوصية:
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setRoomVisibility('private')}
                  className={`min-h-[54px] p-3 rounded-xl border text-right transition-colors cursor-pointer flex items-start gap-2.5 ${
                    roomVisibility === 'private'
                      ? 'border-[#14543D] dark:border-[#5CE0A4]/50 bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4]'
                      : 'border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] text-[#52574E] dark:text-[#B5BFB7] hover:bg-[#F7F8F1] dark:hover:bg-[#232D27]'
                  }`}
                >
                  <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-bold">غرفة خاصة (الافتراضي)</div>
                    <div className="text-[11px] opacity-85">
                      الدخول بالرمز أو رابط الدعوة فقط
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setRoomVisibility('public')}
                  className={`min-h-[54px] p-3 rounded-xl border text-right transition-colors cursor-pointer flex items-start gap-2.5 ${
                    roomVisibility === 'public'
                      ? 'border-[#F07842] bg-[#FEF2EC] dark:bg-[#2F1D16] text-[#1B1F1C] dark:text-[#F1F4EE]'
                      : 'border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] text-[#52574E] dark:text-[#B5BFB7] hover:bg-[#F7F8F1] dark:hover:bg-[#232D27]'
                  }`}
                >
                  <Globe className="w-4 h-4 shrink-0 mt-0.5 text-[#F07842]" />
                  <div>
                    <div className="text-xs font-bold">غرفة عامة للجميع</div>
                    <div className="text-[11px] opacity-85">
                      تظهر في قائمة الغرف العامة للمنافسة
                    </div>
                  </div>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                وقت الإجابة على السؤال:
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {QUESTION_TIMER_PRESETS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setTimerDuration(sec)}
                    className={`min-h-[44px] py-2 rounded-xl text-xs font-bold font-mono tabular-nums border transition-colors cursor-pointer ${
                      timerDuration === sec
                        ? 'border-[#14543D] dark:border-[#5CE0A4]/50 bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4]'
                        : 'border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] text-[#52574E] dark:text-[#B5BFB7] hover:bg-[#F7F8F1] dark:hover:bg-[#232D27]'
                    }`}
                  >
                    {sec} ثانية
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[50px] py-3.5 text-base font-bold text-[#FFFFFF] bg-[#14543D] hover:bg-[#0E3F2D] rounded-xl transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2 shadow-sm"
            >
              {loading ? (
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>جاري إنشاء الغرفة...</span>
                </div>
              ) : (
                <>
                  <Sparkles className="w-5 h-5 text-[#F07842]" />
                  <span>
                    {roomVisibility === 'public'
                      ? 'إنشاء غرفة عامة الآن'
                      : 'إنشاء الغرفة والحصول على الرمز'}
                  </span>
                </>
              )}
            </button>
          </form>
        )}

        {entryMode === 'join' && (
          <form
            onSubmit={handleJoinRoom}
            className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-4 sm:p-6 md:p-10 max-w-xl mx-auto space-y-5 sm:space-y-6 shadow-xs"
          >
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/20 text-[#F07842] flex items-center justify-center mx-auto">
                <Users className="w-7 h-7" />
              </div>
              <h2 className="font-display text-xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                الانضمام إلى غرفة موجودة
              </h2>
              <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                أدخل رمز الغرفة المكون من 6 خانات الذي أرسله لك المضيف.
              </p>
            </div>

            {invitePreviewCode && invitePreviewCode === roomCodeInput.trim().toUpperCase() && (
              <div className="rounded-2xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 px-4 py-3 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-between gap-2 flex-wrap">
                <span>
                  وصلتك دعوة للانضمام إلى الغرفة <span className="font-mono font-extrabold">{invitePreviewCode}</span> — يمكنك تعديل اسمك المعروض قبل الدخول.
                </span>
                <button
                  type="button"
                  onClick={() => setInvitePreviewCode(null)}
                  className="text-[11px] underline cursor-pointer"
                >
                  إخفاء
                </button>
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                رمز الغرفة (6 خانات):
              </label>
              <input
                type="text"
                value={roomCodeInput}
                onChange={(e) =>
                  setRoomCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                }
                maxLength={6}
                placeholder="مثال: NZL849"
                dir="ltr"
                className="w-full px-4 py-3.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border-2 border-[#E5E8DD] dark:border-[#2B3830] focus:bg-[#FFFFFF] dark:focus:bg-[#171E1A] focus:border-[#F07842] outline-none text-center font-mono text-2xl font-bold tracking-widest text-[#14543D] dark:text-[#5CE0A4] uppercase"
                required
              />
            </div>

            <GuestDisplayNameEditor
              value={playerNameInput}
              currentAccountName={
                (user?.displayName || user?.email?.split('@')[0] || playerProfile.name || '').trim()
              }
              onChange={setPlayerNameInput}
              role={joinRole}
              idPrefix="manual-join-name"
            />

            <div className="space-y-2">
              <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                طريقة الدخول للغرفة:
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setJoinRole('player')}
                  className={`min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    joinRole === 'player'
                      ? 'border-[#14543D] dark:border-[#5CE0A4]/50 bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4]'
                      : 'border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] text-[#52574E] dark:text-[#B5BFB7] hover:bg-[#F7F8F1] dark:hover:bg-[#232D27]'
                  }`}
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>دخول كضيف (منافس)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setJoinRole('spectator')}
                  className={`min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    joinRole === 'spectator'
                      ? 'border-[#14543D] dark:border-[#5CE0A4]/50 bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4]'
                      : 'border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] text-[#52574E] dark:text-[#B5BFB7] hover:bg-[#F7F8F1] dark:hover:bg-[#232D27]'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>دخول كمشاهد (للعرض فقط)</span>
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={
                loading ||
                roomCodeInput.length < 5 ||
                !validatePlayerDisplayName(playerNameInput).valid
              }
              className="w-full min-h-[50px] py-3.5 text-base font-bold text-[#FFFFFF] bg-[#F07842] hover:bg-[#D9632E] rounded-xl transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2 shadow-sm"
            >
              {loading ? (
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>جاري الاتصال بالغرفة...</span>
                </div>
              ) : (
                <>
                  {joinRole === 'spectator' ? (
                    <Eye className="w-5 h-5" />
                  ) : (
                    <Play className="w-5 h-5 fill-current" />
                  )}
                  <span>
                    {joinRole === 'spectator' ? 'دخول للمشاهدة' : 'دخول كمنافس'}
                  </span>
                </>
              )}
            </button>
          </form>
        )}

        {entryMode === 'browse' && (
          <section className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-4 sm:p-6 md:p-8 max-w-3xl mx-auto space-y-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/20 text-[#F07842] flex items-center justify-center shrink-0">
                  <Globe className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    الغرف العامة المتاحة
                  </h2>
                  <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                    انضم مباشرةً لمنافسة مفتوحة أو ادخل للمشاهدة — الغرف الخاصة لا تظهر هنا.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={publicRoomsLoading || quotaState.paused}
                onClick={() => void loadPublicRoomsList({ force: true })}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#1B4232] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${publicRoomsLoading ? 'animate-spin' : ''}`} />
                <span>تحديث القائمة</span>
              </button>
            </div>

            {publicRoomsError &&
              !quotaState.paused &&
              !isFirestoreQuotaExceededError(publicRoomsError) && (
                <AlertBanner tone="error" onDismiss={() => setPublicRoomsError(null)}>
                  {publicRoomsError}
                </AlertBanner>
              )}

            {pendingPublicJoin && (
              <div className="rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border-2 border-[#14543D] dark:border-[#5CE0A4]/50 p-4 space-y-3.5 shadow-sm">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    تأكيد الدخول إلى الغرفة{' '}
                    <span className="font-mono text-[#14543D] dark:text-[#5CE0A4]">{pendingPublicJoin.listing.code}</span>{' '}
                    ({pendingPublicJoin.role === 'spectator' ? 'كمشاهد' : 'كمنافس'}) • المضيف:{' '}
                    <span className="text-[#14543D] dark:text-[#5CE0A4]">{pendingPublicJoin.listing.hostName}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingPublicJoin(null)}
                    className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>

                <GuestDisplayNameEditor
                  value={playerNameInput}
                  currentAccountName={
                    (user?.displayName || user?.email?.split('@')[0] || playerProfile.name || '').trim()
                  }
                  onChange={setPlayerNameInput}
                  role={pendingPublicJoin.role}
                  idPrefix="public-join-name"
                />

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingPublicJoin(null)}
                    className="min-h-[44px] px-4 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] cursor-pointer"
                  >
                    تراجع
                  </button>
                  <button
                    type="button"
                    disabled={loading || !validatePlayerDisplayName(playerNameInput).valid}
                    onClick={() =>
                      void handleJoinPublicListing(
                        pendingPublicJoin.listing,
                        pendingPublicJoin.role
                      )
                    }
                    className="min-h-[44px] px-5 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
                  >
                    {pendingPublicJoin.role === 'spectator' ? (
                      <Eye className="w-4 h-4" />
                    ) : (
                      <Play className="w-4 h-4 fill-current" />
                    )}
                    <span>
                      {joiningPublicCode === pendingPublicJoin.listing.code
                        ? 'جاري الدخول...'
                        : pendingPublicJoin.role === 'spectator'
                        ? 'تأكيد الدخول للمشاهدة'
                        : 'تأكيد الانضمام كمنافس'}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {publicRoomsLoading && publicRooms.length === 0 ? (
              <div className="py-10 text-center text-sm font-bold text-[#52574E] dark:text-[#B5BFB7]">
                جاري تحميل الغرف العامة المتاحة...
              </div>
            ) : publicRooms.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-3 bg-[#F7F8F1] dark:bg-[#1E2722] rounded-2xl border border-[#E5E8DD] dark:border-[#2B3830]">
                <p className="text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  لا توجد غرف عامة متاحة حالياً.
                </p>
                <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                  يمكنك إنشاء غرفة عامة جديدة ودعوة أي لاعب للانضمام إليك فوراً.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setRoomVisibility('public');
                    setEntryMode('create');
                  }}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-2"
                >
                  <Crown className="w-4 h-4 text-[#F07842]" />
                  <span>أنشئ غرفة عامة الآن</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {publicRooms.map((listing) => {
                  const isBusy = joiningPublicCode === listing.code;
                  const statusLabel = listing.hasOpenPlayerSlot
                    ? 'بانتظار منافس'
                    : listing.status === 'playing' || listing.status === 'in_game'
                    ? 'مباراة جارية'
                    : 'جاري التجهيز';
                  return (
                    <div
                      key={listing.code}
                      className="p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-sm font-extrabold px-2.5 py-0.5 rounded-lg bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-[#14543D] dark:text-[#5CE0A4]">
                            {listing.code}
                          </span>
                          <StatusBadge tone={listing.hasOpenPlayerSlot ? 'green' : 'orange'}>
                            {statusLabel}
                          </StatusBadge>
                          <span className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7] font-mono tabular-nums">
                            اللاعبون: {listing.playersCount}/{listing.maxPlayers}
                          </span>
                          <span className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7] font-mono tabular-nums">
                            ⏱ {listing.timerDuration}ث
                          </span>
                          {listing.spectatorsCount > 0 && (
                            <span className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7] font-mono tabular-nums">
                              👁 {listing.spectatorsCount}
                            </span>
                          )}
                        </div>
                        <div className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                          المضيف: <span className="text-[#14543D] dark:text-[#5CE0A4]">{listing.hostName}</span>
                          {listing.guestName && (
                            <span className="text-[#52574E] dark:text-[#B5BFB7] font-normal">
                              {' '}• الضيف: {listing.guestName}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {listing.hasOpenPlayerSlot ? (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => {
                              if (!playerNameInput.trim()) {
                                const fallback = (user?.displayName || user?.email?.split('@')[0] || playerProfile.name || '').trim();
                                if (fallback) setPlayerNameInput(fallback);
                              }
                              setPendingPublicJoin({ listing, role: 'player' });
                            }}
                            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>{isBusy ? 'جاري الدخول...' : 'انضمام كمنافس'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => {
                              if (!playerNameInput.trim()) {
                                const fallback = (user?.displayName || user?.email?.split('@')[0] || playerProfile.name || '').trim();
                                if (fallback) setPlayerNameInput(fallback);
                              }
                              setPendingPublicJoin({ listing, role: 'spectator' });
                            }}
                            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{isBusy ? 'جاري الدخول...' : 'دخول للمشاهدة'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------
  // 2. LOBBY & CATEGORY SELECTION SCREEN
  // -------------------------------------------------------------
  const isLobbyOrSelecting =
    currentRoom.status === 'waiting_for_opponent' ||
    currentRoom.status === 'selecting_categories' ||
    currentRoom.status === 'ready' ||
    currentRoom.status === 'lobby' ||
    (currentRoom.status as string) === 'waiting';

  if (isLobbyOrSelecting) {
    const myPicks = myRole === 'host' ? hostPicks : myRole === 'guest' ? guestPicks : [];
    const amIConfirmed = myRole === 'host' ? hostConfirmed : myRole === 'guest' ? guestConfirmed : false;

    const getSubcategoryById = (id: string) =>
      subcategories.find((s) => s.id === id) ||
      subcategories.find((s) => s.name === id) ||
      DEFAULT_SUBCATEGORIES.find((s) => s.id === id) || {
        id,
        name: id,
        mainCategory: 'عام',
        iconName: 'help-circle',
      };

    return (
      <div className="max-w-[1150px] mx-auto px-3 sm:px-4 py-5 md:py-8 space-y-5 sm:space-y-7">
        {renderQuotaBanner()}

        {!isOnline && (
          <AlertBanner tone="warning">
            انقطع الاتصال بالإنترنت — ستعود المزامنة تلقائياً فور عودة الاتصال.
          </AlertBanner>
        )}

        {errorMsg && !quotaState.paused && (
          <AlertBanner tone="error" onDismiss={() => setErrorMsg(null)}>
            {errorMsg}
          </AlertBanner>
        )}

        {toastNotification && (
          <div className="fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] max-w-md bg-[#14543D] text-[#FFFFFF] px-4 py-2.5 rounded-2xl shadow-lg border border-white/20 text-xs font-bold flex items-center justify-center gap-2 text-center">
            <BellRing className="w-4 h-4 text-[#F07842] shrink-0" />
            <span>{toastNotification}</span>
          </div>
        )}

        {isSpectator && (
          <div className="p-4 rounded-2xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 text-[#14543D] dark:text-[#5CE0A4] flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold">
              <Eye className="w-5 h-5 text-[#F07842] shrink-0" />
              <span>أنت تشاهد هذه الغرفة بوضع المشاهد (للعرض فقط — لا يمكنك تعديل الفئات).</span>
            </div>
            <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#14543D]/15 dark:border-[#5CE0A4]/25 tabular-nums">
              المشاهدون: {spectatorsList.length}
            </span>
          </div>
        )}

        {!isHostOnlineNow && isGuest && (
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold">
              <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
              <span>المضيف ({hostDisplayName}) غير متصل حالياً. يمكنك استلام إدارة الغرفة لبدء التحدي.</span>
            </div>
            <button
              type="button"
              disabled={isClaimingHost}
              onClick={() => {
                if (isClaimingHost) return;
                setIsClaimingHost(true);
                setErrorMsg(null);
                setCategoryBrowserError(null);
                void claimOnlineHost(currentRoom.code)
                  .then((updated) => {
                    categoryQueueGenerationRef.current += 1;
                    pendingCategoryOpsRef.current = 0;
                    optimisticPicksRef.current = null;
                    setOptimisticMyPicks(null);
                    applyRoomMutationSuccess(updated);
                  })
                  .catch((e) => handleRoomActionError(e, 'تعذر استلام دور المضيف.'))
                  .finally(() => setIsClaimingHost(false));
              }}
              className="min-h-[44px] px-4 py-1.5 text-xs font-bold rounded-xl bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
            >
              {isClaimingHost ? 'جاري النقل...' : 'استلام دور المضيف 👑'}
            </button>
          </div>
        )}

        {/* Room Header Card */}
        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-4 sm:p-6 md:p-8 space-y-5 shadow-xs">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-4">
            <div>
              <div className="flex items-center gap-2 text-xs text-[#52574E] dark:text-[#B5BFB7] flex-wrap">
                <Radio className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4]" />
                <span>منافسة ثنائية مباشرة</span>
                <span>•</span>
                {currentRoom.visibility === 'public' ? (
                  <span className="font-bold text-[#F07842] inline-flex items-center gap-1">
                    <Globe className="w-3 h-3" /> غرفة عامة
                  </span>
                ) : (
                  <span className="font-bold text-[#52574E] dark:text-[#B5BFB7] inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" /> غرفة خاصة
                  </span>
                )}
                <span>•</span>
                <span className="font-bold text-[#14543D] dark:text-[#5CE0A4]">المضيف: {hostDisplayName}</span>
                <span>•</span>
                {isSpectator ? (
                  <span className="font-bold text-[#F07842]">مشاهد (للعرض فقط)</span>
                ) : (
                  <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    دورك: {isHost ? 'المضيف 👑' : 'الضيف ⚔️'}
                  </span>
                )}
              </div>
              <h1 className="font-display text-xl sm:text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] mt-1">
                صالة اختيار الفئات (6 فئات للمباراة)
              </h1>
            </div>

            <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
              {!isSpectator && (
                <button
                  type="button"
                  onClick={() => setIsInviteModalOpen(true)}
                  className="min-h-[44px] px-3.5 py-2 text-xs font-bold text-[#FFFFFF] bg-[#14543D] hover:bg-[#0E3F2D] rounded-xl cursor-pointer flex items-center gap-1.5"
                >
                  <Users className="w-4 h-4 text-[#F07842]" />
                  <span>دعوة أصدقاء</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmRoomAction('leave_lobby')}
                className="min-h-[44px] px-3.5 py-2 text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 rounded-xl cursor-pointer flex items-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>{isSpectator ? 'مغادرة المشاهدة' : 'مغادرة الغرفة'}</span>
              </button>
            </div>
          </div>

          <div className="bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#14543D]/20 dark:border-[#5CE0A4]/30 rounded-2xl p-4 sm:p-6 flex flex-col md:flex-row items-center justify-between gap-4 text-center md:text-right">
            <div className="space-y-1">
              <div className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                رمز الغرفة (شاركه مع الضيف للانضمام):
              </div>
              <div className="font-mono text-3xl sm:text-4xl font-bold tracking-widest text-[#14543D] dark:text-[#5CE0A4]">
                {currentRoom.code}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:flex items-center justify-center gap-2.5 w-full md:w-auto">
              <button
                type="button"
                onClick={handleCopyCode}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] hover:bg-[#EAF2EE] dark:hover:bg-[#1B4232] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center gap-2 cursor-pointer"
              >
                {copiedCode ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedCode ? 'تم نسخ الرمز!' : 'نسخ الرمز'}</span>
              </button>
              <button
                type="button"
                onClick={handleShareInviteLink}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-xs font-bold text-[#FFFFFF] flex items-center justify-center gap-2 cursor-pointer"
              >
                {copiedLink ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                <span>{copiedLink ? 'تم نسخ الرابط!' : 'مشاركة رابط الدعوة'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Host vs Guest Category Slots (3 + 3 = 6) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* HOST CARD */}
          <div
            className={`bg-[#FFFFFF] dark:bg-[#171E1A] border-2 rounded-2xl p-4 sm:p-5 space-y-4 shadow-2xs ${
              isHost ? 'ring-2 ring-[#14543D]/20' : ''
            }`}
            style={{ borderColor: `${hostTeam.color}65` }}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-3 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative shrink-0">
                  <PlayerAvatar
                    displayName={hostDisplayName}
                    photoURL={hostPublicProfile?.photoURL}
                    avatarPreset={hostPublicProfile?.avatarPreset}
                    frameId={hostPublicProfile?.rewards?.equippedFrameId}
                    size="sm"
                  />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#FFFFFF] dark:ring-[#171E1A] ${
                      isHostOnlineNow ? 'bg-emerald-500' : 'bg-amber-400'
                    }`}
                  />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-display font-bold text-base text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                      {hostDisplayName}
                    </span>
                    <StatusBadge tone="green">المضيف 👑</StatusBadge>
                    {isHost && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#14543D] text-white">
                        أنت
                      </span>
                    )}
                  </div>
                  {hostPublicProfile?.rewards && (
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                      <span className="text-[#14543D] dark:text-[#5CE0A4]">
                        {getTitleRewardLabel(hostPublicProfile.rewards.equippedTitleId) || 'لاعب نِزال'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        المستوى {computeLevelFromXp(hostPublicProfile.rewards.xp).level}
                      </span>
                      {hostPublicProfile.rewards.pinnedBadgeIds &&
                        hostPublicProfile.rewards.pinnedBadgeIds.length > 0 && (
                          <PinnedBadgesRow
                            badgeIds={hostPublicProfile.rewards.pinnedBadgeIds}
                            size="xs"
                          />
                        )}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {isGuest && renderOpponentProfileButton(true)}
                {isGuest && renderOpponentFriendButton(true)}
                <span className="text-xs font-bold font-mono tabular-nums px-2.5 py-1 rounded-lg bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#14543D] dark:text-[#5CE0A4]">
                  {hostPicks.length} / 3
                </span>
                {hostConfirmed && (
                  <span className="text-[11px] font-bold px-2 py-1 rounded-lg bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    مؤكد
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-2">
              {[0, 1, 2].map((slotIdx) => {
                const subId = hostPicks[slotIdx];
                if (subId) {
                  const subObj = getSubcategoryById(subId);
                  return (
                    <div
                      key={slotIdx}
                      className="p-2.5 rounded-xl border border-[#14543D]/30 dark:border-[#5CE0A4]/35 bg-[#EAF2EE] dark:bg-[#143326] flex flex-col justify-between min-h-[80px] relative"
                    >
                      <div className="text-[10px] font-bold text-[#14543D]/80 dark:text-[#5CE0A4]/80 line-clamp-1 pl-7">
                        {subObj.mainCategory || 'فئة'}
                      </div>
                      <div className="font-display text-xs sm:text-sm font-bold text-[#14543D] dark:text-[#5CE0A4] leading-snug line-clamp-2 text-center my-auto">
                        {subObj.name}
                      </div>
                      {isHost && !hostConfirmed && (
                        <button
                          type="button"
                          onClick={() => void handleToggleCategoryPick(subId)}
                          aria-label={`إلغاء اختيار ${subObj.name}`}
                          className="absolute top-1 left-1 min-w-[28px] min-h-[28px] rounded-lg bg-white dark:bg-[#171E1A] hover:bg-rose-50 dark:hover:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-400 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                }
                return (
                  <div
                    key={slotIdx}
                    className="p-2.5 rounded-xl border border-dashed border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] flex flex-col items-center justify-center text-center min-h-[80px] text-[#666B62] dark:text-[#8E9A92]"
                  >
                    <span className="text-xs font-bold">فئة {slotIdx + 1}</span>
                    <span className="text-[10px]">فارغة</span>
                  </div>
                );
              })}
            </div>

            {onlineLifelines.length > 0 && (
              <TeamLifelinesPicker
                lifelines={onlineLifelines}
                selectedIds={currentRoom.teamLifelineIds?.[hostTeam.id] || []}
                maxPicks={MAX_LIFELINES_PER_TEAM}
                disabled={!isHost || isSavingLifelinePicks}
                readOnlyMessage={!isHost ? 'اختيارات المضيف' : undefined}
                accentColor={hostTeam.color}
                teamLabel="المضيف"
                onChange={(nextIds) => void handleSelectMyOnlineLifelines(nextIds)}
              />
            )}

            {isHost && (
              <div className="pt-1">
                {hostConfirmed ? (
                  <button
                    type="button"
                    disabled={isConfirmingBusy}
                    onClick={() => void handleConfirmMyCategories(false)}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#1B4232] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>تعديل اختياراتي</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={hostPicks.length !== 3 || isConfirmingBusy}
                    onClick={() => void handleConfirmMyCategories(true)}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] disabled:bg-[#F3F5E9] dark:disabled:bg-[#1E2722] disabled:text-[#666B62] dark:disabled:text-[#8E9A92] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>تأكيد اختياراتي ({hostPicks.length}/3)</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* GUEST CARD */}
          <div
            className={`bg-[#FFFFFF] dark:bg-[#171E1A] border-2 rounded-2xl p-4 sm:p-5 space-y-4 shadow-2xs ${
              isGuest ? 'ring-2 ring-[#F07842]/20' : ''
            }`}
            style={{ borderColor: `${guestTeam.color}65` }}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-3 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative shrink-0">
                  <PlayerAvatar
                    displayName={hasGuest ? guestDisplayName : 'ض'}
                    photoURL={hasGuest ? guestPublicProfile?.photoURL : null}
                    avatarPreset={hasGuest ? guestPublicProfile?.avatarPreset : null}
                    frameId={hasGuest ? guestPublicProfile?.rewards?.equippedFrameId : null}
                    size="sm"
                  />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#FFFFFF] dark:ring-[#171E1A] ${
                      hasGuest
                        ? isGuestOnlineNow
                          ? 'bg-emerald-500'
                          : 'bg-amber-400'
                        : 'bg-gray-300'
                    }`}
                  />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-display font-bold text-base text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                      {hasGuest ? guestDisplayName : 'بانتظار انضمام الضيف...'}
                    </span>
                    <StatusBadge tone="orange">الضيف ⚔️</StatusBadge>
                    {isGuest && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#F07842] text-white">
                        أنت
                      </span>
                    )}
                  </div>
                  {hasGuest && guestPublicProfile?.rewards && (
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                      <span className="text-[#C24B18] dark:text-[#F69B71]">
                        {getTitleRewardLabel(guestPublicProfile.rewards.equippedTitleId) || 'لاعب نِزال'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        المستوى {computeLevelFromXp(guestPublicProfile.rewards.xp).level}
                      </span>
                      {guestPublicProfile.rewards.pinnedBadgeIds &&
                        guestPublicProfile.rewards.pinnedBadgeIds.length > 0 && (
                          <PinnedBadgesRow
                            badgeIds={guestPublicProfile.rewards.pinnedBadgeIds}
                            size="xs"
                          />
                        )}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {isHost && hasGuest && renderOpponentProfileButton(true)}
                {isHost && hasGuest && renderOpponentFriendButton(true)}
                <span className="text-xs font-bold font-mono tabular-nums px-2.5 py-1 rounded-lg bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#D9632E] dark:text-[#FF9E70]">
                  {guestPicks.length} / 3
                </span>
                {guestConfirmed && (
                  <span className="text-[11px] font-bold px-2 py-1 rounded-lg bg-[#FEF2EC] dark:bg-[#2F1D16] text-[#D9632E] dark:text-[#FF9E70] border border-[#F07842]/25 inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    مؤكد
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-2">
              {[0, 1, 2].map((slotIdx) => {
                const subId = guestPicks[slotIdx];
                if (subId) {
                  const subObj = getSubcategoryById(subId);
                  return (
                    <div
                      key={slotIdx}
                      className="p-2.5 rounded-xl border border-[#F07842]/30 bg-[#FEF2EC] dark:bg-[#2F1D16] flex flex-col justify-between min-h-[80px] relative"
                    >
                      <div className="text-[10px] font-bold text-[#D9632E] dark:text-[#FF9E70] line-clamp-1 pl-7">
                        {subObj.mainCategory || 'فئة'}
                      </div>
                      <div className="font-display text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] leading-snug line-clamp-2 text-center my-auto">
                        {subObj.name}
                      </div>
                      {isGuest && !guestConfirmed && (
                        <button
                          type="button"
                          onClick={() => void handleToggleCategoryPick(subId)}
                          aria-label={`إلغاء اختيار ${subObj.name}`}
                          className="absolute top-1 left-1 min-w-[28px] min-h-[28px] rounded-lg bg-white dark:bg-[#171E1A] hover:bg-rose-50 dark:hover:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-400 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                }
                return (
                  <div
                    key={slotIdx}
                    className="p-2.5 rounded-xl border border-dashed border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] flex flex-col items-center justify-center text-center min-h-[80px] text-[#666B62] dark:text-[#8E9A92]"
                  >
                    <span className="text-xs font-bold">فئة {slotIdx + 1}</span>
                    <span className="text-[10px]">فارغة</span>
                  </div>
                );
              })}
            </div>

            {onlineLifelines.length > 0 && hasGuest && (
              <TeamLifelinesPicker
                lifelines={onlineLifelines}
                selectedIds={currentRoom.teamLifelineIds?.[guestTeam.id] || []}
                maxPicks={MAX_LIFELINES_PER_TEAM}
                disabled={!isGuest || isSavingLifelinePicks}
                readOnlyMessage={!isGuest ? 'اختيارات الضيف' : undefined}
                accentColor={guestTeam.color}
                teamLabel="الضيف"
                onChange={(nextIds) => void handleSelectMyOnlineLifelines(nextIds)}
              />
            )}

            {isGuest && (
              <div className="pt-1">
                {guestConfirmed ? (
                  <button
                    type="button"
                    disabled={isConfirmingBusy}
                    onClick={() => void handleConfirmMyCategories(false)}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#FEF2EC] dark:hover:bg-[#3A231B] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>تعديل اختياراتي</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={guestPicks.length !== 3 || isConfirmingBusy}
                    onClick={() => void handleConfirmMyCategories(true)}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] disabled:bg-[#F3F5E9] dark:disabled:bg-[#1E2722] disabled:text-[#666B62] dark:disabled:text-[#8E9A92] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>تأكيد اختياراتي ({guestPicks.length}/3)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Interactive Category Browser */}
        {!isSpectator && myRole && (
          <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-4 sm:p-6 md:p-8 space-y-5 shadow-xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-4">
              <div className="space-y-1">
                <StatusBadge tone={isHost ? 'green' : 'orange'}>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {amIConfirmed
                      ? 'تم تأكيد اختياراتك الثلاث'
                      : `اختر 3 فئات (${myPicks.length}/3)`}
                  </span>
                </StatusBadge>
                <h2 className="font-display text-lg sm:text-xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  قائمة الفئات المتاحة
                </h2>
                <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                  تظهر اختياراتك واختيارات خصمك مباشرة للطرفين. لا يمكن تكرار نفس الفئة بين اللاعبين.
                </p>
              </div>
            </div>

            {amIConfirmed && (
              <AlertBanner tone="info">
                أكّدت فئاتك الثلاث بنجاح. لتبديل أي فئة قبل بدء المباراة، اضغط على «تعديل اختياراتي» في بطاقتك أعلاه.
              </AlertBanner>
            )}

            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 absolute right-3.5 top-1/2 -translate-y-1/2 text-[#666B62] dark:text-[#8E9A92] pointer-events-none" />
                <input
                  type="text"
                  value={categorySearchQuery}
                  onChange={(e) => setCategorySearchQuery(e.target.value)}
                  placeholder="ابحث عن فئة معينة..."
                  className="w-full min-h-[44px] pr-10 pl-10 py-2.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] focus:bg-[#FFFFFF] dark:focus:bg-[#171E1A] focus:border-[#F07842] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] outline-none"
                />
                {categorySearchQuery && (
                  <button
                    type="button"
                    onClick={() => setCategorySearchQuery('')}
                    aria-label="مسح البحث"
                    className="absolute left-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] rounded-lg hover:bg-[#E5E8DD]/60 text-xs text-[#52574E] dark:text-[#B5BFB7] flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                <button
                  type="button"
                  onClick={() => setCategoryFilterMainId('all')}
                  className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 cursor-pointer ${
                    categoryFilterMainId === 'all'
                      ? 'bg-[#14543D] text-white'
                      : 'bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C] dark:text-[#F1F4EE]'
                  }`}
                >
                  الكل ({activeSubcategories.length})
                </button>
                {mainCategories
                  .filter((m) => m.isActive && !m.isDeleted)
                  .map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setCategoryFilterMainId(m.id);
                        if (m.isComingSoon) triggerComingSoonAlert();
                      }}
                      className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 cursor-pointer flex items-center gap-1.5 ${
                        categoryFilterMainId === m.id
                          ? 'bg-[#14543D] text-white'
                          : 'bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C] dark:text-[#F1F4EE]'
                      }`}
                    >
                      <span>{m.name}</span>
                      {m.isComingSoon && (
                        <span className="px-1.5 py-0.5 rounded bg-[#F07842]/20 text-[#D9632E] dark:text-[#FF9E70] text-[10px]">
                          قريباً
                        </span>
                      )}
                    </button>
                  ))}
              </div>
            </div>

            {categoryBrowserError && (
              <AlertBanner tone="error" onDismiss={() => setCategoryBrowserError(null)}>
                {categoryBrowserError}
              </AlertBanner>
            )}

            <div className="grid grid-cols-1 min-[375px]:grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[380px] overflow-y-auto p-1">
              {filteredSubcategories.map((sub) => {
                const comingSoon = isSubComingSoon(sub);
                const pickedByHost = hostPicks.includes(sub.id);
                const pickedByGuest = guestPicks.includes(sub.id);
                const pickedByMe = myPicks.includes(sub.id);
                const pickedByOpponent = myRole === 'host' ? pickedByGuest : pickedByHost;
                const isToggling = isTogglingSubId === sub.id;

                if (comingSoon) {
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => triggerComingSoonAlert()}
                      className="p-3.5 rounded-2xl border-2 border-dashed border-[#D4D9CC] bg-[#F7F8F1] dark:bg-[#1E2722] text-center cursor-not-allowed flex flex-col justify-between min-h-[112px] opacity-80"
                    >
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span className="text-[#52574E] dark:text-[#B5BFB7] truncate">{sub.mainCategory}</span>
                        <span className="px-2 py-0.5 rounded bg-[#F07842] text-white text-[10px]">قريباً</span>
                      </div>
                      <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{sub.name}</div>
                      <div className="text-[11px] font-bold text-[#D9632E] dark:text-[#FF9E70]">غير متاحة</div>
                    </button>
                  );
                }

                return (
                  <button
                    key={sub.id}
                    type="button"
                    disabled={isToggling || amIConfirmed || pickedByOpponent}
                    onClick={() => void handleToggleCategoryPick(sub.id)}
                    className={`p-3.5 rounded-2xl border-2 text-center transition-colors flex flex-col justify-between min-h-[112px] ${
                      pickedByMe
                        ? 'bg-[#EAF2EE] dark:bg-[#143326] border-[#14543D] dark:border-[#5CE0A4]/50 ring-2 ring-[#14543D]/15 cursor-pointer'
                        : pickedByOpponent
                        ? 'bg-[#FEF2EC]/70 dark:bg-[#2F1D16]/70 border-[#F07842]/35 opacity-80 cursor-not-allowed'
                        : amIConfirmed
                        ? 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830] opacity-65 cursor-not-allowed'
                        : 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#E5E8DD] dark:border-[#2B3830] hover:border-[#14543D]/50 hover:bg-[#F7F8F1] dark:hover:bg-[#232D27] cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <span className="text-[#14543D] dark:text-[#5CE0A4] font-bold truncate">{sub.mainCategory}</span>
                      {isToggling && (
                        <span className="w-3.5 h-3.5 border-2 border-[#14543D] dark:border-[#5CE0A4]/50 border-t-transparent rounded-full animate-spin" />
                      )}
                    </div>
                    <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] leading-snug line-clamp-2 my-auto py-1">
                      {sub.name}
                    </div>
                    <div className="pt-1 flex items-center justify-center gap-1">
                      {pickedByMe ? (
                        <span className="text-[11px] text-[#14543D] dark:text-[#5CE0A4] font-bold inline-flex items-center gap-0.5">
                          <Check className="w-3.5 h-3.5" /> اختيارك
                        </span>
                      ) : pickedByOpponent ? (
                        <span className="text-[11px] text-[#D9632E] dark:text-[#FF9E70] font-bold inline-flex items-center gap-0.5">
                          <Lock className="w-3 h-3" /> اختارها الخصم
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                          {myPicks.length >= 3 ? 'اكتملت فئاتك' : '+ اختيار'}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}

              {filteredComingSoonMainCards.map((mainCat) => (
                <button
                  key={mainCat.id}
                  type="button"
                  onClick={() => triggerComingSoonAlert()}
                  className="p-3 rounded-2xl border-2 border-dashed border-[#D4D9CC] bg-[#F7F8F1] dark:bg-[#1E2722] text-right cursor-not-allowed flex flex-col justify-between min-h-[112px] opacity-85"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-display text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                      {mainCat.name}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#F07842] text-white text-[10px] font-bold">
                      قريباً
                    </span>
                  </div>
                  <div className="text-[10px] font-bold text-[#D9632E] dark:text-[#FF9E70]">غير متاحة حالياً</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Match Start Checklist */}
        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border-2 border-[#14543D]/25 dark:border-[#5CE0A4]/30 rounded-3xl p-4 sm:p-6 md:p-8 space-y-4 shadow-xs">
          <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            شروط انطلاق المنافسة:
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-bold">
            <div className="p-2.5 rounded-xl bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 flex items-center gap-1.5">
              <Check className="w-4 h-4 shrink-0" />
              <span>1. المضيف جاهز</span>
            </div>
            <div
              className={`p-2.5 rounded-xl border flex items-center gap-1.5 ${
                hasGuest
                  ? 'bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] border-[#14543D]/25 dark:border-[#5CE0A4]/30'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800/60'
              }`}
            >
              {hasGuest ? <Check className="w-4 h-4 shrink-0" /> : <Clock className="w-4 h-4 shrink-0" />}
              <span>{hasGuest ? '2. الضيف انضم' : '2. بانتظار الضيف'}</span>
            </div>
            <div
              className={`p-2.5 rounded-xl border flex items-center gap-1.5 ${
                hostPicks.length === 3 && hostConfirmed
                  ? 'bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] border-[#14543D]/25 dark:border-[#5CE0A4]/30'
                  : 'bg-[#F7F8F1] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7] border-[#E5E8DD] dark:border-[#2B3830]'
              }`}
            >
              {hostPicks.length === 3 && hostConfirmed ? (
                <Check className="w-4 h-4 shrink-0" />
              ) : (
                <Layers className="w-4 h-4 shrink-0" />
              )}
              <span>3. تأكيد المضيف ({hostPicks.length}/3)</span>
            </div>
            <div
              className={`p-2.5 rounded-xl border flex items-center gap-1.5 ${
                guestPicks.length === 3 && guestConfirmed
                  ? 'bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] border-[#14543D]/25 dark:border-[#5CE0A4]/30'
                  : 'bg-[#F7F8F1] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7] border-[#E5E8DD] dark:border-[#2B3830]'
              }`}
            >
              {guestPicks.length === 3 && guestConfirmed ? (
                <Check className="w-4 h-4 shrink-0" />
              ) : (
                <Layers className="w-4 h-4 shrink-0" />
              )}
              <span>4. تأكيد الضيف ({guestPicks.length}/3)</span>
            </div>
          </div>

          <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 border-t border-[#E5E8DD] dark:border-[#2B3830]">
            <div className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
              {!hasGuest
                ? 'بانتظار دخول الضيف برمز الغرفة أعلاه.'
                : !isBothCategoriesConfirmed
                ? 'يجب اختيار وتأكيد 3 فئات من كل لاعب قبل بدء المباراة.'
                : 'تم تأكيد الفئات الست! المضيف يبدأ الدور الأول مباشرة.'}
            </div>

            {isHost ? (
              <button
                type="button"
                disabled={!isBothCategoriesConfirmed || loading}
                onClick={() => void handleHostStartGameClick()}
                className={`w-full sm:w-auto min-h-[48px] px-7 py-3 text-sm sm:text-base font-bold rounded-xl transition-colors flex items-center justify-center gap-2 shrink-0 ${
                  isBothCategoriesConfirmed && !loading
                    ? 'bg-[#14543D] text-white hover:bg-[#0E3F2D] cursor-pointer shadow-sm'
                    : 'bg-[#F3F5E9] dark:bg-[#1E2722] text-[#666B62] dark:text-[#8E9A92] border border-[#E5E8DD] dark:border-[#2B3830] cursor-not-allowed'
                }`}
              >
                {loading ? (
                  <span>جاري البدء...</span>
                ) : (
                  <>
                    <Flame className="w-5 h-5 text-[#F07842]" />
                    <span>بدء المباراة الآن</span>
                  </>
                )}
              </button>
            ) : (
              <div className="text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] bg-[#EAF2EE] dark:bg-[#143326] px-4 py-3 rounded-xl border border-[#14543D]/20 dark:border-[#5CE0A4]/30 text-center">
                {isBothCategoriesConfirmed
                  ? 'تم تأكيد الاختيارات — بانتظار المضيف لبدء المباراة 🚀'
                  : isSpectator
                  ? 'تشاهد التجهيز الآن بوضع المشاهد'
                  : 'أكمل اختيار وتأكيد فئاتك الثلاث أعلاه'}
              </div>
            )}
          </div>
        </div>

        <MatchReactionsPanel
          roomCode={currentRoom.code}
          reactions={currentRoom.reactions}
          onSendReaction={async (reactionId) => {
            const updated = await sendRoomReaction(
              currentRoom.code,
              reactionId,
              user,
              isSpectator ? 'spectator' : myRole || 'unknown'
            );
            applyRoomMutationSuccess(updated);
          }}
        />

        <InviteFriendsModal
          isOpen={isInviteModalOpen}
          onClose={() => setIsInviteModalOpen(false)}
          user={user}
          roomCode={currentRoom.code}
          canInviteToPlay={!hasGuest}
          roomSnapshot={currentRoom}
        />

        {renderOpponentProfileModal()}
        {renderExitConfirmModal()}
      </div>
    );
  }

  // -------------------------------------------------------------
  // 3. LIVE TURN-BASED DUEL BOARD
  // -------------------------------------------------------------
  const isFinishedWithUnclosedTop10 =
    (currentRoom.status === 'finished' || currentRoom.status === 'completed') &&
    Boolean(currentRoom.activeQuestion?.isTop10 && currentRoom.activeQuestion?.top10State);

  if (
    currentRoom.status === 'in_game' ||
    (currentRoom.status as string) === 'playing' ||
    isFinishedWithUnclosedTop10
  ) {
    const remainingOnlineTiles = Math.max(
      0,
      totalPlayableTiles - (currentRoom.usedTileKeys?.length || 0)
    );
    const onlineTimerTotal = Math.max(
      1,
      normalizeQuestionTimerDuration(
        currentRoom.activeQuestion?.timerDuration ?? currentRoom.timerDuration,
        60
      )
    );
    const onlineTimerRatio = Math.max(
      0,
      Math.min(100, (modalTimeLeft / onlineTimerTotal) * 100)
    );
    const currentTurnPlayerName =
      activeTurnRole === 'host' ? hostDisplayName : guestDisplayName;
    const currentTurnColor =
      activeTurnRole === 'host' ? hostTeam.color : guestTeam.color;

    return (
      <MotionConfig reducedMotion="user">
        <div className="max-w-[1380px] mx-auto px-3 sm:px-6 py-4 md:py-7 space-y-4 sm:space-y-6">
          {renderQuotaBanner()}

          {!isOnline && (
            <AlertBanner tone="warning">
              انقطع الاتصال بالإنترنت — ستعود المزامنة تلقائياً فور استعادة الاتصال.
            </AlertBanner>
          )}

          {errorMsg && !quotaState.paused && (
            <AlertBanner tone="error" onDismiss={() => setErrorMsg(null)}>
              {errorMsg}
            </AlertBanner>
          )}

          <AnimatePresence>
            {onlineAnswerFeedback && (
              <div className="pointer-events-none fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] max-w-md">
                <AnswerFeedbackBanner
                  type={onlineAnswerFeedback.type}
                  headline={onlineAnswerFeedback.headline}
                  detailText={onlineAnswerFeedback.detail}
                  effectKey={onlineAnswerFeedback.eventKey}
                  effects={effects}
                />
              </div>
            )}
          </AnimatePresence>

          {toastNotification && !onlineAnswerFeedback && (
            <div className="fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] max-w-md bg-[#1B1F1C] dark:bg-[#26322B] text-[#FFFFFF] px-4 py-2.5 rounded-2xl shadow-lg border border-white/15 text-xs font-bold flex items-center justify-center gap-2 text-center">
              <BellRing className="w-4 h-4 text-[#F07842] shrink-0" />
              <span>{toastNotification}</span>
            </div>
          )}

          {/* Top Bar & Scoreboard */}
          <section className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-3.5 sm:p-5 lg:p-6 shadow-xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-3.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  <span className="w-2 h-2 rounded-full bg-[#F07842]" />
                  <span>غرفة:</span>
                  <span className="font-mono">{currentRoom.code}</span>
                </span>
                <span className="text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] bg-[#EAF2EE] dark:bg-[#143326] px-2.5 py-1 rounded-lg">
                  {isHost
                    ? 'أنت المضيف 👑'
                    : isGuest
                    ? 'أنت الضيف ⚔️'
                    : 'مشاهد (للعرض فقط)'}
                </span>
                <span className="text-xs text-[#52574E] dark:text-[#B5BFB7] font-mono tabular-nums bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] px-2.5 py-1 rounded-lg">
                  المتبقي: {remainingOnlineTiles} / {totalPlayableTiles}
                </span>
                {spectatorsList.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] tabular-nums bg-[#EAF2EE] dark:bg-[#143326] px-2.5 py-1 rounded-lg">
                    <Eye className="w-3.5 h-3.5 text-[#F07842]" />
                    <span>{spectatorsList.length}</span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!isSpectator && (
                  <button
                    type="button"
                    onClick={() => setIsInviteModalOpen(true)}
                    className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-bold rounded-xl bg-[#14543D] text-white hover:bg-[#0E3D2C] cursor-pointer flex items-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#F07842]" />
                    <span>دعوة للمشاهدة</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => soundFX.toggle()}
                  className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-bold rounded-xl cursor-pointer flex items-center gap-1.5 border bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C] dark:text-[#F1F4EE]"
                >
                  {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  <span>{soundEnabled ? 'الأصوات' : 'مكتوم'}</span>
                </button>

                {isHost && (
                  <button
                    type="button"
                    disabled={isFinishingGame}
                    onClick={() => {
                      if (isFinishingGame) return;
                      setConfirmRoomAction('finish');
                    }}
                    className="min-h-[44px] sm:min-h-[40px] px-3.5 py-1.5 text-xs font-bold text-white bg-[#1B1F1C] dark:bg-[#26322B] hover:bg-[#2F3530] disabled:opacity-60 rounded-xl cursor-pointer flex items-center gap-1.5"
                  >
                    <Trophy className="w-3.5 h-3.5 text-[#F07842]" />
                    <span>{isFinishingGame ? 'جاري الإنهاء...' : 'إنهاء المباراة'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setConfirmRoomAction('leave_match')}
                  className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 rounded-xl cursor-pointer flex items-center gap-1"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>خروج</span>
                </button>
              </div>
            </div>

            {/* Host vs Guest Score Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* HOST SCORE CARD */}
              <div
                className={`relative overflow-hidden p-4 rounded-2xl border-2 transition-all flex items-center justify-between gap-3 ${
                  activeTurnRole === 'host'
                    ? 'bg-[#FFFDF9] dark:bg-[#1E2722] shadow-md'
                    : 'bg-[#F7F8F1]/80 dark:bg-[#1E2722]/80 border-[#E5E8DD] dark:border-[#2B3830] opacity-90'
                }`}
                style={{ borderColor: activeTurnRole === 'host' ? hostTeam.color : isDark ? '#2B3830' : '#E5E8DD' }}
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 top-0 h-1.5"
                  style={{ backgroundColor: activeTurnRole === 'host' ? hostTeam.color : 'transparent' }}
                />
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative shrink-0">
                    <PlayerAvatar
                      displayName={hostDisplayName}
                      photoURL={hostPublicProfile?.photoURL}
                      avatarPreset={hostPublicProfile?.avatarPreset}
                      frameId={hostPublicProfile?.rewards?.equippedFrameId}
                      size="sm"
                    />
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#FFFDF9] dark:ring-[#1E2722] ${
                        isHostOnlineNow ? 'bg-emerald-500' : 'bg-amber-400'
                      }`}
                    />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                        {hostDisplayName}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4]">
                        المضيف
                      </span>
                      {isHost && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#14543D] text-white">
                          أنت
                        </span>
                      )}
                    </div>
                    {hostPublicProfile?.rewards && (
                      <div className="text-[10px] font-bold text-[#52574E] dark:text-[#B5BFB7] flex items-center gap-1.5 flex-wrap">
                        <span>{getTitleRewardLabel(hostPublicProfile.rewards.equippedTitleId) || 'لاعب نِزال'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">مستوى {computeLevelFromXp(hostPublicProfile.rewards.xp).level}</span>
                      </div>
                    )}
                  <div className="flex items-center gap-2 flex-wrap">
                    {activeTurnRole === 'host' && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4] bg-[#EAF2EE] dark:bg-[#143326] px-2.5 py-0.5 rounded-md">
                        <Sparkles className="w-3 h-3 text-[#F07842]" />
                        <span>الدور الحالي</span>
                      </span>
                    )}
                    {isGuest && renderOpponentProfileButton(true)}
                    {isGuest && renderOpponentFriendButton(true)}
                  </div>
                  </div>
                </div>
                <div className="text-left shrink-0">
                  <AnimatedScoreCounter
                    value={hostTeam.score}
                    animateOnMount={false}
                    motionEnabled={effects.motion && effects.correct}
                    showDeltaBadge={effects.correct}
                    className="font-mono tabular-nums text-3xl font-extrabold leading-none"
                    style={{ color: getAdaptiveTextColor(hostTeam.color, isDark) }}
                  />
                  <div className="text-[10px] font-medium text-[#52574E] dark:text-[#B5BFB7] mt-1">نقطة</div>
                </div>
              </div>

              {/* GUEST SCORE CARD */}
              <div
                className={`relative overflow-hidden p-4 rounded-2xl border-2 transition-all flex items-center justify-between gap-3 ${
                  activeTurnRole === 'guest'
                    ? 'bg-[#FFFDF9] dark:bg-[#1E2722] shadow-md'
                    : 'bg-[#F7F8F1]/80 dark:bg-[#1E2722]/80 border-[#E5E8DD] dark:border-[#2B3830] opacity-90'
                }`}
                style={{ borderColor: activeTurnRole === 'guest' ? guestTeam.color : isDark ? '#2B3830' : '#E5E8DD' }}
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 top-0 h-1.5"
                  style={{ backgroundColor: activeTurnRole === 'guest' ? guestTeam.color : 'transparent' }}
                />
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative shrink-0">
                    <PlayerAvatar
                      displayName={hasGuest ? guestDisplayName : 'ض'}
                      photoURL={hasGuest ? guestPublicProfile?.photoURL : null}
                      avatarPreset={hasGuest ? guestPublicProfile?.avatarPreset : null}
                      frameId={hasGuest ? guestPublicProfile?.rewards?.equippedFrameId : null}
                      size="sm"
                    />
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#FFFDF9] dark:ring-[#1E2722] ${
                        isGuestOnlineNow ? 'bg-emerald-500' : 'bg-amber-400'
                      }`}
                    />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                        {guestDisplayName}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#FEF2EC] dark:bg-[#2F1D16] text-[#D9632E] dark:text-[#FF9E70]">
                        الضيف
                      </span>
                      {isGuest && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#F07842] text-white">
                          أنت
                        </span>
                      )}
                    </div>
                    {hasGuest && guestPublicProfile?.rewards && (
                      <div className="text-[10px] font-bold text-[#52574E] dark:text-[#B5BFB7] flex items-center gap-1.5 flex-wrap">
                        <span>{getTitleRewardLabel(guestPublicProfile.rewards.equippedTitleId) || 'لاعب نِزال'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">مستوى {computeLevelFromXp(guestPublicProfile.rewards.xp).level}</span>
                      </div>
                    )}
                  <div className="flex items-center gap-2 flex-wrap">
                    {activeTurnRole === 'guest' && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#D9632E] dark:text-[#FF9E70] bg-[#FEF2EC] dark:bg-[#2F1D16] px-2.5 py-0.5 rounded-md">
                        <Sparkles className="w-3 h-3 text-[#F07842]" />
                        <span>الدور الحالي</span>
                      </span>
                    )}
                    {isHost && hasGuest && renderOpponentProfileButton(true)}
                    {isHost && hasGuest && renderOpponentFriendButton(true)}
                  </div>
                  </div>
                </div>
                <div className="text-left shrink-0">
                  <AnimatedScoreCounter
                    value={guestTeam.score}
                    animateOnMount={false}
                    motionEnabled={effects.motion && effects.correct}
                    showDeltaBadge={effects.correct}
                    className="font-mono tabular-nums text-3xl font-extrabold leading-none"
                    style={{ color: getAdaptiveTextColor(guestTeam.color, isDark) }}
                  />
                  <div className="text-[10px] font-medium text-[#52574E] dark:text-[#B5BFB7] mt-1">نقطة</div>
                </div>
              </div>
            </div>

            {/* Smooth Animated Turn Indicator */}
            <AnimatePresence mode="wait">
              <motion.div
                key={`turn-${currentRoom.turnNumber || 1}-${activeTurnRole}`}
                initial={effects.motion ? { opacity: 0, y: -6 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={effects.motion ? { opacity: 0, y: 6 } : undefined}
                transition={{ duration: 0.22 }}
                className="rounded-2xl p-3 sm:p-4 border flex flex-col sm:flex-row items-center justify-between gap-2"
                style={{
                  backgroundColor: isMyTurn
                    ? isDark ? '#143326' : '#EAF2EE'
                    : isDark ? '#1E2722' : '#F7F8F1',
                  borderColor: isMyTurn
                    ? isDark ? 'rgba(92, 224, 164, 0.45)' : '#14543D'
                    : isDark ? '#2B3830' : '#E5E8DD',
                }}
              >
                <div className="flex items-center gap-2.5 text-center sm:text-right">
                  <span
                    className="w-8 h-8 rounded-xl text-white flex items-center justify-center shrink-0 shadow-2xs"
                    style={{ backgroundColor: currentTurnColor }}
                  >
                    <ArrowLeftRight className="w-4 h-4" />
                  </span>
                  <div>
                    <div className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      {isMyTurn
                        ? 'دورك الآن! اختر سؤالاً من اللوحة'
                        : `الدور الآن: ${currentTurnPlayerName} (${activeTurnRole === 'host' ? 'المضيف' : 'الضيف'})`}
                    </div>
                    <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                      {isMyTurn
                        ? 'اضغط على قيمة النقاط المناسبة ليظهر السؤال لك ولخصمك ثم أرسل إجابتك.'
                        : 'لوحة الأسئلة للعرض فقط حتى يختار خصمك ويجيب على سؤاله.'}
                    </div>
                  </div>
                </div>
                <span className="font-mono tabular-nums text-xs font-bold px-3 py-1 rounded-lg bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C] dark:text-[#F1F4EE] shrink-0">
                  الدور #{currentRoom.turnNumber || 1}
                </span>
              </motion.div>
            </AnimatePresence>

            {/* Last Resolved Turn Summary Strip */}
            {currentRoom.lastResolvedTurn && (
              <div
                className={`rounded-2xl p-3 sm:p-4 border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs ${
                  currentRoom.lastResolvedTurn.isCorrect
                    ? 'bg-[#EAF2EE]/65 dark:bg-[#143326]/65 border-[#14543D]/25 dark:border-[#5CE0A4]/30'
                    : 'bg-[#FEF2EC]/65 dark:bg-[#2F1D16]/65 border-[#F07842]/25'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center gap-1.5 flex-wrap">
                    <span>آخر جولة:</span>
                    <span>{currentRoom.lastResolvedTurn.actorName}</span>
                    <span>•</span>
                    <span>
                      {currentRoom.lastResolvedTurn.subcategoryName} (
                      {currentRoom.lastResolvedTurn.points} نقطة)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        currentRoom.lastResolvedTurn.isCorrect
                          ? 'bg-[#14543D] text-white'
                          : 'bg-[#F07842] text-white'
                      }`}
                    >
                      {currentRoom.lastResolvedTurn.isCorrect
                        ? `صحيحة (+${currentRoom.lastResolvedTurn.earnedPoints})`
                        : 'خاطئة (0)'}
                    </span>
                  </div>
                  <div className="text-[#52574E] dark:text-[#B5BFB7]">
                    الإجابة المرسلة: «{currentRoom.lastResolvedTurn.submittedAnswer}» — الإجابة المعتمدة:{' '}
                    <strong className="text-[#1B1F1C] dark:text-[#F1F4EE]">
                      {currentRoom.lastResolvedTurn.correctAnswer}
                    </strong>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 6-Category × 5-Tier Board */}
          <section
            aria-label="لوحة الأسئلة المباشرة"
            className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-3 sm:p-5 lg:p-6 shadow-xs space-y-4"
          >
            {/* Mobile / Tablet 2-3 Columns */}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 lg:hidden">
              {onlineBoardColumns.map((col, cIdx) => {
                const isWkCol = isWalaKalimaCategory({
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
                  <div key={`mob_${cIdx}`} className="flex flex-col gap-2 min-w-0">
                    <div
                      className="relative overflow-hidden rounded-2xl p-2.5 border text-center flex flex-col items-center justify-between gap-1.5 min-h-[100px]"
                      style={{ backgroundColor: colSurface.backgroundColor, borderColor: colSurface.borderColor }}
                    >
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 top-0 h-1"
                        style={{ backgroundColor: isWkCol ? '#F07842' : col.accentColor }}
                      />
                      <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4] max-w-full pt-0.5">
                        <CategoryIcon iconName={col.iconName} color={colSurface.accentTextColor} className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{col.mainCategoryName}</span>
                      </div>
                      <div className="font-display font-bold text-sm text-[#1B1F1C] dark:text-[#F1F4EE] line-clamp-2 leading-snug">
                        {col.subName}
                      </div>
                      <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FFFFFF]/90 dark:bg-[#171E1A]/90 border border-[#E5E8DD] dark:border-[#2B3830] text-[10px] font-bold text-[#1B1F1C] dark:text-[#F1F4EE] max-w-full">
                        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: col.ownerColor }} />
                        <span className="truncate">{col.ownerLabel}</span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      {POINT_TIERS.map((points) => {
                        const tileKey = `${col.subId}__${points}`;
                        const isUsed = (currentRoom.usedTileKeys || []).includes(tileKey);
                        const isActiveSelected =
                          isBlockingActiveQuestion(currentRoom.activeQuestion) &&
                          currentRoom.activeQuestion?.tileKey === tileKey;
                        const slot = !isUsed && !isWkCol && isMyTurn ? findSlotForTile(col.subId, col.subName, points, tileKey) : null;
                        const isExhausted = Boolean(!isWkCol && slot && !slot.question && slot.isExhausted);
                        const canClick =
                          isMyTurn &&
                          !isUsed &&
                          !isBlockingActiveQuestion(currentRoom.activeQuestion) &&
                          !isExhausted;

                        return (
                          <button
                            key={`mob_${col.subId}_${points}`}
                            type="button"
                            disabled={!canClick}
                            onClick={() => void handleTurnTileClick(col.subId, col.subName, points, tileKey)}
                            className={`min-h-[46px] h-12 rounded-xl border font-mono tabular-nums text-base font-extrabold transition-all flex items-center justify-center gap-1 select-none ${
                              isUsed
                                ? 'bg-[#F3F5E9]/70 dark:bg-[#1E2722]/70 border-[#E5E8DD]/70 dark:border-[#2B3830]/70 text-[#666B62]/60 dark:text-[#8E9A92]/60 cursor-not-allowed'
                                : isActiveSelected
                                ? 'bg-[#FEF2EC] dark:bg-[#2F1D16] border-[#F07842] text-[#D9602B] dark:text-[#FF9E70] ring-2 ring-[#F07842]/30'
                                : canClick
                                ? 'bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#F07842] border-[#E5E8DD] dark:border-[#2B3830] hover:border-[#F07842] text-[#1B1F1C] dark:text-[#F1F4EE] hover:text-white cursor-pointer active:scale-[0.98]'
                                : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C]/75 dark:text-[#F1F4EE]/75 cursor-not-allowed'
                            }`}
                          >
                            {isUsed ? (
                              <>
                                <Check className="w-3.5 h-3.5 shrink-0 opacity-60" />
                                <span className="line-through text-sm">{points}</span>
                              </>
                            ) : isExhausted ? (
                              <span className="text-[10px] font-sans font-bold text-[#F07842]">منتهية</span>
                            ) : (
                              <span>{points}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop 6-Column Board */}
            <div className="hidden lg:block overflow-x-auto pb-1">
              <div
                className="grid gap-3 min-w-[700px]"
                style={{
                  gridTemplateColumns: `repeat(${Math.max(1, onlineBoardColumns.length)}, minmax(136px, 1fr))`,
                }}
              >
                {onlineBoardColumns.map((col, idx) => {
                  const isWkCol = isWalaKalimaCategory({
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
                      key={idx}
                      className="relative overflow-hidden rounded-2xl p-3.5 border text-center flex flex-col items-center justify-between gap-2 min-h-[118px]"
                      style={{ backgroundColor: colSurface.backgroundColor, borderColor: colSurface.borderColor }}
                    >
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 top-0 h-1"
                        style={{ backgroundColor: isWkCol ? '#F07842' : col.accentColor }}
                      />
                      <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] pt-0.5">
                        <CategoryIcon iconName={col.iconName} color={colSurface.accentTextColor} className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{col.mainCategoryName}</span>
                      </div>
                      <div className="font-display font-bold text-sm sm:text-base text-[#1B1F1C] dark:text-[#F1F4EE] leading-snug line-clamp-2">
                        {col.subName}
                      </div>
                      <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#FFFFFF]/90 dark:bg-[#171E1A]/90 border border-[#E5E8DD] dark:border-[#2B3830] text-[10px] font-bold text-[#1B1F1C] dark:text-[#F1F4EE] max-w-full">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: col.ownerColor }} />
                        <span className="truncate max-w-[110px]">{col.ownerLabel}</span>
                      </div>
                    </div>
                  );
                })}

                {POINT_TIERS.map((points) => (
                  <React.Fragment key={points}>
                    {onlineBoardColumns.map((col) => {
                      const tileKey = `${col.subId}__${points}`;
                      const isUsed = (currentRoom.usedTileKeys || []).includes(tileKey);
                      const isActiveSelected =
                        isBlockingActiveQuestion(currentRoom.activeQuestion) &&
                        currentRoom.activeQuestion?.tileKey === tileKey;
                      const isWkCol = isWalaKalimaCategory({
                        subcategoryId: col.subId,
                        subcategoryName: col.subName,
                        mainCategoryName: col.mainCategoryName,
                      });
                      const slot = !isUsed && !isWkCol && isMyTurn ? findSlotForTile(col.subId, col.subName, points, tileKey) : null;
                      const isExhausted = Boolean(!isWkCol && slot && !slot.question && slot.isExhausted);
                      const canClick =
                        isMyTurn &&
                        !isUsed &&
                        !isBlockingActiveQuestion(currentRoom.activeQuestion) &&
                        !isExhausted;

                      return (
                        <button
                          key={`${col.subId}_${points}`}
                          type="button"
                          disabled={!canClick}
                          onClick={() => void handleTurnTileClick(col.subId, col.subName, points, tileKey)}
                          className={`h-18 md:h-20 rounded-2xl border font-mono tabular-nums text-xl md:text-2xl font-extrabold transition-all duration-150 flex flex-col items-center justify-center select-none ${
                            isUsed
                              ? 'bg-[#F3F5E9]/70 dark:bg-[#1E2722]/70 border-[#E5E8DD]/70 dark:border-[#2B3830]/70 text-[#666B62]/60 dark:text-[#8E9A92]/60 cursor-not-allowed'
                              : isActiveSelected
                              ? 'bg-[#FEF2EC] dark:bg-[#2F1D16] border-[#F07842] text-[#D9602B] dark:text-[#FF9E70] ring-2 ring-[#F07842]/30 shadow-sm'
                              : canClick
                              ? 'bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#F07842] border-[#E5E8DD] dark:border-[#2B3830] hover:border-[#F07842] text-[#1B1F1C] dark:text-[#F1F4EE] hover:text-white hover:-translate-y-0.5 hover:shadow-md cursor-pointer'
                              : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C]/75 dark:text-[#F1F4EE]/75 cursor-not-allowed'
                          }`}
                        >
                          {isUsed ? (
                            <div className="flex flex-col items-center leading-none gap-1">
                              <span className="line-through text-base md:text-xl">{points}</span>
                              <span className="text-[10px] font-sans font-semibold inline-flex items-center gap-0.5">
                                <Check className="w-3 h-3" /> مستخدم
                              </span>
                            </div>
                          ) : isExhausted ? (
                            <span className="text-[10px] font-sans font-bold text-[#F07842]">خلصت الجديدة</span>
                          ) : (
                            <span>{points}</span>
                          )}
                        </button>
                      );
                    })}
                  </React.Fragment>
                ))}
              </div>
            </div>
          </section>

          {/* Live Chronological Events & Answers History */}
          <section className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
                <h2 className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  سجل الأحداث والإجابات المباشر
                </h2>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                {recentEvents.length} حدث
              </span>
            </div>

            {recentEvents.length === 0 ? (
              <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">ستظهر جميع الاختيارات والإجابات والنتائج هنا مباشرة.</p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {recentEvents.map((ev, idx) => (
                  <div
                    key={ev.id || `${ev.type}_${ev.timestamp}_${idx}`}
                    className={`p-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      ev.type === 'answer_submitted'
                        ? ev.isCorrect
                          ? 'bg-[#EAF2EE]/55 dark:bg-[#143326]/55 border-[#14543D]/25 dark:border-[#5CE0A4]/30'
                          : 'bg-[#FEF2EC]/55 dark:bg-[#2F1D16]/55 border-[#F07842]/25'
                        : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830]'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{ev.message}</div>
                      {ev.questionText && (
                        <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                          السؤال ({ev.subcategoryName || 'سؤال'}
                          {typeof ev.points === 'number' ? ` • ${ev.points} نقطة` : ''}): {ev.questionText}
                        </div>
                      )}
                    </div>
                    <span className="text-[10px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7] shrink-0">
                      {formatEventTime(ev.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <MatchReactionsPanel
            roomCode={currentRoom.code}
            reactions={currentRoom.reactions}
            onSendReaction={async (reactionId) => {
              const updated = await sendRoomReaction(
                currentRoom.code,
                reactionId,
                user,
                isSpectator ? 'spectator' : myRole || 'unknown'
              );
              applyRoomMutationSuccess(updated);
            }}
          />

          {/* SYNCHRONIZED WALA KALIMA MODAL FOR ACTIVE TURN PLAYER */}
          {(activeOnlineWkTile || currentRoom.activeQuestion?.isWalaKalima) && (() => {
            const aq = currentRoom.activeQuestion;
            const targetTeam = activeTurnRole === 'host' ? hostTeam : guestTeam;
            const wkTile = activeOnlineWkTile || {
              subId: aq?.subcategoryId || '',
              subName: aq?.subcategoryName || 'ولا كلمة',
              points: (aq?.points as PointValue) || 100,
              tileKey: aq?.tileKey || '',
            };
            return (
              <WalaKalimaBoardModal
                matchId={`online_${currentRoom.code}`}
                tileKey={wkTile.tileKey}
                subcategoryId={wkTile.subId}
                subcategoryName={wkTile.subName}
                initialPoints={wkTile.points}
                preferredDifficulty={POINT_TO_DIFFICULTY[wkTile.points]}
                activeTeam={{
                  id: targetTeam.id,
                  name: targetTeam.name,
                  color: targetTeam.color,
                  players: [currentTurnPlayerName],
                }}
                teams={currentRoom.teams}
                canControl={isMyTurn}
                settings={walaKalimaSettings}
                sharedOnlineSession={aq?.walaKalimaMeta || null}
                onOnlineSessionCreated={async (created) => {
                  if (!isMyTurn) return;
                  try {
                    const updated = await syncOnlineWalaKalimaState(currentRoom.code, {
                      tileKey: wkTile.tileKey,
                      questionId: created.sessionId,
                      subcategoryId: wkTile.subId,
                      subcategoryName: wkTile.subName,
                      category: 'ولا كلمة',
                      points: wkTile.points,
                      difficulty: POINT_TO_DIFFICULTY[wkTile.points],
                      questionText: `جولة ولا كلمة — ${created.contentTypeLabel}`,
                      correctAnswer: '',
                      isAnswerRevealed: false,
                      openedAt: Date.now(),
                      openedByHostId: myUid,
                      isWalaKalima: true,
                      walaKalimaMeta: {
                        sessionId: created.sessionId,
                        qrPath: created.qrPath,
                        teamId: created.teamId,
                        teamName: created.teamName,
                        playerName: created.playerName,
                        contentTypeLabel: created.contentTypeLabel,
                        status: created.status,
                        correctCount: created.correctCount,
                        skippedCount: created.skippedCount,
                        maxSkips: created.maxSkips,
                        remainingSkips: created.remainingSkips,
                        pointsPerCorrectWord: created.pointsPerCorrectWord,
                        earnedPoints: created.earnedPoints,
                        totalWords: created.totalWords,
                        timerSeconds: created.timerSeconds,
                        serverNow: created.serverNow,
                        startedAt: created.startedAt,
                        expiresAt: created.expiresAt,
                        endReason: created.endReason,
                      },
                    });
                    applyRoomMutationSuccess(updated);
                  } catch (e) {
                    handleRoomActionError(e, 'تعذر مزامنة جولة ولا كلمة.');
                  }
                }}
                onOnlineSessionStatusSync={async (status) => {
                  if (!isMyTurn || !currentRoom.activeQuestion?.isWalaKalima) return;
                  try {
                    const updated = await syncOnlineWalaKalimaState(currentRoom.code, {
                      ...currentRoom.activeQuestion,
                      walaKalimaMeta: {
                        ...currentRoom.activeQuestion.walaKalimaMeta,
                        sessionId: status.sessionId,
                        teamId: status.teamId,
                        teamName: status.teamName,
                        playerName: status.playerName,
                        contentTypeLabel: status.contentTypeLabel,
                        status: status.status,
                        correctCount: status.correctCount,
                        skippedCount: status.skippedCount,
                        maxSkips: status.maxSkips,
                        remainingSkips: status.remainingSkips,
                        pointsPerCorrectWord: status.pointsPerCorrectWord,
                        earnedPoints: status.earnedPoints,
                        totalWords: status.totalWords,
                        timerSeconds: status.timerSeconds,
                        serverNow: status.serverNow,
                        startedAt: status.startedAt,
                        expiresAt: status.expiresAt,
                        endReason: status.endReason,
                      },
                    });
                    applyRoomMutationSuccess(updated);
                  } catch {
                    // periodic live sync tolerates transient failure
                  }
                }}
                onCommitResult={async ({ earnedPoints, tileKey, sessionId }) => {
                  if (!isMyTurn) return;
                  try {
                    const updated = await commitOnlineWalaKalimaResult({
                      code: currentRoom.code,
                      tileKey,
                      sessionId,
                      earnedPoints: Math.max(0, earnedPoints),
                    });
                    applyRoomMutationSuccess(updated);
                    setActiveOnlineWkTile(null);
                  } catch (e) {
                    handleRoomActionError(e, 'تعذر اعتماد نتيجة ولا كلمة.');
                  }
                }}
                onCancel={async () => {
                  if (isMyTurn && currentRoom.activeQuestion?.isWalaKalima) {
                    try {
                      const updated = await syncOnlineWalaKalimaState(currentRoom.code, null);
                      applyRoomMutationSuccess(updated);
                    } catch (e) {
                      handleRoomActionError(e, 'تعذر إلغاء جولة ولا كلمة.');
                    }
                  }
                  setActiveOnlineWkTile(null);
                }}
              />
            );
          })()}

          {/* SYNCHRONIZED TOP 10 OR STANDARD TURN-BASED QUESTION MODAL */}
          {(() => {
            const rawAq =
              currentRoom.activeQuestion && !currentRoom.activeQuestion.isWalaKalima
                ? currentRoom.activeQuestion
                : null;
            if (rawAq?.isTop10 && rawAq.top10State) {
              return (
                <Top10RoundModal
                  mode="online"
                  tileKey={rawAq.tileKey}
                  subcategoryName={rawAq.subcategoryName}
                  points={rawAq.points as PointValue}
                  questionText={rawAq.questionText}
                  difficulty={rawAq.difficulty}
                  top10State={rawAq.top10State}
                  teams={currentRoom.teams.map((t, i) => ({
                    id: t.id,
                    name: t.name,
                    color: t.color || (i === 0 ? '#14543D' : '#F07842'),
                  }))}
                  timeLeft={modalTimeLeft}
                  timerDuration={onlineTimerTotal}
                  canInteract={Boolean(
                    !isSpectator &&
                      isMyActiveQuestionTurn &&
                      rawAq.top10State.phase !== 'completed'
                  )}
                  canEndEarly={Boolean(
                    !isSpectator &&
                      myRole &&
                      rawAq.top10State.phase === 'playing'
                  )}
                  isSpectator={isSpectator}
                  isSubmitting={isSubmittingAnswer}
                  errorMsg={errorMsg}
                  onSubmitGuess={handleTop10SubmitOnline}
                  onSkipTurn={handleTop10SkipOnline}
                  onEndQuestionEarly={handleEndTop10EarlyOnline}
                  onFinishRound={handleTop10DismissOnline}
                />
              );
            }
            const rawAqLegacyKey = rawAq
              ? `${currentRoom.code}__${rawAq.tileKey}__${rawAq.openedAt}`
              : '';
            const showActiveQuestionModal = Boolean(
              rawAq &&
                (isBlockingActiveQuestion(rawAq) || !dismissedLegacyKeys.includes(rawAqLegacyKey))
            );
            const showLocalResolvedModal = Boolean(!rawAq && activeResultModalTurn);
            if (!showActiveQuestionModal && !showLocalResolvedModal) return null;

            const cachedMeta =
              !rawAq && activeResultModalTurn?.tileKey
                ? lastOpenedQuestionMetaRef.current.get(
                    `${currentRoom.code}__${activeResultModalTurn.tileKey}`
                  )
                : undefined;

            const isResolved = showLocalResolvedModal
              ? true
              : Boolean(rawAq && (rawAq.submissionStatus === 'resolved' || rawAq.isAnswerRevealed));

            const modalSubcategoryName = rawAq
              ? rawAq.subcategoryName
              : activeResultModalTurn?.subcategoryName || 'سؤال';
            const modalPoints = rawAq ? rawAq.points : Number(activeResultModalTurn?.points || 0);
            const modalQuestionText = rawAq
              ? rawAq.questionText
              : activeResultModalTurn?.questionText || '';
            const modalMediaType = rawAq ? inferQuestionMediaType(rawAq) : cachedMeta?.mediaType;
            const modalImageUrl = rawAq ? rawAq.imageUrl : cachedMeta?.imageUrl;
            const modalAnswerImageUrl = isResolved
              ? rawAq
                ? rawAq.answerImageUrl
                : activeResultModalTurn?.answerImageUrl || cachedMeta?.answerImageUrl
              : undefined;
            const modalAudioUrl = rawAq ? rawAq.audioUrl : undefined;
            const modalAudioMaxPlays = rawAq ? rawAq.audioMaxPlays ?? null : null;
            const modalIsCorrect = rawAq
              ? Boolean(rawAq.isCorrect)
              : Boolean(activeResultModalTurn?.isCorrect);
            const modalEarnedPoints = rawAq
              ? rawAq.earnedPoints || rawAq.points
              : activeResultModalTurn?.earnedPoints || activeResultModalTurn?.points || 0;
            const modalSubmittedByName = rawAq
              ? rawAq.submittedByName
              : activeResultModalTurn?.actorName;
            const modalSubmittedAnswer = rawAq
              ? rawAq.submittedAnswer
              : activeResultModalTurn?.submittedAnswer;
            const modalCorrectAnswer = rawAq
              ? rawAq.correctAnswer
              : activeResultModalTurn?.correctAnswer || '';
            const modalExplanation = rawAq
              ? rawAq.explanation
              : activeResultModalTurn?.explanation;
            const modalTileKey = rawAq ? rawAq.tileKey : activeResultModalTurn?.tileKey || '';
            const modalOpenedAt = rawAq ? rawAq.openedAt : activeResultModalTurn?.timestamp || 0;

            const isAudioWaiting = !isResolved && modalMediaType === 'audio' && !onlineAudioReady;
            const questionOwnerName = rawAq
              ? rawAq.openedByName || currentTurnPlayerName
              : activeResultModalTurn?.openedByName ||
                activeResultModalTurn?.actorName ||
                currentTurnPlayerName;
            const amIOwnerWhoOpened = rawAq
              ? Boolean(myRole && rawAq.openedByRole === myRole) || (isResolved ? false : isMyTurn)
              : false;

            return (
              <div
                className="fixed inset-0 z-50 bg-[#1B1F1C]/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
                role="dialog"
                aria-modal="true"
                aria-label={`سؤال ${modalSubcategoryName} بقيمة ${modalPoints} نقطة`}
              >
                <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-t-3xl rounded-b-none sm:rounded-3xl overflow-hidden max-w-2xl w-full max-h-[94dvh] flex flex-col shadow-2xl">
                  {/* Modal Header */}
                  <div className="bg-[#1B1F1C] dark:bg-[#26322B] text-white px-3.5 sm:px-6 py-3 sm:py-4 flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
                      <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-white/10 text-white border border-white/15 truncate max-w-[160px] sm:max-w-none">
                        {modalSubcategoryName}
                      </span>
                      <span className="font-mono tabular-nums text-xs sm:text-sm font-bold text-white bg-[#F07842] px-2.5 py-1 rounded-lg">
                        {modalPoints} نقطة
                      </span>
                      <span className="text-[11px] font-bold text-white/80">
                        اختاره: {questionOwnerName}
                      </span>
                    </div>

                    {!isResolved && (() => {
                      const isTimerFrozen = Boolean(
                        rawAq?.activeLifelines?.some((e) => e.effectType === 'freeze_timer')
                      );
                      return (
                        <div
                          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl font-mono tabular-nums text-xs sm:text-sm font-bold ${
                            isTimerFrozen
                              ? 'bg-sky-500/90 text-white'
                              : isAudioWaiting
                              ? 'bg-white/15 text-white'
                              : modalTimeLeft === 0
                              ? 'bg-rose-600 text-white'
                              : modalTimeLeft <= 10
                              ? 'bg-[#F07842] text-white'
                              : 'bg-white/12 text-white'
                          }`}
                        >
                          <Clock className="w-4 h-4" />
                          <span>
                            {isTimerFrozen
                              ? 'مجمّد'
                              : isAudioWaiting
                              ? `متوقف (${modalTimeLeft}ث)`
                              : `${modalTimeLeft}ث`}
                          </span>
                        </div>
                      );
                    })()}
                  </div>

                  {!isResolved && (() => {
                    const isTimerFrozen = Boolean(
                      rawAq?.activeLifelines?.some((e) => e.effectType === 'freeze_timer')
                    );
                    return (
                      <div aria-hidden="true" className="h-1.5 w-full bg-[#E5E8DD] dark:bg-[#26322B] overflow-hidden shrink-0">
                        <div
                          className={`h-full transition-all duration-500 ease-linear ${
                            isTimerFrozen
                              ? 'bg-sky-500'
                              : modalTimeLeft === 0
                              ? 'bg-rose-600'
                              : modalTimeLeft <= 10
                              ? 'bg-[#F07842]'
                              : 'bg-[#14543D]'
                          }`}
                          style={{ width: `${isTimerFrozen ? 100 : onlineTimerRatio}%` }}
                        />
                      </div>
                    );
                  })()}

                  <div className="p-4 sm:p-6 md:p-7 overflow-y-auto space-y-4 sm:space-y-5 flex-1">
                    {/* Question Text & Media — Hidden while viewing the revealed answer; restored on «ارجع للسؤال» */}
                    {(!isResolved || peekResolvedQuestion) && (
                    <div className="bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4 sm:p-6 space-y-4 text-center">
                      <h3 className="font-display text-base sm:text-xl md:text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] leading-relaxed">
                        {modalQuestionText}
                      </h3>
                      {rawAq && getEffectiveQuestionPoints(modalPoints, rawAq.activeLifelines).multiplier > 1 && (
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/40 text-xs font-extrabold text-[#C24B18] dark:text-[#F69B71] font-mono tabular-nums">
                          <span>
                            قيمة السؤال الآن:{' '}
                            {getEffectiveQuestionPoints(modalPoints, rawAq.activeLifelines).effectivePoints}{' '}
                            نقطة (×{getEffectiveQuestionPoints(modalPoints, rawAq.activeLifelines).multiplier})
                          </span>
                        </div>
                      )}

                      {(!isResolved || peekResolvedQuestion) && modalMediaType === 'image' && modalImageUrl && (
                        onlineImageLoadFailed ? (
                          <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-rose-200 dark:border-rose-800/60 rounded-2xl p-4 flex items-center justify-between gap-3">
                            <span className="text-xs font-bold text-rose-800 dark:text-rose-200">تعذر تحميل صورة السؤال</span>
                            <button
                              type="button"
                              onClick={() => {
                                setOnlineImageLoadFailed(false);
                                setOnlineImageRetryNonce((n) => n + 1);
                              }}
                              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#F07842] text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>إعادة المحاولة</span>
                            </button>
                          </div>
                        ) : (
                          <div className="max-w-lg mx-auto rounded-2xl overflow-hidden border border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] p-2 space-y-2">
                            <div className="relative flex items-center justify-center">
                              <img
                                key={`${modalImageUrl}_${onlineImageRetryNonce}`}
                                src={modalImageUrl}
                                referrerPolicy="no-referrer"
                                alt="صورة السؤال"
                                onError={() => setOnlineImageLoadFailed(true)}
                                onClick={() => setOnlineZoomedImageUrl(modalImageUrl || null)}
                                className="w-full max-h-[180px] sm:max-h-72 object-contain rounded-xl cursor-zoom-in"
                              />
                              <button
                                type="button"
                                onClick={() => setOnlineZoomedImageUrl(modalImageUrl || null)}
                                className="absolute bottom-2 left-2 min-h-[36px] px-2.5 py-1 rounded-lg bg-[#1B1F1C]/85 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                              >
                                <ZoomIn className="w-3.5 h-3.5" />
                                <span>تكبير</span>
                              </button>
                            </div>
                          </div>
                        )
                      )}

                      {modalMediaType === 'audio' && modalAudioUrl && (
                        <QuestionAudioPlayer
                          audioUrl={modalAudioUrl}
                          maxPlays={modalAudioMaxPlays}
                          questionKey={`online_${currentRoom.code}_${modalTileKey}_${modalOpenedAt}`}
                          onReadyChange={(ready) => {
                            setOnlineAudioReady(ready);
                            if (ready && audioLoadingStartedAtRef.current) {
                              setOnlineAudioLoadWaitMs(Math.max(0, Date.now() - audioLoadingStartedAtRef.current));
                              audioLoadingStartedAtRef.current = null;
                            } else if (!ready && !audioLoadingStartedAtRef.current) {
                              audioLoadingStartedAtRef.current = Date.now();
                            }
                          }}
                        />
                      )}
                    </div>
                    )}

                    {/* Tactical Lifelines Bar (Online Multiplayer — Active Turn Owner Controls, Others View Live) */}
                    {rawAq && !isResolved && !rawAq.isTop10 && !rawAq.isWalaKalima && (() => {
                      const turnTeamIdx = activeTurnRole === 'host' ? 0 : 1;
                      const turnTeam = currentRoom.teams?.[turnTeamIdx];
                      const turnTeamId = turnTeam?.id || (activeTurnRole === 'host' ? 'team_1' : 'team_2');
                      const teamLifelines = getTeamSelectedLifelines(
                        onlineLifelines,
                        currentRoom.teamLifelineIds?.[turnTeamId]
                      );
                      const activeEffs = Array.isArray(rawAq.activeLifelines) ? rawAq.activeLifelines : [];
                      if (teamLifelines.length === 0 && activeEffs.length === 0) return null;
                      return (
                        <LifelinesBar
                          lifelines={teamLifelines}
                          teamId={turnTeamId}
                          teamName={turnTeam?.name || questionOwnerName}
                          usageMap={currentRoom.lifelineUsage}
                          activeEffects={activeEffs}
                          maxPerQuestion={lifelinesSettings.maxPerQuestion || 2}
                          disabled={!isMyTurn || isUsingLifeline || isSubmittingAnswer}
                          readOnlyMessage={!isMyTurn ? 'للعرض فقط — دور الخصم' : undefined}
                          onActivate={(lf) => void handleUseOnlineLifelineAction(lf)}
                        />
                      );
                    })()}

                    {/* ANSWER SUBMISSION OR RESOLVED VERIFICATION RESULT */}
                    {isResolved ? (
                      peekResolvedQuestion ? (
                        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
                          <button
                            type="button"
                            onClick={() => setPeekResolvedQuestion(false)}
                            className="w-full sm:w-auto min-h-[48px] px-7 py-3 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-sm font-bold cursor-pointer flex items-center justify-center gap-2 shadow-sm"
                          >
                            <Eye className="w-4 h-4" />
                            <span>العودة إلى الإجابة</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setPeekResolvedQuestion(false);
                              handleDismissResult();
                            }}
                            className="w-full sm:w-auto min-h-[48px] px-7 py-3 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] text-white text-sm font-bold cursor-pointer flex items-center justify-center gap-2"
                          >
                            <Check className="w-4 h-4" />
                            <span>متابعة إلى اللوحة</span>
                          </button>
                        </div>
                      ) : (
                      <div className="space-y-4">
                        <div className="flex justify-start">
                          <button
                            type="button"
                            onClick={() => setPeekResolvedQuestion(true)}
                            className="min-h-[44px] pl-5 pr-2.5 py-2 rounded-full bg-[#C81010] hover:bg-[#A50D0D] active:scale-[0.98] text-white font-display text-sm sm:text-base font-extrabold inline-flex items-center gap-2.5 shadow-sm transition-all cursor-pointer"
                          >
                            <span className="w-7 h-7 rounded-full bg-white text-[#C81010] flex items-center justify-center shrink-0">
                              <ChevronRight className="w-4 h-4 stroke-[3]" />
                            </span>
                            <span>ارجع للسؤال</span>
                          </button>
                        </div>
                        <div
                          className={`p-4 sm:p-5 rounded-2xl border-2 text-center space-y-2.5 ${
                            modalIsCorrect
                              ? 'bg-[#EAF2EE] dark:bg-[#143326] border-[#14543D] dark:border-[#5CE0A4]/50'
                              : 'bg-[#FEF2EC] dark:bg-[#2F1D16] border-[#F07842]'
                          }`}
                        >
                          <div className="flex items-center justify-center gap-2">
                            {modalIsCorrect ? (
                              <CheckCircle2 className="w-6 h-6 text-[#14543D] dark:text-[#5CE0A4]" />
                            ) : (
                              <ShieldAlert className="w-6 h-6 text-[#D9632E] dark:text-[#FF9E70]" />
                            )}
                            <span
                              className={`font-display text-lg sm:text-xl font-bold ${
                                modalIsCorrect ? 'text-[#14543D] dark:text-[#5CE0A4]' : 'text-[#D9632E] dark:text-[#FF9E70]'
                              }`}
                            >
                              {modalIsCorrect
                                ? `إجابة صحيحة! (+${modalEarnedPoints} نقطة)`
                                : 'إجابة خاطئة (0 نقطة)'}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-right">
                            <div className="p-3 rounded-xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830]">
                              <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                                إجابة {modalSubmittedByName || questionOwnerName}:
                              </div>
                              <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] mt-0.5">
                                {modalSubmittedAnswer || '—'}
                              </div>
                            </div>
                            <div className="p-3 rounded-xl bg-white dark:bg-[#171E1A] border border-[#14543D]/30 dark:border-[#5CE0A4]/35">
                              <div className="text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4]">
                                الإجابة الصحيحة المعتمدة:
                              </div>
                              <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] mt-0.5">
                                {modalCorrectAnswer}
                              </div>
                            </div>
                          </div>

                          {modalAnswerImageUrl && (
                            <div className="pt-2 flex justify-center">
                              <div className="relative inline-flex items-center justify-center rounded-xl overflow-hidden border border-[#14543D]/25 dark:border-[#5CE0A4]/30 bg-white dark:bg-[#171E1A] p-2">
                                <img
                                  src={modalAnswerImageUrl}
                                  referrerPolicy="no-referrer"
                                  alt="صورة الإجابة"
                                  onClick={() => setOnlineZoomedImageUrl(modalAnswerImageUrl)}
                                  className="max-h-[180px] sm:max-h-64 w-auto max-w-full object-contain rounded-lg cursor-zoom-in"
                                />
                                <button
                                  type="button"
                                  onClick={() => setOnlineZoomedImageUrl(modalAnswerImageUrl)}
                                  className="absolute bottom-2.5 left-2.5 min-h-[34px] px-2.5 py-1 rounded-lg bg-[#1B1F1C]/85 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                                >
                                  <ZoomIn className="w-3.5 h-3.5" />
                                  <span>تكبير</span>
                                </button>
                              </div>
                            </div>
                          )}

                          {modalExplanation && (
                            <p className="text-xs text-[#52574E] dark:text-[#B5BFB7] pt-1 leading-relaxed">
                              {modalExplanation}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
                          <div className="text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] bg-[#EAF2EE] dark:bg-[#143326] px-4 py-2.5 rounded-xl border border-[#14543D]/20 dark:border-[#5CE0A4]/30 w-full sm:w-auto text-center">
                            الدور التالي عند: {currentTurnPlayerName} ({activeTurnRole === 'host' ? 'المضيف' : 'الضيف'})
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setPeekResolvedQuestion(false);
                              handleDismissResult();
                            }}
                            className="w-full sm:w-auto min-h-[48px] px-7 py-3 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] text-white text-sm font-bold cursor-pointer flex items-center justify-center gap-2"
                          >
                            <Check className="w-4 h-4" />
                            <span>متابعة إلى اللوحة</span>
                          </button>
                        </div>
                      </div>
                      )
                    ) : amIOwnerWhoOpened ? (
                      <form onSubmit={handleSubmitPlayerAnswer} className="space-y-3">
                        <label className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                          اكتب إجابتك (يتم التحقق تلقائياً ومباشرة لدى الطرفين):
                        </label>
                        <div className="flex flex-col sm:flex-row gap-2.5">
                          <input
                            type="text"
                            autoFocus
                            value={answerDraft}
                            onChange={(e) => setAnswerDraft(e.target.value)}
                            disabled={isSubmittingAnswer}
                            placeholder="اكتب إجابتك هنا..."
                            className="flex-1 min-h-[48px] px-4 py-3 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border-2 border-[#E5E8DD] dark:border-[#2B3830] focus:bg-[#FFFFFF] dark:focus:bg-[#171E1A] focus:border-[#14543D] outline-none text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                          />
                          <button
                            type="submit"
                            disabled={!answerDraft.trim() || isSubmittingAnswer}
                            className="min-h-[48px] px-6 py-3 rounded-xl bg-[#F07842] hover:bg-[#D9632E] disabled:opacity-50 text-white text-sm font-bold cursor-pointer flex items-center justify-center gap-2 shrink-0"
                          >
                            <Send className="w-4 h-4" />
                            <span>{isSubmittingAnswer ? 'جاري التحقق...' : 'إرسال الإجابة'}</span>
                          </button>
                        </div>

                        <div className="flex justify-center pt-1">
                          <button
                            type="button"
                            disabled={isSubmittingAnswer}
                            onClick={() => void handleSkipCurrentQuestion()}
                            className="min-h-[42px] px-4 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer flex items-center gap-1.5"
                          >
                            <SkipForward className="w-3.5 h-3.5" />
                            <span>تخطي السؤال (0 نقطة)</span>
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-center space-y-1.5">
                        <div className="text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center gap-2">
                          <Clock className="w-4 h-4 text-[#F07842]" />
                          <span>
                            يكتب {questionOwnerName} إجابته الآن...
                          </span>
                        </div>
                        <p className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                          ستظهر الإجابة المرسلة والنتيجة والإجابة المعتمدة هنا فور إرسالها.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {onlineZoomedImageUrl && (currentRoom.activeQuestion || activeResultModalTurn) && (
            <div
              className="fixed inset-0 z-60 flex items-center justify-center p-3 sm:p-4 bg-[#1B1F1C]/92 backdrop-blur-xs"
              onClick={() => setOnlineZoomedImageUrl(null)}
              role="dialog"
              aria-modal="true"
            >
              <div
                className="relative max-w-5xl max-h-[92dvh] flex flex-col items-center gap-3"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => setOnlineZoomedImageUrl(null)}
                  className="self-end min-h-[44px] px-3.5 py-2 rounded-xl bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                  <span>إغلاق التكبير</span>
                </button>
                <img
                  src={onlineZoomedImageUrl}
                  referrerPolicy="no-referrer"
                  alt="صورة السؤال مكبرة"
                  className="max-h-[82dvh] max-w-[94vw] w-auto object-contain rounded-2xl border border-white/20 bg-[#FFFFFF] dark:bg-[#171E1A] p-2 shadow-2xl"
                />
              </div>
            </div>
          )}

          <InviteFriendsModal
            isOpen={isInviteModalOpen}
            onClose={() => setIsInviteModalOpen(false)}
            user={user}
            roomCode={currentRoom.code}
            canInviteToPlay={false}
            roomSnapshot={currentRoom}
          />

          {renderOpponentProfileModal()}
          {renderExitConfirmModal()}
        </div>
      </MotionConfig>
    );
  }

  // -------------------------------------------------------------
  // 4. RESULTS SCREEN
  // -------------------------------------------------------------
  const onlineOutcome = evaluateMatchOutcome(currentRoom.teams);
  const onlineCelebrationKey = `online_${currentRoom.code}_${currentRoom.updatedAt || currentRoom.usedTileKeys.length}_${onlineOutcome.sortedTeams
    .map((t) => `${t.id}:${t.score}`)
    .join('_')}`;

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        initial={effects.motion ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28 }}
        className="max-w-[840px] mx-auto px-3 sm:px-6 py-6 md:py-12 text-center space-y-6"
      >
        {renderQuotaBanner()}
        {toastNotification && (
          <div className="fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] max-w-md bg-[#14543D] text-[#FFFFFF] px-4 py-2.5 rounded-2xl shadow-lg border border-white/20 text-xs font-bold flex items-center justify-center gap-2 text-center">
            <BellRing className="w-4 h-4 text-[#F07842] shrink-0" />
            <span>{toastNotification}</span>
          </div>
        )}
        {errorMsg && !quotaState.paused && (
          <AlertBanner tone="error" onDismiss={() => setErrorMsg(null)}>
            {errorMsg}
          </AlertBanner>
        )}
        <div className="relative overflow-hidden bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-4 sm:p-8 md:p-11 space-y-6 shadow-xl">
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-1.5"
            style={{
              backgroundColor: onlineOutcome.isTie
                ? '#F59E0B'
                : onlineOutcome.isZeroScore
                ? isDark ? '#2B3830' : '#E5E8DD'
                : onlineOutcome.singleWinner?.color || '#F07842',
            }}
          />

          <MatchCelebrationHeader
            outcome={onlineOutcome}
            celebrationKey={onlineCelebrationKey}
            subtitleMeta={`منافسة أونلاين · غرفة ${currentRoom.code}`}
            effects={effects}
          />

          <div className="space-y-3 pt-1 max-w-lg mx-auto text-right">
            {onlineOutcome.sortedTeams.map((team, idx) => {
              const isTop = team.score === onlineOutcome.topScore && onlineOutcome.topScore > 0;
              const rankNum = onlineOutcome.teamRanks[idx] ?? idx + 1;
              const roleBadge = team.id === hostTeam.id ? 'المضيف' : 'الضيف';
              const isOpponentTeamRow =
                (team.id === hostTeam.id && isGuest) || (team.id === guestTeam.id && isHost && hasGuest);
              return (
                <div
                  key={team.id}
                  className={`p-4 rounded-2xl border flex items-center justify-between gap-3 flex-wrap ${
                    isTop ? 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#F07842]/50 shadow-sm' : 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#E5E8DD] dark:border-[#2B3830]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-9 h-9 rounded-xl flex items-center justify-center font-mono tabular-nums font-extrabold text-sm text-white shrink-0"
                      style={{ backgroundColor: team.color }}
                    >
                      #{rankNum}
                    </span>
                    <div className="min-w-0">
                      <div className="font-display font-bold text-sm sm:text-base text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                        {team.id === hostTeam.id ? hostDisplayName : guestDisplayName}
                      </div>
                      <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">{roleBadge}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 mr-auto">
                    {isOpponentTeamRow && renderOpponentProfileButton(false)}
                    {isOpponentTeamRow && renderOpponentFriendButton(false)}
                    <div className="font-mono text-xl sm:text-2xl font-extrabold shrink-0 flex items-center gap-1" style={{ color: getAdaptiveTextColor(team.color, isDark) }}>
                      <AnimatedScoreCounter
                        value={team.score}
                        animateOnMount
                        motionEnabled={effects.motion && effects.winner}
                        durationMs={600}
                      />
                      <span className="text-[11px] font-sans font-medium text-[#52574E] dark:text-[#B5BFB7]">نقطة</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {recentEvents.length > 0 && (
            <div className="pt-4 border-t border-[#E5E8DD] dark:border-[#2B3830] text-right space-y-2 max-w-xl mx-auto">
              <div className="text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] flex items-center gap-1.5">
                <History className="w-4 h-4" />
                <span>ملخص أحداث المباراة ({recentEvents.length})</span>
              </div>
              <div className="max-h-44 overflow-y-auto space-y-1.5">
                {recentEvents.slice(0, 12).map((ev, idx) => (
                  <div key={ev.id || `${ev.type}_${ev.timestamp}_${idx}`} className="p-2.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[11px] text-[#1B1F1C] dark:text-[#F1F4EE]">
                    {ev.message}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="pt-5 border-t border-[#E5E8DD] dark:border-[#2B3830] flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-center gap-3">
            {isHost ? (
              <button
                type="button"
                disabled={isRestartingGame}
                onClick={() => {
                  if (isRestartingGame) return;
                  setIsRestartingGame(true);
                  setErrorMsg(null);
                  setCategoryBrowserError(null);
                  void hostRestartGame(currentRoom.code)
                    .then((updated) => {
                      categoryQueueGenerationRef.current += 1;
                      pendingCategoryOpsRef.current = 0;
                      optimisticPicksRef.current = null;
                      setOptimisticMyPicks(null);
                      setActiveOnlineWkTile(null);
                      applyRoomMutationSuccess(updated);
                    })
                    .catch((e) => handleRoomActionError(e, 'تعذر بدء جولة جديدة.'))
                    .finally(() => setIsRestartingGame(false));
                }}
                className="w-full sm:w-auto min-h-[48px] px-6 py-3.5 rounded-xl bg-[#F07842] text-[#FFFFFF] text-sm font-bold hover:bg-[#D9632E] disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2 shadow-sm"
              >
                <RotateCcw className="w-4 h-4" />
                <span>{isRestartingGame ? 'جاري التجهيز...' : 'جولة جديدة بنفس الغرفة'}</span>
              </button>
            ) : (
              <div className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                {isSpectator
                  ? 'انتهت المباراة — كنت تشاهد هذه المواجهة كمشاهد.'
                  : 'بانتظار المضيف لبدء جولة جديدة.'}
              </div>
            )}

            {user && onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('achievements')}
                className="w-full sm:w-auto min-h-[48px] px-5 py-3.5 rounded-xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 text-[#14543D] dark:text-[#5CE0A4] hover:bg-[#DDECE4] dark:hover:bg-[#1B4232] text-sm font-bold cursor-pointer flex items-center justify-center gap-2"
              >
                <Award className="w-4 h-4 text-[#F07842]" />
                <span>المكافآت والإنجازات</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleLeaveRoom}
              className="w-full sm:w-auto min-h-[48px] px-6 py-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 text-sm font-bold cursor-pointer flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" />
              <span>{isSpectator ? 'مغادرة المشاهدة' : 'مغادرة الغرفة'}</span>
            </button>
          </div>
        </div>
        {renderOpponentProfileModal()}
      </motion.div>
    </MotionConfig>
  );
};
