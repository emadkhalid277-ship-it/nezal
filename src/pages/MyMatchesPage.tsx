import React, { useState, useEffect, useMemo } from 'react';
import { User } from 'firebase/auth';
import {
  Trophy,
  Clock,
  Play,
  Trash2,
  Calendar,
  Layers,
  Users,
  CheckCircle2,
  Radio,
  Award,
  Search,
  X,
  Filter,
  RotateCcw,
  UserCircle,
} from 'lucide-react';
import { SubcategoryItem } from '../types/game';
import { UserGameMatch, MatchMode, MatchStatus } from '../types/match';
import {
  deleteMatchRecord,
  fetchAllMatchesForUser,
} from '../services/matchService';
import { syncMyProfileStats } from '../services/profileService';
import { UserMatchesStats } from '../components/UserMatchesStats';
import {
  AlertBanner,
  ConfirmDialog,
  EmptyState,
  LoadingState,
  StatusBadge,
  UI_CLASSES,
} from '../components/ui';

interface MyMatchesPageProps {
  user: User | null;
  subcategories?: SubcategoryItem[];
  onOpenAuthModal: () => void;
  onResumeMatch: (match: UserGameMatch) => void;
  onNavigateHome: () => void;
  onOpenMyProfile?: () => void;
}

export const MyMatchesPage: React.FC<MyMatchesPageProps> = ({
  user,
  subcategories = [],
  onOpenAuthModal,
  onResumeMatch,
  onNavigateHome,
  onOpenMyProfile,
}) => {
  const [matches, setMatches] = useState<UserGameMatch[]>([]);
  const [loading, setLoading] = useState(true);

  // Dual-axis multi-filtering states + search
  const [modeFilter, setModeFilter] = useState<'all' | MatchMode>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | MatchStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const subcategoryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    subcategories.forEach((s) => {
      if (s.id) map.set(s.id, s.name);
      if (s.name) map.set(s.name, s.name);
    });
    return map;
  }, [subcategories]);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setActionError(null);
    fetchAllMatchesForUser(user.uid)
      .then((data) => {
        setMatches(data);
        syncMyProfileStats(user, data, {
          resolveCategoryName: (token) => subcategoryNameMap.get(token) || token,
        }).catch(() => {});
      })
      .catch((err) => {
        console.error('Failed to load user matches:', err);
        setActionError('تعذر تحميل سجل المباريات. يرجى إعادة المحاولة.');
      })
      .finally(() => setLoading(false));
  }, [user, subcategoryNameMap]);

  const confirmDeleteMatch = async () => {
    if (!user || !confirmDeleteId) return;

    setDeletingId(confirmDeleteId);
    setActionError(null);
    try {
      await deleteMatchRecord(confirmDeleteId, user.uid);
      setMatches((prev) => prev.filter((m) => m.id !== confirmDeleteId));
      setConfirmDeleteId(null);
    } catch (err) {
      console.error('Failed to delete match:', err);
      setActionError('حدث خطأ أثناء حذف المباراة. يرجى المحاولة لاحقاً.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleResume = (match: UserGameMatch) => {
    setActionError(null);
    if (!match) {
      setActionError('بيانات هذه المباراة غير مكتملة أو غير قابلة للاستعادة.');
      return;
    }

    // Local match validation
    if (match.mode !== 'online' && (!Array.isArray(match.teams) || match.teams.length < 2)) {
      setActionError('بيانات هذه المباراة المحلية غير مكتملة.');
      return;
    }

    // Online match validation
    if (match.mode === 'online' && !match.roomCode) {
      setActionError('رمز غرفة المباراة الأونلاين غير متوفر للاستكمال.');
      return;
    }

    try {
      onResumeMatch(match);
    } catch (err: any) {
      console.error('Failed to resume match:', err);
      setActionError('تعذر استكمال المباراة. يرجى إعادة المحاولة.');
    }
  };

  // Accurate overall counts
  const totalCount = matches.length;
  const localCount = useMemo(
    () => matches.filter((m) => (m.mode || 'local') === 'local').length,
    [matches]
  );
  const onlineCount = useMemo(
    () => matches.filter((m) => m.mode === 'online').length,
    [matches]
  );
  const completedCount = useMemo(
    () => matches.filter((m) => m.status === 'completed').length,
    [matches]
  );
  const inProgressCount = useMemo(
    () => matches.filter((m) => m.status === 'in_progress').length,
    [matches]
  );

  // Composite Multi-Filter Logic (Mode + Status + Search working together simultaneously)
  const filteredMatches = useMemo(() => {
    return matches.filter((m) => {
      // 1. Mode Filter
      const actualMode = m.mode || (m.roomCode ? 'online' : 'local');
      if (modeFilter !== 'all' && actualMode !== modeFilter) {
        return false;
      }

      // 2. Status Filter
      if (statusFilter !== 'all' && m.status !== statusFilter) {
        return false;
      }

      // 3. Search Query
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const titleMatch = (m.matchTitle || '').toLowerCase().includes(q);
        const roomMatch = (m.roomCode || '').toLowerCase().includes(q);
        const teamsMatch = (m.teams || []).some((t) =>
          (t.name || '').toLowerCase().includes(q)
        );
        const categoriesMatch = (m.selectedSubcategories || []).some((cat) =>
          String(cat || '').toLowerCase().includes(q)
        );
        if (!titleMatch && !roomMatch && !teamsMatch && !categoriesMatch) {
          return false;
        }
      }

      return true;
    });
  }, [matches, modeFilter, statusFilter, searchQuery]);

  const hasActiveFilters =
    modeFilter !== 'all' || statusFilter !== 'all' || searchQuery.trim() !== '';

  const handleResetFilters = () => {
    setModeFilter('all');
    setStatusFilter('all');
    setSearchQuery('');
  };

  // Not signed in state
  if (!user) {
    return (
      <div className="max-w-[700px] mx-auto px-3 sm:px-6 py-8 md:py-16 text-center space-y-6">
        <div className="w-16 h-16 rounded-3xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/20 dark:border-[#5CE0A4]/30 text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center mx-auto">
          <Trophy className="w-8 h-8 text-[#F07842]" />
        </div>
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            سجل مبارياتي
          </h1>
          <p className="text-sm text-[#52574E] dark:text-[#B5BFB7] max-w-md mx-auto">
            سجّل دخولك لمشاهدة سجل جميع مبارياتك المحلية والأونلاين، ومتابعة المباريات غير المكتملة في أي وقت ومن أي جهاز.
          </p>
        </div>
        <div className="pt-2">
          <button
            type="button"
            onClick={onOpenAuthModal}
            className={`${UI_CLASSES.btnGreen} w-full sm:w-auto px-8 min-h-[48px] rounded-2xl shadow-sm`}
          >
            تسجيل الدخول / إنشاء حساب
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1040px] mx-auto px-3 sm:px-6 py-5 md:py-12 space-y-6 md:space-y-8">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#52574E] dark:text-[#B5BFB7]">
            <span>حساب اللاعب</span>
            <span>•</span>
            <span className="font-bold text-[#14543D] dark:text-[#5CE0A4]">{user.displayName || user.email}</span>
          </div>
          <h1 className="font-display text-2xl md:text-3xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            سجل مبارياتي
          </h1>
          <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7] mt-1">
            سجل شامل يجمع مبارياتك المحلية (على نفس الجهاز) والمباريات الأونلاين (عن بُعد) مع إمكانية استكمال أي مباراة في أي وقت.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenMyProfile && (
            <button
              type="button"
              onClick={onOpenMyProfile}
              className="min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 rounded-xl hover:bg-[#DDECE4] dark:hover:bg-[#1B4232] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <UserCircle className="w-4 h-4 text-[#F07842]" />
              <span>ملفي الشخصي</span>
            </button>
          )}
          <button
            type="button"
            onClick={onNavigateHome}
            className="min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl hover:bg-[#F7F8F1] dark:hover:bg-[#232D27] transition-colors cursor-pointer"
          >
            العودة للرئيسية
          </button>
        </div>
      </div>

      {/* Error alert if any */}
      {actionError && (
        <AlertBanner tone="error" onDismiss={() => setActionError(null)}>
          {actionError}
        </AlertBanner>
      )}

      {/* Interactive Stats Dashboard with Recharts */}
      <UserMatchesStats matches={matches} />

      {/* Multi-Filter Controls Section */}
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-3">
          <div className="flex items-center gap-2 text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            <Filter className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
            <span>تصفية وبحث المباريات</span>
            <span className="text-[11px] font-normal text-[#666B62] dark:text-[#8E9A92]">
              (يتم تطبيق الفلاتر والبحث معاً)
            </span>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-2 text-xs text-[#F07842] hover:text-[#D9632E] font-bold cursor-pointer self-start sm:self-center"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة تعيين الفلاتر</span>
            </button>
          )}
        </div>

        {/* Search Bar */}
        <div className="relative">
          <Search className="w-4 h-4 text-[#666B62] dark:text-[#8E9A92] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث باسم الفريق، عنوان المباراة، الفئات المختارة، أو رمز الغرفة..."
            aria-label="ابحث في سجل المباريات"
            className="w-full min-h-[44px] pr-10 pl-11 py-2.5 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] text-xs sm:text-sm text-[#1B1F1C] dark:text-[#F1F4EE] placeholder:text-[#666B62] dark:placeholder:text-[#8E9A92] focus:outline-none focus:border-[#F07842] focus:ring-2 focus:ring-[#F07842]/15 focus:bg-[#FFFFFF] dark:focus:bg-[#171E1A] transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="مسح البحث"
              className="absolute left-1 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-lg text-[#666B62] dark:text-[#8E9A92] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Dual Axis Filters Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          {/* Axis 1: Mode Filter (نوع المباراة) */}
          <div className="space-y-1.5">
            <span className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] block">
              نوع المباراة:
            </span>
            <div className="grid grid-cols-3 gap-1 sm:gap-1.5 bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setModeFilter('all')}
                className={`flex items-center justify-center gap-1 py-2 min-h-[44px] sm:min-h-[40px] px-1.5 sm:px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer tabular-nums ${
                  modeFilter === 'all'
                    ? 'bg-[#FFFFFF] dark:bg-[#171E1A] text-[#14543D] dark:text-[#5CE0A4] shadow-xs'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                }`}
              >
                <Layers className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                <span>الكل ({totalCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setModeFilter('local')}
                className={`flex items-center justify-center gap-1 py-2 min-h-[44px] sm:min-h-[40px] px-1.5 sm:px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer tabular-nums ${
                  modeFilter === 'local'
                    ? 'bg-[#FFFFFF] dark:bg-[#171E1A] text-[#14543D] dark:text-[#5CE0A4] shadow-xs'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                }`}
              >
                <Users className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4] shrink-0 hidden sm:inline" />
                <span>محلية ({localCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setModeFilter('online')}
                className={`flex items-center justify-center gap-1 py-2 min-h-[44px] sm:min-h-[40px] px-1.5 sm:px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer tabular-nums ${
                  modeFilter === 'online'
                    ? 'bg-[#FFFFFF] dark:bg-[#171E1A] text-[#F07842] shadow-xs'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                }`}
              >
                <Radio className="w-3.5 h-3.5 text-[#F07842] shrink-0 hidden sm:inline" />
                <span>أونلاين ({onlineCount})</span>
              </button>
            </div>
          </div>

          {/* Axis 2: Status Filter (حالة المباراة) */}
          <div className="space-y-1.5">
            <span className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] block">
              حالة المباراة:
            </span>
            <div className="grid grid-cols-3 gap-1 sm:gap-1.5 bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`flex items-center justify-center gap-1 py-2 min-h-[44px] sm:min-h-[40px] px-1.5 sm:px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                  statusFilter === 'all'
                    ? 'bg-[#FFFFFF] dark:bg-[#171E1A] text-[#14543D] dark:text-[#5CE0A4] shadow-xs'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                }`}
              >
                <span>الكل</span>
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter('completed')}
                className={`flex items-center justify-center gap-1 py-2 min-h-[44px] sm:min-h-[40px] px-1.5 sm:px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer tabular-nums ${
                  statusFilter === 'completed'
                    ? 'bg-[#FFFFFF] dark:bg-[#171E1A] text-emerald-700 dark:text-emerald-300 shadow-xs'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 hidden sm:inline" />
                <span>مكتملة ({completedCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter('in_progress')}
                className={`flex items-center justify-center gap-1 py-2 min-h-[44px] sm:min-h-[40px] px-1.5 sm:px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer tabular-nums ${
                  statusFilter === 'in_progress'
                    ? 'bg-[#FFFFFF] dark:bg-[#171E1A] text-amber-700 dark:text-amber-300 shadow-xs'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                }`}
              >
                <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0 hidden sm:inline" />
                <span>جارية ({inProgressCount})</span>
              </button>
            </div>
          </div>
        </div>

        {/* Active Results Summary */}
        <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7] pt-1">
          <div className="tabular-nums">
            يتم عرض{' '}
            <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{filteredMatches.length}</span> من
            أصل <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{matches.length}</span> مباراة
          </div>
          {hasActiveFilters && (
            <div className="text-[11px] text-[#14543D] dark:text-[#5CE0A4] font-bold">
              فلاتر مطبقة: {modeFilter !== 'all' ? (modeFilter === 'local' ? 'محلية' : 'أونلاين') : ''}
              {modeFilter !== 'all' && statusFilter !== 'all' ? ' + ' : ''}
              {statusFilter !== 'all' ? (statusFilter === 'completed' ? 'مكتملة' : 'غير مكتملة') : ''}
              {searchQuery.trim() ? ` (بحث: "${searchQuery}")` : ''}
            </div>
          )}
        </div>
      </div>

      {/* Loading state */}
      {loading ? (
        <LoadingState message="جاري تحميل سجل المباريات..." />
      ) : filteredMatches.length === 0 ? (
        <EmptyState
          icon={<Trophy className="w-6 h-6 text-[#F07842]" />}
          title="لا توجد مباريات تطابق الفلاتر المحددة"
          description={
            hasActiveFilters
              ? 'جرّب تغيير خيارات التصفية أو البحث للعثور على المباريات التي تبحث عنها.'
              : 'ابدأ مباراة جديدة محلياً أو أونلاين وستظهر هنا تلقائياً.'
          }
          action={
            hasActiveFilters ? (
              <button
                type="button"
                onClick={handleResetFilters}
                className={`${UI_CLASSES.btnGreen} text-xs`}
              >
                عرض جميع المباريات
              </button>
            ) : (
              <button
                type="button"
                onClick={onNavigateHome}
                className={`${UI_CLASSES.btnGreen} text-xs`}
              >
                بدء مباراة جديدة
              </button>
            )
          }
        />
      ) : (
        /* Matches List Grid */
        <div className="space-y-4">
          {filteredMatches.map((m) => {
            const isInProgress = m.status === 'in_progress';
            const isCompleted = m.status === 'completed';
            const isOnline = m.mode === 'online';

            let dateLabel = 'بتاريخ سابق';
            try {
              if (m.updatedAt?.toDate) {
                dateLabel = m.updatedAt.toDate().toLocaleDateString('ar-SA', {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                });
              } else if (m.updatedAt) {
                dateLabel = new Date(m.updatedAt).toLocaleDateString('ar-SA', {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                });
              } else if (m.createdAt?.toDate) {
                dateLabel = m.createdAt.toDate().toLocaleDateString('ar-SA', {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                });
              }
            } catch {
              // fallback
            }

            const matchTitle =
              m.matchTitle ||
              (m.teams?.length >= 2
                ? `${m.teams[0].name} ضد ${m.teams[1].name}`
                : isOnline
                ? 'مباراة نِزال أونلاين'
                : 'مباراة نِزال محلية');

            const shortCode = m.roomCode
              ? `#${m.roomCode}`
              : `#${m.id.replace('match_', '').replace('session-', '').slice(0, 8).toUpperCase()}`;

            const categoriesList = m.selectedSubcategories || [];

            return (
              <div
                key={m.id}
                className={`bg-[#FFFFFF] dark:bg-[#171E1A] border-2 rounded-2xl p-4 sm:p-5 md:p-6 space-y-4 transition-all shadow-xs ${
                  isInProgress
                    ? 'border-[#14543D]/40 dark:border-[#5CE0A4]/40 bg-[#F3F5E9]/20'
                    : 'border-[#E5E8DD] dark:border-[#2B3830]'
                }`}
              >
                {/* Match Card Top Row */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-display font-bold text-base text-[#1B1F1C] dark:text-[#F1F4EE]">
                        {matchTitle}
                      </h3>
                      <span className="font-mono text-xs text-[#52574E] dark:text-[#B5BFB7] bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] px-2 py-0.5 rounded-md font-bold">
                        {shortCode}
                      </span>

                      {/* Prominent Mode Badge */}
                      {isOnline ? (
                        <StatusBadge tone="orange">
                          <Radio className="w-3.5 h-3.5" />
                          <span>مباراة أونلاين</span>
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone="green">
                          <Users className="w-3.5 h-3.5" />
                          <span>مباراة محلية</span>
                        </StatusBadge>
                      )}

                      {/* Status Badge */}
                      {isInProgress ? (
                        <StatusBadge tone="amber">
                          <Clock className="w-3.5 h-3.5" />
                          <span>غير مكتملة</span>
                        </StatusBadge>
                      ) : isCompleted ? (
                        <StatusBadge tone="green">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>مكتملة</span>
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">
                          <span>متوقفة</span>
                        </StatusBadge>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-xs text-[#52574E] dark:text-[#B5BFB7]">
                      <Calendar className="w-3.5 h-3.5" />
                      <span>{dateLabel}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={deletingId === m.id}
                    onClick={() => setConfirmDeleteId(m.id)}
                    title="حذف من السجل"
                    aria-label="حذف المباراة من السجل"
                    className="min-w-[44px] min-h-[44px] text-rose-600 dark:text-rose-400 hover:text-rose-700 rounded-xl hover:bg-rose-50 flex items-center justify-center cursor-pointer transition-colors self-end sm:self-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {/* Teams & Scores Grid */}
                {Array.isArray(m.teams) && m.teams.length > 0 && (
                  <div className="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-4 gap-3">
                    {m.teams.map((t) => {
                      const isWinner = isCompleted && m.winnerTeamName === t.name;
                      return (
                        <div
                          key={t.id}
                          className={`p-3 rounded-xl border flex items-center justify-between ${
                            isWinner
                              ? 'bg-[#EAF2EE] dark:bg-[#143326] border-[#14543D]/30 dark:border-[#5CE0A4]/35 shadow-xs ring-1 ring-[#14543D]/20'
                              : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830]'
                          }`}
                        >
                          <div className="flex items-center gap-2 truncate">
                            <span
                              className="w-3.5 h-3.5 rounded-full shrink-0"
                              style={{ backgroundColor: t.color }}
                            />
                            <div className="truncate">
                              <span className="text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate block">
                                {t.name}
                              </span>
                              {isWinner && (
                                <span className="text-[10px] text-[#14543D] dark:text-[#5CE0A4] font-bold flex items-center gap-1">
                                  <Award className="w-3 h-3 text-[#F07842]" />
                                  <span>الفائز</span>
                                </span>
                              )}
                            </div>
                          </div>
                          <span className="font-mono text-base font-bold text-[#14543D] dark:text-[#5CE0A4] tabular-nums mr-2">
                            {t.score ?? 0}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Selected Categories Tags */}
                {categoriesList.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center gap-1.5 text-xs text-[#52574E] dark:text-[#B5BFB7] font-medium">
                      <Layers className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4]" />
                      <span>التصنيفات المختارة ({categoriesList.length}):</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {categoriesList.map((catName, idx) => (
                        <span
                          key={idx}
                          className="px-2.5 py-1 rounded-lg bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[11px] font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                        >
                          {catName}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Card Bottom Row: Winner / Questions info and Resume Button */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830]">
                  <div className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                    {isCompleted && m.winnerTeamName ? (
                      <span className="font-bold text-[#14543D] dark:text-[#5CE0A4] flex items-center gap-1.5">
                        <Trophy className="w-4 h-4 text-[#F07842]" />
                        <span>
                          الفريق الفائز: {m.winnerTeamName} بنتيجة {m.winnerScore ?? 0} نقطة
                        </span>
                      </span>
                    ) : (
                      <span>
                        تمت الإجابة عن {m.usedTileKeys?.length || m.totalQuestionsPlayed || 0} أسئلة حتى الآن
                      </span>
                    )}
                  </div>

                  {isInProgress && (
                    <button
                      type="button"
                      onClick={() => handleResume(m)}
                      className={`w-full sm:w-auto px-6 py-2.5 min-h-[44px] rounded-xl text-[#FFFFFF] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer shadow-sm transition-colors active:scale-[0.99] touch-manipulation ${
                        isOnline
                          ? 'bg-[#F07842] hover:bg-[#D9632E]'
                          : 'bg-[#14543D] hover:bg-[#0E3D2C]'
                      }`}
                    >
                      {isOnline ? (
                        <>
                          <Radio className="w-4 h-4 text-white" />
                          <span>العودة لغرفة الأونلاين ◀</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4 text-[#F07842] fill-current" />
                          <span>استكمال المباراة المحلية ◀</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmDeleteId !== null}
        onClose={() => setConfirmDeleteId(null)}
        onConfirm={confirmDeleteMatch}
        title="حذف سجل المباراة"
        message="هل أنت متأكد من رغبتك في حذف سجل هذه المباراة نهائياً؟ لا يمكن التراجع عن هذا الإجراء."
        confirmLabel="حذف المباراة"
        tone="danger"
        loading={deletingId !== null}
      />
    </div>
  );
};
