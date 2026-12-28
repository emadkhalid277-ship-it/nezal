import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
  getDocFromServer,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  markPresenceOfflineNow,
  syncPublicPlayerProfile,
} from '../services/presenceService';
import {
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

// Connect to default Firestore if firestoreDatabaseId is empty or '(default)'
export const db =
  firebaseConfig.firestoreDatabaseId &&
  firebaseConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
    : getFirestore(app);

export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();

// Analytics disabled in client bundle to avoid background Installations API fetch failures
export const analytics = null;

export const BOOTSTRAPPED_ADMIN_EMAIL = 'emadkhalid277@gmail.com';

export interface UserProfileData {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  role: 'admin' | 'user';
  createdAt?: any;
  lastLoginAt?: any;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isUserAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
}

const USER_PROFILE_SYNC_TTL_MS = 6 * 60 * 60 * 1000;
const USER_PROFILE_SYNC_KEY_PREFIX = 'nizal_user_profile_sync_v1_';
const ADMIN_CHECK_KEY_PREFIX = 'nizal_admin_check_v1_';

function readUserProfileSyncCache(uid: string): { role: 'admin' | 'user'; sig: string; syncedAt: number } | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${USER_PROFILE_SYNC_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { role?: 'admin' | 'user'; sig?: string; syncedAt?: number };
    if (
      parsed &&
      (parsed.role === 'admin' || parsed.role === 'user') &&
      typeof parsed.syncedAt === 'number' &&
      Date.now() - parsed.syncedAt < USER_PROFILE_SYNC_TTL_MS
    ) {
      return { role: parsed.role, sig: String(parsed.sig || ''), syncedAt: parsed.syncedAt };
    }
  } catch {
    // ignore storage issues
  }
  return null;
}

function writeUserProfileSyncCache(uid: string, role: 'admin' | 'user', sig: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      `${USER_PROFILE_SYNC_KEY_PREFIX}${uid}`,
      JSON.stringify({ role, sig, syncedAt: Date.now() })
    );
  } catch {
    // ignore storage issues
  }
}

// Automatically save/update user profile in Firestore upon sign in (throttled across reloads)
export async function syncUserProfile(user: User, forceSync = false): Promise<UserProfileData> {
  const userRef = doc(db, 'users', user.uid);
  const isEmailVerified = Boolean(user.emailVerified);
  const isAdminUser =
    isEmailVerified &&
    (isUserAdminEmail(user.email) || (await checkUserIsAdminDirect(user.uid)));

  const role: 'admin' | 'user' = isAdminUser ? 'admin' : 'user';
  const resolvedDisplayName = user.displayName || user.email?.split('@')[0] || 'لاعب نِزال';
  const profileSig = `${resolvedDisplayName}|${user.photoURL || ''}|${role}|${isEmailVerified ? 'v' : 'u'}`;

  if (!forceSync) {
    const cachedSync = readUserProfileSyncCache(user.uid);
    if (cachedSync && cachedSync.sig === profileSig) {
      trackFirestoreOp('auth_profile', 'cache_hit', 1, 'users_profile_sync');
      return {
        uid: user.uid,
        email: user.email,
        displayName: resolvedDisplayName,
        photoURL: user.photoURL,
        role: cachedSync.role,
      };
    }
  }

  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('auth_profile', 'dedup_skip', 1, 'quota_paused_syncUserProfile');
    return {
      uid: user.uid,
      email: user.email,
      displayName: resolvedDisplayName,
      photoURL: user.photoURL,
      role,
    };
  }

  try {
    trackFirestoreOp('auth_profile', 'read', 1, 'users_profile');
    const existingSnap = await getDoc(userRef);
    if (!existingSnap.exists()) {
      const newProfile: UserProfileData = {
        uid: user.uid,
        email: user.email || '',
        displayName: resolvedDisplayName,
        photoURL: user.photoURL || '',
        role,
        createdAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      };
      trackFirestoreOp('auth_profile', 'write', 1, 'users_profile_create');
      await setDoc(userRef, newProfile);
      writeUserProfileSyncCache(user.uid, role, profileSig);
      syncPublicPlayerProfile(user, {
        displayName: newProfile.displayName || undefined,
        ...(role === 'admin' ? { hideFromLeaderboard: true } : {}),
      }).catch(() => {});
      return newProfile;
    } else {
      const data = existingSnap.data() as UserProfileData;
      const mergedDisplayName = user.displayName || data.displayName || 'لاعب نِزال';
      const resolvedRole: 'admin' | 'user' =
        isEmailVerified && (data.role === 'admin' || isAdminUser) ? 'admin' : 'user';

      // Firestore rules forbid non-admin / unverified sessions from modifying a user doc whose existing role is 'admin'
      if (data.role === 'admin' && !isAdminUser) {
        writeUserProfileSyncCache(
          user.uid,
          'user',
          `${mergedDisplayName}|${user.photoURL || ''}|user|u`
        );
        syncPublicPlayerProfile(user, {
          displayName: mergedDisplayName,
        }).catch(() => {});
        return {
          ...data,
          role: 'user',
        };
      }

      trackFirestoreOp('auth_profile', 'write', 1, 'users_profile_update');
      await setDoc(
        userRef,
        {
          displayName: mergedDisplayName,
          photoURL: user.photoURL || data.photoURL || '',
          lastLoginAt: serverTimestamp(),
          role: resolvedRole,
        },
        { merge: true }
      );
      writeUserProfileSyncCache(
        user.uid,
        resolvedRole,
        `${mergedDisplayName}|${user.photoURL || ''}|${resolvedRole}|${isEmailVerified ? 'v' : 'u'}`
      );
      syncPublicPlayerProfile(user, {
        displayName: mergedDisplayName,
        ...(resolvedRole === 'admin' ? { hideFromLeaderboard: true } : {}),
      }).catch(() => {});
      return {
        ...data,
        role: resolvedRole,
      };
    }
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('auth_profile', err);
    } else {
      console.warn('Could not sync user profile to Firestore (may need rules deployed):', err);
    }
    return {
      uid: user.uid,
      email: user.email,
      displayName: resolvedDisplayName,
      photoURL: user.photoURL,
      role,
    };
  }
}

