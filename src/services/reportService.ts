import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  REPORT_ADMIN_NOTE_MAX_LEN,
  REPORT_DETAILS_MAX_LEN,
  REPORT_DETAILS_MIN_LEN,
  UserReport,
  UserReportStatus,
  UserReportType,
} from '../types/reports';
import {
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
  FIRESTORE_QUOTA_EXCEEDED_MESSAGE,
} from '../utils/firestoreDiagnostics';

export const USER_REPORTS_COLLECTION = 'userReports';

export function formatReportTypeLabel(type: UserReportType): string {
  switch (type) {
    case 'question':
      return 'بلاغ عن سؤال';
    case 'bug':
      return 'مشكلة تقنية';
    case 'suggestion':
    default:
      return 'اقتراح تحسين';
  }
}

export function formatReportStatusLabel(status: UserReportStatus): string {
  switch (status) {
    case 'open':
      return 'جديد';
    case 'in_review':
      return 'قيد المراجعة';
    case 'resolved':
      return 'تم الحل';
    case 'dismissed':
    default:
      return 'مغلق';
  }
}

function generateReportId(): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `rep_${Date.now().toString(36)}_${rand}`;
}

const REPORT_PERMISSION_ERROR_MESSAGE =
  'تعذر إرسال أو تحديث البلاغ بسبب قيود الصلاحيات. يرجى تحديث الصفحة أو إعادة تسجيل الدخول ثم المحاولة مجدداً.';
const REPORT_NETWORK_ERROR_MESSAGE =
  'تعذر الاتصال بقاعدة البيانات حالياً. يرجى التحقق من اتصال الإنترنت ثم المحاولة مجدداً.';
const REPORT_INDEX_ERROR_MESSAGE =
  'جاري تجهيز فهرس البلاغات، يرجى المحاولة مرة أخرى بعد قليل.';

function isPermissionDeniedError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = String((err as { message?: unknown })?.message || '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    code.includes('permission_denied') ||
    code.includes('unauthenticated') ||
    msg.includes('missing or insufficient permissions')
  );
}

function isFailedPreconditionError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = String((err as { message?: unknown })?.message || '').toLowerCase();
  return code.includes('failed-precondition') || msg.includes('requires an index');
}

function isNetworkOrUnavailableError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = String((err as { message?: unknown })?.message || '').toLowerCase();
  return (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('network') ||
    msg.includes('offline') ||
    msg.includes('failed to fetch')
  );
}

function mapReportErrorToArabic(err: unknown, fallback: string): Error {
  if (isFirestoreQuotaExceededError(err)) {
    return new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
  }
  if (isPermissionDeniedError(err)) {
    return new Error(REPORT_PERMISSION_ERROR_MESSAGE);
  }
  if (isNetworkOrUnavailableError(err)) {
    return new Error(REPORT_NETWORK_ERROR_MESSAGE);
  }
  if (isFailedPreconditionError(err)) {
    return new Error(REPORT_INDEX_ERROR_MESSAGE);
  }
  const msg = String((err as { message?: unknown })?.message || '').trim();
  if (msg && /[\u0600-\u06FF]/.test(msg)) {
    return new Error(msg);
  }
  return new Error(fallback);
}

export async function submitUserReport(
  user: User,
  payload: {
    type: UserReportType;
    details: string;
    pageContext?: string;
  }
): Promise<UserReport> {
  const effectiveUser = auth.currentUser || user;
  if (!effectiveUser?.uid) {
    throw new Error('يجب تسجيل الدخول لإرسال البلاغ مباشرة إلى لوحة المشرف.');
  }
  if (isFirestoreQuotaPaused()) {
    throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
  }

  const cleanDetails = String(payload.details || '').trim();
  if (cleanDetails.length < REPORT_DETAILS_MIN_LEN) {
    throw new Error(`يرجى كتابة تفاصيل واضحة (${REPORT_DETAILS_MIN_LEN} أحرف على الأقل).`);
  }
  if (cleanDetails.length > REPORT_DETAILS_MAX_LEN) {
    throw new Error(`تفاصيل البلاغ طويلة جداً (الحد الأقصى ${REPORT_DETAILS_MAX_LEN} حرف).`);
  }

  const now = Math.floor(Date.now());
  const id = generateReportId();
  const cleanName = (
    effectiveUser.displayName ||
    user?.displayName ||
    effectiveUser.email?.split('@')[0] ||
    'لاعب نِزال'
  )
    .trim()
    .slice(0, 100);
  const cleanEmail = (effectiveUser.email || user?.email || '').trim().slice(0, 200);
  const cleanPage = (payload.pageContext || '').trim().slice(0, 80);

  const report: UserReport = {
    id,
    userId: effectiveUser.uid,
    userName: cleanName,
    userEmail: cleanEmail,
    type: payload.type,
    details: cleanDetails,
    pageContext: cleanPage,
    status: 'open',
    adminNote: '',
    createdAt: now,
    updatedAt: now,
  };

  const writeDoc = async () => {
    trackFirestoreOp('contributions', 'write', 1, 'submitUserReport');
    await setDoc(doc(db, USER_REPORTS_COLLECTION, id), report);
  };

  try {
    await writeDoc();
    return report;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('contributions', err);
      throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
    }
    if (isPermissionDeniedError(err)) {
      try {
        await effectiveUser.getIdToken(true);
        await writeDoc();
        return report;
      } catch (retryErr) {
        if (isFirestoreQuotaExceededError(retryErr)) {
          triggerFirestoreQuotaCooldown('contributions', retryErr);
          throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
        }
        if (isPermissionDeniedError(retryErr)) {
          throw new Error(REPORT_PERMISSION_ERROR_MESSAGE);
        }
        throw mapReportErrorToArabic(retryErr, 'تعذر إرسال البلاغ حالياً. يرجى المحاولة مرة أخرى.');
      }
    }
    throw mapReportErrorToArabic(err, 'تعذر إرسال البلاغ حالياً. يرجى المحاولة مرة أخرى.');
  }
}

