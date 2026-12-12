import React, { useMemo } from 'react';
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
} from 'recharts';
import {
  Trophy,
  Target,
  Flame,
  Layers,
  TrendingUp,
  PieChart as PieIcon,
  BarChart3,
  Sparkles,
  Award,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { UserGameMatch } from '../types/match';
import { useThemeMode } from '../services/themeService';

interface UserMatchesStatsProps {
  matches: UserGameMatch[];
}

const PALETTE = [
  '#14543D',
  '#F07842',
  '#2C5E8A',
  '#8C2D38',
  '#D97706',
  '#059669',
  '#4F46E5',
];

const STATUS_COLORS = {
  completed: '#14543D',
  in_progress: '#F07842',
  abandoned: '#9CA3AF',
};

// Custom Arabic Tooltip for Bar & Area charts
const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] shadow-lg rounded-xl px-3 py-2 text-right text-xs space-y-1">
        <p className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{label}</p>
        {payload.map((entry: any, index: number) => (
          <p key={`item-${index}`} className="font-bold tabular-nums" style={{ color: entry.color || entry.fill }}>
            {entry.name || 'القيمة'}: {entry.value}
          </p>
        ))}
      </div>
    );
  }
  return null;
};

// Custom Tooltip for Pie chart
const CustomPieTooltip = ({ active, payload }: any) => {
  if (active && payload && payload.length) {
    const data = payload[0];
    return (
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] shadow-lg rounded-xl px-3 py-2 text-right text-xs space-y-0.5">
        <p className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{data.name}</p>
        <p className="font-bold tabular-nums" style={{ color: data.payload.fill }}>
          {data.value} مباراة ({data.payload.percent ? `${Math.round(data.payload.percent * 100)}%` : ''})
        </p>
      </div>
    );
  }
  return null;
};

