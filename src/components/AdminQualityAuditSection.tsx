import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileWarning,
  ImageOff,
  Layers,
  Link2Off,
  Search,
  Sparkles,
  Check,
  ExternalLink,
} from 'lucide-react';
import type { SubcategoryItem, TriviaQuestion } from '../types/game';

interface AdminQualityAuditSectionProps {
  questions: TriviaQuestion[];
  subcategories: SubcategoryItem[];
  onOpenQuestionBank?: (searchQuery?: string) => void;
  onOpenSubcategories?: () => void;
}

type AuditTab = 'missing_images' | 'duplicates' | 'thin_subs' | 'unlinked_top10' | 'missing_meta';

const VISUAL_CATEGORY_KEYWORDS = [
  'اعلام',
  'أعلام',
  'خمن الدولة',
  'معالم حول العالم',
  'ملاعب',
  'شعارات',
  'شعارات كرة القدم',
  'سيارات',
  'خرائط',
];

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isVisualCategory(categoryName: string): boolean {
  const normCat = normalizeText(categoryName);
  return VISUAL_CATEGORY_KEYWORDS.some((kw) => normCat.includes(normalizeText(kw)));
}

const PAGE_SIZE = 35;

export const AdminQualityAuditSection: React.FC<AdminQualityAuditSectionProps> = ({
  questions,
  subcategories,
  onOpenQuestionBank,
  onOpenSubcategories,
}) => {
  const [activeTab, setActiveTab] = useState<AuditTab>('missing_images');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const audit = useMemo(() => {
    const missingImages: TriviaQuestion[] = [];
    const missingMeta: TriviaQuestion[] = [];
    const unlinkedTop10: TriviaQuestion[] = [];
    const textBuckets = new Map<string, TriviaQuestion[]>();
    const countBySubId = new Map<string, number>();

    let totalWithImages = 0;

    for (const q of questions) {
      if (q.imageUrl && q.imageUrl.trim()) {
        totalWithImages++;
      } else if (isVisualCategory(q.category)) {
        missingImages.push(q);
      }

      if (!q.explanation?.trim() || !q.source?.trim()) {
        missingMeta.push(q);
      }

      if (q.questionType === 'top10' && !q.subcategoryId?.trim()) {
        unlinkedTop10.push(q);
      }

      const normQ = normalizeText(q.questionText);
      if (normQ.length >= 10) {
        const list = textBuckets.get(normQ);
        if (list) list.push(q);
        else textBuckets.set(normQ, [q]);
      }

      if (q.subcategoryId) {
        countBySubId.set(q.subcategoryId, (countBySubId.get(q.subcategoryId) ?? 0) + 1);
      }
    }

    const duplicateGroups: Array<{ key: string; items: TriviaQuestion[] }> = [];
    for (const [key, items] of textBuckets.entries()) {
      if (items.length > 1) {
        duplicateGroups.push({ key, items });
      }
    }
    duplicateGroups.sort((a, b) => b.items.length - a.items.length);

    const thinSubcategories = subcategories
      .filter((s) => s.isActive && !s.isDeleted && !s.isComingSoon)
      .map((s) => ({ sub: s, count: countBySubId.get(s.id) ?? 0 }))
      .filter((entry) => entry.count <= 15)
      .sort((a, b) => a.count - b.count);

    const visualTotal = missingImages.length + questions.filter((q) => isVisualCategory(q.category) && q.imageUrl).length;
    const visualCoveragePct = visualTotal > 0 ? Math.round(((visualTotal - missingImages.length) / visualTotal) * 100) : 100;

    return {
      totalQuestions: questions.length,
      totalWithImages,
      visualCoveragePct,
      missingImages,
      duplicateGroups,
      thinSubcategories,
      unlinkedTop10,
      missingMeta,
    };
  }, [questions, subcategories]);

  const categoryOptions = useMemo(() => {
    const source =
      activeTab === 'missing_images'
        ? audit.missingImages
        : activeTab === 'unlinked_top10'
        ? audit.unlinkedTop10
        : activeTab === 'missing_meta'
        ? audit.missingMeta
        : [];
    return Array.from(new Set(source.map((q) => q.category))).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [activeTab, audit]);

  const normalizedSearch = normalizeText(searchQuery);

  const filteredQuestions = useMemo(() => {
    const base =
      activeTab === 'missing_images'
        ? audit.missingImages
        : activeTab === 'unlinked_top10'
        ? audit.unlinkedTop10
        : activeTab === 'missing_meta'
        ? audit.missingMeta
        : [];

    return base.filter((q) => {
      if (categoryFilter !== 'all' && q.category !== categoryFilter) return false;
      if (!normalizedSearch) return true;
      return (
        normalizeText(q.questionText).includes(normalizedSearch) ||
        normalizeText(q.correctAnswer).includes(normalizedSearch) ||
        normalizeText(q.category).includes(normalizedSearch)
      );
    });
  }, [activeTab, audit, categoryFilter, normalizedSearch]);

  const filteredDuplicateGroups = useMemo(() => {
    if (activeTab !== 'duplicates') return [];
    if (!normalizedSearch) return audit.duplicateGroups;
    return audit.duplicateGroups.filter((g) =>
      g.items.some(
        (q) =>
          normalizeText(q.questionText).includes(normalizedSearch) ||
          normalizeText(q.category).includes(normalizedSearch)
      )
    );
  }, [activeTab, audit.duplicateGroups, normalizedSearch]);

  const filteredThinSubs = useMemo(() => {
    if (activeTab !== 'thin_subs') return [];
    if (!normalizedSearch) return audit.thinSubcategories;
    return audit.thinSubcategories.filter(
      ({ sub }) =>
        normalizeText(sub.name).includes(normalizedSearch) ||
        normalizeText(sub.mainCategory).includes(normalizedSearch)
    );
  }, [activeTab, audit.thinSubcategories, normalizedSearch]);

  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const switchTab = (tab: AuditTab) => {
    setActiveTab(tab);
    setCategoryFilter('all');
    setVisibleCount(PAGE_SIZE);
  };

  const tabs: { id: AuditTab; label: string; count: number; icon: React.ReactNode; tone: string }[] = [
    {
      id: 'missing_images',
      label: 'صور ناقصة (فئات بصرية)',
      count: audit.missingImages.length,
      icon: <ImageOff className="w-4 h-4 shrink-0" />,
      tone: 'text-amber-700 dark:text-amber-300',
    },
    {
      id: 'duplicates',
      label: 'أسئلة مكررة محتملة',
      count: audit.duplicateGroups.length,
      icon: <AlertTriangle className="w-4 h-4 shrink-0" />,
      tone: 'text-rose-700 dark:text-rose-300',
    },
    {
      id: 'thin_subs',
      label: 'فئات قليلة الأسئلة',
      count: audit.thinSubcategories.length,
      icon: <Layers className="w-4 h-4 shrink-0" />,
      tone: 'text-[#14543D] dark:text-[#5CE0A4]',
    },
    {
      id: 'unlinked_top10',
      label: 'توب 10 غير مربوطة',
      count: audit.unlinkedTop10.length,
      icon: <Link2Off className="w-4 h-4 shrink-0" />,
      tone: 'text-[#D9602B] dark:text-[#FF9E70]',
    },
    {
      id: 'missing_meta',
      label: 'ناقص شرح أو مصدر',
      count: audit.missingMeta.length,
      icon: <FileWarning className="w-4 h-4 shrink-0" />,
      tone: 'text-[#52574E] dark:text-[#B5BFB7]',
    },
  ];

  return (
    <div className="space-y-5">
      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            الأسئلة المزوّدة بصور
          </div>
          <div className="font-mono tabular-nums text-2xl font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
            {audit.totalWithImages}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
            من أصل {audit.totalQuestions} سؤال
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            تغطية الصور البصرية
          </div>
          <div className="font-mono tabular-nums text-2xl font-extrabold text-[#F07842]">
            {audit.visualCoveragePct}%
          </div>
          <div className="h-1.5 rounded-full bg-[#E5E8DD] dark:bg-[#2B3830] overflow-hidden mt-1">
            <div
              className="h-full bg-[#F07842] rounded-full transition-all"
              style={{ width: `${audit.visualCoveragePct}%` }}
            />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            مجموعات مكررة محتملة
          </div>
          <div className="font-mono tabular-nums text-2xl font-extrabold text-rose-600 dark:text-rose-400">
            {audit.duplicateGroups.length}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
            نصوص متطابقة بعد التطبيع
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-1">
          <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
            فئات تحتاج إثراء (≤ 15)
          </div>
          <div className="font-mono tabular-nums text-2xl font-extrabold text-[#1B1F1C] dark:text-[#F1F4EE]">
            {audit.thinSubcategories.length}
          </div>
          <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
            وتوب 10 غير مربوطة: {audit.unlinkedTop10.length}
          </div>
        </div>
      </div>

      {/* Issue Tabs */}
      <div className="bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-2 flex flex-wrap gap-1.5">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchTab(tab.id)}
              className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#14543D] text-white shadow-xs'
                  : 'bg-[#F7F8F1] dark:bg-[#1E2722] text-[#1B1F1C] dark:text-[#F1F4EE] hover:bg-[#E5E8DD] dark:hover:bg-[#2B3830]'
              }`}
            >
              <span className={active ? 'text-white' : tab.tone}>{tab.icon}</span>
              <span>{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[11px] ${
                  active
                    ? 'bg-white/20 text-white'
                    : 'bg-white dark:bg-[#171E1A] text-[#52574E] dark:text-[#B5BFB7]'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Filters Row */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#666B62] dark:text-[#8E9A92] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            placeholder="ابحث بنص السؤال أو الإجابة أو اسم الفئة..."
            className="w-full min-h-[42px] pr-10 pl-3 rounded-xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-medium text-[#1B1F1C] dark:text-[#F1F4EE] placeholder:text-[#666B62] focus:outline-none focus:border-[#F07842]"
          />
        </div>
        {categoryOptions.length > 0 && (
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            className="min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] focus:outline-none focus:border-[#F07842]"
          >
            <option value="all">جميع الفئات ({categoryOptions.length})</option>
            {categoryOptions.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Results Body */}
      <div className="bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl overflow-hidden">
        {activeTab === 'thin_subs' ? (
          filteredThinSubs.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
              <div className="text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                ممتاز! لا توجد فئات قليلة الأسئلة ضمن نتائج البحث.
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830]">
              {filteredThinSubs.slice(0, visibleCount).map(({ sub, count }) => (
                <div
                  key={sub.id}
                  className="p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                        {sub.name}
                      </span>
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-[#F7F8F1] dark:bg-[#1E2722] text-[#52574E] dark:text-[#B5BFB7]">
                        {sub.mainCategory}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                      تحتاج على الأقل {Math.max(0, 20 - count)} سؤالاً إضافياً للوصول إلى 20 سؤالاً
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono tabular-nums text-xs font-extrabold px-2.5 py-1 rounded-lg ${
                        count < 10
                          ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                          : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {count} سؤال
                    </span>
                    {onOpenSubcategories && (
                      <button
                        type="button"
                        onClick={onOpenSubcategories}
                        className="min-h-[34px] px-3 rounded-lg bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#14543D] hover:text-white text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] transition-colors cursor-pointer"
                      >
                        فتح الفئات
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : activeTab === 'duplicates' ? (
          filteredDuplicateGroups.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
              <div className="text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                لا توجد نصوص أسئلة متطابقة مكررة حالياً!
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830]">
              {filteredDuplicateGroups.slice(0, visibleCount).map((group, gi) => (
                <div key={group.key + gi} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      مكرر {group.items.length} مرات
                    </span>
                    {onOpenQuestionBank && (
                      <button
                        type="button"
                        onClick={() => onOpenQuestionBank(group.items[0].questionText.slice(0, 28))}
                        className="min-h-[32px] px-2.5 rounded-lg bg-[#F7F8F1] dark:bg-[#1E2722] text-[11px] font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-1 hover:bg-[#14543D] hover:text-white transition-colors cursor-pointer"
                      >
                        <ExternalLink className="w-3 h-3" />
                        مراجعة في البنك
                      </button>
                    )}
                  </div>
                  <div className="text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] leading-relaxed">
                    {group.items[0].questionText}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {group.items.map((item) => (
                      <span
                        key={item.id}
                        className="text-[11px] px-2 py-1 rounded-lg bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]"
                      >
                        {item.category} · {item.points} ن
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : filteredQuestions.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Sparkles className="w-8 h-8 text-[#14543D] dark:text-[#5CE0A4] mx-auto" />
            <div className="text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              ممتاز! لا توجد عناصر تحتاج معالجة في هذا التبويب.
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830]">
            {filteredQuestions.slice(0, visibleCount).map((q) => (
              <div
                key={q.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-[#F7F8F1] dark:bg-[#1E2722] text-[#14543D] dark:text-[#5CE0A4]">
                      {q.category}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] font-bold text-[#F07842]">
                      {q.points} ن
                    </span>
                    {!q.explanation?.trim() && activeTab === 'missing_meta' && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300">
                        بدون شرح
                      </span>
                    )}
                    {!q.source?.trim() && activeTab === 'missing_meta' && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300">
                        بدون مصدر
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] leading-relaxed">
                    {q.questionText}
                  </div>
                  <div className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                    الإجابة: <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">{q.correctAnswer}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopy(q.questionText, q.id)}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[11px] font-bold text-[#1B1F1C] dark:text-[#F1F4EE] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === q.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedId === q.id ? 'نُسخ' : 'نسخ'}</span>
                  </button>
                  {onOpenQuestionBank && (
                    <button
                      type="button"
                      onClick={() => onOpenQuestionBank(q.questionText.slice(0, 28))}
                      className="min-h-[34px] px-3 rounded-lg bg-[#14543D] hover:bg-[#0E3F2D] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>فتح للتعديل</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Load More */}
      {(() => {
        const totalItems =
          activeTab === 'duplicates'
            ? filteredDuplicateGroups.length
            : activeTab === 'thin_subs'
            ? filteredThinSubs.length
            : filteredQuestions.length;
        if (visibleCount >= totalItems) return null;
        return (
          <div className="text-center">
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
              className="min-h-[42px] px-5 rounded-xl bg-white dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] hover:border-[#14543D] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] cursor-pointer transition-colors"
            >
              عرض المزيد ({totalItems - visibleCount} متبقٍ)
            </button>
          </div>
        );
      })()}
    </div>
  );
};
