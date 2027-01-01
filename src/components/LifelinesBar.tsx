import React, { useEffect, useState } from 'react';
import { Ban, Bomb, Hand, Lightbulb, Phone, Sparkles } from 'lucide-react';
import type {
  ActiveLifelineEffect,
  LifelineDefinition,
  LifelineUsageMap,
} from '../types/lifelines';
import { getRemainingLifelineUses } from '../services/lifelinesService';
import { LifelineIcon } from './LifelineIcon';

interface LifelinesBarProps {
  lifelines: LifelineDefinition[];
  teamId: string;
  teamName?: string;
  usageMap: LifelineUsageMap | null | undefined;
  activeEffects: ActiveLifelineEffect[];
  maxPerQuestion: number;
  disabled?: boolean;
  readOnlyMessage?: string;
  restPlayerOptions?: string[];
  onSelectRestPlayer?: (playerName: string) => void;
  onActivate: (lifeline: LifelineDefinition) => void;
}

export const LifelinesBar: React.FC<LifelinesBarProps> = ({
  lifelines,
  teamId,
  teamName,
  usageMap,
  activeEffects,
  maxPerQuestion,
  disabled = false,
  readOnlyMessage,
  restPlayerOptions,
  onSelectRestPlayer,
  onActivate,
}) => {
  const [consultTimeLeft, setConsultTimeLeft] = useState<number | null>(null);

  const activeCallFriend = activeEffects.find((e) => e.effectType === 'call_friend');
  const activeHint = activeEffects.find((e) => e.effectType === 'hint' && e.hintText);
  const activeBlock = activeEffects.find((e) => e.effectType === 'block');
  const activeTrap = activeEffects.find((e) => e.effectType === 'trap');
  const activeRest = activeEffects.find((e) => e.effectType === 'rest');

  useEffect(() => {
    if (!activeCallFriend) {
      setConsultTimeLeft(null);
      return;
    }
    const totalSec = Math.max(5, Math.round(activeCallFriend.effectValue || 30));
    const endAt = activeCallFriend.appliedAt + totalSec * 1000;
    const tick = () => {
      const rem = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      setConsultTimeLeft(rem);
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [activeCallFriend?.appliedAt, activeCallFriend?.effectValue]);

  if (lifelines.length === 0 && activeEffects.length === 0) {
    return null;
  }

  const usedOnThisQuestion = activeEffects.length;
  const reachedQuestionLimit = usedOnThisQuestion >= maxPerQuestion;

  return (
    <div className="rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] p-3 space-y-2.5 text-right">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
          <Sparkles className="w-3.5 h-3.5 text-[#F07842]" />
          <span>
            المساعدات التكتيكية{teamName ? ` · ${teamName}` : ''}
          </span>
        </div>
        <span className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92] font-mono tabular-nums">
          {readOnlyMessage
            ? readOnlyMessage
            : `${usedOnThisQuestion}/${maxPerQuestion} في هذا السؤال`}
        </span>
      </div>

      {/* Lifeline Action Buttons */}
      {lifelines.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {lifelines.map((item) => {
            const remaining = getRemainingLifelineUses(usageMap, teamId, item);
            const alreadyUsedHere = activeEffects.some(
              (eff) => eff.lifelineId === item.id
            );
            const isDisabled =
              disabled || remaining <= 0 || reachedQuestionLimit || alreadyUsedHere;

            return (
              <button
                key={item.id}
                type="button"
                disabled={isDisabled}
                onClick={() => onActivate(item)}
                title={item.description || item.name}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-all ${
                  alreadyUsedHere
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400/60 text-emerald-800 dark:text-emerald-300 cursor-default'
                    : isDisabled
                    ? 'bg-[#ECEFE6] dark:bg-[#171E1A] border-[#D8DDD0] dark:border-[#2B3830] text-[#8E9A92] cursor-not-allowed opacity-65'
                    : 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#D8DDD0] dark:border-[#2B3830] text-[#1B1F1C] dark:text-[#F1F4EE] hover:border-[#F07842] hover:bg-[#FEF2EC] dark:hover:bg-[#2F1D16] cursor-pointer shadow-xs'
                }`}
              >
                <span
                  className="w-5 h-5 rounded-md flex items-center justify-center text-white shrink-0"
                  style={{ backgroundColor: item.colorHex || '#14543D' }}
                >
                  <LifelineIcon iconKey={item.iconKey} className="w-3 h-3" />
                </span>
                <span>{item.name}</span>
                <span className="font-bold text-[10px] px-1.5 py-0.5 rounded-md bg-black/5 dark:bg-white/10">
                  {alreadyUsedHere ? 'مفعّلة' : remaining <= 0 ? 'مستخدمة' : 'متاحة'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Active Effects Badges */}
      {activeEffects.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#E5E8DD] dark:border-[#2B3830]">
          {activeEffects.map((eff, idx) => (
            <span
              key={`${eff.lifelineId}_${idx}`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold text-white"
              style={{ backgroundColor: eff.colorHex || '#14543D' }}
            >
              <LifelineIcon iconKey={eff.iconKey} className="w-3 h-3" />
              <span>
                {eff.name}
                {eff.effectType === 'double_points' ? ` ×${eff.effectValue}` : ''}
                {eff.effectType === 'extra_time' ? ` +${eff.effectValue}ث` : ''}
              </span>
            </span>
          ))}
        </div>
      )}

      {/* Hint Box */}
      {activeHint && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300/70 dark:border-amber-700/60 text-xs font-bold text-amber-900 dark:text-amber-200">
          <Lightbulb className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>التلميح: {activeHint.hintText}</span>
        </div>
      )}

      {/* Call-a-Friend Consultation Timer */}
      {activeCallFriend && consultTimeLeft !== null && (
        <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-300/70 dark:border-emerald-700/60 text-xs font-bold text-emerald-900 dark:text-emerald-200">
          <div className="inline-flex items-center gap-1.5">
            <Phone className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              {consultTimeLeft > 0
                ? 'وقت الاستشارة / الاتصال بصديق جارٍ الآن'
                : 'انتهى وقت الاستشارة!'}
            </span>
          </div>
          <span className="font-mono tabular-nums text-sm font-extrabold">
            {consultTimeLeft}ث
          </span>
        </div>
      )}
      {/* Block Banner */}
      {activeBlock && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-300/80 dark:border-red-800/70 text-xs font-bold text-red-900 dark:text-red-200">
          <Ban className="w-4 h-4 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
          <span>بلوك مفعّل: هذا السؤال محصور للفريق صاحب الدور فقط — ممنوع تدخل أو مساعدات الفريق الثاني!</span>
        </div>
      )}

      {/* Trap Banner */}
      {activeTrap && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-400/80 dark:border-amber-700/70 text-xs font-bold text-amber-900 dark:text-amber-200">
          <Bomb className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>
            الفخ مفعّل: تم تمرير السؤال للفريق الثاني! إذا أجاب خطأً تُحسب النقاط لصاحب الفخ.
          </span>
        </div>
      )}

      {/* Rest Banner */}
      {activeRest && (
        <div className="space-y-2 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300/80 dark:border-rose-700/70 text-xs font-bold text-rose-900 dark:text-rose-200">
          <div className="flex items-start gap-2">
            <Hand className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>
              استريح مفعّلة:{' '}
              {activeRest.targetPlayerName
                ? `«${activeRest.targetPlayerName}» يأخذ استراحة ولا يشارك في الإجابة على هذا السؤال!`
                : 'أكثر لاعب مثقف في الفريق المنافس يأخذ استراحة ولا يشارك في الإجابة على هذا السؤال!'}
            </span>
          </div>
          {Array.isArray(restPlayerOptions) && restPlayerOptions.length > 1 && onSelectRestPlayer && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-rose-200/80 dark:border-rose-800/60">
              <span className="text-[11px] font-bold opacity-85">اختر اللاعب:</span>
              {restPlayerOptions.map((name) => {
                const selected = activeRest.targetPlayerName === name;
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => onSelectRestPlayer(name)}
                    className={`min-h-[28px] px-2.5 py-0.5 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                      selected
                        ? 'bg-rose-600 text-white'
                        : 'bg-white dark:bg-[#171E1A] border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 hover:bg-rose-100'
                    }`}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