export const UserMatchesStats: React.FC<UserMatchesStatsProps> = ({ matches }) => {
  const { isDark } = useThemeMode();
  const gridStroke = isDark ? '#2B3830' : '#E5E8DD';
  const mutedTickColor = isDark ? '#8E9A92' : '#666B62';
  const mainTickColor = isDark ? '#F1F4EE' : '#1B1F1C';
  // 1. Core Summary Metrics
  const summary = useMemo(() => {
    const total = matches.length;
    if (total === 0) {
      return {
        total: 0,
        completed: 0,
        inProgress: 0,
        completionRate: 0,
        totalQuestionsPlayed: 0,
        highestScore: 0,
        avgScore: 0,
      };
    }

    const completed = matches.filter((m) => m.status === 'completed').length;
    const inProgress = matches.filter((m) => m.status === 'in_progress').length;
    const completionRate = Math.round((completed / total) * 100);

    const totalQuestions = matches.reduce(
      (sum, m) => sum + (m.usedTileKeys?.length || 0),
      0
    );

    let highest = 0;
    let totalScoreSum = 0;
    let scoresCount = 0;

    matches.forEach((m) => {
      (m.teams || []).forEach((t) => {
        const score = Number(t.score) || 0;
        if (score > highest) highest = score;
        totalScoreSum += score;
        scoresCount++;
      });
    });

    const avgScore = scoresCount > 0 ? Math.round(totalScoreSum / scoresCount) : 0;

    return {
      total,
      completed,
      inProgress,
      completionRate,
      totalQuestionsPlayed: totalQuestions,
      highestScore: highest,
      avgScore,
    };
  }, [matches]);

  // 2. Most Played Categories (Frequency analysis across all selectedSubcategories)
  const topCategoriesData = useMemo(() => {
    const countMap: Record<string, number> = {};

    matches.forEach((m) => {
      const cats = m.selectedSubcategories || [];
      cats.forEach((cat) => {
        const clean = String(cat || '').trim();
        if (clean) {
          countMap[clean] = (countMap[clean] || 0) + 1;
        }
      });
    });

    return Object.entries(countMap)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [matches]);

  // 3. Status Distribution (Pie chart)
  const statusDistributionData = useMemo(() => {
    const completed = matches.filter((m) => m.status === 'completed').length;
    const inProgress = matches.filter((m) => m.status === 'in_progress').length;
    const other = matches.length - completed - inProgress;

    const data = [];
    if (completed > 0) {
      data.push({ name: 'مكتملة', value: completed, fill: STATUS_COLORS.completed });
    }
    if (inProgress > 0) {
      data.push({ name: 'غير مكتملة', value: inProgress, fill: STATUS_COLORS.in_progress });
    }
    if (other > 0) {
      data.push({ name: 'متوقفة', value: other, fill: STATUS_COLORS.abandoned });
    }
    return data;
  }, [matches]);

  // 4. Performance / Score Progression (Chronological order of recent completed or in-progress matches)
  const scoreTrendData = useMemo(() => {
    const validMatches = matches
      .filter((m) => (m.teams || []).some((t) => (t.score || 0) > 0))
      .slice(0, 8)
      .reverse();

    return validMatches.map((m, index) => {
      const topScore = Math.max(
        0,
        ...(m.teams || []).map((t) => Number(t.score) || 0)
      );

      let label = `مباراة ${index + 1}`;
      if (m.teams && m.teams.length >= 2) {
        label = `${m.teams[0].name.slice(0, 6)}..`;
      }

      return {
        matchLabel: label,
        score: topScore,
        questions: m.usedTileKeys?.length || 0,
      };
    });
  }, [matches]);

  if (matches.length === 0) {
    return null;
  }

  return (
    <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-5 sm:p-7 space-y-7 shadow-xs">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/20 dark:border-[#5CE0A4]/30 text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center">
            <BarChart3 className="w-5 h-5 text-[#F07842]" />
          </div>
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              لوحة الإحصائيات والأداء
            </h2>
            <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
              تحليل دقيق لنشاطك، الفئات المفضلة، ونسب الإنجاز عبر مبارياتك في نِزال
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] self-start sm:self-center">
          <Sparkles className="w-3.5 h-3.5 text-[#F07842]" />
          <span>تحديث إحصائي فوري</span>
        </div>
      </div>

      {/* KPI Highlight Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
        {/* Total Matches */}
        <div className="p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7] font-medium">
            <span>إجمالي المباريات</span>
            <Target className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
          </div>
          <div className="font-display text-2xl font-bold text-[#14543D] dark:text-[#5CE0A4] tabular-nums">
            {summary.total}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] flex items-center gap-1.5 pt-0.5 tabular-nums">
            <span className="text-emerald-700 dark:text-emerald-300 font-bold">{summary.completed} مكتملة</span>
            <span>•</span>
            <span className="text-amber-700 dark:text-amber-300 font-bold">{summary.inProgress} جارية</span>
          </div>
        </div>

        {/* Completion Rate */}
        <div className="p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7] font-medium">
            <span>نسبة الإتمام والحسم</span>
            <CheckCircle2 className="w-4 h-4 text-[#F07842]" />
          </div>
          <div className="font-display text-2xl font-bold text-[#F07842] tabular-nums">
            {summary.completionRate}%
          </div>
          <div className="w-full bg-[#E5E8DD] dark:bg-[#26322B] h-1.5 rounded-full overflow-hidden mt-2">
            <div
              className="bg-[#F07842] h-full rounded-full transition-all duration-500"
              style={{ width: `${Math.min(100, summary.completionRate)}%` }}
            />
          </div>
        </div>

        {/* Total Questions Played */}
        <div className="p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7] font-medium">
            <span>الأسئلة المجابة</span>
            <Flame className="w-4 h-4 text-amber-600" />
          </div>
          <div className="font-display text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] tabular-nums">
            {summary.totalQuestionsPlayed}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] pt-0.5">
            سؤال تم التنافس عليه
          </div>
        </div>

        {/* Highest Score */}
        <div className="p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-xs text-[#52574E] dark:text-[#B5BFB7] font-medium">
            <span>أعلى نقاط مسجلة</span>
            <Trophy className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="font-display text-2xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
            {summary.highestScore}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] pt-0.5 tabular-nums">
            معدل الفريق: {summary.avgScore} نقطة
          </div>
        </div>
      </div>

      {/* Visual Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2">
        {/* Chart 1: Most Played Categories (BarChart) */}
        <div className="lg:col-span-7 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
              <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                أكثر الفئات لعباً واختياراً
              </h3>
            </div>
            <span className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92] tabular-nums">
              أعلى {topCategoriesData.length} تصنيفات
            </span>
          </div>

          {topCategoriesData.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#666B62] dark:text-[#8E9A92]">
              لا توجد بيانات فئات كافية بعد. اختر فئاتك وابدأ التحدي!
            </div>
          ) : (
            <div className="h-64 w-full min-w-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={topCategoriesData}
                  layout="vertical"
                  margin={{ top: 8, right: 16, left: 16, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={gridStroke} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: mutedTickColor }} />
                  <YAxis
                    dataKey="name"
                    type="category"
                    width={110}
                    tick={{ fontSize: 11, fill: mainTickColor, fontWeight: 600 }}
                  />
                  <Tooltip content={<CustomTooltip />} />
                  <Bar
                    dataKey="count"
                    name="عدد مرات اللعب"
                    radius={[0, 8, 8, 0]}
                    barSize={18}
                  >
                    {topCategoriesData.map((_, index) => (
                      <Cell
                        key={`cell-${index}`}
                        fill={PALETTE[index % PALETTE.length]}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 2: Status Breakdown (Donut PieChart) */}
        <div className="lg:col-span-5 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PieIcon className="w-4 h-4 text-[#F07842]" />
              <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                توزيع حالات المباريات
              </h3>
            </div>
            <span className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92] tabular-nums">
              {summary.total} مباراة
            </span>
          </div>

          <div className="h-48 w-full min-w-0 flex items-center justify-center" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Tooltip content={<CustomPieTooltip />} />
                <Pie
                  data={statusDistributionData}
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={74}
                  paddingAngle={4}
                  dataKey="value"
                >
                  {statusDistributionData.map((entry, index) => (
                    <Cell key={`slice-${index}`} fill={entry.fill} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          </div>

          {/* Custom Legend */}
          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830] text-xs">
            {statusDistributionData.map((item, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <span
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ backgroundColor: item.fill }}
                />
                <span className="text-[#52574E] dark:text-[#B5BFB7]">{item.name}:</span>
                <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE] tabular-nums">{item.value}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Chart 3: Score Progression Trend across recent games */}
        {scoreTrendData.length >= 2 && (
          <div className="lg:col-span-12 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
                <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  مسار أعلى نتيجة تم تحقيقها (المباريات الأخيرة)
                </h3>
              </div>
              <span className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92]">
                تطور الأداء
              </span>
            </div>

            <div className="h-52 w-full min-w-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={scoreTrendData}
                  margin={{ top: 10, right: 20, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="scoreColor" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F07842" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#F07842" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis
                    dataKey="matchLabel"
                    tick={{ fontSize: 11, fill: mutedTickColor }}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: mutedTickColor }}
                  />
                  <Tooltip content={<CustomTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="score"
                    name="أعلى نقاط"
                    stroke="#F07842"
                    strokeWidth={3}
                    fillOpacity={1}
                    fill="url(#scoreColor)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
