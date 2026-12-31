import React, { useEffect, useId } from 'react';
import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import { Layers, X } from 'lucide-react';
import { SubcategoryItem } from '../types/game';
import { NewCategoryShowcaseItem } from '../utils/newCategoriesFeed';
import { CategoryCardArtwork } from './CategoryCardArtwork';

export interface NewCategoriesModalProps {
  isOpen: boolean;
  items: NewCategoryShowcaseItem[];
  onClose: () => void;
  onPlayNow: () => void;
  onSelectCategory?: (subcategory: SubcategoryItem) => void;
}

export const NewCategoriesModal: React.FC<NewCategoriesModalProps> = ({
  isOpen,
  items,
  onClose,
  onPlayNow,
  onSelectCategory,
}) => {
  const titleId = useId();
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || items.length === 0) return null;

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="fixed inset-0 z-[65] flex items-center justify-center p-3 sm:p-5 bg-[#1B1F1C]/55 dark:bg-black/70 backdrop-blur-[4px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        dir="rtl"
        onClick={onClose}
      >
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.95, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-[680px] max-h-[88dvh] flex flex-col rounded-[28px] overflow-hidden bg-[#F5F7EC] dark:bg-[#171F1B] border border-[#E5E8DD] dark:border-[#2B3830] shadow-[0_28px_70px_rgba(27,31,28,0.28)] dark:shadow-[0_28px_70px_rgba(0,0,0,0.6)]"
        >
          {/* Deep Emerald NIZAL Header */}
          <div className="bg-[#14543D] dark:bg-[#0E3F2D] px-5 sm:px-7 py-3.5 sm:py-4 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <Layers className="w-5 h-5 sm:w-6 sm:h-6 text-[#F5F7EC] shrink-0" />
              <h2
                id={titleId}
                className="font-display text-lg sm:text-[22px] font-extrabold text-white leading-tight truncate"
              >
                فئات جديدة
              </h2>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#F5F7EC] dark:bg-[#1E2722] hover:bg-white dark:hover:bg-[#28342D] text-[#14543D] dark:text-[#DCE6DF] flex items-center justify-center shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F07842]"
            >
              <X className="w-5 h-5 stroke-[2.5]" />
            </button>
          </div>

          {/* Scrollable Cards Grid */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-7 pt-5 pb-4 [scrollbar-color:#F07842_transparent] [scrollbar-width:thin]">
            <p className="text-center text-sm sm:text-[15px] font-semibold text-[#14543D] dark:text-[#DCE6DF] mb-5 leading-relaxed">
              فئات جديدة ومجددة بانتظارك! تصفّحها وابدأ التحدي مع أصدقائك الحين.
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
              {items.map(({ subcategory, status }) => {
                const isNew = status === 'new';
                return (
                  <button
                    key={subcategory.id}
                    type="button"
                    onClick={() => {
                      if (onSelectCategory) {
                        onSelectCategory(subcategory);
                      } else {
                        onPlayNow();
                      }
                    }}
                    className="group relative flex flex-col rounded-2xl overflow-hidden bg-[#FFFFFF] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] shadow-xs hover:shadow-md hover:-translate-y-0.5 hover:border-[#F07842]/70 transition-all duration-150 cursor-pointer text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F07842]"
                  >
                    <div className="relative aspect-[4/3.6] w-full overflow-hidden bg-[#FDF0D9] dark:bg-[#24302A]">
                      <span
                        className={`absolute top-2 right-2 z-10 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold text-white shadow-xs ${
                          isNew ? 'bg-[#14543D]' : 'bg-[#F07842]'
                        }`}
                      >
                        {isNew ? 'جديدة' : 'مجددة'}
                      </span>

                      <CategoryCardArtwork
                        name={subcategory.name}
                        mainCategory={subcategory.mainCategory}
                        imageUrl={subcategory.imageUrl}
                      />
                    </div>

                    <div className="px-2.5 py-2.5 sm:py-3 bg-[#FFFFFF] dark:bg-[#1E2722] flex-1 flex items-center justify-center">
                      <span className="font-display text-xs sm:text-sm font-extrabold text-[#1B1F1C] dark:text-[#F1F4EE] leading-snug line-clamp-1">
                        {subcategory.name}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sticky Bottom Glossy Play CTA */}
          <div className="px-4 sm:px-7 py-3.5 sm:py-4 bg-gradient-to-t from-[#F5F7EC] via-[#F5F7EC] to-[#F5F7EC]/80 dark:from-[#171F1B] dark:via-[#171F1B] dark:to-[#171F1B]/80 shrink-0">
            <button
              type="button"
              onClick={onPlayNow}
              className="relative overflow-hidden w-full min-h-[54px] sm:min-h-[58px] px-6 rounded-full bg-gradient-to-b from-[#F5854D] via-[#F07842] to-[#DE5E28] hover:brightness-105 text-white font-display text-lg sm:text-xl font-extrabold shadow-[0_4px_0_#B9491B,0_12px_22px_rgba(240,120,66,0.3)] active:translate-y-[2px] active:shadow-[0_2px_0_#B9491B] transition-all cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F07842] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F5F7EC] dark:focus-visible:ring-offset-[#171F1B]"
            >
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute top-2 right-4 w-7 h-5 text-white/65"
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
                className="pointer-events-none absolute top-2 left-4 w-3.5 h-3.5 text-white/65"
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
              <span className="relative z-10 whitespace-nowrap">العب الآن</span>
            </button>
          </div>
        </motion.div>
      </div>
    </MotionConfig>
  );
};
