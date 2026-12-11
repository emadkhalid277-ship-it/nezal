export const PLAYER_NAME_MIN_LEN = 2;
export const PLAYER_NAME_MAX_LEN = 32;

const INVISIBLE_OR_BIDI_RE = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const ARABIC_DIACRITICS_AND_TATWEEL_RE = /[\u064B-\u065F\u0670\u0640]/g;

const RESERVED_ENGLISH_IMPERSONATION_WORDS = new Set([
  'admin',
  'administrator',
  'superadmin',
  'sysadmin',
  'moderator',
  'mod',
  'system',
  'staff',
  'support',
  'official',
  'nizal',
  'owner',
  'root',
  'gm',
]);

const RESERVED_ARABIC_IMPERSONATION_PHRASES = [
  'المشرف',
  'مشرف',
  'مشرف العام',
  'الادمن',
  'ادمن',
  'المدير',
  'مدير',
  'مدير النظام',
  'الاداره',
  'اداره',
  'اداره نزال',
  'النظام',
  'نظام نزال',
  'الدعم',
  'الدعم الفني',
  'نزال',
  'فريق نزال',
  'المسؤول',
  'مسؤول النظام',
];

const PROFANITY_WORDS_EN = new Set([
  'fuck',
  'fucking',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'dick',
  'cock',
  'pussy',
  'whore',
  'slut',
  'cunt',
  'nigger',
  'nigga',
  'faggot',
]);

const PROFANITY_TOKENS_AR = [
  'كسم',
  'كسام',
  'شرموط',
  'شرموطه',
  'قحب',
  'قحبه',
  'عاهر',
  'عاهره',
  'منيوك',
  'متناك',
  'زب',
  'زبي',
  'طيز',
  'طيزك',
  'كلب ابن',
  'ابن الكلب',
  'ابن الشرموطه',
  'يلعن',
  'لعنه',
  'خنزير',
  'خول',
  'عرص',
];

export interface PlayerDisplayNameValidation {
  valid: boolean;
  normalized: string;
  code?: 'room/invalid-name';
  reason?: 'empty' | 'too_short' | 'too_long' | 'impersonation' | 'profanity';
  error?: string;
}

export function normalizePlayerDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFKC')
    .replace(INVISIBLE_OR_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeForSafetyComparison(name: string): {
  asciiTokens: string[];
  asciiCollapsed: string;
  arabicNormalized: string;
  arabicWords: string[];
} {
  const lower = name.toLowerCase();
  const asciiTokens = lower
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const asciiCollapsed = lower.replace(/[^a-z0-9]+/g, '');

  const arabicNormalized = lower
    .replace(ARABIC_DIACRITICS_AND_TATWEEL_RE, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\u0621-\u064A0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const arabicWords = arabicNormalized ? arabicNormalized.split(' ').filter(Boolean) : [];
  return { asciiTokens, asciiCollapsed, arabicNormalized, arabicWords };
}

export function validatePlayerDisplayName(raw: unknown): PlayerDisplayNameValidation {
  const normalized = normalizePlayerDisplayName(raw);
  if (!normalized) {
    return {
      valid: false,
      normalized,
      code: 'room/invalid-name',
      reason: 'empty',
      error: 'يرجى إدخال اسم العرض الخاص بك قبل الدخول.',
    };
  }

  const charCount = [...normalized].length;
  if (charCount < PLAYER_NAME_MIN_LEN) {
    return {
      valid: false,
      normalized,
      code: 'room/invalid-name',
      reason: 'too_short',
      error: `يجب أن يتكون اسم العرض من ${PLAYER_NAME_MIN_LEN} أحرف على الأقل.`,
    };
  }

  if (charCount > PLAYER_NAME_MAX_LEN) {
    return {
      valid: false,
      normalized,
      code: 'room/invalid-name',
      reason: 'too_long',
      error: `يجب ألا يتجاوز اسم العرض ${PLAYER_NAME_MAX_LEN} حرفاً.`,
    };
  }

  const { asciiTokens, asciiCollapsed, arabicNormalized, arabicWords } =
    normalizeForSafetyComparison(normalized);

  // 1. Profanity check
  for (const tok of asciiTokens) {
    if (PROFANITY_WORDS_EN.has(tok)) {
      return {
        valid: false,
        normalized,
        code: 'room/invalid-name',
        reason: 'profanity',
        error: 'الاسم يحتوي على ألفاظ غير لائقة. يرجى اختيار اسم مناسب.',
      };
    }
  }
  for (const badEn of PROFANITY_WORDS_EN) {
    if (asciiCollapsed === badEn) {
      return {
        valid: false,
        normalized,
        code: 'room/invalid-name',
        reason: 'profanity',
        error: 'الاسم يحتوي على ألفاظ غير لائقة. يرجى اختيار اسم مناسب.',
      };
    }
  }
  for (const badAr of PROFANITY_TOKENS_AR) {
    const cleanBad = badAr.replace(/\s+/g, ' ').trim();
    if (cleanBad.includes(' ')) {
      if (arabicNormalized === cleanBad || arabicNormalized.includes(cleanBad)) {
        return {
          valid: false,
          normalized,
          code: 'room/invalid-name',
          reason: 'profanity',
          error: 'الاسم يحتوي على ألفاظ غير لائقة. يرجى اختيار اسم مناسب.',
        };
      }
    } else if (arabicWords.includes(cleanBad)) {
      return {
        valid: false,
        normalized,
        code: 'room/invalid-name',
        reason: 'profanity',
        error: 'الاسم يحتوي على ألفاظ غير لائقة. يرجى اختيار اسم مناسب.',
      };
    }
  }

  // 2. System / admin impersonation check
  if (
    RESERVED_ENGLISH_IMPERSONATION_WORDS.has(asciiCollapsed) ||
    asciiTokens.some((tok) => RESERVED_ENGLISH_IMPERSONATION_WORDS.has(tok))
  ) {
    return {
      valid: false,
      normalized,
      code: 'room/invalid-name',
      reason: 'impersonation',
      error: 'هذا الاسم محجوز لإدارة النظام ولا يمكن استخدامه.',
    };
  }

  for (const phrase of RESERVED_ARABIC_IMPERSONATION_PHRASES) {
    if (phrase.includes(' ')) {
      if (arabicNormalized === phrase || arabicNormalized.includes(phrase)) {
        return {
          valid: false,
          normalized,
          code: 'room/invalid-name',
          reason: 'impersonation',
          error: 'هذا الاسم محجوز لإدارة النظام ولا يمكن استخدامه.',
        };
      }
    } else if (arabicWords.includes(phrase)) {
      return {
        valid: false,
        normalized,
        code: 'room/invalid-name',
        reason: 'impersonation',
        error: 'هذا الاسم محجوز لإدارة النظام ولا يمكن استخدامه.',
      };
    }
  }

  return {
    valid: true,
    normalized,
  };
}
