import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import {
  checkIsAdminUser,
  verifyFirebaseIdToken,
  type ApiRequestLike,
  type ApiResponseLike,
} from './cloudinarySignCore.ts';
import {
  firestoreBatchGetDocs,
  FirestoreHttpError,
  firestoreListCollectionDocs,
  firestoreRunStructuredQuery,
  getServerFirestoreDiagnostics,
} from './firestoreRestClient.ts';
import {
  getPublicWalaKalimaConfig,
  registerWalaKalimaCatalogReader,
} from './walaKalimaEngine.ts';
import {
  DELETED_BUILTIN_MANIFEST_DOC_ID,
  isDeletedBuiltinManifestDoc,
  mapRawDocToQuestion,
  mapRawDocToSubcategory,
  mergeMainCategoriesFromDocs,
  mergeSubcategoriesPure,
  normalizeContactSettingsDoc,
  normalizeQuestionDedupDoc,
  normalizeVisualEffectsDoc,
  REMOVED_SUBCATEGORY_NAMES,
} from '../src/utils/publicCatalogMerge.ts';
import type {
  ContactSettings,
  MainCategoryMeta,
  QuestionDedupSettings,
  SubcategoryItem,
  TriviaQuestion,
  VisualEffectsSettings,
} from '../src/types/game.ts';
import type { WalaKalimaSettings } from '../src/types/walaKalima.ts';

export type PublicCatalogScope = 'lite' | 'full';

export interface PublicCatalogLitePayload {
  scope: PublicCatalogScope;
  version: string;
  generatedAt: number;
  stale: boolean;
  mainCategories: MainCategoryMeta[];
  subcategories: SubcategoryItem[];
  deletedBuiltinIds: string[];
  contactSettings: ContactSettings;
  questionDedupSettings: QuestionDedupSettings;
  visualEffectsSettings: VisualEffectsSettings;
  walaKalimaConfig: WalaKalimaSettings;
}

export interface PublicCatalogFullPayload extends PublicCatalogLitePayload {
  scope: 'full';
  questions: TriviaQuestion[];
}

interface CachedBucket<T> {
  payload: T;
  etag: string;
  cachedAt: number;
  freshUntil: number;
  staleUntil: number;
}

const SERVER_CATALOG_FRESH_MS = 10 * 60 * 1000; // 10 minutes fresh in server memory/disk
const SERVER_CATALOG_STALE_MS = 24 * 60 * 60 * 1000; // 24 hours stale-while-revalidate / 429 fallback window

let liteCache: CachedBucket<PublicCatalogLitePayload> | null = null;
let fullCache: CachedBucket<PublicCatalogFullPayload> | null = null;
let inFlightLitePromise: Promise<CachedBucket<PublicCatalogLitePayload>> | null = null;
let inFlightFullPromise: Promise<CachedBucket<PublicCatalogFullPayload>> | null = null;
let catalogEpoch = 1;
let catalogRevisionToken = 0;
let diskPersistenceEnabled = process.env.NODE_ENV !== 'test';

interface DiskCatalogRevision {
  epoch: number;
  updatedAt: number;
}

function getDiskRevisionPath(): string {
  return path.join(os.tmpdir(), 'nizal-public-catalog-revision-v1.json');
}

function readDiskCatalogRevision(): DiskCatalogRevision | null {
  if (!diskPersistenceEnabled) return null;
  try {
    const filePath = getDiskRevisionPath();
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DiskCatalogRevision>;
    if (
      !parsed ||
      typeof parsed.epoch !== 'number' ||
      !Number.isFinite(parsed.epoch) ||
      typeof parsed.updatedAt !== 'number' ||
      !Number.isFinite(parsed.updatedAt)
    ) {
      return null;
    }
    return { epoch: parsed.epoch, updatedAt: parsed.updatedAt };
  } catch {
    return null;
  }
}

