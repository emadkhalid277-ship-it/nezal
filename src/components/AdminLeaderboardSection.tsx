import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import {
  CustomLeaderboardEntry,
  DEFAULT_LEADERBOARD_SETTINGS,
  LeaderboardSettings,
  MAX_LEADERBOARD_CUSTOM_ENTRIES,
  MAX_LEADERBOARD_HIDDEN_NAMES,
  buildLeaderboardRanking,
  computeLeaderboardXp,
  deletePlayerProfileForAdmin,
  fetchAllPlayerProfilesForLeaderboardAdmin,
  fetchLeaderboardSettings,
  getLeaderboardExclusionReason,
  normalizeLeaderboardName,
  saveLeaderboardSettings,
  setPlayerProfileHideFlagForAdmin,
} from '../services/leaderboardService';
import type { PlayerProfile } from '../types/social';
import { PlayerAvatar } from './PlayerAvatar';
import { AlertBanner, EmptyState, LoadingState } from './ui';

interface AdminLeaderboardSectionProps {
  adminUid: string;
}

type PlayerFilterMode = 'all' | 'visible' | 'hidden' | 'duplicates';

interface CustomEntryFormState {
  id?: string;
  displayName: string;
  xp: string;
  wins: string;
  highestScore: string;
  titleLabel: string;
}

function emptyCustomForm(): CustomEntryFormState {
  return {
    displayName: '',
    xp: '500',
    wins: '5',
    highestScore: '1500',
    titleLabel: '',
  };
}

