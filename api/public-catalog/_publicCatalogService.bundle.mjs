// server/publicCatalogService.ts
import crypto2 from "node:crypto";
import fs3 from "node:fs";
import os from "node:os";
import path3 from "node:path";

// server/cloudinarySignCore.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
var MAX_IMAGE_BYTES = 5 * 1024 * 1024;
var BOOTSTRAPPED_ADMIN_EMAIL = "emadkhalid277@gmail.com";
var GOOGLE_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
var MAX_JSON_BODY_BYTES = 64 * 1024;
var cachedFirebaseConfig = null;
function loadFirebaseConfig() {
  if (cachedFirebaseConfig) {
    return cachedFirebaseConfig;
  }
  const candidates = [
    path.resolve(process.cwd(), "firebase-applet-config.json"),
    path.resolve(import.meta.dirname, "..", "firebase-applet-config.json"),
    path.resolve(import.meta.dirname, "..", "..", "firebase-applet-config.json")
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const raw = fs.readFileSync(candidate, "utf8");
      cachedFirebaseConfig = JSON.parse(raw);
      return cachedFirebaseConfig;
    }
  }
  const envProjectId = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || "").trim();
  if (envProjectId) {
    cachedFirebaseConfig = {
      projectId: envProjectId,
      apiKey: (process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || "").trim(),
      firestoreDatabaseId: (process.env.FIRESTORE_DATABASE_ID || "").trim()
    };
    return cachedFirebaseConfig;
  }
  throw new Error("Missing firebase-applet-config.json on server");
}
var cachedCerts = null;
async function getGooglePublicCerts() {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase public certificates (HTTP ${res.status})`);
  }
  const certs = await res.json();
  const cacheControl = res.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = {
    certs,
    expiresAt: now + Math.max(60, maxAgeSeconds - 60) * 1e3
  };
  return certs;
}
function decodeBase64UrlJson(segment) {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - normalized.length % 4) % 4;
  const padded = normalized + "=".repeat(padLen);
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
}
function verifyTokenWithCert(headerB64, payloadB64, signatureB64, payload, certPem) {
  const firebaseConfig = loadFirebaseConfig();
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const normalizedSig = signatureB64.replace(/-/g, "+").replace(/_/g, "/");
  const sigBuffer = Buffer.from(
    normalizedSig + "=".repeat((4 - normalizedSig.length % 4) % 4),
    "base64"
  );
  if (!verifier.verify(certPem, sigBuffer)) {
    throw new Error("Invalid Firebase token signature");
  }
  const nowSec = Math.floor(Date.now() / 1e3);
  const expectedIss = `https://securetoken.google.com/${firebaseConfig.projectId}`;
  if (payload.aud !== firebaseConfig.projectId || payload.iss !== expectedIss) {
    throw new Error("Firebase token audience or issuer mismatch");
  }
  if (!payload.sub || typeof payload.sub !== "string" || payload.sub.length > 128) {
    throw new Error("Firebase token missing valid subject");
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error("Firebase token expired");
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error("Firebase token issued in the future");
  }
  return {
    uid: payload.sub,
    email: typeof payload.email === "string" ? payload.email : "",
    emailVerified: payload.email_verified === true
  };
}
async function verifyFirebaseIdToken(idToken) {
  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed Firebase ID token");
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unsupported Firebase token header");
  }
  const certs = await getGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    cachedCerts = null;
    const freshCerts = await getGooglePublicCerts();
    if (!freshCerts[header.kid]) {
      throw new Error("Unknown Firebase token signing key");
    }
    return verifyTokenWithCert(headerB64, payloadB64, signatureB64, payload, freshCerts[header.kid]);
  }
  return verifyTokenWithCert(headerB64, payloadB64, signatureB64, payload, certPem);
}
async function checkIsAdminUser(user, idToken) {
  if (!user.emailVerified) {
    return false;
  }
  if (user.email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  const firebaseConfig = loadFirebaseConfig();
  const dbId = firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== "(default)" ? firebaseConfig.firestoreDatabaseId : "(default)";
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/admins/${encodeURIComponent(user.uid)}`;
  try {
    const res = await fetch(docUrl, {
      headers: {
        Authorization: `Bearer ${idToken}`
      }
    });
    return res.ok;
  } catch {
    return false;
  }
}

// src/utils/retryBackoff.ts
var RETRYABLE_HTTP_STATUSES = /* @__PURE__ */ new Set([0, 408, 500, 502, 503, 504]);
function computeJitteredBackoffMs(attemptIndex, options) {
  const baseMs = Math.max(10, options?.baseMs ?? 60);
  const maxMs = Math.max(baseMs, options?.maxMs ?? 1500);
  const jitterRatio = Math.max(0, Math.min(1, options?.jitterRatio ?? 0.5));
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attemptIndex)));
  const minDelay = Math.max(5, Math.floor(exp * (1 - jitterRatio)));
  const span = Math.max(1, exp - minDelay);
  return minDelay + Math.floor(Math.random() * span);
}
function isRetryableTransientStatus(status) {
  return RETRYABLE_HTTP_STATUSES.has(status);
}
async function withJitteredRetry(operation, options) {
  const maxAttempts = Math.max(1, Math.min(4, options.maxAttempts ?? 2));
  const sleep = options.sleepFn || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let lastErr;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts - 1 || !options.shouldRetry(err)) {
        throw err;
      }
      const delayMs = computeJitteredBackoffMs(attempt, {
        baseMs: options.baseMs ?? 65,
        maxMs: options.maxMs ?? 800
      });
      await sleep(delayMs);
    }
  }
  throw lastErr;
}

// server/firestoreRestClient.ts
var SERVER_QUOTA_COOLDOWN_MS = 45e3;
var SERVER_QUOTA_EXCEEDED_MESSAGE = "\u062A\u0645 \u062A\u062C\u0627\u0648\u0632 \u062D\u0635\u0629 \u0642\u0627\u0639\u062F\u0629 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A (Firestore Quota Exceeded) \u0645\u0624\u0642\u062A\u0627\u064B. \u062A\u0645 \u0625\u064A\u0642\u0627\u0641 \u0627\u0644\u0637\u0644\u0628\u0627\u062A \u0627\u0644\u0645\u062A\u0643\u0631\u0631\u0629 \u0644\u062D\u0645\u0627\u064A\u0629 \u0627\u0644\u062D\u0635\u0629\u060C \u064A\u0631\u062C\u0649 \u0627\u0644\u0627\u0646\u062A\u0638\u0627\u0631 \u0642\u0644\u064A\u0644\u0627\u064B \u0648\u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629 \u0645\u062C\u062F\u062F\u0627\u064B.";
var FirestoreHttpError = class extends Error {
  constructor(status, code, message, retryAfterMs) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
};
var serverFirestoreStats = {
  reads: 0,
  writes: 0,
  conflicts409: 0,
  quota429: 0,
  cooldownSkips: 0,
  byCollection: /* @__PURE__ */ new Map()
};
var serverQuotaCooldownUntil = 0;
function recordCollectionOp(collectionPath, op) {
  serverFirestoreStats[op] += 1;
  const cleanCol = collectionPath.replace(/^\/+|\/+$/g, "") || "unknown";
  let entry = serverFirestoreStats.byCollection.get(cleanCol);
  if (!entry) {
    entry = { reads: 0, writes: 0, quota429: 0 };
    serverFirestoreStats.byCollection.set(cleanCol, entry);
  }
  entry[op] += 1;
}
function isQuotaErrorDetails(status, code, message) {
  const lowerCode = code.toLowerCase();
  const lowerMsg = message.toLowerCase();
  return status === 429 || lowerCode.includes("resource_exhausted") || lowerCode.includes("resource-exhausted") || lowerCode.includes("quota-exceeded") || lowerMsg.includes("quota exceeded") || lowerMsg.includes("resource_exhausted");
}
function throwIfServerQuotaCoolingDown(collectionPath, opLabel) {
  const now = Date.now();
  if (serverQuotaCooldownUntil > now) {
    serverFirestoreStats.cooldownSkips += 1;
    const remainingMs = serverQuotaCooldownUntil - now;
    throw new FirestoreHttpError(
      429,
      "firestore/quota-exceeded",
      SERVER_QUOTA_EXCEEDED_MESSAGE,
      remainingMs
    );
  }
  if (serverQuotaCooldownUntil > 0 && now >= serverQuotaCooldownUntil) {
    serverQuotaCooldownUntil = 0;
  }
  void collectionPath;
  void opLabel;
}
function throwMappedFirestoreError(status, code, message, collectionPath) {
  if (isQuotaErrorDetails(status, code, message)) {
    serverQuotaCooldownUntil = Date.now() + SERVER_QUOTA_COOLDOWN_MS;
    recordCollectionOp(collectionPath, "quota429");
    console.warn("[NIZAL Server Firestore 429]", {
      collectionPath,
      status,
      code,
      message,
      cooldownMs: SERVER_QUOTA_COOLDOWN_MS,
      totals: {
        reads: serverFirestoreStats.reads,
        writes: serverFirestoreStats.writes,
        conflicts409: serverFirestoreStats.conflicts409,
        quota429: serverFirestoreStats.quota429,
        cooldownSkips: serverFirestoreStats.cooldownSkips
      }
    });
    throw new FirestoreHttpError(
      429,
      "firestore/quota-exceeded",
      SERVER_QUOTA_EXCEEDED_MESSAGE,
      SERVER_QUOTA_COOLDOWN_MS
    );
  }
  throw new FirestoreHttpError(status, code, message);
}
function getServerFirestoreDiagnostics() {
  const byCollection = {};
  serverFirestoreStats.byCollection.forEach((v, k) => {
    byCollection[k] = { ...v };
  });
  const now = Date.now();
  return {
    reads: serverFirestoreStats.reads,
    writes: serverFirestoreStats.writes,
    conflicts409: serverFirestoreStats.conflicts409,
    quota429: serverFirestoreStats.quota429,
    cooldownSkips: serverFirestoreStats.cooldownSkips,
    cooldownActive: serverQuotaCooldownUntil > now,
    cooldownRemainingMs: Math.max(0, serverQuotaCooldownUntil - now),
    byCollection
  };
}
function getDatabaseId() {
  const cfg = loadFirebaseConfig();
  return cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== "(default)" ? cfg.firestoreDatabaseId : "(default)";
}
function firestoreValueToJs(value) {
  if (!value || typeof value !== "object") return void 0;
  if ("nullValue" in value) return null;
  if ("booleanValue" in value) return Boolean(value.booleanValue);
  if ("integerValue" in value) {
    const n = Number(value.integerValue);
    return Number.isSafeInteger(n) ? n : Number(value.integerValue);
  }
  if ("doubleValue" in value) return Number(value.doubleValue);
  if ("timestampValue" in value) return String(value.timestampValue || "");
  if ("stringValue" in value) return String(value.stringValue ?? "");
  if ("arrayValue" in value) {
    const vals = value.arrayValue?.values || [];
    return vals.map((item) => firestoreValueToJs(item));
  }
  if ("mapValue" in value) {
    const fields = value.mapValue?.fields || {};
    const out = {};
    for (const [k, v] of Object.entries(fields)) {
      const converted = firestoreValueToJs(v);
      if (converted !== void 0) {
        out[k] = converted;
      }
    }
    return out;
  }
  return void 0;
}
function docFieldsToObject(fields) {
  const out = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    const converted = firestoreValueToJs(v);
    if (converted !== void 0) {
      out[k] = converted;
    }
  }
  return out;
}
async function parseFirestoreError(res) {
  const defaultMsg = res.status === 429 ? "Quota exceeded (HTTP 429)." : `Firestore request failed (HTTP ${res.status})`;
  const defaultCode = res.status === 429 ? "RESOURCE_EXHAUSTED" : `HTTP_${res.status}`;
  try {
    const payload = await res.json();
    const errObj = Array.isArray(payload) ? payload[0]?.error : payload?.error;
    return {
      code: errObj?.status || defaultCode,
      message: errObj?.message || defaultMsg
    };
  } catch {
    return {
      code: defaultCode,
      message: defaultMsg
    };
  }
}
async function firestoreBatchGetDocs(targets, idToken) {
  const results = /* @__PURE__ */ new Map();
  if (targets.length === 0) return results;
  const cfg = loadFirebaseConfig();
  const dbId = getDatabaseId();
  const baseDocPrefix = `projects/${cfg.projectId}/databases/${dbId}/documents/`;
  const uniquePaths = [];
  const pathToKey = /* @__PURE__ */ new Map();
  const pathToCollection = /* @__PURE__ */ new Map();
  for (const t of targets) {
    const cleanCol = t.collectionPath.replace(/^\/+|\/+$/g, "");
    const key = `${cleanCol}/${t.docId}`;
    const fullPath = `${baseDocPrefix}${cleanCol}/${t.docId}`;
    if (!pathToKey.has(fullPath)) {
      uniquePaths.push(fullPath);
      pathToKey.set(fullPath, key);
      pathToCollection.set(fullPath, cleanCol);
    }
  }
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents:batchGet`;
  const headers = {
    "Content-Type": "application/json"
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const items = await withJitteredRetry(
    async () => {
      throwIfServerQuotaCoolingDown("batchGet", "batchGet");
      for (const fullPath of uniquePaths) {
        recordCollectionOp(pathToCollection.get(fullPath) || "unknown", "reads");
      }
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ documents: uniquePaths })
      });
      if (!res.ok) {
        const err = await parseFirestoreError(res);
        throwMappedFirestoreError(res.status, err.code, err.message, "batchGet");
      }
      return await res.json();
    },
    {
      maxAttempts: 2,
      baseMs: 60,
      maxMs: 400,
      shouldRetry: (err) => {
        if (err instanceof FirestoreHttpError) {
          return isRetryableTransientStatus(err.status);
        }
        return true;
      }
    }
  );
  if (Array.isArray(items)) {
    for (const item of items) {
      if (item.found?.name) {
        const key = pathToKey.get(item.found.name) || item.found.name.slice(baseDocPrefix.length);
        results.set(key, {
          exists: true,
          data: docFieldsToObject(item.found.fields),
          updateTime: item.found.updateTime
        });
      } else if (item.missing) {
        const key = pathToKey.get(item.missing) || item.missing.slice(baseDocPrefix.length);
        results.set(key, { exists: false, data: null });
      }
    }
  }
  return results;
}
function extractDocIdFromResourceName(name) {
  const idx = name.lastIndexOf("/");
  return idx >= 0 ? name.slice(idx + 1) : name;
}
async function firestoreListCollectionDocs(collectionPath, options) {
  const cfg = loadFirebaseConfig();
  const dbId = getDatabaseId();
  const cleanCollection = collectionPath.replace(/^\/+|\/+$/g, "");
  const pageSize = Math.max(1, Math.min(1e3, options?.pageSize ?? 500));
  const maxPages = Math.max(1, Math.min(50, options?.maxPages ?? 20));
  const headers = {};
  if (options?.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }
  const allDocs = [];
  let pageToken;
  for (let page = 0; page < maxPages; page++) {
    throwIfServerQuotaCoolingDown(cleanCollection, "list");
    const url = new URL(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        cfg.projectId
      )}/databases/${encodeURIComponent(dbId)}/documents/${cleanCollection}`
    );
    url.searchParams.set("pageSize", String(pageSize));
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }
    const res = await fetch(url.toString(), { method: "GET", headers });
    if (res.status === 404) {
      recordCollectionOp(cleanCollection, "reads");
      return allDocs;
    }
    if (!res.ok) {
      const err = await parseFirestoreError(res);
      throwMappedFirestoreError(res.status, err.code, err.message, cleanCollection);
    }
    const json = await res.json();
    const pageDocs = Array.isArray(json.documents) ? json.documents : [];
    const billedReads = page === 0 ? Math.max(1, pageDocs.length) : pageDocs.length;
    for (let r = 0; r < billedReads; r++) {
      recordCollectionOp(cleanCollection, "reads");
    }
    for (const d of pageDocs) {
      if (!d.name) continue;
      allDocs.push({
        id: extractDocIdFromResourceName(d.name),
        data: docFieldsToObject(d.fields),
        updateTime: d.updateTime
      });
    }
    if (!json.nextPageToken) {
      break;
    }
    pageToken = json.nextPageToken;
  }
  return allDocs;
}
async function firestoreRunStructuredQuery(collectionPath, structuredQuery, options) {
  throwIfServerQuotaCoolingDown(collectionPath, "runQuery");
  const cfg = loadFirebaseConfig();
  const dbId = getDatabaseId();
  const cleanCollection = collectionPath.replace(/^\/+|\/+$/g, "");
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents:runQuery`;
  const headers = {
    "Content-Type": "application/json"
  };
  if (options?.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ structuredQuery })
  });
  if (!res.ok) {
    const err = await parseFirestoreError(res);
    throwMappedFirestoreError(res.status, err.code, err.message, cleanCollection);
  }
  const rows = await res.json();
  const docs = [];
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (row?.document?.name) {
        docs.push({
          id: extractDocIdFromResourceName(row.document.name),
          data: docFieldsToObject(row.document.fields),
          updateTime: row.document.updateTime
        });
      }
    }
  }
  const billedReads = Math.max(1, docs.length);
  for (let r = 0; r < billedReads; r++) {
    recordCollectionOp(cleanCollection, "reads");
  }
  return docs;
}

