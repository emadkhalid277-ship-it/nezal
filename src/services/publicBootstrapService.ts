import {
  ContactSettings,
  MainCategoryMeta,
  QuestionDedupSettings,
  SubcategoryItem,
  TriviaQuestion,
  VisualEffectsSettings,
} from '../types/game';
import { WalaKalimaSettings } from '../types/walaKalima';
import {
  fetchActiveSubcategories,
  fetchApprovedQuestions,
  fetchContactSettingsFromFirestore,
  fetchDeletedBuiltinQuestionIds,
  fetchMainCategoriesFromFirestore,
  hydrateActiveSubcategoriesCache,
  hydrateApprovedQuestionsCache,
  hydrateContactSettingsCache,
  hydrateDeletedBuiltinIdsCache,
  hydrateMainCategoriesCache,
  readPersistentActiveSubcategories,
  readPersistentContactSettings,
  readPersistentMainCategories,
  readPublicLiteClientCacheState,
} from './questionService';
import {
  DEFAULT_VISUAL_EFFECTS_SETTINGS,
  fetchVisualEffectsSettingsFromFirestore,
  hydrateVisualEffectsSettingsCache,
  loadCachedVisualEffectsSettings,
} from './visualEffectsService';
import {
  fetchWalaKalimaPublicConfig,
  hydrateWalaKalimaConfigCache,
} from './walaKalimaService';
import { fetchQuestionDedupSettingsFromFirestore } from './seenQuestionsService';
import { DEFAULT_QUESTION_DEDUP_SETTINGS } from '../utils/questionDedupLogic';
import {
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';
import { DEFAULT_SUBCATEGORIES, MAIN_CATEGORIES } from '../data/categoriesAndSeed';

export type PublicBootstrapScope = 'lite' | 'full';

export interface PublicCatalogBootstrapResult {
  scope: PublicBootstrapScope;
  source: 'client_cache' | 'client_swr' | 'server_shared' | 'firestore_fallback';
  mainCategories: MainCategoryMeta[];
  subcategories: SubcategoryItem[];
  deletedBuiltinIds: string[];
  contactSettings: ContactSettings;
  questionDedupSettings: QuestionDedupSettings;
  visualEffectsSettings: VisualEffectsSettings;
  walaKalimaConfig: WalaKalimaSettings;
  questions?: TriviaQuestion[];
}

const PERSISTENT_DEDUP_SETTINGS_KEY = 'nizal_question_dedup_settings_v1';

let inFlightLiteBootstrap: Promise<PublicCatalogBootstrapResult> | null = null;
let inFlightFullBootstrap: Promise<PublicCatalogBootstrapResult> | null = null;

function hydrateLocalDedupSettingsCache(settings: QuestionDedupSettings): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        PERSISTENT_DEDUP_SETTINGS_KEY,
        JSON.stringify({ timestamp: Date.now(), data: settings })
      );
    }
  } catch {
    // ignore
  }
}

