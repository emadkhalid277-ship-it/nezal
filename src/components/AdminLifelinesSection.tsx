import React, { useEffect, useState } from 'react';
import {
  Check,
  Edit3,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  LIFELINE_EFFECT_META,
  LIFELINE_TEMPLATES,
  LifelineDefinition,
  LifelineEffectType,
  LifelineIconKey,
  LifelineModeScope,
  LifelinesSettings,
} from '../types/lifelines';
import {
  DEFAULT_LIFELINES_SETTINGS,
  MAX_LIFELINES_COUNT,
  fetchLifelinesSettingsFromFirestore,
  saveLifelinesSettingsToFirestore,
} from '../services/lifelinesService';
import { LifelineIcon } from './LifelineIcon';
import { AlertBanner, EmptyState, LoadingState } from './ui';

interface AdminLifelinesSectionProps {
  adminUid: string;
}

const ICON_OPTIONS: Array<{ key: LifelineIconKey; label: string }> = [
  { key: 'zap', label: 'برق' },
  { key: 'clock', label: 'ساعة' },
  { key: 'lightbulb', label: 'تلميح' },
  { key: 'snowflake', label: 'تجميد' },
  { key: 'refresh', label: 'تبديل' },
  { key: 'phone', label: 'اتصال' },
  { key: 'shield', label: 'درع' },
  { key: 'ban', label: 'بلوك / منع' },
  { key: 'bomb', label: 'فخ / قنبلة' },
  { key: 'hand', label: 'استريح / توقف' },
  { key: 'sparkles', label: 'بريق' },
  { key: 'star', label: 'نجمة' },
  { key: 'flame', label: 'لهب' },
  { key: 'crown', label: 'تاج' },
  { key: 'award', label: 'وسام' },
];

const COLOR_SWATCHES = [
  '#F07842',
  '#14543D',
  '#0D9488',
  '#D97706',
  '#0284C7',
  '#7C3AED',
  '#0F766E',
  '#991B1B',
  '#D9A726',
  '#E0483E',
  '#BE123C',
];

const SCOPE_LABELS: Record<LifelineModeScope, string> = {
  all: 'المحلي والأونلاين',
  local_only: 'اللعب المحلي فقط',
  online_only: 'الأونلاين فقط',
};

interface LifelineFormState {
  id?: string;
  name: string;
  description: string;
  effectType: LifelineEffectType;
  effectValue: string;
  usesPerTeam: string;
  iconKey: LifelineIconKey;
  colorHex: string;
  modeScope: LifelineModeScope;
  isActive: boolean;
}

const EMPTY_FORM: LifelineFormState = {
  name: '',
  description: '',
  effectType: 'double_points',
  effectValue: '2',
  usesPerTeam: '1',
  iconKey: 'zap',
  colorHex: '#F07842',
  modeScope: 'all',
  isActive: true,
};