const ADMIN_CHECK_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const adminCheckCache = new Map<string, { value: boolean; expiresAt: number }>();
const inFlightAdminChecks = new Map<string, Promise<boolean>>();

async function checkUserIsAdminDirect(uid: string): Promise<boolean> {
  const cached = adminCheckCache.get(uid);
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    trackFirestoreOp('auth_profile', 'cache_hit', 1, 'admins_check');
    return cached.value;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${ADMIN_CHECK_KEY_PREFIX}${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { value?: boolean; expiresAt?: number };
        if (typeof parsed?.value === 'boolean' && typeof parsed?.expiresAt === 'number' && parsed.expiresAt > now) {
          adminCheckCache.set(uid, { value: parsed.value, expiresAt: parsed.expiresAt });
          trackFirestoreOp('auth_profile', 'cache_hit', 1, 'admins_check_persistent');
          return parsed.value;
        }
      }
    }
  } catch {
    // ignore storage issues
  }
  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('auth_profile', 'dedup_skip', 1, 'quota_paused_checkAdmin');
    return false;
  }

  const existingInFlight = inFlightAdminChecks.get(uid);
  if (existingInFlight) {
    trackFirestoreOp('auth_profile', 'dedup_skip', 1, 'admins_check_inflight');
    return existingInFlight;
  }

  const run = (async () => {
    try {
      trackFirestoreOp('auth_profile', 'read', 1, 'admins_check');
      const snap = await getDoc(doc(db, 'admins', uid));
      const isAdminDoc = snap.exists();
      const expiresAt = Date.now() + ADMIN_CHECK_CACHE_TTL_MS;
      adminCheckCache.set(uid, {
        value: isAdminDoc,
        expiresAt,
      });
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(`${ADMIN_CHECK_KEY_PREFIX}${uid}`, JSON.stringify({ value: isAdminDoc, expiresAt }));
        }
      } catch {
        // ignore storage issues
      }
      return isAdminDoc;
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        triggerFirestoreQuotaCooldown('auth_profile', err);
      }
      return false;
    } finally {
      inFlightAdminChecks.delete(uid);
    }
  })();

  inFlightAdminChecks.set(uid, run);
  return run;
}

export async function checkUserIsAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.email || !user.emailVerified) return false;
  if (isUserAdminEmail(user.email)) return true;
  return checkUserIsAdminDirect(user.uid);
}

export async function signInWithGooglePopup(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  await syncUserProfile(result.user, true);
  return result.user;
}

export async function signInWithEmail(email: string, pass: string): Promise<User> {
  const result = await signInWithEmailAndPassword(auth, email, pass);
  await syncUserProfile(result.user, true);
  return result.user;
}

export async function registerWithEmail(
  email: string,
  pass: string,
  displayName: string
): Promise<User> {
  const result = await createUserWithEmailAndPassword(auth, email, pass);
  if (displayName) {
    try {
      await updateProfile(result.user, { displayName });
    } catch {
      // ignore
    }
  }
  await syncUserProfile(result.user, true);
  return result.user;
}

export async function resetUserPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email);
}

export async function signOutUser(): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (uid) {
    adminCheckCache.delete(uid);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${ADMIN_CHECK_KEY_PREFIX}${uid}`);
        localStorage.removeItem(`${USER_PROFILE_SYNC_KEY_PREFIX}${uid}`);
      }
    } catch {
      // ignore storage errors
    }
    await markPresenceOfflineNow(uid).catch(() => {});
  }
  await signOut(auth);
}