export const AdminLeaderboardSection: React.FC<AdminLeaderboardSectionProps> = ({
  adminUid,
}) => {
  const [settings, setSettings] = useState<LeaderboardSettings>({
    ...DEFAULT_LEADERBOARD_SETTINGS,
  });
  const [profiles, setProfiles] = useState<PlayerProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingUid, setDeletingUid] = useState<string | null>(null);
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [form, setForm] = useState<CustomEntryFormState>(emptyCustomForm());
  const [blockedNameInput, setBlockedNameInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<PlayerFilterMode>('all');

  const loadAll = async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const [loadedSettings, loadedProfiles] = await Promise.all([
        fetchLeaderboardSettings({ force: true }),
        fetchAllPlayerProfilesForLeaderboardAdmin(),
      ]);
      setSettings(loadedSettings);
      setProfiles(loadedProfiles);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر تحميل بيانات لوحة المتصدرين.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const persistSettings = async (
    next: Omit<LeaderboardSettings, 'id' | 'updatedBy' | 'updatedAt'>,
    successMsg: string
  ) => {
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await saveLeaderboardSettings(adminUid, next);
      setSettings(saved);
      setFeedback({ type: 'success', text: successMsg });
      return true;
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر حفظ التغييرات.',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const adminExcludeSet = useMemo(() => {
    const s = new Set<string>();
    if (adminUid) s.add(adminUid);
    return s;
  }, [adminUid]);

  const rankingAnalysis = useMemo(() => {
    return buildLeaderboardRanking(profiles, settings, 'xp', adminExcludeSet);
  }, [profiles, settings, adminExcludeSet]);

  const nameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of profiles) {
      const k = normalizeLeaderboardName(p.displayName || '');
      if (!k) continue;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return counts;
  }, [profiles]);

  const enrichedProfiles = useMemo(() => {
    return profiles
      .map((p) => {
        const reason = getLeaderboardExclusionReason(p, {
          excludeUids: adminExcludeSet,
          settings,
        });
        const isDuplicate = rankingAnalysis.duplicateUids.has(p.uid);
        const normName = normalizeLeaderboardName(p.displayName || '');
        const hasSameNamePeer = (nameCounts.get(normName) || 0) > 1;
        return {
          profile: p,
          reason,
          isDuplicate,
          hasSameNamePeer,
          isVisible: reason === null && !isDuplicate,
        };
      })
      .sort((a, b) => computeLeaderboardXp(b.profile) - computeLeaderboardXp(a.profile));
  }, [profiles, adminExcludeSet, settings, rankingAnalysis.duplicateUids, nameCounts]);

  const filteredRows = useMemo(() => {
    const q = normalizeLeaderboardName(searchQuery);
    return enrichedProfiles.filter((row) => {
      if (filterMode === 'visible' && !row.isVisible) return false;
      if (filterMode === 'hidden' && row.reason === null) return false;
      if (filterMode === 'duplicates' && !row.hasSameNamePeer && !row.isDuplicate) {
        return false;
      }
      if (!q) return true;
      const nameMatch = normalizeLeaderboardName(row.profile.displayName || '').includes(q);
      const uidMatch = row.profile.uid.toLowerCase().includes(searchQuery.trim().toLowerCase());
      return nameMatch || uidMatch;
    });
  }, [enrichedProfiles, filterMode, searchQuery]);

  const stats = useMemo(() => {
    const hiddenCount = enrichedProfiles.filter((r) => r.reason !== null).length;
    return {
      visibleTotal: rankingAnalysis.ranked.length,
      customCount: settings.customEntries.length,
      hiddenCount,
      duplicateCount: rankingAnalysis.duplicateUids.size,
    };
  }, [enrichedProfiles, rankingAnalysis, settings.customEntries.length]);

  const handleSaveCustomEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const displayName = form.displayName.trim();
    if (!displayName) {
      setFeedback({ type: 'error', text: 'يرجى كتابة اسم اللاعب أولاً.' });
      return;
    }
    const xp = Math.max(0, Math.round(Number(form.xp) || 0));
    const wins = Math.max(0, Math.round(Number(form.wins) || 0));
    const highestScore = Math.max(0, Math.round(Number(form.highestScore) || 0));
    const titleLabel = form.titleLabel.trim().slice(0, 60);

    let nextEntries: CustomLeaderboardEntry[];
    if (form.id) {
      nextEntries = settings.customEntries.map((entry) =>
        entry.id === form.id
          ? {
              ...entry,
              displayName: displayName.slice(0, 80),
              xp,
              wins,
              highestScore,
              ...(titleLabel ? { titleLabel } : { titleLabel: undefined }),
            }
          : entry
      );
    } else {
      if (settings.customEntries.length >= MAX_LEADERBOARD_CUSTOM_ENTRIES) {
        setFeedback({
          type: 'error',
          text: `وصلت للحد الأقصى (${MAX_LEADERBOARD_CUSTOM_ENTRIES}) للأسماء المضافة يدوياً.`,
        });
        return;
      }
      const newEntry: CustomLeaderboardEntry = {
        id: `custom_lb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        displayName: displayName.slice(0, 80),
        xp,
        wins,
        highestScore,
        ...(titleLabel ? { titleLabel } : {}),
        createdAt: Date.now(),
      };
      nextEntries = [newEntry, ...settings.customEntries];
    }

    const ok = await persistSettings(
      {
        hiddenUids: settings.hiddenUids,
        shownUids: settings.shownUids,
        hiddenNames: settings.hiddenNames,
        customEntries: nextEntries,
        dedupeByName: settings.dedupeByName,
      },
      form.id
        ? `تم تحديث «${displayName}» في لوحة المتصدرين.`
        : `تمت إضافة «${displayName}» إلى لوحة المتصدرين.`
    );
    if (ok) {
      setForm(emptyCustomForm());
    }
  };

  const handleDeleteCustomEntry = async (entry: CustomLeaderboardEntry) => {
    const nextEntries = settings.customEntries.filter((e) => e.id !== entry.id);
    await persistSettings(
      {
        hiddenUids: settings.hiddenUids,
        shownUids: settings.shownUids,
        hiddenNames: settings.hiddenNames,
        customEntries: nextEntries,
        dedupeByName: settings.dedupeByName,
      },
      `تم حذف «${entry.displayName}» من الأسماء المضافة يدوياً.`
    );
  };

  const handleAddBlockedName = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = blockedNameInput.trim().slice(0, 80);
    if (!clean) return;
    if (settings.hiddenNames.length >= MAX_LEADERBOARD_HIDDEN_NAMES) {
      setFeedback({
        type: 'error',
        text: `وصلت للحد الأقصى (${MAX_LEADERBOARD_HIDDEN_NAMES}) للأسماء المحظورة.`,
      });
      return;
    }
    const normNew = normalizeLeaderboardName(clean);
    if (settings.hiddenNames.some((n) => normalizeLeaderboardName(n) === normNew)) {
      setFeedback({ type: 'error', text: `الاسم «${clean}» محظور بالفعل.` });
      return;
    }
    const ok = await persistSettings(
      {
        hiddenUids: settings.hiddenUids,
        shownUids: settings.shownUids,
        hiddenNames: [...settings.hiddenNames, clean],
        customEntries: settings.customEntries,
        dedupeByName: settings.dedupeByName,
      },
      `تم إخفاء كل الحسابات المطابقة للاسم «${clean}» من المتصدرين.`
    );
    if (ok) setBlockedNameInput('');
  };

  const handleRemoveBlockedName = async (name: string) => {
    await persistSettings(
      {
        hiddenUids: settings.hiddenUids,
        shownUids: settings.shownUids,
        hiddenNames: settings.hiddenNames.filter((n) => n !== name),
        customEntries: settings.customEntries,
        dedupeByName: settings.dedupeByName,
      },
      `تمت إزالة «${name}» من قائمة الأسماء المخفية.`
    );
  };

  const handleHidePlayer = async (profile: PlayerProfile) => {
    const nextHidden = Array.from(new Set([...settings.hiddenUids, profile.uid]));
    const nextShown = settings.shownUids.filter((id) => id !== profile.uid);
    const normName = normalizeLeaderboardName(profile.displayName || '');
    const peerCount = normName ? nameCounts.get(normName) || 0 : 0;
    const ok = await persistSettings(
      {
        hiddenUids: nextHidden,
        shownUids: nextShown,
        hiddenNames: settings.hiddenNames,
        customEntries: settings.customEntries,
        dedupeByName: settings.dedupeByName,
      },
      peerCount > 1
        ? `تم إخفاء هذا الحساب لـ «${profile.displayName}». يوجد حساب آخر بنفس الاسم — يمكنك استخدام «حظر الاسم» لإخفاء الجميع.`
        : `تم إخفاء «${profile.displayName}» من لوحة المتصدرين.`
    );
    if (ok) {
      void setPlayerProfileHideFlagForAdmin(profile.uid, true);
    }
  };

  const handleHideAllByName = async (displayName: string) => {
    const clean = displayName.trim().slice(0, 80);
    if (!clean) return;
    const normTarget = normalizeLeaderboardName(clean);
    const matchingUids = profiles
      .filter((p) => normalizeLeaderboardName(p.displayName || '') === normTarget)
      .map((p) => p.uid);
    const nextHidden = Array.from(new Set([...settings.hiddenUids, ...matchingUids]));
    const nextShown = settings.shownUids.filter((id) => !matchingUids.includes(id));
    const alreadyBlocked = settings.hiddenNames.some(
      (n) => normalizeLeaderboardName(n) === normTarget
    );
    const nextHiddenNames = alreadyBlocked
      ? settings.hiddenNames
      : [...settings.hiddenNames, clean].slice(0, MAX_LEADERBOARD_HIDDEN_NAMES);
    const ok = await persistSettings(
      {
        hiddenUids: nextHidden,
        shownUids: nextShown,
        hiddenNames: nextHiddenNames,
        customEntries: settings.customEntries,
        dedupeByName: settings.dedupeByName,
      },
      `تم إخفاء وحظر جميع الحسابات باسم «${clean}» من لوحة المتصدرين.`
    );
    if (ok) {
      matchingUids.forEach((uid) => {
        if (uid !== adminUid) void setPlayerProfileHideFlagForAdmin(uid, true);
      });
    }
  };

  const handleShowPlayer = async (profile: PlayerProfile) => {
    const nextHidden = settings.hiddenUids.filter((id) => id !== profile.uid);
    const nextShown = Array.from(new Set([...settings.shownUids, profile.uid]));
    const ok = await persistSettings(
      {
        hiddenUids: nextHidden,
        shownUids: nextShown,
        hiddenNames: settings.hiddenNames,
        customEntries: settings.customEntries,
        dedupeByName: settings.dedupeByName,
      },
      `تم إظهار «${profile.displayName}» في لوحة المتصدرين.`
    );
    if (ok) {
      void setPlayerProfileHideFlagForAdmin(profile.uid, false);
    }
  };

  const handleToggleDedupe = async () => {
    const nextVal = !settings.dedupeByName;
    await persistSettings(
      {
        hiddenUids: settings.hiddenUids,
        shownUids: settings.shownUids,
        hiddenNames: settings.hiddenNames,
        customEntries: settings.customEntries,
        dedupeByName: nextVal,
      },
      nextVal
        ? 'تم تفعيل دمج الأسماء المتكررة تلقائياً.'
        : 'تم إيقاف دمج الأسماء المتكررة.'
    );
  };

  const handleConfirmDeleteProfile = async (profile: PlayerProfile) => {
    if (!profile.uid || profile.uid === adminUid) return;
    setDeletingUid(profile.uid);
    setFeedback(null);
    try {
      const nextHidden = Array.from(new Set([...settings.hiddenUids, profile.uid]));
      const nextShown = settings.shownUids.filter((id) => id !== profile.uid);
      const [deleteResult, settingsResult] = await Promise.allSettled([
        deletePlayerProfileForAdmin(profile.uid),
        saveLeaderboardSettings(adminUid, {
          hiddenUids: nextHidden,
          shownUids: nextShown,
          hiddenNames: settings.hiddenNames,
          customEntries: settings.customEntries,
          dedupeByName: settings.dedupeByName,
        }),
      ]);

      if (settingsResult.status === 'fulfilled') {
        setSettings(settingsResult.value);
      }

      if (deleteResult.status === 'fulfilled') {
        setProfiles((prev) => prev.filter((p) => p.uid !== profile.uid));
        setConfirmDeleteUid(null);
        const normName = normalizeLeaderboardName(profile.displayName || '');
        const remainingSameName = normName
          ? profiles.filter(
              (p) =>
                p.uid !== profile.uid &&
                normalizeLeaderboardName(p.displayName || '') === normName
            ).length
          : 0;
        setFeedback({
          type: 'success',
          text:
            remainingSameName > 0
              ? `تم حذف «${profile.displayName}» وإخفاء معرّفه من المتصدرين. يوجد ${remainingSameName} حساب آخر بنفس الاسم — يمكنك حظر الاسم بالكامل.`
              : `تم حذف ملف «${profile.displayName}» نهائياً وإخفاؤه من لوحة المتصدرين.`,
        });
      } else if (settingsResult.status === 'fulfilled') {
        setConfirmDeleteUid(null);
        void setPlayerProfileHideFlagForAdmin(profile.uid, true);
        setFeedback({
          type: 'success',
          text: `تم إخفاء «${profile.displayName}» من لوحة المتصدرين نهائياً (تعذر حذف الملف من قاعدة البيانات).`,
        });
      } else {
        const err = deleteResult.reason || settingsResult.reason;
        setFeedback({
          type: 'error',
          text: err?.message || 'تعذر حذف ملف اللاعب.',
        });
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر حذف ملف اللاعب.',
      });
    } finally {
      setDeletingUid(null);
    }
  };

  const reasonBadge = (
    reason: ReturnType<typeof getLeaderboardExclusionReason>,
    isDuplicate: boolean
  ) => {
    if (reason === 'admin') {
      return (
        <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
          مشرف (مخفي)
        </span>
      );
    }
    if (reason === 'manual_hidden') {
      return (
        <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
          مخفي يدوياً
        </span>
      );
    }
    if (reason === 'hidden_name') {
      return (
        <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
          اسم محظور
        </span>
      );
    }
    if (reason === 'profile_flag') {
      return (
        <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
          مخفي من الملف
        </span>
      );
    }
    if (reason === 'auto_bot') {
      return (
        <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
          تلقائي (آلي/تجريبي)
        </span>
      );
    }
    if (isDuplicate) {
      return (
        <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300">
          مكرر (مدموج)
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
        ظاهر بالمتصدرين
      </span>
    );
  };

  if (loading && profiles.length === 0) {
    return <LoadingState message="جاري تحميل إعدادات وحسابات لوحة المتصدرين..." />;
  }

  return (
    <div className="space-y-6">
      {feedback && (
        <AlertBanner tone={feedback.type === 'success' ? 'success' : 'error'}>
          <div className="flex items-center justify-between gap-2">
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
              aria-label="إغلاق الرسالة"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </AlertBanner>
      )}

      {/* KPI Row & Dedupe Toggle */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830]">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            الظاهرون حالياً
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
            {stats.visibleTotal}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830]">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            مضافون يدوياً
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-extrabold text-[#F07842]">
            {stats.customCount}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830]">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            حسابات مخفية
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-extrabold text-rose-600 dark:text-rose-400">
            {stats.hiddenCount}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830]">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            أسماء مكررة مدموجة
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl font-extrabold text-amber-600 dark:text-amber-400">
            {stats.duplicateCount}
          </div>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830]">
        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.dedupeByName}
            disabled={saving}
            onChange={() => void handleToggleDedupe()}
            className="w-4 h-4 accent-[#14543D] rounded cursor-pointer"
          />
          <div>
            <div className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              دمج الأسماء المتكررة تلقائياً
            </div>
            <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
              عند وجود أكثر من حساب بنفس الاسم يظهر صاحب أعلى نتيجة فقط في لوحة المتصدرين.
            </div>
          </div>
        </label>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadAll()}
          className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث القائمة</span>
        </button>
      </div>

      {/* 1. Manual Add/Edit Custom Entry */}
      <div className="p-5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-4">
        <div className="flex items-center gap-2">
          <Trophy className="w-5 h-5 text-[#F07842]" />
          <div>
            <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              إضافة أسماء إلى لوحة المتصدرين يدوياً
            </h3>
            <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
              أضف اسم لاعب مع نقاط الخبرة والانتصارات وأعلى نتيجة ليظهر مباشرة للجميع، أو عدّله واحذفه في أي وقت.
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveCustomEntry} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <input
            type="text"
            value={form.displayName}
            onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))}
            placeholder="اسم اللاعب *"
            maxLength={80}
            className="lg:col-span-2 min-h-[42px] px-3 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F9FAF6] dark:bg-[#111613] text-xs text-[#1B1F1C] dark:text-[#F1F4EE]"
          />
          <input
            type="number"
            min={0}
            value={form.xp}
            onChange={(e) => setForm((f) => ({ ...f, xp: e.target.value }))}
            placeholder="الخبرة XP"
            className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F9FAF6] dark:bg-[#111613] text-xs font-mono text-[#1B1F1C] dark:text-[#F1F4EE]"
          />
          <input
            type="number"
            min={0}
            value={form.wins}
            onChange={(e) => setForm((f) => ({ ...f, wins: e.target.value }))}
            placeholder="الانتصارات"
            className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F9FAF6] dark:bg-[#111613] text-xs font-mono text-[#1B1F1C] dark:text-[#F1F4EE]"
          />
          <input
            type="number"
            min={0}
            value={form.highestScore}
            onChange={(e) => setForm((f) => ({ ...f, highestScore: e.target.value }))}
            placeholder="أعلى نتيجة"
            className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F9FAF6] dark:bg-[#111613] text-xs font-mono text-[#1B1F1C] dark:text-[#F1F4EE]"
          />
          <input
            type="text"
            value={form.titleLabel}
            onChange={(e) => setForm((f) => ({ ...f, titleLabel: e.target.value }))}
            placeholder="اللقب (اختياري)"
            maxLength={60}
            className="lg:col-span-2 min-h-[42px] px-3 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F9FAF6] dark:bg-[#111613] text-xs text-[#1B1F1C] dark:text-[#F1F4EE]"
          />
          <div className="lg:col-span-4 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-5 py-2 rounded-xl bg-[#14543D] hover:bg-[#0F4230] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {form.id ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>{form.id ? 'حفظ التعديل' : 'إضافة للمتصدرين'}</span>
            </button>
            {form.id && (
              <button
                type="button"
                onClick={() => setForm(emptyCustomForm())}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] cursor-pointer"
              >
                إلغاء التعديل
              </button>
            )}
          </div>
        </form>

        {settings.customEntries.length > 0 && (
          <div className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl overflow-hidden">
            {settings.customEntries.map((entry) => (
              <div
                key={entry.id}
                className="px-3.5 py-3 flex flex-wrap items-center justify-between gap-3 bg-[#F9FAF6]/70 dark:bg-[#111613]/60"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <PlayerAvatar displayName={entry.displayName} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                        {entry.displayName}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-[#FEF2EC] dark:bg-[#3A231B] text-[#C24B18] dark:text-[#F69B71]">
                        مضاف يدوياً
                      </span>
                    </div>
                    <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] font-mono tabular-nums">
                      XP {entry.xp} · فوز {entry.wins} · أعلى نتيجة {entry.highestScore}
                      {entry.titleLabel ? ` · ${entry.titleLabel}` : ''}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      setForm({
                        id: entry.id,
                        displayName: entry.displayName,
                        xp: String(entry.xp),
                        wins: String(entry.wins),
                        highestScore: String(entry.highestScore),
                        titleLabel: entry.titleLabel || '',
                      })
                    }
                    className="min-h-[34px] px-3 py-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] bg-white dark:bg-[#171E1A] text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>تعديل</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleDeleteCustomEntry(entry)}
                    className="min-h-[34px] px-3 py-1 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 text-[11px] font-bold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Blocked Names List */}
      <div className="p-5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-3.5">
        <div className="flex items-center gap-2">
          <Ban className="w-5 h-5 text-rose-600 dark:text-rose-400" />
          <div>
            <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              حظر أسماء كاملة من لوحة المتصدرين
            </h3>
            <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
              أي حساب يحتوي على أحد هذه الأسماء (مثل «مضيف تجريبي») سيُخفى تلقائياً لدى جميع اللاعبين.
            </p>
          </div>
        </div>

        <form onSubmit={handleAddBlockedName} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={blockedNameInput}
            onChange={(e) => setBlockedNameInput(e.target.value)}
            placeholder="اكتب الاسم المراد إخفاؤه (مثلاً: مضيف تجريبي)..."
            maxLength={80}
            className="flex-1 min-h-[42px] px-3 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F9FAF6] dark:bg-[#111613] text-xs text-[#1B1F1C] dark:text-[#F1F4EE]"
          />
          <button
            type="submit"
            disabled={saving || !blockedNameInput.trim()}
            className="min-h-[42px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <EyeOff className="w-4 h-4" />
            <span>حظر وإخفاء الاسم</span>
          </button>
        </form>

        {settings.hiddenNames.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {settings.hiddenNames.map((name) => (
              <span
                key={name}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs font-bold text-rose-800 dark:text-rose-200"
              >
                <span>{name}</span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleRemoveBlockedName(name)}
                  className="p-0.5 rounded hover:bg-rose-200/70 dark:hover:bg-rose-900 cursor-pointer"
                  aria-label={`إزالة ${name}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 3. Registered Player Profiles Control Table */}
      <div className="p-5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#14543D] dark:text-[#5CE0A4]" />
            <div>
              <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                إدارة حسابات اللاعبين المسجّلة ({profiles.length})
              </h3>
              <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                تحكّم بإظهار أو إخفاء أي لاعب في لوحة المتصدرين أو احذف الحسابات التجريبية نهائياً.
              </p>
            </div>
          </div>

          <div className="relative min-w-[220px]">
            <Search className="w-4 h-4 text-[#666B62] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث بالاسم أو المعرّف..."
              className="w-full min-h-[40px] pr-9 pl-3 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F9FAF6] dark:bg-[#111613] text-xs text-[#1B1F1C] dark:text-[#F1F4EE]"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: `الكل (${enrichedProfiles.length})` },
              {
                id: 'visible',
                label: `الظاهرون (${enrichedProfiles.filter((r) => r.isVisible).length})`,
              },
              {
                id: 'hidden',
                label: `المخفيون (${enrichedProfiles.filter((r) => r.reason !== null).length})`,
              },
              {
                id: 'duplicates',
                label: `مكررون (${
                  enrichedProfiles.filter((r) => r.hasSameNamePeer || r.isDuplicate).length
                })`,
              },
            ] as Array<{ id: PlayerFilterMode; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                filterMode === tab.id
                  ? 'bg-[#14543D] text-white'
                  : 'bg-[#F3F5E9] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {filteredRows.length === 0 ? (
          <EmptyState
            icon={<Users className="w-6 h-6 text-[#666B62]" />}
            title="لا توجد حسابات مطابقة"
            description="جرّب تغيير البحث أو اختيار تصنيف آخر."
          />
        ) : (
          <div className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl overflow-hidden">
            {filteredRows.slice(0, 100).map(({ profile, reason, isDuplicate, hasSameNamePeer }) => {
              const isSelfAdmin = profile.uid === adminUid;
              const isHidden = reason !== null;
              return (
                <div
                  key={profile.uid}
                  className="px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F9FAF6] dark:hover:bg-[#111613]/60"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <PlayerAvatar
                      displayName={profile.displayName}
                      photoURL={profile.photoURL}
                      avatarPreset={profile.avatarPreset}
                      frameId={profile.rewards?.equippedFrameId}
                      size="sm"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                          {profile.displayName || 'بدون اسم'}
                        </span>
                        {reasonBadge(reason, isDuplicate)}
                      </div>
                      <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] font-mono tabular-nums flex flex-wrap gap-x-2">
                        <span>XP {computeLeaderboardXp(profile)}</span>
                        <span>فوز {profile.stats?.wins || 0}</span>
                        <span>أعلى {profile.stats?.highestScore || 0}</span>
                        <span className="text-[#8E9A92]">
                          {profile.uid.slice(0, 10)}…
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {!isSelfAdmin && hasSameNamePeer && !isHidden && profile.displayName && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleHideAllByName(profile.displayName)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-[11px] font-bold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>حظر الاسم بالكامل</span>
                      </button>
                    )}

                    {!isSelfAdmin && (
                      isHidden ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleShowPlayer(profile)}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>إظهار</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleHidePlayer(profile)}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-[11px] font-bold text-amber-800 dark:text-amber-300 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>إخفاء</span>
                        </button>
                      )
                    )}

                    {!isSelfAdmin && (
                      confirmDeleteUid === profile.uid ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingUid === profile.uid}
                            onClick={() => void handleConfirmDeleteProfile(profile)}
                            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>
                              {deletingUid === profile.uid ? 'جاري...' : 'تأكيد الحذف'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteUid(null)}
                            className="min-h-[34px] px-2 py-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] text-[11px] font-bold text-[#52574E] cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => setConfirmDeleteUid(profile.uid)}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-[11px] font-bold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </button>
                      )
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
