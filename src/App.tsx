import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  auth,
  checkUserIsAdmin,
  signInWithGooglePopup,
  signOutUser,
} from './lib/firebase';
import {
  ContactSettings,
  DEFAULT_BRAND_NAME,
  MainCategoryMeta,
  PageView,
  QuestionDedupSettings,
  SUBCATEGORIES_PER_TEAM,
  SubcategoryItem,
  TeamConfig,
  TriviaQuestion,
  VisualEffectsSettings,
} from './types/game';
import {
  DEFAULT_VISUAL_EFFECTS_SETTINGS,
  fetchVisualEffectsSettingsFromFirestore,
  loadCachedVisualEffectsSettings,
} from './services/visualEffectsService';
import { fetchRewardsSettingsFromFirestore } from './services/rewardsSettingsService';
import { evaluateMatchOutcome } from './utils/matchOutcome';
import { normalizeQuestionTimerDuration } from './utils/timerDuration';
import {
  DEFAULT_SUBCATEGORIES,
  MAIN_CATEGORIES,
  TEAM_COLOR_OPTIONS,
} from './data/categoriesAndSeed';
import {
  DEFAULT_CONTACT_SETTINGS,
  cleanupRemovedMoviesCategoryInFirestore,
  convertExistingQuestionsToDirectInFirestore,
  enrichQuestionsWithBuiltinAcceptedAnswers,
  fetchActiveSubcategories,
  fetchAllQuestionsForAdmin,
  fetchAllSubcategoriesForAdmin,
  fetchContactSettingsFromFirestore,
  fetchDeletedBuiltinQuestionIds,
  fetchMainCategoriesFromFirestore,
  isQuestionsCacheInvalidatedSince,
  loadExpandedQuestionsBank,
  markQuestionsCacheInvalidatedByAdmin,
  matchesSubcategoryQuestion,
  mergeActiveQuestionsWithManifest,
  readPersistentActiveSubcategories,
  readPersistentActiveSubcategoriesAsync,
  readPersistentAdminSubcategories,
  readPersistentAdminSubcategoriesAsync,
  readPersistentContactSettings,
  readPersistentDeletedBuiltinIdsFallback,
  readPersistentMainCategories,
  recordGameSessionInFirestore,
  seedInitialQuestionsToFirestore,
} from './services/questionService';
import { DEFAULT_QUESTION_DEDUP_SETTINGS } from './utils/questionDedupLogic';
import {
  fetchQuestionDedupSettingsFromFirestore,
  flushPendingSeenQuestions,
  getCachedSeenIdsForUser,
  recordQuestionSeenForUser,
  subscribeToUserSeenQuestions,
} from './services/seenQuestionsService';
import {
  enqueuePendingOfflineMatch,
  flushPendingOfflineMatches,
} from './services/offlineMatchSync';
import { Navbar } from './components/Navbar';
import { AuthModal } from './components/AuthModal';
import { Footer } from './components/Footer';
import { EndGameConfirmModal } from './components/EndGameConfirmModal';
import { NewCategoriesModal } from './components/NewCategoriesModal';
import {
  buildNewAndUpdatedCategoriesFeed,
  computeNewCategoriesFeedSignature,
  markNewCategoriesSignatureSeen,
  readSeenNewCategoriesSignature,
} from './utils/newCategoriesFeed';
import { HomePage } from './pages/HomePage';
import { CategorySelectionPage } from './pages/CategorySelectionPage';
import { GameBoardPage } from './pages/GameBoardPage';
import { ResultsPage } from './pages/ResultsPage';
import { HowToPlayPage } from './pages/HowToPlayPage';
import { WalaKalimaPlayerPage } from './pages/WalaKalimaPlayerPage';
import {
  DEFAULT_WALA_KALIMA_SETTINGS,
  isWalaKalimaCategory,
  isWalaKalimaOptionEnabled,
  resolveWalaKalimaContentType,
  WalaKalimaSettings,
} from './types/walaKalima';
import { fetchWalaKalimaPublicConfig } from './services/walaKalimaService';
import {
  clearStoredPublicCatalogEtag,
  fetchPublicCatalogBootstrap,
  PublicCatalogBootstrapResult,
  revalidatePublicCatalogInBackground,
} from './services/publicBootstrapService';
import { invalidateSharedPublicCatalogBestEffort } from './utils/publicCatalogInvalidation';

import { lazyWithRetry } from './utils/lazyWithRetry';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';

// Code-split online-only & admin pages to keep initial bundle light
const AdminDashboardPage = lazyWithRetry(() =>
  import('./pages/AdminDashboardPage').then((m) => ({
    default: m.AdminDashboardPage,
  }))
);
const ContactPage = lazyWithRetry(() =>
  import('./pages/ContactPage').then((m) => ({ default: m.ContactPage }))
);
const MyQuestionListsPage = lazyWithRetry(() =>
  import('./pages/MyQuestionListsPage').then((m) => ({
    default: m.MyQuestionListsPage,
  }))
);
const OnlineMultiplayerPage = lazyWithRetry(() =>
  import('./pages/OnlineMultiplayerPage').then((m) => ({
    default: m.OnlineMultiplayerPage,
  }))
);
const MyMatchesPage = lazyWithRetry(() =>
  import('./pages/MyMatchesPage').then((m) => ({
    default: m.MyMatchesPage,
  }))
);
const FriendsPage = lazyWithRetry(() =>
  import('./pages/FriendsPage').then((m) => ({
    default: m.FriendsPage,
  }))
);
const PlayerProfilePage = lazyWithRetry(() =>
  import('./pages/PlayerProfilePage').then((m) => ({
    default: m.PlayerProfilePage,
  }))
);
const AchievementsPage = lazyWithRetry(() =>
  import('./pages/AchievementsPage').then((m) => ({
    default: m.AchievementsPage,
  }))
);
const LeaderboardPage = lazyWithRetry(() =>
  import('./pages/LeaderboardPage').then((m) => ({
    default: m.LeaderboardPage,
  }))
);
import { ResumeMatchModal } from './components/ResumeMatchModal';
import { UserGameMatch } from './types/match';
import {
  saveMatchProgressToFirestore,
  fetchActiveIncompleteMatch,
  fetchAllMatchesForUser,
  markMatchAbandoned,
  markMatchCompleted,
  generateMatchId,
} from './services/matchService';
import { soundFX } from './services/soundEffects';
import {
  PRESENCE_HEARTBEAT_INTERVAL_MS,
  markPresenceOfflineNow,
  refreshCachedAuthToken,
  sendOfflineKeepaliveBeacon,
  sendPresenceHeartbeat,
  setExplicitPresence,
  subscribeToMyPlayerProfile,
  syncPublicPlayerProfile,
} from './services/presenceService';
import { syncMyProfileStats } from './services/profileService';
import { PlayerProfile, PresenceStatus } from './types/social';
import {
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
} from './utils/firestoreDiagnostics';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallBanner } from './components/PWAInstallButton';
import { OfflineSyncModal } from './components/OfflineSyncModal';
import {
  OfflineDataStatus,
  clearOfflineDatasetSnapshots,
  getOfflineDataStatus,
  loadActiveOfflineDataset,
  precacheOfflineMediaInBackground,
  syncOfflineDatasetAtomically,
} from './services/offlineStore';
import { NizalLoadingScreen } from './components/NizalLoadingScreen';

type GamePlayMode = 'offline_local' | 'online_cloud' | null;

function PageFallback() {
  return (
    <NizalLoadingScreen
      variant="section"
      message="جاري تحميل الصفحة..."
      subMessage=""
    />
  );
}

export const DEFAULT_TEAM_TEMPLATES: Omit<TeamConfig, 'score'>[] = [
  {
    id: 'team-1',
    name: 'فريق طويق',
    color: '#14543D',
    players: ['سعود', 'فهد'],
  },
  {
    id: 'team-2',
    name: 'فريق الصقور',
    color: '#F07842',
    players: ['خالد', 'عبدالله'],
  },
  {
    id: 'team-3',
    name: 'فريق العارض',
    color: '#1E3A5F',
    players: ['سلطان', 'نواف'],
  },
  {
    id: 'team-4',
    name: 'فريق النخبة',
    color: '#8C2D38',
    players: ['فيصل', 'تركي'],
  },
];

const INITIAL_TEAMS: TeamConfig[] = DEFAULT_TEAM_TEMPLATES.slice(0, 2).map(
  (t) => ({
    ...t,
    score: 0,
  })
);

const GAME_SESSION_STORAGE_KEY = 'nizal_game_session_v1';
const VALID_PAGES: PageView[] = [
  'home',
  'categories',
  'setup',
  'board',
  'results',
  'contact',
  'admin',
  'my_lists',
  'online_multiplayer',
  'my_matches',
  'friends',
  'profile',
  'achievements',
  'leaderboard',
  'how_to_play',
];

interface SavedGameSession {
  activePage?: PageView;
  playMode?: GamePlayMode;
  isGameLocked?: boolean;
  teams?: TeamConfig[];
  teamSubcategoryIds?: Record<string, string[]>;
  selectingTeamIndex?: number;
  timerDuration?: number;
  activeTeamIndex?: number;
  usedTileKeys?: string[];
  roundUsedQuestionIds?: string[];
  usedQuestionIds?: string[];
}

