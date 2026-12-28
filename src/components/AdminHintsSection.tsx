import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCheck,
  ChevronDown,
  Edit3,
  Lightbulb,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { TriviaQuestion } from '../types/game';
import {
  MAX_HINT_LENGTH,
  type HintDefaultStatus,
  type HintSource,
  type HintStatus,
  type QuestionHintItem,
} from '../types/hints';
import {
  approveHintsBatch,
  buildFullHintBank,
  deleteHintItem,
  fetchHintBankFromFirestore,
  getHintDefaultStatus,
  loadAllBundledQuestionsForHints,
  setDefaultHintBankStatus,
  updateHintStatus,
  upsertHintItem,
} from '../services/hintsService';
import { AlertBanner, EmptyState } from './ui';

interface AdminHintsSectionProps {
  adminUid: string;
  questions: TriviaQuestion[];
}

type StatusFilter = 'all' | HintStatus;

const PAGE_SIZE = 40;

const STATUS_META: Record<HintStatus, { label: string; badgeClass: string }> = {
  pending: {
    label: 'بانتظار المراجعة',
    badgeClass: 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300',
  },
  approved: {
    label: 'معتمد',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300',
  },
  rejected: {
    label: 'مرفوض',
    badgeClass: 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300',
  },
};

const SOURCE_META: Record<HintSource, string> = {
  assistant_seed: 'مجهّز يدوياً',
  admin: 'معدّل من المشرف',
  auto: 'مجهّز تلقائياً',
};