function writeDiskCatalogRevision(epoch: number, updatedAt: number): void {
  if (!diskPersistenceEnabled) return;
  try {
    fs.writeFileSync(
      getDiskRevisionPath(),
      JSON.stringify({ epoch, updatedAt }),
      'utf8'
    );
  } catch {
    // ignore readonly/tmp errors
  }
}

function syncCatalogRevisionFromDisk(): void {
  const diskRev = readDiskCatalogRevision();
  if (!diskRev) return;
  if (
    diskRev.epoch > catalogEpoch ||
    (diskRev.epoch === catalogEpoch && diskRev.updatedAt > catalogRevisionToken)
  ) {
    catalogEpoch = diskRev.epoch;
    catalogRevisionToken = diskRev.updatedAt;
    liteCache = null;
    fullCache = null;
    warmFullQuestionIndex = null;
    warmCategoryMetaIndex = null;
  }
}

function getDiskCatalogPath(scope: PublicCatalogScope): string {
  return path.join(os.tmpdir(), `nizal-public-catalog-${scope}-v1.json`);
}

function readDiskCatalogBucket<T extends PublicCatalogLitePayload>(
  scope: PublicCatalogScope
): CachedBucket<T> | null {
  if (!diskPersistenceEnabled) return null;
  try {
    const filePath = getDiskCatalogPath(scope);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as CachedBucket<T>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !parsed.payload ||
      typeof parsed.staleUntil !== 'number' ||
      Date.now() >= parsed.staleUntil
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeDiskCatalogBucket<T extends PublicCatalogLitePayload>(
  scope: PublicCatalogScope,
  bucket: CachedBucket<T>
): void {
  if (!diskPersistenceEnabled) return;
  try {
    const filePath = getDiskCatalogPath(scope);
    fs.writeFileSync(filePath, JSON.stringify(bucket), 'utf8');
  } catch {
    // ignore readonly/tmp errors
  }
}

function markDiskCatalogBucketsInvalidated(): void {
  if (!diskPersistenceEnabled) return;
  for (const scope of ['lite', 'full'] as const) {
    try {
      const filePath = getDiskCatalogPath(scope);
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as CachedBucket<PublicCatalogLitePayload>;
      if (parsed && typeof parsed === 'object') {
        parsed.freshUntil = 0;
        fs.writeFileSync(filePath, JSON.stringify(parsed), 'utf8');
      }
    } catch {
      // ignore
    }
  }
}

function computePayloadEtag(payload: PublicCatalogLitePayload): string {
  const digest = crypto
    .createHash('sha1')
    .update(JSON.stringify({ ...payload, generatedAt: 0, stale: false }))
    .digest('hex')
    .slice(0, 16);
  const revSuffix = catalogRevisionToken > 0 ? `-${catalogRevisionToken}` : '';
  return `"nizal-${payload.scope}-v${catalogEpoch}${revSuffix}-${digest}"`;
}

async function fetchPublicLiteFromFirestore(): Promise<CachedBucket<PublicCatalogLitePayload>> {
  const [mainDocs, subDocs, singleDocs] = await Promise.all([
    firestoreListCollectionDocs<Record<string, unknown>>('mainCategories'),
    firestoreListCollectionDocs<Record<string, unknown>>('subcategories'),
    firestoreBatchGetDocs<Record<string, unknown>>([
      { collectionPath: 'settings', docId: 'contact' },
      { collectionPath: 'settings', docId: 'question_dedup' },
      { collectionPath: 'settings', docId: 'visual_effects' },
      { collectionPath: 'questions', docId: DELETED_BUILTIN_MANIFEST_DOC_ID },
    ]),
  ]);

  const mainCategories = mergeMainCategoriesFromDocs(mainDocs, {
    sanitizeAuthor: true,
  });
  const mappedSubs = subDocs.map((d) =>
    mapRawDocToSubcategory(d.id, d.data || {}, { sanitizeAuthor: true })
  );
  const subcategories = mergeSubcategoriesPure(mappedSubs, mainCategories).filter(
    (s) => s.isActive && !s.isDeleted
  );

  const manifestDoc = singleDocs.get(`questions/${DELETED_BUILTIN_MANIFEST_DOC_ID}`);
  const rawDeletedIds = manifestDoc?.exists
    ? (manifestDoc.data as Record<string, unknown> | null)?.deletedIds
    : null;
  const deletedBuiltinIds = Array.isArray(rawDeletedIds)
    ? rawDeletedIds.map((id) => String(id).trim()).filter(Boolean)
    : [];

  const contactSettings = normalizeContactSettingsDoc(
    singleDocs.get('settings/contact')?.data || null,
    { sanitizeAuthor: true }
  );
  const questionDedupSettings = normalizeQuestionDedupDoc(
    singleDocs.get('settings/question_dedup')?.data || null,
    { sanitizeAuthor: true }
  );
  const visualEffectsSettings = normalizeVisualEffectsDoc(
    singleDocs.get('settings/visual_effects')?.data || null,
    { sanitizeAuthor: true }
  );
  const walaKalimaConfig = getPublicWalaKalimaConfig();

  const now = Date.now();
  const payload: PublicCatalogLitePayload = {
    scope: 'lite',
    version: `v${catalogEpoch}-${now}`,
    generatedAt: now,
    stale: false,
    mainCategories,
    subcategories,
    deletedBuiltinIds,
    contactSettings,
    questionDedupSettings,
    visualEffectsSettings,
    walaKalimaConfig,
  };
  const etag = computePayloadEtag(payload);
  return {
    payload: { ...payload, version: etag },
    etag,
    cachedAt: now,
    freshUntil: now + SERVER_CATALOG_FRESH_MS,
    staleUntil: now + SERVER_CATALOG_STALE_MS,
  };
}

async function fetchPublicFullFromFirestore(): Promise<CachedBucket<PublicCatalogFullPayload>> {
  // Reuse fresh lite cache or coalesce lite fetch alongside questions query
  const litePromise = getOrLoadLiteBucket(false);
  const questionsPromise = firestoreRunStructuredQuery<Record<string, unknown>>(
    'questions',
    {
      from: [{ collectionId: 'questions' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'status' },
          op: 'IN',
          value: {
            arrayValue: {
              values: [
                { stringValue: 'approved' },
                { stringValue: 'pending' },
              ],
            },
          },
        },
      },
    }
  );

  const [liteBucket, questionDocs] = await Promise.all([
    litePromise,
    questionsPromise,
  ]);

  const questions = questionDocs
    .filter((d) => !isDeletedBuiltinManifestDoc(d.id, d.data))
    .map((d) => mapRawDocToQuestion(d.id, d.data || {}, { sanitizeAuthor: true }))
    .filter(
      (item) =>
        !isDeletedBuiltinManifestDoc(item.id) &&
        item.status !== 'rejected' &&
        !REMOVED_SUBCATEGORY_NAMES.has(item.category)
    );

  const now = Date.now();
  const payload: PublicCatalogFullPayload = {
    ...liteBucket.payload,
    scope: 'full',
    generatedAt: now,
    stale: false,
    walaKalimaConfig: getPublicWalaKalimaConfig(),
    questions,
  };
  const etag = computePayloadEtag(payload);
  return {
    payload: { ...payload, version: etag },
    etag,
    cachedAt: now,
    freshUntil: now + SERVER_CATALOG_FRESH_MS,
    staleUntil: now + SERVER_CATALOG_STALE_MS,
  };
}

async function getOrLoadLiteBucket(
  forceRefresh = false
): Promise<CachedBucket<PublicCatalogLitePayload>> {
  syncCatalogRevisionFromDisk();
  const now = Date.now();
  if (!liteCache) {
    liteCache = readDiskCatalogBucket<PublicCatalogLitePayload>('lite');
  }
  if (!forceRefresh && liteCache && now < liteCache.freshUntil) {
    return liteCache;
  }

  // SWR: serve stale immediately if valid and trigger background single-flight refresh
  if (!forceRefresh && liteCache && now < liteCache.staleUntil) {
    if (!inFlightLitePromise && !getServerFirestoreDiagnostics().cooldownActive) {
      inFlightLitePromise = fetchPublicLiteFromFirestore()
        .then((fresh) => {
          liteCache = fresh;
          writeDiskCatalogBucket('lite', fresh);
          return fresh;
        })
        .catch(() => liteCache!)
        .finally(() => {
          inFlightLitePromise = null;
        });
    }
    return {
      ...liteCache,
      payload: {
        ...liteCache.payload,
        walaKalimaConfig: getPublicWalaKalimaConfig(),
        stale: true,
      },
    };
  }

  if (inFlightLitePromise) {
    return inFlightLitePromise;
  }

  const run = fetchPublicLiteFromFirestore()
    .then((fresh) => {
      liteCache = fresh;
      writeDiskCatalogBucket('lite', fresh);
      return fresh;
    })
    .catch((err) => {
      const fallbackBucket =
        liteCache || readDiskCatalogBucket<PublicCatalogLitePayload>('lite');
      if (fallbackBucket) {
        liteCache = fallbackBucket;
        return {
          ...fallbackBucket,
          payload: {
            ...fallbackBucket.payload,
            walaKalimaConfig: getPublicWalaKalimaConfig(),
            stale: true,
          },
        };
      }
      throw err;
    })
    .finally(() => {
      inFlightLitePromise = null;
    });

  inFlightLitePromise = run;
  return run;
}

async function getOrLoadFullBucket(
  forceRefresh = false
): Promise<CachedBucket<PublicCatalogFullPayload>> {
  syncCatalogRevisionFromDisk();
  const now = Date.now();
  if (!fullCache) {
    fullCache = readDiskCatalogBucket<PublicCatalogFullPayload>('full');
  }
  if (!forceRefresh && fullCache && now < fullCache.freshUntil) {
    return fullCache;
  }

  // SWR: serve stale immediately while refreshing in background
  if (!forceRefresh && fullCache && now < fullCache.staleUntil) {
    if (!inFlightFullPromise && !getServerFirestoreDiagnostics().cooldownActive) {
      inFlightFullPromise = fetchPublicFullFromFirestore()
        .then((fresh) => {
          fullCache = fresh;
          writeDiskCatalogBucket('full', fresh);
          return fresh;
        })
        .catch(() => fullCache!)
        .finally(() => {
          inFlightFullPromise = null;
        });
    }
    return {
      ...fullCache,
      payload: {
        ...fullCache.payload,
        walaKalimaConfig: getPublicWalaKalimaConfig(),
        stale: true,
      },
    };
  }

  if (inFlightFullPromise) {
    return inFlightFullPromise;
  }

  const run = fetchPublicFullFromFirestore()
    .then((fresh) => {
      fullCache = fresh;
      writeDiskCatalogBucket('full', fresh);
      return fresh;
    })
    .catch((err) => {
      const fallbackBucket =
        fullCache || readDiskCatalogBucket<PublicCatalogFullPayload>('full');
      if (fallbackBucket) {
        fullCache = fallbackBucket;
        return {
          ...fallbackBucket,
          payload: {
            ...fallbackBucket.payload,
            walaKalimaConfig: getPublicWalaKalimaConfig(),
            stale: true,
          },
        };
      }
      throw err;
    })
    .finally(() => {
      inFlightFullPromise = null;
    });

  inFlightFullPromise = run;
  return run;
}

let warmFullQuestionIndex: { etag: string; byId: Map<string, TriviaQuestion> } | null = null;
let warmCategoryMetaIndex: {
  etag: string;
  mainCategoriesById: Map<string, MainCategoryMeta>;
  subcategoriesById: Map<string, SubcategoryItem>;
} | null = null;

export function getPublicCatalogEpoch(): number {
  return catalogEpoch;
}

export function peekWarmPublicQuestionById(questionId: string): TriviaQuestion | null {
  const now = Date.now();
  if (!fullCache || now >= fullCache.freshUntil) return null;
  if (!warmFullQuestionIndex || warmFullQuestionIndex.etag !== fullCache.etag) {
    const byId = new Map<string, TriviaQuestion>();
    for (const q of fullCache.payload.questions || []) {
      if (q?.id) byId.set(q.id, q);
    }
    warmFullQuestionIndex = { etag: fullCache.etag, byId };
  }
  return warmFullQuestionIndex.byId.get(questionId) || null;
}

export function peekWarmPublicCategoryMeta(): {
  mainCategoriesById: Map<string, MainCategoryMeta>;
  subcategoriesById: Map<string, SubcategoryItem>;
} | null {
  const now = Date.now();
  const bucket =
    liteCache && now < liteCache.freshUntil
      ? liteCache
      : fullCache && now < fullCache.freshUntil
      ? fullCache
      : null;
  if (!bucket) return null;
  if (!warmCategoryMetaIndex || warmCategoryMetaIndex.etag !== bucket.etag) {
    const mainCategoriesById = new Map<string, MainCategoryMeta>();
    for (const m of bucket.payload.mainCategories || []) {
      if (m?.id) mainCategoriesById.set(m.id, m);
    }
    const subcategoriesById = new Map<string, SubcategoryItem>();
    for (const s of bucket.payload.subcategories || []) {
      if (s?.id) subcategoriesById.set(s.id, s);
    }
    warmCategoryMetaIndex = {
      etag: bucket.etag,
      mainCategoriesById,
      subcategoriesById,
    };
  }
  return {
    mainCategoriesById: warmCategoryMetaIndex.mainCategoriesById,
    subcategoriesById: warmCategoryMetaIndex.subcategoriesById,
  };
}

registerWalaKalimaCatalogReader(peekWarmPublicCategoryMeta);

export function invalidatePublicCatalogCache(): void {
  syncCatalogRevisionFromDisk();
  catalogEpoch += 1;
  const now = Date.now();
  catalogRevisionToken =
    now > catalogRevisionToken ? now : catalogRevisionToken + 1;
  writeDiskCatalogRevision(catalogEpoch, catalogRevisionToken);
  liteCache = null;
  fullCache = null;
  warmFullQuestionIndex = null;
  warmCategoryMetaIndex = null;
  markDiskCatalogBucketsInvalidated();
}

export function resetPublicCatalogCacheForTest(): void {
  diskPersistenceEnabled = false;
  catalogEpoch = 1;
  catalogRevisionToken = 0;
  liteCache = null;
  fullCache = null;
  inFlightLitePromise = null;
  inFlightFullPromise = null;
  warmFullQuestionIndex = null;
  warmCategoryMetaIndex = null;
}

export async function getPublicCatalogData(
  scope: PublicCatalogScope = 'lite',
  forceRefresh = false
): Promise<{
  payload: PublicCatalogLitePayload | PublicCatalogFullPayload;
  etag: string;
}> {
  const bucket =
    scope === 'full'
      ? await getOrLoadFullBucket(forceRefresh)
      : await getOrLoadLiteBucket(forceRefresh);
  return { payload: bucket.payload, etag: bucket.etag };
}

function sendJsonResponse(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers?: Record<string, string>
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      res.setHeader(k, v);
    }
  }
  res.end(JSON.stringify(body));
}

