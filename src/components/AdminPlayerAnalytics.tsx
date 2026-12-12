import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  AreaChart,
  Area,
  CartesianGrid,
  Legend,
} from 'recharts';
import {
  Users,
  Trophy,
  Layers,
  TrendingUp,
  Search,
  RefreshCw,
  ArrowUpDown,
  BarChart3,
  PieChart as PieIcon,
  ShieldAlert,
  RotateCcw,
  Download,
  UserCheck,
  Target,
  Flame,
  Eye,
} from 'lucide-react';
import {
  AdminAnalyticsData,
  AdminCategoryStat,
  AdminPlayerExtras,
  AdminPlayerSummary,
  buildCanonicalMatches,
  CanonicalMatch,
  computeAdminAnalytics,
  fetchAdminPlayerExtrasForAdmin,
  fetchAllUsersMapForAdmin,
  fetchRawMatchCollectionsForAdmin,
  MatchModeFilter,
  subscribeToAdminMatchUpdates,
  TimeFilterOption,
  TimelineGranularity,
} from '../services/adminAnalyticsService';
import { formatPresenceLabel } from '../services/presenceService';
import { SubcategoryItem } from '../types/game';
import { AlertBanner } from './ui';
import { AdminPlayerDetailModal } from './AdminPlayerDetailModal';
import { useThemeMode } from '../services/themeService';

interface AdminPlayerAnalyticsProps {
  isAdmin?: boolean;
  subcategories?: SubcategoryItem[];
}

type PlayerSortField =
  | 'totalMatches'
  | 'localMatches'
  | 'onlineMatches'
  | 'winsCount'
  | 'lossesCount'
  | 'drawsCount'
  | 'winRate'
  | 'totalPointsScored'
  | 'bestWinStreak'
  | 'onlineAccuracyRate'
  | 'lastSeenAt'
  | 'lastPlayedAt'
  | 'registeredAt';

type LeaderboardTab =
  | 'mostPoints'
  | 'mostPlayed'
  | 'mostWins'
  | 'highestWinRate'
  | 'bestWinStreak'
  | 'highestAccuracy'
  | 'mostLocal'
  | 'mostOnline'
  | 'mostActiveLast30d';

type PlayerSegmentFilter =
  | 'active'
  | 'all_registered'
  | 'zero_matches'
  | 'both_modes'
  | 'online_only'
  | 'local_only';

