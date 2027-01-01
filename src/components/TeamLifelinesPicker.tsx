import React from 'react';
import { Check, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  MAX_LIFELINES_PER_TEAM,
  type LifelineDefinition,
  type LifelineEffectType,
} from '../types/lifelines';
import { LifelineIcon } from './LifelineIcon';

interface TeamLifelinesPickerProps {
  lifelines: LifelineDefinition[];
  selectedIds: string[];
  maxPicks?: number;
  disabled?: boolean;
  readOnlyMessage?: string;
  accentColor?: string;
  teamLabel?: string;
  onChange: (nextIds: string[]) => void;
}

function getLifelineBadgeLabel(item: LifelineDefinition): string {
  const effectBadges: Record<LifelineEffectType, string> = {
    double_points: `×${item.effectValue || 2}`,
    extra_time: `+${item.effectValue || 20}ث`,
    hint: 'تلميح',
    freeze_timer: 'تجميد',
    switch_question: 'تبديل',
    call_friend: `${item.effectValue || 30}ث`,
    shield: 'تخطي',
    block: 'حظر',
    trap: 'فخ',
    rest: 'إيقاف',
    custom: 'خاص',
  };
  return effectBadges[item.effectType] || 'خاص';
}

export const TeamLifelinesPicker: React.FC<TeamLifelinesPickerProps> = ({
  lifelines,
  selectedIds,
  maxPicks = MAX_LIFELINES_PER_TEAM,
  disabled = false,
  readOnlyMessage,
  accentColor = '#14543D',
  teamLabel,
  onChange,
}) => {
  if (!Array.isArray(lifelines) || lifelines.length === 0) {
    return null;
  }

  const required = Math.min(maxPicks, lifelines.length);
  const byId = new Map(lifelines.map((l) => [l.id, l]));
  const cleanSelected = Array.from(
    new Set((selectedIds || []).filter((id) => byId.has(id)))
  ).slice(0, required);
  const isComplete = cleanSelected.length === required;

  const handleToggle = (id: string) => {
    if (disabled) return;
    if (cleanSelected.includes(id)) {
      onChange(cleanSelected.filter((x) => x !== id));
      return;
    }
    if (cleanSelected.length >= required) return;
    onChange([...cleanSelected, id]);
  };

  const handleClear = () => {
    if (disabled || cleanSelected.length === 0) return;
    onChange([]);
  };

  return (
    <div className="p-3.5 sm:p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-3 text-right">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs sm:text-[13px] font-extrabold text-[#1B1F1C] dark:text-[#F1F4EE]">
            <Sparkles className="w-4 h-4 text-[#F07842] shrink-0" />
            <span className="truncate">
              المساعدات التكتيكية{teamLabel ? ` · ${teamLabel}` : ''}
            </span>
          </div>
          <p className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] leading-relaxed">
            اختر {required} من أصل {lifelines.length} مساعدات (مسموح تشابه اختيارات الفرق · مرة واحدة لكل مساعدة).
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!disabled && cleanSelected.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className="min-h-[30px] px-2 py-1 rounded-lg border border-[#D8DDD0] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] hover:border-[#F07842] text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7] inline-flex items-center gap-1 cursor-pointer transition-colors"
              title="مسح اختيار المساعدات لهذا الفريق"
            >
              <RotateCcw className="w-3 h-3" />
              <span>مسح</span>
            </button>
          )}
          <span
            className={`min-h-[30px] px-2.5 py-1 rounded-lg font-mono tabular-nums text-[11px] font-extrabold inline-flex items-center gap-1 ${
              isComplete
                ? 'bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] border border-[#14543D]/25 dark:border-[#5CE0A4]/30'
                : 'bg-[#FEF2EC] dark:bg-[#2F1D16] text-[#C74E1C] dark:text-[#FF9E70] border border-[#F07842]/35'
            }`}
          >
            {isComplete && <Check className="w-3 h-3" />}
            {readOnlyMessage ? `${readOnlyMessage} · ` : ''}
            {cleanSelected.length}/{required}
          </span>
        </div>
      </div>

      {/* 3-Slot Selected Tray */}
      <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: required }).map((_, slotIdx) => {
          const pickedId = cleanSelected[slotIdx];
          const picked = pickedId ? byId.get(pickedId) : undefined;
          if (!picked) {
            return (
              <div
                key={`slot-empty-${slotIdx}`}
                className="min-h-[46px] px-2 py-1.5 rounded-xl border border-dashed border-[#CBD2C1] dark:border-[#34443B] bg-[#FFFFFF]/60 dark:bg-[#171E1A]/50 flex items-center justify-center text-[11px] font-bold text-[#8E9A92]"
              >
                مساعدة {slotIdx + 1}
              </div>
            );
          }
          return (
            <div
              key={`slot-${picked.id}`}
              className="relative min-h-[46px] px-2 py-1.5 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border flex items-center gap-1.5 shadow-2xs"
              style={{ borderColor: accentColor }}
            >
              <span
                className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0"
                style={{ backgroundColor: picked.colorHex || '#14543D' }}
              >
                <LifelineIcon iconKey={picked.iconKey} className="w-3.5 h-3.5" />
              </span>
              <span className="text-[11px] font-extrabold text-[#1B1F1C] dark:text-[#F1F4EE] truncate flex-1">
                {picked.name}
              </span>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => handleToggle(picked.id)}
                  className="w-5 h-5 rounded-md flex items-center justify-center text-[#666B62] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0 cursor-pointer transition-colors"
                  aria-label={`إزالة ${picked.name}`}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* 6-Card Lifelines Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {lifelines.map((item) => {
          const isSelected = cleanSelected.includes(item.id);
          const isLockedOut = !isSelected && cleanSelected.length >= required;
          const btnDisabled = disabled || isLockedOut;
          const badgeLabel = getLifelineBadgeLabel(item);
          const cardColor = item.colorHex || '#14543D';

          return (
            <button
              key={item.id}
              type="button"
              disabled={btnDisabled}
              onClick={() => handleToggle(item.id)}
              aria-pressed={isSelected}
              className={`group relative rounded-xl border p-2.5 text-right flex flex-col justify-between gap-2 min-h-[104px] transition-all ${
                isSelected
                  ? 'bg-[#FFFFFF] dark:bg-[#171E1A] shadow-sm ring-2 cursor-pointer'
                  : btnDisabled
                  ? 'bg-[#ECEFE6] dark:bg-[#171E1A]/60 border-[#D8DDD0] dark:border-[#2B3830] opacity-55 cursor-not-allowed'
                  : 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#D8DDD0] dark:border-[#2B3830] hover:border-[#F07842] hover:shadow-xs cursor-pointer'
              }`}
              style={
                isSelected
                  ? {
                      borderColor: accentColor,
                      ['--tw-ring-color' as string]: `${accentColor}38`,
                    }
                  : undefined
              }
            >
              {/* Top Row: Icon + Value Tag / Check */}
              {item.isNew && (
                <span className="absolute -top-1.5 -left-1.5 px-1.5 py-0.5 rounded-md bg-red-600 text-white text-[9px] font-extrabold shadow-xs pointer-events-none z-10">
                  جديد
                </span>
              )}
              <div className="flex items-start justify-between gap-1.5">
                <span
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0 shadow-2xs"
                  style={{ backgroundColor: cardColor }}
                >
                  <LifelineIcon iconKey={item.iconKey} className="w-4 h-4" />
                </span>

                <div className="flex items-center gap-1 shrink-0">
                  <span
                    className="px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[10px] font-extrabold border"
                    style={{
                      color: cardColor,
                      borderColor: `${cardColor}40`,
                      backgroundColor: `${cardColor}14`,
                    }}
                  >
                    {badgeLabel}
                  </span>
                  {isSelected && (
                    <span
                      className="w-4 h-4 rounded-full text-white flex items-center justify-center shrink-0"
                      style={{ backgroundColor: accentColor }}
                    >
                      <Check className="w-2.5 h-2.5" />
                    </span>
                  )}
                </div>
              </div>

              {/* Content: Name + 1-line Description */}
              <div className="space-y-0.5 min-w-0">
                <div className="text-xs font-extrabold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                  {item.name}
                </div>
                {item.description && (
                  <p className="text-[10px] leading-snug text-[#52574E] dark:text-[#B5BFB7] line-clamp-2">
                    {item.description}
                  </p>
                )}
              </div>

              {/* Footer: Single-use note */}
              <div className="pt-1 border-t border-[#ECEFE6] dark:border-[#243029] flex items-center justify-between text-[10px] font-bold">
                <span className="text-[#666B62] dark:text-[#8E9A92]">مرة واحدة</span>
                <span
                  className={
                    isSelected
                      ? 'font-extrabold'
                      : 'text-[#8E9A92] dark:text-[#748279]'
                  }
                  style={isSelected ? { color: accentColor } : undefined}
                >
                  {isSelected ? 'تم الاختيار' : isLockedOut ? 'مكتمل' : 'اضغط للاختيار'}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