export const AdminLifelinesSection: React.FC<AdminLifelinesSectionProps> = ({
  adminUid,
}) => {
  const [settings, setSettings] = useState<LifelinesSettings>(
    () => ({ ...DEFAULT_LIFELINES_SETTINGS })
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<LifelineFormState>(EMPTY_FORM);

  const loadSettings = async (force = true) => {
    setLoading(true);
    try {
      const data = await fetchLifelinesSettingsFromFirestore({ force });
      setSettings(data);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر تحميل إعدادات المساعدات.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSettings(true);
  }, []);

  const persistSettings = async (next: LifelinesSettings, successText: string) => {
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await saveLifelinesSettingsToFirestore(adminUid, {
        enabled: next.enabled,
        maxPerQuestion: next.maxPerQuestion,
        items: next.items,
      });
      setSettings(saved);
      setFeedback({ type: 'success', text: successText });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر حفظ إعدادات المساعدات.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleGlobal = () => {
    const next: LifelinesSettings = { ...settings, enabled: !settings.enabled };
    void persistSettings(
      next,
      next.enabled
        ? 'تم تفعيل نظام المساعدات في المباريات.'
        : 'تم إيقاف نظام المساعدات مؤقتاً.'
    );
  };

  const handleMaxPerQuestionChange = (val: number) => {
    const clamped = Math.max(1, Math.min(5, Math.round(val)));
    setSettings((prev) => ({ ...prev, maxPerQuestion: clamped }));
  };

  const handleSaveGlobalMeta = () => {
    void persistSettings(settings, 'تم حفظ الإعدادات العامة للمساعدات.');
  };

  const handleAddTemplate = (tplIndex: number) => {
    const tpl = LIFELINE_TEMPLATES[tplIndex];
    if (!tpl) return;
    if (settings.items.length >= MAX_LIFELINES_COUNT) {
      setFeedback({
        type: 'error',
        text: `وصلت إلى الحد الأقصى (${MAX_LIFELINES_COUNT} مساعدة).`,
      });
      return;
    }
    const newItem: LifelineDefinition = {
      ...tpl,
      id: `life_${tpl.effectType}_${Date.now().toString(36)}`,
      sortOrder: settings.items.length,
    };
    const next: LifelinesSettings = {
      ...settings,
      items: [...settings.items, newItem],
    };
    void persistSettings(next, `تمت إضافة مساعدة «${tpl.name}» بنجاح.`);
  };

  const handleAddStarterPack = () => {
    const starterTypes: LifelineEffectType[] = ['double_points', 'extra_time', 'hint'];
    const existingTypes = new Set(settings.items.map((item) => item.effectType));
    const additions: LifelineDefinition[] = [];
    const baseTs = Date.now().toString(36);
    starterTypes.forEach((effectType, idx) => {
      if (existingTypes.has(effectType)) return;
      if (settings.items.length + additions.length >= MAX_LIFELINES_COUNT) return;
      const tpl = LIFELINE_TEMPLATES.find((t) => t.effectType === effectType);
      if (!tpl) return;
      additions.push({
        ...tpl,
        id: `life_${tpl.effectType}_${baseTs}_${idx}`,
        sortOrder: settings.items.length + additions.length,
      });
    });

    if (additions.length === 0) {
      setFeedback({
        type: 'success',
        text: 'المساعدات الأساسية (دبل النقاط، تمديد الوقت، تلميح ذكي) مضافة بالفعل.',
      });
      return;
    }

    const next: LifelinesSettings = {
      ...settings,
      enabled: true,
      items: [...settings.items, ...additions],
    };
    void persistSettings(
      next,
      `تم تفعيل ${additions.length} مساعدات أساسية بنجاح وستظهر الآن في اللعب المحلي والأونلاين!`
    );
  };

  const handleOpenCreate = () => {
    setForm(EMPTY_FORM);
    setShowForm(true);
    setFeedback(null);
  };

  const handleOpenEdit = (item: LifelineDefinition) => {
    setForm({
      id: item.id,
      name: item.name,
      description: item.description,
      effectType: item.effectType,
      effectValue: String(item.effectValue),
      usesPerTeam: '1',
      iconKey: item.iconKey,
      colorHex: item.colorHex,
      modeScope: item.modeScope,
      isActive: item.isActive,
    });
    setShowForm(true);
    setFeedback(null);
  };

  const handleEffectTypeChange = (nextType: LifelineEffectType) => {
    const meta = LIFELINE_EFFECT_META[nextType];
    setForm((prev) => ({
      ...prev,
      effectType: nextType,
      effectValue: String(meta.defaultValue),
      iconKey: meta.defaultIcon,
      colorHex: meta.defaultColor,
    }));
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = form.name.trim();
    if (!cleanName) {
      setFeedback({ type: 'error', text: 'يرجى كتابة اسم المساعدة.' });
      return;
    }
    const meta = LIFELINE_EFFECT_META[form.effectType];
    const parsedVal = Number(form.effectValue);
    const safeVal = Number.isFinite(parsedVal)
      ? Math.max(meta.minValue, Math.min(meta.maxValue, parsedVal))
      : meta.defaultValue;

    const isEditing = Boolean(form.id);
    if (!isEditing && settings.items.length >= MAX_LIFELINES_COUNT) {
      setFeedback({
        type: 'error',
        text: `الحد الأقصى للمساعدات هو ${MAX_LIFELINES_COUNT}.`,
      });
      return;
    }

    const updatedItem: LifelineDefinition = {
      id: form.id || `life_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      name: cleanName.slice(0, 48),
      description: form.description.trim().slice(0, 180),
      effectType: form.effectType,
      effectValue:
        form.effectType === 'double_points'
          ? Math.round(safeVal * 10) / 10
          : Math.round(safeVal),
      usesPerTeam: 1,
      iconKey: form.iconKey,
      colorHex: form.colorHex,
      modeScope: form.modeScope,
      isActive: form.isActive,
      sortOrder: isEditing
        ? settings.items.find((i) => i.id === form.id)?.sortOrder ?? settings.items.length
        : settings.items.length,
    };

    const nextItems = isEditing
      ? settings.items.map((item) => (item.id === form.id ? updatedItem : item))
      : [...settings.items, updatedItem];

    setShowForm(false);
    setForm(EMPTY_FORM);
    void persistSettings(
      { ...settings, items: nextItems },
      isEditing
        ? `تم تحديث مساعدة «${updatedItem.name}».`
        : `تمت إضافة مساعدة «${updatedItem.name}» وتفعيلها.`
    );
  };

  const handleToggleItemActive = (id: string) => {
    const nextItems = settings.items.map((item) =>
      item.id === id ? { ...item, isActive: !item.isActive } : item
    );
    void persistSettings({ ...settings, items: nextItems }, 'تم تحديث حالة المساعدة.');
  };

  const handleDeleteItem = (id: string, name: string) => {
    const nextItems = settings.items
      .filter((item) => item.id !== id)
      .map((item, idx) => ({ ...item, sortOrder: idx }));
    void persistSettings({ ...settings, items: nextItems }, `تم حذف مساعدة «${name}».`);
  };

  if (loading && settings.items.length === 0) {
    return <LoadingState message="جاري تحميل إعدادات المساعدات التكتيكية..." />;
  }

  const activeEffectMeta = LIFELINE_EFFECT_META[form.effectType];

  return (
    <div className="space-y-6">
      {feedback && (
        <AlertBanner tone={feedback.type === 'success' ? 'success' : 'error'}>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="p-1 rounded-lg hover:bg-black/5 cursor-pointer shrink-0"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {feedback.type === 'error' && feedback.text.includes('الصلاحيات') && (
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    const ruleSnippet = `// أضف هذه الشروط داخل match /settings/{settingId} في ملف firestore.rules بدون حذف بقية الإعدادات:\n(settingId == 'lifelines' && request.resource.data.keys().hasAll(['id','enabled','maxPerQuestion','items','updatedBy','updatedAt']) && request.resource.data.keys().hasOnly(['id','enabled','maxPerQuestion','items','updatedBy','updatedAt']) && request.resource.data.id == 'lifelines' && request.resource.data.enabled is bool && (request.resource.data.maxPerQuestion is int || request.resource.data.maxPerQuestion is float) && request.resource.data.items is list && request.resource.data.items.size() <= 20)`;
                    navigator.clipboard?.writeText(ruleSnippet).catch(() => {});
                  }}
                  className="min-h-[34px] px-3 py-1 rounded-lg bg-white/90 text-rose-900 border border-rose-300 font-bold hover:bg-white cursor-pointer"
                >
                  نسخ شرط lifelines للـ Firebase Console
                </button>
              </div>
            )}
          </div>
        </AlertBanner>
      )}

      {/* Header & Global Controls */}
      <div className="p-5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#F07842]" />
              <span>المساعدات التكتيكية في المباريات</span>
            </h2>
            <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7]">
              اختر المساعدات أو أنشئ مساعداتك الخاصة. قبل بداية كل مباراة يختار كل فريق 3 مساعدات فقط (مع السماح بتكرار نفس المساعدات بين الفرق)، وتُستخدم كل مساعدة مرة واحدة فقط في المباراة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => void loadSettings(true)}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleOpenCreate}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء مساعدة جديدة</span>
            </button>
          </div>
        </div>

        <div className="pt-4 border-t border-[#E5E8DD] dark:border-[#2B3830] flex flex-wrap items-center justify-between gap-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.enabled}
              disabled={saving}
              onChange={handleToggleGlobal}
              className="w-4 h-4 accent-[#14543D] rounded cursor-pointer"
            />
            <span className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              {settings.enabled ? 'نظام المساعدات مفعّل' : 'نظام المساعدات متوقف'}
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
              أقصى عدد في السؤال الواحد:
            </label>
            <select
              value={settings.maxPerQuestion}
              onChange={(e) => handleMaxPerQuestionChange(Number(e.target.value))}
              className="min-h-[38px] px-3 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveGlobalMeta}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>حفظ</span>
            </button>
          </div>
        </div>
      </div>

      {/* Quick Templates */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-extrabold text-[#14543D] dark:text-[#5CE0A4]">
            قوالب جاهزة (إضافة بضغطة واحدة)
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleAddStarterPack}
            className="min-h-[34px] px-3 py-1 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>تفعيل الباقة الأساسية (3 مساعدات)</span>
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {LIFELINE_TEMPLATES.map((tpl, idx) => (
            <button
              key={tpl.name}
              type="button"
              disabled={saving}
              onClick={() => handleAddTemplate(idx)}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#D8DDD0] dark:border-[#2B3830] hover:border-[#F07842] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              <span
                className="w-5 h-5 rounded-md flex items-center justify-center text-white"
                style={{ backgroundColor: tpl.colorHex }}
              >
                <LifelineIcon iconKey={tpl.iconKey} className="w-3 h-3" />
              </span>
              <span>+ {tpl.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Create / Edit Form */}
      {showForm && (
        <form
          onSubmit={handleSubmitForm}
          className="p-5 rounded-2xl bg-[#FFFFFF] dark:bg-[#171E1A] border-2 border-[#14543D]/30 dark:border-[#5CE0A4]/30 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-base font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              {form.id ? 'تعديل المساعدة' : 'إنشاء مساعدة جديدة'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer"
              aria-label="إغلاق النموذج"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                اسم المساعدة *
              </label>
              <input
                type="text"
                maxLength={48}
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="مثال: دبل النقاط، حفرة، استشارة..."
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-sm text-[#1B1F1C] dark:text-[#F1F4EE]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                نوع التأثير
              </label>
              <select
                value={form.effectType}
                onChange={(e) =>
                  handleEffectTypeChange(e.target.value as LifelineEffectType)
                }
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
              >
                {(Object.keys(LIFELINE_EFFECT_META) as LifelineEffectType[]).map(
                  (key) => (
                    <option key={key} value={key}>
                      {LIFELINE_EFFECT_META[key].label}
                    </option>
                  )
                )}
              </select>
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                وصف مختصر للاعبين
              </label>
              <input
                type="text"
                maxLength={180}
                value={form.description}
                onChange={(e) =>
                  setForm((p) => ({ ...p, description: e.target.value }))
                }
                placeholder={activeEffectMeta.description}
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-sm text-[#1B1F1C] dark:text-[#F1F4EE]"
              />
            </div>

            {activeEffectMeta.valueLabel && (
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                  {activeEffectMeta.valueLabel}
                </label>
                <input
                  type="number"
                  step={form.effectType === 'double_points' ? '0.5' : '1'}
                  min={activeEffectMeta.minValue}
                  max={activeEffectMeta.maxValue}
                  value={form.effectValue}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, effectValue: e.target.value }))
                  }
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-sm font-mono tabular-nums text-[#1B1F1C] dark:text-[#F1F4EE]"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                عدد الاستخدامات لكل فريق في المباراة
              </label>
              <div className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] flex items-center">
                استخدام واحد فقط لكل فريق في المباراة (ثابت)
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                أماكن الظهور
              </label>
              <select
                value={form.modeScope}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    modeScope: e.target.value as LifelineModeScope,
                  }))
                }
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#D8DDD0] dark:border-[#2B3830] text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
              >
                {(Object.keys(SCOPE_LABELS) as LifelineModeScope[]).map((scope) => (
                  <option key={scope} value={scope}>
                    {SCOPE_LABELS[scope]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                اللون
              </label>
              <div className="flex flex-wrap gap-2 pt-1">
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, colorHex: hex }))}
                    className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer border-2 transition-transform ${
                      form.colorHex === hex
                        ? 'border-[#1B1F1C] dark:border-white scale-110'
                        : 'border-transparent'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`اختيار اللون ${hex}`}
                  >
                    {form.colorHex === hex && (
                      <Check className="w-4 h-4 text-white" />
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <label className="text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                الأيقونة
              </label>
              <div className="flex flex-wrap gap-2">
                {ICON_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, iconKey: opt.key }))}
                    className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                      form.iconKey === opt.key
                        ? 'border-[#14543D] bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4]'
                        : 'border-[#D8DDD0] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]'
                    }`}
                  >
                    <LifelineIcon iconKey={opt.key} className="w-3.5 h-3.5" />
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[#E5E8DD] dark:border-[#2B3830] flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) =>
                  setForm((p) => ({ ...p, isActive: e.target.checked }))
                }
                className="w-4 h-4 accent-[#14543D] rounded cursor-pointer"
              />
              <span>مفعّلة فور الحفظ</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="min-h-[42px] px-4 rounded-xl border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] px-5 rounded-xl bg-[#14543D] hover:bg-[#0E3F2E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{form.id ? 'حفظ التعديلات' : 'إضافة المساعدة'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Existing Lifelines List */}
      <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E5E8DD] dark:border-[#2B3830] flex items-center justify-between">
          <span className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            المساعدات المضافة ({settings.items.length}/{MAX_LIFELINES_COUNT})
          </span>
        </div>

        {settings.items.length === 0 ? (
          <div className="p-6 space-y-4">
            <EmptyState
              icon={<Sparkles className="w-7 h-7 text-[#F07842]" />}
              title="لم تُضف أي مساعدة بعد"
              description="لا تظهر المساعدات داخل المباريات إلا بعد إضافتها هنا. فعّل الباقة الأساسية بنقرة واحدة أو أنشئ مساعداتك الخاصة."
            />
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={handleAddStarterPack}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Sparkles className="w-4 h-4" />
                <span>تفعيل الباقة الأساسية الآن</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleOpenCreate}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2E] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-4 h-4" />
                <span>إنشاء مساعدة مخصصة</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#E5E8DD] dark:divide-[#2B3830]">
            {settings.items.map((item) => (
              <div
                key={item.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0"
                    style={{ backgroundColor: item.colorHex }}
                  >
                    <LifelineIcon iconKey={item.iconKey} className="w-5 h-5" />
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                        {item.name}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]">
                        {LIFELINE_EFFECT_META[item.effectType].label}
                        {item.effectType === 'double_points' ? ` ×${item.effectValue}` : ''}
                        {item.effectType === 'extra_time' ? ` +${item.effectValue}ث` : ''}
                        {item.effectType === 'call_friend' ? ` ${item.effectValue}ث` : ''}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4]">
                        {SCOPE_LABELS[item.modeScope]}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${
                          item.isActive
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : 'bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {item.isActive ? 'مفعّلة' : 'موقوفة'}
                      </span>
                    </div>
                    {item.description && (
                      <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                        {item.description}
                      </p>
                    )}
                    <div className="text-[11px] font-bold text-[#666B62] dark:text-[#8E9A92]">
                      استخدام واحد فقط لكل فريق في المباراة
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleToggleItemActive(item.id)}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] hover:bg-[#F7F8F1] dark:hover:bg-[#1E2722] cursor-pointer"
                  >
                    {item.isActive ? 'إيقاف' : 'تفعيل'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleOpenEdit(item)}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-[#D8DDD0] dark:border-[#2B3830] text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>تعديل</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleDeleteItem(item.id, item.name)}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs font-bold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