export async function fetchAllReportsForAdmin(): Promise<UserReport[]> {
  if (isFirestoreQuotaPaused()) {
    return [];
  }
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return [];
  }

  const runOrderedQuery = async (): Promise<UserReport[]> => {
    trackFirestoreOp('contributions', 'read', 20, 'fetchAllReportsForAdmin');
    const q = query(
      collection(db, USER_REPORTS_COLLECTION),
      orderBy('createdAt', 'desc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as UserReport;
      return {
        ...data,
        id: data.id || d.id,
      };
    });
  };

  const runFallbackQuery = async (): Promise<UserReport[]> => {
    trackFirestoreOp('contributions', 'read', 20, 'fetchAllReportsForAdmin_fallback');
    const snap = await getDocs(
      query(collection(db, USER_REPORTS_COLLECTION), limit(200))
    );
    return snap.docs
      .map((d) => ({ ...(d.data() as UserReport), id: d.id }))
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  };

  try {
    return await runOrderedQuery();
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('contributions', err);
      return [];
    }
    if (isPermissionDeniedError(err)) {
      try {
        await currentUser.getIdToken(true);
        return await runOrderedQuery();
      } catch (retryErr) {
        if (isFirestoreQuotaExceededError(retryErr)) {
          triggerFirestoreQuotaCooldown('contributions', retryErr);
          return [];
        }
        if (isFailedPreconditionError(retryErr)) {
          return await runFallbackQuery();
        }
        throw mapReportErrorToArabic(retryErr, 'تعذر تحميل قائمة البلاغات حالياً. يرجى المحاولة مرة أخرى.');
      }
    }
    if (isFailedPreconditionError(err)) {
      return await runFallbackQuery();
    }
    throw mapReportErrorToArabic(err, 'تعذر تحميل قائمة البلاغات حالياً. يرجى المحاولة مرة أخرى.');
  }
}

export async function updateReportForAdmin(
  reportId: string,
  adminUid: string,
  updates: {
    status: UserReportStatus;
    adminNote?: string;
  }
): Promise<{
  status: UserReportStatus;
  adminNote: string;
  updatedAt: number;
  resolvedAt: number | null;
  resolvedBy: string | null;
}> {
  if (isFirestoreQuotaPaused()) {
    throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
  }
  const now = Math.floor(Date.now());
  const cleanNote = String(updates.adminNote || '')
    .trim()
    .slice(0, REPORT_ADMIN_NOTE_MAX_LEN);
  const isClosed = updates.status === 'resolved' || updates.status === 'dismissed';

  const patch = {
    status: updates.status,
    adminNote: cleanNote,
    updatedAt: now,
    resolvedAt: isClosed ? now : null,
    resolvedBy: isClosed ? adminUid.slice(0, 128) : null,
  };

  const runUpdate = async () => {
    trackFirestoreOp('contributions', 'write', 1, 'updateReportForAdmin');
    await updateDoc(doc(db, USER_REPORTS_COLLECTION, reportId), patch);
  };

  try {
    await runUpdate();
    return patch;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('contributions', err);
      throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
    }
    if (isPermissionDeniedError(err) && auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
        await runUpdate();
        return patch;
      } catch (retryErr) {
        if (isPermissionDeniedError(retryErr)) {
          throw new Error(REPORT_PERMISSION_ERROR_MESSAGE);
        }
        throw mapReportErrorToArabic(retryErr, 'تعذر تحديث البلاغ حالياً. يرجى المحاولة مرة أخرى.');
      }
    }
    throw mapReportErrorToArabic(err, 'تعذر تحديث البلاغ حالياً. يرجى المحاولة مرة أخرى.');
  }
}

export async function deleteReportForAdmin(reportId: string): Promise<void> {
  if (isFirestoreQuotaPaused()) {
    throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
  }
  const runDelete = async () => {
    trackFirestoreOp('contributions', 'write', 1, 'deleteReportForAdmin');
    await deleteDoc(doc(db, USER_REPORTS_COLLECTION, reportId));
  };

  try {
    await runDelete();
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('contributions', err);
      throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
    }
    if (isPermissionDeniedError(err) && auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
        await runDelete();
        return;
      } catch (retryErr) {
        if (isPermissionDeniedError(retryErr)) {
          throw new Error(REPORT_PERMISSION_ERROR_MESSAGE);
        }
        throw mapReportErrorToArabic(retryErr, 'تعذر حذف البلاغ حالياً. يرجى المحاولة مرة أخرى.');
      }
    }
    throw mapReportErrorToArabic(err, 'تعذر حذف البلاغ حالياً. يرجى المحاولة مرة أخرى.');
  }
}
