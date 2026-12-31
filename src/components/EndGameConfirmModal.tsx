import React, { useEffect, useId } from 'react';
import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import { Loader2 } from 'lucide-react';

export interface EndGameConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title?: string;
  message?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  zIndexClass?: string;
}

export const EndGameConfirmModal: React.FC<EndGameConfirmModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title = 'إنهاء اللعبة',
  message = 'هل أنت متأكد من إنهاء هذه اللعبة؟',
  confirmLabel = 'إنهاء',
  cancelLabel = 'إلغاء',
  loading = false,
  zIndexClass = 'z-[70]',
}) => {
  const titleId = useId();
  const messageId = useId();
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-4 bg-[#1B1F1C]/45 dark:bg-black/65 backdrop-blur-[4px]`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        dir="rtl"
        onClick={() => {
          if (!loading) onClose();
        }}
      >
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.94, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-[430px] rounded-[28px] bg-[#F5F7EC] dark:bg-[#19221D] border border-[#E5E8DD] dark:border-[#2B3830] px-6 py-8 sm:px-9 sm:py-9 shadow-[0_24px_60px_rgba(27,31,28,0.22)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.55)] text-center"
        >
          <h2
            id={titleId}
            className="font-display text-[26px] sm:text-[28px] font-extrabold leading-tight text-[#A9321C] dark:text-[#FF9470]"
          >
            {title}
          </h2>

          <p
            id={messageId}
            className="mt-3 text-base sm:text-[18px] font-semibold leading-relaxed text-[#14543D] dark:text-[#DCE6DF]"
          >
            {message}
          </p>

          <div className="mt-8 grid grid-cols-2 gap-3.5 sm:gap-4">
            <button
              type="button"
              disabled={loading}
              onClick={() => void onConfirm()}
              className="relative overflow-hidden min-h-[54px] sm:min-h-[58px] px-5 rounded-full bg-gradient-to-b from-[#F5854D] via-[#F07842] to-[#DE5E28] hover:brightness-105 text-white font-display text-lg font-extrabold shadow-[0_4px_0_#B9491B,0_10px_18px_rgba(240,120,66,0.28)] active:translate-y-[2px] active:shadow-[0_2px_0_#B9491B] transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F07842] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F5F7EC] dark:focus-visible:ring-offset-[#19221D]"
            >
              {/* Glossy arcade highlights matching NIZAL game button aesthetic */}
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute top-2 right-3 w-7 h-5 text-white/65"
                viewBox="0 0 28 20"
                fill="none"
              >
                <path
                  d="M4 4C11 4 19 6 23 14"
                  stroke="currentColor"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                />
              </svg>
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute top-2 left-3.5 w-3.5 h-3.5 text-white/65"
                viewBox="0 0 14 14"
                fill="none"
              >
                <path
                  d="M11 3.5C7.5 4.2 5 6.5 4 9.5"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
              </svg>

              {loading && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
              <span className="relative z-10 whitespace-nowrap">{confirmLabel}</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={onClose}
              className="min-h-[54px] sm:min-h-[58px] px-5 rounded-full bg-[#FAFCF2] dark:bg-[#222D27] hover:bg-[#ECEFD9] dark:hover:bg-[#2A3830] border border-[#D95B3D] dark:border-[#FF9470]/65 text-[#A9321C] dark:text-[#FF9470] font-display text-lg font-extrabold active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D95B3D] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F5F7EC] dark:focus-visible:ring-offset-[#19221D]"
            >
              <span className="whitespace-nowrap">{cancelLabel}</span>
            </button>
          </div>
        </motion.div>
      </div>
    </MotionConfig>
  );
};