function getQueryParam(req: ApiRequestLike, key: string): string {
  const queryObj = req.query;
  if (queryObj && key in queryObj) {
    const val = queryObj[key];
    return Array.isArray(val) ? String(val[0] || '') : String(val || '');
  }
  const url = req.url || '';
  const qIndex = url.indexOf('?');
  if (qIndex < 0) return '';
  const params = new URLSearchParams(url.slice(qIndex + 1));
  return params.get(key) || '';
}

export async function handlePublicCatalogRequest(
  req: ApiRequestLike,
  res: ApiResponseLike
): Promise<void> {
  if (req.method === 'POST') {
    await handlePublicCatalogInvalidateRequest(req, res);
    return;
  }

  if (req.method !== 'GET') {
    sendJsonResponse(res, 405, {
      code: 'api/method-not-allowed',
      error: 'Method not allowed.',
    });
    return;
  }

  const rawScope = getQueryParam(req, 'scope').trim().toLowerCase();
  const scope: PublicCatalogScope = rawScope === 'full' ? 'full' : 'lite';
  const refreshParam = getQueryParam(req, 'refresh').trim();
  const wantsBypass = refreshParam === '1' || refreshParam === 'true';

  try {
    const { payload, etag } = await getPublicCatalogData(scope, wantsBypass);
    const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
    const cacheHeader = wantsBypass
      ? 'no-store'
      : 'public, max-age=0, must-revalidate';

    if (!wantsBypass && ifNoneMatch && ifNoneMatch === etag) {
      res.statusCode = 304;
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', cacheHeader);
      res.end();
      return;
    }

    sendJsonResponse(res, 200, payload, {
      ETag: etag,
      'Cache-Control': cacheHeader,
      'X-Nizal-Catalog-Scope': scope,
      'X-Nizal-Catalog-Stale': payload.stale ? '1' : '0',
    });
  } catch (err) {
    if (err instanceof FirestoreHttpError && err.status === 429) {
      sendJsonResponse(
        res,
        429,
        {
          code: 'firestore/quota-exceeded',
          quotaPaused: true,
          retryAfterMs: err.retryAfterMs ?? 20_000,
          error: err.message,
        },
        {
          'Cache-Control': 'no-store',
        }
      );
      return;
    }

    const message =
      err instanceof Error ? err.message : 'تعذر تحميل الفهرس العام.';
    sendJsonResponse(
      res,
      502,
      {
        code: 'catalog/fetch-failed',
        error: message,
      },
      { 'Cache-Control': 'no-store' }
    );
  }
}