// server/walaKalimaEngine.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/types/walaKalima.ts
var WALA_KALIMA_MAIN_CATEGORY_ID = "main-wala-kalima";
var WALA_KALIMA_MAIN_CATEGORY_NAME = "\u0648\u0644\u0627 \u0643\u0644\u0645\u0629";
var WALA_KALIMA_CONTENT_TYPES = [
  {
    id: "football_players",
    label: "\u0644\u0627\u0639\u0628\u0648 \u0643\u0631\u0629 \u0627\u0644\u0642\u062F\u0645",
    subcategoryId: "sub-wk-football-players",
    subcategoryName: "\u0644\u0627\u0639\u0628\u0648 \u0643\u0631\u0629 \u0627\u0644\u0642\u062F\u0645",
    description: "\u0646\u062C\u0648\u0645 \u0627\u0644\u0645\u0644\u0627\u0639\u0628 \u0627\u0644\u0639\u0627\u0644\u0645\u064A\u0629 \u0648\u0627\u0644\u0639\u0631\u0628\u064A\u0629 \u0648\u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0629 \u0628\u0627\u0644\u062A\u0645\u062B\u064A\u0644 \u0627\u0644\u0635\u0627\u0645\u062A \u0648\u0627\u0644\u062D\u0631\u0643\u0627\u062A \u0627\u0644\u0634\u0647\u064A\u0631\u0629 \u0628\u062F\u0648\u0646 \u0643\u0644\u0627\u0645."
  },
  {
    id: "anime_characters",
    label: "\u0634\u062E\u0635\u064A\u0627\u062A \u0627\u0644\u0623\u0646\u0645\u064A",
    subcategoryId: "sub-wk-anime-characters",
    subcategoryName: "\u0634\u062E\u0635\u064A\u0627\u062A \u0627\u0644\u0623\u0646\u0645\u064A",
    description: "\u0623\u0634\u0647\u0631 \u0623\u0628\u0637\u0627\u0644 \u0648\u062E\u0635\u0648\u0645 \u0639\u0627\u0644\u0645 \u0627\u0644\u0623\u0646\u0645\u064A \u0639\u0628\u0631 \u0627\u0644\u062D\u0631\u0643\u0627\u062A \u0648\u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0648\u0627\u0644\u0648\u0636\u0639\u064A\u0627\u062A \u0627\u0644\u0634\u0647\u064A\u0631\u0629 \u062F\u0648\u0646 \u0643\u0644\u0627\u0645."
  },
  {
    id: "movies_series_characters",
    label: "\u0634\u062E\u0635\u064A\u0627\u062A \u0627\u0644\u0623\u0641\u0644\u0627\u0645 \u0648\u0627\u0644\u0645\u0633\u0644\u0633\u0644\u0627\u062A",
    subcategoryId: "sub-wk-movies-series-characters",
    subcategoryName: "\u0634\u062E\u0635\u064A\u0627\u062A \u0627\u0644\u0623\u0641\u0644\u0627\u0645 \u0648\u0627\u0644\u0645\u0633\u0644\u0633\u0644\u0627\u062A",
    description: "\u0634\u062E\u0635\u064A\u0627\u062A \u0633\u064A\u0646\u0645\u0627\u0626\u064A\u0629 \u0648\u062A\u0644\u0641\u0632\u064A\u0648\u0646\u064A\u0629 \u0623\u064A\u0642\u0648\u0646\u064A\u0629 \u0645\u0646 \u0627\u0644\u0623\u0639\u0645\u0627\u0644 \u0627\u0644\u0639\u0631\u0628\u064A\u0629 \u0648\u0627\u0644\u0639\u0627\u0644\u0645\u064A\u0629 \u0628\u0627\u0644\u062A\u0645\u062B\u064A\u0644 \u0627\u0644\u0635\u0627\u0645\u062A."
  },
  {
    id: "general_info",
    label: "\u0645\u0639\u0644\u0648\u0645\u0627\u062A \u0639\u0627\u0645\u0629",
    subcategoryId: "sub-wk-general-info",
    subcategoryName: "\u0645\u0639\u0644\u0648\u0645\u0627\u062A \u0639\u0627\u0645\u0629 (\u0648\u0644\u0627 \u0643\u0644\u0645\u0629)",
    description: "\u0645\u0641\u0627\u0647\u064A\u0645 \u0648\u0645\u0648\u0627\u0642\u0641 \u0648\u0638\u0648\u0627\u0647\u0631 \u0645\u062A\u0646\u0648\u0639\u0629 \u062A\u064F\u0624\u062F\u0649 \u0628\u0627\u0644\u062A\u0645\u062B\u064A\u0644 \u0627\u0644\u0635\u0627\u0645\u062A \u062E\u0644\u0627\u0644 45 \u062B\u0627\u0646\u064A\u0629."
  },
  {
    id: "countries_cities",
    label: "\u062F\u0648\u0644 \u0648\u0645\u062F\u0646",
    subcategoryId: "sub-wk-countries-cities",
    subcategoryName: "\u062F\u0648\u0644 \u0648\u0645\u062F\u0646",
    description: "\u0639\u0648\u0627\u0635\u0645 \u0648\u062F\u0648\u0644 \u0648\u0645\u0639\u0627\u0644\u0645 \u062C\u063A\u0631\u0627\u0641\u064A\u0629 \u0645\u0634\u0647\u0648\u0631\u0629 \u062D\u0648\u0644 \u0627\u0644\u0639\u0627\u0644\u0645 \u0639\u0628\u0631 \u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0648\u0627\u0644\u062D\u0631\u0643\u0627\u062A \u0641\u0642\u0637."
  },
  {
    id: "animals",
    label: "\u062D\u064A\u0648\u0627\u0646\u0627\u062A",
    subcategoryId: "sub-wk-animals",
    subcategoryName: "\u062D\u064A\u0648\u0627\u0646\u0627\u062A",
    description: "\u0643\u0627\u0626\u0646\u0627\u062A \u0628\u0631\u064A\u0629 \u0648\u0628\u062D\u0631\u064A\u0629 \u0648\u0637\u064A\u0648\u0631 \u0628\u0623\u0633\u0644\u0648\u0628 \u0627\u0644\u062A\u0645\u062B\u064A\u0644 \u0627\u0644\u0635\u0627\u0645\u062A \u0648\u062A\u0639\u0628\u064A\u0631\u0627\u062A \u0627\u0644\u062C\u0633\u062F."
  },
  {
    id: "islamic_figures",
    label: "\u0634\u062E\u0635\u064A\u0627\u062A \u0625\u0633\u0644\u0627\u0645\u064A\u0629",
    subcategoryId: "sub-wk-islamic-figures",
    subcategoryName: "\u0634\u062E\u0635\u064A\u0627\u062A \u0625\u0633\u0644\u0627\u0645\u064A\u0629",
    description: "\u0635\u062D\u0627\u0628\u0629 \u0648\u0639\u0644\u0645\u0627\u0621 \u0648\u0642\u0627\u062F\u0629 \u0628\u0627\u0631\u0632\u0648\u0646 \u0641\u064A \u0627\u0644\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0625\u0633\u0644\u0627\u0645\u064A \u0628\u0623\u0633\u0644\u0648\u0628 \u0647\u0627\u062F\u0641 \u0648\u0645\u0645\u062A\u0639 \u062F\u0648\u0646 \u0643\u0644\u0627\u0645."
  },
  {
    id: "brands_companies",
    label: "\u0634\u0631\u0643\u0627\u062A \u0648\u0639\u0644\u0627\u0645\u0627\u062A \u062A\u062C\u0627\u0631\u064A\u0629",
    subcategoryId: "sub-wk-brands-companies",
    subcategoryName: "\u0634\u0631\u0643\u0627\u062A \u0648\u0639\u0644\u0627\u0645\u0627\u062A \u062A\u062C\u0627\u0631\u064A\u0629",
    description: "\u0639\u0644\u0627\u0645\u0627\u062A \u062A\u062C\u0627\u0631\u064A\u0629 \u0648\u0634\u0631\u0643\u0627\u062A \u062A\u0642\u0646\u064A\u0629 \u0648\u0639\u0627\u0644\u0645\u064A\u0629 \u0648\u0645\u062D\u0644\u064A\u0629 \u0634\u0647\u064A\u0631\u0629 \u0628\u0627\u0644\u062A\u0645\u062B\u064A\u0644 \u0627\u0644\u0625\u064A\u0645\u0627\u0626\u064A."
  },
  {
    id: "objects_tools",
    label: "\u0623\u0634\u064A\u0627\u0621 \u0648\u0623\u062F\u0648\u0627\u062A",
    subcategoryId: "sub-wk-objects-tools",
    subcategoryName: "\u0623\u0634\u064A\u0627\u0621 \u0648\u0623\u062F\u0648\u0627\u062A",
    description: "\u0623\u063A\u0631\u0627\u0636 \u064A\u0648\u0645\u064A\u0629 \u0648\u0623\u062F\u0648\u0627\u062A \u0645\u0646\u0632\u0644\u064A\u0629 \u0648\u062A\u0642\u0646\u064A\u0629 \u0641\u064A \u062A\u062D\u062F\u064A \u0627\u0644\u062A\u0645\u062B\u064A\u0644 \u0627\u0644\u0635\u0627\u0645\u062A \u0627\u0644\u062F\u0642\u064A\u0642."
  },
  {
    id: "sports_games",
    label: "\u0631\u064A\u0627\u0636\u0627\u062A \u0648\u0623\u0644\u0639\u0627\u0628",
    subcategoryId: "sub-wk-sports-games",
    subcategoryName: "\u0631\u064A\u0627\u0636\u0627\u062A \u0648\u0623\u0644\u0639\u0627\u0628",
    description: "\u0631\u064A\u0627\u0636\u0627\u062A \u0623\u0648\u0644\u0645\u0628\u064A\u0629 \u0648\u0634\u0639\u0628\u064A\u0629 \u0648\u0623\u0644\u0639\u0627\u0628 \u0645\u0639\u0631\u0648\u0641\u0629 \u0639\u0628\u0631 \u0627\u0644\u062D\u0631\u0643\u0627\u062A \u0627\u0644\u0631\u064A\u0627\u0636\u064A\u0629 \u0627\u0644\u0635\u0627\u0645\u062A\u0629."
  },
  {
    id: "inventions_science",
    label: "\u0627\u062E\u062A\u0631\u0627\u0639\u0627\u062A \u0648\u0639\u0644\u0648\u0645",
    subcategoryId: "sub-wk-inventions-science",
    subcategoryName: "\u0627\u062E\u062A\u0631\u0627\u0639\u0627\u062A \u0648\u0639\u0644\u0648\u0645",
    description: "\u0627\u0628\u062A\u0643\u0627\u0631\u0627\u062A \u063A\u064A\u0631\u062A \u0627\u0644\u062A\u0627\u0631\u064A\u062E \u0648\u0638\u0648\u0627\u0647\u0631 \u0639\u0644\u0645\u064A\u0629 \u0645\u0634\u0647\u0648\u0631\u0629 \u0628\u0627\u0644\u062A\u0645\u062B\u064A\u0644 \u0627\u0644\u0635\u0627\u0645\u062A."
  }
];
var BUILT_IN_WALA_KALIMA_CONTENT_TYPE_IDS = new Set(
  WALA_KALIMA_CONTENT_TYPES.map((ct) => ct.id)
);
var DEFAULT_WALA_KALIMA_SETTINGS = {
  enabled: true,
  timerSeconds: 45,
  maxSkips: 3,
  wordsPerRound: 4,
  pointsPerCorrectWord: 100,
  enabledContentTypes: WALA_KALIMA_CONTENT_TYPES.map((ct) => ct.id),
  disabledContentTypes: []
};
var WALA_KALIMA_SUB_ID_SET = new Set(
  WALA_KALIMA_CONTENT_TYPES.map((ct) => ct.subcategoryId)
);
var WALA_KALIMA_SUB_NAME_SET = new Set(
  WALA_KALIMA_CONTENT_TYPES.flatMap((ct) => [ct.subcategoryName, ct.label])
);

