import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileQuestion,
  Flag,
  Lightbulb,
  Mail,
  RefreshCw,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  REPORT_ADMIN_NOTE_MAX_LEN,
  UserReport,
  UserReportStatus,
  UserReportType,
} from '../types/reports';
import {
  deleteReportForAdmin,
  formatReportStatusLabel,
  formatReportTypeLabel,
  updateReportForAdmin,
} from '../services/reportService';
import { AlertBanner, EmptyState, LoadingState, StatusBadge } from './ui';

interface AdminReportsSectionProps {
  adminUid: string;
  reports: UserReport[];
  loading: boolean;
  error?: string | null;
  onRefresh: () => Promise<void>;
  onReportUpdated: (reportId: string, patch: Partial<UserReport>) => void;
  onReportDeleted: (reportId: string) => void;
  onOpenQuestions?: () => void;
}

const PAGE_CONTEXT_LABELS: Record<string, string> = {
  home: 'الرئيسية',
  categories: 'اختيار الفئات',
  setup: 'إعداد الفريقين',
  board: 'لوحة التحدي',
  results: 'شاشة النتائج',
  online_multiplayer: 'اللعب أونلاين',
  my_lists: 'قائمتي الخاصة',
  my_matches: 'سجل مبارياتي',
  friends: 'الأصدقاء',
  profile: 'الملف الشخصي',
  achievements: 'المكافآت والإنجازات',
  how_to_play: 'طريقة اللعب',
  contact: 'تواصل معنا',
  admin: 'لوحة المشرف',
};

function getStatusTone(
  status: UserReportStatus
): 'orange' | 'green' | 'neutral' | 'danger' {
  if (status === 'open') return 'orange';
  if (status === 'resolved') return 'green';
  if (status === 'dismissed') return 'danger';
  return 'neutral';
}

function getTypeIcon(type: UserReportType) {
  if (type === 'question') return <Flag className="w-4 h-4 text-[#F07842]" />;
  if (type === 'bug') return <AlertTriangle className="w-4 h-4 text-rose-500" />;
  return <Lightbulb className="w-4 h-4 text-amber-500" />;
}