export const AdminPlayerAnalytics: React.FC<AdminPlayerAnalyticsProps> = ({
  isAdmin = false,
  subcategories = [],
}) => {
  const { isDark } = useThemeMode();
  const chartGridStroke = isDark ? '#2B3830' : '#E5E8DD';
  const chartMutedTick = isDark ? '#B5BFB7' : '#52574E';
  const chartMainTick = isDark ? '#F1F4EE' : '#1B1F1C';
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const [canonicalMatches, setCanonicalMatches] = useState<CanonicalMatch[]>([]);
  const [usersMap, setUsersMap] = useState<Map<string, any>>(new Map());
  const [playerExtras, setPlayerExtras] = useState<AdminPlayerExtras | undefined>(
    undefined
  );

  // Global Filters
  const [modeFilter, setModeFilter] = useState<MatchModeFilter>('all');
  const [timeFilter, setTimeFilter] = useState<TimeFilterOption>('all');
  const [timelineGranularity, setTimelineGranularity] =
    useState<TimelineGranularity>('daily');

  // Leaderboard State
  const [leaderboardTab, setLeaderboardTab] =
    useState<LeaderboardTab>('mostPlayed');

  // Category Analytics State
  const [categoryModeView, setCategoryModeView] =
    useState<MatchModeFilter>('all');
  const [categoryListScope, setCategoryListScope] = useState<
    'all' | 'top' | 'bottom'
  >('all');
  const [categorySearchQuery, setCategorySearchQuery] = useState('');

  // Players Directory State
  const [playerSegment, setPlayerSegment] =
    useState<PlayerSegmentFilter>('active');
  const [playerSearchQuery, setPlayerSearchQuery] = useState('');
  const [includeUnclassifiedGuests, setIncludeUnclassifiedGuests] =
    useState(false);
  const [playerSortField, setPlayerSortField] =
    useState<PlayerSortField>('totalMatches');
  const [playerSortOrder, setPlayerSortOrder] = useState<'asc' | 'desc'>(
    'desc'
  );
  const [playerPage, setPlayerPage] = useState(1);
  const playersPerPage = 12;

  // Player Drill-down Modal
  const [selectedPlayer, setSelectedPlayer] =
    useState<AdminPlayerSummary | null>(null);

  const subcategoriesRef = React.useRef<SubcategoryItem[]>(subcategories);
  useEffect(() => {
    subcategoriesRef.current = subcategories;
  }, [subcategories]);

  const loadData = useCallback(
    async (forceRefresh = false) => {
      if (!isAdmin) return;
      try {
        setRefreshing(true);
        setLoadError(null);
        const [raw, uMap] = await Promise.all([
          fetchRawMatchCollectionsForAdmin(forceRefresh),
          fetchAllUsersMapForAdmin(forceRefresh),
        ]);
        const extras = await fetchAdminPlayerExtrasForAdmin(
          forceRefresh,
          raw.fallbackPresenceProfiles || []
        );
        const unified = buildCanonicalMatches(
          raw,
          uMap,
          subcategoriesRef.current
        );
        setCanonicalMatches(unified);
        setUsersMap(uMap);
        setPlayerExtras(extras);
        setLastSyncedAt(Date.now());
      } catch (err) {
        console.error('Failed to load admin analytics data:', err);
        setLoadError('تعذر تحميل إحصائيات اللاعبين من قاعدة البيانات.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isAdmin]
  );

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    loadData(false);
    const unsub = subscribeToAdminMatchUpdates(() => {
      loadData(false);
    });
    return () => unsub();
  }, [isAdmin, loadData]);

  // Compute Analytics dynamically from Mode + Time Filters + Extras
  const analytics: AdminAnalyticsData = useMemo(() => {
    return computeAdminAnalytics(
      canonicalMatches,
      usersMap,
      timeFilter,
      modeFilter,
      playerExtras
    );
  }, [canonicalMatches, usersMap, timeFilter, modeFilter, playerExtras]);

  // Active Match Timeline by selected granularity
  const activeMatchTimeline = useMemo(() => {
    if (timelineGranularity === 'weekly') return analytics.matchesTimelineWeekly;
    if (timelineGranularity === 'monthly')
      return analytics.matchesTimelineMonthly;
    return analytics.matchesTimelineDaily;
  }, [analytics, timelineGranularity]);

  // Active Leaderboard List
  const activeLeaderboard = useMemo(() => {
    return analytics.leaderboards[leaderboardTab] || [];
  }, [analytics.leaderboards, leaderboardTab]);

  // Categories Table filtered by Mode & Scope & Search
  const displayedCategories = useMemo(() => {
    let list: AdminCategoryStat[] = [...analytics.categoryStats];

    if (categoryModeView === 'local') {
      list = list
        .filter((c) => c.localSelectionCount > 0)
        .sort((a, b) => b.localSelectionCount - a.localSelectionCount);
    } else if (categoryModeView === 'online') {
      list = list
        .filter((c) => c.onlineSelectionCount > 0)
        .sort((a, b) => b.onlineSelectionCount - a.onlineSelectionCount);
    }

    if (categoryListScope === 'top') {
      list = list.slice(0, 10);
    } else if (categoryListScope === 'bottom') {
      list = [...list].reverse().slice(0, 10);
    }

    if (categorySearchQuery.trim()) {
      const q = categorySearchQuery.trim().toLowerCase();
      list = list.filter((c) => c.categoryName.toLowerCase().includes(q));
    }

    return list;
  }, [
    analytics.categoryStats,
    categoryModeView,
    categoryListScope,
    categorySearchQuery,
  ]);

  // Filtered and Sorted Players Directory
  const filteredPlayers = useMemo(() => {
    let list: AdminPlayerSummary[] = [];

    if (playerSegment === 'all_registered') {
      list =
        analytics.registeredAccountsAll.length > 0
          ? [...analytics.registeredAccountsAll]
          : [...analytics.players];
      if (includeUnclassifiedGuests) {
        const guestsOnly = analytics.players.filter(
          (p) => !p.isRegisteredAccount
        );
        list = [...list, ...guestsOnly];
      }
    } else if (playerSegment === 'zero_matches') {
      list = analytics.registeredAccountsAll.filter(
        (p) => p.totalMatches === 0
      );
    } else {
      const base = includeUnclassifiedGuests
        ? analytics.players
        : analytics.registeredPlayersOnly.length > 0
        ? analytics.registeredPlayersOnly
        : analytics.players;

      list = [...base];

      if (playerSegment === 'both_modes') {
        list = list.filter(
          (p) => p.localMatches > 0 && p.onlineMatches > 0
        );
      } else if (playerSegment === 'online_only') {
        list = list.filter(
          (p) => p.onlineMatches > 0 && p.localMatches === 0
        );
      } else if (playerSegment === 'local_only') {
        list = list.filter(
          (p) => p.localMatches > 0 && p.onlineMatches === 0
        );
      }
    }

    if (playerSearchQuery.trim()) {
      const q = playerSearchQuery.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.userName.toLowerCase().includes(q) ||
          p.userEmail.toLowerCase().includes(q) ||
          p.userId.toLowerCase().includes(q)
      );
    }

    list.sort((a, b) => {
      const rawA = a[playerSortField];
      const rawB = b[playerSortField];
      const valA =
        rawA === null || rawA === undefined ? -1 : Number(rawA) || 0;
      const valB =
        rawB === null || rawB === undefined ? -1 : Number(rawB) || 0;
      if (playerSortOrder === 'asc') {
        return valA - valB;
      }
      return valB - valA;
    });

    return list;
  }, [
    analytics.players,
    analytics.registeredPlayersOnly,
    analytics.registeredAccountsAll,
    playerSegment,
    includeUnclassifiedGuests,
    playerSearchQuery,
    playerSortField,
    playerSortOrder,
  ]);

  const totalPlayerPages = Math.max(
    1,
    Math.ceil(filteredPlayers.length / playersPerPage)
  );
  const paginatedPlayers = useMemo(() => {
    const start = (playerPage - 1) * playersPerPage;
    return filteredPlayers.slice(start, start + playersPerPage);
  }, [filteredPlayers, playerPage, playersPerPage]);

  const handleToggleSort = (field: PlayerSortField) => {
    if (playerSortField === field) {
      setPlayerSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setPlayerSortField(field);
      setPlayerSortOrder('desc');
    }
    setPlayerPage(1);
  };

  const formatDate = (millis: number | null | undefined) => {
    if (!millis) return '—';
    try {
      return new Date(millis).toLocaleDateString('ar-SA', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return '—';
    }
  };

  const formatDateTime = (millis: number | null | undefined) => {
    if (!millis) return '—';
    try {
      return new Date(millis).toLocaleDateString('ar-SA', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '—';
    }
  };

  const formatClock = (millis: number | null | undefined) => {
    if (!millis) return '—';
    try {
      return new Date(millis).toLocaleTimeString('ar-SA', {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '—';
    }
  };

  const handleExportPlayersCSV = () => {
    const headers = [
      'uid',
      'userName',
      'userEmail',
      'role',
      'presenceStatus',
      'registeredAt',
      'lastSeenAt',
      'totalMatches',
      'localMatches',
      'onlineMatches',
      'completedMatches',
      'completionRate',
      'winsCount',
      'lossesCount',
      'drawsCount',
      'winRate',
      'totalPointsScored',
      'avgPointsPerMatch',
      'highestMatchScore',
      'bestWinStreak',
      'currentWinStreak',
      'onlineQuestionsAnswered',
      'onlineCorrectAnswers',
      'onlineAccuracyRate',
      'mostPlayedCategory',
      'contributionsCount',
      'approvedContributionsCount',
      'customListsCount',
      'spectatedMatchesCount',
    ];

    const escapeCsv = (val: string | number | null | undefined) =>
      `"${String(val ?? '').replace(/"/g, '""')}"`;

    const rows = filteredPlayers.map((p) => [
      p.userId,
      p.userName,
      p.userEmail,
      p.role,
      p.presenceStatus,
      p.registeredAt ? new Date(p.registeredAt).toISOString() : '',
      p.lastSeenAt ? new Date(p.lastSeenAt).toISOString() : '',
      p.totalMatches,
      p.localMatches,
      p.onlineMatches,
      p.completedMatches,
      p.completionRate,
      p.winsCount,
      p.lossesCount,
      p.drawsCount,
      p.winRate,
      p.totalPointsScored,
      p.avgPointsPerMatch,
      p.highestMatchScore,
      p.bestWinStreak,
      p.currentWinStreak,
      p.onlineQuestionsAnswered,
      p.onlineCorrectAnswers,
      p.onlineAccuracyRate ?? '',
      p.mostPlayedCategory,
      p.contributionsCount,
      p.approvedContributionsCount,
      p.customListsCount,
      p.spectatedMatchesCount,
    ]);

    const csvContent =
      '\uFEFF' +
      [
        headers.map(escapeCsv).join(','),
        ...rows.map((r) => r.map(escapeCsv).join(',')),
      ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nizal-players-stats-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Security guard: Admin only
  if (!isAdmin) {
    return (
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-12 text-center space-y-3">
        <ShieldAlert className="w-8 h-8 text-[#DC2626] mx-auto" />
        <h3 className="font-display text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
          وصول مقيّد للمشرفين فقط
        </h3>
        <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
          بيانات وإحصائيات اللاعبين محمية بصلاحيات المشرف المعتمدة في Firebase.
        </p>
      </div>
    );
  }

  // Loading Skeleton matching layout geometry
  if (loading) {
    return (
      <div
        className="space-y-6"
        aria-busy="true"
        aria-label="جاري تحميل تحليلات اللاعبين"
      >
        <div className="h-24 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 12 }).map((_, i) => (
            <div
              key={i}
              className="h-24 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl" />
          <div className="h-72 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl" />
        </div>
      </div>
    );
  }

  const topLocalCategory = analytics.topCategoriesLocal[0];
  const topOnlineCategory = analytics.topCategoriesOnline[0];
  const guestPlayersCount =
    analytics.players.length - analytics.registeredPlayersOnly.length;
  const zeroMatchFilterCount = analytics.registeredAccountsAll.filter(
    (p) => p.totalMatches === 0
  ).length;

  return (
    <div className="space-y-8">
      {/* 1. Header & Unified Filter Bar */}
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 md:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#52574E] dark:text-[#B5BFB7]">
              <span className="font-bold text-[#14543D] dark:text-[#5CE0A4]">إحصائيات المنصة</span>
              <span aria-hidden="true">·</span>
              <span>محلي وأونلاين موحّد</span>
              <span aria-hidden="true">·</span>
              <span>تحديث عند الطلب (محسّن للحصة)</span>
              {lastSyncedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    آخر مزامنة {formatClock(lastSyncedAt)}
                  </span>
                </>
              )}
            </div>
            <h2 className="font-display text-xl md:text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              إحصائيات اللاعبين والمباريات والفئات
            </h2>
            <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
              تحليل موحّد للحسابات المسجلة واللاعبين المشاركين في المباريات المحلية والأونلاين مع النقاط، الدقة، سلاسل الانتصار، والملف التفصيلي لكل لاعب.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(modeFilter !== 'all' || timeFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setModeFilter('all');
                  setTimeFilter('all');
                  setPlayerPage(1);
                }}
                className="min-h-[44px] sm:min-h-[38px] px-3 py-2 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F3F5E9] dark:bg-[#1E2722] hover:bg-[#E5E8DD]/60 text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#F07842]" />
                <span>إعادة الضبط</span>
              </button>
            )}

            <button
              type="button"
              disabled={filteredPlayers.length === 0}
              onClick={handleExportPlayersCSV}
              className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-lg bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] hover:bg-[#F3F5E9] dark:hover:bg-[#1E2722] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5 text-[#F07842]" />
              <span>تصدير CSV</span>
            </button>

            <button
              type="button"
              disabled={refreshing}
              onClick={() => loadData(true)}
              className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-lg bg-[#14543D] hover:bg-[#0E3F2D] text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              />
              <span>تحديث البيانات</span>
            </button>
          </div>
        </div>

        {/* Mode & Time Controls Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-3 border-t border-[#E5E8DD] dark:border-[#2B3830]">
          {/* Mode Filter */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">نوع اللعب:</span>
            <div className="flex flex-wrap items-center gap-1 bg-[#F3F5E9] dark:bg-[#1E2722] p-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830]">
              {(
                [
                  { id: 'all', label: 'جميع المباريات' },
                  { id: 'local', label: 'المحلية فقط' },
                  { id: 'online', label: 'الأونلاين فقط' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setModeFilter(opt.id);
                    setPlayerPage(1);
                  }}
                  className={`min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    modeFilter === opt.id
                      ? 'bg-[#14543D] text-white'
                      : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Time Window Filter */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
              الفترة الزمنية:
            </span>
            <div className="flex flex-wrap items-center gap-1 bg-[#F3F5E9] dark:bg-[#1E2722] p-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830]">
              {(
                [
                  { id: '7d', label: 'آخر 7 أيام' },
                  { id: '30d', label: 'آخر 30 يوماً' },
                  { id: '90d', label: 'آخر 90 يوماً' },
                  { id: 'all', label: 'جميع الأوقات' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setTimeFilter(opt.id);
                    setPlayerPage(1);
                  }}
                  className={`min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    timeFilter === opt.id
                      ? 'bg-[#1B1F1C] dark:bg-[#26322B] text-white'
                      : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loadError && (
          <AlertBanner tone="error" onDismiss={() => setLoadError(null)}>
            {loadError}
          </AlertBanner>
        )}
      </div>

      {/* 2A. Player Lifecycle & Performance Insights Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7]">
            <span>إجمالي الحسابات المسجلة</span>
            <Users className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4]" />
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            {analytics.kpis.totalRegisteredAccounts}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
            نشط 7ي: {analytics.kpis.activePlayersLast7d} · 30ي:{' '}
            {analytics.kpis.activePlayersLast30d}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7]">
            <span>اللاعبون العائدون (2+ مباراة)</span>
            <UserCheck className="w-3.5 h-3.5 text-[#16A34A]" />
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#14543D] dark:text-[#5CE0A4]">
            {analytics.kpis.returningPlayersCount}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
            معدل الاحتفاظ {analytics.kpis.returningPlayersRate}%
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7]">
            <span>متوسط النقاط ودقة الأونلاين</span>
            <Target className="w-3.5 h-3.5 text-[#F07842]" />
          </div>
          <div className="flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-bold text-[#F07842]">
              {analytics.kpis.overallAvgPointsPerMatch}
            </span>
            <span className="text-xs text-[#52574E] dark:text-[#B5BFB7]">نقطة</span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
            دقة الأونلاين:{' '}
            {analytics.kpis.overallOnlineAccuracyRate !== null
              ? `${analytics.kpis.overallOnlineAccuracyRate}% (${analytics.kpis.overallOnlineQuestionsAnswered} س)`
              : '—'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7]">
            <span>متصلون الآن / بلا مباريات</span>
            <Eye className="w-3.5 h-3.5 text-[#52574E] dark:text-[#B5BFB7]" />
          </div>
          <div className="flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-bold text-[#16A34A]">
              {analytics.kpis.currentlyOnlineCount}
            </span>
            <span className="text-xs text-[#52574E] dark:text-[#B5BFB7]">/</span>
            <span className="text-lg font-bold text-[#52574E] dark:text-[#B5BFB7]">
              {analytics.kpis.zeroMatchRegisteredCount}
            </span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
            مشاهدات الغرف: {analytics.kpis.totalSpectatorsJoins}
          </div>
        </div>
      </div>

      {/* 2B. Local + Online Unified & Separated KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <span className="text-xs text-[#52574E] dark:text-[#B5BFB7] block">
            إجمالي جميع المباريات
          </span>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            {analytics.kpis.totalMatches}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] font-mono tabular-nums">
            محلي {analytics.kpis.totalLocalMatches} · أونلاين{' '}
            {analytics.kpis.totalOnlineMatches}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <span className="text-xs text-[#52574E] dark:text-[#B5BFB7] block">
            المباريات المحلية
          </span>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#14543D] dark:text-[#5CE0A4]">
            {analytics.kpis.totalLocalMatches}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
            لعب جماعي على نفس الجهاز
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <span className="text-xs text-[#52574E] dark:text-[#B5BFB7] block">
            المباريات الأونلاين
          </span>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#F07842]">
            {analytics.kpis.totalOnlineMatches}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">غرف التحدي عن بُعد</div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <span className="text-xs text-[#52574E] dark:text-[#B5BFB7] block">
            المكتملة / غير المكتملة
          </span>
          <div className="flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-bold text-[#16A34A]">
              {analytics.kpis.completedMatches}
            </span>
            <span className="text-xs text-[#52574E] dark:text-[#B5BFB7]">/</span>
            <span className="text-lg font-bold text-[#D97706]">
              {analytics.kpis.incompleteMatches}
            </span>
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] font-mono tabular-nums">
            نسبة الإتمام {analytics.kpis.completionRate}%
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <span className="text-xs text-[#52574E] dark:text-[#B5BFB7] block">
            اللاعبون المشاركون (النشطون)
          </span>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#14543D] dark:text-[#5CE0A4]">
            {analytics.kpis.totalUniquePlayers}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] font-mono tabular-nums">
            متوسط {analytics.kpis.avgMatchesPerPlayer} مباراة للاعب
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <span className="text-xs text-[#52574E] dark:text-[#B5BFB7] block">
            مشاركو المباريات المحلية
          </span>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            {analytics.kpis.localPlayersCount}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
            حسابات فريدة في الوضع المحلي
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <span className="text-xs text-[#52574E] dark:text-[#B5BFB7] block">
            مشاركو المباريات الأونلاين
          </span>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            {analytics.kpis.onlinePlayersCount}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
            حسابات فريدة في غرف الأونلاين
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <span className="text-xs text-[#52574E] dark:text-[#B5BFB7] block">
            البيانات القديمة / غير المصنفة
          </span>
          <div className="font-mono tabular-nums text-2xl font-bold text-[#52574E] dark:text-[#B5BFB7]">
            {analytics.kpis.unclassifiedMatchesCount}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
            مباريات محفوظة بدون حساب أو تصنيف
          </div>
        </div>
      </div>

      {/* 3. Recharts Visual Analytics (8 Charts including Player Retention & Mode Split) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Chart 1: Match Growth Trend (Daily / Weekly / Monthly) */}
        <div className="lg:col-span-8 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
              <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                تطور عدد المباريات (المحلية والأونلاين)
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-1 bg-[#F3F5E9] dark:bg-[#1E2722] p-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] self-start sm:self-center">
              {(
                [
                  { id: 'daily', label: 'يومي' },
                  { id: 'weekly', label: 'أسبوعي' },
                  { id: 'monthly', label: 'شهري' },
                ] as const
              ).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setTimelineGranularity(g.id)}
                  className={`min-h-[44px] sm:min-h-[32px] px-3 sm:px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    timelineGranularity === g.id
                      ? 'bg-[#FFFFFF] dark:bg-[#171E1A] text-[#14543D] dark:text-[#5CE0A4]'
                      : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          {activeMatchTimeline.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#52574E] dark:text-[#B5BFB7]">
              لا توجد بيانات مباريات كافية لعرض التطور الزمني في هذه الفترة.
            </div>
          ) : (
            <div className="h-64 w-full min-w-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={activeMatchTimeline}
                  margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="localAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#14543D" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#14543D" stopOpacity={0.0} />
                    </linearGradient>
                    <linearGradient id="onlineAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F07842" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#F07842" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} />
                  <XAxis
                    dataKey="dateLabel"
                    tick={{ fontSize: 11, fill: chartMutedTick }}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: chartMutedTick }}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null;
                      const row = payload[0].payload;
                      return (
                        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-lg p-3 text-right text-xs space-y-1">
                          <p className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{label}</p>
                          <p className="font-mono tabular-nums text-[#1B1F1C] dark:text-[#F1F4EE]">
                            الإجمالي: {row.totalCount}
                          </p>
                          <p className="font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4]">
                            محلية: {row.localCount}
                          </p>
                          <p className="font-mono tabular-nums text-[#F07842]">
                            أونلاين: {row.onlineCount}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Area
                    type="monotone"
                    dataKey="localCount"
                    name="المحلية"
                    stroke="#14543D"
                    strokeWidth={2}
                    fill="url(#localAreaGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="onlineCount"
                    name="الأونلاين"
                    stroke="#F07842"
                    strokeWidth={2}
                    fill="url(#onlineAreaGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 2: Completed vs Incomplete Ratio */}
        <div className="lg:col-span-4 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PieIcon className="w-4 h-4 text-[#F07842]" />
              <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                نسبة المكتملة وغير المكتملة
              </h3>
            </div>
            <span className="font-mono tabular-nums text-xs text-[#52574E] dark:text-[#B5BFB7]">
              {analytics.kpis.totalMatches} مباراة
            </span>
          </div>

          {analytics.completionPieData.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#52574E] dark:text-[#B5BFB7]">
              لا توجد مباريات بعد.
            </div>
          ) : (
            <div className="h-52 w-full min-w-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0];
                      return (
                        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-lg p-2.5 text-right text-xs">
                          <p className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{d.name}</p>
                          <p
                            className="font-mono tabular-nums font-bold"
                            style={{ color: d.payload.fill }}
                          >
                            {d.value} مباراة
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Pie
                    data={analytics.completionPieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={76}
                    paddingAngle={4}
                    dataKey="value"
                  >
                    {analytics.completionPieData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.fill} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830] text-xs font-mono tabular-nums">
            <span className="text-[#16A34A] font-bold">
              مكتملة: {analytics.kpis.completedMatches} (
              {analytics.kpis.completionRate}%)
            </span>
            <span className="text-[#D97706] font-bold">
              غير مكتملة: {analytics.kpis.incompleteMatches}
            </span>
          </div>
        </div>

        {/* Chart 3: Player Growth Over Time */}
        <div className="lg:col-span-6 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
              <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                نمو عدد الحسابات واللاعبين (التراكمي)
              </h3>
            </div>
            <span className="font-mono tabular-nums text-xs text-[#52574E] dark:text-[#B5BFB7]">
              الإجمالي: {analytics.kpis.totalRegisteredAccounts}
            </span>
          </div>

          {analytics.playerGrowthTimeline.length === 0 ? (
            <div className="py-14 text-center text-xs text-[#52574E] dark:text-[#B5BFB7]">
              لا توجد بيانات تسجيل زمنية كافية للرسم البياني.
            </div>
          ) : (
            <div className="h-60 w-full min-w-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={analytics.playerGrowthTimeline}
                  margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient
                      id="playerGrowthGrad"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="5%" stopColor="#14543D" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#14543D" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} />
                  <XAxis
                    dataKey="dateLabel"
                    tick={{ fontSize: 11, fill: chartMutedTick }}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: chartMutedTick }}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null;
                      const row = payload[0].payload;
                      return (
                        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-lg p-3 text-right text-xs space-y-1">
                          <p className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{label}</p>
                          <p className="font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4] font-bold">
                            إجمالي الحسابات: {row.cumulativePlayers}
                          </p>
                          <p className="font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                            حسابات جديدة في هذا اليوم: +{row.newPlayers}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="cumulativePlayers"
                    name="إجمالي الحسابات"
                    stroke="#14543D"
                    strokeWidth={2.5}
                    fill="url(#playerGrowthGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 4: Local vs Online Matches Comparison */}
        <div className="lg:col-span-6 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#F07842]" />
              <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                مقارنة المباريات المحلية مقابل الأونلاين
              </h3>
            </div>
            <span className="text-xs text-[#52574E] dark:text-[#B5BFB7]">الوضعان معاً</span>
          </div>

          <div className="h-60 w-full min-w-0" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.localVsOnlineChartData}
                margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} />
                <XAxis
                  dataKey="metric"
                  tick={{ fontSize: 11, fill: chartMainTick }}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: chartMutedTick }}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    return (
                      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-lg p-3 text-right text-xs space-y-1">
                        <p className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{label}</p>
                        {payload.map((p: any, i: number) => (
                          <p
                            key={i}
                            className="font-mono tabular-nums font-bold"
                            style={{ color: p.fill }}
                          >
                            {p.name}: {p.value}
                          </p>
                        ))}
                      </div>
                    );
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar
                  dataKey="local"
                  name="المحلية"
                  fill="#14543D"
                  radius={[6, 6, 0, 0]}
                  barSize={22}
                />
                <Bar
                  dataKey="online"
                  name="الأونلاين"
                  fill="#F07842"
                  radius={[6, 6, 0, 0]}
                  barSize={22}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 5: Player Engagement Depth (Frequency Distribution) */}
        <div className="lg:col-span-6 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-[#F07842]" />
              <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                توزيع نشاط اللاعبين (معدل التكرار والاحتفاظ)
              </h3>
            </div>
            <span className="font-mono tabular-nums text-xs text-[#52574E] dark:text-[#B5BFB7]">
              احتفاظ {analytics.kpis.returningPlayersRate}%
            </span>
          </div>

          <div className="h-60 w-full min-w-0" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.playerEngagementDistribution}
                margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} />
                <XAxis
                  dataKey="bucketLabel"
                  tick={{ fontSize: 11, fill: chartMainTick }}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: chartMutedTick }}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0].payload;
                    return (
                      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-lg p-3 text-right text-xs space-y-1">
                        <p className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                          {row.bucketLabel}
                        </p>
                        <p
                          className="font-mono tabular-nums font-bold"
                          style={{ color: row.fill }}
                        >
                          {row.count} حساب
                        </p>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="count" name="عدد الحسابات" radius={[6, 6, 0, 0]} barSize={28}>
                  {analytics.playerEngagementDistribution.map((entry, idx) => (
                    <Cell key={idx} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 6: Player Mode Preference Split */}
        <div className="lg:col-span-6 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PieIcon className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
              <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                توزيع أنماط اللعب بين الحسابات
              </h3>
            </div>
            <span className="font-mono tabular-nums text-xs text-[#52574E] dark:text-[#B5BFB7]">
              {analytics.kpis.totalRegisteredAccounts} حساب
            </span>
          </div>

          {analytics.playerModeSplit.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#52574E] dark:text-[#B5BFB7]">
              لا توجد بيانات كافية لتوزيع الأنماط.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div className="h-52 w-full min-w-0" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const d = payload[0];
                        return (
                          <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-lg p-2.5 text-right text-xs">
                            <p className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{d.name}</p>
                            <p
                              className="font-mono tabular-nums font-bold"
                              style={{ color: d.payload.fill }}
                            >
                              {d.value} حساب
                            </p>
                          </div>
                        );
                      }}
                    />
                    <Pie
                      data={analytics.playerModeSplit}
                      cx="50%"
                      cy="50%"
                      innerRadius={44}
                      outerRadius={72}
                      paddingAngle={3}
                      dataKey="value"
                    >
                      {analytics.playerModeSplit.map((entry, idx) => (
                        <Cell key={idx} fill={entry.fill} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="space-y-2.5 text-xs">
                {analytics.playerModeSplit.map((item) => (
                  <div
                    key={item.name}
                    className="flex items-center justify-between border-b border-[#E5E8DD] dark:border-[#2B3830] pb-2 last:border-b-0 last:pb-0"
                  >
                    <span className="flex items-center gap-2 font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: item.fill }}
                      />
                      <span>{item.name}</span>
                    </span>
                    <span className="font-mono tabular-nums font-bold text-[#52574E] dark:text-[#B5BFB7]">
                      {item.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Chart 7: Most Played Categories (Stacked Local + Online) */}
        <div className="lg:col-span-6 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
              <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                أكثر 10 فئات لعباً (محلي + أونلاين)
              </h3>
            </div>
            <span className="font-mono tabular-nums text-xs text-[#52574E] dark:text-[#B5BFB7]">
              {analytics.categoryStats.length} فئة
            </span>
          </div>

          {analytics.topCategoriesAll.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#52574E] dark:text-[#B5BFB7]">
              لا توجد اختيارات فئات مسجلة في هذه الفترة.
            </div>
          ) : (
            <div className="h-72 w-full min-w-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analytics.topCategoriesAll}
                  layout="vertical"
                  margin={{ top: 6, right: 16, left: 20, bottom: 6 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    horizontal={false}
                    stroke={chartGridStroke}
                  />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: chartMutedTick }}
                  />
                  <YAxis
                    dataKey="categoryName"
                    type="category"
                    width={120}
                    tick={{ fontSize: 11, fill: chartMainTick, fontWeight: 600 }}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload as AdminCategoryStat;
                      return (
                        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-lg p-3 text-right text-xs space-y-1">
                          <p className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                            {d.categoryName}
                          </p>
                          <p className="font-mono tabular-nums text-[#1B1F1C] dark:text-[#F1F4EE] font-bold">
                            الإجمالي: {d.selectionCount} ({d.selectionPercentage}
                            %)
                          </p>
                          <p className="font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4]">
                            في المحلية: {d.localSelectionCount}
                          </p>
                          <p className="font-mono tabular-nums text-[#F07842]">
                            في الأونلاين: {d.onlineSelectionCount}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="localSelectionCount"
                    name="محلية"
                    stackId="cat"
                    fill="#14543D"
                    barSize={16}
                  />
                  <Bar
                    dataKey="onlineSelectionCount"
                    name="أونلاين"
                    stackId="cat"
                    fill="#F07842"
                    radius={[0, 6, 6, 0]}
                    barSize={16}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 8: Top Active Players Ranking */}
        <div className="lg:col-span-6 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4 text-[#F07842]" />
              <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                ترتيب أكثر اللاعبين نشاطاً
              </h3>
            </div>
            <span className="text-xs text-[#52574E] dark:text-[#B5BFB7]">أعلى 8 لاعبين</span>
          </div>

          {analytics.topActivePlayersChartData.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#52574E] dark:text-[#B5BFB7]">
              لا توجد مشاركات لاعبين في هذه الفترة.
            </div>
          ) : (
            <div className="h-72 w-full min-w-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analytics.topActivePlayersChartData}
                  layout="vertical"
                  margin={{ top: 6, right: 16, left: 20, bottom: 6 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    horizontal={false}
                    stroke={chartGridStroke}
                  />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: chartMutedTick }}
                  />
                  <YAxis
                    dataKey="name"
                    type="category"
                    width={110}
                    tick={{ fontSize: 11, fill: chartMainTick, fontWeight: 600 }}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload;
                      return (
                        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-lg p-3 text-right text-xs space-y-1">
                          <p className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{d.name}</p>
                          <p className="font-mono tabular-nums font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                            إجمالي المباريات: {d.totalMatches}
                          </p>
                          <p className="font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4]">
                            محلية: {d.localMatches}
                          </p>
                          <p className="font-mono tabular-nums text-[#F07842]">
                            أونلاين: {d.onlineMatches}
                          </p>
                          <p className="font-mono tabular-nums text-[#16A34A]">
                            الانتصارات: {d.winsCount}
                          </p>
                          <p className="font-mono tabular-nums text-[#F07842]">
                            النقاط: {d.totalPointsScored}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="localMatches"
                    name="محلية"
                    stackId="plr"
                    fill="#14543D"
                    barSize={16}
                  />
                  <Bar
                    dataKey="onlineMatches"
                    name="أونلاين"
                    stackId="plr"
                    fill="#F07842"
                    radius={[0, 6, 6, 0]}
                    barSize={16}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* 4. Player Leaderboards Section (قوائم المتصدرين الموسعة) */}
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 md:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-4">
          <div className="space-y-0.5">
            <h3 className="font-display text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              ترتيب اللاعبين (قوائم المتصدرين)
            </h3>
            <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
              اضغط على أي لاعب لعرض ملفه التفصيلي وسجل مبارياته ونقاطه وسلاسل فوزه.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 bg-[#F3F5E9] dark:bg-[#1E2722] p-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830]">
            {(
              [
                { id: 'mostPlayed', label: 'الأكثر لعباً' },
                { id: 'mostPoints', label: 'الأكثر نقاطاً' },
                { id: 'mostWins', label: 'الأكثر انتصاراً' },
                { id: 'highestWinRate', label: 'أعلى نسبة فوز' },
                { id: 'bestWinStreak', label: 'أطول سلسلة فوز' },
                { id: 'highestAccuracy', label: 'الأعلى دقة' },
                { id: 'mostLocal', label: 'الأكثر محلياً' },
                { id: 'mostOnline', label: 'الأكثر أونلاين' },
                { id: 'mostActiveLast30d', label: 'نشاط 30 يوماً' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLeaderboardTab(tab.id)}
                className={`min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  leaderboardTab === tab.id
                    ? 'bg-[#14543D] text-white'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {activeLeaderboard.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#52574E] dark:text-[#B5BFB7]">
            لا توجد بيانات كافية لهذا التصنيف في الفترة المحددة.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs whitespace-nowrap">
              <thead>
                <tr className="bg-[#F3F5E9] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7] border-b border-[#E5E8DD] dark:border-[#2B3830]">
                  <th className="py-2.5 px-4 font-bold w-14">الترتيب</th>
                  <th className="py-2.5 px-4 font-bold">اللاعب</th>
                  <th className="py-2.5 px-4 font-bold">إجمالي المباريات</th>
                  <th className="py-2.5 px-4 font-bold">النقاط (المتوسط)</th>
                  <th className="py-2.5 px-4 font-bold">فوز / خسارة / تعادل</th>
                  <th className="py-2.5 px-4 font-bold">نسبة الفوز</th>
                  <th className="py-2.5 px-4 font-bold">أطول سلسلة</th>
                  <th className="py-2.5 px-4 font-bold">دقة الأونلاين</th>
                  <th className="py-2.5 px-4 font-bold">نشاط 30ي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830]">
                {activeLeaderboard.map((p, idx) => (
                  <tr
                    key={p.userId}
                    onClick={() => setSelectedPlayer(p)}
                    className="hover:bg-[#F3F5E9]/60 transition-colors h-11 cursor-pointer"
                  >
                    <td className="py-2.5 px-4 font-mono tabular-nums font-bold text-[#14543D] dark:text-[#5CE0A4]">
                      #{idx + 1}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center gap-1.5">
                        <span>{p.userName}</span>
                        {p.presenceStatus !== 'offline' && (
                          <span className="text-[10px] font-bold text-[#16A34A]">
                            · متصل
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                        {p.mostPlayedCategory !== '—'
                          ? `الأكثر لعباً: ${p.mostPlayedCategory}`
                          : p.userEmail}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">
                      <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                        {p.totalMatches}
                      </span>{' '}
                      <span className="text-[#52574E] dark:text-[#B5BFB7]">
                        ({p.localMatches}م / {p.onlineMatches}أ)
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">
                      <span className="font-bold text-[#F07842]">
                        {p.totalPointsScored.toLocaleString('en-US')}
                      </span>{' '}
                      <span className="text-[#52574E] dark:text-[#B5BFB7]">
                        ({p.avgPointsPerMatch})
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">
                      <span className="text-[#16A34A] font-bold">
                        {p.winsCount}
                      </span>
                      {' / '}
                      <span className="text-[#DC2626]">{p.lossesCount}</span>
                      {' / '}
                      <span className="text-[#52574E] dark:text-[#B5BFB7]">{p.drawsCount}</span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums font-bold text-[#14543D] dark:text-[#5CE0A4]">
                      {p.winRate}%
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      {p.bestWinStreak}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4]">
                      {p.onlineAccuracyRate !== null
                        ? `${p.onlineAccuracyRate}%`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#1B1F1C] dark:text-[#F1F4EE]">
                      {p.matchesLast30d} مباراة
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 5. Category Popularity Analytics (إحصائيات الفئات) */}
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 md:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-4">
          <div className="space-y-1">
            <h3 className="font-display text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              إحصائيات الفئات (شعبية التصنيفات)
            </h3>
            <div className="text-xs text-[#52574E] dark:text-[#B5BFB7] flex flex-wrap items-center gap-2">
              <span>
                الأكثر محلياً:{' '}
                <strong className="text-[#14543D] dark:text-[#5CE0A4]">
                  {topLocalCategory
                    ? `${topLocalCategory.categoryName} (${topLocalCategory.localSelectionCount})`
                    : '—'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                الأكثر أونلاين:{' '}
                <strong className="text-[#F07842]">
                  {topOnlineCategory
                    ? `${topOnlineCategory.categoryName} (${topOnlineCategory.onlineSelectionCount})`
                    : '—'}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 bg-[#F3F5E9] dark:bg-[#1E2722] p-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830]">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'local', label: 'في المحلية' },
                  { id: 'online', label: 'في الأونلاين' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setCategoryModeView(m.id)}
                  className={`min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    categoryModeView === m.id
                      ? 'bg-[#FFFFFF] dark:bg-[#171E1A] text-[#14543D] dark:text-[#5CE0A4]'
                      : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1 bg-[#F3F5E9] dark:bg-[#1E2722] p-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830]">
              {(
                [
                  { id: 'all', label: `الكل (${analytics.categoryStats.length})` },
                  { id: 'top', label: 'أعلى 10' },
                  { id: 'bottom', label: 'أقل 10' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setCategoryListScope(s.id)}
                  className={`min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    categoryListScope === s.id
                      ? 'bg-[#1B1F1C] dark:bg-[#26322B] text-white'
                      : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Category Search */}
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 text-[#52574E] dark:text-[#B5BFB7] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={categorySearchQuery}
            onChange={(e) => setCategorySearchQuery(e.target.value)}
            placeholder="ابحث عن فئة..."
            className="w-full min-h-[40px] pl-3 pr-10 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs text-[#1B1F1C] dark:text-[#F1F4EE] placeholder:text-[#666B62] dark:placeholder:text-[#8E9A92] focus:outline-hidden focus:border-[#F07842] focus:ring-2 focus:ring-[#F07842]/15"
          />
        </div>

        {displayedCategories.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#52574E] dark:text-[#B5BFB7]">
            لا توجد فئات مطابقة لمعايير التصفية الحالية.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="bg-[#F3F5E9] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7] border-b border-[#E5E8DD] dark:border-[#2B3830]">
                  <th className="py-2.5 px-4 font-bold w-12">#</th>
                  <th className="py-2.5 px-4 font-bold">اسم الفئة</th>
                  <th className="py-2.5 px-4 font-bold">مرات الاختيار</th>
                  <th className="py-2.5 px-4 font-bold">
                    المباريات التي ظهرت فيها
                  </th>
                  <th className="py-2.5 px-4 font-bold">لاعبون مختلفون</th>
                  <th className="py-2.5 px-4 font-bold">نسبة الانتشار</th>
                  <th className="py-2.5 px-4 font-bold">في المحلية</th>
                  <th className="py-2.5 px-4 font-bold">في الأونلاين</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830]">
                {displayedCategories.map((cat, idx) => (
                  <tr
                    key={cat.categoryName}
                    className="hover:bg-[#F3F5E9]/40 transition-colors h-10"
                  >
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7] font-bold">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      {cat.categoryName}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums font-bold text-[#14543D] dark:text-[#5CE0A4]">
                      {cat.selectionCount}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#1B1F1C] dark:text-[#F1F4EE]">
                      {cat.matchesAppearedCount}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                      {cat.uniquePlayersCount}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums font-bold text-[#F07842]">
                      {cat.selectionPercentage}%
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4]">
                      {cat.localSelectionCount}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#F07842]">
                      {cat.onlineSelectionCount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 6. Comprehensive Players Directory & Performance Table */}
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 md:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-4">
          <div className="space-y-0.5">
            <h3 className="font-display text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              دليل وإحصائيات اللاعبين الشامل
            </h3>
            <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
              جميع الحسابات المسجلة واللاعبين المشاركين مع تفصيل النقاط، الدقة، سلاسل الفوز، وحالة الاتصال. اضغط على أي لاعب لعرض ملفه الكامل.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {guestPlayersCount > 0 && playerSegment !== 'zero_matches' && (
              <button
                type="button"
                onClick={() => {
                  setIncludeUnclassifiedGuests((v) => !v);
                  setPlayerPage(1);
                }}
                className={`min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  includeUnclassifiedGuests
                    ? 'bg-[#1B1F1C] dark:bg-[#26322B] text-white border-[#1B1F1C] dark:border-[#3A4A40]'
                    : 'bg-[#F3F5E9] dark:bg-[#1E2722] text-[#1B1F1C] dark:text-[#F1F4EE] border-[#E5E8DD] dark:border-[#2B3830] hover:bg-[#E5E8DD]/60'
                }`}
              >
                {includeUnclassifiedGuests
                  ? 'إخفاء جلسات الضيوف'
                  : `إظهار الضيوف (${guestPlayersCount})`}
              </button>
            )}
            <span className="font-mono tabular-nums font-bold text-[#14543D] dark:text-[#5CE0A4]">
              {filteredPlayers.length} حساب
            </span>
          </div>
        </div>

        {/* Segment Filter Bar */}
        <div className="flex flex-wrap items-center gap-1.5 bg-[#F3F5E9] dark:bg-[#1E2722] p-1 rounded-lg border border-[#E5E8DD] dark:border-[#2B3830]">
          {(
            [
              {
                id: 'active',
                label: `المشاركون (${analytics.registeredPlayersOnly.length || analytics.players.length})`,
              },
              {
                id: 'all_registered',
                label: `جميع المسجلين (${analytics.registeredAccountsAll.length})`,
              },
              {
                id: 'zero_matches',
                label: `مسجلون بدون مباريات (${zeroMatchFilterCount})`,
              },
              { id: 'both_modes', label: 'محلي + أونلاين' },
              { id: 'online_only', label: 'أونلاين فقط' },
              { id: 'local_only', label: 'محلي فقط' },
            ] as const
          ).map((seg) => (
            <button
              key={seg.id}
              type="button"
              onClick={() => {
                setPlayerSegment(seg.id);
                setPlayerPage(1);
              }}
              className={`min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                playerSegment === seg.id
                  ? 'bg-[#14543D] text-white'
                  : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
              }`}
            >
              {seg.label}
            </button>
          ))}
        </div>

        {/* Search & Quick Sort Controls */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#52574E] dark:text-[#B5BFB7] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={playerSearchQuery}
              onChange={(e) => {
                setPlayerSearchQuery(e.target.value);
                setPlayerPage(1);
              }}
              placeholder="ابحث باسم اللاعب أو البريد الإلكتروني أو المعرف..."
              className="w-full min-h-[40px] pl-3 pr-10 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs text-[#1B1F1C] dark:text-[#F1F4EE] placeholder:text-[#666B62] dark:placeholder:text-[#8E9A92] focus:outline-hidden focus:border-[#F07842] focus:ring-2 focus:ring-[#F07842]/15"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#52574E] dark:text-[#B5BFB7]">
            <span>ترتيب سريع:</span>
            {(
              [
                { id: 'totalMatches', label: 'المباريات' },
                { id: 'totalPointsScored', label: 'النقاط' },
                { id: 'winsCount', label: 'الفوز' },
                { id: 'winRate', label: 'نسبة الفوز' },
                { id: 'bestWinStreak', label: 'سلسلة الفوز' },
                { id: 'onlineAccuracyRate', label: 'الدقة' },
                { id: 'lastSeenAt', label: 'آخر نشاط' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => handleToggleSort(s.id)}
                className={`min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-lg font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  playerSortField === s.id
                    ? 'bg-[#14543D] text-white border-[#14543D] dark:border-[#5CE0A4]/50'
                    : 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C] dark:text-[#F1F4EE] hover:bg-[#F3F5E9] dark:hover:bg-[#1E2722]'
                }`}
              >
                {s.label}{' '}
                {playerSortField === s.id &&
                  (playerSortOrder === 'desc' ? '↓' : '↑')}
              </button>
            ))}
          </div>
        </div>

        {paginatedPlayers.length === 0 ? (
          <div className="py-14 text-center space-y-3">
            <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
              لا توجد حسابات مطابقة لمعايير البحث أو التصفية الحالية.
            </p>
            {(playerSearchQuery ||
              modeFilter !== 'all' ||
              timeFilter !== 'all' ||
              playerSegment !== 'active') && (
              <button
                type="button"
                onClick={() => {
                  setPlayerSearchQuery('');
                  setModeFilter('all');
                  setTimeFilter('all');
                  setPlayerSegment('all_registered');
                  setPlayerPage(1);
                }}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-lg bg-[#14543D] text-white text-xs font-bold cursor-pointer"
              >
                عرض جميع الحسابات المسجلة
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Dense Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-right text-xs whitespace-nowrap">
                <thead>
                  <tr className="bg-[#F3F5E9] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7] border-b border-[#E5E8DD] dark:border-[#2B3830]">
                    <th className="py-2.5 px-3 font-bold">اللاعب</th>
                    <th
                      className="py-2.5 px-3 font-bold cursor-pointer"
                      onClick={() => handleToggleSort('registeredAt')}
                    >
                      <span className="inline-flex items-center gap-1">
                        <span>تاريخ التسجيل</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </span>
                    </th>
                    <th
                      className="py-2.5 px-3 font-bold cursor-pointer"
                      onClick={() => handleToggleSort('totalMatches')}
                    >
                      <span className="inline-flex items-center gap-1">
                        <span>المباريات (م / أ)</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </span>
                    </th>
                    <th
                      className="py-2.5 px-3 font-bold cursor-pointer"
                      onClick={() => handleToggleSort('winsCount')}
                    >
                      <span className="inline-flex items-center gap-1">
                        <span>ف / خ / ت</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </span>
                    </th>
                    <th
                      className="py-2.5 px-3 font-bold cursor-pointer"
                      onClick={() => handleToggleSort('winRate')}
                    >
                      <span className="inline-flex items-center gap-1">
                        <span>نسبة الفوز</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </span>
                    </th>
                    <th
                      className="py-2.5 px-3 font-bold cursor-pointer"
                      onClick={() => handleToggleSort('totalPointsScored')}
                    >
                      <span className="inline-flex items-center gap-1">
                        <span>النقاط (المتوسط)</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </span>
                    </th>
                    <th
                      className="py-2.5 px-3 font-bold cursor-pointer"
                      onClick={() => handleToggleSort('onlineAccuracyRate')}
                    >
                      <span className="inline-flex items-center gap-1">
                        <span>دقة الأونلاين</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </span>
                    </th>
                    <th
                      className="py-2.5 px-3 font-bold cursor-pointer"
                      onClick={() => handleToggleSort('bestWinStreak')}
                    >
                      <span className="inline-flex items-center gap-1">
                        <span>أطول سلسلة</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </span>
                    </th>
                    <th
                      className="py-2.5 px-3 font-bold cursor-pointer"
                      onClick={() => handleToggleSort('lastSeenAt')}
                    >
                      <span className="inline-flex items-center gap-1">
                        <span>آخر نشاط</span>
                        <ArrowUpDown className="w-3 h-3" />
                      </span>
                    </th>
                    <th className="py-2.5 px-3 font-bold">أكثر فئة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830]">
                  {paginatedPlayers.map((player) => {
                    const isOnline = player.presenceStatus !== 'offline';
                    return (
                      <tr
                        key={player.userId}
                        onClick={() => setSelectedPlayer(player)}
                        className="hover:bg-[#F3F5E9]/60 transition-colors h-12 cursor-pointer"
                      >
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center gap-1.5">
                            <span>{player.userName}</span>
                            {isOnline && (
                              <span className="text-[10px] font-bold text-[#16A34A]">
                                · {formatPresenceLabel(player.presenceStatus)}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] font-mono">
                            {player.userEmail}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                          {formatDate(player.registeredAt)}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                            {player.totalMatches}
                          </span>{' '}
                          <span className="text-[#52574E] dark:text-[#B5BFB7]">
                            (
                            <span className="text-[#14543D] dark:text-[#5CE0A4]">
                              {player.localMatches}
                            </span>
                            {' / '}
                            <span className="text-[#F07842]">
                              {player.onlineMatches}
                            </span>
                            )
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          <span className="font-bold text-[#16A34A]">
                            {player.winsCount}
                          </span>
                          {' / '}
                          <span className="text-[#DC2626]">
                            {player.lossesCount}
                          </span>
                          {' / '}
                          <span className="text-[#52574E] dark:text-[#B5BFB7]">
                            {player.drawsCount}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-[#14543D] dark:text-[#5CE0A4]">
                          {player.winRate}%
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          <span className="font-bold text-[#F07842]">
                            {player.totalPointsScored.toLocaleString('en-US')}
                          </span>{' '}
                          <span className="text-[#52574E] dark:text-[#B5BFB7]">
                            ({player.avgPointsPerMatch})
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          {player.onlineAccuracyRate !== null ? (
                            <span className="font-bold text-[#14543D] dark:text-[#5CE0A4]">
                              {player.onlineAccuracyRate}%{' '}
                              <span className="font-normal text-[#52574E] dark:text-[#B5BFB7]">
                                ({player.onlineCorrectAnswers}/
                                {player.onlineQuestionsAnswered})
                              </span>
                            </span>
                          ) : (
                            <span className="text-[#52574E] dark:text-[#B5BFB7]">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                          {player.bestWinStreak}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                          {formatDateTime(player.lastSeenAt || player.lastPlayedAt)}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                          {player.mostPlayedCategory}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden space-y-3">
              {paginatedPlayers.map((player) => (
                <div
                  key={player.userId}
                  onClick={() => setSelectedPlayer(player)}
                  className="bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] rounded-xl p-4 space-y-3 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                        {player.userName}
                      </div>
                      <div className="text-[11px] font-mono text-[#52574E] dark:text-[#B5BFB7] truncate">
                        {player.userEmail}
                      </div>
                    </div>
                    <span className="text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4] shrink-0">
                      {player.presenceStatus !== 'offline'
                        ? formatPresenceLabel(player.presenceStatus)
                        : formatDate(player.lastSeenAt || player.lastPlayedAt)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-lg p-2.5 text-xs">
                    <div>
                      <div className="text-[10px] text-[#52574E] dark:text-[#B5BFB7]">المباريات</div>
                      <div className="font-mono tabular-nums font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                        {player.totalMatches}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#52574E] dark:text-[#B5BFB7]">نسبة الفوز</div>
                      <div className="font-mono tabular-nums font-bold text-[#14543D] dark:text-[#5CE0A4]">
                        {player.winRate}%
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#52574E] dark:text-[#B5BFB7]">النقاط</div>
                      <div className="font-mono tabular-nums font-bold text-[#F07842]">
                        {player.totalPointsScored}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedPlayer(player);
                    }}
                    className="w-full min-h-[44px] rounded-lg border border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] cursor-pointer"
                  >
                    عرض الملف التفصيلي
                  </button>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Pagination */}
        {totalPlayerPages > 1 && (
          <div className="flex items-center justify-between border-t border-[#E5E8DD] dark:border-[#2B3830] pt-4 text-xs">
            <span className="font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
              الصفحة {playerPage} من {totalPlayerPages} · إجمالي{' '}
              {filteredPlayers.length} حساب
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={playerPage <= 1}
                onClick={() => setPlayerPage((p) => Math.max(1, p - 1))}
                className="min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] hover:bg-[#F7F8F1] dark:hover:bg-[#232D27] font-bold text-[#1B1F1C] dark:text-[#F1F4EE] cursor-pointer disabled:opacity-40 transition-colors"
              >
                السابق
              </button>
              <button
                type="button"
                disabled={playerPage >= totalPlayerPages}
                onClick={() =>
                  setPlayerPage((p) => Math.min(totalPlayerPages, p + 1))
                }
                className="min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] hover:bg-[#F7F8F1] dark:hover:bg-[#232D27] font-bold text-[#1B1F1C] dark:text-[#F1F4EE] cursor-pointer disabled:opacity-40 transition-colors"
              >
                التالي
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 7. Player Detail Modal (Drill-down) */}
      <AdminPlayerDetailModal
        player={selectedPlayer}
        onClose={() => setSelectedPlayer(null)}
      />
    </div>
  );
};