function readLocalDedupSettingsFallback(): QuestionDedupSettings {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(PERSISTENT_DEDUP_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { data?: QuestionDedupSettings };
        if (parsed?.data) return parsed.data;
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_QUESTION_DEDUP_SETTINGS;
}

function hydrateAllFromServerPayload(
  payload: PublicCatalogBootstrapResult
): PublicCatalogBootstrapResult {
  hydrateMainCategoriesCache(payload.mainCategories);
  hydrateActiveSubcategoriesCache(payload.subcategories);
  hydrateContactSettingsCache(payload.contactSettings);
  hydrateDeletedBuiltinIdsCache(payload.deletedBuiltinIds);
  hydrateVisualEffectsSettingsCache(payload.visualEffectsSettings);
  hydrateWalaKalimaConfigCache(payload.walaKalimaConfig);
  hydrateLocalDedupSettingsCache(payload.questionDedupSettings);
  if (Array.isArray(payload.questions)) {
    hydrateApprovedQuestionsCache(payload.questions);
  }
  return payload;
}

async function fetchFromSharedServerEndpoint(
  scope: PublicBootstrapScope,
  forceRefresh: boolean
): Promise<PublicCatalogBootstrapResult> {
  const params = new URLSearchParams({ scope });
  if (forceRefresh) {
    params.set('refresh', '1');
  }
  const res = await fetch(`/api/public-catalog?${params.toString()}`, {
    method: 'GET',
    ...(forceRefresh ? { cache: 'no-store' as const } : {}),
  });

  if (res.status === 429) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    const quotaErr = new Error(
      body.error || 'resource-exhausted: Firestore quota exceeded on shared catalog'
    );
    triggerFirestoreQuotaCooldown('questions_bootstrap', quotaErr);
    throw quotaErr;
  }

  if (!res.ok) {
    throw new Error(`Shared public catalog HTTP ${res.status}`);
  }

  const json = (await res.json()) as {
    mainCategories: MainCategoryMeta[];
    subcategories: SubcategoryItem[];
    deletedBuiltinIds: string[];
    contactSettings: ContactSettings;
    questionDedupSettings: QuestionDedupSettings;
    visualEffectsSettings: VisualEffectsSettings;
    walaKalimaConfig: WalaKalimaSettings;
    questions?: TriviaQuestion[];
  };

  trackFirestoreOp('questions_bootstrap', 'api_call', 1, `shared_public_catalog_${scope}`);

  return hydrateAllFromServerPayload({
    scope,
    source: 'server_shared',
    mainCategories: json.mainCategories,
    subcategories: json.subcategories,
    deletedBuiltinIds: Array.isArray(json.deletedBuiltinIds) ? json.deletedBuiltinIds : [],
    contactSettings: json.contactSettings,
    questionDedupSettings: json.questionDedupSettings || DEFAULT_QUESTION_DEDUP_SETTINGS,
    visualEffectsSettings: json.visualEffectsSettings || DEFAULT_VISUAL_EFFECTS_SETTINGS,
    walaKalimaConfig: json.walaKalimaConfig,
    ...(scope === 'full' ? { questions: Array.isArray(json.questions) ? json.questions : [] } : {}),
  });
}

async function fetchPublicBootstrapWithFallback(
  scope: PublicBootstrapScope,
  forceRefresh: boolean
): Promise<PublicCatalogBootstrapResult> {
  if (isFirestoreQuotaPaused()) {
    throw new Error('Firestore quota paused');
  }

  try {
    return await fetchFromSharedServerEndpoint(scope, forceRefresh);
  } catch (err) {
    if (isFirestoreQuotaPaused()) {
      throw err;
    }
    // Fallback to single-flight deduplicated Firestore SDK reads (e.g. Vite-only dev or transient server unavailability)
    const loadedMains = await fetchMainCategoriesFromFirestore(forceRefresh);
    if (isFirestoreQuotaPaused()) {
      throw new Error('Firestore quota paused');
    }

    const [
      subcategories,
      contactSettings,
      questionDedupSettings,
      visualEffectsSettings,
      walaKalimaConfig,
      deletedBuiltinIdsSet,
      questions,
    ] = await Promise.all([
      fetchActiveSubcategories(loadedMains, forceRefresh),
      fetchContactSettingsFromFirestore(forceRefresh),
      fetchQuestionDedupSettingsFromFirestore(forceRefresh),
      fetchVisualEffectsSettingsFromFirestore(forceRefresh),
      fetchWalaKalimaPublicConfig(forceRefresh),
      fetchDeletedBuiltinQuestionIds(forceRefresh),
      scope === 'full' ? fetchApprovedQuestions(forceRefresh) : Promise.resolve(undefined),
    ]);

    return {
      scope,
      source: 'firestore_fallback',
      mainCategories: loadedMains,
      subcategories,
      deletedBuiltinIds: Array.from(deletedBuiltinIdsSet),
      contactSettings,
      questionDedupSettings,
      visualEffectsSettings,
      walaKalimaConfig,
      ...(scope === 'full' ? { questions: questions || [] } : {}),
    };
  }
}

