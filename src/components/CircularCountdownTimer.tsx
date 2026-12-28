import React, { useEffect, useRef, useState } from 'react';

interface CircularCountdownTimerProps {
  totalSeconds: number;
  remainingSeconds: number;
  expiresAt?: number | null;
  clockOffsetMs?: number;
  isActive?: boolean;
  isTimedOut?: boolean;
  onReachZero?: () => void;
  size?: number;
  strokeWidth?: number;
  variant?: 'light' | 'dark';
  label?: string;
  connectionWarning?: string | null;
}

export const CircularCountdownTimer: React.FC<CircularCountdownTimerProps> = ({
  totalSeconds,
  remainingSeconds,
  expiresAt,
  clockOffsetMs = 0,
  isActive = true,
  isTimedOut = false,
  onReachZero,
  size = 132,
  strokeWidth = 10,
  variant = 'light',
  label = 'ثانية',
  connectionWarning = null,
}) => {
  const safeTotal = Math.max(1, totalSeconds);
  const [smoothRemainingMs, setSmoothRemainingMs] = useState<number>(
    isTimedOut ? 0 : Math.max(0, remainingSeconds * 1000)
  );
  const onReachZeroRef = useRef(onReachZero);
  const reachedZeroForExpiresAtRef = useRef<number | null>(null);

  useEffect(() => {
    onReachZeroRef.current = onReachZero;
  }, [onReachZero]);

  useEffect(() => {
    if (isTimedOut) {
      setSmoothRemainingMs(0);
      return;
    }
    if (!isActive || !expiresAt) {
      setSmoothRemainingMs(Math.max(0, remainingSeconds * 1000));
      return;
    }

    const tick = () => {
      const serverAlignedNow = Date.now() + clockOffsetMs;
      const nextRemainingMs = Math.max(0, expiresAt - serverAlignedNow);
      setSmoothRemainingMs(nextRemainingMs);
      if (
        nextRemainingMs === 0 &&
        reachedZeroForExpiresAtRef.current !== expiresAt
      ) {
        reachedZeroForExpiresAtRef.current = expiresAt;
        onReachZeroRef.current?.();
      }
    };

    tick();
    const interval = window.setInterval(tick, 100);
    const handleResume = () => {
      if (!document.hidden) {
        tick();
      }
    };
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
    };
  }, [isActive, isTimedOut, expiresAt, clockOffsetMs, remainingSeconds]);

  const displayedSeconds = isTimedOut
    ? 0
    : isActive && expiresAt
    ? Math.max(0, Math.ceil(smoothRemainingMs / 1000))
    : Math.max(0, remainingSeconds);

  const progress = isTimedOut
    ? 0
    : Math.max(0, Math.min(1, smoothRemainingMs / (safeTotal * 1000)));

  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progress);

  const hasTimedOut = isTimedOut || (isActive && Boolean(expiresAt) && displayedSeconds === 0);
  const isCritical = !hasTimedOut && isActive && displayedSeconds > 0 && displayedSeconds <= 3;
  const isUrgent = !hasTimedOut && isActive && displayedSeconds > 0 && displayedSeconds <= 10;
  const isWarning = !hasTimedOut && isActive && displayedSeconds > 10 && displayedSeconds <= 15;

  const trackStroke =
    variant === 'dark' ? 'rgba(255, 255, 255, 0.16)' : '#E5E8DD';

  const progressStroke = hasTimedOut || isUrgent
    ? '#DC2626'
    : isWarning
    ? '#F07842'
    : variant === 'dark'
    ? '#F07842'
    : '#14543D';

  const numberColor = hasTimedOut || isUrgent
    ? variant === 'dark'
      ? 'text-[#FCA5A5]'
      : 'text-rose-600 dark:text-rose-400'
    : isWarning
    ? variant === 'dark'
      ? 'text-[#FDBA74]'
      : 'text-[#D9602B] dark:text-[#FF9E70]'
    : variant === 'dark'
    ? 'text-white'
    : 'text-[#1B1F1C] dark:text-[#F1F4EE]';

  const subTextColor = hasTimedOut || isCritical
    ? variant === 'dark'
      ? 'text-[#FCA5A5]'
      : 'text-rose-600 dark:text-rose-400'
    : variant === 'dark'
    ? 'text-white/75'
    : 'text-[#52574E] dark:text-[#B5BFB7]';

  const centerSubLabel = hasTimedOut
    ? 'انتهى الوقت!'
    : isCritical
    ? 'أسرع!'
    : isUrgent
    ? 'الوقت ينفد!'
    : isWarning
    ? 'قارب الوقت'
    : label;

  return (
    <div
      className="inline-flex flex-col items-center justify-center select-none gap-1.5"
      role="timer"
      aria-live="polite"
      aria-label={
        hasTimedOut
          ? 'انتهى الوقت!'
          : `الوقت المتبقي ${displayedSeconds} ${label}`
      }
    >
      <div
        className={`relative flex items-center justify-center rounded-full transition-all duration-200 ${
          isCritical
            ? 'ring-[6px] ring-rose-500/45 shadow-[0_0_24px_rgba(220,38,38,0.4)] scale-105 animate-pulse'
            : isUrgent
            ? 'ring-4 ring-rose-500/30 shadow-[0_0_16px_rgba(220,38,38,0.22)]'
            : isWarning
            ? 'ring-4 ring-[#F07842]/25'
            : ''
        }`}
        style={{ width: size, height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
          aria-hidden="true"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={trackStroke}
            strokeWidth={isUrgent ? strokeWidth + 2 : strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={progressStroke}
            strokeWidth={isUrgent ? strokeWidth + 2 : strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            style={{ transition: 'stroke-dashoffset 100ms linear, stroke 180ms ease' }}
          />
        </svg>

        <div className="absolute inset-0 flex flex-col items-center justify-center leading-none text-center px-2">
          <span
            className={`font-mono font-extrabold tabular-nums tracking-tight transition-transform duration-150 ${numberColor} ${
              isCritical ? 'scale-110' : ''
            }`}
            style={{ fontSize: Math.round(size * 0.34) }}
          >
            {displayedSeconds}
          </span>
          <span
            className={`font-sans font-extrabold mt-1 ${subTextColor}`}
            style={{ fontSize: Math.max(10, Math.round(size * 0.105)) }}
          >
            {centerSubLabel}
          </span>
        </div>
      </div>

      {connectionWarning && (
        <span
          className={`text-[11px] font-bold text-center ${
            variant === 'dark' ? 'text-[#FDBA74]' : 'text-[#D9602B] dark:text-[#FF9E70]'
          }`}
        >
          {connectionWarning}
        </span>
      )}
    </div>
  );
};