export async function handlePublicCatalogInvalidateRequest(
  req: ApiRequestLike,
  res: ApiResponseLike
): Promise<void> {
  if (req.method !== 'POST') {
    sendJsonResponse(res, 405, {
      code: 'api/method-not-allowed',
      error: 'Method not allowed.',
    });
    return;
  }

  const rawAuth = req.headers['x-firebase-auth'] ?? req.headers.authorization ?? '';
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] || '' : String(rawAuth);
  const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch?.[1]) {
    sendJsonResponse(res, 401, {
      code: 'auth/missing-token',
      error: 'غير مصرح. يرجى تسجيل الدخول بحساب المشرف أولاً.',
    });
    return;
  }

  const idToken = tokenMatch[1].trim();
  try {
    const verified = await verifyFirebaseIdToken(idToken);
    const isAdmin = await checkIsAdminUser(verified, idToken);
    if (!isAdmin) {
      sendJsonResponse(res, 403, {
        code: 'auth/forbidden',
        error: 'هذه الصلاحية متاحة لحساب المشرف المعتمد فقط.',
      });
      return;
    }
  } catch {
    sendJsonResponse(res, 401, {
      code: 'auth/invalid-token',
      error: 'انتهت صلاحية جلسة المشرف أو أن الرمز غير صالح.',
    });
    return;
  }

  invalidatePublicCatalogCache();
  sendJsonResponse(
    res,
    200,
    {
      ok: true,
      epoch: catalogEpoch,
      invalidatedAt: Date.now(),
    },
    { 'Cache-Control': 'no-store' }
  );
}
