import { validateQuestionImageFile } from './questionMedia';

export interface AvatarPresetOption {
  id: string;
  label: string;
  gradientClass: string;
  bgHex: string;
  iconKey:
    | 'falcon'
    | 'flame'
    | 'crown'
    | 'compass'
    | 'shield'
    | 'sword'
    | 'star'
    | 'trophy'
    | 'sparkles'
    | 'globe';
}

export const AVATAR_PRESETS: AvatarPresetOption[] = [
  {
    id: 'emerald_falcon',
    label: 'صقر نِزال',
    gradientClass: 'from-[#14543D] to-[#0B3324]',
    bgHex: '#14543D',
    iconKey: 'falcon',
  },
  {
    id: 'orange_flame',
    label: 'شعلة التحدي',
    gradientClass: 'from-[#F07842] to-[#C24B18]',
    bgHex: '#F07842',
    iconKey: 'flame',
  },
  {
    id: 'royal_crown',
    label: 'التاج الذهبي',
    gradientClass: 'from-[#D97706] to-[#92400E]',
    bgHex: '#D97706',
    iconKey: 'crown',
  },
  {
    id: 'compass_teal',
    label: 'بوصلة المعرفة',
    gradientClass: 'from-[#0D9488] to-[#115E59]',
    bgHex: '#0D9488',
    iconKey: 'compass',
  },
  {
    id: 'navy_shield',
    label: 'درع الفرسان',
    gradientClass: 'from-[#1E3A5F] to-[#0F2138]',
    bgHex: '#1E3A5F',
    iconKey: 'shield',
  },
  {
    id: 'crimson_sword',
    label: 'سيف الساحة',
    gradientClass: 'from-[#9F1239] to-[#6B0F28]',
    bgHex: '#9F1239',
    iconKey: 'sword',
  },
  {
    id: 'indigo_star',
    label: 'نجم الجولة',
    gradientClass: 'from-[#4338CA] to-[#2E268A]',
    bgHex: '#4338CA',
    iconKey: 'star',
  },
  {
    id: 'gold_trophy',
    label: 'كأس البطولة',
    gradientClass: 'from-[#CA8A04] to-[#854D0E]',
    bgHex: '#CA8A04',
    iconKey: 'trophy',
  },
  {
    id: 'forest_sparkles',
    label: 'شرارة الذكاء',
    gradientClass: 'from-[#15803D] to-[#14532D]',
    bgHex: '#15803D',
    iconKey: 'sparkles',
  },
  {
    id: 'obsidian_globe',
    label: 'موسوعة العالم',
    gradientClass: 'from-[#334155] to-[#0F172A]',
    bgHex: '#334155',
    iconKey: 'globe',
  },
];

const AVATAR_PRESET_MAP = new Map<string, AvatarPresetOption>(
  AVATAR_PRESETS.map((p) => [p.id, p])
);

export function getAvatarPresetById(id?: string | null): AvatarPresetOption | null {
  if (!id) return null;
  return AVATAR_PRESET_MAP.get(String(id).trim()) || null;
}

export function isValidAvatarPresetId(id?: string | null): boolean {
  if (!id) return false;
  return AVATAR_PRESET_MAP.has(String(id).trim());
}

export function sanitizeAvatarPhotoUrl(raw: unknown): {
  valid: boolean;
  url: string;
  error?: string;
} {
  if (typeof raw !== 'string') return { valid: true, url: '' };
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, url: '' };
  if (trimmed.length > 1000) {
    return {
      valid: false,
      url: '',
      error: 'رابط الصورة طويل جداً (الحد الأقصى 1000 حرف).',
    };
  }
  if (!/^https?:\/\/\S+$/i.test(trimmed)) {
    return {
      valid: false,
      url: '',
      error: 'يجب أن يبدأ رابط الصورة بـ https:// أو http:// دون مسافات.',
    };
  }
  return { valid: true, url: trimmed };
}

export function validateAvatarImageFile(file: File): string | null {
  return validateQuestionImageFile(file);
}
