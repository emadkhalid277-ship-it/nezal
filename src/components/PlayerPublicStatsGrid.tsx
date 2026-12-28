import React from 'react';
import {
  Award,
  CheckCircle2,
  Flame,
  Gamepad2,
  Layers,
  Target,
  Trophy,
} from 'lucide-react';
import { PlayerPublicStats } from '../types/social';

interface PlayerPublicStatsGridProps {
  stats?: PlayerPublicStats | null;
  compact?: boolean;
  isOwnProfile?: boolean;
}

export const PlayerPublicStatsGrid: React.FC<PlayerPublicStatsGridProps> = ({
  stats,
  compact = false,
  isOwnProfile = false,
}) => {
  if (!stats || stats.totalMatches === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] p-5 text-center space-y-1.5">
        <Gamepad2 className="w-6 h-6 mx-auto text-[#F07842]" />
        <div className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
          لا توجد إحصائيات مباريات مسجلة بعد
        </div>
        <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
          {isOwnProfile
            ? 'ابدأ أول تحدٍ لك محلياً أو عن بُعد لتظهر إحصائياتك هنا وتشاركها مع اللاعبين.'
            : 'لم يكمل هذا اللاعب مباريات مسجلة بعد أو لم يقم بمزامنة إحصائياته.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div
        className={`grid ${
          compact ? 'grid-cols-2 gap-2.5' : 'grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4'
        }`}
      >
        {/* Total Matches */}
        <div className="p-3.5 sm:p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-[11px] sm:text-xs text-[#52574E] dark:text-[#B5BFB7] font-medium">
            <span>إجمالي المباريات</span>
            <Target className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4] shrink-0" />
          </div>
          <div className="font-display text-xl sm:text-2xl font-bold text-[#14543D] dark:text-[#5CE0A4] tabular-nums">
            {stats.totalMatches}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] tabular-nums">
            {stats.localMatches} محلية • {stats.onlineMatches} أونلاين
          </div>
        </div>

        {/* Wins / Win Rate */}
        <div className="p-3.5 sm:p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-[11px] sm:text-xs text-[#52574E] dark:text-[#B5BFB7] font-medium">
            <span>الانتصارات</span>
            <Trophy className="w-4 h-4 text-[#F07842] shrink-0" />
          </div>
          <div className="font-display text-xl sm:text-2xl font-bold text-[#F07842] tabular-nums">
            {stats.wins}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] tabular-nums">
            {stats.completedMatches > 0
              ? `نسبة الفوز: ${stats.winRate}%`
              : `${stats.completedMatches} مباراة مكتملة`}
          </div>
        </div>

        {/* Highest & Average Score */}
        <div className="p-3.5 sm:p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-[11px] sm:text-xs text-[#52574E] dark:text-[#B5BFB7] font-medium">
            <span>أعلى نقاط</span>
            <Award className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <div className="font-display text-xl sm:text-2xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
            {stats.highestScore}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] tabular-nums">
            المعدل: {stats.averageScore} نقطة
          </div>
        </div>

        {/* Questions Answered */}
        <div className="p-3.5 sm:p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="flex items-center justify-between text-[11px] sm:text-xs text-[#52574E] dark:text-[#B5BFB7] font-medium">
            <span>الأسئلة المجابة</span>
            <Flame className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          </div>
          <div className="font-display text-xl sm:text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] tabular-nums">
            {stats.totalQuestionsPlayed}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] flex items-center gap-1 tabular-nums">
            <CheckCircle2 className="w-3 h-3 text-[#14543D] dark:text-[#5CE0A4] shrink-0" />
            <span>{stats.completedMatches} مكتملة</span>
          </div>
        </div>
      </div>

      {stats.topCategory && (
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-[#EAF2EE]/75 dark:bg-[#143326]/70 border border-[#14543D]/15 dark:border-[#5CE0A4]/20 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[#52574E] dark:text-[#B5BFB7] font-medium">
            <Layers className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4]" />
            <span>أكثر فئة لعباً:</span>
          </span>
          <span className="font-bold text-[#14543D] dark:text-[#5CE0A4] truncate">
            {stats.topCategory}
          </span>
        </div>
      )}
    </div>
  );
};
