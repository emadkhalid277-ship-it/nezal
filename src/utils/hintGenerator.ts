import { MAX_HINT_LENGTH } from '../types/hints.ts';

export interface HintQuestionInput {
  id: string;
  category?: string;
  questionText?: string;
  questionType?: string;
  correctAnswer?: string;
  acceptedAnswers?: string[];
  explanation?: string;
  top10Criteria?: string;
  top10Entries?: Array<{
    answer?: string;
    acceptedAnswers?: string[];
    name?: string;
    title?: string;
    label?: string;
    aliases?: string[];
  }>;
}

const ARABIC_DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const ARABIC_TATWEEL_RE = /\u0640/g;

const GENERIC_STOP_TOKENS = new Set([
  'في', 'من', 'الى', 'إلى', 'على', 'عن', 'مع', 'بين', 'حتى', 'منذ', 'قبل', 'بعد', 'عند',
  'هو', 'هي', 'هم', 'هن', 'كان', 'كانت', 'يكون', 'تكون', 'الذي', 'التي', 'الذين', 'ذلك',
  'هذه', 'هذا', 'هؤلاء', 'او', 'أو', 'ثم', 'كما', 'لها', 'له', 'لهم', 'فيه', 'فيها',
  'ما', 'ماذا', 'متى', 'اين', 'أين', 'كيف', 'لماذا', 'كم', 'اي', 'أي', 'اكثر', 'اقل',
  'اكبر', 'اصغر', 'اطول', 'اقصر', 'اول', 'اخر', 'ثاني', 'ثالث', 'رابع', 'خامس', 'عدد',
  'اسم', 'يسمى', 'تسمى', 'يطلق', 'تطلق', 'يعرف', 'تعرف', 'يعد', 'تعد', 'يعتبر', 'تعتبر',
  'احد', 'احدى', 'كل', 'بعض', 'جميع', 'غير', 'فقط', 'جدا', 'حيث', 'لكن', 'لانه', 'لانها',
  'سوره', 'سورة', 'ايه', 'آية', 'ايات', 'نهر', 'مدينة', 'مدينه', 'دولة', 'دوله', 'بلد',
  'شركة', 'شركه', 'فريق', 'منتخب', 'نادي', 'لاعب', 'مدرب', 'حارس', 'فيلم', 'مسلسل', 'انمي',
  'لعبة', 'لعبه', 'شخصية', 'شخصيه', 'كتاب', 'رواية', 'روايه', 'جبل', 'بحر', 'محيط', 'صحراء',
  'جزيرة', 'جزيره', 'مطار', 'برج', 'مسجد', 'قصر', 'قلعه', 'قلعة', 'مضيق', 'قارة', 'قاره',
  'لون', 'الوان', 'عام', 'سنة', 'سنه', 'دقيقة', 'دقيقه', 'ثانية', 'ثانيه', 'ساعة', 'ساعه',
  'ركن', 'اركان', 'صلاة', 'صلاه', 'صلوات', 'تبديل', 'تبديلات', 'مليون', 'مليار', 'الف',
  'الاف', 'كيلو', 'كيلومتر', 'متر', 'درجة', 'درجه', 'مرة', 'مرات', 'قطعة', 'قطعه', 'مركز',
  'المركز', 'بطل', 'بطولة', 'بطوله', 'كاس', 'كأس', 'دوري', 'منطقة', 'منطقه', 'عالم',
  'دولي', 'الدولي', 'دولية', 'الدولية', 'العالم', 'الملك', 'الامير', 'عبد', 'ابو', 'ابي',
  'استوديو', 'studio', 'the', 'and', 'for', 'with', 'from', 'of', 'in', 'to', 'on',
  'fc', 'sc', 'ac', 'al', 'vs', 'part', 'new', 'one', 'two', 'map', 'cup', 'all', 'city',
  'king', 'queen', 'pro', 'max', 'red', 'blue', 'black', 'white', 'green', 'gold', 'star',
  'علم', 'شعار', 'مطعم', 'سلسلة', 'سلسله', 'طائر', 'حيوان', 'سمك', 'حشرة', 'حشره', 'شجرة',
  'شجره', 'فاكهة', 'فاكهه', 'عنصر', 'غاز', 'معدن', 'كوكب', 'مجرة', 'مجره', 'وحدة', 'وحده',
  'نظام', 'جهاز', 'تطبيق', 'موقع', 'منصة', 'منصه', 'برنامج', 'قناة', 'قناه', 'حرب', 'معركة',
  'معركه', 'غزوة', 'غزوه', 'يوم', 'شهر', 'قرن', 'عقد', 'موسم', 'حلقة', 'حلقه', 'فصل',
  'قائد', 'مؤلف', 'كاتب', 'شاعر', 'مخترع', 'فنان', 'مخرج', 'رقم', 'قمة', 'قمه',
  'مرتبة', 'مرتبه', 'لغه', 'لغة', 'لهجة', 'لهجه', 'عملة', 'عمله', 'عاصمة', 'عاصمه', 'حديقة',
  'حديقه', 'ملعب', 'استاد', 'حلبة', 'حلبه', 'شخص', 'رجل', 'امرأة', 'امراه', 'فتى',
]);