export const AdminHintsSection: React.FC<AdminHintsSectionProps> = ({
  adminUid,
  questions,
}) => {
  const [items, setItems] = useState<QuestionHintItem[]>(() => buildFullHintBank(questions));
  const [defaultStatus, setDefaultStatus] = useState<HintDefaultStatus>(() => getHintDefaultStatus());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Edit state
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  // Add custom hint form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [qPickerSearch, setQPickerSearch] = useState('');
  const [selectedQuestionId, setSelectedQuestionId] = useState('');
  const [newHintText, setNewHintText] = useState('');
  const [newHintStatus, setNewHintStatus] = useState<HintStatus>('approved');

  const questionById = useMemo(() => {
    const map = new Map<string, TriviaQuestion>();
    for (const q of questions) {
      map.set(q.id, q);
    }
    return map;
  }, [questions]);

  useEffect(() => {
    let mounted = true;
    setLoadingCatalog(true);
    setLoadingRemote(true);
    void loadAllBundledQuestionsForHints()
      .then((bundled) => {
        if (!mounted) return;
        setItems(buildFullHintBank(questions, bundled));
        setLoadingCatalog(false);
        return fetchHintBankFromFirestore(questions);
      })
      .then((res) => {
        if (!mounted || !res) return;
        setItems(res.items);
        setDefaultStatus(res.defaultStatus);
      })
      .finally(() => {
        if (mounted) {
          setLoadingCatalog(false);
          setLoadingRemote(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [questions]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [statusFilter, categoryFilter, searchQuery]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const it of items) {
      if (it.status === 'pending') pending++;
      else if (it.status === 'approved') approved++;
      else if (it.status === 'rejected') rejected++;
    }
    return { all: items.length, pending, approved, rejected };
  }, [items]);

  const enrichedItems = useMemo(() => {
    return items.map((item) => {
      const q = questionById.get(item.questionId);
      return {
        ...item,
        questionText: item.questionText || q?.questionText || 'سؤال غير متوفر في القائمة الحالية',
        category: item.category || q?.category || 'عام',
        correctAnswer: item.correctAnswer || q?.correctAnswer || '',
      };
    });
  }, [items, questionById]);

  const categoryOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of enrichedItems) {
      const cat = it.category || 'عام';
      map.set(cat, (map.get(cat) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [enrichedItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedItems.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.hintText.toLowerCase().includes(q) ||
        (item.questionText || '').toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q) ||
        (item.correctAnswer || '').toLowerCase().includes(q) ||
        item.questionId.toLowerCase().includes(q)
      );
    });
  }, [enrichedItems, statusFilter, categoryFilter, searchQuery]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount]
  );

  const filteredPendingCount = useMemo(() => {
    let c = 0;
    for (const it of filteredItems) {
      if (it.status === 'pending') c++;
    }
    return c;
  }, [filteredItems]);

  const pickerCandidates = useMemo(() => {
    const q = qPickerSearch.trim().toLowerCase();
    return questions
      .filter((item) => {
        if (!q) return true;
        return (
          item.questionText.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.correctAnswer.toLowerCase().includes(q)
        );
      })
      .slice(0, 50);
  }, [questions, qPickerSearch]);

  const handleRefresh = async () => {
    setLoadingRemote(true);
    setFeedback(null);
    try {
      const res = await fetchHintBankFromFirestore(questions);
      setItems(res.items);
      setDefaultStatus(res.defaultStatus);
      setFeedback({ type: 'success', text: `تم تحديث بنك التلميحات (${res.items.length.toLocaleString('en-US')} سؤال).` });
    } finally {
      setLoadingRemote(false);
    }
  };

  const handleStatusChange = async (item: QuestionHintItem, status: HintStatus) => {
    setBusyId(item.questionId);
    setFeedback(null);
    try {
      const res = await updateHintStatus(item, status, adminUid, questions);
      setItems(res.items);
      setDefaultStatus(res.defaultStatus);
      const label =
        status === 'approved'
          ? 'تم اعتماد التلميح.'
          : status === 'rejected'
          ? 'تم رفض التلميح.'
          : 'تمت إعادة التلميح للمراجعة.';
      setFeedback({
        type: res.notice ? 'warning' : 'success',
        text: res.notice ? `${label} ${res.notice}` : label,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleStartEdit = (item: QuestionHintItem) => {
    setEditingQuestionId(item.questionId);
    setEditingText(item.hintText);
    setFeedback(null);
  };

  const handleSaveEdit = async (item: QuestionHintItem, autoApprove = false) => {
    const clean = editingText.trim();
    if (!clean) {
      setFeedback({ type: 'error', text: 'نص التلميح لا يمكن أن يكون فارغاً.' });
      return;
    }
    setBusyId(item.questionId);
    setFeedback(null);
    try {
      const res = await upsertHintItem(
        {
          id: item.id,
          questionId: item.questionId,
          questionText: item.questionText,
          category: item.category,
          correctAnswer: item.correctAnswer,
          hintText: clean,
          status: autoApprove ? 'approved' : item.status,
          source: 'admin',
        },
        adminUid,
        questions
      );
      setItems(res.items);
      setDefaultStatus(res.defaultStatus);
      setEditingQuestionId(null);
      setEditingText('');
      const msg = autoApprove ? 'تم تعديل التلميح واعتماده.' : 'تم حفظ تعديل التلميح.';
      setFeedback({
        type: res.notice ? 'warning' : 'success',
        text: res.notice ? `${msg} ${res.notice}` : msg,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteOverride = async (questionId: string) => {
    setBusyId(questionId);
    setFeedback(null);
    try {
      const res = await deleteHintItem(questionId, adminUid, questions);
      setItems(res.items);
      setDefaultStatus(res.defaultStatus);
      const msg = 'تمت إزالة التعديل واستعادة التلميح المجهّز الافتراضي.';
      setFeedback({
        type: res.notice ? 'warning' : 'success',
        text: res.notice ? `${msg} ${res.notice}` : msg,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleAddCustomHint = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = questionById.get(selectedQuestionId);
    if (!q) {
      setFeedback({ type: 'error', text: 'يرجى اختيار سؤال أولاً.' });
      return;
    }
    const clean = newHintText.trim();
    if (!clean) {
      setFeedback({ type: 'error', text: 'يرجى كتابة نص التلميح البسيط.' });
      return;
    }
    setBusyId(q.id);
    setFeedback(null);
    try {
      const res = await upsertHintItem(
        {
          questionId: q.id,
          questionText: q.questionText,
          category: q.category,
          correctAnswer: q.correctAnswer,
          hintText: clean,
          status: newHintStatus,
          source: 'admin',
        },
        adminUid,
        questions
      );
      setItems(res.items);
      setDefaultStatus(res.defaultStatus);
      setShowAddForm(false);
      setSelectedQuestionId('');
      setNewHintText('');
      setQPickerSearch('');
      setFeedback({
        type: res.notice ? 'warning' : 'success',
        text: res.notice ? `تمت إضافة التلميح. ${res.notice}` : 'تمت إضافة التلميح إلى البنك.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveAll = async () => {
    setBulkBusy(true);
    setFeedback(null);
    try {
      const res = await setDefaultHintBankStatus('approved', adminUid, questions);
      setItems(res.items);
      setDefaultStatus(res.defaultStatus);
      setStatusFilter('approved');
      const msg = 'تم اعتماد جميع التلميحات الجاهزة مع الإبقاء على أي تلميح مرفوض أو معدّل كما هو.';
      setFeedback({
        type: res.notice ? 'warning' : 'success',
        text: res.notice ? `${msg} ${res.notice}` : msg,
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleReturnAllToPending = async () => {
    setBulkBusy(true);
    setFeedback(null);
    try {
      const res = await setDefaultHintBankStatus('pending', adminUid, questions);
      setItems(res.items);
      setDefaultStatus(res.defaultStatus);
      setStatusFilter('pending');
      const msg = 'تمت إعادة التلميحات غير المعدّلة إلى قائمة المراجعة.';
      setFeedback({
        type: res.notice ? 'warning' : 'success',
        text: res.notice ? `${msg} ${res.notice}` : msg,
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleApproveFiltered = async () => {
    const batch = filteredItems.filter((i) => i.status === 'pending').slice(0, 200);
    if (batch.length === 0) return;
    setBulkBusy(true);
    setFeedback(null);
    try {
      const res = await approveHintsBatch(batch, adminUid, questions);
      setItems(res.items);
      setDefaultStatus(res.defaultStatus);
      const msg = `تم اعتماد ${res.count} تلميح ضمن التصفية الحالية.`;
      setFeedback({
        type: res.notice ? 'warning' : 'success',
        text: res.notice ? `${msg} ${res.notice}` : msg,
      });
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {feedback && (
        <AlertBanner
          tone={
            feedback.type === 'success'
              ? 'success'
              : feedback.type === 'warning'
              ? 'warning'
              : 'error'
          }
          onDismiss={() => setFeedback(null)}
        >
          {feedback.text}
        </AlertBanner>
      )}

      {/* Header */}
      <div className="p-5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center gap-2">
              <Lightbulb className="w-5 h-5 text-amber-500" />
              <span>بنك التلميحات لجميع أسئلة اللعبة</span>
            </h2>
            <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7]">
              تم تجهيز تلميحات بسيطة وغير حارقة لـ{' '}
              <strong>{counts.all.toLocaleString('en-US')} سؤال</strong> في{' '}
              <strong>{categoryOptions.length} فئة</strong>. فقط التلميحات <strong>المعتمدة</strong> تظهر للاعبين عند استخدام مساعدة «تلميح»، والبقية تعرض تلميح الحرف الأول وعدد الكلمات.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingRemote || bulkBusy}
              onClick={() => void handleRefresh()}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRemote ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
            {defaultStatus === 'pending' ? (
              <button
                type="button"
                disabled={bulkBusy || loadingCatalog || counts.pending === 0}
                onClick={() => void handleApproveAll()}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCheck className="w-4 h-4" />
                <span>اعتماد جميع التلميحات ({counts.all.toLocaleString('en-US')})</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={bulkBusy || loadingCatalog}
                onClick={() => void handleReturnAllToPending()}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 disabled:opacity-60 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إرجاع غير المعدّل للمراجعة</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة تلميح لسؤال</span>
            </button>
          </div>
        </div>

        {/* Status Filter Tabs, Category Filter & Search */}
        <div className="pt-3 border-t border-[#E5E8DD] dark:border-[#2B3830] flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'pending', label: `بانتظار المراجعة (${counts.pending.toLocaleString('en-US')})` },
                  { id: 'approved', label: `معتمدة (${counts.approved.toLocaleString('en-US')})` },
                  { id: 'rejected', label: `مرفوضة (${counts.rejected.toLocaleString('en-US')})` },
                  { id: 'all', label: `الكل (${counts.all.toLocaleString('en-US')})` },
                ] as Array<{ id: StatusFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-[#14543D] text-white'
                      : 'bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7] hover:border-[#14543D]/40'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {filteredPendingCount > 0 && (categoryFilter !== 'all' || searchQuery.trim()) && (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void handleApproveFiltered()}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600/90 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>اعتماد المعروض ({Math.min(200, filteredPendingCount)})</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="تصفية حسب الفئة"
              className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] focus:outline-none focus:border-[#14543D]"
            >
              <option value="all">كل الفئات ({categoryOptions.length})</option>
              {categoryOptions.map(([cat, count]) => (
                <option key={cat} value={cat}>
                  {cat} ({count})
                </option>
              ))}
            </select>

            <div className="relative w-full">
              <Search className="w-4 h-4 text-[#666B62] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث بالسؤال أو الإجابة أو التلميح..."
                className="w-full min-h-[40px] pr-9 pl-3 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-xs text-[#1B1F1C] dark:text-[#F1F4EE] focus:outline-none focus:border-[#14543D]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Add Custom Hint Form */}
      {showAddForm && (
        <form
          onSubmit={(e) => void handleAddCustomHint(e)}
          className="p-5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border-2 border-[#14543D]/30 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              إضافة تلميح مخصص لسؤال
            </h3>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                ابحث عن السؤال
              </label>
              <input
                type="search"
                value={qPickerSearch}
                onChange={(e) => setQPickerSearch(e.target.value)}
                placeholder="اكتب كلمة من السؤال أو الفئة..."
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-xs text-[#1B1F1C] dark:text-[#F1F4EE]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                اختر السؤال *
              </label>
              <select
                required
                value={selectedQuestionId}
                onChange={(e) => setSelectedQuestionId(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
              >
                <option value="">-- اختر سؤالاً --</option>
                {pickerCandidates.map((q) => (
                  <option key={q.id} value={q.id}>
                    [{q.category}] {q.questionText.slice(0, 70)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedQuestionId && questionById.get(selectedQuestionId) && (
            <div className="p-3 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs space-y-1">
              <div className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                {questionById.get(selectedQuestionId)?.questionText}
              </div>
              <div className="text-[#14543D] dark:text-[#5CE0A4] font-semibold">
                الإجابة: {questionById.get(selectedQuestionId)?.correctAnswer}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2 space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                نص التلميح البسيط * (حد أقصى {MAX_HINT_LENGTH} حرف)
              </label>
              <input
                type="text"
                required
                maxLength={MAX_HINT_LENGTH}
                value={newHintText}
                onChange={(e) => setNewHintText(e.target.value)}
                placeholder="مثال: دولة عربية في شمال أفريقيا"
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-sm text-[#1B1F1C] dark:text-[#F1F4EE]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                الحالة عند الحفظ
              </label>
              <select
                value={newHintStatus}
                onChange={(e) => setNewHintStatus(e.target.value as HintStatus)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
              >
                <option value="approved">معتمد مباشرة</option>
                <option value="pending">بانتظار المراجعة</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="min-h-[40px] px-4 rounded-xl border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busyId !== null}
              className="min-h-[40px] px-5 rounded-xl bg-[#14543D] hover:bg-[#0E3F2E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>حفظ التلميح</span>
            </button>
          </div>
        </form>
      )}

      {/* Hint Bank List */}
      {loadingCatalog ? (
        <div className="p-8 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-center text-sm font-bold text-[#52574E] dark:text-[#B5BFB7]">
          جاري تحميل جميع أسئلة اللعبة وتجهيز التلميحات...
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830]">
          <EmptyState
            icon={<Lightbulb className="w-7 h-7 text-amber-500" />}
            title="لا توجد تلميحات مطابقة للتصفية الحالية"
            description="جرّب تغيير الفئة أو الحالة أو مسح نص البحث."
          />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="text-xs font-bold text-[#52574E] dark:text-[#8E9A92] px-1">
            عرض {visibleItems.length.toLocaleString('en-US')} من أصل {filteredItems.length.toLocaleString('en-US')} تلميح مطابق
          </div>

          {visibleItems.map((item) => {
            const isEditing = editingQuestionId === item.questionId;
            const isBusy = busyId === item.questionId || bulkBusy;
            const sMeta = STATUS_META[item.status];
            return (
              <div
                key={item.questionId}
                className="p-4 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4]">
                        {item.category}
                      </span>
                      <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${sMeta.badgeClass}`}>
                        {sMeta.label}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]">
                        {SOURCE_META[item.source]}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      {item.questionText}
                    </div>
                    {item.correctAnswer && (
                      <div className="text-[11px] font-semibold text-[#52574E] dark:text-[#8E9A92]">
                        الإجابة الصحيحة:{' '}
                        <span className="text-[#14543D] dark:text-[#5CE0A4] font-bold">
                          {item.correctAnswer}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {isEditing ? (
                  <div className="space-y-2.5 pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830]">
                    <input
                      type="text"
                      maxLength={MAX_HINT_LENGTH}
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#14543D] text-sm text-[#1B1F1C] dark:text-[#F1F4EE]"
                    />
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingQuestionId(null);
                          setEditingText('');
                        }}
                        className="min-h-[36px] px-3 rounded-lg border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] cursor-pointer"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSaveEdit(item, false)}
                        className="min-h-[36px] px-3.5 rounded-lg bg-[#14543D] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>حفظ التعديل</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSaveEdit(item, true)}
                        className="min-h-[36px] px-3.5 rounded-lg bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>حفظ واعتماد</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830]">
                    <div className="flex items-start gap-2 text-xs sm:text-sm font-bold text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800/50 rounded-xl px-3 py-2 flex-1">
                      <Lightbulb className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>{item.hintText}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {item.status !== 'approved' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleStatusChange(item, 'approved')}
                          className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>قبول</span>
                        </button>
                      )}
                      {item.status !== 'rejected' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleStatusChange(item, 'rejected')}
                          className="min-h-[36px] px-3 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>رفض</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStartEdit(item)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>تعديل</span>
                      </button>
                      {item.source === 'admin' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeleteOverride(item.questionId)}
                          className="min-h-[36px] px-2.5 rounded-lg border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] hover:text-rose-600 inline-flex items-center gap-1 cursor-pointer"
                          title="استعادة التلميح الافتراضي"
                          aria-label="استعادة التلميح الافتراضي"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {visibleCount < filteredItems.length && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                className="min-h-[42px] px-6 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#D8DDD0] dark:border-[#2B3830] hover:border-[#14543D] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-2 cursor-pointer"
              >
                <ChevronDown className="w-4 h-4" />
                <span>
                  عرض {Math.min(PAGE_SIZE, filteredItems.length - visibleCount)} تلميحاً إضافياً (المتبقي{' '}
                  {(filteredItems.length - visibleCount).toLocaleString('en-US')})
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