function loadSavedGameSession(): SavedGameSession {
  try {
    const raw = localStorage.getItem(GAME_SESSION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// Sanitize per-team subcategory IDs: resolve against activeSubcategories, cap at 3 per team, and strictly forbid duplicates across teams
function sanitizeTeamSubcategoryPicks(
  rawMap: Record<string, string[]> | undefined,
  currentTeams: TeamConfig[],
  availableSubs: SubcategoryItem[]
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const globallyClaimedIds = new Set<string>();
  const subById = new Map<string, SubcategoryItem>();
  availableSubs.forEach((s) => subById.set(s.id, s));

  for (const team of currentTeams) {
    const rawList =
      rawMap && Array.isArray(rawMap[team.id]) ? rawMap[team.id] : [];
    const cleanForTeam: string[] = [];

    for (const token of rawList) {
      if (cleanForTeam.length >= SUBCATEGORIES_PER_TEAM) break;
      const trimmed = String(token || '').trim();
      if (!trimmed) continue;

      let matchedSub = subById.get(trimmed);
      if (!matchedSub) {
        matchedSub = availableSubs.find(
          (s) =>
            s.name === trimmed || matchesSubcategoryQuestion(trimmed, s.name)
        );
      }

      if (availableSubs.length > 0) {
        if (!matchedSub) continue;
        if (globallyClaimedIds.has(matchedSub.id)) continue;
        globallyClaimedIds.add(matchedSub.id);
        cleanForTeam.push(matchedSub.id);
      } else {
        if (globallyClaimedIds.has(trimmed)) continue;
        globallyClaimedIds.add(trimmed);
        cleanForTeam.push(trimmed);
      }
    }

    result[team.id] = cleanForTeam;
  }

  return result;
}

export default function App() {
  const [brandName, setBrandName] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('trivia_brand_name');
      if (!saved || saved === 'ميدان التحدي') {
        localStorage.setItem('trivia_brand_name', DEFAULT_BRAND_NAME);
        return DEFAULT_BRAND_NAME;
      }
      return saved;
    } catch {
      return DEFAULT_BRAND_NAME;
    }
  });

  const [initialRoomCode, setInitialRoomCode] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('room') || params.get('join') || null;
    } catch {
      return null;
    }
  });

  const [initialJoinRole, setInitialJoinRole] = useState<'player' | 'spectator'>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('role') === 'spectator' ? 'spectator' : 'player';
    } catch {
      return 'player';
    }
  });
  const [autoJoinNonce, setAutoJoinNonce] = useState<number>(0);

  const [onlineActivity, setOnlineActivity] = useState<{
    status: 'online' | 'in_lobby' | 'in_match';
    roomCode: string | null;
  }>({ status: 'online', roomCode: null });

  const [activePage, setActivePage] = useState<PageView>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('room') || params.get('join')) return 'online_multiplayer';
    } catch {
      // ignore
    }
    const saved = loadSavedGameSession().activePage;
    return saved && VALID_PAGES.includes(saved) ? saved : 'home';
  });

  const activePageRef = useRef<PageView>(activePage);
  activePageRef.current = activePage;

  const [initialMainCategoryId, setInitialMainCategoryId] =
    useState<string | null>(null);

  // Firebase Auth & Admin State
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [pendingExitTarget, setPendingExitTarget] = useState<PageView | null>(null);
  const [isNewCategoriesModalOpen, setIsNewCategoriesModalOpen] = useState(false);
  const [myPlayerProfile, setMyPlayerProfile] = useState<PlayerProfile | null>(null);
  const [viewingProfileUid, setViewingProfileUid] = useState<string | null>(null);

  // Mandatory Login Target & Resume Match State
  const [pendingPlayTarget, setPendingPlayTarget] = useState<PageView | null>(
    null
  );
  const [currentMatchId, setCurrentMatchId] = useState<string | null>(null);
  const [incompleteMatch, setIncompleteMatch] =
    useState<UserGameMatch | null>(null);
  const [isResumeModalOpen, setIsResumeModalOpen] = useState<boolean>(false);
  const activeQuestionSavedRef = useRef<any | null>(null);

  // Firestore Questions, Categories & Contact Settings State
  const [allQuestions, setAllQuestions] = useState<TriviaQuestion[]>([]);
  const [mainCategories, setMainCategories] = useState<MainCategoryMeta[]>(
    () => readPersistentMainCategories() || MAIN_CATEGORIES
  );
  const [subcategories, setSubcategories] = useState<SubcategoryItem[]>(
    () => readPersistentActiveSubcategories() || DEFAULT_SUBCATEGORIES
  );
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [initialMinSplashDone, setInitialMinSplashDone] = useState(false);
  const [contactSettings, setContactSettings] = useState<ContactSettings>(
    () => readPersistentContactSettings() || DEFAULT_CONTACT_SETTINGS
  );
  const [questionDedupSettings, setQuestionDedupSettings] =
    useState<QuestionDedupSettings>(DEFAULT_QUESTION_DEDUP_SETTINGS);
  const [visualEffectsSettings, setVisualEffectsSettings] =
    useState<VisualEffectsSettings>(() => loadCachedVisualEffectsSettings());
  const [walaKalimaSettings, setWalaKalimaSettings] =
    useState<WalaKalimaSettings>(DEFAULT_WALA_KALIMA_SETTINGS);
  const [wkQrParams, setWkQrParams] = useState<{
    sessionId: string;
    qrToken: string;
  } | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const s = params.get('wkSession')?.trim();
      const t = params.get('wkToken')?.trim() || '';
      if (s) {
        return { sessionId: s, qrToken: t };
      }
    } catch {
      // ignore
    }
    return null;
  });
  const [seenQuestionIds, setSeenQuestionIds] = useState<Set<string>>(
    () => new Set()
  );
  const { isOnline } = useOnlineStatus();

  const [playMode, setPlayMode] = useState<GamePlayMode>(() => {
    const saved = loadSavedGameSession().playMode;
    return saved === 'offline_local' || saved === 'online_cloud' ? saved : null;
  });

  const [offlineStatus, setOfflineStatus] = useState<OfflineDataStatus>({
    ready: false,
    syncing: false,
    questionsCount: 0,
    categoriesCount: 0,
    subcategoriesCount: 0,
    syncedAt: null,
    source: null,
    mediaUrlsCached: 0,
    mediaUrlsTotal: 0,
  });

  const [offlineModalMode, setOfflineModalMode] = useState<
    'needs_initial_download' | 'online_required_for_multiplayer' | null
  >(null);

  const hasSyncedInitialSnapshotRef = useRef(false);
  const deletedBuiltinIdsCountRef = useRef(0);
  const mainCategoriesRef = useRef<MainCategoryMeta[]>(mainCategories);
  mainCategoriesRef.current = mainCategories;
  const subcategoriesRef = useRef<SubcategoryItem[]>(subcategories);
  subcategoriesRef.current = subcategories;
  const allQuestionsRef = useRef<TriviaQuestion[]>(allQuestions);
  allQuestionsRef.current = allQuestions;
  const playModeRef = useRef<GamePlayMode>(playMode);
  playModeRef.current = playMode;
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const isAdminRef = useRef<boolean>(isAdmin);
  isAdminRef.current = isAdmin;
  const isOnlineRef = useRef<boolean>(isOnline);
  isOnlineRef.current = isOnline;

  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);

  // Game Session State (Persisted across page refreshes)
  const [isGameLocked, setIsGameLocked] = useState<boolean>(() => {
    const saved = loadSavedGameSession().isGameLocked;
    return Boolean(saved);
  });
  const isGameLockedRef = useRef<boolean>(isGameLocked);
  isGameLockedRef.current = isGameLocked;

  const [teams, setTeams] = useState<TeamConfig[]>(() => {
    const saved = loadSavedGameSession().teams;
    if (Array.isArray(saved) && saved.length >= 2 && saved.length <= 4) {
      return saved.map((t, idx) => ({
        id: String(t.id || `team-${idx + 1}`),
        name: String(t.name ?? `الفريق ${idx + 1}`),
        color: String(
          t.color || TEAM_COLOR_OPTIONS[idx % TEAM_COLOR_OPTIONS.length].hex
        ),
        players: Array.isArray(t.players) ? t.players.map(String) : [],
        score: Number.isFinite(Number(t.score)) ? Number(t.score) : 0,
      }));
    }
    return INITIAL_TEAMS;
  });

  // Per-Team Selected Subcategory IDs (3 per team, linked to fixed subcategory IDs, no duplicates across teams)
  const [teamSubcategoryIds, setTeamSubcategoryIds] = useState<
    Record<string, string[]>
  >(() => {
    const savedSession = loadSavedGameSession();
    const initialTeams =
      Array.isArray(savedSession.teams) &&
      savedSession.teams.length >= 2 &&
      savedSession.teams.length <= 4
        ? savedSession.teams
        : INITIAL_TEAMS;

    if (
      savedSession.teamSubcategoryIds &&
      typeof savedSession.teamSubcategoryIds === 'object'
    ) {
      return sanitizeTeamSubcategoryPicks(
        savedSession.teamSubcategoryIds,
        initialTeams,
        DEFAULT_SUBCATEGORIES
      );
    }

    const emptyMap: Record<string, string[]> = {};
    initialTeams.forEach((t) => {
      emptyMap[t.id] = [];
    });
    return emptyMap;
  });

  const [selectingTeamIndex, setSelectingTeamIndex] = useState<number>(() => {
    const saved = loadSavedGameSession().selectingTeamIndex;
    return typeof saved === 'number' && saved >= 0 ? saved : 0;
  });

  const [timerDuration, setTimerDuration] = useState<number>(() => {
    const saved = loadSavedGameSession().timerDuration;
    return normalizeQuestionTimerDuration(saved, 60);
  });

  const [activeTeamIndex, setActiveTeamIndex] = useState<number>(() => {
    const saved = loadSavedGameSession().activeTeamIndex;
    return typeof saved === 'number' && saved >= 0 ? saved : 0;
  });

  const [usedTileKeys, setUsedTileKeys] = useState<string[]>(() => {
    const saved = loadSavedGameSession().usedTileKeys;
    return Array.isArray(saved) ? saved.map(String) : [];
  });
  // Synchronous ref preventing duplicate point awards on rapid clicks or race conditions
  const resolvedTileKeysRef = useRef<Set<string>>(new Set(usedTileKeys));
  useEffect(() => {
    resolvedTileKeysRef.current = new Set(usedTileKeys);
  }, [usedTileKeys]);
  // Temporary snapshot of finished match categories solely for immediate rematch from ResultsPage
  const lastFinishedTeamSubcategoryIdsRef = useRef<Record<string, string[]> | null>(
    null
  );

  const [roundUsedQuestionIds, setRoundUsedQuestionIds] = useState<string[]>(
    () => {
      const saved = loadSavedGameSession().roundUsedQuestionIds;
      return Array.isArray(saved) ? saved.map(String) : [];
    }
  );

  const [usedQuestionIds, setUsedQuestionIds] = useState<string[]>(() => {
    const saved = loadSavedGameSession().usedQuestionIds;
    return Array.isArray(saved) ? saved.map(String) : [];
  });

  // Clamp activeTeamIndex and selectingTeamIndex if teams count changes
  useEffect(() => {
    if (teams.length > 0 && activeTeamIndex >= teams.length) {
      setActiveTeamIndex(0);
    }
    if (teams.length > 0 && selectingTeamIndex >= teams.length) {
      setSelectingTeamIndex(0);
    }
  }, [teams.length, activeTeamIndex, selectingTeamIndex]);

  const effectiveMainCategories = useMemo(() => {
    const wkSubcategoriesAvailable = subcategories.some(
      (s) =>
        s.isActive &&
        !s.isDeleted &&
        isWalaKalimaCategory({
          subcategoryId: s.id,
          subcategoryName: s.name,
          mainCategoryId: s.mainCategoryId,
          mainCategoryName: s.mainCategory,
        }) &&
        isWalaKalimaOptionEnabled(walaKalimaSettings, {
          ...resolveWalaKalimaContentType({
            subcategoryId: s.id,
            subcategoryName: s.name,
          }),
          subcategoryId: s.id,
        })
    );
    const wkAvailable =
      walaKalimaSettings.enabled &&
      (walaKalimaSettings.enabledContentTypes.length > 0 || wkSubcategoriesAvailable);
    return mainCategories.map((m) =>
      isWalaKalimaCategory({ mainCategoryId: m.id, mainCategoryName: m.name })
        ? { ...m, isActive: m.isActive && wkAvailable }
        : m
    );
  }, [mainCategories, subcategories, walaKalimaSettings]);

  // Only subcategories that are active AND belong to an active, non-deleted main category appear in new games
  const activeSubcategories = useMemo(() => {
    const visibleMainCategoryIds = new Set(
      effectiveMainCategories
        .filter((m) => m.isActive && !m.isDeleted)
        .map((m) => m.id)
    );
    const visibleMainCategoryNames = new Set(
      effectiveMainCategories
        .filter((m) => m.isActive && !m.isDeleted)
        .map((m) => m.name)
    );
    return subcategories.filter((s) => {
      if (
        !s.isActive ||
        s.isDeleted ||
        !((s.mainCategoryId && visibleMainCategoryIds.has(s.mainCategoryId)) ||
          visibleMainCategoryNames.has(s.mainCategory))
      ) {
        return false;
      }

      if (
        isWalaKalimaCategory({
          subcategoryId: s.id,
          subcategoryName: s.name,
          mainCategoryId: s.mainCategoryId,
          mainCategoryName: s.mainCategory,
        })
      ) {
        if (!walaKalimaSettings.enabled) return false;
        const ct = resolveWalaKalimaContentType({
          subcategoryId: s.id,
          subcategoryName: s.name,
          subcategories,
        });
        if (
          !isWalaKalimaOptionEnabled(walaKalimaSettings, {
            ...ct,
            subcategoryId: s.id,
          })
        ) {
          return false;
        }
      }

      return true;
    });
  }, [subcategories, effectiveMainCategories, walaKalimaSettings]);

  // Playable subcategories exclude any Coming Soon main categories or subcategories
  const playableSubcategories = useMemo(() => {
    const comingSoonMainIds = new Set(
      mainCategories
        .filter((m) => m.isComingSoon)
        .map((m) => m.id)
    );
    const comingSoonMainNames = new Set(
      mainCategories
        .filter((m) => m.isComingSoon)
        .map((m) => m.name)
    );
    return activeSubcategories.filter(
      (s) =>
        !s.isComingSoon &&
        !(s.mainCategoryId && comingSoonMainIds.has(s.mainCategoryId)) &&
        !comingSoonMainNames.has(s.mainCategory)
    );
  }, [activeSubcategories, mainCategories]);

  // Automatically surface the latest newly added & updated categories whenever the catalog changes
  const newCategoriesFeed = useMemo(
    () => buildNewAndUpdatedCategoriesFeed(playableSubcategories, 9),
    [playableSubcategories]
  );
  const newCategoriesFeedSignature = useMemo(
    () => computeNewCategoriesFeedSignature(newCategoriesFeed),
    [newCategoriesFeed]
  );

  useEffect(() => {
    if (
      wkQrParams ||
      activePage !== 'home' ||
      !categoriesLoaded ||
      !initialMinSplashDone ||
      isAuthModalOpen ||
      isResumeModalOpen ||
      offlineModalMode !== null ||
      pendingExitTarget !== null ||
      newCategoriesFeed.length === 0 ||
      !newCategoriesFeedSignature
    ) {
      return;
    }

    if (readSeenNewCategoriesSignature() === newCategoriesFeedSignature) {
      return;
    }

    const timer = window.setTimeout(() => {
      setIsNewCategoriesModalOpen(true);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [
    wkQrParams,
    activePage,
    categoriesLoaded,
    initialMinSplashDone,
    isAuthModalOpen,
    isResumeModalOpen,
    offlineModalMode,
    pendingExitTarget,
    newCategoriesFeed.length,
    newCategoriesFeedSignature,
  ]);

  // Keep teamSubcategoryIds synchronized and deduplicated whenever teams or playableSubcategories change (never mutate ongoing locked matches)
  useEffect(() => {
    if (isGameLocked || !categoriesLoaded || playableSubcategories.length === 0) return;

    setTeamSubcategoryIds((prev) => {
      const sanitized = sanitizeTeamSubcategoryPicks(
        prev,
        teams,
        playableSubcategories
      );
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(sanitized);
      const isSame =
        prevKeys.length === nextKeys.length &&
        nextKeys.every(
          (k) =>
            Array.isArray(prev[k]) &&
            prev[k].length === sanitized[k].length &&
            prev[k].every((val, i) => val === sanitized[k][i])
        );
      return isSame ? prev : sanitized;
    });
  }, [categoriesLoaded, playableSubcategories, teams]);

  // Ordered flat list of selected subcategories across all teams (6 for 2 teams, 9 for 3 teams, 12 for 4 teams)
  const orderedTeamSelections = useMemo(() => {
    const subById = new Map<string, SubcategoryItem>();
    activeSubcategories.forEach((s) => subById.set(s.id, s));
    subcategories.forEach((s) => {
      if (!subById.has(s.id)) subById.set(s.id, s);
    });

    const seenIds = new Set<string>();
    const list: {
      subcategoryId: string;
      subcategoryName: string;
      teamId: string;
      teamName: string;
      teamColor: string;
      teamIndex: number;
    }[] = [];

    teams.forEach((team, teamIdx) => {
      const picks = (teamSubcategoryIds[team.id] || []).slice(
        0,
        SUBCATEGORIES_PER_TEAM
      );
      for (const subId of picks) {
        if (seenIds.has(subId)) continue;
        const subObj =
          subById.get(subId) ||
          activeSubcategories.find((s) => s.name === subId);
        if (!subObj) continue;
        if (seenIds.has(subObj.id)) continue;
        seenIds.add(subObj.id);
        list.push({
          subcategoryId: subObj.id,
          subcategoryName: subObj.name,
          teamId: team.id,
          teamName: team.name || `الفريق ${teamIdx + 1}`,
          teamColor: team.color,
          teamIndex: teamIdx,
        });
      }
    });

    return list;
  }, [teams, teamSubcategoryIds, activeSubcategories, subcategories]);

  const selectedSubcategories = useMemo(
    () => orderedTeamSelections.map((item) => item.subcategoryName),
    [orderedTeamSelections]
  );

  const requiredSubcategoriesCount = teams.length * SUBCATEGORIES_PER_TEAM;

  const isAllTeamsSelectionComplete = useMemo(() => {
    if (teams.length < 2) return false;
    const uniqueIds = new Set<string>();
    for (const team of teams) {
      const picks = teamSubcategoryIds[team.id] || [];
      if (picks.length !== SUBCATEGORIES_PER_TEAM) return false;
      for (const id of picks) {
        if (uniqueIds.has(id)) return false;
        uniqueIds.add(id);
      }
    }
    return (
      uniqueIds.size === requiredSubcategoriesCount &&
      orderedTeamSelections.length === requiredSubcategoriesCount
    );
  }, [
    teams,
    teamSubcategoryIds,
    requiredSubcategoriesCount,
    orderedTeamSelections.length,
  ]);

  // Persist game session state to localStorage whenever it changes
  useEffect(() => {
    try {
      const sessionPayload: SavedGameSession = {
        activePage,
        playMode,
        isGameLocked,
        teams,
        teamSubcategoryIds,
        selectingTeamIndex,
        timerDuration,
        activeTeamIndex,
        usedTileKeys,
        roundUsedQuestionIds,
        usedQuestionIds,
      };
      localStorage.setItem(
        GAME_SESSION_STORAGE_KEY,
        JSON.stringify(sessionPayload)
      );
      localStorage.setItem(
        'trivia_selected_subcategories',
        JSON.stringify(selectedSubcategories)
      );
    } catch {
      // ignore storage errors
    }
  }, [
    activePage,
    playMode,
    isGameLocked,
    teams,
    teamSubcategoryIds,
    selectingTeamIndex,
    timerDuration,
    activeTeamIndex,
    usedTileKeys,
    roundUsedQuestionIds,
    usedQuestionIds,
    selectedSubcategories,
  ]);

  const handleUpdateBrandName = (newName: string) => {
    setBrandName(newName);
    try {
      localStorage.setItem('trivia_brand_name', newName);
    } catch {
      // ignore storage errors
    }
  };

  const handleUpdateTeams = useCallback(
    (nextTeams: TeamConfig[]) => {
      if (isGameLocked) return;
      setTeams(nextTeams);
      setTeamSubcategoryIds((prev) =>
        sanitizeTeamSubcategoryPicks(prev, nextTeams, activeSubcategories)
      );
    },
    [isGameLocked, activeSubcategories]
  );

  const handleUpdateTeamSubcategoryIds = useCallback(
    (nextMap: Record<string, string[]>) => {
      if (isGameLocked) return;
      setTeamSubcategoryIds(
        sanitizeTeamSubcategoryPicks(nextMap, teams, activeSubcategories)
      );
    },
    [isGameLocked, teams, activeSubcategories]
  );

  const PUBLIC_QUESTIONS_FRESH_MS = 6 * 60 * 60 * 1000;
  const ADMIN_QUESTIONS_FRESH_MS = 60 * 60 * 1000;
  const OFFLINE_BUILTIN_SIG_KEY = 'nizal_offline_builtin_sig_v1';
  const OFFLINE_BUILTIN_SIG_VALUE = 'builtin_v5_all_cats_top10';
  const bootstrappedCatalogScopeRef = useRef<'none' | 'public' | 'admin'>('none');
  const publicQuestionsLoadedRef = useRef(false);
  const adminQuestionsLoadedFromServerRef = useRef(false);

  const isOfflineBuiltinSigCurrent = (): boolean => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    try {
      return localStorage.getItem(OFFLINE_BUILTIN_SIG_KEY) === OFFLINE_BUILTIN_SIG_VALUE;
    } catch {
      return true;
    }
  };

  const markOfflineBuiltinSigCurrent = () => {
    try {
      localStorage.setItem(OFFLINE_BUILTIN_SIG_KEY, OFFLINE_BUILTIN_SIG_VALUE);
    } catch {
      // ignore storage quota errors
    }
  };

  const pageRequiresFullQuestions = (page: PageView): boolean =>
    page === 'categories' ||
    page === 'setup' ||
    page === 'board' ||
    page === 'online_multiplayer' ||
    page === 'admin';

  // Load questions from shared public bootstrap / Firestore (or fresh IndexedDB snapshot), respect deleted built-in manifest, and merge seamlessly
  const loadQuestions = useCallback(async (adminAccess: boolean, forceRefresh = false) => {
    setLoadingQuestions(true);
    try {
      const offlineSnap = await loadActiveOfflineDataset();
      const canUseIndexedDbSnapshot = !adminAccess || activePageRef.current !== 'admin';
      if (!forceRefresh && canUseIndexedDbSnapshot) {
        const freshWindowMs = adminAccess
          ? ADMIN_QUESTIONS_FRESH_MS
          : PUBLIC_QUESTIONS_FRESH_MS;
        if (
          offlineSnap &&
          offlineSnap.source === 'firebase' &&
          offlineSnap.questions.length > 0 &&
          Date.now() - offlineSnap.syncedAt < freshWindowMs &&
          !isQuestionsCacheInvalidatedSince(offlineSnap.syncedAt) &&
          isOfflineBuiltinSigCurrent()
        ) {
          trackFirestoreOp(
            'questions_bootstrap',
            'cache_hit',
            1,
            `indexeddb_fresh_${offlineSnap.questions.length}`
          );
          publicQuestionsLoadedRef.current = true;
          setAllQuestions(offlineSnap.questions);
          const currentSubs = subcategoriesRef.current;
          const currentHasInlineImgs = currentSubs.some((s) => Boolean(s.imageUrl?.trim()));
          const offlineHasInlineImgs = offlineSnap.subcategories.some((s) => Boolean(s.imageUrl?.trim()));
          if (currentHasInlineImgs && !offlineHasInlineImgs) {
            void syncOfflineDatasetAtomically(
              {
                mainCategories: mainCategoriesRef.current,
                subcategories: currentSubs,
                questions: offlineSnap.questions,
                source: 'firebase',
              },
              { precacheMedia: false }
            );
          }
          return offlineSnap.questions;
        }
      }

      if (isFirestoreQuotaPaused() && offlineSnap && offlineSnap.questions.length > 0) {
        const builtinForEnrich = await loadExpandedQuestionsBank().catch(() => []);
        const merged = mergeActiveQuestionsWithManifest({
          firestoreQuestions: offlineSnap.questions,
          builtinQuestions: builtinForEnrich,
          deletedBuiltinIds: readPersistentDeletedBuiltinIdsFallback(),
        });
        publicQuestionsLoadedRef.current = true;
        setAllQuestions(merged);
        return merged;
      }

      const needsAdminAllQuestions = adminAccess && activePageRef.current === 'admin';
      let firestoreList: TriviaQuestion[] = [];
      let deletedBuiltinIds = new Set<string>();
      let builtinQuestions: TriviaQuestion[] = [];

      if (!needsAdminAllQuestions) {
        const [bootstrap, loadedBuiltin] = await Promise.all([
          fetchPublicCatalogBootstrap('full', { forceRefresh }),
          loadExpandedQuestionsBank(),
        ]);
        firestoreList = bootstrap.questions || [];
        deletedBuiltinIds = new Set(bootstrap.deletedBuiltinIds || []);
        builtinQuestions = loadedBuiltin;
        setMainCategories(bootstrap.mainCategories);
        if (!adminAccess) {
          setSubcategories(bootstrap.subcategories);
        }
        setContactSettings(bootstrap.contactSettings);
        setQuestionDedupSettings(bootstrap.questionDedupSettings);
        setVisualEffectsSettings(bootstrap.visualEffectsSettings);
        setWalaKalimaSettings(bootstrap.walaKalimaConfig);
      } else {
        const [adminQs, loadedBuiltin, deletedSet] = await Promise.all([
          fetchAllQuestionsForAdmin(forceRefresh),
          loadExpandedQuestionsBank(),
          fetchDeletedBuiltinQuestionIds(forceRefresh),
        ]);
        firestoreList = adminQs || [];
        builtinQuestions = loadedBuiltin;
        deletedBuiltinIds = deletedSet;
        adminQuestionsLoadedFromServerRef.current = true;
      }

      publicQuestionsLoadedRef.current = true;
      deletedBuiltinIdsCountRef.current = deletedBuiltinIds.size;

      const mergedList = mergeActiveQuestionsWithManifest({
        firestoreQuestions: firestoreList || [],
        builtinQuestions,
        deletedBuiltinIds,
      });

      setAllQuestions(mergedList);

      const activeQuestionsForOffline = mergedList.filter(
        (q) => q.status !== 'rejected'
      );
      if (forceRefresh && activeQuestionsForOffline.length === 0) {
        await clearOfflineDatasetSnapshots();
        const nextStatus = await getOfflineDataStatus();
        setOfflineStatus({ ...nextStatus, syncing: false });
      } else if (activeQuestionsForOffline.length > 0) {
        const syncRes = await syncOfflineDatasetAtomically(
          {
            mainCategories: mainCategoriesRef.current,
            subcategories: subcategoriesRef.current,
            questions: activeQuestionsForOffline,
            source: 'firebase',
          },
          { precacheMedia: false, force: forceRefresh }
        );
        if (syncRes.ok) {
          markOfflineBuiltinSigCurrent();
          if (!syncRes.skipped) {
            const nextStatus = await getOfflineDataStatus();
            setOfflineStatus({ ...nextStatus, syncing: false });
          }
        }
      }

      return mergedList;
    } catch (err) {
      if (isFirestoreQuotaExceededError(err) || isFirestoreQuotaPaused()) {
        console.warn('Questions load paused due to Firestore quota; using cached snapshot:', err);
      } else {
        console.error('Failed to load questions from Firestore:', err);
      }
      const [offlineSnap, fallbackQuestions] = await Promise.all([
        loadActiveOfflineDataset().catch(() => null),
        loadExpandedQuestionsBank(),
      ]);
      if (offlineSnap && offlineSnap.questions.length > 0) {
        const merged = mergeActiveQuestionsWithManifest({
          firestoreQuestions: offlineSnap.questions,
          builtinQuestions: fallbackQuestions,
          deletedBuiltinIds: readPersistentDeletedBuiltinIdsFallback(),
        });
        publicQuestionsLoadedRef.current = true;
        setAllQuestions(merged);
        return merged;
      }
      const deletedBuiltinIds = isFirestoreQuotaPaused()
        ? readPersistentDeletedBuiltinIdsFallback()
        : await fetchDeletedBuiltinQuestionIds(false).catch(() =>
            readPersistentDeletedBuiltinIdsFallback()
          );
      const filteredFallback = fallbackQuestions.filter(
        (q) => !deletedBuiltinIds.has(q.id)
      );
      setAllQuestions((prev) => (prev.length > 0 ? prev : filteredFallback));
      return filteredFallback;
    } finally {
      setLoadingQuestions(false);
    }
  }, []);

  // Load main categories (including custom Firebase images, descriptions, order, visibility) from Firestore
  const loadMainCategories = useCallback(async (forceRefresh = false) => {
    try {
      const mains = await fetchMainCategoriesFromFirestore(forceRefresh);
      setMainCategories(mains);
      return mains;
    } catch (err) {
      console.error('Failed to load main categories from Firestore:', err);
      const persistent = readPersistentMainCategories();
      if (persistent && persistent.length > 0) {
        setMainCategories(persistent);
        return persistent;
      }
      const offlineSnap = await loadActiveOfflineDataset().catch(() => null);
      if (offlineSnap && offlineSnap.mainCategories.length > 0) {
        setMainCategories(offlineSnap.mainCategories);
        return offlineSnap.mainCategories;
      }
      return mainCategoriesRef.current.length > 0
        ? mainCategoriesRef.current
        : MAIN_CATEGORIES;
    }
  }, []);

  // Load subcategories from Firestore
  const loadSubcategories = useCallback(
    async (
      adminAccess: boolean,
      mainsOverride?: MainCategoryMeta[],
      forceRefresh = false
    ) => {
      try {
        const currentMains = mainsOverride ?? mainCategoriesRef.current;
        const subs = adminAccess
          ? await fetchAllSubcategoriesForAdmin(currentMains, forceRefresh)
          : await fetchActiveSubcategories(currentMains, forceRefresh);
        setSubcategories(subs);
        return subs;
      } catch (err) {
        console.error('Failed to load subcategories from Firestore:', err);
        const persistent =
          (adminAccess
            ? readPersistentAdminSubcategories() || (await readPersistentAdminSubcategoriesAsync())
            : null) ||
          readPersistentActiveSubcategories() ||
          (await readPersistentActiveSubcategoriesAsync());
        if (persistent && persistent.length > 0) {
          setSubcategories(persistent);
          return persistent;
        }
        const offlineSnap = await loadActiveOfflineDataset().catch(() => null);
        if (offlineSnap && offlineSnap.subcategories.length > 0) {
          setSubcategories(offlineSnap.subcategories);
          return offlineSnap.subcategories;
        }
        return subcategoriesRef.current.length > 0
          ? subcategoriesRef.current
          : DEFAULT_SUBCATEGORIES;
      }
    },
    []
  );

  // Load contact settings from Firestore (persistent localStorage cache backed)
  const loadContactSettings = useCallback(async (forceRefresh = false) => {
    if (isFirestoreQuotaPaused()) {
      return readPersistentContactSettings() || DEFAULT_CONTACT_SETTINGS;
    }
    try {
      const settings = await fetchContactSettingsFromFirestore(forceRefresh);
      setContactSettings(settings);
      return settings;
    } catch (err) {
      console.error('Failed to load contact settings from Firestore:', err);
      return readPersistentContactSettings() || DEFAULT_CONTACT_SETTINGS;
    }
  }, []);

  // Load Question Deduplication settings from Firestore
  const loadQuestionDedupSettings = useCallback(async (forceRefresh = false) => {
    if (isFirestoreQuotaPaused()) {
      return DEFAULT_QUESTION_DEDUP_SETTINGS;
    }
    try {
      const settings = await fetchQuestionDedupSettingsFromFirestore(
        forceRefresh
      );
      setQuestionDedupSettings(settings);
      return settings;
    } catch (err) {
      console.error(
        'Failed to load question dedup settings from Firestore:',
        err
      );
      return DEFAULT_QUESTION_DEDUP_SETTINGS;
    }
  }, []);

  // Load Visual Effects settings from Firestore / local cache
  const loadVisualEffectsSettings = useCallback(async (forceRefresh = false) => {
    if (isFirestoreQuotaPaused()) {
      return loadCachedVisualEffectsSettings();
    }
    try {
      const settings = await fetchVisualEffectsSettingsFromFirestore(
        forceRefresh
      );
      setVisualEffectsSettings(settings);
      return settings;
    } catch (err) {
      console.error(
        'Failed to load visual effects settings:',
        err
      );
      return DEFAULT_VISUAL_EFFECTS_SETTINGS;
    }
  }, []);

  // Hydrate custom rewards, frames, and challenges catalog (TTL-cached)
  useEffect(() => {
    void fetchRewardsSettingsFromFirestore().catch(() => {});
  }, []);

  // Auth listener
  useEffect(() => {
    let cancelDeferredSync: (() => void) | null = null;

    const scheduleDeferredTask = (fn: () => void, fallbackDelayMs = 1200) => {
      if (typeof window === 'undefined') return () => {};
      const w = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof w.requestIdleCallback === 'function') {
        const idleId = w.requestIdleCallback(() => fn(), { timeout: 3000 });
        return () => w.cancelIdleCallback?.(idleId);
      }
      const timerId = window.setTimeout(fn, fallbackDelayMs);
      return () => window.clearTimeout(timerId);
    };

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      const adminStatus = await checkUserIsAdmin(currentUser);
      setIsAdmin(adminStatus);
      setAuthLoading(false);

      if (currentUser && !isFirestoreQuotaPaused()) {
        syncPublicPlayerProfile(
          currentUser,
          adminStatus ? { hideFromLeaderboard: true } : undefined
        ).catch(() => {});
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const offlineSnap = await loadActiveOfflineDataset();
        if (offlineSnap) {
          const builtinForOffline = await loadExpandedQuestionsBank().catch(() => []);
          setMainCategories(offlineSnap.mainCategories);
          setSubcategories(offlineSnap.subcategories);
          setAllQuestions(
            enrichQuestionsWithBuiltinAcceptedAnswers(offlineSnap.questions, builtinForOffline)
          );
        }
        setCategoriesLoaded(true);
        return;
      }

      const targetScope: 'public' | 'admin' = adminStatus ? 'admin' : 'public';
      const alreadyLoadedEnough =
        bootstrappedCatalogScopeRef.current === 'admin' ||
        (bootstrappedCatalogScopeRef.current === 'public' && targetScope === 'public');

      if (!alreadyLoadedEnough) {
        bootstrappedCatalogScopeRef.current = targetScope;

        const needsFullOnBoot = pageRequiresFullQuestions(activePageRef.current);
        let loadedMains: MainCategoryMeta[] =
          readPersistentMainCategories() || MAIN_CATEGORIES;
        let loadedSubs: SubcategoryItem[] =
          readPersistentActiveSubcategories() || DEFAULT_SUBCATEGORIES;
        let loadedQuestions: TriviaQuestion[] = [];

        if (!isFirestoreQuotaPaused()) {
          try {
            const bootstrapScope =
              needsFullOnBoot && !(adminStatus && activePageRef.current === 'admin')
                ? 'full'
                : 'lite';

            const bootstrap = await fetchPublicCatalogBootstrap(bootstrapScope, {
              forceRefresh: false,
            });
            loadedMains = bootstrap.mainCategories;
            setMainCategories(loadedMains);
            setContactSettings(bootstrap.contactSettings);
            setQuestionDedupSettings(bootstrap.questionDedupSettings);
            setVisualEffectsSettings(bootstrap.visualEffectsSettings);
            setWalaKalimaSettings(bootstrap.walaKalimaConfig);
            deletedBuiltinIdsCountRef.current = bootstrap.deletedBuiltinIds.length;

            if (adminStatus) {
              loadedSubs = await loadSubcategories(true, loadedMains, false);
            } else {
              loadedSubs = bootstrap.subcategories;
              setSubcategories(loadedSubs);
            }

            setCategoriesLoaded(true);

            if (bootstrap.source === 'client_cache' || bootstrap.source === 'client_swr') {
              scheduleDeferredTask(() => {
                void revalidatePublicCatalogInBackground({ minIntervalMs: 15_000 }).then((res) => {
                  if (res.changed && res.payload) {
                    applyRevalidatedCatalog(res.payload, true);
                  }
                });
              }, 800);
            }

            if (needsFullOnBoot) {
              if (adminStatus && activePageRef.current === 'admin') {
                loadedQuestions = await loadQuestions(true, false);
              } else {
                const offlineSnap = await loadActiveOfflineDataset();
                if (
                  offlineSnap &&
                  offlineSnap.source === 'firebase' &&
                  offlineSnap.questions.length > 0 &&
                  Date.now() - offlineSnap.syncedAt < PUBLIC_QUESTIONS_FRESH_MS &&
                  !isQuestionsCacheInvalidatedSince(offlineSnap.syncedAt) &&
                  isOfflineBuiltinSigCurrent()
                ) {
                  const builtinForEnrich = await loadExpandedQuestionsBank().catch(() => []);
                  loadedQuestions = enrichQuestionsWithBuiltinAcceptedAnswers(
                    offlineSnap.questions,
                    builtinForEnrich
                  );
                  setAllQuestions(loadedQuestions);
                  publicQuestionsLoadedRef.current = true;
                } else {
                  const builtinQuestions = await loadExpandedQuestionsBank();
                  const mergedList = mergeActiveQuestionsWithManifest({
                    firestoreQuestions: bootstrap.questions || [],
                    builtinQuestions,
                    deletedBuiltinIds: new Set(bootstrap.deletedBuiltinIds),
                  });
                  loadedQuestions = mergedList;
                  setAllQuestions(mergedList);
                  publicQuestionsLoadedRef.current = true;
                }
              }
            }
          } catch (bootstrapErr) {
            console.warn('Bootstrap catalog fallback to local defaults:', bootstrapErr);
            const fallbackSubs =
              (await readPersistentActiveSubcategoriesAsync().catch(() => null)) || loadedSubs;
            setMainCategories(loadedMains);
            setSubcategories(fallbackSubs);
            setContactSettings(readPersistentContactSettings() || DEFAULT_CONTACT_SETTINGS);
            setVisualEffectsSettings(loadCachedVisualEffectsSettings());
            setCategoriesLoaded(true);
            if (needsFullOnBoot) {
              const [offlineSnap, builtinForFallback] = await Promise.all([
                loadActiveOfflineDataset().catch(() => null),
                loadExpandedQuestionsBank().catch(() => []),
              ]);
              if (offlineSnap && offlineSnap.questions.length > 0) {
                loadedQuestions = enrichQuestionsWithBuiltinAcceptedAnswers(
                  offlineSnap.questions,
                  builtinForFallback
                );
                setAllQuestions(loadedQuestions);
                publicQuestionsLoadedRef.current = true;
              } else if (builtinForFallback.length > 0) {
                const deletedIds = readPersistentDeletedBuiltinIdsFallback();
                loadedQuestions = builtinForFallback.filter((q) => !deletedIds.has(q.id));
                setAllQuestions((prev) => (prev.length > 0 ? prev : loadedQuestions));
              }
            }
          }
        } else {
          setMainCategories(loadedMains);
          setSubcategories(loadedSubs);
          setContactSettings(readPersistentContactSettings() || DEFAULT_CONTACT_SETTINGS);
          setVisualEffectsSettings(loadCachedVisualEffectsSettings());
          setCategoriesLoaded(true);
          if (needsFullOnBoot) {
            const [offlineSnap, builtinForFallback] = await Promise.all([
              loadActiveOfflineDataset().catch(() => null),
              loadExpandedQuestionsBank().catch(() => []),
            ]);
            if (offlineSnap && offlineSnap.questions.length > 0) {
              loadedQuestions = enrichQuestionsWithBuiltinAcceptedAnswers(
                offlineSnap.questions,
                builtinForFallback
              );
              setAllQuestions(loadedQuestions);
              publicQuestionsLoadedRef.current = true;
            }
          }
        }

        if (adminStatus && currentUser && !isFirestoreQuotaPaused() && needsFullOnBoot) {
          // Run one-time legacy data cleanup across sessions via persistent storage guard
          const migrationKey = 'nizal_admin_cleanup_done_v2';
          let alreadyCleaned = false;
          try {
            alreadyCleaned =
              localStorage.getItem(migrationKey) === 'true' ||
              sessionStorage.getItem(migrationKey) === 'true';
          } catch {
            // ignore storage access issues
          }
          if (!alreadyCleaned) {
            try {
              localStorage.setItem(migrationKey, 'true');
              sessionStorage.setItem(migrationKey, 'true');
            } catch {
              // ignore storage errors
            }
            cleanupRemovedMoviesCategoryInFirestore().catch((err) =>
              console.error('Cleanup/convert legacy data error:', err)
            );
            const hasLegacyOptions = (loadedQuestions || []).some(
              (q) =>
                q.questionType === 'mcq' ||
                (Array.isArray(q.options) && q.options.length > 0)
            );
            if (hasLegacyOptions) {
              convertExistingQuestionsToDirectInFirestore().catch((err) =>
                console.error('Convert questions error:', err)
              );
            }
          }
        }

        // Defer checksum-guarded IndexedDB sync only when full questions were actually loaded
        if (needsFullOnBoot && !hasSyncedInitialSnapshotRef.current) {
          hasSyncedInitialSnapshotRef.current = true;
          cancelDeferredSync?.();
          cancelDeferredSync = scheduleDeferredTask(() => {
            void (async () => {
              const effectiveQuestions =
                loadedQuestions && loadedQuestions.length > 0
                  ? loadedQuestions
                  : allQuestionsRef.current;
              const activeForOffline = effectiveQuestions.filter(
                (q) => q.status !== 'rejected'
              );
              if (activeForOffline.length === 0) {
                if (!isFirestoreQuotaPaused() && deletedBuiltinIdsCountRef.current > 0) {
                  await clearOfflineDatasetSnapshots();
                  const nextStatus = await getOfflineDataStatus();
                  setOfflineStatus({ ...nextStatus, syncing: false });
                }
                return;
              }
              const syncRes = await syncOfflineDatasetAtomically(
                {
                  mainCategories: loadedMains,
                  subcategories: loadedSubs,
                  questions: activeForOffline,
                  source: 'firebase',
                },
                { precacheMedia: false }
              );
              if (syncRes.ok) {
                markOfflineBuiltinSigCurrent();
                if (!syncRes.skipped) {
                  const nextStatus = await getOfflineDataStatus();
                  setOfflineStatus({ ...nextStatus, syncing: false });
                }
              } else {
                console.warn('Offline snapshot sync skipped:', syncRes.reason);
              }
            })();
          });
        }

        // Auto-seed foundational questions & subcategories once ONLY on a genuinely uninitialized DB (never if admin deleted all questions)
        if (
          adminStatus &&
          currentUser &&
          needsFullOnBoot &&
          !isFirestoreQuotaPaused() &&
          loadedQuestions.length === 0 &&
          deletedBuiltinIdsCountRef.current === 0
        ) {
          setSeeding(true);
          try {
            await seedInitialQuestionsToFirestore(currentUser.uid, new Set());
            const seededMains = await loadMainCategories(true);
            await Promise.all([
              loadQuestions(true, true),
              loadSubcategories(true, seededMains, true),
            ]);
          } catch (e) {
            console.error('Auto-seed error:', e);
          } finally {
            setSeeding(false);
          }
        }
      } else {
        setCategoriesLoaded(true);
      }

      // Check if user has an unfinished active match from a previous session (once per tab session)
      if (currentUser && playModeRef.current !== 'offline_local' && !isFirestoreQuotaPaused()) {
        const checkedKey = `nizal_checked_incomplete_match_${currentUser.uid}`;
        let alreadyCheckedInSession = false;
        try {
          alreadyCheckedInSession = sessionStorage.getItem(checkedKey) === '1';
        } catch {
          // ignore
        }
        if (!alreadyCheckedInSession) {
          try {
            try {
              sessionStorage.setItem(checkedKey, '1');
            } catch {
              // ignore
            }
            const match = await fetchActiveIncompleteMatch(currentUser.uid);
            if (match && match.status === 'in_progress') {
              setIncompleteMatch(match);
              setIsResumeModalOpen(true);
            }
          } catch (err) {
            console.warn('Could not check incomplete matches:', err);
          }
        }
      }
    });

    return () => {
      unsubscribe();
      cancelDeferredSync?.();
    };
  }, [
    loadQuestions,
    loadMainCategories,
    loadSubcategories,
    loadContactSettings,
    loadQuestionDedupSettings,
    loadVisualEffectsSettings,
  ]);

  // Hydrate initial IndexedDB offline snapshot & readiness status immediately on startup
  useEffect(() => {
    let active = true;
    (async () => {
      const snap = await loadActiveOfflineDataset();
      if (!active) return;

      if (snap) {
        setOfflineStatus((prev) => ({
          ready: true,
          syncing: prev.syncing,
          questionsCount: snap.questions.length,
          categoriesCount: snap.mainCategories.filter((m) => !m.isDeleted).length,
          subcategoriesCount: snap.subcategories.filter((s) => !s.isDeleted).length,
          syncedAt: snap.syncedAt,
          source: snap.source,
          mediaUrlsCached: snap.mediaUrlsCached,
          mediaUrlsTotal: snap.mediaUrlsTotal,
        }));
        if (bootstrappedCatalogScopeRef.current === 'none') {
          if (!readPersistentMainCategories()) {
            setMainCategories(snap.mainCategories);
          }
          const persistentSubs =
            readPersistentActiveSubcategories() ||
            (await readPersistentActiveSubcategoriesAsync().catch(() => null));
          if (persistentSubs && persistentSubs.length > 0) {
            setSubcategories(persistentSubs);
          } else {
            setSubcategories(snap.subcategories);
          }
        }
        setAllQuestions((prev) => (prev.length > 0 ? prev : snap.questions));
        setCategoriesLoaded(true);
      } else {
        if (bootstrappedCatalogScopeRef.current === 'none') {
          const persistentSubs = await readPersistentActiveSubcategoriesAsync().catch(() => null);
          if (active && persistentSubs && persistentSubs.length > 0) {
            setSubcategories(persistentSubs);
          }
        }
        setOfflineStatus((prev) => ({
          ready: false,
          syncing: prev.syncing,
          questionsCount: 0,
          categoriesCount: 0,
          subcategoriesCount: 0,
          syncedAt: null,
          source: null,
          mediaUrlsCached: 0,
          mediaUrlsTotal: 0,
        }));
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Ensure initial branded splash displays smoothly without blocking home page startup
  useEffect(() => {
    const minTimer = window.setTimeout(() => {
      setInitialMinSplashDone(true);
    }, 120);
    const safetyTimer = window.setTimeout(() => {
      setCategoriesLoaded(true);
    }, 1800);
    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(safetyTimer);
    };
  }, []);

  // Hydrate cached Wala Kalima config on offline/early render (online bootstrap updates it via shared /api/public-catalog)
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      fetchWalaKalimaPublicConfig(false)
        .then((cfg) => {
          if (cfg) setWalaKalimaSettings(cfg);
        })
        .catch(() => {});
    }
  }, []);

  const applyRevalidatedCatalog = useCallback(
    (payload: PublicCatalogBootstrapResult, invalidateQuestions: boolean) => {
      setMainCategories(payload.mainCategories);
      if (!isAdminRef.current || activePageRef.current !== 'admin') {
        setSubcategories(payload.subcategories);
      }
      setContactSettings(payload.contactSettings);
      setQuestionDedupSettings(payload.questionDedupSettings);
      setVisualEffectsSettings(payload.visualEffectsSettings);
      setWalaKalimaSettings(payload.walaKalimaConfig);
      deletedBuiltinIdsCountRef.current = payload.deletedBuiltinIds.length;

      if (invalidateQuestions && !isGameLockedRef.current) {
        publicQuestionsLoadedRef.current = false;
        markQuestionsCacheInvalidatedByAdmin();
        if (
          isOnlineRef.current &&
          playModeRef.current !== 'offline_local' &&
          !isFirestoreQuotaPaused() &&
          pageRequiresFullQuestions(activePageRef.current) &&
          !(isAdminRef.current && activePageRef.current === 'admin')
        ) {
          void loadQuestions(isAdminRef.current, true);
        }
      }
    },
    [loadQuestions]
  );

  const checkCatalogUpdates = useCallback(
    async (options?: { minIntervalMs?: number; force?: boolean }) => {
      if (
        !isOnlineRef.current ||
        playModeRef.current === 'offline_local' ||
        isFirestoreQuotaPaused()
      ) {
        return;
      }
      if (options?.force) {
        setRefreshingCatalog(true);
      }
      try {
        const res = await revalidatePublicCatalogInBackground(options);
        if (res.changed && res.payload) {
          applyRevalidatedCatalog(res.payload, true);
        }
      } finally {
        if (options?.force) {
          setRefreshingCatalog(false);
        }
      }
    },
    [applyRevalidatedCatalog]
  );

  // Regular & automatic background synchronization for latest features & newly added categories
  useEffect(() => {
    if (!isOnline || playMode === 'offline_local') return;

    const triggerCheck = (minIntervalMs = 30_000) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      void checkCatalogUpdates({ minIntervalMs });
    };

    if (activePage === 'home' || activePage === 'categories') {
      triggerCheck(30_000);
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerCheck(30_000);
      }
    };
    const handleFocus = () => triggerCheck(30_000);
    const handleOnlineEvent = () => triggerCheck(5_000);

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnlineEvent);

    const intervalId = window.setInterval(() => {
      triggerCheck(90_000);
    }, 120_000);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnlineEvent);
      window.clearInterval(intervalId);
    };
  }, [activePage, isOnline, playMode, checkCatalogUpdates]);

  // Lazy-load full question bank only when user opens gameplay/catalog pages or Admin opens Admin page
  useEffect(() => {
    if (!isOnline || playMode === 'offline_local' || isFirestoreQuotaPaused()) {
      return;
    }
    if (activePage === 'admin' && isAdmin && !adminQuestionsLoadedFromServerRef.current) {
      void loadQuestions(true, false);
      return;
    }
    if (pageRequiresFullQuestions(activePage) && !publicQuestionsLoadedRef.current) {
      void loadQuestions(isAdmin, false);
    }
  }, [activePage, isAdmin, isOnline, playMode, loadQuestions]);

  // Persistent per-UID seen questions: hydrate immediately from localStorage cache, attach sync once across gameplay pages
  const isSeenGameplayPage =
    activePage === 'categories' ||
    activePage === 'setup' ||
    activePage === 'board' ||
    activePage === 'online_multiplayer';

  useEffect(() => {
    if (!user?.uid) {
      setSeenQuestionIds(new Set());
      return;
    }

    const uid = user.uid;
    setSeenQuestionIds(getCachedSeenIdsForUser(uid));

    if (playMode === 'offline_local' || !isOnline || !isSeenGameplayPage) {
      return;
    }

    flushPendingSeenQuestions(uid).catch(() => {});

    const unsubSeen = subscribeToUserSeenQuestions(uid, (ids) => {
      setSeenQuestionIds(new Set(ids));
    });

    const handleOnlineFlush = () => {
      flushPendingSeenQuestions(uid).catch(() => {});
    };
    const handleVisibilityFlush = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSeenQuestions(uid).catch(() => {});
      }
    };
    const handlePageHideFlush = () => {
      flushPendingSeenQuestions(uid).catch(() => {});
    };

    window.addEventListener('online', handleOnlineFlush);
    document.addEventListener('visibilitychange', handleVisibilityFlush);
    window.addEventListener('pagehide', handlePageHideFlush);

    return () => {
      unsubSeen();
      window.removeEventListener('online', handleOnlineFlush);
      document.removeEventListener('visibilitychange', handleVisibilityFlush);
      window.removeEventListener('pagehide', handlePageHideFlush);
      flushPendingSeenQuestions(uid).catch(() => {});
    };
  }, [user?.uid, playMode, isOnline, isSeenGameplayPage]);

  // Auto-sync completed offline matches to Firestore & leaderboard XP once online and signed in
  useEffect(() => {
    if (!user || !isOnline || playMode === 'offline_local') return;
    const subMap = new Map(subcategories.map((s) => [s.id, s.name]));
    const runFlush = () => {
      void flushPendingOfflineMatches(user, {
        resolveCategoryName: (token) => subMap.get(token) || token,
      }).catch(() => {});
    };
    runFlush();
    window.addEventListener('online', runFlush);
    return () => {
      window.removeEventListener('online', runFlush);
    };
  }, [user, isOnline, playMode, subcategories]);

  const handleRecordQuestionSeen = useCallback(
    async (params: {
      questionId: string;
      category: string;
      subcategoryId?: string;
      mode: 'local' | 'online';
      displayKey?: string;
    }) => {
      // Strict isolation: NEVER trigger Firebase writes during Local Offline Mode or when disconnected
      if (
        !user?.uid ||
        !params.questionId ||
        playMode === 'offline_local' ||
        !isOnline
      ) {
        return;
      }
      await recordQuestionSeenForUser({
        uid: user.uid,
        questionId: params.questionId,
        category: params.category,
        subcategoryId: params.subcategoryId,
        mode: params.mode,
        displayKey: params.displayKey,
      });
    },
    [user?.uid, playMode, isOnline]
  );

  // Global Hybrid Real-time Presence Lifecycle
  // Uses explicit state transitions + tab-close keepalive beacon + network status + heartbeat safety net
  const effectivePresenceStatus: Exclude<PresenceStatus, 'offline'> = useMemo(() => {
    if (activePage === 'online_multiplayer') {
      return onlineActivity.status;
    }
    if (activePage === 'board') {
      return 'in_match';
    }
    return 'online';
  }, [activePage, onlineActivity.status]);

  const effectivePresenceRoomCode =
    activePage === 'online_multiplayer' ? onlineActivity.roomCode : null;

  const effectivePresenceRef = useRef<{
    status: Exclude<PresenceStatus, 'offline'>;
    roomCode: string | null;
  }>({
    status: effectivePresenceStatus,
    roomCode: effectivePresenceRoomCode,
  });
  effectivePresenceRef.current = {
    status: effectivePresenceStatus,
    roomCode: effectivePresenceRoomCode,
  };

  useEffect(() => {
    if (!user || !isOnline || playMode === 'offline_local' || isFirestoreQuotaPaused()) return;
    void setExplicitPresence(user, effectivePresenceStatus, effectivePresenceRoomCode);
  }, [user, isOnline, playMode, effectivePresenceStatus, effectivePresenceRoomCode]);

  useEffect(() => {
    if (!user || !isOnline || playMode === 'offline_local') return;
    void refreshCachedAuthToken(user);

    const handlePageExit = () => {
      sendOfflineKeepaliveBeacon(user.uid);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !isFirestoreQuotaPaused()) {
        const current = effectivePresenceRef.current;
        void setExplicitPresence(user, current.status, current.roomCode);
      }
    };
    const handleNetworkOffline = () => {
      void markPresenceOfflineNow(user.uid);
    };
    const handleNetworkOnline = () => {
      if (!isFirestoreQuotaPaused()) {
        const current = effectivePresenceRef.current;
        void setExplicitPresence(user, current.status, current.roomCode);
      }
    };

    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('offline', handleNetworkOffline);
    window.addEventListener('online', handleNetworkOnline);

    const heartbeatTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !isFirestoreQuotaPaused()) {
        void sendPresenceHeartbeat(user);
      }
    }, PRESENCE_HEARTBEAT_INTERVAL_MS);

    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('offline', handleNetworkOffline);
      window.removeEventListener('online', handleNetworkOnline);
      window.clearInterval(heartbeatTimer);
    };
  }, [user, isOnline, playMode]);

  // Subscribe to own public profile so Navbar & ProfilePage reflect avatar/bio/displayName edits live
  useEffect(() => {
    if (!user?.uid) {
      setMyPlayerProfile(null);
      setViewingProfileUid(null);
      return;
    }
    if (!isOnline || playMode === 'offline_local' || isFirestoreQuotaPaused()) {
      return;
    }
    return subscribeToMyPlayerProfile(user.uid, (prof) => {
      if (prof) {
        setMyPlayerProfile(prof);
      }
    });
  }, [user?.uid, isOnline, playMode]);

  const handlePresenceActivityChange = useCallback(
    (status: 'online' | 'in_lobby' | 'in_match', roomCode?: string | null) => {
      const nextRoomCode = roomCode || null;
      setOnlineActivity((prev) =>
        prev.status === status && prev.roomCode === nextRoomCode
          ? prev
          : { status, roomCode: nextRoomCode }
      );
    },
    []
  );

  const handleJoinRoomFromInvite = useCallback(
    (roomCode: string, role: 'player' | 'spectator') => {
      setPlayMode('online_cloud');
      setInitialRoomCode(roomCode.trim().toUpperCase());
      setInitialJoinRole(role);
      setAutoJoinNonce((n) => n + 1);
      setActivePage('online_multiplayer');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  const handleAutoJoinConsumed = useCallback(() => {
    setInitialRoomCode(null);
    setAutoJoinNonce(0);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('room') || url.searchParams.has('join') || url.searchParams.has('role')) {
        url.searchParams.delete('room');
        url.searchParams.delete('join');
        url.searchParams.delete('role');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // ignore history errors
    }
  }, []);

  const approvedQuestions = useMemo(
    () => allQuestions.filter((q) => q.status !== 'rejected'),
    [allQuestions]
  );

  const handleSeedFoundationalPack = async () => {
    if (!user || !isAdmin) return;
    setSeeding(true);
    try {
      const existingIds = new Set(allQuestions.map((q) => q.id));
      await seedInitialQuestionsToFirestore(user.uid, existingIds);
      const mains = await loadMainCategories();
      await Promise.all([
        loadQuestions(true, true),
        loadSubcategories(true, mains),
      ]);
    } finally {
      setSeeding(false);
    }
  };

  const handleGoogleLogin = async () => {
    setAuthLoading(true);
    try {
      await signInWithGooglePopup();
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await signOutUser();
    setIsAdmin(false);
  };

  const autoSaveMatch = useCallback(
    async (overrides?: Partial<UserGameMatch>) => {
      // Strict isolation: Local Offline Mode and offline states never write match state to Firestore
      if (!user || playMode === 'offline_local' || !isOnline) return;
      const matchId = overrides?.id || currentMatchId || generateMatchId();
      if (!currentMatchId) {
        setCurrentMatchId(matchId);
      }

      const title =
        overrides?.matchTitle ||
        (teams && teams.length >= 2
          ? `${teams[0].name} ضد ${teams[1].name}`
          : 'مباراة نِزال');

      const payload: UserGameMatch = {
        id: matchId,
        userId: user.uid,
        userEmail: user.email || null,
        userName: user.displayName || null,
        matchTitle: title,
        status: 'in_progress',
        mode: 'local',
        teams,
        teamSubcategoryIds,
        selectedSubcategories,
        orderedTeamSelections,
        activeTeamIndex,
        usedTileKeys,
        roundUsedQuestionIds,
        timerDuration,
        isGameLocked,
        activePage,
        activeQuestionState: activeQuestionSavedRef.current,
        totalQuestionsPlayed: usedTileKeys.length,
        updatedAt: Date.now(),
        ...overrides,
      };

      try {
        await saveMatchProgressToFirestore(payload);
      } catch (err) {
        console.warn('Auto-save match progress error:', err);
      }
    },
    [
      user,
      playMode,
      isOnline,
      currentMatchId,
      teams,
      teamSubcategoryIds,
      selectedSubcategories,
      orderedTeamSelections,
      activeTeamIndex,
      usedTileKeys,
      roundUsedQuestionIds,
      timerDuration,
      isGameLocked,
      activePage,
    ]
  );

  const autoSaveMatchRef = useRef(autoSaveMatch);
  autoSaveMatchRef.current = autoSaveMatch;

  const handleActiveQuestionChange = useCallback((st: any | null) => {
    const prev = activeQuestionSavedRef.current;
    if (prev === null && st === null) return;
    if (prev && st && JSON.stringify(prev) === JSON.stringify(st)) {
      return;
    }
    activeQuestionSavedRef.current = st;

    const tileAlreadyResolved =
      !st && Boolean(prev?.tileKey) && resolvedTileKeysRef.current.has(prev.tileKey);
    const isDiscreteOpenOrPauseChange =
      Boolean(st) && (!prev || prev.tileKey !== st.tileKey || prev.timerPaused !== st.timerPaused);
    const isManualClose = !st && !tileAlreadyResolved;

    if (userRef.current && isGameLockedRef.current && (isDiscreteOpenOrPauseChange || isManualClose)) {
      void autoSaveMatchRef.current({ activeQuestionState: st });
    }
  }, []);

  // Periodic auto-save to Firestore every 30 seconds ONLY when online and not in Local Offline Mode
  useEffect(() => {
    if (
      !user ||
      playMode === 'offline_local' ||
      !isOnline ||
      !isGameLocked ||
      !currentMatchId ||
      activePage === 'results'
    ) {
      return;
    }

    const interval = setInterval(() => {
      autoSaveMatch();
    }, 30000);

    const handleBeforeUnload = () => {
      autoSaveMatch();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      clearInterval(interval);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [user, playMode, isOnline, isGameLocked, currentMatchId, activePage, autoSaveMatch]);

  const handleSyncOfflineData = useCallback(async (): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const currentStatus = await getOfflineDataStatus();
      setOfflineStatus({ ...currentStatus, syncing: false });
      return currentStatus.ready;
    }

    setOfflineStatus((prev) => ({ ...prev, syncing: true }));
    try {
      const mains = await loadMainCategories();
      const [questions, subs] = await Promise.all([
        loadQuestions(isAdmin),
        loadSubcategories(isAdmin, mains),
      ]);
      setCategoriesLoaded(true);

      const syncRes = await syncOfflineDatasetAtomically(
        {
          mainCategories: mains,
          subcategories: subs,
          questions: (questions || []).filter((q) => q.status !== 'rejected'),
          source: 'firebase',
        },
        { precacheMedia: true, force: true }
      );
      const nextStatus = await getOfflineDataStatus();
      setOfflineStatus({ ...nextStatus, syncing: false });
      return syncRes.ok;
    } catch {
      const fallbackStatus = await getOfflineDataStatus();
      setOfflineStatus({ ...fallbackStatus, syncing: false });
      return fallbackStatus.ready;
    }
  }, [isAdmin, loadMainCategories, loadQuestions, loadSubcategories]);

  const handleStartOfflineLocalPlay = useCallback(
    async (requestedPage?: PageView) => {
      let snapshot = await loadActiveOfflineDataset();

      const isSnapshotFresh =
        Boolean(snapshot) &&
        snapshot!.questions.length > 0 &&
        isOfflineBuiltinSigCurrent() &&
        !isQuestionsCacheInvalidatedSince(snapshot!.syncedAt) &&
        Date.now() - snapshot!.syncedAt < PUBLIC_QUESTIONS_FRESH_MS;

      if (isOnline && !isFirestoreQuotaPaused() && !isSnapshotFresh) {
        await handleSyncOfflineData();
        snapshot = await loadActiveOfflineDataset();
      } else if (
        snapshot &&
        isOnline &&
        snapshot.mediaUrlsCached < snapshot.mediaUrlsTotal
      ) {
        precacheOfflineMediaInBackground(snapshot);
      }

      if (!snapshot) {
        setOfflineModalMode('needs_initial_download');
        return;
      }

      // Hydrate from verified local IndexedDB snapshot when offline, not yet synced, or refreshed
      if (
        !isOnline ||
        !categoriesLoaded ||
        !isSnapshotFresh ||
        !publicQuestionsLoadedRef.current
      ) {
        const builtinForMerge =
          !isOnline || !isOfflineBuiltinSigCurrent()
            ? await loadExpandedQuestionsBank().catch(() => [])
            : [];
        const resolvedQuestions =
          builtinForMerge.length > 0
            ? mergeActiveQuestionsWithManifest({
                firestoreQuestions: snapshot.questions,
                builtinQuestions: builtinForMerge,
                deletedBuiltinIds: readPersistentDeletedBuiltinIdsFallback(),
              })
            : snapshot.questions;

        setMainCategories(snapshot.mainCategories);
        setSubcategories(snapshot.subcategories);
        setAllQuestions(resolvedQuestions);
        setCategoriesLoaded(true);
        publicQuestionsLoadedRef.current =
          !isOnline || !isQuestionsCacheInvalidatedSince(snapshot.syncedAt);
      }

      setPlayMode('offline_local');
      setOfflineModalMode(null);

      const destination: PageView =
        requestedPage || (isGameLocked ? 'board' : 'categories');
      setActivePage(destination);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [
      isOnline,
      categoriesLoaded,
      handleSyncOfflineData,
      isGameLocked,
      PUBLIC_QUESTIONS_FRESH_MS,
    ]
  );

  const handleNavigate = (page: PageView, skipExitConfirm = false) => {
    if (
      !skipExitConfirm &&
      activePage === 'board' &&
      isGameLocked &&
      page !== 'board' &&
      page !== 'categories' &&
      page !== 'setup' &&
      page !== 'results'
    ) {
      setPendingExitTarget(page);
      return;
    }

    // Online Multiplayer requires active internet connection
    if (page === 'online_multiplayer') {
      if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        setOfflineModalMode('online_required_for_multiplayer');
        return;
      }
      setPlayMode('online_cloud');
    }

    // Local gameplay routes: allow seamless entry in Local Offline Mode (or when offline via IndexedDB verification)
    if (page === 'categories' || page === 'setup' || page === 'board') {
      if (playMode === 'offline_local' || !isOnline) {
        if (page === 'board' && !isGameLocked && !isAllTeamsSelectionComplete) {
          const firstIncompleteIdx = teams.findIndex(
            (t) => (teamSubcategoryIds[t.id] || []).length < SUBCATEGORIES_PER_TEAM
          );
          if (firstIncompleteIdx >= 0) {
            setSelectingTeamIndex(firstIncompleteIdx);
          }
          void handleStartOfflineLocalPlay('categories');
          return;
        }
        void handleStartOfflineLocalPlay(page);
        return;
      }
    }

    // 1. Mandatory Sign-in: require user authentication for cloud-synced / account features
    const protectedPages: PageView[] = [
      'categories',
      'setup',
      'board',
      'online_multiplayer',
      'my_matches',
      'my_lists',
      'friends',
      'profile',
    ];

    if (!user && protectedPages.includes(page)) {
      if (isGameLocked && (page === 'board' || page === 'categories' || page === 'setup')) {
        // Allow ongoing active game session to continue without interruption
      } else {
        setPendingPlayTarget(page);
        setIsAuthModalOpen(true);
        return;
      }
    }

    if (page === 'categories') {
      setInitialMainCategoryId(null);
    }

    // Never block returning to board if the game is already in progress / locked!
    if (page === 'board' && !isGameLocked && !isAllTeamsSelectionComplete) {
      // Do not allow entering the board until every team has selected 3 unique subcategories
      const firstIncompleteIdx = teams.findIndex(
        (t) => (teamSubcategoryIds[t.id] || []).length < SUBCATEGORIES_PER_TEAM
      );
      if (firstIncompleteIdx >= 0) {
        setSelectingTeamIndex(firstIncompleteIdx);
      }
      setActivePage('categories');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (page === 'admin' && !isAdmin) {
      setActivePage('home');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setActivePage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const clearModalLocalStorage = () => {
    try {
      localStorage.removeItem('nizal_pinned_tile_questions_v1');
      localStorage.removeItem('nizal_active_question_modal_v1');
    } catch {
      // ignore
    }
  };

  const handleResumeIncompleteMatch = (matchToResume: UserGameMatch) => {
    if (!matchToResume) {
      alert('تعذر استعادة المباراة: بيانات هذه المباراة غير مكتملة.');
      return;
    }

    // 1. Online match: transition immediately to online multiplayer room
    if (matchToResume.mode === 'online' && matchToResume.roomCode) {
      setInitialRoomCode(matchToResume.roomCode);
      setIsResumeModalOpen(false);
      setIncompleteMatch(null);
      setActivePage('online_multiplayer');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    // 2. Local match: validate teams and restore state to game board
    if (!Array.isArray(matchToResume.teams) || matchToResume.teams.length < 2) {
      alert('تعذر استعادة المباراة: بيانات هذه المباراة غير مكتملة.');
      return;
    }

    setCurrentMatchId(matchToResume.id);
    if (Array.isArray(matchToResume.teams) && matchToResume.teams.length >= 2) {
      setTeams(matchToResume.teams);
    }
    if (matchToResume.teamSubcategoryIds) {
      setTeamSubcategoryIds(matchToResume.teamSubcategoryIds);
    }
    if (typeof matchToResume.activeTeamIndex === 'number') {
      setActiveTeamIndex(matchToResume.activeTeamIndex);
    }
    if (Array.isArray(matchToResume.usedTileKeys)) {
      resolvedTileKeysRef.current = new Set(matchToResume.usedTileKeys);
      setUsedTileKeys(matchToResume.usedTileKeys);
    }
    if (Array.isArray(matchToResume.roundUsedQuestionIds)) {
      setRoundUsedQuestionIds(matchToResume.roundUsedQuestionIds);
    }
    if (typeof matchToResume.timerDuration === 'number') {
      setTimerDuration(
        normalizeQuestionTimerDuration(matchToResume.timerDuration, 60)
      );
    }
    setIsGameLocked(true);

    if (matchToResume.activeQuestionState?.tileKey) {
      const qState = matchToResume.activeQuestionState;
      const resumedDuration = normalizeQuestionTimerDuration(
        matchToResume.timerDuration,
        60
      );
      const restoredModalData = {
        activeSelection: {
          tileKey: qState.tileKey,
          subcategoryId: qState.subcategoryId,
          subcategoryName: qState.subcategoryName,
          mainCategoryName: qState.mainCategoryName,
          points: qState.points,
          question: {
            id: qState.questionId,
            questionText: qState.questionText,
            correctAnswer: qState.correctAnswer,
            mediaType: qState.mediaType,
            imageUrl: qState.imageUrl,
            answerImageUrl: qState.answerImageUrl,
            audioUrl: qState.audioUrl,
            audioMaxPlays: qState.audioMaxPlays ?? null,
            explanation: qState.explanation,
            points: qState.points,
            mainCategory: qState.mainCategoryName,
            subcategory: qState.subcategoryName,
            subcategoryId: qState.subcategoryId,
            type: 'direct',
          },
        },
        answerRevealed: Boolean(qState.answerRevealed),
        timeLeft:
          typeof qState.timeLeft === 'number'
            ? Math.max(0, Math.min(resumedDuration, Math.round(qState.timeLeft)))
            : resumedDuration,
        timerPaused: Boolean(qState.timerPaused),
        audioPlaysUsed:
          typeof qState.audioPlaysUsed === 'number' ? qState.audioPlaysUsed : 0,
      };
      try {
        localStorage.setItem(
          'nizal_active_question_modal_v1',
          JSON.stringify(restoredModalData)
        );
      } catch {
        // ignore
      }
      activeQuestionSavedRef.current = qState;
    } else {
      try {
        localStorage.removeItem('nizal_active_question_modal_v1');
      } catch {
        // ignore
      }
      activeQuestionSavedRef.current = null;
    }

    setIsResumeModalOpen(false);
    setIncompleteMatch(null);
    const targetPage: PageView =
      matchToResume.activePage === 'results' ? 'results' : 'board';
    setActivePage(targetPage);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStartNewGameFromResumeModal = async () => {
    if (incompleteMatch && user) {
      try {
        await markMatchAbandoned(incompleteMatch.id, user.uid);
      } catch (err) {
        console.warn('Failed to mark previous match abandoned:', err);
      }
    }
    clearModalLocalStorage();
    setIsResumeModalOpen(false);
    setIncompleteMatch(null);
    const freshId = generateMatchId();
    setCurrentMatchId(freshId);
    setIsGameLocked(false);
    resolvedTileKeysRef.current = new Set();
    setUsedTileKeys([]);
    setRoundUsedQuestionIds([]);
    setTeams((prev) => prev.map((t) => ({ ...t, score: 0 })));
    lastFinishedTeamSubcategoryIdsRef.current = null;
    clearSelectedCategoriesAfterMatch();
    setActivePage('categories');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Game Board Handlers
  const handleStartGameFromSetup = () => {
    if (!user && playMode !== 'offline_local' && isOnline) {
      setPendingPlayTarget('setup');
      setIsAuthModalOpen(true);
      return;
    }

    const playableIdSet = new Set(playableSubcategories.map((s) => s.id));
    const hasUnavailablePick = teams.some((t) =>
      (teamSubcategoryIds[t.id] || []).some((subId) => !playableIdSet.has(subId))
    );

    if (!isAllTeamsSelectionComplete || hasUnavailablePick) {
      if (hasUnavailablePick) {
        setTeamSubcategoryIds((prev) =>
          sanitizeTeamSubcategoryPicks(prev, teams, playableSubcategories)
        );
      }
      const firstIncompleteIdx = teams.findIndex(
        (t) =>
          (teamSubcategoryIds[t.id] || []).filter((id) => playableIdSet.has(id))
            .length < SUBCATEGORIES_PER_TEAM
      );
      if (firstIncompleteIdx >= 0) {
        setSelectingTeamIndex(firstIncompleteIdx);
      }
      setActivePage('categories');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    clearModalLocalStorage();
    setIsGameLocked(true);
    const updatedTeams = teams.map((t, idx) => ({
      ...t,
      name: t.name.trim() || `الفريق ${idx + 1}`,
      score: 0,
    }));
    setTeams(updatedTeams);
    resolvedTileKeysRef.current = new Set();
    setUsedTileKeys([]);
    setRoundUsedQuestionIds([]);
    setActiveTeamIndex(0);
    activeQuestionSavedRef.current = null;

    const freshMatchId = generateMatchId();
    setCurrentMatchId(freshMatchId);
    autoSaveMatch({
      id: freshMatchId,
      status: 'in_progress',
      mode: 'local',
      teams: updatedTeams,
      usedTileKeys: [],
      roundUsedQuestionIds: [],
      activeTeamIndex: 0,
      activePage: 'board',
      activeQuestionState: null,
      isGameLocked: true,
    });

    soundFX.playChallengeStart();
    setActivePage('board');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const defaultTotalBoardTiles = Math.max(
    1,
    orderedTeamSelections.length * 5
  );

  const handleAwardPoints = (
    teamIndex: number,
    points: number,
    tileKey: string,
    questionId: string,
    playableTilesCount?: number
  ) => {
    // Synchronous + state idempotency guard: strictly prevent double scoring for the same tile
    if (resolvedTileKeysRef.current.has(tileKey) || usedTileKeys.includes(tileKey)) {
      return;
    }
    if (!Number.isInteger(teamIndex) || teamIndex < 0 || teamIndex >= teams.length) {
      return;
    }
    if (!Number.isFinite(points) || points <= 0) {
      return;
    }
    resolvedTileKeysRef.current.add(tileKey);

    const nextTeams = teams.map((t, idx) =>
      idx === teamIndex ? { ...t, score: t.score + points } : t
    );
    setTeams(nextTeams);

    const nextUsedTiles = [...usedTileKeys, tileKey];
    setUsedTileKeys(nextUsedTiles);
    const nextRoundUsed = roundUsedQuestionIds.includes(questionId)
      ? roundUsedQuestionIds
      : [...roundUsedQuestionIds, questionId];
    setRoundUsedQuestionIds(nextRoundUsed);
    setUsedQuestionIds((prev) =>
      prev.includes(questionId) ? prev : [...prev, questionId]
    );
    const nextTeamIdx =
      nextTeams.length > 0 ? (activeTeamIndex + 1) % nextTeams.length : 0;
    setActiveTeamIndex(nextTeamIdx);
    activeQuestionSavedRef.current = null;

    const targetTotal =
      typeof playableTilesCount === 'number' && playableTilesCount > 0
        ? playableTilesCount
        : defaultTotalBoardTiles;

    const isMatchFinished = nextUsedTiles.length >= targetTotal;
    const outcome = evaluateMatchOutcome(nextTeams);

    autoSaveMatch({
      teams: nextTeams,
      usedTileKeys: nextUsedTiles,
      roundUsedQuestionIds: nextRoundUsed,
      activeTeamIndex: nextTeamIdx,
      status: isMatchFinished ? 'completed' : 'in_progress',
      winnerTeamName: isMatchFinished ? outcome.winnerTeamName : undefined,
      winnerScore: isMatchFinished ? outcome.topScore : undefined,
      activeQuestionState: null,
      activePage: isMatchFinished ? 'results' : 'board',
    });

    if (isMatchFinished) {
      if (playMode !== 'offline_local' && isOnline) {
        recordGameSessionInFirestore({
          teams: nextTeams,
          selectedSubcategories,
          totalQuestionsPlayed: nextUsedTiles.length,
          winnerTeamName: outcome.winnerTeamName,
          winnerScore: outcome.topScore,
          userId: user?.uid || null,
        }).catch(() => {});

        if (user?.uid) {
          const subMap = new Map(subcategories.map((s) => [s.id, s.name]));
          void fetchAllMatchesForUser(user.uid)
            .then((ms) =>
              syncMyProfileStats(user, ms, {
                resolveCategoryName: (token) => subMap.get(token) || token,
              })
            )
            .catch(() => {});
        }
      } else {
        enqueuePendingOfflineMatch({
          id: currentMatchId || `offline_match_${Date.now()}`,
          userId: user?.uid || null,
          userEmail: user?.email || null,
          userName: user?.displayName || null,
          matchTitle:
            nextTeams.length >= 2
              ? `${nextTeams[0]?.name || 'الفريق 1'} ضد ${nextTeams[1]?.name || 'الفريق 2'}`
              : 'مباراة نِزال محلية',
          teams: nextTeams,
          selectedSubcategories,
          usedTileKeys: nextUsedTiles,
          totalQuestionsPlayed: nextUsedTiles.length,
          winnerTeamName: outcome.winnerTeamName,
          winnerScore: outcome.topScore,
          completedAtMs: Date.now(),
        });
      }

      soundFX.playMatchWin();
      clearSelectedCategoriesAfterMatch(teamSubcategoryIds);
      setActivePage('results');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleMarkTileUsedNoPoints = (
    tileKey: string,
    questionId: string,
    playableTilesCount?: number
  ) => {
    // Synchronous + state idempotency guard: prevent marking the same tile used twice
    if (resolvedTileKeysRef.current.has(tileKey) || usedTileKeys.includes(tileKey)) {
      return;
    }
    resolvedTileKeysRef.current.add(tileKey);

    const nextUsedTiles = [...usedTileKeys, tileKey];
    setUsedTileKeys(nextUsedTiles);
    const nextRoundUsed = roundUsedQuestionIds.includes(questionId)
      ? roundUsedQuestionIds
      : [...roundUsedQuestionIds, questionId];
    setRoundUsedQuestionIds(nextRoundUsed);
    setUsedQuestionIds((prev) =>
      prev.includes(questionId) ? prev : [...prev, questionId]
    );
    const nextTeamIdx =
      teams.length > 0 ? (activeTeamIndex + 1) % teams.length : 0;
    setActiveTeamIndex(nextTeamIdx);
    activeQuestionSavedRef.current = null;

    const targetTotal =
      typeof playableTilesCount === 'number' && playableTilesCount > 0
        ? playableTilesCount
        : defaultTotalBoardTiles;

    const isMatchFinished = nextUsedTiles.length >= targetTotal;
    const outcome = evaluateMatchOutcome(teams);

    autoSaveMatch({
      teams,
      usedTileKeys: nextUsedTiles,
      roundUsedQuestionIds: nextRoundUsed,
      activeTeamIndex: nextTeamIdx,
      status: isMatchFinished ? 'completed' : 'in_progress',
      winnerTeamName: isMatchFinished ? outcome.winnerTeamName : undefined,
      winnerScore: isMatchFinished ? outcome.topScore : undefined,
      activeQuestionState: null,
      activePage: isMatchFinished ? 'results' : 'board',
    });

    if (isMatchFinished) {
      if (playMode !== 'offline_local' && isOnline) {
        recordGameSessionInFirestore({
          teams,
          selectedSubcategories,
          totalQuestionsPlayed: nextUsedTiles.length,
          winnerTeamName: outcome.winnerTeamName,
          winnerScore: outcome.topScore,
          userId: user?.uid || null,
        }).catch(() => {});

        if (user?.uid) {
          const subMap = new Map(subcategories.map((s) => [s.id, s.name]));
          void fetchAllMatchesForUser(user.uid)
            .then((ms) =>
              syncMyProfileStats(user, ms, {
                resolveCategoryName: (token) => subMap.get(token) || token,
              })
            )
            .catch(() => {});
        }
      } else {
        enqueuePendingOfflineMatch({
          id: currentMatchId || `offline_match_${Date.now()}`,
          userId: user?.uid || null,
          userEmail: user?.email || null,
          userName: user?.displayName || null,
          matchTitle:
            teams.length >= 2
              ? `${teams[0]?.name || 'الفريق 1'} ضد ${teams[1]?.name || 'الفريق 2'}`
              : 'مباراة نِزال محلية',
          teams,
          selectedSubcategories,
          usedTileKeys: nextUsedTiles,
          totalQuestionsPlayed: nextUsedTiles.length,
          winnerTeamName: outcome.winnerTeamName,
          winnerScore: outcome.topScore,
          completedAtMs: Date.now(),
        });
      }

      soundFX.playMatchWin();
      clearSelectedCategoriesAfterMatch(teamSubcategoryIds);
      setActivePage('results');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const clearSelectedCategoriesAfterMatch = (
    snapshotForRematch?: Record<string, string[]>
  ) => {
    if (snapshotForRematch) {
      const cloned: Record<string, string[]> = {};
      Object.entries(snapshotForRematch).forEach(([teamId, ids]) => {
        if (Array.isArray(ids)) cloned[teamId] = [...ids];
      });
      lastFinishedTeamSubcategoryIdsRef.current = cloned;
    }
    const emptyMap: Record<string, string[]> = {};
    teams.forEach((t) => {
      emptyMap[t.id] = [];
    });
    setTeamSubcategoryIds(emptyMap);
    setSelectingTeamIndex(0);
    setIsGameLocked(false);
  };

  const handleResetBoard = () => {
    clearModalLocalStorage();
    resolvedTileKeysRef.current = new Set();
    setTeams((prev) => prev.map((t) => ({ ...t, score: 0 })));
    setUsedTileKeys([]);
    setRoundUsedQuestionIds([]);
    setActiveTeamIndex(0);
  };

  const hasActiveGame =
    isAllTeamsSelectionComplete &&
    (usedTileKeys.length > 0 || teams.some((t) => t.score > 0));

  const showInitialLoadingScreen = !categoriesLoaded || !initialMinSplashDone;

  // Dedicated Mobile QR Player View for "ولا كلمة"
  if (wkQrParams) {
    return (
      <MotionConfig reducedMotion="user">
        <WalaKalimaPlayerPage
          sessionId={wkQrParams.sessionId}
          qrToken={wkQrParams.qrToken}
          onExitToHome={() => {
            try {
              const url = new URL(window.location.href);
              url.searchParams.delete('wkSession');
              url.searchParams.delete('wkToken');
              window.history.replaceState({}, '', url.toString());
            } catch {
              // ignore
            }
            setWkQrParams(null);
            setActivePage('home');
          }}
        />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div
        id="top"
        dir="rtl"
        className="min-h-screen flex flex-col bg-[#F3F5E9] dark:bg-[#0F1411] text-[#1B1F1C] dark:text-[#F1F4EE] transition-colors duration-200"
      >
      <AnimatePresence>
        {showInitialLoadingScreen && (
          <motion.div
            key="nizal-initial-loading-screen"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 1.015 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 z-50"
          >
            <NizalLoadingScreen
              brandName={brandName}
              variant="fullscreen"
            />
          </motion.div>
        )}
      </AnimatePresence>
      <Navbar
        brandName={brandName}
        activePage={activePage}
        onNavigate={handleNavigate}
        hasActiveGame={hasActiveGame}
        isGameLocked={isGameLocked}
        selectedSubcategoriesCount={orderedTeamSelections.length}
        user={user}
        myProfile={myPlayerProfile}
        isAdmin={isAdmin}
        onOpenAuth={() => setIsAuthModalOpen(true)}
        onLogout={handleLogout}
        onOpenMyProfile={() => {
          setViewingProfileUid(null);
          handleNavigate('profile');
        }}
        onJoinRoomFromInvite={handleJoinRoomFromInvite}
        disableCloudSync={playMode === 'offline_local' || !isOnline}
      />

      <OfflineIndicator />

      <main className="flex-1">
        <AnimatePresence mode="wait">
          <motion.div
            key={activePage}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            <RouteErrorBoundary
              resetKey={activePage}
              onNavigateHome={() => handleNavigate('home')}
            >
              <Suspense fallback={<PageFallback />}>
              {activePage === 'home' && (
              <HomePage
                onStartCategorySelection={() => {
                  setInitialMainCategoryId(null);
                  void handleStartOfflineLocalPlay('categories');
                }}
                onStartOfflineLocalGame={() => {
                  setInitialMainCategoryId(null);
                  void handleStartOfflineLocalPlay('categories');
                }}
                onSelectMainCategory={(mainCategoryId) => {
                  setInitialMainCategoryId(mainCategoryId);
                  void handleStartOfflineLocalPlay('categories');
                }}
                onNavigate={handleNavigate}
                mainCategories={effectiveMainCategories}
                subcategories={activeSubcategories}
                offlineStatus={offlineStatus}
                isOnline={isOnline}
                onSyncOfflineData={() => void handleSyncOfflineData()}
                onRefreshLatestUpdates={() => void checkCatalogUpdates({ force: true })}
                refreshingLatestUpdates={refreshingCatalog}
              />
            )}

            {activePage === 'how_to_play' && (
              <HowToPlayPage
                onBackToHome={() => handleNavigate('home')}
                onStartLocalGame={() => void handleStartOfflineLocalPlay('categories')}
                onStartOnlineGame={() => handleNavigate('online_multiplayer')}
              />
            )}

            {(activePage === 'categories' || activePage === 'setup') && (
              <CategorySelectionPage
                teams={teams}
                onUpdateTeams={handleUpdateTeams}
                selectingTeamIndex={selectingTeamIndex}
                onChangeSelectingTeamIndex={setSelectingTeamIndex}
                teamSubcategoryIds={teamSubcategoryIds}
                onUpdateTeamSubcategoryIds={handleUpdateTeamSubcategoryIds}
                mainCategories={effectiveMainCategories}
                subcategories={activeSubcategories}
                approvedQuestions={approvedQuestions}
                initialMainCategoryId={initialMainCategoryId}
                initialSection={activePage === 'setup' ? 'teams' : 'categories'}
                timerDuration={timerDuration}
                onUpdateTimer={(nextSeconds) =>
                  setTimerDuration(normalizeQuestionTimerDuration(nextSeconds, 60))
                }
                approvedQuestionsCount={approvedQuestions.length}
                isAdmin={isAdmin}
                onSeedQuestions={handleSeedFoundationalPack}
                seeding={seeding}
                isGameLocked={isGameLocked}
                onBackToHome={() => handleNavigate('home')}
                onConfirmSelection={() => handleNavigate('setup')}
                onStartGameDirectly={handleStartGameFromSetup}
                onGoToBoard={() => handleNavigate('board')}
              />
            )}

            {activePage === 'board' && (
              <GameBoardPage
                teams={teams}
                activeTeamIndex={activeTeamIndex}
                orderedTeamSelections={orderedTeamSelections}
                selectedSubcategories={selectedSubcategories}
                mainCategories={effectiveMainCategories}
                subcategories={activeSubcategories}
                usedTileKeys={usedTileKeys}
                roundUsedQuestionIds={roundUsedQuestionIds}
                usedQuestionIds={usedQuestionIds}
                timerDuration={timerDuration}
                approvedQuestions={approvedQuestions}
                isGameLocked={isGameLocked}
                userId={user?.uid || null}
                seenQuestionIds={seenQuestionIds}
                questionDedupSettings={questionDedupSettings}
                onRecordQuestionSeen={handleRecordQuestionSeen}
                onAwardPoints={handleAwardPoints}
                onMarkTileUsedNoPoints={handleMarkTileUsedNoPoints}
                onSelectTurn={setActiveTeamIndex}
                onFinishGame={() => {
                  if (user?.uid && playMode !== 'offline_local' && isOnline) {
                    flushPendingSeenQuestions(user.uid).catch(() => {});
                  }
                  clearSelectedCategoriesAfterMatch(teamSubcategoryIds);
                  soundFX.playMatchWin();
                  handleNavigate('results');
                }}
                onResetBoard={handleResetBoard}
                onGoToCategories={() => handleNavigate('categories')}
                onGoToSetup={() => handleNavigate('setup')}
                isAdmin={isAdmin}
                onSeedQuestions={handleSeedFoundationalPack}
                seeding={seeding}
                onActiveQuestionChange={handleActiveQuestionChange}
                visualEffectsSettings={visualEffectsSettings}
                matchId={currentMatchId || 'local_match'}
                walaKalimaSettings={walaKalimaSettings}
                onRefreshQuestions={
                  isOnline && playMode !== 'offline_local'
                    ? () => loadQuestions(isAdmin, true)
                    : undefined
                }
              />
            )}

            {activePage === 'results' && (
              <ResultsPage
                teams={teams}
                usedCount={usedTileKeys.length}
                celebrationKey={`local_${currentMatchId || 'session'}_${usedTileKeys.length}_${teams
                  .map((t) => `${t.id}:${t.score}`)
                  .join('_')}`}
                visualEffectsSettings={visualEffectsSettings}
                onPlayAgainSameTeams={() => {
                  lastFinishedTeamSubcategoryIdsRef.current = null;
                  handleResetBoard();
                  clearSelectedCategoriesAfterMatch();
                  setIsGameLocked(false);
                  soundFX.playChallengeStart();
                  handleNavigate('categories');
                }}
                onEditTeamsNewGame={() => {
                  lastFinishedTeamSubcategoryIdsRef.current = null;
                  handleResetBoard();
                  clearSelectedCategoriesAfterMatch();
                  handleNavigate('categories');
                }}
                onBackHome={() => {
                  lastFinishedTeamSubcategoryIdsRef.current = null;
                  setPlayMode(null);
                  handleResetBoard();
                  clearSelectedCategoriesAfterMatch();
                  handleNavigate('home');
                }}
                onOpenAchievements={
                  user ? () => handleNavigate('achievements') : undefined
                }
                rewardsLevel={myPlayerProfile?.rewards?.level ?? null}
              />
            )}

            {activePage === 'contact' && (
              <ContactPage
                contactSettings={contactSettings}
                isAdmin={isAdmin}
                onNavigate={handleNavigate}
                user={user}
                onOpenAuthModal={() => setIsAuthModalOpen(true)}
              />
            )}

            {activePage === 'my_lists' && (
              <MyQuestionListsPage
                user={user}
                mainCategories={effectiveMainCategories}
                subcategories={activeSubcategories}
                onOpenAuthModal={() => setIsAuthModalOpen(true)}
                onNavigateHome={() => handleNavigate('home')}
              />
            )}

            {activePage === 'my_matches' && (
              <MyMatchesPage
                user={user}
                subcategories={subcategories}
                onOpenAuthModal={() => setIsAuthModalOpen(true)}
                onResumeMatch={handleResumeIncompleteMatch}
                onNavigateHome={() => handleNavigate('home')}
                onOpenMyProfile={() => {
                  setViewingProfileUid(null);
                  handleNavigate('profile');
                }}
              />
            )}

            {activePage === 'friends' && (
              <FriendsPage
                user={user}
                activeOnlineRoomCode={onlineActivity.roomCode}
                onOpenAuthModal={() => setIsAuthModalOpen(true)}
                onNavigateHome={() => handleNavigate('home')}
                onEnterRoom={handleJoinRoomFromInvite}
                onOpenFullProfile={(uid) => {
                  setViewingProfileUid(uid);
                  handleNavigate('profile');
                }}
              />
            )}

            {activePage === 'profile' && (
              <PlayerProfilePage
                user={user}
                isAdmin={isAdmin}
                myProfile={myPlayerProfile}
                viewingUid={viewingProfileUid}
                mainCategories={effectiveMainCategories}
                subcategories={subcategories}
                onProfileUpdated={(updated) => setMyPlayerProfile(updated)}
                onOpenMyProfile={() => setViewingProfileUid(null)}
                onBack={() => {
                  if (viewingProfileUid && viewingProfileUid !== user?.uid) {
                    handleNavigate('friends');
                  } else {
                    handleNavigate('home');
                  }
                }}
                onOpenAuthModal={() => setIsAuthModalOpen(true)}
                onNavigate={handleNavigate}
              />
            )}

            {activePage === 'achievements' && (
              <AchievementsPage
                user={user}
                myProfile={myPlayerProfile}
                onProfileUpdated={(updated) => setMyPlayerProfile(updated)}
                onBack={() => handleNavigate('profile')}
                onOpenAuthModal={() => setIsAuthModalOpen(true)}
                onNavigate={handleNavigate}
              />
            )}

            {activePage === 'leaderboard' && (
              <LeaderboardPage
                user={user}
                myProfile={myPlayerProfile}
                isAdmin={isAdmin}
                onBack={() => handleNavigate('home')}
                onOpenAuthModal={() => setIsAuthModalOpen(true)}
                onViewPlayerProfile={(uid) => {
                  setViewingProfileUid(uid === user?.uid ? null : uid);
                  handleNavigate('profile');
                }}
                onOpenAchievements={() => handleNavigate('achievements')}
              />
            )}

            {activePage === 'online_multiplayer' && (
              <OnlineMultiplayerPage
                user={user}
                mainCategories={effectiveMainCategories}
                subcategories={activeSubcategories}
                approvedQuestions={approvedQuestions}
                seenQuestionIds={seenQuestionIds}
                questionDedupSettings={questionDedupSettings}
                onRecordQuestionSeen={handleRecordQuestionSeen}
                onNavigateHome={() => handleNavigate('home')}
                onNavigate={handleNavigate}
                onOpenAuthModal={() => setIsAuthModalOpen(true)}
                initialRoomCode={initialRoomCode}
                initialJoinRole={initialJoinRole}
                autoJoinNonce={autoJoinNonce}
                onAutoJoinConsumed={handleAutoJoinConsumed}
                onPresenceActivityChange={handlePresenceActivityChange}
                visualEffectsSettings={visualEffectsSettings}
                walaKalimaSettings={walaKalimaSettings}
              />
            )}

            {activePage === 'admin' &&
              (isAdmin ? (
                <AdminDashboardPage
                  user={user}
                  isAdmin={isAdmin}
                  authLoading={authLoading}
                  questions={allQuestions}
                  mainCategories={mainCategories}
                  subcategories={subcategories}
                  contactSettings={contactSettings}
                  questionDedupSettings={questionDedupSettings}
                  visualEffectsSettings={visualEffectsSettings}
                  loadingQuestions={loadingQuestions}
                  onLoginGoogle={handleGoogleLogin}
                  onOpenAuthModal={() => setIsAuthModalOpen(true)}
                  onLogout={handleLogout}
                  onRefreshQuestions={async () => {
                    clearStoredPublicCatalogEtag();
                    await invalidateSharedPublicCatalogBestEffort();
                    await loadQuestions(isAdmin, true);
                  }}
                  onRefreshMainCategories={async () => {
                    clearStoredPublicCatalogEtag();
                    await invalidateSharedPublicCatalogBestEffort();
                    const mains = await loadMainCategories(true);
                    const subs = await loadSubcategories(isAdmin, mains, true);
                    const activeQs = allQuestionsRef.current.filter(
                      (q) => q.status !== 'rejected'
                    );
                    if (activeQs.length > 0) {
                      void syncOfflineDatasetAtomically(
                        {
                          mainCategories: mains,
                          subcategories: subs,
                          questions: activeQs,
                          source: 'firebase',
                        },
                        { precacheMedia: false }
                      );
                    }
                  }}
                  onRefreshSubcategories={async () => {
                    clearStoredPublicCatalogEtag();
                    await invalidateSharedPublicCatalogBestEffort();
                    const subs = await loadSubcategories(isAdmin, undefined, true);
                    const activeQs = allQuestionsRef.current.filter(
                      (q) => q.status !== 'rejected'
                    );
                    if (activeQs.length > 0) {
                      void syncOfflineDatasetAtomically(
                        {
                          mainCategories: mainCategoriesRef.current,
                          subcategories: subs,
                          questions: activeQs,
                          source: 'firebase',
                        },
                        { precacheMedia: false }
                      );
                    }
                  }}
                  onRefreshContactSettings={async () => {
                    clearStoredPublicCatalogEtag();
                    await invalidateSharedPublicCatalogBestEffort();
                    await loadContactSettings(true);
                  }}
                  onRefreshQuestionDedupSettings={async () => {
                    clearStoredPublicCatalogEtag();
                    await invalidateSharedPublicCatalogBestEffort();
                    await loadQuestionDedupSettings(true);
                  }}
                  onRefreshVisualEffectsSettings={async () => {
                    clearStoredPublicCatalogEtag();
                    await invalidateSharedPublicCatalogBestEffort();
                    await loadVisualEffectsSettings(true);
                  }}
                  onWalaKalimaSettingsUpdated={(cfg) => {
                    clearStoredPublicCatalogEtag();
                    setWalaKalimaSettings(cfg);
                  }}
                  onSeedFoundationalPack={handleSeedFoundationalPack}
                  seeding={seeding}
                />
              ) : (
                <HomePage
                  onStartCategorySelection={() => {
                    setInitialMainCategoryId(null);
                    void handleStartOfflineLocalPlay('categories');
                  }}
                  onStartOfflineLocalGame={() => {
                    setInitialMainCategoryId(null);
                    void handleStartOfflineLocalPlay('categories');
                  }}
                  onSelectMainCategory={(mainCategoryId) => {
                    setInitialMainCategoryId(mainCategoryId);
                    void handleStartOfflineLocalPlay('categories');
                  }}
                  onNavigate={handleNavigate}
                  mainCategories={effectiveMainCategories}
                  subcategories={activeSubcategories}
                  offlineStatus={offlineStatus}
                  isOnline={isOnline}
                  onSyncOfflineData={() => void handleSyncOfflineData()}
                  onRefreshLatestUpdates={() => void checkCatalogUpdates({ force: true })}
                  refreshingLatestUpdates={refreshingCatalog}
                />
              ))}
            </Suspense>
            </RouteErrorBoundary>
          </motion.div>
        </AnimatePresence>
      </main>

      <Footer
        brandName={brandName}
        onUpdateBrandName={handleUpdateBrandName}
        onNavigate={handleNavigate}
        isAdmin={isAdmin}
        contactSettings={contactSettings}
        user={user}
        activePage={activePage}
        onOpenAuthModal={() => setIsAuthModalOpen(true)}
      />

      <PWAInstallBanner />

      <OfflineSyncModal
        isOpen={offlineModalMode !== null}
        mode={offlineModalMode || 'needs_initial_download'}
        isOnline={isOnline}
        isSyncing={offlineStatus.syncing}
        onRetrySync={() => void handleStartOfflineLocalPlay('categories')}
        onSwitchToOfflineLocal={() => {
          setOfflineModalMode(null);
          void handleStartOfflineLocalPlay('categories');
        }}
        onClose={() => setOfflineModalMode(null)}
      />

      <ResumeMatchModal
        isOpen={isResumeModalOpen}
        match={incompleteMatch}
        onResume={() => {
          if (incompleteMatch) {
            handleResumeIncompleteMatch(incompleteMatch);
          }
        }}
        onStartNew={handleStartNewGameFromResumeModal}
        onClose={() => setIsResumeModalOpen(false)}
      />

      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => {
          setIsAuthModalOpen(false);
          setPendingPlayTarget(null);
        }}
        onSuccess={() => {
          setIsAuthModalOpen(false);
          if (pendingPlayTarget) {
            const target = pendingPlayTarget;
            setPendingPlayTarget(null);
            handleNavigate(target);
          }
        }}
      />
      <EndGameConfirmModal
        isOpen={pendingExitTarget !== null}
        onClose={() => setPendingExitTarget(null)}
        title="الخروج من اللعبة"
        message="هل أنت متأكد من الخروج من هذه اللعبة؟ سيتم حفظ تقدمك."
        confirmLabel="خروج"
        cancelLabel="إلغاء"
        onConfirm={() => {
          const target = pendingExitTarget;
          setPendingExitTarget(null);
          if (target) handleNavigate(target, true);
        }}
      />
      <NewCategoriesModal
        isOpen={isNewCategoriesModalOpen && activePage === 'home' && !wkQrParams}
        items={newCategoriesFeed}
        onClose={() => {
          markNewCategoriesSignatureSeen(newCategoriesFeedSignature);
          setIsNewCategoriesModalOpen(false);
        }}
        onPlayNow={() => {
          markNewCategoriesSignatureSeen(newCategoriesFeedSignature);
          setIsNewCategoriesModalOpen(false);
          setInitialMainCategoryId(null);
          void handleStartOfflineLocalPlay('categories');
        }}
        onSelectCategory={(sub) => {
          markNewCategoriesSignatureSeen(newCategoriesFeedSignature);
          setIsNewCategoriesModalOpen(false);
          setInitialMainCategoryId(sub.mainCategoryId || null);
          void handleStartOfflineLocalPlay('categories');
        }}
      />
    </div>
    </MotionConfig>
  );
}