const ARABIC_NUMBER_WORDS: Record<string, number> = {
  صفر: 0,
  واحد: 1,
  واحدة: 1,
  اثنان: 2,
  اثنتان: 2,
  اثنين: 2,
  اثنتين: 2,
  ثلاث: 3,
  ثلاثة: 3,
  اربع: 4,
  اربعة: 4,
  خمس: 5,
  خمسة: 5,
  ست: 6,
  ستة: 6,
  سبع: 7,
  سبعة: 7,
  ثمان: 8,
  ثماني: 8,
  ثمانية: 8,
  تسع: 9,
  تسعة: 9,
  عشر: 10,
  عشرة: 10,
  عشرين: 20,
  عشرون: 20,
  ثلاثين: 30,
  ثلاثون: 30,
  اربعين: 40,
  اربعون: 40,
  خمسين: 50,
  خمسون: 50,
  ستين: 60,
  ستون: 60,
  سبعين: 70,
  سبعون: 70,
  ثمانين: 80,
  ثمانون: 80,
  تسعين: 90,
  تسعون: 90,
  مئة: 100,
  مائة: 100,
  الف: 1000,
};

export function normalizeArabicForHintCheck(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(ARABIC_TATWEEL_RE, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripArabicPrefixes(token: string): string {
  let t = token;
  if (t.length >= 5 && /^(و|ف|ب|ك|ل)(ال)/.test(t)) {
    t = t.slice(3);
  } else if (t.length >= 4 && t.startsWith('ال')) {
    t = t.slice(2);
  } else if (t.length >= 4 && t.startsWith('لل')) {
    t = t.slice(2);
  }
  return t;
}

function cleanDisplayAnswer(raw: string): string {
  return String(raw || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/[«»"']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAnswerNumbers(correctAnswer: string): Set<string> {
  const nums = new Set<string>();
  const normalized = String(correctAnswer || '').replace(/[,،\s](?=\d{3})/g, '');
  const matches = normalized.match(/\d+/g) || [];
  for (const m of matches) {
    if (m.length >= 1) nums.add(m);
  }
  return nums;
}

function extractSensitiveTerms(q: HintQuestionInput): {
  exactPhrases: string[];
  tokens: Set<string>;
  numbers: Set<string>;
  rawAnswerVariants: string[];
} {
  const rawSources: string[] = [];
  if (q.correctAnswer) rawSources.push(q.correctAnswer);
  if (Array.isArray(q.acceptedAnswers)) {
    for (const a of q.acceptedAnswers) {
      if (a) rawSources.push(a);
    }
  }
  if (q.questionType === 'top10') {
    if (Array.isArray(q.top10Entries)) {
      for (const entry of q.top10Entries.slice(0, 10)) {
        const label = entry?.answer || entry?.name || entry?.title || entry?.label || '';
        if (label) rawSources.push(label);
        if (Array.isArray(entry?.acceptedAnswers)) {
          rawSources.push(...entry.acceptedAnswers.filter(Boolean));
        }
        if (Array.isArray(entry?.aliases)) {
          rawSources.push(...entry.aliases.filter(Boolean));
        }
      }
    }
    if (q.correctAnswer) {
      rawSources.push(...q.correctAnswer.split(/[،,]/));
    }
  }

  const exactPhrases: string[] = [];
  const rawAnswerVariants: string[] = [];
  const tokens = new Set<string>();
  const numbers = new Set<string>();

  for (const src of rawSources) {
    const parenMatches = String(src).match(/\(([^)]+)\)/g) || [];
    const parts = [
      String(src).replace(/\([^)]*\)/g, ' '),
      ...parenMatches.map((p) => p.slice(1, -1)),
    ].flatMap((s) => s.split(/[\/،,;|\-–—]/));

    for (const p of parts) {
      const trimmed = p.trim();
      if (trimmed.length >= 2) rawAnswerVariants.push(trimmed);
      const norm = normalizeArabicForHintCheck(p);
      if (!norm) continue;
      if (norm.length >= 3 && !GENERIC_STOP_TOKENS.has(norm)) {
        exactPhrases.push(norm);
      }
      for (const n of extractAnswerNumbers(p)) {
        numbers.add(n);
      }
      for (const tok of norm.split(' ')) {
        if (!tok) continue;
        const stripped = stripArabicPrefixes(tok);
        if (tok.length >= 3 && !GENERIC_STOP_TOKENS.has(tok) && !GENERIC_STOP_TOKENS.has(stripped)) {
          tokens.add(tok);
          if (stripped.length >= 3) tokens.add(stripped);
        } else if (tok.length === 2 && /[a-z]/.test(tok) === false && !GENERIC_STOP_TOKENS.has(tok)) {
          tokens.add(tok);
        }
      }
    }
  }

  return {
    exactPhrases: Array.from(new Set(exactPhrases)),
    tokens,
    numbers,
    rawAnswerVariants: Array.from(new Set(rawAnswerVariants)).sort((a, b) => b.length - a.length),
  };
}

function getPrimaryNumericValue(cleanAns: string): number | null {
  const compact = cleanAns.replace(/[,،]/g, '');
  const m = compact.match(/^\s*(\d+(?:\.\d+)?)/);
  if (m) {
    const val = Number(m[1]);
    return Number.isFinite(val) ? val : null;
  }
  const norm = normalizeArabicForHintCheck(cleanAns);
  const firstWord = norm.split(' ')[0] || '';
  if (firstWord in ARABIC_NUMBER_WORDS) {
    return ARABIC_NUMBER_WORDS[firstWord];
  }
  return null;
}

export function doesHintLeakAnswer(hintText: string, q: HintQuestionInput): boolean {
  const normHint = normalizeArabicForHintCheck(hintText);
  if (!normHint) return true;
  const hintTokens = new Set<string>();
  for (const tok of normHint.split(' ')) {
    if (!tok) continue;
    hintTokens.add(tok);
    const stripped = stripArabicPrefixes(tok);
    if (stripped) hintTokens.add(stripped);
  }
  const hintNumbers = new Set(
    String(hintText).replace(/[,،](?=\d{3})/g, '').match(/\d+/g) || []
  );
  const { exactPhrases, tokens, numbers } = extractSensitiveTerms(q);

  for (const phrase of exactPhrases) {
    if (phrase.length >= 4 && ` ${normHint} `.includes(` ${phrase} `)) {
      return true;
    }
  }

  for (const tok of tokens) {
    if (tok.length >= 4) {
      for (const ht of hintTokens) {
        if (ht === tok) return true;
        if (ht.length >= 4 && tok.length >= 5 && (ht.startsWith(tok) || tok.startsWith(ht))) {
          return true;
        }
      }
    } else if (tok.length === 3) {
      if (hintTokens.has(tok)) return true;
    }
  }

  const cleanAns = cleanDisplayAnswer(q.correctAnswer || '');
  const isNumericAnswer = /^\d/.test(cleanAns);
  if (isNumericAnswer) {
    for (const num of numbers) {
      if (hintNumbers.has(num)) return true;
    }
  } else {
    for (const num of numbers) {
      if (num.length >= 4 && hintNumbers.has(num)) return true;
    }
  }

  return false;
}

/**
 * Ensures numeric range bounds strictly never include the exact answer number.
 */
function buildNumericHint(num: number, q: HintQuestionInput): string {
  const qNorm = normalizeArabicForHintCheck(q.questionText || '');
  const isYearLike =
    num >= 1000 &&
    num <= 2035 &&
    (qNorm.includes('عام') ||
      qNorm.includes('سنه') ||
      qNorm.includes('متي') ||
      qNorm.includes('تاريخ') ||
      qNorm.includes('تاسس') ||
      qNorm.includes('ولاده') ||
      qNorm.includes('وفاه') ||
      qNorm.includes('اصدار') ||
      qNorm.includes('صدر'));

  if (isYearLike) {
    const century = Math.floor((num - 1) / 100) + 1;
    const decade = Math.floor(num / 10) * 10;
    const half = num % 10 < 5 ? 'النصف الأول من عقد' : 'النصف الثاني من عقد';
    if (num >= 1900 && num <= 2030) {
      const safeDecade = decade === num ? `${decade}م` : `${decade}م`;
      if (decade !== num) {
        return `حدث ذلك في ${half} ${safeDecade}.`;
      }
      return `حدث ذلك مع مطلع القرن العشرين أو بدايات هذا العقد (${decade - 10}–${decade + 9}).`
        .replace('القرن العشرين أو بدايات هذا العقد', num >= 2000 ? 'الألفية الجديدة' : 'أحد عقود القرن الماضي');
    }
    return `يعود التاريخ إلى القرن ${century}.`;
  }

  if (num === 0) return 'أقل من الواحد.';
  if (!Number.isInteger(num)) {
    const floorVal = Math.floor(num);
    const low = Math.max(0, floorVal - 1);
    const high = floorVal + 2;
    return `قيمة عشرية بين ${low} و${high}.`;
  }
  if (num > 0 && num <= 4) return 'عدد صحيح صغير (بين الواحد والستة).';
  if (num <= 9) {
    const parity = num % 2 === 0 ? 'زوجي' : 'فردي';
    return `رقم ${parity} أقل من 12.`;
  }
  if (num <= 19) {
    const parity = num % 2 === 0 ? 'زوجي' : 'فردي';
    return `رقم ${parity} أكبر من 9 وأقل من 25.`;
  }
  if (num <= 49) {
    const low = Math.floor((num - 1) / 10) * 10 - (num % 10 === 0 ? 10 : 0);
    const high = Math.ceil((num + 1) / 10) * 10 + (num % 10 === 0 ? 10 : 0);
    return `رقم بين ${Math.max(1, low)} و${high}.`;
  }
  if (num <= 99) {
    const low = Math.floor((num - 5) / 20) * 20;
    const high = Math.ceil((num + 5) / 20) * 20;
    return `رقم بين ${Math.max(10, low)} و${high}.`;
  }
  if (num <= 249) {
    const low = Math.floor((num - 10) / 25) * 25;
    const high = Math.ceil((num + 10) / 25) * 25;
    return `رقم بين ${Math.max(50, low)} و${high}.`;
  }
  if (num <= 999) {
    const low = Math.max(100, Math.floor((num - 50) / 100) * 100);
    const high = Math.ceil((num + 50) / 100) * 100;
    return `رقم بالمئات بين ${low} و${high}.`;
  }
  if (num <= 9999) {
    const high = Math.ceil((num + 100) / 1000) * 1000;
    return `رقم بالآلاف أقل من ${high}.`;
  }
  const lowerBound = Math.max(1000, Math.floor((num * 0.65) / 100) * 100);
  return `رقم كبير يتجاوز ${lowerBound.toLocaleString('en-US')}.`;
}

function finalizeHint(text: string): string {
  let clean = String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,،؛:\-–—«»"']+/, '')
    .replace(/\s+([.,،؛:!؟])/g, '$1')
    .trim();

  // Drop unmatched guillemets/quotes cleanly
  const openG = (clean.match(/«/g) || []).length;
  const closeG = (clean.match(/»/g) || []).length;
  if (openG !== closeG) {
    clean = clean.replace(/[«»]/g, '');
  }

  if (!clean) return '';
  if (clean.length > MAX_HINT_LENGTH) {
    const sliced = clean.slice(0, MAX_HINT_LENGTH - 1);
    const lastSpace = sliced.lastIndexOf(' ');
    clean =
      (lastSpace > 45 ? sliced.slice(0, lastSpace) : sliced).replace(/[,،؛:\-–—\s]+$/, '') + '…';
  } else if (!/[.؟!…]$/.test(clean)) {
    clean += '.';
  }
  return clean;
}

function stripLeadingOrMaskAnswer(clause: string, q: HintQuestionInput): string | null {
  const { rawAnswerVariants } = extractSensitiveTerms(q);
  if (rawAnswerVariants.length === 0) return null;

  let result = clause.trim();
  let modified = false;

  // 1) Try stripping leading "<ANS> (هو|هي|يعد|تعد|...)" cleanly
  for (const variant of rawAnswerVariants) {
    if (variant.length < 3) continue;
    const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const leadRe = new RegExp(
      `^(?:(?:يعد|تعد|يعتبر|تعتبر|يمثل|تمثل|يُعد|تُعد|يُعتبر|تُعتبر|إن|أن)\\s+)?(?:ال)?${escaped}(?:\\s+(?:هو|هي|هم|هن|يعد|تعد|يعتبر|تعتبر|يمثل|تمثل|يعرف|تعرف|كان|كانت))?\\s+(.+)$`,
      'i'
    );
    const m = result.match(leadRe);
    if (m && m[1] && m[1].trim().length >= 22) {
      result = m[1].trim();
      modified = true;
      break;
    }
  }

  // 2) Replace remaining exact answer occurrences with a natural Arabic pronoun/phrase
  const placeholder =
    /(?:دولة|مدينة|جزيرة|قارة|سورة|لعبة|شركة|رواية|قصة|موسوعة|شخصية|بطولة|عاصمة|منطقة|لغة|عملة|وحدة|آلة|شجرة|فاكهة)/.test(
      q.questionText || ''
    )
      ? 'هذه الإجابة'
      : 'الإجابة المطلوبة';

  for (const variant of rawAnswerVariants) {
    if (variant.length < 3) continue;
    const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<!\\p{L})(?:و|ف|ب|ك|ل)?(?:ال)?${escaped}(?!\\p{L})`, 'giu');
    if (re.test(result)) {
      result = result.replace(re, placeholder);
      modified = true;
    }
  }

  if (!modified) return null;
  // Smooth common Arabic noun + placeholder combos so hints read naturally
  result = result
    .replace(/استوديو\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذا الاستوديو')
    .replace(/فيلم\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذا الفيلم')
    .replace(/حلقات\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذه الحلقات')
    .replace(/ممثلو\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هؤلاء الممثلون')
    .replace(/أعمال\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذه الأعمال')
    .replace(/بوابة\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'إحدى بواباتها')
    .replace(/سورة\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذه السورة')
    .replace(/مدينة\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذه المدينة')
    .replace(/دولة\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذه الدولة')
    .replace(/شركة\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذه الشركة')
    .replace(/نادي\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذا النادي')
    .replace(/لعبة\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذه اللعبة')
    .replace(/شخصية\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذه الشخصية')
    .replace(/مسلسل\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذا المسلسل')
    .replace(/رواية\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذه الرواية')
    .replace(/فريق\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذا الفريق')
    .replace(/نهر\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذا النهر')
    .replace(/جبل\s+(?:هذه الإجابة|الإجابة المطلوبة)/g, 'هذا الجبل');

  // Avoid clunky double placeholders or hints dominated by placeholder
  if (
    result.includes(`${placeholder} ${placeholder}`) ||
    (result.match(/الإجابة المطلوبة|هذه الإجابة/g) || []).length > 2
  ) {
    return null;
  }
  return result;
}

function splitExplanationClauses(explanation: string): string[] {
  const exp = String(explanation || '')
    .replace(/\([^)]{1,55}\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!exp) return [];
  const primary = exp
    .split(/(?<!\d)[.!؟؛\n]+(?!\d)/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 18);

  const clauses: string[] = [];
  for (const p of primary) {
    clauses.push(p);
    const subs = p
      .split(/(?:،\s+|,\s+|\s+(?:بينما|حيث|إذ|لأنها|لأنه|وكانت|وكان|وتعد|ويعد|ويعتبر|وتعتبر|كما|وهي|وهو)\s+)/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 22);
    if (subs.length > 1) {
      clauses.push(...subs);
    }
  }
  return clauses;
}

function tokenOverlapRatio(a: string, b: string): number {
  const normA = normalizeArabicForHintCheck(a);
  const normB = normalizeArabicForHintCheck(b);
  const toksA = normA.split(' ').filter((t) => t.length >= 3 && !GENERIC_STOP_TOKENS.has(t));
  if (toksA.length === 0) return 0;
  const setB = new Set(normB.split(' ').filter(Boolean));
  let hits = 0;
  for (const t of toksA) {
    if (setB.has(t) || setB.has(stripArabicPrefixes(t))) hits++;
  }
  return hits / toksA.length;
}

function cleanupLeadInClause(clause: string): string {
  return clause
    .replace(/^(?:أي|و|ف|كما|بل|بينما|إذ|حيث|ولكن|لكن|ثم|لذلك|لذا|رغم|مع أن|بما أن|هذا|هذه|وهذا|وهذه|وهي|وهو|أو)\s+/g, '')
    .replace(/^(?:بسبب|بفضل)\s+/g, 'يرتبط الأمر بـ ')
    .replace(/^[،,؛:\-–—»«"'\s]+/, '')
    .trim();
}

function isGoodClauseStart(cleaned: string): boolean {
  if (!cleaned || cleaned.length < 22 || cleaned.length > 128) return false;
  if (/^[»«"'\d.,،؛:)\]]/.test(cleaned)) return false;
  // Avoid broken conjunction / pronoun-only fragments
  if (/^(?:و|أو|لها|له|لهم|بها|به|بهم|منها|منه|فيها|فيه|عليها|عليه|عنها|عنه|إلا|رغم|بينما|حيث)\b/.test(cleaned)) {
    return false;
  }
  return true;
}

function buildStructureFallback(q: HintQuestionInput): string {
  const cleanAns = cleanDisplayAnswer(q.correctAnswer || '');
  const category = String(q.category || '').trim();
  const catPrefix = category && category.length <= 28 ? `في «${category}» — ` : '';

  if (q.questionType === 'top10') {
    return `${catPrefix}قائمة من 10 اختيارات، ركّز على الأكثر شهرة أو الأعلى ترتيباً حسب المعيار المطلوب.`;
  }

  if (!cleanAns) {
    return `${catPrefix}ركّز في الكلمات المفتاحية داخل السؤال.`;
  }

  const words = cleanAns.split(/\s+/).filter(Boolean);
  const rawFirst = words[0] || '';
  const startsWithAl = rawFirst.length > 3 && rawFirst.startsWith('ال');
  const firstLetterHint = startsWithAl
    ? `تبدأ بحرف «${rawFirst.charAt(2)}» (مع «الـ»)`
    : `تبدأ بحرف «${rawFirst.charAt(0)}»`;

  if (words.length <= 1) {
    return `${catPrefix}كلمة واحدة ${firstLetterHint}.`;
  }
  if (words.length === 2) {
    return `${catPrefix}إجابة من كلمتين ${firstLetterHint}.`;
  }
  return `${catPrefix}إجابة من ${words.length} كلمات ${firstLetterHint}.`;
}

/**
 * Produces a clean, simple, non-spoiler Arabic hint for any trivia question
 * (both direct and top10), strictly checking that answer tokens do not leak.
 */
export function buildSmartSimpleHint(q: HintQuestionInput): string {
  const cleanAns = cleanDisplayAnswer(q.correctAnswer || '');

  // 1) Special safe path for Top 10 questions
  if (q.questionType === 'top10') {
    const candidates: string[] = [];
    if (q.top10Criteria) {
      candidates.push(...splitExplanationClauses(q.top10Criteria));
    }
    if (q.explanation) {
      candidates.push(...splitExplanationClauses(q.explanation));
    }
    for (const raw of candidates) {
      const cleaned = cleanupLeadInClause(raw);
      if (!isGoodClauseStart(cleaned)) continue;
      if (doesHintLeakAnswer(cleaned, q)) continue;
      if (tokenOverlapRatio(cleaned, q.questionText || '') > 0.78) continue;
      return finalizeHint(cleaned);
    }
    return finalizeHint(buildStructureFallback(q));
  }

  // 2) Numeric / Year answers
  const numericVal = getPrimaryNumericValue(cleanAns);
  const isPurelyNumericLike =
    numericVal !== null &&
    (/^\d/.test(cleanAns) || cleanAns.split(/\s+/).length <= 2);

  // 3) Extract a non-spoiler clue clause from the explanation
  const explanationClauses = splitExplanationClauses(q.explanation || '');
  const scored: Array<{ text: string; score: number }> = [];

  for (const rawClause of explanationClauses) {
    const directCand = cleanupLeadInClause(rawClause);
    const tryCandidates: Array<{ text: string; masked: boolean }> = [
      { text: directCand, masked: false },
    ];

    if (cleanAns.length >= 2 && doesHintLeakAnswer(directCand, q)) {
      const masked = stripLeadingOrMaskAnswer(rawClause, q);
      if (masked) {
        tryCandidates.push({ text: cleanupLeadInClause(masked), masked: true });
      }
    }

    for (const item of tryCandidates) {
      const cleaned = item.text;
      if (!isGoodClauseStart(cleaned)) continue;
      if (doesHintLeakAnswer(cleaned, q)) continue;
      const overlap = tokenOverlapRatio(cleaned, q.questionText || '');
      if (overlap > 0.72) continue;

      let score = 100 - Math.round(overlap * 55) - (item.masked ? 14 : 0);
      if (cleaned.length >= 28 && cleaned.length <= 92) score += 25;
      if (cleaned.length >= 22 && cleaned.length <= 112) score += 10;
      if (
        /^(?:تقع|يقع|تأسس|أنشئ|ولد|توفي|يتميز|تتميز|يشتهر|تشتهر|يتكون|تتكون|يعود|تعود|يرتبط|ترتبط|يعيش|تعيش|يظهر|تظهر|ينتمي|تنتمي|أحد|إحدى|بطل|شخصية|مدينة|دولة|عاصمة|نادي|فريق|مؤلف|فيلم|سورة|كلمة|مصطلح|الفلز|العضو|الكوكب|النهر|الجبل|حقق|فاز|حصل|قاد|ألف|كتب|اخترع|اكتشف|صنع|تُعرف|يُعرف|تُعد|يُعد|تُستخدم|يُستخدم|تدور|يروي|تروي|أول|ثاني|أكبر|أصغر|أطول|أشهر|أبرز)/.test(
          cleaned
        )
      ) {
        score += 18;
      }
      if (/^(?:وفي|ومن|وعلى|وبعد|وقبل|وأن|أن|إن)\s/.test(cleaned)) score -= 22;
      if (isPurelyNumericLike && /\d/.test(cleaned)) score -= 12;
      if (cleaned.includes('الإجابة المطلوبة') || cleaned.includes('هذه الإجابة')) score -= 8;
      scored.push({ text: cleaned, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  if (scored.length > 0 && scored[0].score >= 52) {
    return finalizeHint(scored[0].text);
  }

  // 4) Safe numeric/year range hint
  if (isPurelyNumericLike && numericVal !== null) {
    return finalizeHint(buildNumericHint(numericVal, q));
  }

  // 5) Clean category + structure fallback
  return finalizeHint(buildStructureFallback(q));
}

/**
 * Simple structure-only fallback hint (used when a question has no approved hint yet).
 */
export function buildBasicStructureHint(correctAnswer: string): string {
  const clean = cleanDisplayAnswer(correctAnswer);
  if (!clean) return 'ركّز في صياغة السؤال.';
  const words = clean.split(/\s+/).filter(Boolean);
  const firstChar = words[0]?.charAt(0) || '';
  if (words.length <= 1) {
    return `تبدأ بحرف «${firstChar}» (${clean.length} حروف)`;
  }
  if (words.length === 2) {
    return `كلمتان — تبدأ بحرف «${firstChar}»`;
  }
  return `${words.length} كلمات — تبدأ بحرف «${firstChar}»`;
}