export const AdminReportsSection: React.FC<AdminReportsSectionProps> = ({
  adminUid,
  reports,
  loading,
  error = null,
  onRefresh,
  onReportUpdated,
  onReportDeleted,
  onOpenQuestions,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | UserReportStatus>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | UserReportType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const counts = useMemo(() => {
    let open = 0;
    let in_review = 0;
    let resolved = 0;
    let dismissed = 0;
    let bug = 0;
    let question = 0;
    let suggestion = 0;
    for (const r of reports) {
      if (r.status === 'open') open++;
      else if (r.status === 'in_review') in_review++;
      else if (r.status === 'resolved') resolved++;
      else if (r.status === 'dismissed') dismissed++;

      if (r.type === 'bug') bug++;
      else if (r.type === 'question') question++;
      else suggestion++;
    }
    const closed = resolved + dismissed;
    const resolutionRatePct =
      reports.length > 0 ? Math.round((closed / reports.length) * 100) : 0;
    return {
      all: reports.length,
      open,
      in_review,
      resolved,
      dismissed,
      bug,
      question,
      suggestion,
      resolutionRatePct,
    };
  }, [reports]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (typeFilter !== 'all' && r.type !== typeFilter) return false;
      if (!q) return true;
      return (
        r.details.toLowerCase().includes(q) ||
        (r.userName || '').toLowerCase().includes(q) ||
        (r.userEmail || '').toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q) ||
        (r.adminNote || '').toLowerCase().includes(q)
      );
    });
  }, [reports, statusFilter, typeFilter, searchQuery]);

  const handleUpdateStatus = async (
    report: UserReport,
    nextStatus: UserReportStatus
  ) => {
    if (busyId) return;
    setBusyId(report.id);
    setFeedback(null);
    const adminNote =
      noteDrafts[report.id] !== undefined
        ? noteDrafts[report.id]
        : report.adminNote || '';
    try {
      const patch = await updateReportForAdmin(report.id, adminUid, {
        status: nextStatus,
        adminNote,
      });
      onReportUpdated(report.id, patch);
      setFeedback({
        type: 'success',
        text: `تم تحديث حالة البلاغ إلى «${formatReportStatusLabel(nextStatus)}».`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر تحديث حالة البلاغ.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (reportId: string) => {
    if (busyId) return;
    setBusyId(reportId);
    setFeedback(null);
    try {
      await deleteReportForAdmin(reportId);
      setConfirmDeleteId(null);
      onReportDeleted(reportId);
      setFeedback({ type: 'success', text: 'تم حذف البلاغ بنجاح.' });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر حذف البلاغ.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const openFilteredReports = useMemo(
    () => filteredReports.filter((r) => r.status === 'open'),
    [filteredReports]
  );

  const handleBulkMarkInReview = async () => {
    if (bulkBusy || busyId || openFilteredReports.length === 0) return;
    setBulkBusy(true);
    setFeedback(null);
    let updatedCount = 0;
    let failedCount = 0;
    for (const rep of openFilteredReports) {
      try {
        const patch = await updateReportForAdmin(rep.id, adminUid, {
          status: 'in_review',
          adminNote: noteDrafts[rep.id] !== undefined ? noteDrafts[rep.id] : rep.adminNote || '',
        });
        onReportUpdated(rep.id, patch);
        updatedCount++;
      } catch {
        failedCount++;
      }
    }
    setBulkBusy(false);
    if (failedCount === 0) {
      setFeedback({
        type: 'success',
        text: `تم تحويل ${updatedCount} بلاغاً جديداً إلى «قيد المراجعة».`,
      });
    } else {
      setFeedback({
        type: 'error',
        text: `تم تحديث ${updatedCount} بلاغاً، وتعذر تحديث ${failedCount}. حاول مجدداً.`,
      });
    }
  };

  const handleExportCsv = () => {
    if (filteredReports.length === 0) return;
    const escapeCell = (val: unknown) => {
      const str = String(val ?? '').replace(/\r?\n/g, ' ');
      return `"${str.replace(/"/g, '""')}"`;
    };
    const header = ['رقم البلاغ', 'النوع', 'الحالة', 'المرسل', 'البريد', 'الصفحة', 'التفاصيل', 'ملاحظة المشرف', 'تاريخ الإنشاء'];
    const rows = filteredReports.map((r) => [
      r.id,
      formatReportTypeLabel(r.type),
      formatReportStatusLabel(r.status),
      r.userName || '',
      r.userEmail || '',
      r.pageContext ? PAGE_CONTEXT_LABELS[r.pageContext] || r.pageContext : '',
      r.details,
      r.adminNote || '',
      r.createdAt ? new Date(r.createdAt).toISOString() : '',
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((row) => row.map(escapeCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nizal-reports-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setFeedback({
      type: 'success',
      text: `تم تصدير ${filteredReports.length} بلاغاً بصيغة CSV.`,
    });
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { key: 'all' as const, label: 'الكل', value: counts.all, color: 'text-[#1B1F1C] dark:text-[#F1F4EE]' },
          { key: 'open' as const, label: 'جديدة', value: counts.open, color: 'text-[#F07842]' },
          { key: 'in_review' as const, label: 'قيد المراجعة', value: counts.in_review, color: 'text-[#1B1F1C] dark:text-[#F1F4EE]' },
          { key: 'resolved' as const, label: 'تم الحل', value: counts.resolved, color: 'text-[#14543D] dark:text-[#5CE0A4]' },
          { key: 'dismissed' as const, label: 'مغلقة', value: counts.dismissed, color: 'text-rose-700 dark:text-rose-300' },
        ].map((stat) => (
          <button
            key={stat.key}
            type="button"
            onClick={() => setStatusFilter(stat.key)}
            className={`text-right p-4 rounded-2xl border transition-colors cursor-pointer bg-[#FFFFFF] dark:bg-[#171E1A] ${
              statusFilter === stat.key
                ? 'border-[#F07842] shadow-xs'
                : 'border-[#E5E8DD] dark:border-[#2B3830] hover:border-[#F07842]/40'
            }`}
          >
            <div className="text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
              {stat.label}
            </div>
            <div className={`font-mono tabular-nums text-2xl font-bold mt-1 ${stat.color}`}>
              {stat.value}
            </div>
          </button>
        ))}
      </div>

      {/* Type Analytics & Resolution Rate Strip */}
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          {[
            { key: 'question' as const, label: 'بلاغات الأسئلة', value: counts.question, tone: 'text-[#F07842]' },
            { key: 'bug' as const, label: 'مشاكل تقنية', value: counts.bug, tone: 'text-rose-600 dark:text-rose-400' },
            { key: 'suggestion' as const, label: 'اقتراحات', value: counts.suggestion, tone: 'text-amber-600 dark:text-amber-400' },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTypeFilter((prev) => (prev === item.key ? 'all' : item.key))}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                typeFilter === item.key
                  ? 'bg-[#EAF2EE] dark:bg-[#143326] border-[#14543D]/40 dark:border-[#5CE0A4]/40 text-[#14543D] dark:text-[#5CE0A4]'
                  : 'bg-[#F7F8F1] dark:bg-[#1E2722] border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]'
              }`}
            >
              <span>{item.label}</span>
              <span className={`font-mono tabular-nums font-extrabold ${item.tone}`}>{item.value}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 min-w-[200px]">
          <span className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] whitespace-nowrap">
            نسبة المعالجة
          </span>
          <div className="flex-1 h-2 rounded-full bg-[#F3F5E9] dark:bg-[#1E2722] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#14543D] dark:bg-[#5CE0A4] transition-all duration-300"
              style={{ width: `${counts.resolutionRatePct}%` }}
            />
          </div>
          <span className="font-mono tabular-nums text-xs font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
            {counts.resolutionRatePct}%
          </span>
        </div>
      </div>

      {error && (
        <AlertBanner tone="error">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void onRefresh()}
              className="min-h-[36px] px-3 py-1 rounded-xl bg-white/80 dark:bg-[#171E1A] border border-rose-300/60 dark:border-rose-500/40 text-xs font-bold text-rose-700 dark:text-rose-200 cursor-pointer hover:bg-white transition-colors"
            >
              إعادة المحاولة
            </button>
          </div>
        </AlertBanner>
      )}

      {feedback && (
        <AlertBanner
          tone={feedback.type === 'success' ? 'success' : 'error'}
          onDismiss={() => setFeedback(null)}
        >
          {feedback.text}
        </AlertBanner>
      )}

      {/* Search, Type Filter & Refresh */}
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[210px]">
            <Search className="w-4 h-4 text-[#666B62] dark:text-[#8E9A92] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث في نص البلاغ، اسم المرسل، أو رقم المرجع..."
              className="w-full min-h-[42px] pr-9 pl-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm text-[#1B1F1C] dark:text-[#F1F4EE] focus:outline-none focus:border-[#F07842]"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | UserReportType)}
            aria-label="تصفية حسب نوع البلاغ"
            className="min-h-[42px] px-3 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] focus:outline-none focus:border-[#F07842]"
          >
            <option value="all">جميع الأنواع</option>
            <option value="bug">مشكلة تقنية</option>
            <option value="question">بلاغ عن سؤال</option>
            <option value="suggestion">اقتراح تحسين</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {openFilteredReports.length > 0 && (
            <button
              type="button"
              disabled={bulkBusy || Boolean(busyId)}
              onClick={() => void handleBulkMarkInReview()}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FEF2EC] dark:bg-[#2F1D16] hover:bg-[#FDE5D9] dark:hover:bg-[#3A241B] border border-[#F07842]/35 text-xs font-bold text-[#C24B18] dark:text-[#F69B71] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
            >
              <Clock className="w-4 h-4" />
              <span>
                {bulkBusy
                  ? 'جاري التحديث...'
                  : `تحويل الجديدة (${openFilteredReports.length}) للمراجعة`}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={filteredReports.length === 0}
            onClick={handleExportCsv}
            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#143326] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 transition-colors"
          >
            <Download className="w-4 h-4 text-[#F07842]" />
            <span>تصدير CSV</span>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#143326] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث القائمة</span>
          </button>
        </div>
      </div>

      {/* Reports List */}
      {loading && reports.length === 0 ? (
        <LoadingState message="جاري تحميل البلاغات والمشاكل..." />
      ) : filteredReports.length === 0 ? (
        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl p-6">
          <EmptyState
            icon={<Flag className="w-7 h-7 text-[#F07842]" />}
            title={
              reports.length === 0
                ? 'لا توجد بلاغات واردة حالياً'
                : 'لا توجد بلاغات مطابقة لخيارات التصفية'
            }
            description={
              reports.length === 0
                ? 'ستصل هنا تلقائياً جميع البلاغات والمشاكل التقنية التي يرسلها اللاعبون من نموذج الإبلاغ في الموقع أو صفحة تواصل معنا.'
                : 'جرّب تغيير البحث أو اختيار حالة أخرى.'
            }
          />
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredReports.map((report) => {
            const isBusy = busyId === report.id;
            const noteValue =
              noteDrafts[report.id] !== undefined
                ? noteDrafts[report.id]
                : report.adminNote || '';
            const createdLabel = report.createdAt
              ? new Date(report.createdAt).toLocaleString('ar-SA', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })
              : '—';
            const pageLabel = report.pageContext
              ? PAGE_CONTEXT_LABELS[report.pageContext] || report.pageContext
              : null;

            return (
              <article
                key={report.id}
                className={`bg-[#FFFFFF] dark:bg-[#171E1A] rounded-2xl p-4 sm:p-5 border space-y-4 ${
                  report.status === 'open'
                    ? 'border-[#F07842]/55 shadow-xs'
                    : 'border-[#E5E8DD] dark:border-[#2B3830]'
                }`}
              >
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-center shrink-0">
                      {getTypeIcon(report.type)}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-sm sm:text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                          {formatReportTypeLabel(report.type)}
                        </span>
                        <StatusBadge tone={getStatusTone(report.status)}>
                          {formatReportStatusLabel(report.status)}
                        </StatusBadge>
                        {pageLabel && (
                          <span className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92]">
                            · من صفحة {pageLabel}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                        <span className="font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                          {report.userName || 'لاعب نِزال'}
                        </span>
                        {report.userEmail && (
                          <a
                            href={`mailto:${report.userEmail}?subject=${encodeURIComponent(
                              `بخصوص بلاغك في نِزال (${report.id})`
                            )}`}
                            className="inline-flex items-center gap-1 hover:text-[#F07842]"
                            dir="ltr"
                          >
                            <Mail className="w-3 h-3" />
                            <span>{report.userEmail}</span>
                          </a>
                        )}
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Clock className="w-3 h-3" />
                          <span>{createdLabel}</span>
                        </span>
                        <span className="font-mono tabular-nums text-[#666B62] dark:text-[#8E9A92]" dir="ltr">
                          #{report.id}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Message Details */}
                <div className="p-3.5 sm:p-4 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-xs sm:text-sm text-[#1B1F1C] dark:text-[#F1F4EE] whitespace-pre-wrap break-words leading-relaxed">
                  {report.details}
                </div>

                {/* Admin Note & Actions */}
                <div className="space-y-3 pt-1">
                  <div className="space-y-1">
                    <label
                      htmlFor={`admin-note-${report.id}`}
                      className="block text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]"
                    >
                      ملاحظة المشرف (داخلية):
                    </label>
                    <input
                      id={`admin-note-${report.id}`}
                      type="text"
                      maxLength={REPORT_ADMIN_NOTE_MAX_LEN}
                      value={noteValue}
                      onChange={(e) =>
                        setNoteDrafts((prev) => ({
                          ...prev,
                          [report.id]: e.target.value,
                        }))
                      }
                      placeholder="أضف ملاحظة حول الإجراء المتخذ..."
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-xs text-[#1B1F1C] dark:text-[#F1F4EE] focus:outline-none focus:border-[#F07842]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUpdateStatus(report, 'in_review')}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#E5E8DD] dark:hover:bg-[#2B3830] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        قيد المراجعة
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUpdateStatus(report, 'resolved')}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>تم الحل</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUpdateStatus(report, 'dismissed')}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>إغلاق</span>
                      </button>

                      {report.type === 'question' && onOpenQuestions && (
                        <button
                          type="button"
                          onClick={onOpenQuestions}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#EAF2EE] dark:bg-[#143326] hover:bg-[#DDECE4] dark:hover:bg-[#1B4232] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <FileQuestion className="w-3.5 h-3.5" />
                          <span>مراجعة الأسئلة</span>
                        </button>
                      )}

                      {noteDrafts[report.id] !== undefined &&
                        noteDrafts[report.id] !== (report.adminNote || '') && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleUpdateStatus(report, report.status)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>حفظ الملاحظة</span>
                          </button>
                        )}
                    </div>

                    {confirmDeleteId === report.id ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(report.id)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                        >
                          تأكيد الحذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] cursor-pointer"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(report.id)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
