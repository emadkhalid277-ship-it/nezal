import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Clock,
  EyeOff,
  Flag,
  Flame,
  Info,
  ListOrdered,
  Pause,
  Play,
  RotateCcw,
  Send,
  SkipForward,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import type { PointValue } from '../types/game';
import type { Top10RoundState, Top10TeamRef } from '../types/top10';

export interface Top10RoundModalProps {
  mode: 'local' | 'online';
  tileKey: string;
  subcategoryName: string;
  mainCategoryName?: string;
  points: PointValue;
  questionText: string;
  difficulty?: string;
  top10State: Top10RoundState;
  teams: Top10TeamRef[];
  timeLeft: number;
  timerDuration: number;
  timerPaused?: boolean;
  onToggleTimerPause?: () => void;
  onResetTimer?: () => void;
  canInteract: boolean;
  canEndEarly?: boolean;
  isSpectator?: boolean;
  isSubmitting?: boolean;
  errorMsg?: string | null;
  onSubmitGuess: (guess: string) => void | Promise<void>;
  onSkipTurn: () => void | Promise<void>;
  onEndQuestionEarly?: () => void | Promise<void>;
  onFinishRound: () => void | Promise<void>;
  onCloseBeforeStart?: () => void;
}

const RANKS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export const Top10RoundModal: React.FC<Top10RoundModalProps> = ({
  mode,
  subcategoryName,
  mainCategoryName,
  points,
  questionText,
  difficulty,
  top10State,
  teams,
  timeLeft,
  timerDuration,
  timerPaused = false,
  onToggleTimerPause,
  onResetTimer,
  canInteract,
  canEndEarly = false,
  isSpectator = false,
  isSubmitting = false,
  errorMsg,
  onSubmitGuess,
  onSkipTurn,
  onEndQuestionEarly,
  onFinishRound,
  onCloseBeforeStart,
}) => {
  const [guessInput, setGuessInput] = useState('');
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const safeTeams = useMemo<Top10TeamRef[]>(
    () =>
      teams.length > 0
        ? teams
        : [
            { id: 'team_1', name: 'الفريق 1', color: '#14543D' },
            { id: 'team_2', name: 'الفريق 2', color: '#F07842' },
          ],
    [teams]
  );

  const activeTeamIndex =
    top10State.activeTurnTeamIndex >= 0 && top10State.activeTurnTeamIndex < safeTeams.length
      ? top10State.activeTurnTeamIndex
      : 0;
  const activeTeam = safeTeams[activeTeamIndex] || safeTeams[0];

  const discoveredCount = top10State.discoveredEntries.length;
  const totalEntries = top10State.totalEntries || 10;
  const isCompleted = top10State.phase === 'completed';
  const isTiebreaker = top10State.phase === 'tiebreaker';
  const showEndQuestionButton = Boolean(
    !isSpectator &&
      top10State.phase === 'playing' &&
      canEndEarly &&
      onEndQuestionEarly
  );
  const shouldRevealAllEntries = Boolean(
    (isCompleted || (isTiebreaker && top10State.endedEarly)) &&
      Array.isArray(top10State.revealedAllEntries)
  );

  const discoveredByRank = useMemo(() => {
    const map = new Map<number, (typeof top10State.discoveredEntries)[number]>();
    for (const item of top10State.discoveredEntries) {
      map.set(item.rank, item);
    }
    return map;
  }, [top10State.discoveredEntries]);

  const revealedByRank = useMemo(() => {
    const map = new Map<number, string>();
    if (shouldRevealAllEntries && Array.isArray(top10State.revealedAllEntries)) {
      for (const item of top10State.revealedAllEntries) {
        map.set(item.rank, item.answer);
      }
    }
    return map;
  }, [shouldRevealAllEntries, top10State.revealedAllEntries]);

  const timerRatio = Math.max(
    0,
    Math.min(100, (timeLeft / Math.max(1, timerDuration)) * 100)
  );

  // Clear draft automatically whenever turn advances (keep text only if duplicate so player can edit or retype cleanly)
  const prevTurnCountRef = useRef<number>(top10State.turnCount);
  useEffect(() => {
    if (prevTurnCountRef.current !== top10State.turnCount) {
      prevTurnCountRef.current = top10State.turnCount;
      setGuessInput('');
    }
  }, [top10State.turnCount]);

  useEffect(() => {
    if (isCompleted || isTiebreaker) {
      setShowEndConfirm(false);
    }
  }, [isCompleted, isTiebreaker]);

  useEffect(() => {
    if (!isCompleted && canInteract && !showEndConfirm) {
      const id = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(id);
    }
  }, [activeTeamIndex, top10State.phase, canInteract, isCompleted, showEndConfirm]);

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canInteract || isCompleted || isSubmitting || showEndConfirm) return;
    const trimmed = guessInput.trim();
    if (!trimmed) return;
    await onSubmitGuess(trimmed);
  };

  const handleConfirmEarlyEnd = async () => {
    if (!onEndQuestionEarly || isSubmitting || !showEndQuestionButton) return;
    await onEndQuestionEarly();
    setShowEndConfirm(false);
  };

  const canCloseBeforeAnyGuess =
    mode === 'local' && !isCompleted && top10State.turnCount === 0 && Boolean(onCloseBeforeStart);

  const tiedIndicesSet = useMemo(
    () => new Set(top10State.tiedTeamIndices || []),
    [top10State.tiedTeamIndices]
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#1B1F1C]/78 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="top10-modal-heading"
    >
      <div className="relative w-full max-w-4xl max-h-[95dvh] flex flex-col bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-t-3xl rounded-b-none sm:rounded-3xl overflow-hidden shadow-2xl">
        {/* Top Dark Arena Header */}
        <div className="bg-[#1B1F1C] dark:bg-[#26322B] text-white px-3.5 sm:px-6 py-3 sm:py-4 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#14543D] text-white text-xs font-extrabold border border-white/15">
              <ListOrdered className="w-3.5 h-3.5 text-[#F07842]" />
              <span>Top 10</span>
            </span>

            {mainCategoryName && (
              <span className="hidden sm:inline text-xs text-white/65">
                {mainCategoryName} /
              </span>
            )}

            <span className="font-display text-xs sm:text-base font-bold text-white truncate max-w-[160px] sm:max-w-none">
              {subcategoryName}
            </span>

            <span className="text-white/35" aria-hidden="true">
              ·
            </span>

            <span className="font-mono tabular-nums text-xs sm:text-sm font-bold text-white bg-[#F07842] px-2.5 py-0.5 rounded-lg">
              جائزة الجولة: {points} نقطة
            </span>

            {difficulty && (
              <span className="text-[11px] text-white/75 hidden sm:inline">
                ({difficulty})
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Discovered Counter */}
            <div className="px-2.5 py-1.5 rounded-xl bg-white/10 border border-white/15 font-mono tabular-nums text-xs sm:text-sm font-extrabold text-white">
              {discoveredCount} / {totalEntries}
            </div>

            {!isCompleted && (
              <div className="flex items-center gap-1.5">
                <div
                  className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl font-mono tabular-nums text-xs sm:text-sm font-bold ${
                    timeLeft === 0
                      ? 'bg-rose-600 text-white'
                      : timeLeft <= 10
                      ? 'bg-[#F07842] text-white'
                      : 'bg-white/12 text-white'
                  }`}
                >
                  <Clock className="w-4 h-4" />
                  <span>{timeLeft === 0 ? 'انتهى (0ث)' : `${timeLeft}ث`}</span>
                </div>

                {mode === 'local' && onToggleTimerPause && (
                  <button
                    type="button"
                    onClick={onToggleTimerPause}
                    className="min-w-[40px] min-h-[40px] p-2 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
                    aria-label={timerPaused ? 'استئناف المؤقت' : 'إيقاف مؤقت'}
                    title={timerPaused ? 'استئناف المؤقت' : 'إيقاف مؤقت'}
                  >
                    {timerPaused ? (
                      <Play className="w-4 h-4" />
                    ) : (
                      <Pause className="w-4 h-4" />
                    )}
                  </button>
                )}

                {mode === 'local' && onResetTimer && (
                  <button
                    type="button"
                    onClick={onResetTimer}
                    className="min-w-[40px] min-h-[40px] p-2 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
                    aria-label="إعادة ضبط المؤقت"
                    title="إعادة ضبط المؤقت"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Countdown Progress Bar */}
        {!isCompleted && (
          <div
            aria-hidden="true"
            className="h-1.5 w-full bg-[#E5E8DD] dark:bg-[#26322B] overflow-hidden shrink-0"
          >
            <div
              className={`h-full transition-all duration-500 ease-linear ${
                timeLeft === 0
                  ? 'bg-rose-600'
                  : timeLeft <= 10
                  ? 'bg-[#F07842]'
                  : 'bg-[#14543D]'
              }`}
              style={{ width: `${timerRatio}%` }}
            />
          </div>
        )}

        {/* Turn Status Sub-Header */}
        <div className="bg-[#F7F8F1] dark:bg-[#1E2722] border-b border-[#E5E8DD] dark:border-[#2B3830] px-3.5 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {isCompleted ? (
              <div className="inline-flex items-center gap-2 font-bold text-[#14543D] dark:text-[#5CE0A4]">
                <Trophy className="w-4 h-4 text-[#F07842]" />
                <span>
                  انتهت جولة Top 10 — الفائز:{' '}
                  <strong className="text-[#1B1F1C] dark:text-[#F1F4EE]">
                    {top10State.winnerTeamName}
                  </strong>{' '}
                  (+{points} نقطة في النتيجة الرئيسية)
                </span>
              </div>
            ) : (
              <>
                <span className="font-bold text-[#52574E] dark:text-[#B5BFB7]">
                  {isTiebreaker ? 'جولة كسر التعادل — الدور على:' : 'الدور الحالي على:'}
                </span>
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-white font-bold shadow-2xs"
                  style={{ backgroundColor: activeTeam.color || '#14543D' }}
                >
                  <span className="w-2 h-2 rounded-full bg-white dark:bg-[#171E1A] shrink-0" />
                  <span className="truncate max-w-[170px] sm:max-w-none">
                    {activeTeam.name}
                  </span>
                </span>
                <span className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                  إجابة واحدة في هذا الدور (الأقل شيوعاً = نقاط ترتيب أعلى)
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {showEndQuestionButton && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowEndConfirm(true)}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-[#F07842]/50 bg-[#FEF2EC] dark:bg-[#2F1D16] hover:bg-[#F07842] hover:text-white disabled:opacity-45 text-[#D9602B] dark:text-[#FF9E70] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Flag className="w-3.5 h-3.5 shrink-0" />
                <span>إنهاء السؤال</span>
              </button>
            )}

            {canCloseBeforeAnyGuess && onCloseBeforeStart && (
              <button
                type="button"
                onClick={onCloseBeforeStart}
                className="min-h-[40px] px-3 text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] font-semibold cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                <span>إغلاق بدون احتساب</span>
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Stage */}
        <div className="p-3.5 sm:p-5 md:p-6 overflow-y-auto space-y-4 flex-1 bg-[#F3F5E9]/45">
          {/* Question Card */}
          <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4 sm:p-6 space-y-2.5 shadow-2xs text-center">
            <h3
              id="top10-modal-heading"
              className="font-display text-base sm:text-xl md:text-2xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] leading-relaxed"
            >
              {questionText}
            </h3>

            {(top10State.criteria || top10State.relevantDate || top10State.source) && (
              <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] sm:text-xs text-[#52574E] dark:text-[#B5BFB7] pt-1">
                {top10State.criteria && (
                  <span>المعيار: {top10State.criteria}</span>
                )}
                {top10State.criteria && top10State.relevantDate && (
                  <span aria-hidden="true">·</span>
                )}
                {top10State.relevantDate && (
                  <span>الفترة: {top10State.relevantDate}</span>
                )}
                {(top10State.criteria || top10State.relevantDate) &&
                  top10State.source && <span aria-hidden="true">·</span>}
                {top10State.source && <span>المرجع: {top10State.source}</span>}
              </div>
            )}
          </div>

          {/* Internal Top 10 Scoreboard (Explicitly Isolated from Main Scoreboard) */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] flex items-center gap-1.5">
                <Award className="w-4 h-4 text-[#F07842]" />
                <span>نقاط الترتيب الداخلية لهذه الجولة فقط</span>
              </span>
              <span className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                الفائز بهذه النقاط يحصد <strong className="text-[#1B1F1C] dark:text-[#F1F4EE]">+{points}</strong> في اللوحة الرئيسية فقط
              </span>
            </div>

            <div
              className={`grid gap-2.5 ${
                safeTeams.length === 2
                  ? 'grid-cols-2'
                  : safeTeams.length === 3
                  ? 'grid-cols-1 sm:grid-cols-3'
                  : 'grid-cols-2 lg:grid-cols-4'
              }`}
            >
              {safeTeams.map((team, idx) => {
                const score = top10State.internalScores?.[team.id] || 0;
                const isActiveTurn = !isCompleted && idx === activeTeamIndex;
                const isWinner =
                  isCompleted && top10State.winnerTeamIndex === idx;
                const isInTiebreaker = isTiebreaker && tiedIndicesSet.has(idx);

                return (
                  <div
                    key={team.id}
                    className={`rounded-2xl p-3 border transition-all bg-[#FFFFFF] dark:bg-[#171E1A] flex items-center justify-between gap-2 ${
                      isWinner
                        ? 'border-[#14543D] dark:border-[#5CE0A4]/50 ring-2 ring-[#14543D]/30 bg-[#EAF2EE]/55 dark:bg-[#143326]/55'
                        : isActiveTurn
                        ? 'border-[#F07842] ring-2 ring-[#F07842]/25'
                        : 'border-[#E5E8DD] dark:border-[#2B3830]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: team.color || '#14543D' }}
                      />
                      <div className="min-w-0">
                        <div className="font-display text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                          {team.name}
                        </div>
                        <div className="text-[10px] font-semibold text-[#52574E] dark:text-[#B5BFB7] truncate">
                          {isWinner
                            ? `فائز الجولة (+${points} رئيسية)`
                            : isActiveTurn
                            ? 'يلعب هذا الدور'
                            : isInTiebreaker
                            ? 'في كسر التعادل'
                            : isTiebreaker
                            ? 'خارج التعادل'
                            : 'بانتظار دوره'}
                        </div>
                      </div>
                    </div>

                    <div className="text-left shrink-0">
                      <div className="font-mono tabular-nums text-lg sm:text-xl font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
                        {score}
                      </div>
                      <div className="text-[10px] text-[#52574E] dark:text-[#B5BFB7]">نقطة ترتيب</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tie-Breaker Banner */}
          {isTiebreaker && top10State.tiebreakerPrompt && (
            <div className="bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/50 rounded-2xl p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-[#D9602B] dark:text-[#FF9E70]">
                  <Flame className="w-4 h-4 shrink-0" />
                  <span>
                    سؤال كسر التعادل — الدورة {top10State.tiebreakerCycleNumber || 1}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[#52574E] dark:text-[#B5BFB7]">
                  إجابة صحيحة = +1 نقطة حسم · التناوب بين المتعادلين فقط
                </span>
              </div>
              <p className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                {top10State.tiebreakerPrompt}
              </p>
            </div>
          )}

          {/* Feedback Message */}
          {top10State.lastFeedback && (
            <div
              className={`rounded-2xl p-3 sm:p-3.5 border flex items-start gap-2.5 text-xs sm:text-sm font-semibold ${
                top10State.lastFeedback.status === 'correct' ||
                top10State.lastFeedback.status === 'ended'
                  ? 'bg-[#EAF2EE] dark:bg-[#143326] border-[#14543D]/35 text-[#14543D] dark:text-[#5CE0A4]'
                  : top10State.lastFeedback.status === 'duplicate'
                  ? 'bg-[#FEF2EC] dark:bg-[#2F1D16] border-[#F07842]/45 text-[#9A3412]'
                  : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
              }`}
            >
              {top10State.lastFeedback.status === 'correct' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : top10State.lastFeedback.status === 'ended' ? (
                <Flag className="w-4 h-4 shrink-0 mt-0.5 text-[#F07842]" />
              ) : top10State.lastFeedback.status === 'duplicate' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#F07842]" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{top10State.lastFeedback.message}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-bold">
              {errorMsg}
            </div>
          )}

          {/* Active Input Form OR Spectator/Opponent Wait Card OR Final Summary */}
          {isCompleted ? (
            <div className="bg-[#EAF2EE] dark:bg-[#143326] border-2 border-[#14543D] dark:border-[#5CE0A4]/50 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-2 text-sm sm:text-lg font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
                    <Trophy className="w-5 h-5 text-[#F07842]" />
                    <span>
                      الفائز بجولة Top 10: {top10State.winnerTeamName}
                    </span>
                  </div>
                  <p className="text-xs text-[#1B1F1C] dark:text-[#F1F4EE]">
                    تم اعتماد <strong className="font-mono">+{points}</strong> نقطة في لوحة النتائج الرئيسية للفريق الفائز فقط (دون إضافة نقاط الترتيب الداخلية).
                    {top10State.endedEarly && (
                      <span className="block mt-1 text-[#52574E] dark:text-[#B5BFB7] font-semibold">
                        تم إنهاء السؤال مبكراً بعد اكتشاف {discoveredCount}/{totalEntries} — الإجابات غير المكتشفة لم تمنح أي نقاط.
                      </span>
                    )}
                  </p>
                </div>

                {!isSpectator && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void onFinishRound()}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#14543D] hover:bg-[#0F4230] disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer shrink-0 shadow-sm"
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      {mode === 'local'
                        ? `اعتماد النتيجة (+${points}) ومتابعة اللوحة`
                        : 'متابعة إلى اللوحة'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          ) : canInteract ? (
            <form
              onSubmit={(e) => void handleFormSubmit(e)}
              className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="top10-guess-input"
                  className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                >
                  {isTiebreaker
                    ? `إجابة ${activeTeam.name} لسؤال كسر التعادل:`
                    : `أدخل إجابة واحدة لفريق «${activeTeam.name}»:`}
                </label>
                <span className="text-[11px] text-[#52574E] dark:text-[#B5BFB7] inline-flex items-center gap-1">
                  <Info className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4]" />
                  <span>كل مركز غير مكتشف يعطي نقاطاً تساوي ترتيبه (1 ← 10)</span>
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  ref={inputRef}
                  id="top10-guess-input"
                  type="text"
                  value={guessInput}
                  onChange={(e) => setGuessInput(e.target.value)}
                  disabled={isSubmitting}
                  maxLength={160}
                  placeholder={
                    isTiebreaker
                      ? 'اكتب إجابة كسر التعادل هنا...'
                      : 'اكتب عنصراً واحداً من قائمة Top 10...'
                  }
                  className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border-2 border-[#D8DDD0] dark:border-[#2B3830] focus:bg-[#FFFFFF] dark:focus:bg-[#171E1A] focus:border-[#14543D] outline-none text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] placeholder:text-[#7B8075]"
                />

                <button
                  type="submit"
                  disabled={!guessInput.trim() || isSubmitting}
                  className="min-h-[48px] px-6 py-2.5 rounded-xl bg-[#F07842] hover:bg-[#D9632E] disabled:opacity-45 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer shrink-0 transition-colors"
                >
                  <Send className="w-4 h-4" />
                  <span>{isSubmitting ? 'جاري التحقق...' : 'إرسال الإجابة'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                  الإجابة الخاطئة لا تُقصي الفريق؛ يعود إليه الدور مجدداً في اللفة القادمة.
                </span>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void onSkipTurn()}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-45 flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  <span>تخطي الدور (0 نقاط)</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4 text-center space-y-1">
              <div className="text-xs sm:text-sm font-bold text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center gap-2">
                <Clock className="w-4 h-4 text-[#F07842]" />
                <span>
                  {isSpectator
                    ? `يلعب الآن: ${activeTeam.name} (وضع المشاهدة)`
                    : `ينتظر دور ${activeTeam.name} لتقديم إجابته...`}
                </span>
              </div>
              <p className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                تظهر كل إجابة مكتشفة ونقاطها مباشرة لدى جميع المشاركين فور إرسالها.
              </p>
            </div>
          )}

          {/* 10 Ranked Answers Grid — Never reveals undiscovered answers early! */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <h4 className="font-display text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                قائمة الترتيب (1 ← 10)
              </h4>
              <span className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                المركز 1 = 1 نقطة · المركز 10 = 10 نقاط
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {RANKS.map((rank) => {
                const discovered = discoveredByRank.get(rank);
                const revealedAnswer = revealedByRank.get(rank);
                const discovererTeam = discovered
                  ? safeTeams[discovered.discoveredByTeamIndex]
                  : null;
                const displayAnswer =
                  discovered?.answer || (shouldRevealAllEntries ? revealedAnswer : null);
                const isUndiscoveredRevealed = Boolean(!discovered && displayAnswer);

                return (
                  <div
                    key={rank}
                    className={`rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-2.5 transition-colors ${
                      discovered
                        ? 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#14543D]/40 dark:border-[#5CE0A4]/40 shadow-2xs'
                        : shouldRevealAllEntries
                        ? 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#E5E8DD] dark:border-[#2B3830]'
                        : 'bg-[#F7F8F1]/85 dark:bg-[#1E2722]/85 border-dashed border-[#D8DDD0] dark:border-[#2B3830]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-lg font-mono tabular-nums text-xs font-extrabold flex items-center justify-center shrink-0 ${
                          discovered
                            ? 'bg-[#14543D] text-white'
                            : 'bg-[#E5E8DD] dark:bg-[#26322B] text-[#52574E] dark:text-[#B5BFB7]'
                        }`}
                      >
                        {rank}
                      </span>

                      <div className="min-w-0">
                        {displayAnswer ? (
                          <>
                            <div className="font-display text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                              {displayAnswer}
                            </div>
                            {discovered ? (
                              <div className="flex items-center gap-1.5 text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{
                                    backgroundColor:
                                      discovererTeam?.color || '#14543D',
                                  }}
                                />
                                <span className="truncate">
                                  اكتشفه: {discovered.discoveredByTeamName}
                                </span>
                              </div>
                            ) : (
                              <div className="text-[11px] text-[#7B8075] font-medium">
                                لم تُكتشف · 0 نقاط
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="flex items-center gap-1.5 text-xs text-[#7B8075] font-semibold">
                            <EyeOff className="w-3.5 h-3.5 shrink-0" />
                            <span>إجابة مخفية #{rank}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="text-left shrink-0">
                      <span
                        className={`font-mono tabular-nums text-xs font-extrabold px-2 py-1 rounded-lg ${
                          discovered
                            ? 'bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4]'
                            : isUndiscoveredRevealed
                            ? 'bg-[#F3F5E9] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#7B8075]'
                            : 'bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]'
                        }`}
                        title={isUndiscoveredRevealed ? 'لم تُكتشف — 0 نقاط' : `نقاط الترتيب +${rank}`}
                      >
                        {isUndiscoveredRevealed ? '0' : `+${rank}`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Early End Confirmation Dialog */}
        {showEndConfirm && showEndQuestionButton && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[#1B1F1C]/65 backdrop-blur-xs"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="top10-early-end-title"
          >
            <div className="w-full max-w-md bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/35 text-[#F07842] flex items-center justify-center shrink-0">
                  <Flag className="w-5 h-5" />
                </div>
                <div className="space-y-1.5 min-w-0">
                  <h4
                    id="top10-early-end-title"
                    className="font-display text-base sm:text-lg font-extrabold text-[#1B1F1C] dark:text-[#F1F4EE]"
                  >
                    إنهاء السؤال
                  </h4>
                  <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7] leading-relaxed font-medium">
                    هل أنت متأكد من إنهاء السؤال؟ سيتم كشف الإجابات المتبقية وتحديد الفريق الفائز.
                  </p>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setShowEndConfirm(false)}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#F3F5E9] dark:bg-[#1E2722] hover:bg-[#E5E8DD] dark:hover:bg-[#2B3830] disabled:opacity-50 text-[#1B1F1C] dark:text-[#F1F4EE] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm font-bold whitespace-nowrap cursor-pointer transition-colors"
                >
                  العودة للعب
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleConfirmEarlyEnd()}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#F07842] hover:bg-[#D9632E] disabled:opacity-50 text-white text-xs sm:text-sm font-bold whitespace-nowrap cursor-pointer transition-colors shadow-xs"
                >
                  {isSubmitting ? 'جاري الإنهاء...' : 'نعم، إنهاء السؤال'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