// server/walaKalimaEngine.ts
var liveCatalogReader = null;
function registerWalaKalimaCatalogReader(reader) {
  liveCatalogReader = reader;
}
var SAFE_CONTENT_TYPE_RE = /^[a-zA-Z0-9_-]{2,100}$/;
function isValidContentTypeKey(raw) {
  return typeof raw === "string" && SAFE_CONTENT_TYPE_RE.test(raw.trim());
}
var SEED_WORDS_BY_TYPE = {
  football_players: [
    { word: "\u0644\u064A\u0648\u0646\u064A\u0644 \u0645\u064A\u0633\u064A", forbiddenWords: ["\u0627\u0644\u0623\u0631\u062C\u0646\u062A\u064A\u0646", "\u0628\u0631\u0634\u0644\u0648\u0646\u0629", "\u0627\u0644\u0628\u0631\u063A\u0648\u062B", "\u0625\u0646\u062A\u0631 \u0645\u064A\u0627\u0645\u064A"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0643\u0631\u064A\u0633\u062A\u064A\u0627\u0646\u0648 \u0631\u0648\u0646\u0627\u0644\u062F\u0648", forbiddenWords: ["\u0627\u0644\u0646\u0635\u0631", "\u0627\u0644\u0628\u0631\u062A\u063A\u0627\u0644", "\u0627\u0644\u062F\u0648\u0646", "\u0631\u064A\u0627\u0644 \u0645\u062F\u0631\u064A\u062F"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0633\u0627\u0644\u0645 \u0627\u0644\u062F\u0648\u0633\u0631\u064A", forbiddenWords: ["\u0627\u0644\u0647\u0644\u0627\u0644", "\u0627\u0644\u0645\u0646\u062A\u062E\u0628 \u0627\u0644\u0633\u0639\u0648\u062F\u064A", "\u0627\u0644\u062A\u0648\u0631\u0646\u064A\u062F\u0648", "\u0627\u0644\u0623\u0631\u062C\u0646\u062A\u064A\u0646"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0643\u0631\u064A\u0645 \u0628\u0646\u0632\u064A\u0645\u0627", forbiddenWords: ["\u0627\u0644\u0627\u062A\u062D\u0627\u062F", "\u0641\u0631\u0646\u0633\u0627", "\u0631\u064A\u0627\u0644 \u0645\u062F\u0631\u064A\u062F", "\u0627\u0644\u062D\u0643\u0648\u0645\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0645\u062D\u0645\u062F \u0635\u0644\u0627\u062D", forbiddenWords: ["\u0644\u064A\u0641\u0631\u0628\u0648\u0644", "\u0645\u0635\u0631", "\u0627\u0644\u0645\u0644\u0643 \u0627\u0644\u0645\u0635\u0631\u064A", "\u0625\u0646\u062C\u0644\u062A\u0631\u0627"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0643\u064A\u0644\u064A\u0627\u0646 \u0645\u0628\u0627\u0628\u064A", forbiddenWords: ["\u0641\u0631\u0646\u0633\u0627", "\u0631\u064A\u0627\u0644 \u0645\u062F\u0631\u064A\u062F", "\u0628\u0627\u0631\u064A\u0633", "\u0627\u0644\u0633\u0631\u0639\u0629"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0625\u064A\u0631\u0644\u064A\u0646\u063A \u0647\u0627\u0644\u0627\u0646\u062F", forbiddenWords: ["\u0645\u0627\u0646\u0634\u0633\u062A\u0631 \u0633\u064A\u062A\u064A", "\u0627\u0644\u0646\u0631\u0648\u064A\u062C", "\u0627\u0644\u0623\u0647\u062F\u0627\u0641", "\u0628\u0631\u0648\u0633\u064A\u0627 \u062F\u0648\u0631\u062A\u0645\u0648\u0646\u062F"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u064A\u0627\u0633\u0631 \u0627\u0644\u0642\u062D\u0637\u0627\u0646\u064A", forbiddenWords: ["\u0627\u0644\u0647\u0644\u0627\u0644", "\u0627\u0644\u0642\u0646\u0627\u0635", "\u0627\u0644\u0645\u0646\u062A\u062E\u0628 \u0627\u0644\u0633\u0639\u0648\u062F\u064A", "\u0631\u0642\u0645 20"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0632\u064A\u0646 \u0627\u0644\u062F\u064A\u0646 \u0632\u064A\u062F\u0627\u0646", forbiddenWords: ["\u0641\u0631\u0646\u0633\u0627", "\u0631\u064A\u0627\u0644 \u0645\u062F\u0631\u064A\u062F", "\u0643\u0623\u0633 \u0627\u0644\u0639\u0627\u0644\u0645", "\u0646\u0637\u062D\u0629"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0645\u0627\u062C\u062F \u0639\u0628\u062F\u0627\u0644\u0644\u0647", forbiddenWords: ["\u0627\u0644\u0646\u0635\u0631", "\u0627\u0644\u0633\u0647\u0645 \u0627\u0644\u0645\u0644\u062A\u0647\u0628", "\u0627\u0644\u0645\u0646\u062A\u062E\u0628 \u0627\u0644\u0633\u0639\u0648\u062F\u064A", "\u0647\u062F\u0641 \u0627\u0644\u0635\u064A\u0646"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0644\u0648\u0643\u0627 \u0645\u0648\u062F\u0631\u064A\u062A\u0634", forbiddenWords: ["\u0643\u0631\u0648\u0627\u062A\u064A\u0627", "\u0631\u064A\u0627\u0644 \u0645\u062F\u0631\u064A\u062F", "\u0627\u0644\u0643\u0631\u0629 \u0627\u0644\u0630\u0647\u0628\u064A\u0629", "\u062E\u0637 \u0648\u0633\u0637"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0633\u0644\u0645\u0627\u0646 \u0627\u0644\u0641\u0631\u062C", forbiddenWords: ["\u0627\u0644\u0647\u0644\u0627\u0644", "\u0646\u064A\u0648\u0645", "\u0642\u0627\u0626\u062F \u0627\u0644\u0623\u062E\u0636\u0631", "\u0627\u0644\u0645\u0646\u062A\u062E\u0628"], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u062F\u064A\u064A\u063A\u0648 \u0645\u0627\u0631\u0627\u062F\u0648\u0646\u0627", forbiddenWords: ["\u0627\u0644\u0623\u0631\u062C\u0646\u062A\u064A\u0646", "\u0646\u0627\u0628\u0648\u0644\u064A", "\u064A\u062F \u0627\u0644\u0644\u0647", "\u0643\u0623\u0633 \u0627\u0644\u0639\u0627\u0644\u0645"], difficulty: "\u062E\u0628\u064A\u0631" }
  ],
  anime_characters: [
    { word: "\u0645\u0648\u0646\u0643\u064A \u062F\u064A \u0644\u0648\u0641\u064A", forbiddenWords: ["\u0648\u0646 \u0628\u064A\u0633", "\u0642\u0628\u0639\u0629 \u0627\u0644\u0642\u0634", "\u0627\u0644\u0645\u0637\u0627\u0637", "\u0627\u0644\u0642\u0631\u0635\u0627\u0646"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0646\u0627\u0631\u0648\u062A\u0648 \u0623\u0648\u0632\u0648\u0645\u0627\u0643\u064A", forbiddenWords: ["\u0627\u0644\u0647\u0648\u0643\u0627\u062C\u064A", "\u0643\u0648\u0646\u0648\u0647\u0627", "\u0627\u0644\u062B\u0639\u0644\u0628", "\u0634\u064A\u0646\u0648\u0628\u064A"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u063A\u0648\u0643\u0648", forbiddenWords: ["\u062F\u0631\u0627\u063A\u0648\u0646 \u0628\u0648\u0644", "\u0633\u0627\u064A\u0627\u0646", "\u0643\u0627\u0645\u064A \u0647\u0627\u0645\u064A \u0647\u0627", "\u0634\u0639\u0631 \u0623\u0635\u0641\u0631"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0645\u062D\u0642\u0642 \u0643\u0648\u0646\u0627\u0646", forbiddenWords: ["\u0633\u064A\u0646\u0634\u064A", "\u0627\u0644\u0646\u0638\u0627\u0631\u0627\u062A", "\u062A\u0642\u0644\u0635", "\u0627\u0644\u0645\u0646\u0638\u0645\u0629 \u0627\u0644\u0633\u0648\u062F\u0627\u0621"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0644\u064A\u0641\u0627\u064A \u0623\u0643\u0631\u0645\u0627\u0646", forbiddenWords: ["\u0647\u062C\u0648\u0645 \u0627\u0644\u0639\u0645\u0627\u0644\u0642\u0629", "\u0627\u0644\u0642\u0627\u0626\u062F", "\u0627\u0644\u0646\u0638\u0627\u0641\u0629", "\u0627\u0644\u0633\u064A\u0648\u0641"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u063A\u0648\u062C\u0648 \u0633\u0627\u062A\u0648\u0631\u0648", forbiddenWords: ["\u062C\u0648\u062C\u0648\u062A\u0633\u0648 \u0643\u0627\u064A\u0633\u0646", "\u0627\u0644\u0639\u064A\u0646", "\u0627\u0644\u0644\u0627\u0646\u0647\u0627\u0626\u064A\u0629", "\u062A\u0648\u0633\u064A\u0639 \u0627\u0644\u0645\u062C\u0627\u0644"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0631\u0648\u0631\u0648\u0646\u0648\u0627 \u0632\u0648\u0631\u0648", forbiddenWords: ["\u062B\u0644\u0627\u062B\u0629 \u0633\u064A\u0648\u0641", "\u0648\u0646 \u0628\u064A\u0633", "\u0636\u0627\u0626\u0639", "\u0623\u062E\u0636\u0631"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0643\u064A\u0644\u0648\u0627 \u0632\u0648\u0644\u062F\u064A\u0643", forbiddenWords: ["\u0647\u0646\u062A\u0631", "\u0627\u0644\u0643\u0647\u0631\u0628\u0627\u0621", "\u063A\u0648\u0646", "\u0627\u0644\u0642\u062A\u0644\u0629"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0644\u0627\u064A\u062A \u064A\u0627\u063A\u0627\u0645\u064A", forbiddenWords: ["\u062F\u064A\u062B \u0646\u0648\u062A", "\u0627\u0644\u0645\u0641\u0643\u0631\u0629", "\u0625\u0644", "\u0643\u064A\u0631\u0627"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0625\u064A\u062A\u0627\u0634\u064A \u0623\u0648\u062A\u0634\u064A\u0647\u0627", forbiddenWords: ["\u0627\u0644\u0634\u0627\u0631\u064A\u0646\u063A\u0627\u0646", "\u0627\u0644\u0623\u0643\u0627\u062A\u0633\u0648\u0643\u064A", "\u0633\u0627\u0633\u0643\u064A", "\u0627\u0644\u063A\u0631\u0628\u0627\u0646"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u062A\u0627\u0646\u062C\u064A\u0631\u0648 \u0643\u0627\u0645\u0627\u062F\u0648", forbiddenWords: ["\u062F\u064A\u0645\u0648\u0646 \u0633\u0644\u0627\u064A\u0631", "\u0646\u064A\u0632\u0648\u0643\u0648", "\u0627\u0644\u0645\u0627\u0621", "\u0627\u0644\u0634\u064A\u0627\u0637\u064A\u0646"], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u0633\u0648\u0646\u063A \u062C\u064A\u0646 \u0648\u0648", forbiddenWords: ["\u0633\u0648\u0644\u0648 \u0644\u064A\u0641\u064A\u0644\u064A\u0646\u063A", "\u0627\u0644\u0638\u0644\u0627\u0644", "\u0627\u0646\u0647\u0636", "\u0627\u0644\u0635\u064A\u0627\u062F"], difficulty: "\u062E\u0628\u064A\u0631" }
  ],
  movies_series_characters: [
    { word: "\u0648\u0627\u0644\u062A\u0631 \u0648\u0627\u064A\u062A", forbiddenWords: ["\u0628\u0631\u064A\u0643\u0646\u062C \u0628\u0627\u062F", "\u0627\u0644\u0643\u064A\u0645\u064A\u0627\u0621", "\u0647\u0627\u064A\u0632\u0646\u0628\u064A\u0631\u063A", "\u062C\u064A\u0633\u064A"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0628\u0627\u062A\u0645\u0627\u0646", forbiddenWords: ["\u0627\u0644\u062E\u0641\u0627\u0634", "\u063A\u0648\u062B\u0627\u0645", "\u0628\u0631\u0648\u0633 \u0648\u0627\u064A\u0646", "\u0627\u0644\u062C\u0648\u0643\u0631"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0633\u0628\u0627\u064A\u062F\u0631\u0645\u0627\u0646", forbiddenWords: ["\u0627\u0644\u0639\u0646\u0643\u0628\u0648\u062A", "\u0628\u064A\u062A\u0631 \u0628\u0627\u0631\u0643\u0631", "\u0627\u0644\u0634\u0628\u0643\u0629", "\u0646\u064A\u0648\u064A\u0648\u0631\u0643"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0647\u0627\u0631\u064A \u0628\u0648\u062A\u0631", forbiddenWords: ["\u0627\u0644\u0633\u062D\u0631", "\u0647\u0648\u063A\u0648\u0648\u0631\u062A\u0633", "\u0627\u0644\u0639\u0635\u0627", "\u0641\u0648\u0644\u062F\u0645\u0648\u0631\u062A"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0622\u064A\u0631\u0648\u0646 \u0645\u0627\u0646", forbiddenWords: ["\u062A\u0648\u0646\u064A \u0633\u062A\u0627\u0631\u0643", "\u0627\u0644\u062F\u0631\u0639", "\u0623\u0641\u0646\u062C\u0631\u0632", "\u0627\u0644\u062D\u062F\u064A\u062F"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0634\u064A\u0631\u0644\u0648\u0643 \u0647\u0648\u0644\u0645\u0632", forbiddenWords: ["\u0627\u0644\u062A\u062D\u0631\u064A", "\u0644\u0646\u062F\u0646", "\u0648\u0627\u062A\u0633\u0648\u0646", "\u0627\u0644\u063A\u0644\u064A\u0648\u0646"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u062C\u0648\u0646 \u0633\u0646\u0648", forbiddenWords: ["\u0635\u0631\u0627\u0639 \u0627\u0644\u0639\u0631\u0648\u0634", "\u0627\u0644\u0634\u0645\u0627\u0644", "\u0627\u0644\u0634\u062A\u0627\u0621 \u0642\u0627\u062F\u0645", "\u0633\u062A\u0627\u0631\u0643"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u0628\u0631\u0648\u0641\u064A\u0633\u0648\u0631 (\u0644\u0627 \u0643\u0627\u0633\u0627 \u062F\u064A \u0628\u0627\u0628\u064A\u0644)", forbiddenWords: ["\u0627\u0644\u0633\u0631\u0642\u0629", "\u0637\u0648\u0643\u064A\u0648", "\u0627\u0644\u0628\u0646\u0643", "\u0628\u064A\u0644\u0627 \u062A\u0634\u0627\u0648"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u062F\u0627\u0631\u062B \u0641\u064A\u062F\u0631", forbiddenWords: ["\u062D\u0631\u0628 \u0627\u0644\u0646\u062C\u0648\u0645", "\u0627\u0644\u0642\u0648\u0629", "\u0627\u0644\u0633\u064A\u0641 \u0627\u0644\u0636\u0648\u0626\u064A", "\u0627\u0644\u0642\u0646\u0627\u0639 \u0627\u0644\u0623\u0633\u0648\u062F"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u062C\u0627\u0643 \u0633\u0628\u0627\u0631\u0648", forbiddenWords: ["\u0642\u0631\u0627\u0635\u0646\u0629 \u0627\u0644\u0643\u0627\u0631\u064A\u0628\u064A", "\u062C\u0648\u0646\u064A \u062F\u064A\u0628", "\u0627\u0644\u0633\u0641\u064A\u0646\u0629", "\u0627\u0644\u0628\u0648\u0635\u0644\u0629"], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u0623\u0628\u0648 \u0639\u0635\u0627\u0645 (\u0628\u0627\u0628 \u0627\u0644\u062D\u0627\u0631\u0629)", forbiddenWords: ["\u062F\u0645\u0634\u0642", "\u062D\u0627\u0631\u0629 \u0627\u0644\u0636\u0628\u0639", "\u0627\u0644\u062D\u0643\u064A\u0645", "\u0645\u0633\u0644\u0633\u0644 \u0634\u0627\u0645\u064A"], difficulty: "\u062E\u0628\u064A\u0631" }
  ],
  general_info: [
    { word: "\u0627\u0644\u062C\u0627\u0630\u0628\u064A\u0629 \u0627\u0644\u0623\u0631\u0636\u064A\u0629", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0642\u0641\u0632 \u0628\u0627\u0644\u0645\u0638\u0644\u0629", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0628\u0635\u0645\u0629 \u0627\u0644\u0625\u0635\u0628\u0639", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u062B\u0648\u0631\u0627\u0646 \u0627\u0644\u0628\u0631\u0643\u0627\u0646", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0645\u062B\u0644\u062B \u0628\u0631\u0645\u0648\u062F\u0627", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u0643\u0633\u0648\u0641 \u0627\u0644\u0643\u0644\u064A", forbiddenWords: [], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0627\u0644\u0628\u062D\u062B \u0639\u0646 \u0627\u0644\u0643\u0646\u0632", forbiddenWords: [], difficulty: "\u0635\u0639\u0628" },
    { word: "\u062D\u0641\u0644 \u0627\u0644\u062A\u062E\u0631\u062C", forbiddenWords: [], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u0627\u0644\u062A\u0646\u0642\u064A\u0628 \u0639\u0646 \u0627\u0644\u0646\u0641\u0637", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0642\u0648\u0633 \u0642\u0632\u062D", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0633\u064A\u0631 \u0623\u062B\u0646\u0627\u0621 \u0627\u0644\u0646\u0648\u0645", forbiddenWords: [], difficulty: "\u062E\u0628\u064A\u0631" }
  ],
  countries_cities: [
    { word: "\u0627\u0644\u0631\u064A\u0627\u0636", forbiddenWords: ["\u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0629", "\u0627\u0644\u0639\u0627\u0635\u0645\u0629", "\u0646\u062C\u062F", "\u0628\u0631\u062C \u0627\u0644\u0645\u0645\u0644\u0643\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0645\u0643\u0629 \u0627\u0644\u0645\u0643\u0631\u0645\u0629", forbiddenWords: ["\u0627\u0644\u0643\u0639\u0628\u0629", "\u0627\u0644\u062D\u062C", "\u0627\u0644\u0645\u0633\u062C\u062F \u0627\u0644\u062D\u0631\u0627\u0645", "\u0627\u0644\u0639\u0645\u0631\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0639\u0644\u0627", forbiddenWords: ["\u0645\u062F\u0627\u0626\u0646 \u0635\u0627\u0644\u062D", "\u0635\u062E\u0631\u0629 \u0627\u0644\u0641\u064A\u0644", "\u0627\u0644\u0633\u064A\u0627\u062D\u0629", "\u0627\u0644\u0645\u062F\u064A\u0646\u0629"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u062F\u0628\u064A", forbiddenWords: ["\u0627\u0644\u0625\u0645\u0627\u0631\u0627\u062A", "\u0628\u0631\u062C \u062E\u0644\u064A\u0641\u0629", "\u0646\u062E\u0644\u0629 \u062C\u0645\u064A\u0631\u0627", "\u0625\u0645\u0627\u0631\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u064A\u0627\u0628\u0627\u0646", forbiddenWords: ["\u0637\u0648\u0643\u064A\u0648", "\u0627\u0644\u0623\u0646\u0645\u064A", "\u0627\u0644\u0633\u0648\u0634\u064A", "\u0643\u0648\u0643\u0628"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0628\u0627\u0631\u064A\u0633", forbiddenWords: ["\u0641\u0631\u0646\u0633\u0627", "\u0628\u0631\u062C \u0625\u064A\u0641\u0644", "\u0627\u0644\u0634\u0627\u0646\u0632\u0644\u064A\u0632\u064A\u0647", "\u0627\u0644\u0639\u0627\u0635\u0645\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0642\u0627\u0647\u0631\u0629", forbiddenWords: ["\u0645\u0635\u0631", "\u0627\u0644\u0646\u064A\u0644", "\u0627\u0644\u0623\u0647\u0631\u0627\u0645\u0627\u062A", "\u0627\u0644\u0639\u0627\u0635\u0645\u0629"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0625\u0633\u0637\u0646\u0628\u0648\u0644", forbiddenWords: ["\u062A\u0631\u0643\u064A\u0627", "\u0627\u0644\u0628\u0648\u0633\u0641\u0648\u0631", "\u0642\u0627\u0631\u062A\u064A\u0646", "\u0622\u064A\u0627 \u0635\u0648\u0641\u064A\u0627"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0646\u064A\u0648\u064A\u0648\u0631\u0643", forbiddenWords: ["\u0623\u0645\u0631\u064A\u0643\u0627", "\u062A\u0645\u062B\u0627\u0644 \u0627\u0644\u062D\u0631\u064A\u0629", "\u0627\u0644\u062A\u0641\u0627\u062D\u0629 \u0627\u0644\u0643\u0628\u064A\u0631\u0629", "\u0646\u0627\u0637\u062D\u0627\u062A"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0633\u0648\u064A\u0633\u0631\u0627", forbiddenWords: ["\u062C\u0628\u0627\u0644 \u0627\u0644\u0623\u0644\u0628", "\u0627\u0644\u0634\u0648\u0643\u0648\u0644\u0627\u062A\u0629", "\u0627\u0644\u0633\u0627\u0639\u0627\u062A", "\u0627\u0644\u0628\u0646\u0648\u0643"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0631\u064A\u0648 \u062F\u064A \u062C\u0627\u0646\u064A\u0631\u0648", forbiddenWords: ["\u0627\u0644\u0628\u0631\u0627\u0632\u064A\u0644", "\u0627\u0644\u062A\u0645\u062B\u0627\u0644", "\u0627\u0644\u0643\u0627\u0631\u0646\u0641\u0627\u0644", "\u0634\u0627\u0637\u0626"], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u0622\u064A\u0633\u0644\u0646\u062F\u0627", forbiddenWords: ["\u0627\u0644\u062C\u0644\u064A\u062F", "\u0627\u0644\u0628\u0631\u0627\u0643\u064A\u0646", "\u0623\u0648\u0631\u0648\u0628\u0627", "\u0627\u0644\u0634\u0641\u0642 \u0627\u0644\u0642\u0637\u0628\u064A"], difficulty: "\u062E\u0628\u064A\u0631" }
  ],
  animals: [
    { word: "\u0627\u0644\u062C\u0645\u0644", forbiddenWords: ["\u0627\u0644\u0635\u062D\u0631\u0627\u0621", "\u0627\u0644\u0633\u0646\u0627\u0645", "\u0633\u0641\u064A\u0646\u0629", "\u0627\u0644\u0642\u0627\u0641\u0644\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0635\u0642\u0631", forbiddenWords: ["\u0627\u0644\u0637\u064A\u0631", "\u0627\u0644\u0642\u0646\u0635", "\u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0629", "\u0627\u0644\u0645\u062E\u0627\u0644\u0628"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0628\u0637\u0631\u064A\u0642", forbiddenWords: ["\u0627\u0644\u0642\u0637\u0628", "\u0627\u0644\u062B\u0644\u062C", "\u0644\u0627 \u064A\u0637\u064A\u0631", "\u0623\u0628\u064A\u0636 \u0648\u0623\u0633\u0648\u062F"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0623\u062E\u0637\u0628\u0648\u0637", forbiddenWords: ["\u062B\u0645\u0627\u0646\u064A\u0629", "\u0627\u0644\u0628\u062D\u0631", "\u0627\u0644\u062D\u0628\u0631", "\u0623\u0630\u0631\u0639"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u062D\u0631\u0628\u0627\u0621", forbiddenWords: ["\u0627\u0644\u0623\u0644\u0648\u0627\u0646", "\u062A\u062A\u063A\u064A\u0631", "\u0627\u0644\u0644\u0633\u0627\u0646", "\u0632\u0627\u062D\u0641"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u0643\u0646\u063A\u0631", forbiddenWords: ["\u0623\u0633\u062A\u0631\u0627\u0644\u064A\u0627", "\u0627\u0644\u062C\u064A\u0628", "\u064A\u0642\u0641\u0632", "\u0637\u0641\u0644"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u062F\u0644\u0641\u064A\u0646", forbiddenWords: ["\u0627\u0644\u0628\u062D\u0631", "\u0627\u0644\u0630\u0643\u0627\u0621", "\u064A\u0642\u0641\u0632", "\u062B\u062F\u064A\u064A"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0641\u0647\u062F \u0627\u0644\u0635\u064A\u0627\u062F", forbiddenWords: ["\u0623\u0633\u0631\u0639 \u062D\u064A\u0648\u0627\u0646", "\u0627\u0644\u0631\u0643\u0636", "\u0645\u0631\u0642\u0637", "\u0623\u0641\u0631\u064A\u0642\u064A\u0627"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0627\u0644\u0642\u0646\u0641\u0630", forbiddenWords: ["\u0627\u0644\u0623\u0634\u0648\u0627\u0643", "\u0643\u0631\u0629", "\u0635\u063A\u064A\u0631", "\u0644\u064A\u0644\u064A"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0648\u062D\u064A\u062F \u0627\u0644\u0642\u0631\u0646", forbiddenWords: ["\u0627\u0644\u0642\u0631\u0646", "\u0636\u062E\u0645", "\u062C\u0644\u062F \u0633\u0645\u064A\u0643", "\u0645\u0647\u062F\u062F \u0628\u0627\u0644\u0627\u0646\u0642\u0631\u0627\u0636"], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u0627\u0644\u0645\u0647\u0627 \u0627\u0644\u0639\u0631\u0628\u064A", forbiddenWords: ["\u0627\u0644\u0635\u062D\u0631\u0627\u0621", "\u0642\u0631\u0648\u0646 \u0637\u0648\u064A\u0644\u0629", "\u0623\u0628\u064A\u0636", "\u0627\u0644\u0648\u0636\u064A\u062D\u064A"], difficulty: "\u062E\u0628\u064A\u0631" }
  ],
  islamic_figures: [
    { word: "\u0623\u0628\u0648 \u0628\u0643\u0631 \u0627\u0644\u0635\u062F\u064A\u0642", forbiddenWords: ["\u0623\u0648\u0644 \u0627\u0644\u062E\u0644\u0641\u0627\u0621", "\u0627\u0644\u063A\u0627\u0631", "\u0627\u0644\u0635\u062F\u064A\u0642", "\u0627\u0644\u0647\u062C\u0631\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0639\u0645\u0631 \u0628\u0646 \u0627\u0644\u062E\u0637\u0627\u0628", forbiddenWords: ["\u0627\u0644\u0641\u0627\u0631\u0648\u0642", "\u0627\u0644\u0639\u062F\u0644", "\u062B\u0627\u0646\u064A \u0627\u0644\u062E\u0644\u0641\u0627\u0621", "\u0641\u062A\u062D \u0627\u0644\u0642\u062F\u0633"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u062E\u0627\u0644\u062F \u0628\u0646 \u0627\u0644\u0648\u0644\u064A\u062F", forbiddenWords: ["\u0633\u064A\u0641 \u0627\u0644\u0644\u0647 \u0627\u0644\u0645\u0633\u0644\u0648\u0644", "\u0627\u0644\u0645\u0639\u0627\u0631\u0643", "\u0627\u0644\u064A\u0631\u0645\u0648\u0643", "\u0627\u0644\u0642\u0627\u0626\u062F"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0635\u0644\u0627\u062D \u0627\u0644\u062F\u064A\u0646 \u0627\u0644\u0623\u064A\u0648\u0628\u064A", forbiddenWords: ["\u062D\u0637\u064A\u0646", "\u0627\u0644\u0642\u062F\u0633", "\u0627\u0644\u0623\u0642\u0635\u0649", "\u0627\u0644\u0635\u0644\u064A\u0628\u064A\u064A\u0646"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0637\u0627\u0631\u0642 \u0628\u0646 \u0632\u064A\u0627\u062F", forbiddenWords: ["\u0627\u0644\u0623\u0646\u062F\u0644\u0633", "\u0627\u0644\u062C\u0628\u0644", "\u0625\u0633\u0628\u0627\u0646\u064A\u0627", "\u0625\u062D\u0631\u0627\u0642 \u0627\u0644\u0633\u0641\u0646"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0628\u0644\u0627\u0644 \u0628\u0646 \u0631\u0628\u0627\u062D", forbiddenWords: ["\u0627\u0644\u0645\u0624\u0630\u0646", "\u0623\u062D\u062F \u0623\u062D\u062F", "\u0627\u0644\u0623\u0630\u0627\u0646", "\u0627\u0644\u062D\u0628\u0634\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0625\u0645\u0627\u0645 \u0627\u0644\u0628\u062E\u0627\u0631\u064A", forbiddenWords: ["\u0627\u0644\u062D\u062F\u064A\u062B", "\u0627\u0644\u0635\u062D\u064A\u062D", "\u062C\u0645\u0639 \u0627\u0644\u0623\u062D\u0627\u062F\u064A\u062B", "\u0623\u0648\u0632\u0628\u0643\u0633\u062A\u0627\u0646"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0627\u0628\u0646 \u0633\u064A\u0646\u0627", forbiddenWords: ["\u0627\u0644\u0637\u0628", "\u0627\u0644\u0642\u0627\u0646\u0648\u0646", "\u0639\u0627\u0644\u0645", "\u0627\u0644\u0641\u0644\u0633\u0641\u0629"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0627\u0644\u062E\u0648\u0627\u0631\u0632\u0645\u064A", forbiddenWords: ["\u0627\u0644\u062C\u0628\u0631", "\u0627\u0644\u0631\u064A\u0627\u0636\u064A\u0627\u062A", "\u0627\u0644\u0623\u0631\u0642\u0627\u0645", "\u0627\u0644\u062E\u0648\u0627\u0631\u0632\u0645\u064A\u0627\u062A"], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u0639\u062B\u0645\u0627\u0646 \u0628\u0646 \u0639\u0641\u0627\u0646", forbiddenWords: ["\u0630\u0648 \u0627\u0644\u0646\u0648\u0631\u064A\u0646", "\u0627\u0644\u0645\u0635\u062D\u0641", "\u062B\u0627\u0644\u062B \u0627\u0644\u062E\u0644\u0641\u0627\u0621", "\u0627\u0644\u062D\u064A\u0627\u0621"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0628\u0646 \u0628\u0637\u0648\u0637\u0629", forbiddenWords: ["\u0627\u0644\u0631\u062D\u0627\u0644\u0629", "\u0637\u0646\u062C\u0629", "\u0627\u0644\u0633\u0641\u0631", "\u062A\u062D\u0641\u0629 \u0627\u0644\u0646\u0638\u0627\u0631"], difficulty: "\u062E\u0628\u064A\u0631" }
  ],
  brands_companies: [
    { word: "\u0623\u0631\u0627\u0645\u0643\u0648 \u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0629", forbiddenWords: ["\u0627\u0644\u0646\u0641\u0637", "\u0627\u0644\u0628\u062A\u0631\u0648\u0644", "\u0627\u0644\u0638\u0647\u0631\u0627\u0646", "\u0627\u0644\u0637\u0627\u0642\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0622\u0628\u0644 (Apple)", forbiddenWords: ["\u0622\u064A\u0641\u0648\u0646", "\u0627\u0644\u062A\u0641\u0627\u062D\u0629", "\u0633\u062A\u064A\u0641 \u062C\u0648\u0628\u0632", "\u0645\u0627\u0643"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0646\u0627\u064A\u0643\u064A (Nike)", forbiddenWords: ["\u0627\u0644\u0631\u064A\u0627\u0636\u0629", "\u0627\u0644\u0635\u062D", "\u0623\u062D\u0630\u064A\u0629", "\u062C\u0648\u0631\u062F\u0627\u0646"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u062A\u0648\u064A\u0648\u062A\u0627", forbiddenWords: ["\u0633\u064A\u0627\u0631\u0627\u062A", "\u0627\u0644\u064A\u0627\u0628\u0627\u0646", "\u0643\u0627\u0645\u0631\u064A", "\u0644\u0627\u0646\u062F\u0643\u0631\u0648\u0632\u0631"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0628\u064A\u0643", forbiddenWords: ["\u0628\u0631\u0648\u0633\u062A\u062F", "\u062C\u062F\u0629", "\u0627\u0644\u062F\u062C\u0627\u062C", "\u0645\u0637\u0639\u0645"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0646\u062A\u0641\u0644\u064A\u0643\u0633", forbiddenWords: ["\u0645\u0633\u0644\u0633\u0644\u0627\u062A", "\u0623\u0641\u0644\u0627\u0645", "\u0645\u0646\u0635\u0629", "\u0627\u0634\u062A\u0631\u0627\u0643"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u062A\u0633\u0644\u0627", forbiddenWords: ["\u0625\u064A\u0644\u0648\u0646 \u0645\u0627\u0633\u0643", "\u0633\u064A\u0627\u0631\u0627\u062A \u0643\u0647\u0631\u0628\u0627\u0626\u064A\u0629", "\u0627\u0644\u0628\u0637\u0627\u0631\u064A\u0629", "\u0630\u0627\u062A\u064A\u0629 \u0627\u0644\u0642\u064A\u0627\u062F\u0629"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0633\u0627\u0645\u0633\u0648\u0646\u062C", forbiddenWords: ["\u062C\u0627\u0644\u0643\u0633\u064A", "\u0643\u0648\u0631\u064A\u0627", "\u0647\u0648\u0627\u062A\u0641", "\u0634\u0627\u0634\u0627\u062A"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0631\u0648\u0644\u0643\u0633", forbiddenWords: ["\u0633\u0627\u0639\u0627\u062A", "\u0633\u0648\u064A\u0633\u0631\u0627", "\u0627\u0644\u062A\u0627\u062C", "\u0641\u062E\u0627\u0645\u0629"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0623\u0645\u0627\u0632\u0648\u0646", forbiddenWords: ["\u062A\u0633\u0648\u0642", "\u062C\u064A\u0641 \u0628\u064A\u0632\u0648\u0633", "\u062A\u0648\u0635\u064A\u0644", "\u0645\u062A\u062C\u0631"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0633\u0648\u0646\u064A (\u0628\u0644\u0627\u064A\u0633\u062A\u064A\u0634\u0646)", forbiddenWords: ["\u0627\u0644\u0623\u0644\u0639\u0627\u0628", "\u064A\u062F \u062A\u062D\u0643\u0645", "\u0627\u0644\u064A\u0627\u0628\u0627\u0646", "PS5"], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u0641\u064A\u0631\u0627\u0631\u064A", forbiddenWords: ["\u0627\u0644\u062D\u0635\u0627\u0646", "\u0625\u064A\u0637\u0627\u0644\u064A\u0627", "\u0633\u064A\u0627\u0631\u0629 \u0631\u064A\u0627\u0636\u064A\u0629", "\u0627\u0644\u0623\u062D\u0645\u0631"], difficulty: "\u062E\u0628\u064A\u0631" }
  ],
  objects_tools: [
    { word: "\u0627\u0644\u0645\u0643\u0648\u0627\u0629", forbiddenWords: ["\u0627\u0644\u0645\u0644\u0627\u0628\u0633", "\u0627\u0644\u062D\u0631\u0627\u0631\u0629", "\u0627\u0644\u0628\u062E\u0627\u0631", "\u0627\u0644\u062A\u062C\u0627\u0639\u064A\u062F"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0645\u0642\u0635", forbiddenWords: ["\u0627\u0644\u0642\u0635", "\u0627\u0644\u0648\u0631\u0642", "\u0634\u0641\u0631\u062A\u064A\u0646", "\u0627\u0644\u062D\u0644\u0627\u0642\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0628\u0648\u0635\u0644\u0629", forbiddenWords: ["\u0627\u0644\u0634\u0645\u0627\u0644", "\u0627\u0644\u0627\u062A\u062C\u0627\u0647\u0627\u062A", "\u0627\u0644\u0625\u0628\u0631\u0629", "\u0627\u0644\u062E\u0631\u064A\u0637\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0645\u0638\u0644\u0629 (\u0627\u0644\u0634\u0645\u0633\u064A\u0629)", forbiddenWords: ["\u0627\u0644\u0645\u0637\u0631", "\u0627\u0644\u0634\u0645\u0633", "\u062A\u0641\u062A\u062D", "\u0627\u0644\u0645\u0627\u0621"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0645\u062C\u0647\u0631 (\u0627\u0644\u0645\u064A\u0643\u0631\u0648\u0633\u0643\u0648\u0628)", forbiddenWords: ["\u0627\u0644\u062A\u0643\u0628\u064A\u0631", "\u0627\u0644\u0645\u062E\u062A\u0628\u0631", "\u0627\u0644\u062E\u0644\u0627\u064A\u0627", "\u0627\u0644\u0635\u063A\u064A\u0631\u0629"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u0633\u0627\u0639\u0629 \u0627\u0644\u0631\u0645\u0644\u064A\u0629", forbiddenWords: ["\u0627\u0644\u0648\u0642\u062A", "\u0627\u0644\u0632\u062C\u0627\u062C", "\u0627\u0644\u0631\u0645\u0644", "\u062A\u0642\u0644\u0628\u0647\u0627"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0633\u0645\u0627\u0639\u0629 \u0627\u0644\u0637\u0628\u064A\u0628", forbiddenWords: ["\u0627\u0644\u0642\u0644\u0628", "\u0627\u0644\u062F\u0643\u062A\u0648\u0631", "\u0627\u0644\u0646\u0628\u0636", "\u0627\u0644\u0635\u062F\u0631"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0645\u0641\u062A\u0627\u062D \u0627\u0644\u0631\u0628\u0637", forbiddenWords: ["\u0627\u0644\u0645\u0633\u0645\u0627\u0631", "\u0627\u0644\u0635\u0627\u0645\u0648\u0644\u0629", "\u0627\u0644\u0648\u0631\u0634\u0629", "\u0627\u0644\u062A\u0635\u0644\u064A\u062D"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0627\u0644\u0645\u0646\u0638\u0627\u0631 \u0627\u0644\u0641\u0644\u0643\u064A (\u0627\u0644\u062A\u0644\u0633\u0643\u0648\u0628)", forbiddenWords: ["\u0627\u0644\u0646\u062C\u0648\u0645", "\u0627\u0644\u0643\u0648\u0627\u0643\u0628", "\u0627\u0644\u0641\u0636\u0627\u0621", "\u0627\u0644\u0642\u0645\u0631"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0637\u0641\u0627\u064A\u0629 \u0627\u0644\u062D\u0631\u064A\u0642", forbiddenWords: ["\u0627\u0644\u0646\u0627\u0631", "\u0627\u0644\u062F\u062E\u0627\u0646", "\u062D\u0645\u0631\u0627\u0621", "\u0627\u0644\u0637\u0648\u0627\u0631\u0626"], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u0627\u0644\u0645\u064A\u0632\u0627\u0646 \u0630\u0648 \u0627\u0644\u0643\u0641\u062A\u064A\u0646", forbiddenWords: ["\u0627\u0644\u0648\u0632\u0646", "\u0627\u0644\u0639\u062F\u0644", "\u0627\u0644\u0630\u0647\u0628", "\u0627\u0644\u062A\u0633\u0627\u0648\u064A"], difficulty: "\u062E\u0628\u064A\u0631" }
  ],
  sports_games: [
    { word: "\u0627\u0644\u0634\u0637\u0631\u0646\u062C", forbiddenWords: ["\u0627\u0644\u0645\u0644\u0643", "\u0627\u0644\u0648\u0632\u064A\u0631", "\u0627\u0644\u0631\u0642\u0639\u0629", "\u0643\u0634 \u0645\u0644\u0643"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0628\u0627\u062F\u0644", forbiddenWords: ["\u0627\u0644\u0645\u0636\u0631\u0628", "\u0627\u0644\u0632\u062C\u0627\u062C", "\u0627\u0644\u062A\u0646\u0633", "\u0643\u0631\u0629 \u0635\u0641\u0631\u0627\u0621"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0633\u0628\u0627\u062D\u0629", forbiddenWords: ["\u0627\u0644\u0645\u0627\u0621", "\u0627\u0644\u0645\u0633\u0628\u062D", "\u0627\u0644\u0637\u0641\u0648", "\u0627\u0644\u0623\u0648\u0644\u0645\u0628\u064A\u0627\u062F"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0641\u0648\u0631\u0645\u0648\u0644\u0627 1", forbiddenWords: ["\u0633\u0628\u0627\u0642 \u0633\u064A\u0627\u0631\u0627\u062A", "\u0627\u0644\u062D\u0644\u0628\u0629", "\u0641\u064A\u0631\u0633\u062A\u0627\u0628\u0646", "\u062C\u062F\u0629"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u0628\u0644\u0648\u062A", forbiddenWords: ["\u0648\u0631\u0642", "\u0635\u0646", "\u062D\u0643\u0645", "\u0627\u0644\u0642\u0647\u0648\u0629"], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0643\u0631\u0629 \u0627\u0644\u0633\u0644\u0629", forbiddenWords: ["NBA", "\u0627\u0644\u0631\u0645\u064A\u0629", "\u0627\u0644\u0628\u0631\u062A\u0642\u0627\u0644\u064A\u0629", "\u0627\u0644\u062D\u0644\u0642\u0629"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u062C\u0648\u062F\u0648", forbiddenWords: ["\u0642\u062A\u0627\u0644", "\u0627\u0644\u064A\u0627\u0628\u0627\u0646", "\u062D\u0632\u0627\u0645 \u0623\u0633\u0648\u062F", "\u0637\u0631\u062D"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0627\u0644\u0631\u0645\u0627\u064A\u0629 \u0628\u0627\u0644\u0633\u0647\u0645", forbiddenWords: ["\u0627\u0644\u0642\u0648\u0633", "\u0627\u0644\u0647\u062F\u0641", "\u0627\u0644\u0633\u0647\u0645", "\u0627\u0644\u062A\u0631\u0643\u064A\u0632"], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0627\u0644\u0642\u0641\u0632 \u0628\u0627\u0644\u0632\u0627\u0646\u0629", forbiddenWords: ["\u0627\u0644\u0639\u0635\u0627", "\u0627\u0644\u0623\u0648\u0644\u0645\u0628\u064A\u0627\u062F", "\u0627\u0644\u0627\u0631\u062A\u0641\u0627\u0639", "\u0627\u0644\u062D\u0627\u062C\u0632"], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u0627\u0644\u0628\u0644\u064A\u0627\u0631\u062F\u0648", forbiddenWords: ["\u0627\u0644\u0639\u0635\u0627", "\u0627\u0644\u0643\u0631\u0627\u062A", "\u0627\u0644\u0637\u0627\u0648\u0644\u0629 \u0627\u0644\u062E\u0636\u0631\u0627\u0621", "\u0627\u0644\u062D\u0641\u0631\u0629"], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0633\u0628\u0627\u0642 \u0627\u0644\u062A\u062A\u0627\u0628\u0639", forbiddenWords: ["\u0627\u0644\u062C\u0631\u064A", "\u0627\u0644\u0639\u0635\u0627", "\u0623\u0631\u0628\u0639\u0629 \u0644\u0627\u0639\u0628\u064A\u0646", "\u0627\u0644\u0645\u0636\u0645\u0627\u0631"], difficulty: "\u062E\u0628\u064A\u0631" }
  ],
  inventions_science: [
    { word: "\u0627\u0644\u0645\u0635\u0628\u0627\u062D \u0627\u0644\u0643\u0647\u0631\u0628\u0627\u0626\u064A", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0637\u0627\u0626\u0631\u0629", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u0625\u0646\u062A\u0631\u0646\u062A", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
    { word: "\u0627\u0644\u063A\u0648\u0627\u0635\u0629", forbiddenWords: [], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0627\u0644\u0645\u0637\u0628\u0639\u0629", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u0623\u0634\u0639\u0629 \u0627\u0644\u0633\u064A\u0646\u064A\u0629 (X-Ray)", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u0630\u0643\u0627\u0621 \u0627\u0644\u0627\u0635\u0637\u0646\u0627\u0639\u064A", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
    { word: "\u0627\u0644\u062F\u064A\u0646\u0627\u0645\u064A\u062A", forbiddenWords: [], difficulty: "\u0635\u0639\u0628" },
    { word: "\u0627\u0644\u0642\u0637\u0627\u0631 \u0627\u0644\u0628\u062E\u0627\u0631\u064A", forbiddenWords: [], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
    { word: "\u0627\u0644\u0635\u0627\u0631\u0648\u062E \u0627\u0644\u0641\u0636\u0627\u0626\u064A", forbiddenWords: [], difficulty: "\u062E\u0628\u064A\u0631" },
    { word: "\u0627\u0644\u062A\u0637\u0639\u064A\u0645 (\u0627\u0644\u0644\u0642\u0627\u062D)", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" }
  ]
};
var CUSTOM_SUBCATEGORY_STARTER_SEEDS = [
  {
    contentType: "sub-1796152029144-1tsh",
    subcategoryId: "sub-1796152029144-1tsh",
    subcategoryName: "\u0648\u0644\u0627 \u0643\u0644\u0645\u0629 \u0645\u0647\u0646 \u0648\u0648\u0638\u0627\u0626\u0641",
    items: [
      { word: "\u0637\u0628\u064A\u0628", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
      { word: "\u0637\u0628\u0627\u062E", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
      { word: "\u062D\u0644\u0627\u0642", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
      { word: "\u0631\u062C\u0644 \u0625\u0637\u0641\u0627\u0621", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
      { word: "\u0637\u064A\u0627\u0631", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
      { word: "\u0645\u0647\u0646\u062F\u0633 \u0645\u0639\u0645\u0627\u0631\u064A", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
      { word: "\u0645\u0635\u0648\u0631 \u0641\u0648\u062A\u0648\u063A\u0631\u0627\u0641\u064A", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
      { word: "\u0631\u0627\u0626\u062F \u0641\u0636\u0627\u0621", forbiddenWords: [], difficulty: "\u0635\u0639\u0628" },
      { word: "\u0642\u0628\u0637\u0627\u0646 \u0633\u0641\u064A\u0646\u0629", forbiddenWords: [], difficulty: "\u0635\u0639\u0628" },
      { word: "\u062C\u0631\u0627\u062D \u0639\u0638\u0627\u0645", forbiddenWords: [], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
      { word: "\u0645\u062E\u0631\u062C \u0633\u064A\u0646\u0645\u0627\u0626\u064A", forbiddenWords: [], difficulty: "\u062E\u0628\u064A\u0631" }
    ]
  },
  {
    contentType: "sub-1796152101272-r50z",
    subcategoryId: "sub-1796152101272-r50z",
    subcategoryName: "\u0648\u0644\u0627 \u0643\u0644\u0645\u0629 \u0627\u0645\u062B\u0627\u0644 \u0648\u0627\u0644\u063A\u0627\u0632",
    items: [
      { word: "\u0627\u0644\u0648\u0642\u062A \u0643\u0627\u0644\u0633\u064A\u0641", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
      { word: "\u0627\u0644\u0635\u062F\u064A\u0642 \u0648\u0642\u062A \u0627\u0644\u0636\u064A\u0642", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
      { word: "\u0627\u0644\u0642\u0631\u062F \u0641\u064A \u0639\u064A\u0646 \u0623\u0645\u0647 \u063A\u0632\u0627\u0644", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
      { word: "\u0645\u0646 \u062C\u062F \u0648\u062C\u062F", forbiddenWords: [], difficulty: "\u0633\u0647\u0644" },
      { word: "\u0627\u0644\u0639\u0642\u0644 \u0627\u0644\u0633\u0644\u064A\u0645 \u0641\u064A \u0627\u0644\u062C\u0633\u0645 \u0627\u0644\u0633\u0644\u064A\u0645", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
      { word: "\u0639\u0635\u0641\u0648\u0631 \u0641\u064A \u0627\u0644\u064A\u062F \u062E\u064A\u0631 \u0645\u0646 \u0639\u0634\u0631\u0629 \u0639\u0644\u0649 \u0627\u0644\u0634\u062C\u0631\u0629", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
      { word: "\u062A\u0623\u062A\u064A \u0627\u0644\u0631\u064A\u0627\u062D \u0628\u0645\u0627 \u0644\u0627 \u062A\u0634\u062A\u0647\u064A \u0627\u0644\u0633\u0641\u0646", forbiddenWords: [], difficulty: "\u0645\u062A\u0648\u0633\u0637" },
      { word: "\u0627\u0644\u0637\u064A\u0648\u0631 \u0639\u0644\u0649 \u0623\u0634\u0643\u0627\u0644\u0647\u0627 \u062A\u0642\u0639", forbiddenWords: [], difficulty: "\u0635\u0639\u0628" },
      { word: "\u0631\u0628 \u0635\u062F\u0641\u0629 \u062E\u064A\u0631 \u0645\u0646 \u0623\u0644\u0641 \u0645\u064A\u0639\u0627\u062F", forbiddenWords: [], difficulty: "\u0635\u0639\u0628" },
      { word: "\u0645\u0627 \u0643\u0644 \u0645\u0627 \u064A\u062A\u0645\u0646\u0649 \u0627\u0644\u0645\u0631\u0621 \u064A\u062F\u0631\u0643\u0647", forbiddenWords: [], difficulty: "\u0635\u0639\u0628 \u062C\u062F\u0627\u064B" },
      { word: "\u0625\u0630\u0627 \u0647\u0628\u062A \u0631\u064A\u0627\u062D\u0643 \u0641\u0627\u063A\u062A\u0646\u0645\u0647\u0627", forbiddenWords: [], difficulty: "\u062E\u0628\u064A\u0631" }
    ]
  }
];
var CUSTOM_STARTER_SEED_VERSION = "custom_user_subcategories_2026_v1";
var DATA_DIR = path2.resolve(process.cwd(), ".data");
var DB_FILE = path2.join(DATA_DIR, "wala-kalima-db.json");
var CHARADES_MECHANICS_VERSION = "charades_v1";
var CHARADES_SEED_UPGRADES = /* @__PURE__ */ new Set([
  "wk-seed-general_info-2",
  "wk-seed-general_info-3",
  "wk-seed-general_info-4",
  "wk-seed-general_info-7",
  "wk-seed-general_info-8",
  "wk-seed-general_info-9",
  "wk-seed-general_info-11",
  "wk-seed-inventions_science-4",
  "wk-seed-inventions_science-9",
  "wk-seed-inventions_science-10"
]);
function buildInitialWords() {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const entries = [];
  for (const ct of WALA_KALIMA_CONTENT_TYPES) {
    const tuples = SEED_WORDS_BY_TYPE[ct.id] || [];
    tuples.forEach((item, idx) => {
      entries.push({
        id: `wk-seed-${ct.id}-${idx + 1}`,
        word: item.word,
        forbiddenWords: [],
        contentType: ct.id,
        difficulty: item.difficulty,
        isActive: true,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    });
  }
  for (const group of CUSTOM_SUBCATEGORY_STARTER_SEEDS) {
    group.items.forEach((item, idx) => {
      entries.push({
        id: `wk-seed-${group.contentType}-${idx + 1}`,
        word: item.word,
        forbiddenWords: [],
        contentType: group.contentType,
        subcategoryId: group.subcategoryId,
        subcategoryName: group.subcategoryName,
        difficulty: item.difficulty,
        isActive: true,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    });
  }
  return entries;
}
function appendMissingCustomStarterSeeds(words, seededCustomGroups) {
  if (seededCustomGroups.includes(CUSTOM_STARTER_SEED_VERSION)) {
    return { words, seededCustomGroups, changed: false };
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const nextWords = [...words];
  const existingIds = new Set(nextWords.map((w) => w.id));
  for (const group of CUSTOM_SUBCATEGORY_STARTER_SEEDS) {
    group.items.forEach((item, idx) => {
      const id = `wk-seed-${group.contentType}-${idx + 1}`;
      if (!existingIds.has(id)) {
        existingIds.add(id);
        nextWords.push({
          id,
          word: item.word,
          forbiddenWords: [],
          contentType: group.contentType,
          subcategoryId: group.subcategoryId,
          subcategoryName: group.subcategoryName,
          difficulty: item.difficulty,
          isActive: true,
          createdAt: nowIso,
          updatedAt: nowIso
        });
      }
    });
  }
  return {
    words: nextWords,
    seededCustomGroups: [...seededCustomGroups, CUSTOM_STARTER_SEED_VERSION],
    changed: true
  };
}
function sanitizeSettings(raw) {
  const disabledContentTypes = Array.isArray(raw?.disabledContentTypes) ? Array.from(
    new Set(
      raw.disabledContentTypes.map((id) => String(id || "").trim()).filter((id) => isValidContentTypeKey(id))
    )
  ) : [];
  const disabledSet = new Set(disabledContentTypes);
  const rawEnabled = Array.isArray(raw?.enabledContentTypes) ? Array.from(
    new Set(
      raw.enabledContentTypes.map((id) => String(id || "").trim()).filter((id) => isValidContentTypeKey(id) && !disabledSet.has(id))
    )
  ) : DEFAULT_WALA_KALIMA_SETTINGS.enabledContentTypes.filter((id) => !disabledSet.has(id));
  const timerSeconds = Math.max(
    15,
    Math.min(300, Math.round(Number(raw?.timerSeconds) || DEFAULT_WALA_KALIMA_SETTINGS.timerSeconds))
  );
  const maxSkips = Math.max(
    0,
    Math.min(
      10,
      Math.round(
        raw?.maxSkips !== void 0 && raw?.maxSkips !== null ? Number(raw.maxSkips) : DEFAULT_WALA_KALIMA_SETTINGS.maxSkips
      )
    )
  );
  const wordsPerRound = Math.max(1, maxSkips + 1);
  const pointsPerCorrectWord = Math.max(
    10,
    Math.min(1e3, Math.round(Number(raw?.pointsPerCorrectWord) || DEFAULT_WALA_KALIMA_SETTINGS.pointsPerCorrectWord))
  );
  return {
    enabled: raw?.enabled !== void 0 ? Boolean(raw.enabled) : true,
    timerSeconds,
    maxSkips,
    wordsPerRound,
    pointsPerCorrectWord,
    enabledContentTypes: rawEnabled.length > 0 ? rawEnabled : DEFAULT_WALA_KALIMA_SETTINGS.enabledContentTypes,
    disabledContentTypes,
    updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : (/* @__PURE__ */ new Date()).toISOString()
  };
}
function loadDatabase() {
  try {
    if (fs2.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs2.readFileSync(DB_FILE, "utf8"));
      if (parsed && Array.isArray(parsed.words) && parsed.words.length > 0) {
        const prevSeededGroups = Array.isArray(parsed.seededCustomGroups) ? parsed.seededCustomGroups.map(String) : [];
        if (parsed.mechanicsVersion !== CHARADES_MECHANICS_VERSION) {
          const seedMap = new Map(
            buildInitialWords().map((w) => [w.id, w])
          );
          const upgradedWords = parsed.words.map(
            (existing) => {
              if (CHARADES_SEED_UPGRADES.has(existing.id)) {
                const replacement = seedMap.get(existing.id);
                if (replacement) {
                  return {
                    ...replacement,
                    isActive: existing.isActive,
                    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
                  };
                }
              }
              return {
                ...existing,
                forbiddenWords: []
              };
            }
          );
          const existingIds = new Set(upgradedWords.map((w) => w.id));
          for (const seedWord of seedMap.values()) {
            if (!existingIds.has(seedWord.id)) {
              upgradedWords.push(seedWord);
            }
          }
          const prevTimer = parsed.settings?.timerSeconds;
          const migrated = {
            mechanicsVersion: CHARADES_MECHANICS_VERSION,
            seededCustomGroups: Array.from(
              /* @__PURE__ */ new Set([...prevSeededGroups, CUSTOM_STARTER_SEED_VERSION])
            ),
            settings: sanitizeSettings({
              ...parsed.settings,
              timerSeconds: !prevTimer || prevTimer === 60 ? 45 : prevTimer,
              maxSkips: typeof parsed.settings?.maxSkips === "number" ? parsed.settings.maxSkips : DEFAULT_WALA_KALIMA_SETTINGS.maxSkips,
              updatedAt: (/* @__PURE__ */ new Date()).toISOString()
            }),
            words: upgradedWords
          };
          saveDatabase(migrated);
          return migrated;
        }
        const customSeeded = appendMissingCustomStarterSeeds(parsed.words, prevSeededGroups);
        const loaded = {
          mechanicsVersion: CHARADES_MECHANICS_VERSION,
          seededCustomGroups: customSeeded.seededCustomGroups,
          settings: sanitizeSettings(parsed.settings),
          words: customSeeded.words
        };
        if (customSeeded.changed) {
          saveDatabase(loaded);
        }
        return loaded;
      }
    }
  } catch (err) {
    console.warn("[NIZAL WalaKalima] Could not read persisted DB, regenerating defaults:", err);
  }
  const initial = {
    mechanicsVersion: CHARADES_MECHANICS_VERSION,
    seededCustomGroups: [CUSTOM_STARTER_SEED_VERSION],
    settings: { ...DEFAULT_WALA_KALIMA_SETTINGS, updatedAt: (/* @__PURE__ */ new Date()).toISOString() },
    words: buildInitialWords()
  };
  saveDatabase(initial);
  return initial;
}
function saveDatabase(dbData) {
  try {
    if (!fs2.existsSync(DATA_DIR)) {
      fs2.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${DB_FILE}.tmp`;
    fs2.writeFileSync(tmpFile, JSON.stringify(dbData, null, 2), "utf8");
    fs2.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.error("[NIZAL WalaKalima] Failed to persist DB:", err);
  }
}
var store = loadDatabase();
var activeSessions = /* @__PURE__ */ new Map();
var matchUsedWordIds = /* @__PURE__ */ new Map();
function getRemainingSeconds(session) {
  if (session.status === "waiting_scan") {
    return session.timerSeconds;
  }
  if (session.status !== "active" || !session.expiresAt) {
    return 0;
  }
  return Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1e3));
}
function getSessionRemainingSkips(session) {
  const skipsBySetting = Math.max(0, session.maxSkips - session.skippedCount);
  const skipsByPool = Math.max(0, session.words.length - 1 - session.currentIndex);
  return Math.max(0, Math.min(skipsBySetting, skipsByPool));
}
function toPublicStatus(session) {
  const now = Date.now();
  return {
    sessionId: session.sessionId,
    matchId: session.matchId,
    tileKey: session.tileKey,
    teamId: session.teamId,
    teamName: session.teamName,
    playerName: session.playerName,
    contentType: session.contentType,
    contentTypeLabel: session.contentTypeLabel,
    status: session.status,
    timerSeconds: session.timerSeconds,
    remainingSeconds: getRemainingSeconds(session),
    serverNow: now,
    startedAt: session.startedAt,
    expiresAt: session.expiresAt,
    totalWords: session.words.length,
    currentIndex: Math.min(session.currentIndex, session.words.length),
    correctCount: session.correctCount,
    skippedCount: session.skippedCount,
    maxSkips: session.maxSkips,
    remainingSkips: getSessionRemainingSkips(session),
    pointsPerCorrectWord: session.pointsPerCorrectWord,
    earnedPoints: session.correctCount * session.pointsPerCorrectWord,
    endReason: session.endReason
  };
}
function toPlayerSessionState(session, playerToken) {
  const now = Date.now();
  const activeEntry = session.status === "active" && session.currentIndex < session.words.length ? session.words[session.currentIndex] : null;
  return {
    sessionId: session.sessionId,
    playerToken,
    matchId: session.matchId,
    teamId: session.teamId,
    teamName: session.teamName,
    playerName: session.playerName,
    contentType: session.contentType,
    contentTypeLabel: session.contentTypeLabel,
    status: session.status,
    timerSeconds: session.timerSeconds,
    remainingSeconds: getRemainingSeconds(session),
    serverNow: now,
    startedAt: session.startedAt,
    expiresAt: session.expiresAt,
    totalWords: session.words.length,
    currentIndex: Math.min(session.currentIndex, session.words.length),
    correctCount: session.correctCount,
    skippedCount: session.skippedCount,
    maxSkips: session.maxSkips,
    remainingSkips: getSessionRemainingSkips(session),
    pointsPerCorrectWord: session.pointsPerCorrectWord,
    earnedPoints: session.correctCount * session.pointsPerCorrectWord,
    endReason: session.endReason,
    activeWord: activeEntry ? {
      word: activeEntry.word,
      contentType: activeEntry.contentType,
      contentTypeLabel: session.contentTypeLabel,
      difficulty: activeEntry.difficulty,
      points: session.pointsPerCorrectWord
    } : null
  };
}
function broadcastToAllStreams(session) {
  const hostPayload = `data: ${JSON.stringify(toPublicStatus(session))}

`;
  for (const res of session.sseClients) {
    try {
      res.write(hostPayload);
    } catch {
      session.sseClients.delete(res);
    }
  }
  if (session.playerSseClients.size > 0) {
    const playerPayload = `data: ${JSON.stringify(toPlayerSessionState(session, ""))}

`;
    for (const res of session.playerSseClients) {
      try {
        res.write(playerPayload);
      } catch {
        session.playerSseClients.delete(res);
      }
    }
  }
}
function finalizeSession(session, finalStatus, endReason) {
  if (session.status === "finished" || session.status === "expired" || session.status === "cancelled") {
    return;
  }
  if (session.timeoutHandle) {
    clearTimeout(session.timeoutHandle);
    session.timeoutHandle = null;
  }
  session.status = finalStatus;
  session.endReason = endReason;
  session.qrSecret = "";
  session.claimedPlayerToken = null;
  broadcastToAllStreams(session);
}
function enforceDeadlineIfExpired(session) {
  if (session.status === "active" && session.expiresAt && Date.now() >= session.expiresAt) {
    finalizeSession(session, "finished", "time_up");
    return;
  }
  if (session.status === "waiting_scan" && Date.now() - session.createdAt > 20 * 60 * 1e3) {
    finalizeSession(session, "expired", "time_up");
  }
}
setInterval(() => {
  const now = Date.now();
  for (const [sid, session] of activeSessions.entries()) {
    enforceDeadlineIfExpired(session);
    if ((session.status === "finished" || session.status === "expired" || session.status === "cancelled") && now - session.createdAt > 2 * 60 * 60 * 1e3) {
      for (const client of session.sseClients) {
        try {
          client.end();
        } catch {
        }
      }
      for (const client of session.playerSseClients) {
        try {
          client.end();
        } catch {
        }
      }
      session.sseClients.clear();
      session.playerSseClients.clear();
      activeSessions.delete(sid);
    }
  }
  for (const [mId, record] of matchUsedWordIds.entries()) {
    if (now - record.updatedAt > 6 * 60 * 60 * 1e3) {
      matchUsedWordIds.delete(mId);
    }
  }
}, 3e4).unref();
function getPublicWalaKalimaConfig() {
  return { ...store.settings };
}

// src/data/categoriesAndSeed.ts
var MAIN_CATEGORIES = [
  {
    id: "main-general",
    name: "\u0639\u0627\u0645",
    tagline: "\u0645\u0639\u0644\u0648\u0645\u0627\u062A \u0639\u0627\u0645\u0629\u060C \u0639\u0644\u0648\u0645\u060C \u062A\u0642\u0646\u064A\u0629\u060C \u0633\u064A\u0627\u0631\u0627\u062A\u060C \u0648\u0644\u063A\u0629 \u0648\u0623\u062F\u0628",
    description: "\u062A\u0634\u0643\u064A\u0644\u0629 \u0648\u0627\u0633\u0639\u0629 \u0645\u0646 \u0627\u0644\u0641\u0626\u0627\u062A \u0627\u0644\u0645\u0639\u0631\u0641\u064A\u0629 \u0627\u0644\u064A\u0648\u0645\u064A\u0629\u060C \u0627\u0644\u0639\u0644\u0648\u0645\u060C \u0627\u0644\u062A\u0642\u0646\u064A\u0629\u060C \u0648\u0631\u0648\u0627\u0626\u0639 \u0627\u0644\u0644\u063A\u0629 \u0627\u0644\u0639\u0631\u0628\u064A\u0629.",
    accentColor: "#14543D",
    bgTint: "#EAF2EE",
    borderTint: "#C5DDD1",
    imageUrl: "",
    sortOrder: 1,
    isActive: true,
    iconName: "compass"
  },
  {
    id: "main-football",
    name: "\u0643\u0631\u0629 \u0642\u062F\u0645",
    tagline: "\u0627\u0644\u062F\u0648\u0631\u064A \u0627\u0644\u0633\u0639\u0648\u062F\u064A\u060C \u0643\u0623\u0633 \u0627\u0644\u0639\u0627\u0644\u0645\u060C \u0648\u062F\u0648\u0631\u064A \u0623\u0628\u0637\u0627\u0644 \u0623\u0648\u0631\u0648\u0628\u0627",
    description: "\u062A\u062D\u062F\u064A\u0627\u062A \u0643\u0631\u0648\u064A\u0629 \u0634\u0627\u0645\u0644\u0629 \u0644\u0639\u0634\u0627\u0642 \u0627\u0644\u0645\u0633\u062A\u062F\u064A\u0631\u0629 \u0645\u0646 \u0627\u0644\u0645\u0644\u0627\u0639\u0628 \u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0629 \u0625\u0644\u0649 \u0627\u0644\u0628\u0637\u0648\u0644\u0627\u062A \u0627\u0644\u0639\u0627\u0644\u0645\u064A\u0629.",
    accentColor: "#D9602B",
    bgTint: "#FDF0EA",
    borderTint: "#F5D0BE",
    imageUrl: "",
    sortOrder: 2,
    isActive: true,
    iconName: "football"
  },
  {
    id: "main-sports",
    name: "\u0631\u064A\u0627\u0636\u0627\u062A",
    tagline: "\u0627\u0644\u0623\u0648\u0644\u0645\u0628\u064A\u0627\u062F\u060C \u0643\u0631\u0629 \u0627\u0644\u0633\u0644\u0629\u060C \u0627\u0644\u062A\u0646\u0633\u060C \u0648\u0633\u0628\u0627\u0642\u0627\u062A \u0627\u0644\u0633\u0631\u0639\u0629",
    description: "\u0645\u0646\u0627\u0641\u0633\u0627\u062A \u0641\u064A \u0645\u062E\u062A\u0644\u0641 \u0627\u0644\u0623\u0644\u0639\u0627\u0628 \u0627\u0644\u0631\u064A\u0627\u0636\u064A\u0629 \u0627\u0644\u0641\u0631\u062F\u064A\u0629 \u0648\u0627\u0644\u062C\u0645\u0627\u0639\u064A\u0629\u060C \u0627\u0644\u0641\u0648\u0631\u0645\u0648\u0644\u0627 1\u060C \u0648\u0627\u0644\u0623\u0631\u0642\u0627\u0645 \u0627\u0644\u0642\u064A\u0627\u0633\u064A\u0629.",
    accentColor: "#2B5B6C",
    bgTint: "#EBF2F5",
    borderTint: "#C6DCE5",
    imageUrl: "",
    sortOrder: 3,
    isActive: true,
    iconName: "trophy"
  },
  {
    id: "main-religion",
    name: "\u0627\u0644\u062F\u064A\u0646",
    tagline: "\u0627\u0644\u0642\u0631\u0622\u0646 \u0627\u0644\u0643\u0631\u064A\u0645\u060C \u0627\u0644\u0633\u064A\u0631\u0629 \u0627\u0644\u0646\u0628\u0648\u064A\u0629\u060C \u0648\u0642\u0635\u0635 \u0627\u0644\u0623\u0646\u0628\u064A\u0627\u0621 \u0648\u0627\u0644\u0635\u062D\u0627\u0628\u0629",
    description: "\u0623\u0633\u0626\u0644\u0629 \u0645\u0648\u062B\u0642\u0629 \u0641\u064A \u0639\u0644\u0648\u0645 \u0627\u0644\u0642\u0631\u0622\u0646 \u0627\u0644\u0643\u0631\u064A\u0645\u060C \u0627\u0644\u0633\u064A\u0631\u0629 \u0627\u0644\u0646\u0628\u0648\u064A\u0629 \u0627\u0644\u0639\u0637\u0631\u0629\u060C \u0648\u0627\u0644\u0641\u0642\u0647 \u0627\u0644\u0625\u0633\u0644\u0627\u0645\u064A.",
    accentColor: "#1F634A",
    bgTint: "#EBF4F0",
    borderTint: "#C4DFD3",
    imageUrl: "",
    sortOrder: 4,
    isActive: true,
    iconName: "moon"
  },
  {
    id: "main-geo-history",
    name: "\u062C\u063A\u0631\u0627\u0641\u064A\u0627 \u0648\u062A\u0627\u0631\u064A\u062E",
    tagline: "\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0645\u0645\u0644\u0643\u0629\u060C \u0627\u0644\u0639\u0648\u0627\u0635\u0645\u060C \u0627\u0644\u062E\u0631\u0627\u0626\u0637\u060C \u0648\u0627\u0644\u062D\u0636\u0627\u0631\u0627\u062A",
    description: "\u0645\u062D\u0637\u0627\u062A \u062A\u0627\u0631\u064A\u062E\u064A\u0629 \u0645\u0641\u0635\u0644\u064A\u0629\u060C \u062F\u0648\u0644 \u0648\u0639\u0648\u0627\u0635\u0645 \u0627\u0644\u0639\u0627\u0644\u0645\u060C \u0648\u062A\u0636\u0627\u0631\u064A\u0633 \u0627\u0644\u0642\u0627\u0631\u0627\u062A \u0648\u0627\u0644\u0645\u062D\u064A\u0637\u0627\u062A.",
    accentColor: "#9C5A25",
    bgTint: "#FBF3EB",
    borderTint: "#EBD5BE",
    imageUrl: "",
    sortOrder: 5,
    isActive: true,
    iconName: "globe"
  },
  {
    id: "main-anime",
    name: "\u0623\u0646\u0645\u064A",
    tagline: "\u0648\u0646 \u0628\u064A\u0633\u060C \u0646\u0627\u0631\u0648\u062A\u0648\u060C \u0647\u062C\u0648\u0645 \u0627\u0644\u0639\u0645\u0627\u0644\u0642\u0629\u060C \u0648\u0631\u0648\u0627\u0626\u0639 \u0627\u0644\u0623\u0646\u0645\u064A",
    description: "\u0645\u064A\u062F\u0627\u0646 \u062E\u0627\u0635 \u0644\u062E\u0628\u0631\u0627\u0621 \u0627\u0644\u0623\u0646\u0645\u064A \u0648\u0627\u0644\u0645\u0627\u0646\u063A\u0627\u060C \u0627\u0644\u0642\u062A\u0627\u0644\u0627\u062A \u0627\u0644\u0623\u0633\u0637\u0648\u0631\u064A\u0629\u060C \u0648\u0623\u0634\u0647\u0631 \u0627\u0644\u0627\u0633\u062A\u0648\u062F\u064A\u0648\u0647\u0627\u062A \u0627\u0644\u064A\u0627\u0628\u0627\u0646\u064A\u0629.",
    accentColor: "#F07842",
    bgTint: "#FEF2EC",
    borderTint: "#F7D4C4",
    imageUrl: "",
    sortOrder: 6,
    isActive: true,
    iconName: "sparkles"
  },
  {
    id: "main-games",
    name: "\u0623\u0644\u0639\u0627\u0628",
    tagline: "\u0623\u0644\u0639\u0627\u0628 \u0627\u0644\u0641\u064A\u062F\u064A\u0648\u060C \u0628\u0644\u0627\u064A\u0633\u062A\u064A\u0634\u0646\u060C \u0641\u064A\u0641\u0627\u060C \u0648\u0623\u0644\u0639\u0627\u0628 \u0627\u0644\u062A\u062D\u062F\u064A",
    description: "\u0623\u0633\u0626\u0644\u0629 \u0639\u0646 \u0623\u0634\u0647\u0631 \u0633\u0644\u0627\u0633\u0644 \u0623\u0644\u0639\u0627\u0628 \u0627\u0644\u0641\u064A\u062F\u064A\u0648 \u0627\u0644\u0643\u0644\u0627\u0633\u064A\u0643\u064A\u0629 \u0648\u0627\u0644\u062D\u062F\u064A\u062B\u0629\u060C \u0627\u0644\u0634\u062E\u0635\u064A\u0627\u062A\u060C \u0648\u0627\u0644\u0628\u0637\u0648\u0644\u0627\u062A \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A\u0629.",
    accentColor: "#14543D",
    bgTint: "#EAF2EE",
    borderTint: "#C5DDD1",
    imageUrl: "",
    sortOrder: 7,
    isActive: true,
    iconName: "gamepad"
  },
  {
    id: WALA_KALIMA_MAIN_CATEGORY_ID,
    name: WALA_KALIMA_MAIN_CATEGORY_NAME,
    tagline: "\u0644\u0639\u0628\u0629 \u0627\u0644\u062A\u0645\u062B\u064A\u0644 \u0627\u0644\u0635\u0627\u0645\u062A \u0627\u0644\u062A\u0641\u0627\u0639\u0644\u064A\u0629 \u0639\u0628\u0631 \u0645\u0633\u062D \u0631\u0645\u0632 QR \u0645\u0646 \u0627\u0644\u062C\u0648\u0627\u0644",
    description: "\u064A\u0645\u0633\u062D \u0623\u062D\u062F \u0623\u0639\u0636\u0627\u0621 \u0627\u0644\u0641\u0631\u064A\u0642 \u0631\u0645\u0632 QR \u0628\u062C\u0648\u0627\u0644\u0647 \u0644\u062A\u0638\u0647\u0631 \u0644\u0647 \u0627\u0644\u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631\u064A\u0629 \u0648\u062D\u062F\u0647\u060C \u0648\u064A\u0645\u062B\u0644\u0647\u0627 \u0628\u0627\u0644\u062D\u0631\u0643\u0627\u062A \u0648\u0627\u0644\u0625\u0634\u0627\u0631\u0627\u062A \u0648\u062A\u0639\u0628\u064A\u0631\u0627\u062A \u0627\u0644\u0648\u062C\u0647 \u062F\u0648\u0646 \u0643\u0644\u0627\u0645 \u062E\u0644\u0627\u0644 45 \u062B\u0627\u0646\u064A\u0629!",
    accentColor: "#F07842",
    bgTint: "#FEF2EC",
    borderTint: "#F7D4C4",
    imageUrl: "",
    sortOrder: 8,
    isActive: true,
    isComingSoon: false,
    iconName: "sparkles"
  }
];
var DEFAULT_SUBCATEGORIES = [
  // 1. عام
  {
    id: "sub-general-info",
    name: "\u0645\u0639\u0644\u0648\u0645\u0627\u062A \u0639\u0627\u0645\u0629",
    mainCategoryId: "main-general",
    mainCategory: "\u0639\u0627\u0645",
    description: "\u062B\u0642\u0627\u0641\u0629 \u0639\u0627\u0645\u0629 \u0648\u0645\u0639\u0644\u0648\u0645\u0627\u062A \u0645\u062A\u0646\u0648\u0639\u0629 \u0645\u0646 \u0627\u0644\u062D\u064A\u0627\u0629 \u0627\u0644\u064A\u0648\u0645\u064A\u0629 \u0648\u0627\u0644\u0639\u0627\u0644\u0645.",
    sortOrder: 1,
    isActive: true
  },
  {
    id: "sub-science",
    name: "\u0639\u0644\u0648\u0645",
    mainCategoryId: "main-general",
    mainCategory: "\u0639\u0627\u0645",
    description: "\u0627\u0644\u0641\u064A\u0632\u064A\u0627\u0621\u060C \u0627\u0644\u0643\u064A\u0645\u064A\u0627\u0621\u060C \u0627\u0644\u0641\u0636\u0627\u0621\u060C \u0648\u062C\u0633\u0645 \u0627\u0644\u0625\u0646\u0633\u0627\u0646.",
    sortOrder: 2,
    isActive: true
  },
  {
    id: "sub-tech",
    name: "\u062A\u0642\u0646\u064A\u0629",
    mainCategoryId: "main-general",
    mainCategory: "\u0639\u0627\u0645",
    description: "\u0627\u0644\u0628\u0631\u0645\u062C\u0629\u060C \u0627\u0644\u062D\u0627\u0633\u0628 \u0627\u0644\u0622\u0644\u064A\u060C \u0627\u0644\u0625\u0646\u062A\u0631\u0646\u062A\u060C \u0648\u0627\u0644\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u0630\u0643\u064A\u0629.",
    sortOrder: 3,
    isActive: true
  },
  {
    id: "sub-arabic",
    name: "\u0644\u063A\u0629 \u0648\u0623\u062F\u0628",
    mainCategoryId: "main-general",
    mainCategory: "\u0639\u0627\u0645",
    description: "\u0627\u0644\u0634\u0639\u0631 \u0627\u0644\u0639\u0631\u0628\u064A\u060C \u0627\u0644\u0645\u0639\u0627\u0646\u064A\u060C \u0627\u0644\u0645\u0639\u0627\u062C\u0645\u060C \u0648\u0627\u0644\u0623\u0645\u062B\u0627\u0644 \u0627\u0644\u0623\u0635\u064A\u0644\u0629.",
    sortOrder: 4,
    isActive: true
  },
  {
    id: "sub-saudi-culture",
    name: "\u062B\u0642\u0627\u0641\u0629 \u0633\u0639\u0648\u062F\u064A\u0629 \u0648\u062E\u0644\u064A\u062C\u064A\u0629",
    mainCategoryId: "main-general",
    mainCategory: "\u0639\u0627\u0645",
    description: "\u0627\u0644\u062A\u0631\u0627\u062B \u0627\u0644\u0633\u0639\u0648\u062F\u064A\u060C \u0627\u0644\u0644\u0647\u062C\u0627\u062A\u060C \u0627\u0644\u0639\u0627\u062F\u0627\u062A\u060C \u0648\u0627\u0644\u0645\u0639\u0627\u0644\u0645 \u0627\u0644\u0648\u0637\u0646\u064A\u0629.",
    sortOrder: 5,
    isActive: true
  },
  {
    id: "sub-cars",
    name: "\u0633\u064A\u0627\u0631\u0627\u062A",
    mainCategoryId: "main-general",
    mainCategory: "\u0639\u0627\u0645",
    description: "\u0634\u0631\u0643\u0627\u062A \u0627\u0644\u0633\u064A\u0627\u0631\u0627\u062A\u060C \u0627\u0644\u0645\u062D\u0631\u0643\u0627\u062A\u060C \u0627\u0644\u0637\u0631\u0627\u0632\u0627\u062A \u0627\u0644\u0634\u0647\u064A\u0631\u0629\u060C \u0648\u0639\u0627\u0644\u0645 \u0627\u0644\u0633\u0631\u0639\u0629.",
    sortOrder: 6,
    isActive: true
  },
  // 2. كرة قدم
  {
    id: "sub-football-general",
    name: "\u0631\u064A\u0627\u0636\u0629 \u0648\u0643\u0631\u0629 \u0642\u062F\u0645",
    mainCategoryId: "main-football",
    mainCategory: "\u0643\u0631\u0629 \u0642\u062F\u0645",
    description: "\u0623\u0633\u0626\u0644\u0629 \u0643\u0631\u0648\u064A\u0629 \u0634\u0627\u0645\u0644\u0629 \u0641\u064A \u0627\u0644\u0628\u0637\u0648\u0644\u0627\u062A \u0627\u0644\u0642\u0627\u0631\u064A\u0629 \u0648\u0627\u0644\u0639\u0627\u0644\u0645\u064A\u0629.",
    sortOrder: 1,
    isActive: true
  },
  {
    id: "sub-saudi-league",
    name: "\u0627\u0644\u062F\u0648\u0631\u064A \u0627\u0644\u0633\u0639\u0648\u062F\u064A \u0648\u0627\u0644\u0645\u0646\u062A\u062E\u0628",
    mainCategoryId: "main-football",
    mainCategory: "\u0643\u0631\u0629 \u0642\u062F\u0645",
    description: "\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0623\u062E\u0636\u0631 \u0627\u0644\u0633\u0639\u0648\u062F\u064A \u0648\u0623\u0646\u062F\u064A\u0629 \u062F\u0648\u0631\u064A \u0631\u0648\u0634\u0646 \u0644\u0644\u0645\u062D\u062A\u0631\u0641\u064A\u0646.",
    sortOrder: 2,
    isActive: true
  },
  {
    id: "sub-world-cup",
    name: "\u0643\u0623\u0633 \u0627\u0644\u0639\u0627\u0644\u0645",
    mainCategoryId: "main-football",
    mainCategory: "\u0643\u0631\u0629 \u0642\u062F\u0645",
    description: "\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0645\u0648\u0646\u062F\u064A\u0627\u0644\u060C \u0627\u0644\u0645\u0646\u062A\u062E\u0628\u0627\u062A \u0627\u0644\u0628\u0637\u0644\u0629\u060C \u0648\u0627\u0644\u0647\u062F\u0627\u0641\u0648\u0646 \u0627\u0644\u062A\u0627\u0631\u064A\u062E\u064A\u0648\u0646.",
    sortOrder: 3,
    isActive: true
  },
  {
    id: "sub-ucl",
    name: "\u062F\u0648\u0631\u064A \u0623\u0628\u0637\u0627\u0644 \u0623\u0648\u0631\u0648\u0628\u0627",
    mainCategoryId: "main-football",
    mainCategory: "\u0643\u0631\u0629 \u0642\u062F\u0645",
    description: "\u0623\u0639\u0631\u0642 \u0628\u0637\u0648\u0644\u0627\u062A \u0627\u0644\u0623\u0646\u062F\u064A\u0629 \u0627\u0644\u0623\u0648\u0631\u0648\u0628\u064A\u0629\u060C \u0627\u0644\u0646\u0647\u0627\u0626\u064A\u0627\u062A\u060C \u0648\u0627\u0644\u0623\u0633\u0627\u0637\u064A\u0631.",
    sortOrder: 4,
    isActive: true
  },
  {
    id: "sub-guess-player",
    name: "\u062E\u0645\u0646 \u0627\u0644\u0644\u0627\u0639\u0628",
    mainCategoryId: "main-football",
    mainCategory: "\u0643\u0631\u0629 \u0642\u062F\u0645",
    description: "\u062A\u0639\u0631\u0651\u0641 \u0639\u0644\u0649 \u0646\u062C\u0645 \u0643\u0631\u0629 \u0627\u0644\u0642\u062F\u0645 \u0645\u0646 \u0645\u0633\u064A\u0631\u062A\u0647 \u0648\u0623\u0646\u062F\u064A\u062A\u0647 \u0648\u0625\u0646\u062C\u0627\u0632\u0627\u062A\u0647.",
    sortOrder: 5,
    isActive: true
  },
  // 3. رياضات
  {
    id: "sub-olympics-sports",
    name: "\u0627\u0644\u0631\u064A\u0627\u0636\u0627\u062A \u0627\u0644\u0623\u0648\u0644\u0645\u0628\u064A\u0629 \u0648\u0627\u0644\u0639\u0627\u0644\u0645\u064A\u0629",
    mainCategoryId: "main-sports",
    mainCategory: "\u0631\u064A\u0627\u0636\u0627\u062A",
    description: "\u0627\u0644\u0623\u0644\u0639\u0627\u0628 \u0627\u0644\u0623\u0648\u0644\u0645\u0628\u064A\u0629\u060C \u0623\u0644\u0639\u0627\u0628 \u0627\u0644\u0642\u0648\u0649\u060C \u0643\u0631\u0629 \u0627\u0644\u0633\u0644\u0629\u060C \u0648\u0627\u0644\u062A\u0646\u0633.",
    sortOrder: 1,
    isActive: true
  },
  {
    id: "sub-motorsports",
    name: "\u0627\u0644\u0641\u0648\u0631\u0645\u0648\u0644\u0627 1 \u0648\u0627\u0644\u0633\u0628\u0627\u0642\u0627\u062A",
    mainCategoryId: "main-sports",
    mainCategory: "\u0631\u064A\u0627\u0636\u0627\u062A",
    description: "\u0633\u0628\u0627\u0642\u0627\u062A \u0627\u0644\u0633\u064A\u0627\u0631\u0627\u062A\u060C \u0631\u0627\u0644\u064A \u062F\u0627\u0643\u0627\u0631 \u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0629\u060C \u0648\u0623\u0628\u0637\u0627\u0644 \u0627\u0644\u062D\u0644\u0628\u0627\u062A.",
    sortOrder: 2,
    isActive: true
  },
  {
    id: "sub-combat-sports",
    name: "\u0627\u0644\u0631\u064A\u0627\u0636\u0627\u062A \u0627\u0644\u0641\u0631\u062F\u064A\u0629 \u0648\u0627\u0644\u0642\u062A\u0627\u0644\u064A\u0629",
    mainCategoryId: "main-sports",
    mainCategory: "\u0631\u064A\u0627\u0636\u0627\u062A",
    description: "\u0627\u0644\u0645\u0644\u0627\u0643\u0645\u0629\u060C \u0627\u0644\u0641\u0646\u0648\u0646 \u0627\u0644\u0642\u062A\u0627\u0644\u064A\u0629\u060C \u0648\u0627\u0644\u0641\u0631\u0648\u0633\u064A\u0629.",
    sortOrder: 3,
    isActive: true
  },
  {
    id: "sub-basketball-tennis",
    name: "\u0643\u0631\u0629 \u0627\u0644\u0633\u0644\u0629 \u0648\u0627\u0644\u062A\u0646\u0633",
    mainCategoryId: "main-sports",
    mainCategory: "\u0631\u064A\u0627\u0636\u0627\u062A",
    description: "\u0628\u0637\u0648\u0644\u0627\u062A NBA\u060C \u0627\u0644\u062C\u0631\u0627\u0646\u062F \u0633\u0644\u0627\u0645\u060C \u0648\u0623\u0633\u0627\u0637\u064A\u0631 \u0627\u0644\u0643\u0631\u0629 \u0627\u0644\u0635\u0641\u0631\u0627\u0621 \u0648\u0627\u0644\u0633\u0644\u0629.",
    sortOrder: 4,
    isActive: true
  },
  // 4. الدين
  {
    id: "sub-islamic-general",
    name: "\u0625\u0633\u0644\u0627\u0645\u064A\u0627\u062A",
    mainCategoryId: "main-religion",
    mainCategory: "\u0627\u0644\u062F\u064A\u0646",
    description: "\u0639\u0644\u0648\u0645 \u0627\u0644\u0642\u0631\u0622\u0646 \u0627\u0644\u0643\u0631\u064A\u0645\u060C \u0627\u0644\u0633\u064A\u0631\u0629 \u0627\u0644\u0646\u0628\u0648\u064A\u0629\u060C \u0648\u0627\u0644\u0635\u062D\u0627\u0628\u0629 \u0627\u0644\u0643\u0631\u0627\u0645.",
    sortOrder: 1,
    isActive: true
  },
  {
    id: "sub-quran-sciences",
    name: "\u0627\u0644\u0642\u0631\u0622\u0646 \u0627\u0644\u0643\u0631\u064A\u0645 \u0648\u0639\u0644\u0648\u0645\u0647",
    mainCategoryId: "main-religion",
    mainCategory: "\u0627\u0644\u062F\u064A\u0646",
    description: "\u0627\u0644\u0633\u0648\u0631 \u0648\u0627\u0644\u0622\u064A\u0627\u062A\u060C \u0623\u0633\u0628\u0627\u0628 \u0627\u0644\u0646\u0632\u0648\u0644\u060C \u0648\u0627\u0644\u062A\u0641\u0633\u064A\u0631 \u0627\u0644\u0645\u064A\u0633\u0631.",
    sortOrder: 2,
    isActive: true
  },
  {
    id: "sub-seerah-prophets",
    name: "\u0627\u0644\u0633\u064A\u0631\u0629 \u0627\u0644\u0646\u0628\u0648\u064A\u0629 \u0648\u0642\u0635\u0635 \u0627\u0644\u0623\u0646\u0628\u064A\u0627\u0621",
    mainCategoryId: "main-religion",
    mainCategory: "\u0627\u0644\u062F\u064A\u0646",
    description: "\u0645\u062D\u0637\u0627\u062A \u0627\u0644\u0633\u064A\u0631\u0629 \u0627\u0644\u0646\u0628\u0648\u064A\u0629 \u0627\u0644\u0639\u0637\u0631\u0629 \u0648\u0642\u0635\u0635 \u0627\u0644\u0623\u0646\u0628\u064A\u0627\u0621 \u0641\u064A \u0627\u0644\u0642\u0631\u0622\u0646.",
    sortOrder: 3,
    isActive: true
  },
  {
    id: "sub-companions-history",
    name: "\u0627\u0644\u0635\u062D\u0627\u0628\u0629 \u0648\u0627\u0644\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0625\u0633\u0644\u0627\u0645\u064A",
    mainCategoryId: "main-religion",
    mainCategory: "\u0627\u0644\u062F\u064A\u0646",
    description: "\u0633\u064A\u0631 \u0627\u0644\u0635\u062D\u0627\u0628\u0629 \u0627\u0644\u0643\u0631\u0627\u0645\u060C \u0627\u0644\u063A\u0632\u0648\u0627\u062A\u060C \u0648\u0627\u0644\u0641\u062A\u0648\u062D\u0627\u062A \u0627\u0644\u0625\u0633\u0644\u0627\u0645\u064A\u0629.",
    sortOrder: 4,
    isActive: true
  },
  // 5. جغرافيا وتاريخ
  {
    id: "sub-geo-history-general",
    name: "\u062C\u063A\u0631\u0627\u0641\u064A\u0627 \u0648\u062A\u0627\u0631\u064A\u062E",
    mainCategoryId: "main-geo-history",
    mainCategory: "\u062C\u063A\u0631\u0627\u0641\u064A\u0627 \u0648\u062A\u0627\u0631\u064A\u062E",
    description: "\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0645\u0645\u0644\u0643\u0629\u060C \u0627\u0644\u062D\u0636\u0627\u0631\u0627\u062A\u060C \u0627\u0644\u062E\u0631\u0627\u0626\u0637\u060C \u0648\u0627\u0644\u0645\u0636\u0627\u0626\u0642 \u0627\u0644\u0639\u0627\u0644\u0645\u064A\u0629.",
    sortOrder: 1,
    isActive: true
  },
  {
    id: "sub-saudi-history",
    name: "\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0645\u0645\u0644\u0643\u0629 \u0627\u0644\u0639\u0631\u0628\u064A\u0629 \u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0629",
    mainCategoryId: "main-geo-history",
    mainCategory: "\u062C\u063A\u0631\u0627\u0641\u064A\u0627 \u0648\u062A\u0627\u0631\u064A\u062E",
    description: "\u0645\u0646 \u062A\u0623\u0633\u064A\u0633 \u0627\u0644\u062F\u0631\u0639\u064A\u0629 \u0625\u0644\u0649 \u062A\u0648\u062D\u064A\u062F \u0627\u0644\u0645\u0645\u0644\u0643\u0629 \u0648\u0631\u0624\u064A\u0629 2030.",
    sortOrder: 2,
    isActive: true
  },
  {
    id: "sub-world-capitals",
    name: "\u0639\u0648\u0627\u0635\u0645 \u0648\u062F\u0648\u0644 \u0627\u0644\u0639\u0627\u0644\u0645",
    mainCategoryId: "main-geo-history",
    mainCategory: "\u062C\u063A\u0631\u0627\u0641\u064A\u0627 \u0648\u062A\u0627\u0631\u064A\u062E",
    description: "\u0623\u0639\u0644\u0627\u0645 \u0627\u0644\u062F\u0648\u0644\u060C \u0627\u0644\u0639\u0648\u0627\u0635\u0645\u060C \u0627\u0644\u0642\u0627\u0631\u0627\u062A\u060C \u0648\u0627\u0644\u062D\u062F\u0648\u062F \u0627\u0644\u062C\u063A\u0631\u0627\u0641\u064A\u0629.",
    sortOrder: 3,
    isActive: true
  },
  {
    id: "sub-flags-landmarks",
    name: "\u0623\u0639\u0644\u0627\u0645 \u0648\u0645\u0639\u0627\u0644\u0645 \u0627\u0644\u062F\u0648\u0644",
    mainCategoryId: "main-geo-history",
    mainCategory: "\u062C\u063A\u0631\u0627\u0641\u064A\u0627 \u0648\u062A\u0627\u0631\u064A\u062E",
    description: "\u062A\u0639\u0631\u0651\u0641 \u0639\u0644\u0649 \u0623\u0639\u0644\u0627\u0645 \u0627\u0644\u062F\u0648\u0644 \u0648\u0623\u0634\u0647\u0631 \u0627\u0644\u0645\u0639\u0627\u0644\u0645 \u0627\u0644\u062A\u0627\u0631\u064A\u062E\u064A\u0629 \u062D\u0648\u0644 \u0627\u0644\u0639\u0627\u0644\u0645.",
    sortOrder: 4,
    isActive: true
  },
  // 6. أنمي (Complete 22 Anime Subcategories)
  {
    id: "sub-anime-general",
    name: "\u0623\u0646\u0645\u064A \u0639\u0627\u0645",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0639\u0627\u0644\u0645 \u0627\u0644\u0623\u0646\u0645\u064A \u0648\u0627\u0644\u0645\u0627\u0646\u063A\u0627 \u0648\u0623\u0634\u0647\u0631 \u0627\u0644\u0627\u0633\u062A\u0648\u062F\u064A\u0648\u0647\u0627\u062A \u0648\u0627\u0644\u0634\u062E\u0635\u064A\u0627\u062A.",
    sortOrder: 1,
    isActive: true
  },
  {
    id: "sub-one-piece",
    name: "\u0648\u0646 \u0628\u064A\u0633",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0637\u0627\u0642\u0645 \u0642\u0628\u0639\u0629 \u0627\u0644\u0642\u0634\u060C \u0641\u0648\u0627\u0643\u0647 \u0627\u0644\u0634\u064A\u0637\u0627\u0646\u060C \u0648\u0627\u0644\u062E\u0637 \u0627\u0644\u0643\u0628\u064A\u0631.",
    sortOrder: 2,
    isActive: true
  },
  {
    id: "sub-aot",
    name: "\u0647\u062C\u0648\u0645 \u0627\u0644\u0639\u0645\u0627\u0644\u0642\u0629",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0641\u064A\u0644\u0642 \u0627\u0644\u0627\u0633\u062A\u0637\u0644\u0627\u0639\u060C \u0623\u0633\u0631\u0627\u0631 \u0627\u0644\u0623\u0633\u0648\u0627\u0631\u060C \u0648\u0639\u0645\u0627\u0644\u0642\u0629 \u0628\u0627\u0631\u0627\u062F\u0627\u064A\u0633.",
    sortOrder: 3,
    isActive: true
  },
  {
    id: "sub-naruto",
    name: "\u0646\u0627\u0631\u0648\u062A\u0648",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0642\u0631\u064A\u0629 \u0643\u0648\u0646\u0648\u0647\u0627\u060C \u0627\u0644\u0647\u0648\u0643\u0627\u062C\u064A\u060C \u0627\u0644\u0623\u0643\u0627\u062A\u0633\u0648\u0643\u064A\u060C \u0648\u062D\u0631\u0628 \u0627\u0644\u0646\u064A\u0646\u062C\u0627.",
    sortOrder: 4,
    isActive: true
  },
  {
    id: "sub-death-note",
    name: "\u062F\u064A\u062B \u0646\u0648\u062A",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0645\u0648\u0627\u062C\u0647\u0629 \u0644\u0627\u064A\u062A \u064A\u0627\u063A\u0627\u0645\u064A \u0648\u0625\u0644 (L) \u0648\u0642\u0648\u0627\u0646\u064A\u0646 \u0645\u0630\u0643\u0631\u0629 \u0627\u0644\u0645\u0648\u062A.",
    sortOrder: 5,
    isActive: true
  },
  {
    id: "sub-demon-slayer",
    name: "\u062F\u064A\u0645\u0648\u0646 \u0633\u0644\u0627\u064A\u0631",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u062A\u0627\u0646\u062C\u064A\u0631\u0648\u060C \u0627\u0644\u0641\u064A\u0627\u0644\u0642\u060C \u0627\u0644\u0647\u0627\u0634\u064A\u0631\u0627\u060C \u0648\u0623\u0633\u0627\u0644\u064A\u0628 \u0627\u0644\u062A\u0646\u0641\u0633.",
    sortOrder: 6,
    isActive: true
  },
  {
    id: "sub-conan",
    name: "\u0643\u0648\u0646\u0627\u0646",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0627\u0644\u0645\u062A\u062D\u0631\u064A \u0633\u064A\u0646\u0634\u064A \u0643\u0648\u062F\u0648\u060C \u0627\u0644\u0645\u0646\u0638\u0645\u0629 \u0627\u0644\u0633\u0648\u062F\u0627\u0621\u060C \u0648\u0623\u0635\u0639\u0628 \u0627\u0644\u0642\u0636\u0627\u064A\u0627.",
    sortOrder: 7,
    isActive: true
  },
  {
    id: "sub-bleach",
    name: "\u0628\u0644\u064A\u062A\u0634",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0625\u064A\u062A\u0634\u064A\u063A\u0648\u060C \u0645\u062C\u062A\u0645\u0639 \u0627\u0644\u0623\u0631\u0648\u0627\u062D\u060C \u0642\u0627\u062F\u0629 \u0627\u0644\u063A\u0648\u062A\u064A 13\u060C \u0648\u0627\u0644\u0628\u0627\u0646\u0643\u0627\u064A.",
    sortOrder: 8,
    isActive: true
  },
  {
    id: "sub-hxh",
    name: "\u0647\u0646\u062A\u0631 \xD7 \u0647\u0646\u062A\u0631",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u063A\u0648\u0646\u060C \u0643\u064A\u0644\u0648\u0627\u060C \u0627\u062E\u062A\u0628\u0627\u0631 \u0627\u0644\u0635\u064A\u0627\u062F\u064A\u0646\u060C \u0627\u0644\u0639\u0646\u0627\u0643\u0628\u060C \u0648\u0642\u062F\u0631\u0627\u062A \u0627\u0644\u0646\u064A\u0646.",
    sortOrder: 9,
    isActive: true
  },
  {
    id: "sub-solo-leveling",
    name: "\u0633\u0648\u0644\u0648 \u0644\u064A\u0641\u064A\u0644\u064A\u0646\u063A",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0633\u0648\u0646\u063A \u062C\u064A\u0646 \u0648\u0648\u060C \u062C\u064A\u0634 \u0627\u0644\u0638\u0644\u0627\u0644\u060C \u0648\u0627\u0644\u0628\u0648\u0627\u0628\u0627\u062A \u0648\u0627\u0644\u0631\u062A\u0628.",
    sortOrder: 10,
    isActive: true
  },
  {
    id: "sub-black-clover",
    name: "\u0628\u0644\u0627\u0643 \u0643\u0644\u0648\u0641\u0631",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0623\u0633\u062A\u0627\u060C \u064A\u0648\u0646\u0648\u060C \u0641\u0631\u0633\u0627\u0646 \u0627\u0644\u0633\u062D\u0631\u060C \u0648\u0645\u0645\u0644\u0643\u0629 \u0643\u0644\u0648\u0641\u0631.",
    sortOrder: 11,
    isActive: true
  },
  {
    id: "sub-dragon-ball",
    name: "\u062F\u0631\u0627\u063A\u0648\u0646 \u0628\u0648\u0644",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u063A\u0648\u0643\u0648\u060C \u0641\u064A\u062C\u064A\u062A\u0627\u060C \u0627\u0644\u0633\u0627\u064A\u0627\u0646\u060C \u0648\u0643\u0631\u0627\u062A \u0627\u0644\u062A\u0646\u064A\u0646 \u0627\u0644\u0633\u0628\u0639.",
    sortOrder: 12,
    isActive: true
  },
  {
    id: "sub-jjk",
    name: "\u062C\u0648\u062C\u0648\u062A\u0633\u0648 \u0643\u0627\u064A\u0633\u0646",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u063A\u0648\u062C\u0648 \u0633\u0627\u062A\u0648\u0631\u0648\u060C \u0625\u064A\u062A\u0627\u062F\u0648\u0631\u064A\u060C \u0633\u0648\u0643\u0648\u0646\u0627\u060C \u0648\u062A\u0648\u0633\u064A\u0639 \u0627\u0644\u0645\u062C\u0627\u0644.",
    sortOrder: 13,
    isActive: true
  },
  {
    id: "sub-who-am-i-anime",
    name: "\u0645\u0646 \u0623\u0643\u0648\u0646",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u062A\u0639\u0631\u0651\u0641 \u0639\u0644\u0649 \u0634\u062E\u0635\u064A\u0629 \u0627\u0644\u0623\u0646\u0645\u064A \u0645\u0646 \u062A\u0644\u0645\u064A\u062D\u0627\u062A \u0639\u0646 \u0642\u062F\u0631\u0627\u062A\u0647\u0627 \u0648\u0642\u0635\u062A\u0647\u0627.",
    sortOrder: 14,
    isActive: true
  },
  {
    id: "sub-guess-anime",
    name: "\u062E\u0645\u0646 \u0627\u0644\u0623\u0646\u0645\u064A",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u062A\u062D\u062F\u064A \u0645\u0639\u0631\u0641\u0629 \u0627\u0633\u0645 \u0627\u0644\u0623\u0646\u0645\u064A \u0645\u0646 \u0627\u0644\u0623\u062D\u062F\u0627\u062B \u0623\u0648 \u0627\u0644\u0639\u0627\u0644\u0645 \u0623\u0648 \u0627\u0644\u0634\u062E\u0635\u064A\u0627\u062A.",
    sortOrder: 15,
    isActive: true
  },
  {
    id: "sub-new-gen-anime",
    name: "\u0627\u0644\u062C\u064A\u0644 \u0627\u0644\u062C\u062F\u064A\u062F",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0623\u0642\u0648\u0649 \u0623\u0646\u0645\u064A\u0627\u062A \u0627\u0644\u0633\u0646\u0648\u0627\u062A \u0627\u0644\u0623\u062E\u064A\u0631\u0629 \u0648\u0627\u0644\u0623\u0639\u0645\u0627\u0644 \u0627\u0644\u062D\u062F\u064A\u062B\u0629 \u0627\u0644\u0628\u0627\u0631\u0632\u0629.",
    sortOrder: 16,
    isActive: true
  },
  {
    id: "sub-sports-anime",
    name: "\u0623\u0646\u0645\u064A\u0627\u062A \u0631\u064A\u0627\u0636\u064A\u0629",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0628\u0644\u0648 \u0644\u0648\u0643\u060C \u0647\u0627\u064A\u0643\u064A\u0648\u060C \u0643\u0648\u0631\u0648\u0643\u0648 \u0646\u0648 \u0628\u0627\u0633\u0643\u062A\u060C \u0648\u0643\u0627\u0628\u062A\u0646 \u0645\u0627\u062C\u062F.",
    sortOrder: 17,
    isActive: true
  },
  {
    id: "sub-anime-posters",
    name: "\u0628\u0648\u0633\u062A\u0631\u0627\u062A",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0623\u0633\u0626\u0644\u0629 \u062D\u0648\u0644 \u0627\u0644\u0623\u063A\u0644\u0641\u0629 \u0627\u0644\u0631\u0633\u0645\u064A\u0629 \u0648\u0627\u0644\u0645\u0648\u0627\u0633\u0645 \u0648\u0627\u0644\u0627\u0633\u062A\u0648\u062F\u064A\u0648\u0647\u0627\u062A.",
    sortOrder: 18,
    isActive: true
  },
  {
    id: "sub-anime-weapons",
    name: "\u0623\u0633\u0644\u062D\u0629 \u0623\u0646\u0645\u064A",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0623\u0634\u0647\u0631 \u0627\u0644\u0633\u064A\u0648\u0641\u060C \u0627\u0644\u0623\u062F\u0648\u0627\u062A\u060C \u0648\u0627\u0644\u0623\u0633\u0644\u062D\u0629 \u0627\u0644\u0623\u0633\u0637\u0648\u0631\u064A\u0629 \u0641\u064A \u0639\u0627\u0644\u0645 \u0627\u0644\u0623\u0646\u0645\u064A.",
    sortOrder: 19,
    isActive: true
  },
  {
    id: "sub-anime-story",
    name: "\u0642\u0635\u0629 \u0623\u0646\u0645\u064A",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0627\u062E\u062A\u0628\u0631 \u0645\u0639\u0631\u0641\u062A\u0643 \u0628\u062D\u0628\u0643\u0627\u062A \u0648\u0642\u0635\u0635 \u0648\u0628\u062F\u0627\u064A\u0627\u062A \u0623\u0634\u0647\u0631 \u0627\u0644\u0623\u0646\u0645\u064A\u0627\u062A.",
    sortOrder: 20,
    isActive: true
  },
  {
    id: "sub-spacetoon",
    name: "\u0633\u0628\u064A\u0633\u062A\u0648\u0646",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0643\u0648\u0627\u0643\u0628 \u0633\u0628\u064A\u0633\u062A\u0648\u0646\u060C \u0627\u0644\u0634\u0627\u0631\u0627\u062A \u0627\u0644\u0643\u0644\u0627\u0633\u064A\u0643\u064A\u0629\u060C \u0648\u0630\u0643\u0631\u064A\u0627\u062A \u0627\u0644\u0637\u0641\u0648\u0644\u0629.",
    sortOrder: 21,
    isActive: true
  },
  {
    id: "sub-old-gen-anime",
    name: "\u0627\u0644\u062C\u064A\u0644 \u0627\u0644\u0642\u062F\u064A\u0645",
    mainCategoryId: "main-anime",
    mainCategory: "\u0623\u0646\u0645\u064A",
    description: "\u0631\u0648\u0627\u0626\u0639 \u0627\u0644\u0623\u0646\u0645\u064A \u0627\u0644\u0643\u0644\u0627\u0633\u064A\u0643\u064A\u0629 \u0627\u0644\u062E\u0627\u0644\u062F\u0629 \u0645\u0646 \u0627\u0644\u062A\u0633\u0639\u064A\u0646\u0627\u062A \u0648\u0627\u0644\u0623\u0644\u0641\u064A\u0629.",
    sortOrder: 22,
    isActive: true
  },
  // 7. ألعاب
  {
    id: "sub-video-games",
    name: "\u0623\u0644\u0639\u0627\u0628 \u0627\u0644\u0641\u064A\u062F\u064A\u0648 \u0648\u0627\u0644\u0628\u0644\u0627\u064A\u0633\u062A\u064A\u0634\u0646",
    mainCategoryId: "main-games",
    mainCategory: "\u0623\u0644\u0639\u0627\u0628",
    description: "\u0623\u0634\u0647\u0631 \u0633\u0644\u0627\u0633\u0644 \u0627\u0644\u0623\u0644\u0639\u0627\u0628\u060C \u0627\u0644\u0645\u0646\u0635\u0627\u062A\u060C \u0648\u0627\u0644\u0634\u062E\u0635\u064A\u0627\u062A \u0627\u0644\u0623\u064A\u0642\u0648\u0646\u064A\u0629.",
    sortOrder: 1,
    isActive: true
  },
  {
    id: "sub-esports-fifa",
    name: "\u0641\u064A\u0641\u0627 \u0648\u0627\u0644\u0623\u0644\u0639\u0627\u0628 \u0627\u0644\u062A\u0646\u0627\u0641\u0633\u064A\u0629",
    mainCategoryId: "main-games",
    mainCategory: "\u0623\u0644\u0639\u0627\u0628",
    description: "\u0623\u0644\u0639\u0627\u0628 \u0643\u0631\u0629 \u0627\u0644\u0642\u062F\u0645 \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A\u0629\u060C \u0627\u0644\u0634\u0648\u062A\u0631\u060C \u0648\u0643\u0623\u0633 \u0627\u0644\u0639\u0627\u0644\u0645 \u0644\u0644\u0631\u064A\u0627\u0636\u0627\u062A \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A\u0629.",
    sortOrder: 2,
    isActive: true
  },
  {
    id: "sub-story-games",
    name: "\u0623\u0644\u0639\u0627\u0628 \u0627\u0644\u062A\u062E\u062A\u064A\u0645 \u0648\u0627\u0644\u0642\u0635\u0629",
    mainCategoryId: "main-games",
    mainCategory: "\u0623\u0644\u0639\u0627\u0628",
    description: "\u0642\u0631\u0627\u0646\u062F\u060C \u0631\u064A\u062F \u062F\u064A\u062F\u060C \u0630\u0627 \u0648\u064A\u062A\u0634\u0631\u060C \u0642\u0648\u062F \u0623\u0648\u0641 \u0648\u0648\u0631\u060C \u0648\u0631\u0632\u062F\u0646\u062A \u0625\u064A\u0641\u0644.",
    sortOrder: 3,
    isActive: true
  },
  {
    id: "sub-guess-game",
    name: "\u062E\u0645\u0646 \u0627\u0644\u0644\u0639\u0628\u0629",
    mainCategoryId: "main-games",
    mainCategory: "\u0623\u0644\u0639\u0627\u0628",
    description: "\u062A\u0639\u0631\u0651\u0641 \u0639\u0644\u0649 \u0627\u0644\u0644\u0639\u0628\u0629 \u0627\u0644\u0634\u0647\u064A\u0631\u0629 \u0645\u0646 \u0628\u0637\u0644\u0647\u0627 \u0623\u0648 \u0639\u0627\u0644\u0645\u0647\u0627 \u0623\u0648 \u0633\u0646\u0629 \u0625\u0635\u062F\u0627\u0631\u0647\u0627.",
    sortOrder: 4,
    isActive: true
  },
  // 8. ولا كلمة (11 نوع محتوى تفاعلي عبر QR)
  ...WALA_KALIMA_CONTENT_TYPES.map((ct, idx) => ({
    id: ct.subcategoryId,
    name: ct.subcategoryName,
    mainCategoryId: WALA_KALIMA_MAIN_CATEGORY_ID,
    mainCategory: WALA_KALIMA_MAIN_CATEGORY_NAME,
    description: ct.description,
    sortOrder: idx + 1,
    isActive: true
  }))
];

// src/utils/questionMedia.ts
var MAX_QUESTION_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
var MAX_QUESTION_AUDIO_SIZE_BYTES = 10 * 1024 * 1024;
function inferQuestionMediaType(q) {
  if (!q) return "text";
  const hasAudio = typeof q.audioUrl === "string" && (q.audioUrl.trim().startsWith("http://") || q.audioUrl.trim().startsWith("https://"));
  const trimmedImg = typeof q.imageUrl === "string" ? q.imageUrl.trim() : "";
  const hasImage = trimmedImg.startsWith("http://") || trimmedImg.startsWith("https://") || trimmedImg.startsWith("/assets/") && !trimmedImg.includes("..");
  if (q.mediaType === "audio" && hasAudio) return "audio";
  if (q.mediaType === "image" && hasImage) return "image";
  if (q.mediaType === "text" && !hasAudio && !hasImage) return "text";
  if (hasAudio) return "audio";
  if (hasImage) return "image";
  return "text";
}
function normalizeAudioMaxPlays(raw) {
  if (raw === null || raw === void 0 || raw === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.max(1, Math.min(20, Math.round(num)));
}

// src/utils/publicCatalogMerge.ts
var DELETED_BUILTIN_MANIFEST_DOC_ID = "deleted_builtin_manifest_v1";
var REMOVED_MAIN_CATEGORY_IDS = /* @__PURE__ */ new Set(["main-movies-series"]);
var REMOVED_MAIN_CATEGORY_NAMES = /* @__PURE__ */ new Set(["\u0645\u0633\u0644\u0633\u0644\u0627\u062A \u0648\u0623\u0641\u0644\u0627\u0645"]);
var REMOVED_SUBCATEGORY_IDS = /* @__PURE__ */ new Set([
  "sub-movies-series-general",
  "sub-arabic-drama",
  "sub-cinema-characters"
]);
var REMOVED_SUBCATEGORY_NAMES = /* @__PURE__ */ new Set([
  "\u0623\u0641\u0644\u0627\u0645 \u0648\u0645\u0633\u0644\u0633\u0644\u0627\u062A \u0639\u0627\u0644\u0645\u064A\u0629",
  "\u0645\u0633\u0644\u0633\u0644\u0627\u062A \u0648\u0623\u0641\u0644\u0627\u0645 \u0639\u0631\u0628\u064A\u0629",
  "\u062E\u0645\u0646 \u0627\u0644\u0634\u062E\u0635\u064A\u0629 \u0623\u0648 \u0627\u0644\u0641\u064A\u0644\u0645"
]);
var DEFAULT_CONTACT_SETTINGS_VALUE = {
  id: "contact",
  heading: "\u062D\u0646\u0627 \u0647\u0646\u0627 \u0644\u0645\u0633\u0627\u0639\u062F\u062A\u0643!",
  message: "\u064A\u0633\u0639\u062F\u0646\u0627 \u0641\u064A \xAB\u0646\u0650\u0632\u0627\u0644\xBB \u0627\u0633\u062A\u0642\u0628\u0627\u0644 \u0627\u0633\u062A\u0641\u0633\u0627\u0631\u0627\u062A\u0643\u0645 \u0648\u0645\u0644\u0627\u062D\u0638\u0627\u062A\u0643\u0645 \u0648\u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A\u0643\u0645 \u0641\u064A \u0623\u064A \u0648\u0642\u062A. \u062A\u0648\u0627\u0635\u0644\u0648\u0627 \u0645\u0639\u0646\u0627 \u0645\u0628\u0627\u0634\u0631\u0629 \u0639\u0628\u0631 \u0627\u0644\u0642\u0646\u0648\u0627\u062A \u0627\u0644\u062A\u0627\u0644\u064A\u0629:",
  whatsappUrl: "",
  whatsappDisplay: "",
  emailAddress: "",
  twitterUrl: "",
  instagramUrl: "",
  tiktokUrl: "",
  snapchatUrl: ""
};
var DEFAULT_VISUAL_EFFECTS_VALUE = {
  id: "visual_effects",
  motionEffectsEnabled: true,
  correctAnswerEffect: true,
  wrongAnswerEffect: true,
  winnerCelebrationEffect: true
};
var DEFAULT_QUESTION_DEDUP_VALUE = {
  id: "question_dedup",
  allowRepeatAfterExhaustion: true,
  trackSpectators: false
};
var LEGACY_SUBCATEGORY_NAME_UPGRADES = {
  "\u062A\u0631\u0641\u064A\u0647 \u0648\u0623\u0646\u0645\u064A": "\u0623\u0646\u0645\u064A \u0639\u0627\u0645",
  "\u0648\u0646 \u0628\u064A\u0633 (One Piece)": "\u0648\u0646 \u0628\u064A\u0633"
};
function isDeletedBuiltinManifestDoc(id, data) {
  return id === DELETED_BUILTIN_MANIFEST_DOC_ID || data?.status === "manifest";
}
function normalizeOptionalCatalogTimestamp(val) {
  if (typeof val === "string" && val.trim()) {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? val : void 0;
  }
  if (val && typeof val === "object" && typeof val.toDate === "function") {
    return val.toDate().toISOString();
  }
  return void 0;
}
function normalizeCatalogTimestamp(val) {
  return normalizeOptionalCatalogTimestamp(val) || (/* @__PURE__ */ new Date()).toISOString();
}
function resolveMainCategoryIdByName(mainName, mainCategories = MAIN_CATEGORIES) {
  const trimmed = mainName.trim();
  const match = mainCategories.find((m) => m.name.trim() === trimmed);
  if (match) return match.id;
  if (trimmed === "\u0631\u064A\u0627\u0636\u0629" || trimmed === "\u0631\u064A\u0627\u0636\u0627\u062A") return "main-sports";
  const defMatch = MAIN_CATEGORIES.find((m) => m.name.trim() === trimmed);
  return defMatch ? defMatch.id : "main-general";
}
function requiresMcqOptionsToMakeSense(questionText, correctAnswer, questionType) {
  const qText = (questionText || "").trim();
  if (questionType === "top10") {
    return qText.length < 3;
  }
  const cAns = (correctAnswer || "").trim();
  if (!cAns || qText.length < 3) return true;
  return /(أي مما يلي|أيٌّ مما يلي|أي من التالي|من بين الخيارات|اختر من الخيارات|من الخيارات التالية|أي من الخيارات|أيّ من التالي)/.test(
    qText
  );
}
function mapRawDocToQuestion(id, data, options) {
  const questionText = String(data.questionText || "");
  const correctAnswer = String(data.correctAnswer || "");
  const rawStatus = data.status || "approved";
  const needsReview = requiresMcqOptionsToMakeSense(
    questionText,
    correctAnswer,
    typeof data.questionType === "string" ? data.questionType : void 0
  );
  const effectiveStatus = rawStatus === "approved" && needsReview ? "pending" : rawStatus;
  const rawImageUrl = typeof data.imageUrl === "string" ? data.imageUrl.trim() : "";
  const safeImageUrl = rawImageUrl.startsWith("http://") || rawImageUrl.startsWith("https://") || rawImageUrl.startsWith("/assets/") && !rawImageUrl.includes("..") ? rawImageUrl : "";
  const safeStoragePath = typeof data.imageStoragePath === "string" ? data.imageStoragePath.trim() : "";
  const rawAnswerImageUrl = typeof data.answerImageUrl === "string" ? data.answerImageUrl.trim() : "";
  const safeAnswerImageUrl = rawAnswerImageUrl.startsWith("http://") || rawAnswerImageUrl.startsWith("https://") || rawAnswerImageUrl.startsWith("/assets/") && !rawAnswerImageUrl.includes("..") ? rawAnswerImageUrl : "";
  const safeAnswerStoragePath = typeof data.answerImageStoragePath === "string" ? data.answerImageStoragePath.trim() : "";
  const rawAudioUrl = typeof data.audioUrl === "string" ? data.audioUrl.trim() : "";
  const safeAudioUrl = rawAudioUrl.startsWith("http://") || rawAudioUrl.startsWith("https://") ? rawAudioUrl : "";
  const safeAudioStoragePath = typeof data.audioStoragePath === "string" ? data.audioStoragePath.trim() : "";
  const safeAudioMaxPlays = normalizeAudioMaxPlays(data.audioMaxPlays);
  const resolvedMediaType = inferQuestionMediaType({
    mediaType: data.mediaType,
    audioUrl: safeAudioUrl,
    imageUrl: safeImageUrl
  });
  const rawAuthorId = String(data.authorId || "");
  const safeAuthorId = options?.sanitizeAuthor ? rawAuthorId === "system" ? "system" : "" : rawAuthorId;
  const rawAcceptedAnswers = Array.isArray(data.acceptedAnswers) ? data.acceptedAnswers.filter((v) => typeof v === "string" && v.trim().length > 0).map((v) => v.trim()) : void 0;
  const parsedTop10Entries = Array.isArray(data.top10Entries) ? data.top10Entries.filter(
    (item) => Boolean(item) && typeof item === "object"
  ).map((item) => ({
    rank: Number(item.rank),
    answer: String(item.answer || "").trim(),
    ...Array.isArray(item.acceptedAnswers) ? {
      acceptedAnswers: item.acceptedAnswers.filter((a) => typeof a === "string" && a.trim().length > 0).map((a) => a.trim())
    } : {}
  })).filter((item) => Number.isInteger(item.rank) && item.rank >= 1 && item.rank <= 10 && item.answer.length > 0).sort((a, b) => a.rank - b.rank) : void 0;
  const isTop10Type = data.questionType === "top10" && Boolean(parsedTop10Entries && parsedTop10Entries.length === 10);
  const parsedTop10Tiebreakers = isTop10Type && Array.isArray(data.top10Tiebreakers) ? data.top10Tiebreakers.filter(
    (item) => Boolean(item) && typeof item === "object"
  ).map((item, idx) => ({
    id: String(item.id || `tb-${idx + 1}`).trim(),
    prompt: String(item.prompt || "").trim(),
    correctAnswer: String(item.correctAnswer || "").trim(),
    ...Array.isArray(item.acceptedAnswers) ? {
      acceptedAnswers: item.acceptedAnswers.filter((a) => typeof a === "string" && a.trim().length > 0).map((a) => a.trim())
    } : {}
  })).filter((item) => item.prompt.length > 0 && item.correctAnswer.length > 0) : void 0;
  return {
    id: typeof data.id === "string" && data.id ? data.id : id,
    subcategoryId: typeof data.subcategoryId === "string" ? data.subcategoryId : void 0,
    category: String(data.category || ""),
    questionText,
    questionType: isTop10Type ? "top10" : "direct",
    mediaType: resolvedMediaType,
    difficulty: data.difficulty,
    points: Number(data.points || 100),
    options: [],
    correctAnswer,
    ...rawAcceptedAnswers && rawAcceptedAnswers.length > 0 ? { acceptedAnswers: rawAcceptedAnswers } : {},
    ...isTop10Type && parsedTop10Entries ? {
      top10Entries: parsedTop10Entries,
      ...typeof data.top10Criteria === "string" && data.top10Criteria.trim() ? { top10Criteria: data.top10Criteria.trim() } : {},
      ...typeof data.top10RelevantDate === "string" && data.top10RelevantDate.trim() ? { top10RelevantDate: data.top10RelevantDate.trim() } : {},
      ...parsedTop10Tiebreakers && parsedTop10Tiebreakers.length > 0 ? { top10Tiebreakers: parsedTop10Tiebreakers } : {}
    } : {},
    explanation: String(data.explanation || ""),
    source: String(data.source || ""),
    status: effectiveStatus,
    imageUrl: safeImageUrl || void 0,
    imageStoragePath: safeStoragePath || void 0,
    answerImageUrl: safeAnswerImageUrl || void 0,
    answerImageStoragePath: safeAnswerStoragePath || void 0,
    audioUrl: safeAudioUrl || void 0,
    audioStoragePath: safeAudioStoragePath || void 0,
    audioMaxPlays: safeAudioMaxPlays,
    authorId: safeAuthorId,
    createdAt: normalizeCatalogTimestamp(data.createdAt),
    reviewedAt: normalizeCatalogTimestamp(data.reviewedAt)
  };
}
function mapRawDocToSubcategory(id, data, options) {
  const mainCatName = String(data.mainCategory || "\u0639\u0627\u0645");
  const mainCatId = typeof data.mainCategoryId === "string" && data.mainCategoryId.trim() ? data.mainCategoryId.trim() : resolveMainCategoryIdByName(mainCatName);
  const rawAuthorId = String(data.authorId || "");
  return {
    id: typeof data.id === "string" && data.id ? data.id : id,
    name: String(data.name || ""),
    mainCategoryId: mainCatId,
    mainCategory: mainCatName,
    description: String(data.description || ""),
    sortOrder: Number(data.sortOrder ?? 1),
    isActive: data.isActive !== false,
    isComingSoon: data.isComingSoon === true,
    isDeleted: data.isDeleted === true,
    imageUrl: typeof data.imageUrl === "string" ? data.imageUrl : "",
    authorId: options?.sanitizeAuthor ? "" : rawAuthorId,
    createdAt: normalizeOptionalCatalogTimestamp(data.createdAt),
    updatedAt: normalizeOptionalCatalogTimestamp(data.updatedAt)
  };
}
function mergeMainCategoriesFromDocs(docs, options) {
  const byId = /* @__PURE__ */ new Map();
  for (const def of MAIN_CATEGORIES) {
    if (REMOVED_MAIN_CATEGORY_IDS.has(def.id) || REMOVED_MAIN_CATEGORY_NAMES.has(def.name)) {
      continue;
    }
    byId.set(def.id, { ...def, isDeleted: false });
  }
  const canonicalLoadedIds = /* @__PURE__ */ new Set();
  const firestoreDocIds = new Set(docs.map((d) => d.id));
  const deletedMainIds = new Set(REMOVED_MAIN_CATEGORY_IDS);
  for (const d of docs) {
    const data = d.data || {};
    const docId = d.id;
    const docName = typeof data.name === "string" ? data.name.trim() : "";
    if (REMOVED_MAIN_CATEGORY_IDS.has(docId) || REMOVED_MAIN_CATEGORY_NAMES.has(docName)) {
      deletedMainIds.add(docId);
      byId.delete(docId);
      continue;
    }
    if (data.isDeleted === true) {
      deletedMainIds.add(docId);
      byId.delete(docId);
      continue;
    }
    const existingDef = byId.get(docId) || Array.from(byId.values()).find(
      (m) => m.name === docName && !deletedMainIds.has(m.id)
    );
    const targetId = existingDef ? existingDef.id : docId;
    if (docId === targetId) {
      canonicalLoadedIds.add(targetId);
    } else if (canonicalLoadedIds.has(targetId) || firestoreDocIds.has(targetId)) {
      continue;
    }
    const resolvedName = docName || (existingDef ? existingDef.name : "\u0641\u0626\u0629 \u0631\u0626\u064A\u0633\u064A\u0629");
    const resolvedDescription = typeof data.description === "string" && data.description.trim() ? data.description.trim() : existingDef?.description || "";
    const resolvedTagline = typeof data.tagline === "string" && data.tagline.trim() ? data.tagline.trim() : resolvedDescription || existingDef?.tagline || "";
    const resolvedImageUrl = typeof data.imageUrl === "string" ? data.imageUrl : existingDef?.imageUrl || "";
    const resolvedSortOrder = typeof data.sortOrder === "number" && Number.isFinite(data.sortOrder) ? data.sortOrder : existingDef?.sortOrder ?? byId.size + 1;
    const resolvedIsActive = typeof data.isActive === "boolean" ? data.isActive : existingDef?.isActive ?? true;
    const resolvedIsComingSoon = typeof data.isComingSoon === "boolean" ? data.isComingSoon : Boolean(existingDef?.isComingSoon);
    const validIcons = [
      "compass",
      "football",
      "trophy",
      "moon",
      "globe",
      "sparkles",
      "gamepad"
    ];
    const rawIcon = String(data.iconName || existingDef?.iconName || "compass");
    const resolvedIcon = validIcons.includes(
      rawIcon
    ) ? rawIcon : "compass";
    byId.set(targetId, {
      id: targetId,
      name: resolvedName,
      description: resolvedDescription,
      tagline: resolvedTagline,
      imageUrl: resolvedImageUrl,
      sortOrder: resolvedSortOrder,
      isActive: resolvedIsActive,
      isComingSoon: resolvedIsComingSoon,
      isDeleted: false,
      accentColor: typeof data.accentColor === "string" && data.accentColor.trim() ? data.accentColor.trim() : existingDef?.accentColor || "#14543D",
      bgTint: typeof data.bgTint === "string" && data.bgTint.trim() ? data.bgTint.trim() : existingDef?.bgTint || "#EAF2EE",
      borderTint: typeof data.borderTint === "string" && data.borderTint.trim() ? data.borderTint.trim() : existingDef?.borderTint || "#C5DDD1",
      iconName: resolvedIcon,
      updatedBy: options?.sanitizeAuthor ? "" : String(data.updatedBy || ""),
      updatedAt: normalizeOptionalCatalogTimestamp(data.updatedAt)
    });
  }
  return Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder);
}
function mergeSubcategoriesPure(firestoreSubs, mainCategories = MAIN_CATEGORIES) {
  const byId = /* @__PURE__ */ new Map();
  const explicitlyDeletedIds = new Set(REMOVED_SUBCATEGORY_IDS);
  const mainById = /* @__PURE__ */ new Map();
  const mainByName = /* @__PURE__ */ new Map();
  mainCategories.forEach((m) => {
    mainById.set(m.id, m);
    mainByName.set(m.name.trim(), m);
    if (m.id === "main-sports") {
      mainByName.set("\u0631\u064A\u0627\u0636\u0629", m);
      mainByName.set("\u0631\u064A\u0627\u0636\u0627\u062A", m);
    }
  });
  if (firestoreSubs.length === 0) {
    for (const def of DEFAULT_SUBCATEGORIES) {
      if (REMOVED_SUBCATEGORY_IDS.has(def.id) || REMOVED_SUBCATEGORY_NAMES.has(def.name) || REMOVED_MAIN_CATEGORY_IDS.has(def.mainCategoryId) || REMOVED_MAIN_CATEGORY_NAMES.has(def.mainCategory)) {
        continue;
      }
      const parentMain = mainById.get(def.mainCategoryId) || mainByName.get(def.mainCategory.trim());
      byId.set(def.id, {
        ...def,
        mainCategoryId: parentMain ? parentMain.id : def.mainCategoryId,
        mainCategory: parentMain ? parentMain.name : def.mainCategory,
        imageUrl: def.imageUrl || "",
        isDeleted: false
      });
    }
    return Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder);
  }
  for (const sub of firestoreSubs) {
    if (sub.id === "sub-naruto-aot" && sub.name === "\u0646\u0627\u0631\u0648\u062A\u0648 \u0648\u0647\u062C\u0648\u0645 \u0627\u0644\u0639\u0645\u0627\u0644\u0642\u0629") {
      explicitlyDeletedIds.add(sub.id);
      continue;
    }
    if (REMOVED_SUBCATEGORY_IDS.has(sub.id) || REMOVED_SUBCATEGORY_NAMES.has(sub.name) || REMOVED_MAIN_CATEGORY_IDS.has(sub.mainCategoryId) || REMOVED_MAIN_CATEGORY_NAMES.has(sub.mainCategory)) {
      explicitlyDeletedIds.add(sub.id);
      byId.delete(sub.id);
      continue;
    }
    if (sub.isDeleted) {
      explicitlyDeletedIds.add(sub.id);
      byId.delete(sub.id);
      continue;
    }
    const upgradedName = LEGACY_SUBCATEGORY_NAME_UPGRADES[sub.name] || sub.name;
    const resolvedMainId = sub.mainCategoryId || resolveMainCategoryIdByName(sub.mainCategory, mainCategories);
    const parentMain = mainById.get(resolvedMainId) || mainByName.get(sub.mainCategory.trim());
    byId.set(sub.id, {
      ...sub,
      name: upgradedName,
      mainCategoryId: parentMain ? parentMain.id : resolvedMainId,
      mainCategory: parentMain ? parentMain.name : sub.mainCategory,
      imageUrl: sub.imageUrl || "",
      sortOrder: Number.isFinite(sub.sortOrder) ? sub.sortOrder : 1,
      isDeleted: false
    });
  }
  const walaMain = mainByName.get("\u0648\u0644\u0627 \u0643\u0644\u0645\u0629") || mainById.get("main-wala-kalima") || mainById.get("main-1793867682734-xevr");
  for (const def of DEFAULT_SUBCATEGORIES) {
    if (!def.id.startsWith("sub-wk-")) continue;
    if (explicitlyDeletedIds.has(def.id)) continue;
    if (!byId.has(def.id)) {
      byId.set(def.id, {
        ...def,
        mainCategoryId: walaMain ? walaMain.id : def.mainCategoryId,
        mainCategory: walaMain ? walaMain.name : def.mainCategory,
        imageUrl: def.imageUrl || "",
        isDeleted: false
      });
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder);
}
function normalizeContactSettingsDoc(data, options) {
  if (!data) return DEFAULT_CONTACT_SETTINGS_VALUE;
  return {
    id: "contact",
    heading: String(data.heading || DEFAULT_CONTACT_SETTINGS_VALUE.heading),
    message: String(data.message ?? DEFAULT_CONTACT_SETTINGS_VALUE.message),
    whatsappUrl: String(data.whatsappUrl || ""),
    whatsappDisplay: String(data.whatsappDisplay || ""),
    emailAddress: String(data.emailAddress || ""),
    twitterUrl: String(data.twitterUrl || ""),
    instagramUrl: String(data.instagramUrl || ""),
    tiktokUrl: String(data.tiktokUrl || ""),
    snapchatUrl: String(data.snapchatUrl || ""),
    updatedBy: options?.sanitizeAuthor ? "" : String(data.updatedBy || ""),
    updatedAt: normalizeCatalogTimestamp(data.updatedAt)
  };
}
function normalizeVisualEffectsDoc(data, options) {
  if (!data) return DEFAULT_VISUAL_EFFECTS_VALUE;
  return {
    id: "visual_effects",
    motionEffectsEnabled: typeof data.motionEffectsEnabled === "boolean" ? data.motionEffectsEnabled : true,
    correctAnswerEffect: typeof data.correctAnswerEffect === "boolean" ? data.correctAnswerEffect : true,
    wrongAnswerEffect: typeof data.wrongAnswerEffect === "boolean" ? data.wrongAnswerEffect : true,
    winnerCelebrationEffect: typeof data.winnerCelebrationEffect === "boolean" ? data.winnerCelebrationEffect : true,
    updatedBy: options?.sanitizeAuthor ? void 0 : typeof data.updatedBy === "string" ? data.updatedBy : void 0,
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : void 0
  };
}
function normalizeQuestionDedupDoc(data, options) {
  if (!data) return DEFAULT_QUESTION_DEDUP_VALUE;
  return {
    id: "question_dedup",
    allowRepeatAfterExhaustion: typeof data.allowRepeatAfterExhaustion === "boolean" ? data.allowRepeatAfterExhaustion : true,
    trackSpectators: Boolean(data.trackSpectators),
    updatedBy: options?.sanitizeAuthor ? "" : String(data.updatedBy || ""),
    updatedAt: normalizeCatalogTimestamp(data.updatedAt)
  };
}

// server/publicCatalogService.ts
var SERVER_CATALOG_FRESH_MS = 10 * 60 * 1e3;
var SERVER_CATALOG_STALE_MS = 24 * 60 * 60 * 1e3;
var liteCache = null;
var fullCache = null;
var inFlightLitePromise = null;
var inFlightFullPromise = null;
var catalogEpoch = 1;
var catalogRevisionToken = 0;
var diskPersistenceEnabled = process.env.NODE_ENV !== "test";
function getDiskRevisionPath() {
  return path3.join(os.tmpdir(), "nizal-public-catalog-revision-v1.json");
}
function readDiskCatalogRevision() {
  if (!diskPersistenceEnabled) return null;
  try {
    const filePath = getDiskRevisionPath();
    if (!fs3.existsSync(filePath)) return null;
    const raw = fs3.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.epoch !== "number" || !Number.isFinite(parsed.epoch) || typeof parsed.updatedAt !== "number" || !Number.isFinite(parsed.updatedAt)) {
      return null;
    }
    return { epoch: parsed.epoch, updatedAt: parsed.updatedAt };
  } catch {
    return null;
  }
}
function writeDiskCatalogRevision(epoch, updatedAt) {
  if (!diskPersistenceEnabled) return;
  try {
    fs3.writeFileSync(
      getDiskRevisionPath(),
      JSON.stringify({ epoch, updatedAt }),
      "utf8"
    );
  } catch {
  }
}
function syncCatalogRevisionFromDisk() {
  const diskRev = readDiskCatalogRevision();
  if (!diskRev) return;
  if (diskRev.epoch > catalogEpoch || diskRev.epoch === catalogEpoch && diskRev.updatedAt > catalogRevisionToken) {
    catalogEpoch = diskRev.epoch;
    catalogRevisionToken = diskRev.updatedAt;
    liteCache = null;
    fullCache = null;
    warmFullQuestionIndex = null;
    warmCategoryMetaIndex = null;
  }
}
function getDiskCatalogPath(scope) {
  return path3.join(os.tmpdir(), `nizal-public-catalog-${scope}-v1.json`);
}
function readDiskCatalogBucket(scope) {
  if (!diskPersistenceEnabled) return null;
  try {
    const filePath = getDiskCatalogPath(scope);
    if (!fs3.existsSync(filePath)) return null;
    const raw = fs3.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.payload || typeof parsed.staleUntil !== "number" || Date.now() >= parsed.staleUntil) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
function writeDiskCatalogBucket(scope, bucket) {
  if (!diskPersistenceEnabled) return;
  try {
    const filePath = getDiskCatalogPath(scope);
    fs3.writeFileSync(filePath, JSON.stringify(bucket), "utf8");
  } catch {
  }
}
function markDiskCatalogBucketsInvalidated() {
  if (!diskPersistenceEnabled) return;
  for (const scope of ["lite", "full"]) {
    try {
      const filePath = getDiskCatalogPath(scope);
      if (!fs3.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs3.readFileSync(filePath, "utf8"));
      if (parsed && typeof parsed === "object") {
        parsed.freshUntil = 0;
        fs3.writeFileSync(filePath, JSON.stringify(parsed), "utf8");
      }
    } catch {
    }
  }
}
function computePayloadEtag(payload) {
  const digest = crypto2.createHash("sha1").update(JSON.stringify({ ...payload, generatedAt: 0, stale: false })).digest("hex").slice(0, 16);
  const revSuffix = catalogRevisionToken > 0 ? `-${catalogRevisionToken}` : "";
  return `"nizal-${payload.scope}-v${catalogEpoch}${revSuffix}-${digest}"`;
}
async function fetchPublicLiteFromFirestore() {
  const [mainDocs, subDocs, singleDocs] = await Promise.all([
    firestoreListCollectionDocs("mainCategories"),
    firestoreListCollectionDocs("subcategories"),
    firestoreBatchGetDocs([
      { collectionPath: "settings", docId: "contact" },
      { collectionPath: "settings", docId: "question_dedup" },
      { collectionPath: "settings", docId: "visual_effects" },
      { collectionPath: "questions", docId: DELETED_BUILTIN_MANIFEST_DOC_ID }
    ])
  ]);
  const mainCategories = mergeMainCategoriesFromDocs(mainDocs, {
    sanitizeAuthor: true
  });
  const mappedSubs = subDocs.map(
    (d) => mapRawDocToSubcategory(d.id, d.data || {}, { sanitizeAuthor: true })
  );
  const subcategories = mergeSubcategoriesPure(mappedSubs, mainCategories).filter(
    (s) => s.isActive && !s.isDeleted
  );
  const manifestDoc = singleDocs.get(`questions/${DELETED_BUILTIN_MANIFEST_DOC_ID}`);
  const rawDeletedIds = manifestDoc?.exists ? manifestDoc.data?.deletedIds : null;
  const deletedBuiltinIds = Array.isArray(rawDeletedIds) ? rawDeletedIds.map((id) => String(id).trim()).filter(Boolean) : [];
  const contactSettings = normalizeContactSettingsDoc(
    singleDocs.get("settings/contact")?.data || null,
    { sanitizeAuthor: true }
  );
  const questionDedupSettings = normalizeQuestionDedupDoc(
    singleDocs.get("settings/question_dedup")?.data || null,
    { sanitizeAuthor: true }
  );
  const visualEffectsSettings = normalizeVisualEffectsDoc(
    singleDocs.get("settings/visual_effects")?.data || null,
    { sanitizeAuthor: true }
  );
  const walaKalimaConfig = getPublicWalaKalimaConfig();
  const now = Date.now();
  const payload = {
    scope: "lite",
    version: `v${catalogEpoch}-${now}`,
    generatedAt: now,
    stale: false,
    mainCategories,
    subcategories,
    deletedBuiltinIds,
    contactSettings,
    questionDedupSettings,
    visualEffectsSettings,
    walaKalimaConfig
  };
  const etag = computePayloadEtag(payload);
  return {
    payload: { ...payload, version: etag },
    etag,
    cachedAt: now,
    freshUntil: now + SERVER_CATALOG_FRESH_MS,
    staleUntil: now + SERVER_CATALOG_STALE_MS
  };
}
async function fetchPublicFullFromFirestore() {
  const litePromise = getOrLoadLiteBucket(false);
  const questionsPromise = firestoreRunStructuredQuery(
    "questions",
    {
      from: [{ collectionId: "questions" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "status" },
          op: "IN",
          value: {
            arrayValue: {
              values: [
                { stringValue: "approved" },
                { stringValue: "pending" }
              ]
            }
          }
        }
      }
    }
  );
  const [liteBucket, questionDocs] = await Promise.all([
    litePromise,
    questionsPromise
  ]);
  const questions = questionDocs.filter((d) => !isDeletedBuiltinManifestDoc(d.id, d.data)).map((d) => mapRawDocToQuestion(d.id, d.data || {}, { sanitizeAuthor: true })).filter(
    (item) => !isDeletedBuiltinManifestDoc(item.id) && item.status !== "rejected" && !REMOVED_SUBCATEGORY_NAMES.has(item.category)
  );
  const now = Date.now();
  const payload = {
    ...liteBucket.payload,
    scope: "full",
    generatedAt: now,
    stale: false,
    walaKalimaConfig: getPublicWalaKalimaConfig(),
    questions
  };
  const etag = computePayloadEtag(payload);
  return {
    payload: { ...payload, version: etag },
    etag,
    cachedAt: now,
    freshUntil: now + SERVER_CATALOG_FRESH_MS,
    staleUntil: now + SERVER_CATALOG_STALE_MS
  };
}
async function getOrLoadLiteBucket(forceRefresh = false) {
  syncCatalogRevisionFromDisk();
  const now = Date.now();
  if (!liteCache) {
    liteCache = readDiskCatalogBucket("lite");
  }
  if (!forceRefresh && liteCache && now < liteCache.freshUntil) {
    return liteCache;
  }
  if (!forceRefresh && liteCache && now < liteCache.staleUntil) {
    if (!inFlightLitePromise && !getServerFirestoreDiagnostics().cooldownActive) {
      inFlightLitePromise = fetchPublicLiteFromFirestore().then((fresh) => {
        liteCache = fresh;
        writeDiskCatalogBucket("lite", fresh);
        return fresh;
      }).catch(() => liteCache).finally(() => {
        inFlightLitePromise = null;
      });
    }
    return {
      ...liteCache,
      payload: {
        ...liteCache.payload,
        walaKalimaConfig: getPublicWalaKalimaConfig(),
        stale: true
      }
    };
  }
  if (inFlightLitePromise) {
    return inFlightLitePromise;
  }
  const run = fetchPublicLiteFromFirestore().then((fresh) => {
    liteCache = fresh;
    writeDiskCatalogBucket("lite", fresh);
    return fresh;
  }).catch((err) => {
    const fallbackBucket = liteCache || readDiskCatalogBucket("lite");
    if (fallbackBucket) {
      liteCache = fallbackBucket;
      return {
        ...fallbackBucket,
        payload: {
          ...fallbackBucket.payload,
          walaKalimaConfig: getPublicWalaKalimaConfig(),
          stale: true
        }
      };
    }
    throw err;
  }).finally(() => {
    inFlightLitePromise = null;
  });
  inFlightLitePromise = run;
  return run;
}
async function getOrLoadFullBucket(forceRefresh = false) {
  syncCatalogRevisionFromDisk();
  const now = Date.now();
  if (!fullCache) {
    fullCache = readDiskCatalogBucket("full");
  }
  if (!forceRefresh && fullCache && now < fullCache.freshUntil) {
    return fullCache;
  }
  if (!forceRefresh && fullCache && now < fullCache.staleUntil) {
    if (!inFlightFullPromise && !getServerFirestoreDiagnostics().cooldownActive) {
      inFlightFullPromise = fetchPublicFullFromFirestore().then((fresh) => {
        fullCache = fresh;
        writeDiskCatalogBucket("full", fresh);
        return fresh;
      }).catch(() => fullCache).finally(() => {
        inFlightFullPromise = null;
      });
    }
    return {
      ...fullCache,
      payload: {
        ...fullCache.payload,
        walaKalimaConfig: getPublicWalaKalimaConfig(),
        stale: true
      }
    };
  }
  if (inFlightFullPromise) {
    return inFlightFullPromise;
  }
  const run = fetchPublicFullFromFirestore().then((fresh) => {
    fullCache = fresh;
    writeDiskCatalogBucket("full", fresh);
    return fresh;
  }).catch((err) => {
    const fallbackBucket = fullCache || readDiskCatalogBucket("full");
    if (fallbackBucket) {
      fullCache = fallbackBucket;
      return {
        ...fallbackBucket,
        payload: {
          ...fallbackBucket.payload,
          walaKalimaConfig: getPublicWalaKalimaConfig(),
          stale: true
        }
      };
    }
    throw err;
  }).finally(() => {
    inFlightFullPromise = null;
  });
  inFlightFullPromise = run;
  return run;
}
var warmFullQuestionIndex = null;
var warmCategoryMetaIndex = null;
function getPublicCatalogEpoch() {
  return catalogEpoch;
}
function peekWarmPublicQuestionById(questionId) {
  const now = Date.now();
  if (!fullCache || now >= fullCache.freshUntil) return null;
  if (!warmFullQuestionIndex || warmFullQuestionIndex.etag !== fullCache.etag) {
    const byId = /* @__PURE__ */ new Map();
    for (const q of fullCache.payload.questions || []) {
      if (q?.id) byId.set(q.id, q);
    }
    warmFullQuestionIndex = { etag: fullCache.etag, byId };
  }
  return warmFullQuestionIndex.byId.get(questionId) || null;
}
function peekWarmPublicCategoryMeta() {
  const now = Date.now();
  const bucket = liteCache && now < liteCache.freshUntil ? liteCache : fullCache && now < fullCache.freshUntil ? fullCache : null;
  if (!bucket) return null;
  if (!warmCategoryMetaIndex || warmCategoryMetaIndex.etag !== bucket.etag) {
    const mainCategoriesById = /* @__PURE__ */ new Map();
    for (const m of bucket.payload.mainCategories || []) {
      if (m?.id) mainCategoriesById.set(m.id, m);
    }
    const subcategoriesById = /* @__PURE__ */ new Map();
    for (const s of bucket.payload.subcategories || []) {
      if (s?.id) subcategoriesById.set(s.id, s);
    }
    warmCategoryMetaIndex = {
      etag: bucket.etag,
      mainCategoriesById,
      subcategoriesById
    };
  }
  return {
    mainCategoriesById: warmCategoryMetaIndex.mainCategoriesById,
    subcategoriesById: warmCategoryMetaIndex.subcategoriesById
  };
}
registerWalaKalimaCatalogReader(peekWarmPublicCategoryMeta);
function invalidatePublicCatalogCache() {
  syncCatalogRevisionFromDisk();
  catalogEpoch += 1;
  const now = Date.now();
  catalogRevisionToken = now > catalogRevisionToken ? now : catalogRevisionToken + 1;
  writeDiskCatalogRevision(catalogEpoch, catalogRevisionToken);
  liteCache = null;
  fullCache = null;
  warmFullQuestionIndex = null;
  warmCategoryMetaIndex = null;
  markDiskCatalogBucketsInvalidated();
}
function resetPublicCatalogCacheForTest() {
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
async function getPublicCatalogData(scope = "lite", forceRefresh = false) {
  const bucket = scope === "full" ? await getOrLoadFullBucket(forceRefresh) : await getOrLoadLiteBucket(forceRefresh);
  return { payload: bucket.payload, etag: bucket.etag };
}
function sendJsonResponse(res, status, body, headers) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      res.setHeader(k, v);
    }
  }
  res.end(JSON.stringify(body));
}
function getQueryParam(req, key) {
  const queryObj = req.query;
  if (queryObj && key in queryObj) {
    const val = queryObj[key];
    return Array.isArray(val) ? String(val[0] || "") : String(val || "");
  }
  const url = req.url || "";
  const qIndex = url.indexOf("?");
  if (qIndex < 0) return "";
  const params = new URLSearchParams(url.slice(qIndex + 1));
  return params.get(key) || "";
}
async function handlePublicCatalogRequest(req, res) {
  if (req.method === "POST") {
    await handlePublicCatalogInvalidateRequest(req, res);
    return;
  }
  if (req.method !== "GET") {
    sendJsonResponse(res, 405, {
      code: "api/method-not-allowed",
      error: "Method not allowed."
    });
    return;
  }
  const rawScope = getQueryParam(req, "scope").trim().toLowerCase();
  const scope = rawScope === "full" ? "full" : "lite";
  const refreshParam = getQueryParam(req, "refresh").trim();
  const wantsBypass = refreshParam === "1" || refreshParam === "true";
  try {
    const { payload, etag } = await getPublicCatalogData(scope, wantsBypass);
    const ifNoneMatch = String(req.headers["if-none-match"] || "").trim();
    const cacheHeader = wantsBypass ? "no-store" : "public, max-age=0, must-revalidate";
    if (!wantsBypass && ifNoneMatch && ifNoneMatch === etag) {
      res.statusCode = 304;
      res.setHeader("ETag", etag);
      res.setHeader("Cache-Control", cacheHeader);
      res.end();
      return;
    }
    sendJsonResponse(res, 200, payload, {
      ETag: etag,
      "Cache-Control": cacheHeader,
      "X-Nizal-Catalog-Scope": scope,
      "X-Nizal-Catalog-Stale": payload.stale ? "1" : "0"
    });
  } catch (err) {
    if (err instanceof FirestoreHttpError && err.status === 429) {
      sendJsonResponse(
        res,
        429,
        {
          code: "firestore/quota-exceeded",
          quotaPaused: true,
          retryAfterMs: err.retryAfterMs ?? 2e4,
          error: err.message
        },
        {
          "Cache-Control": "no-store"
        }
      );
      return;
    }
    const message = err instanceof Error ? err.message : "\u062A\u0639\u0630\u0631 \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0641\u0647\u0631\u0633 \u0627\u0644\u0639\u0627\u0645.";
    sendJsonResponse(
      res,
      502,
      {
        code: "catalog/fetch-failed",
        error: message
      },
      { "Cache-Control": "no-store" }
    );
  }
}
async function handlePublicCatalogInvalidateRequest(req, res) {
  if (req.method !== "POST") {
    sendJsonResponse(res, 405, {
      code: "api/method-not-allowed",
      error: "Method not allowed."
    });
    return;
  }
  const rawAuth = req.headers["x-firebase-auth"] ?? req.headers.authorization ?? "";
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] || "" : String(rawAuth);
  const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch?.[1]) {
    sendJsonResponse(res, 401, {
      code: "auth/missing-token",
      error: "\u063A\u064A\u0631 \u0645\u0635\u0631\u062D. \u064A\u0631\u062C\u0649 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0628\u062D\u0633\u0627\u0628 \u0627\u0644\u0645\u0634\u0631\u0641 \u0623\u0648\u0644\u0627\u064B."
    });
    return;
  }
  const idToken = tokenMatch[1].trim();
  try {
    const verified = await verifyFirebaseIdToken(idToken);
    const isAdmin = await checkIsAdminUser(verified, idToken);
    if (!isAdmin) {
      sendJsonResponse(res, 403, {
        code: "auth/forbidden",
        error: "\u0647\u0630\u0647 \u0627\u0644\u0635\u0644\u0627\u062D\u064A\u0629 \u0645\u062A\u0627\u062D\u0629 \u0644\u062D\u0633\u0627\u0628 \u0627\u0644\u0645\u0634\u0631\u0641 \u0627\u0644\u0645\u0639\u062A\u0645\u062F \u0641\u0642\u0637."
      });
      return;
    }
  } catch {
    sendJsonResponse(res, 401, {
      code: "auth/invalid-token",
      error: "\u0627\u0646\u062A\u0647\u062A \u0635\u0644\u0627\u062D\u064A\u0629 \u062C\u0644\u0633\u0629 \u0627\u0644\u0645\u0634\u0631\u0641 \u0623\u0648 \u0623\u0646 \u0627\u0644\u0631\u0645\u0632 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D."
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
      invalidatedAt: Date.now()
    },
    { "Cache-Control": "no-store" }
  );
}
export {
  getPublicCatalogData,
  getPublicCatalogEpoch,
  handlePublicCatalogInvalidateRequest,
  handlePublicCatalogRequest,
  invalidatePublicCatalogCache,
  peekWarmPublicCategoryMeta,
  peekWarmPublicQuestionById,
  resetPublicCatalogCacheForTest
};