function buildLocalCachedResult(
  scope: 'lite',
  source: 'client_cache' | 'client_swr',
  localState: ReturnType<typeof readPublicLiteClientCacheState>,
  walaKalimaConfig: WalaKalimaSettings
): PublicCatalogBootstrapResult {
  return {
    scope,
    source,
    mainCategories: localState.mainCategories || MAIN_CATEGORIES,
    subcategories: localState.subcategories || DEFAULT_SUBCATEGORIES,
    deletedBuiltinIds: localState.deletedBuiltinIds || [],
    contactSettings: localState.contactSettings!,
    questionDedupSettings: readLocalDedupSettingsFallback(),
    visualEffectsSettings: loadCachedVisualEffectsSettings(),
    walaKalimaConfig,
  };
}

/**
 * Single-flight client bootstrap for public catalog + settings.
 * - Uses local fresh persistent caches when valid (0 network/Firestore reads).
 * - Uses Stale-While-Revalidate (SWR) when within 24h stale window to avoid blocking stampedes.
 * - Coalesces concurrent requests and fetches from shared `/api/public-catalog` endpoint first.
 */
export async function fetchPublicCatalogBootstrap(
  scope: PublicBootstrapScope = 'lite',
  options?: { forceRefresh?: boolean }
): Promise<PublicCatalogBootstrapResult> {
  const forceRefresh = Boolean(options?.forceRefresh);

  if (!forceRefresh && scope === 'lite') {
    if (inFlightFullBootstrap) {
      return inFlightFullBootstrap;
    }
    const localState = readPublicLiteClientCacheState();
    if (localState.fresh && localState.contactSettings) {
      trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'public_lite_all_fresh');
      const wkCfg = await fetchWalaKalimaPublicConfig(false);
      return buildLocalCachedResult('lite', 'client_cache', localState, wkCfg);
    }
    if (localState.staleValid && localState.contactSettings) {
      trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'public_lite_swr');
      const wkCfg = await fetchWalaKalimaPublicConfig(false);
      if (!isFirestoreQuotaPaused() && !inFlightLiteBootstrap) {
        inFlightLiteBootstrap = fetchPublicBootstrapWithFallback('lite', false)
          .catch(() => buildLocalCachedResult('lite', 'client_swr', localState, wkCfg))
          .finally(() => {
            inFlightLiteBootstrap = null;
          });
      }
      return buildLocalCachedResult('lite', 'client_swr', localState, wkCfg);
    }
  }

  if (scope === 'full') {
    if (!forceRefresh && inFlightFullBootstrap) {
      trackFirestoreOp('questions_bootstrap', 'dedup_skip', 1, 'public_full_inflight');
      return inFlightFullBootstrap;
    }
    const run = fetchPublicBootstrapWithFallback('full', forceRefresh).finally(() => {
      if (inFlightFullBootstrap === run) {
        inFlightFullBootstrap = null;
      }
    });
    inFlightFullBootstrap = run;
    return run;
  }

  if (!forceRefresh && inFlightLiteBootstrap) {
    trackFirestoreOp('questions_bootstrap', 'dedup_skip', 1, 'public_lite_inflight');
    return inFlightLiteBootstrap;
  }

  const run = fetchPublicBootstrapWithFallback('lite', forceRefresh)
    .catch(async (err) => {
      const localMains = readPersistentMainCategories();
      const localSubs = readPersistentActiveSubcategories();
      const localContact = readPersistentContactSettings();
      if (localMains && localSubs && localContact) {
        const wkCfg = await fetchWalaKalimaPublicConfig(false);
        return {
          scope: 'lite' as const,
          source: 'client_swr' as const,
          mainCategories: localMains,
          subcategories: localSubs,
          deletedBuiltinIds: [],
          contactSettings: localContact,
          questionDedupSettings: readLocalDedupSettingsFallback(),
          visualEffectsSettings: loadCachedVisualEffectsSettings(),
          walaKalimaConfig: wkCfg,
        };
      }
      throw err;
    })
    .finally(() => {
      if (inFlightLiteBootstrap === run) {
        inFlightLiteBootstrap = null;
      }
    });

  inFlightLiteBootstrap = run;
  return run;
}
