const ARABIC_INDIC_DIGITS: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export interface AnswerVerificationResult {
  isCorrect: boolean;
  normalizedSubmitted: string;
  matchedCandidate?: string;
  matchMethod?:
    | 'exact_normalized'
    | 'article_stripped'
    | 'space_collapsed'
    | 'numeric_equivalent'
    | 'bilingual_equivalent'
    | 'short_entity_equivalent'
    | 'semantic_equivalent'
    | 'fuzzy_typo'
    | 'empty'
    | 'no_match';
}

export function normalizeAnswerText(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';

  let text = raw.normalize('NFKC');
  text = text.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_DIGITS[ch] ?? ch);

  // Strip Arabic tashkeel/diacritics, tatweel & zero-width marks
  text = text.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200B-\u200F\uFEFF]/g, '');

  // Unify Arabic letter variants
  text = text
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[گک]/g, 'ك')
    .replace(/پ/g, 'ب')
    .replace(/چ/g, 'ج')
    .replace(/ژ/g, 'ز')
    .replace(/ڤ/g, 'ف')
    .replace(/ی/g, 'ي');

  // Normalize Arabic decimal separator (٫) to dot when between digits
  text = text.replace(/(?<=\d)٫(?=\d)/g, '.');
  // Strip thousands commas (e.g. 11,000 -> 11000)
  text = text.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
  // Convert European/Arabic decimal comma with 1-2 trailing digits (e.g. 1,6 -> 1.6)
  text = text.replace(/(?<=\d),(?=\d{1,2}(?!\d))/g, '.');

  // Protect unary minus sign directly attached to digits (e.g. "-40")
  text = text.replace(/(^|[\s([،,;:])[-−](?=\d)/g, '$1\uE000');
  // Protect decimal points directly between digits (e.g. "42.195")
  text = text.replace(/(?<=\d)\.(?=\d)/g, '\uE001');

  // Protect C++ and C# programming language tokens before stripping + and # punctuation
  text = text
    .toLowerCase()
    .replace(/(?<![a-z0-9])c\+\+(?![a-z0-9])/g, 'cpp')
    .replace(/(?<![a-z0-9])c#(?![a-z0-9])/g, 'c sharp')
    .replace(/['’]s\b/gi, '')
    .replace(/[-–—−_/\\،,.;:!?؟"'`’‘~«»()[\]{}|•·+*=٪%$#@&]/g, ' ')
    .replace(/\uE000/g, '-')
    .replace(/\uE001/g, '.')
    .replace(/\s+/g, ' ')
    .trim();

  return text;
}

const PROTECTED_AL_WORDS = new Set([
  'الله',
  'اللهم',
  'الذي',
  'التي',
  'الذين',
  'اللذان',
  'اللتان',
  'اللاتي',
  'اللائي',
  'اله',
  'الوهيه',
  'المانيا',
  'اليمن',
]);

function stripDefiniteArticle(normalizedText: string): string {
  if (!normalizedText) return '';
  return normalizedText
    .split(' ')
    .filter(Boolean)
    .map((token) => {
      if (
        !PROTECTED_AL_WORDS.has(token) &&
        /^[\u0600-\u06FF]+$/.test(token) &&
        token.length >= 4 &&
        token.startsWith('ال')
      ) {
        return token.slice(2);
      }
      return token;
    })
    .filter((token) => token !== 'the' && token !== 'a' && token !== 'an')
    .join(' ')
    .trim();
}

function stripLeadingAlToken(token: string): string {
  if (
    !PROTECTED_AL_WORDS.has(token) &&
    /^[\u0600-\u06FF]+$/.test(token) &&
    token.length >= 4 &&
    token.startsWith('ال')
  ) {
    return token.slice(2);
  }
  return token;
}

// ============================================================================
// NUMBER PARSING (Arabic + English cardinals, ordinals, negatives, decimals)
// ============================================================================

const EN_UNITS: Record<string, number> = {
  zero: 0,
  one: 1,
  first: 1,
  two: 2,
  second: 2,
  three: 3,
  third: 3,
  four: 4,
  fourth: 4,
  five: 5,
  fifth: 5,
  six: 6,
  sixth: 6,
  seven: 7,
  seventh: 7,
  eight: 8,
  eighth: 8,
  nine: 9,
  ninth: 9,
  ten: 10,
  tenth: 10,
  eleven: 11,
  eleventh: 11,
  twelve: 12,
  twelfth: 12,
  thirteen: 13,
  thirteenth: 13,
  fourteen: 14,
  fourteenth: 14,
  fifteen: 15,
  fifteenth: 15,
  sixteen: 16,
  sixteenth: 16,
  seventeen: 17,
  seventeenth: 17,
  eighteen: 18,
  eighteenth: 18,
  nineteen: 19,
  nineteenth: 19,
};

const EN_TENS: Record<string, number> = {
  twenty: 20,
  twentieth: 20,
  thirty: 30,
  thirtieth: 30,
  forty: 40,
  fourty: 40,
  fortieth: 40,
  fifty: 50,
  fiftieth: 50,
  sixty: 60,
  sixtieth: 60,
  seventy: 70,
  seventieth: 70,
  eighty: 80,
  eightieth: 80,
  ninety: 90,
  ninetieth: 90,
};

const EN_SCALES: Record<string, number> = {
  hundred: 100,
  hundredth: 100,
  thousand: 1000,
  thousandth: 1000,
  million: 1_000_000,
  millionth: 1_000_000,
  billion: 1_000_000_000,
  billionth: 1_000_000_000,
};

// Note: "احد" alone is NOT unconditionally 1 (avoids "غزوة احد" = Uhud, "يوم الاحد" = Sunday).
// "احد" is handled specifically inside compound forms like "احد عشر", "احدي عشره", "احد وعشرون".
const AR_UNITS: Record<string, number> = {
  صفر: 0,
  واحد: 1,
  واحده: 1,
  اول: 1,
  اولي: 1,
  الاول: 1,
  الاولي: 1,
  اثنان: 2,
  اثنين: 2,
  اثنتان: 2,
  اثنتين: 2,
  ثنتين: 2,
  ثاني: 2,
  ثانيه: 2,
  الثاني: 2,
  الثانيه: 2,
  ثلاث: 3,
  ثلاثه: 3,
  ثالث: 3,
  ثالثه: 3,
  الثالث: 3,
  الثالثه: 3,
  اربع: 4,
  اربعه: 4,
  رابع: 4,
  رابعه: 4,
  الرابع: 4,
  الرابعه: 4,
  خمس: 5,
  خمسه: 5,
  خامس: 5,
  خامسه: 5,
  الخامس: 5,
  الخامسه: 5,
  ست: 6,
  سته: 6,
  سادس: 6,
  سادسه: 6,
  السادس: 6,
  السادسه: 6,
  سبع: 7,
  سبعه: 7,
  سابع: 7,
  سابعه: 7,
  السابع: 7,
  السابعه: 7,
  ثمان: 8,
  ثماني: 8,
  ثمانيه: 8,
  ثامن: 8,
  ثامنه: 8,
  الثامن: 8,
  الثامنه: 8,
  تسع: 9,
  تسعه: 9,
  تاسع: 9,
  تاسعه: 9,
  التاسع: 9,
  التاسعه: 9,
  عشر: 10,
  عشره: 10,
  عاشر: 10,
  عاشره: 10,
  العاشر: 10,
  العاشره: 10,
  احدعشر: 11,
  احدعش: 11,
  اثناعشر: 12,
  اثنعش: 12,
  ثلاثتعش: 13,
  ثلاثطعش: 13,
  اربعتعش: 14,
  اربعطعش: 14,
  خمستعش: 15,
  خمسطعش: 15,
  ستعش: 16,
  ستطعش: 16,
  سبعتعش: 17,
  سبعطعش: 17,
  ثمنتعش: 18,
  ثمنطعش: 18,
  تسعتعش: 19,
  تسعطعش: 19,
};

const AR_TENS: Record<string, number> = {
  عشرون: 20,
  عشرين: 20,
  العشرون: 20,
  العشرين: 20,
  ثلاثون: 30,
  ثلاثين: 30,
  الثلاثون: 30,
  الثلاثين: 30,
  اربعون: 40,
  اربعين: 40,
  الاربعون: 40,
  الاربعين: 40,
  خمسون: 50,
  خمسين: 50,
  الخمسون: 50,
  الخمسين: 50,
  ستون: 60,
  ستين: 60,
  الستون: 60,
  الستين: 60,
  سبعون: 70,
  سبعين: 70,
  السبعون: 70,
  السبعين: 70,
  ثمانون: 80,
  ثمانين: 80,
  الثمانون: 80,
  الثمانين: 80,
  تسعون: 90,
  تسعين: 90,
  التسعون: 90,
  التسعين: 90,
};

const AR_HUNDREDS: Record<string, number> = {
  ميه: 100,
  مايه: 100,
  مئه: 100,
  مائه: 100,
  الميه: 100,
  المئه: 100,
  المائه: 100,
  مئتان: 200,
  مئتين: 200,
  ميتين: 200,
  مائتان: 200,
  مائتين: 200,
  ثلاثميه: 300,
  ثلاثمايه: 300,
  ثلاثمئه: 300,
  ثلاثمائه: 300,
  اربعميه: 400,
  اربعمايه: 400,
  اربعمئه: 400,
  اربعمائه: 400,
  خمسميه: 500,
  خمسمايه: 500,
  خمسمئه: 500,
  خمسمائه: 500,
  ستميه: 600,
  ستمايه: 600,
  ستمئه: 600,
  ستمائه: 600,
  سبعميه: 700,
  سبعمايه: 700,
  سبعمئه: 700,
  سبعمائه: 700,
  ثمانميه: 800,
  ثمانمايه: 800,
  ثمانمئه: 800,
  ثمانمائه: 800,
  تسعميه: 900,
  تسعمايه: 900,
  تسعمئه: 900,
  تسعمائه: 900,
};

const AR_SCALES: Record<string, { value: number; isDual?: boolean; isPluralMultiplier?: boolean }> = {
  الف: { value: 1000 },
  الالف: { value: 1000 },
  الفان: { value: 2000, isDual: true },
  الفين: { value: 2000, isDual: true },
  الاف: { value: 1000, isPluralMultiplier: true },
  مليون: { value: 1_000_000 },
  المليون: { value: 1_000_000 },
  مليونان: { value: 2_000_000, isDual: true },
  مليونين: { value: 2_000_000, isDual: true },
  ملايين: { value: 1_000_000, isPluralMultiplier: true },
  مليار: { value: 1_000_000_000 },
  المليار: { value: 1_000_000_000 },
  ملياران: { value: 2_000_000_000, isDual: true },
  مليارين: { value: 2_000_000_000, isDual: true },
  مليارات: { value: 1_000_000_000, isPluralMultiplier: true },
};

const NEGATIVE_PREFIX_WORDS = new Set(['minus', 'negative', 'سالب', 'ناقص']);
const BELOW_ZERO_PHRASES = ['تحت الصفر', 'below zero'];

function stripArabicWaPrefix(token: string): string {
  if (
    token in AR_UNITS ||
    token in AR_TENS ||
    token in AR_HUNDREDS ||
    token in AR_SCALES
  ) {
    return token;
  }
  if (token.length >= 3 && token.startsWith('و')) {
    const rest = token.slice(1);
    if (
      rest in AR_UNITS ||
      rest in AR_TENS ||
      rest in AR_HUNDREDS ||
      rest in AR_SCALES ||
      rest === 'احد' ||
      rest === 'احدي' ||
      rest === 'اثنا' ||
      rest === 'اثني' ||
      rest === 'اثنتا' ||
      rest === 'اثنتي'
    ) {
      return rest;
    }
  }
  return token;
}

function formatCanonicalNumber(n: number): string {
  if (Object.is(n, -0) || n === 0) return '0';
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toFixed(8)));
}

function isNumericLiteralToken(token: string): boolean {
  return /^-?\d+(?:\.\d+)?$/.test(token) || /^-?\d+(?:st|nd|rd|th)$/.test(token);
}

function parseNumericLiteralToken(token: string): number | null {
  const m = token.match(/^(-?\d+(?:\.\d+)?)(?:st|nd|rd|th)?$/);
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) ? val : null;
}

function isArabicTeenPrefix(tok: string): number | null {
  if (tok === 'احد' || tok === 'احدي') return 1;
  if (tok === 'اثنا' || tok === 'اثني' || tok === 'اثنتا' || tok === 'اثنتي') return 2;
  if (tok === 'ثلاث' || tok === 'ثلاثه') return 3;
  if (tok === 'اربع' || tok === 'اربعه') return 4;
  if (tok === 'خمس' || tok === 'خمسه') return 5;
  if (tok === 'ست' || tok === 'سته') return 6;
  if (tok === 'سبع' || tok === 'سبعه') return 7;
  if (tok === 'ثمان' || tok === 'ثماني' || tok === 'ثمانيه') return 8;
  if (tok === 'تسع' || tok === 'تسعه') return 9;
  return null;
}

function isArabicNumberToken(tok: string): boolean {
  const stripped = stripArabicWaPrefix(tok);
  return (
    stripped in AR_UNITS ||
    stripped in AR_TENS ||
    stripped in AR_HUNDREDS ||
    stripped in AR_SCALES ||
    stripped === 'احد' ||
    stripped === 'احدي' ||
    stripped === 'اثنا' ||
    stripped === 'اثني' ||
    stripped === 'اثنتا' ||
    stripped === 'اثنتي'
  );
}

function isEnglishNumberToken(tok: string): boolean {
  return tok in EN_UNITS || tok in EN_TENS || tok in EN_SCALES;
}

interface ParsedNumberAnalysis {
  numbers: string[];
  nonNumberTokens: string[];
}

function isThaniyaTimeUnitContext(
  tokens: string[],
  idx: number,
  hasPrecedingPhraseNumber: boolean
): boolean {
  if (tokens[idx] !== 'ثانيه') return false;
  if (hasPrecedingPhraseNumber) return true;
  if (idx > 0) {
    const prev = tokens[idx - 1];
    if (
      isNumericLiteralToken(prev) ||
      isEnglishNumberToken(prev) ||
      (prev !== 'ثانيه' && isArabicNumberToken(prev))
    ) {
      return true;
    }
  }
  if (idx + 1 < tokens.length && tokens[idx + 1] === 'واحده') {
    return true;
  }
  return false;
}

function parseNumbersFromNormalizedText(normalizedText: string): ParsedNumberAnalysis {
  if (!normalizedText) return { numbers: [], nonNumberTokens: [] };

  let working = normalizedText;
  let forceBelowZero = false;
  for (const phrase of BELOW_ZERO_PHRASES) {
    if (working.includes(phrase)) {
      working = working.replace(phrase, ' ').replace(/\s+/g, ' ').trim();
      forceBelowZero = true;
    }
  }

  const tokens = working.split(' ').filter(Boolean);
  const numbers: string[] = [];
  const nonNumberTokens: string[] = [];

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];

    // Negative sign word before a number
    let sign = 1;
    let consumedSign = false;
    if (NEGATIVE_PREFIX_WORDS.has(tok) && i + 1 < tokens.length) {
      const next = tokens[i + 1];
      if (
        isNumericLiteralToken(next) ||
        isEnglishNumberToken(next) ||
        (isArabicNumberToken(next) && !isThaniyaTimeUnitContext(tokens, i + 1, false))
      ) {
        sign = -1;
        consumedSign = true;
        i++;
      }
    }

    const cur = tokens[i];

    // 1. Numeric literal (digits, decimals, ordinals like 1st, negatives like -40)
    const literalVal = parseNumericLiteralToken(cur);
    if (literalVal !== null) {
      // Check if followed by English/Arabic scale word (e.g. "5 million", "5 ملايين", "11 الف")
      let scaledVal = literalVal;
      let consumed = 1;
      const nextTok = tokens[i + 1];
      if (nextTok && (nextTok in EN_SCALES || nextTok in AR_SCALES)) {
        const scale = EN_SCALES[nextTok] ?? AR_SCALES[nextTok]?.value ?? 1;
        if (scale >= 100 && !AR_SCALES[nextTok]?.isDual) {
          scaledVal = literalVal * scale;
          consumed = 2;
        }
      }
      if (forceBelowZero && scaledVal > 0) scaledVal = -scaledVal;
      numbers.push(formatCanonicalNumber(sign * scaledVal));
      i += consumed;
      continue;
    }

    // 2. English number phrase
    if (isEnglishNumberToken(cur)) {
      let total = 0;
      let current = 0;
      let j = i;
      while (j < tokens.length) {
        const w = tokens[j];
        if (w === 'and' && j + 1 < tokens.length && isEnglishNumberToken(tokens[j + 1])) {
          j++;
          continue;
        }
        if (w in EN_UNITS) {
          current += EN_UNITS[w];
          j++;
        } else if (w in EN_TENS) {
          current += EN_TENS[w];
          j++;
        } else if (w in EN_SCALES) {
          const scale = EN_SCALES[w];
          if (scale === 100) {
            current = (current === 0 ? 1 : current) * 100;
          } else {
            total += (current === 0 ? 1 : current) * scale;
            current = 0;
          }
          j++;
        } else {
          break;
        }
      }
      let finalVal = total + current;
      if (forceBelowZero && finalVal > 0) finalVal = -finalVal;
      numbers.push(formatCanonicalNumber(sign * finalVal));
      i = j;
      continue;
    }

    // 3. Arabic number phrase
    // Disambiguate time-unit "ثانيه" (e.g. "24 ثانيه", "1.80 ثانيه", "ثانيه واحده") from ordinal 2
    if (isThaniyaTimeUnitContext(tokens, i, false)) {
      if (consumedSign) {
        nonNumberTokens.push(tokens[i - 1]);
      }
      nonNumberTokens.push(cur);
      i++;
      continue;
    }

    // Guard standalone "احد" unless followed by "عشر"/"عشره" or "و"+tens
    const curBare = stripArabicWaPrefix(cur);
    const isStandaloneAhadTrap =
      (curBare === 'احد' || curBare === 'احدي') &&
      (() => {
        const next1 = tokens[i + 1] ? stripArabicWaPrefix(tokens[i + 1]) : '';
        const next2 = tokens[i + 2] ? stripArabicWaPrefix(tokens[i + 2]) : '';
        const nextIsAshar = next1 === 'عشر' || next1 === 'عشره';
        const nextIsTens =
          next1 in AR_TENS || (tokens[i + 1] === 'و' && next2 in AR_TENS);
        return !nextIsAshar && !nextIsTens;
      })();

    if (!isStandaloneAhadTrap && isArabicNumberToken(cur)) {
      let total = 0;
      let current = 0;
      let j = i;

      while (j < tokens.length) {
        const rawW = tokens[j];
        if (rawW === 'و' && j + 1 < tokens.length && isArabicNumberToken(tokens[j + 1])) {
          j++;
          continue;
        }
        const w = stripArabicWaPrefix(rawW);

        if (isThaniyaTimeUnitContext(tokens, j, total > 0 || current > 0)) {
          break;
        }

        // Guard "احد" inside loop too
        if ((w === 'احد' || w === 'احدي') && j === i) {
          const n1 = tokens[j + 1] ? stripArabicWaPrefix(tokens[j + 1]) : '';
          const n2 = tokens[j + 2] ? stripArabicWaPrefix(tokens[j + 2]) : '';
          if (
            n1 !== 'عشر' &&
            n1 !== 'عشره' &&
            !(n1 in AR_TENS) &&
            !(tokens[j + 1] === 'و' && n2 in AR_TENS)
          ) {
            break;
          }
        }

        // Check Arabic teen: e.g. "احد عشر", "ثلاثه عشر", "خمس عشره"
        const teenFirst = isArabicTeenPrefix(w);
        const nextBare = tokens[j + 1] ? stripArabicWaPrefix(tokens[j + 1]) : '';
        if (
          teenFirst !== null &&
          (nextBare === 'عشر' || nextBare === 'عشره')
        ) {
          current += 10 + teenFirst;
          j += 2;
          continue;
        }

        if (w in AR_UNITS) {
          current += AR_UNITS[w];
          j++;
        } else if (w in AR_TENS) {
          current += AR_TENS[w];
          j++;
        } else if (w in AR_HUNDREDS) {
          current += AR_HUNDREDS[w];
          j++;
        } else if (w in AR_SCALES) {
          const sc = AR_SCALES[w];
          if (sc.isDual) {
            total += sc.value;
            current = 0;
          } else {
            total += (current === 0 ? 1 : current) * sc.value;
            current = 0;
          }
          j++;
        } else {
          break;
        }
      }

      if (j > i) {
        let finalVal = total + current;
        if (forceBelowZero && finalVal > 0) finalVal = -finalVal;
        numbers.push(formatCanonicalNumber(sign * finalVal));
        i = j;
        continue;
      }
    }

    if (consumedSign) {
      nonNumberTokens.push(tokens[i - 1]);
    }
    nonNumberTokens.push(cur);
    i++;
  }

  return { numbers, nonNumberTokens };
}

// ============================================================================
// HARMLESS UNIT / HONORIFIC / FILLER STRIPPING
// ============================================================================

const HONORIFIC_PHRASES = [
  'صلي الله عليه وسلم',
  'عليه الصلاه والسلام',
  'رضي الله عنهما',
  'رضي الله عنهم',
  'رضي الله عنها',
  'رضي الله عنه',
  'سبحانه وتعالي',
  'عليهم السلام',
  'عليه السلام',
  'عليها السلام',
  'رحمهم الله',
  'رحمها الله',
  'رحمه الله',
  'عز وجل',
  'جل جلاله',
];

const HONORIFIC_PREFIX_TOKENS = new Set([
  'الدكتور',
  'دكتور',
  'د',
  'الاستاذ',
  'استاذ',
  'الشيخ',
  'شيخ',
  'الامام',
  'امام',
  'المهندس',
  'مهندس',
  'النبي',
  'الرسول',
  'الخليفه',
  'السلطان',
  'الامير',
  'الملك',
  'القائد',
  'الجنرال',
  'الكابتن',
  'المدرب',
  'اللاعب',
  'الحكم',
  'الفنان',
  'الشاعر',
  'الصحابي',
  'الشهيد',
  'العالم',
  'البروفيسور',
  'السير',
  'dr',
  'mr',
  'mrs',
  'ms',
  'prof',
  'professor',
  'sir',
  'saint',
  'st',
  'king',
  'queen',
  'prince',
  'captain',
  'coach',
  'prophet',
  'imam',
  'sheikh',
]);

// Units & harmless descriptors stripped ONLY when numbers are present
const NUMERIC_UNIT_FILLERS = new Set([
  // Arabic count/measurement/time units
  'لاعب',
  'لاعبين',
  'لاعبا',
  'شخص',
  'اشخاص',
  'افراد',
  'فرد',
  'فريق',
  'فرق',
  'دوله',
  'دول',
  'بلد',
  'بلدان',
  'قطعه',
  'قطع',
  'سجده',
  'سجدات',
  'حلقه',
  'حلقات',
  'سوره',
  'سور',
  'ايه',
  'ايات',
  'ركعه',
  'ركعات',
  'دقيقه',
  'دقائق',
  'دقايق',
  'ثانيه',
  'ثواني',
  'ثوان',
  'ثوانيا',
  'جزء',
  'جزءا',
  'اجزاء',
  'ركن',
  'اركان',
  'منطقه',
  'مناطق',
  'اداريه',
  'حرف',
  'احرف',
  'حروف',
  'موسم',
  'مواسم',
  'لقبا',
  'بطاقه',
  'بطاقات',
  'ساعه',
  'ساعات',
  'يوم',
  'ايام',
  'يوما',
  'شهر',
  'اشهر',
  'شهور',
  'شهرا',
  'سنه',
  'سنوات',
  'عام',
  'اعوام',
  'عاما',
  'قرن',
  'قرون',
  'متر',
  'امتار',
  'مترا',
  'كم',
  'كيلومتر',
  'كيلومترات',
  'كيلومترا',
  'ميل',
  'اميال',
  'ميلا',
  'سم',
  'سنتيمتر',
  'سنتيمترا',
  'ملم',
  'كجم',
  'كيلو',
  'كيلوغرام',
  'كيلوجرام',
  'غرام',
  'غرامات',
  'جرام',
  'جرامات',
  'لتر',
  'لترات',
  'مل',
  'بايت',
  'كيلوبايت',
  'ميجابايت',
  'جيجابايت',
  'تيرابايت',
  'نقطه',
  'نقاط',
  'هدف',
  'اهداف',
  'هدفا',
  'بطوله',
  'بطولات',
  'لقب',
  'القاب',
  'انتصار',
  'انتصارات',
  'انتصارا',
  'فوز',
  'مباراه',
  'مباريات',
  'جوله',
  'جولات',
  'شوط',
  'اشواط',
  'درجه',
  'درجات',
  'مئويه',
  'سيلزيوس',
  'فهرنهايت',
  'كلفن',
  'بالميه',
  'بالمئه',
  'الميه',
  'المئه',
  'ميه',
  'ريال',
  'دولار',
  'يورو',
  'جنيه',
  'درهم',
  'دينار',
  'ه',
  'م',
  'هجري',
  'هجريه',
  'هجريا',
  'للهجره',
  'ميلادي',
  'ميلاديه',
  'ميلاديا',
  'رقم',
  'تقريبا',
  'نحو',
  'حوالي',
  'فقط',
  'متتالي',
  'متتاليا',
  'متتاليه',
  'توالي',
  'لكل',
  'في',
  'على',
  'الي',
  'من',
  'كل',
  'جميع',
  'المسابقات',
  'السنه',
  'سنه',
  'العام',
  'التاريخ',
  'العالم',
  'الارض',
  'الساعه',
  'الدقيقه',
  'الثانيه',
  'بعمق',
  'بطول',
  'بارتفاع',
  'بعمر',
  'بنسبه',
  'حجم',
  'مده',
  // English count/measurement/time units
  'player',
  'players',
  'person',
  'people',
  'member',
  'members',
  'team',
  'teams',
  'country',
  'countries',
  'state',
  'states',
  'piece',
  'pieces',
  'episode',
  'episodes',
  'minute',
  'minutes',
  'min',
  'mins',
  'second',
  'seconds',
  'sec',
  'secs',
  'hour',
  'hours',
  'hr',
  'hrs',
  'day',
  'days',
  'month',
  'months',
  'year',
  'years',
  'yr',
  'yrs',
  'century',
  'centuries',
  'meter',
  'meters',
  'metre',
  'metres',
  'km',
  'kilometer',
  'kilometers',
  'kilometre',
  'kilometres',
  'mile',
  'miles',
  'cm',
  'mm',
  'kg',
  'kilogram',
  'kilograms',
  'gram',
  'grams',
  'liter',
  'liters',
  'litre',
  'litres',
  'byte',
  'bytes',
  'point',
  'points',
  'goal',
  'goals',
  'title',
  'titles',
  'win',
  'wins',
  'round',
  'rounds',
  'degree',
  'degrees',
  'celsius',
  'fahrenheit',
  'kelvin',
  'percent',
  'percentage',
  'approx',
  'approximately',
  'about',
  'around',
  'only',
  'total',
  'per',
  'each',
  'in',
  'of',
  'the',
  'a',
  'an',
  'ce',
  'ad',
  'bc',
  'ah',
  'no',
  'number',
]);

const HARMLESS_EDGE_QUALIFIERS = new Set(['فقط', 'only']);

function stripHarmlessQualifiers(normalizedText: string): string {
  const tokens = normalizedText.split(' ').filter(Boolean);
  if (tokens.length <= 1) return normalizedText;
  const filtered = tokens.filter((t) => !HARMLESS_EDGE_QUALIFIERS.has(t));
  return filtered.length > 0 ? filtered.join(' ') : normalizedText;
}

function stripHonorificsAndTitles(normalizedText: string): string {
  let text = normalizedText;
  for (const phrase of HONORIFIC_PHRASES) {
    if (text.includes(phrase)) {
      text = text.replace(phrase, ' ').replace(/\s+/g, ' ').trim();
    }
  }
  const tokens = text.split(' ').filter(Boolean);
  while (tokens.length > 1 && HONORIFIC_PREFIX_TOKENS.has(tokens[0])) {
    tokens.shift();
  }
  return stripHarmlessQualifiers(tokens.join(' ').trim());
}

// ============================================================================
// BILINGUAL EQUIVALENCES, ABBREVIATIONS, SHORT FORMS & SYNONYMS
// Note: Groups are NOT merged transitively so homographs (like عمان = Oman/Amman)
// remain isolated per sense.
// ============================================================================

const EQUIVALENCE_GROUPS_RAW: string[][] = [
  // Arab & GCC Countries
  ['السعوديه', 'المملكه العربيه السعوديه', 'saudi arabia', 'saudi', 'ksa'],
  ['الامارات', 'الامارات العربيه المتحده', 'دوله الامارات', 'uae', 'united arab emirates'],
  ['الكويت', 'دوله الكويت', 'kuwait'],
  ['قطر', 'دوله قطر', 'qatar'],
  ['البحرين', 'مملكه البحرين', 'bahrain'],
  ['عمان', 'سلطنه عمان', 'oman'],
  ['عمان', 'amman'],
  ['مصر', 'جمهوريه مصر العربيه', 'egypt'],
  ['الاردن', 'المملكه الاردنيه الهاشميه', 'jordan'],
  ['فلسطين', 'دوله فلسطين', 'palestine'],
  ['العراق', 'جمهوريه العراق', 'iraq'],
  ['سوريا', 'الجمهوريه العربيه السوريه', 'syria'],
  ['لبنان', 'الجمهوريه اللبنانيه', 'lebanon'],
  ['اليمن', 'الجمهوريه اليمنيه', 'yemen'],
  ['المغرب', 'المملكه المغربيه', 'morocco'],
  ['الجزائر', 'algeria'],
  ['تونس', 'tunisia'],
  ['ليبيا', 'libya'],
  ['السودان', 'sudan'],
  ['موريتانيا', 'mauritania'],
  ['الصومال', 'somalia'],
  ['جيبوتي', 'djibouti'],
  ['جزر القمر', 'comoros'],

  // World Countries
  ['امريكا', 'الولايات المتحده', 'الولايات المتحده الامريكيه', 'usa', 'us', 'united states', 'united states of america', 'america'],
  ['بريطانيا', 'المملكه المتحده', 'uk', 'united kingdom', 'britain', 'great britain'],
  ['انجلترا', 'england'],
  ['فرنسا', 'france'],
  ['المانيا', 'germany'],
  ['اسبانيا', 'spain'],
  ['ايطاليا', 'italy'],
  ['البرتغال', 'portugal'],
  ['هولندا', 'netherlands', 'holland'],
  ['بلجيكا', 'belgium'],
  ['سويسرا', 'switzerland'],
  ['النمسا', 'austria'],
  ['السويد', 'sweden'],
  ['النرويج', 'norway'],
  ['الدنمارك', 'denmark'],
  ['فنلندا', 'finland'],
  ['روسيا', 'russia'],
  ['الاتحاد السوفيتي', 'ussr', 'soviet union'],
  ['اوكرانيا', 'ukraine'],
  ['بولندا', 'poland'],
  ['اليونان', 'greece'],
  ['تركيا', 'turkey', 'turkiye'],
  ['ايران', 'iran'],
  ['الهند', 'india'],
  ['باكستان', 'pakistan'],
  ['الصين', 'china'],
  ['اليابان', 'japan'],
  ['كوريا الجنوبيه', 'south korea'],
  ['كوريا الشماليه', 'north korea'],
  ['كندا', 'canada'],
  ['المكسيك', 'mexico'],
  ['البرازيل', 'brazil'],
  ['الارجنتين', 'argentina'],
  ['اوروغواي', 'uruguay'],
  ['كولومبيا', 'colombia'],
  ['تشيلي', 'chile'],
  ['استراليا', 'australia'],
  ['نيوزيلندا', 'new zealand'],
  ['جنوب افريقيا', 'south africa'],
  ['نيجيريا', 'nigeria'],
  ['السنغال', 'senegal'],
  ['كرواتيا', 'croatia'],
  ['كازاخستان', 'kazakhstan'],
  ['نيبال', 'nepal'],
  ['ليسوتو', 'lesotho'],
  ['ليختنشتاين', 'liechtenstein'],

  // Major Cities & Capitals
  ['الرياض', 'riyadh'],
  ['جده', 'jeddah', 'jiddah'],
  ['مكه', 'مكه المكرمه', 'makkah', 'mecca'],
  ['المدينه', 'المدينه المنوره', 'madinah', 'medina'],
  ['الدمام', 'dammam'],
  ['ابوظبي', 'ابو ظبي', 'abu dhabi'],
  ['دبي', 'dubai'],
  ['الدوحه', 'doha'],
  ['المنامه', 'manama'],
  ['مسقط', 'muscat'],
  ['القاهره', 'cairo'],
  ['الاسكندريه', 'alexandria'],
  ['دمشق', 'damascus'],
  ['بيروت', 'beirut'],
  ['بغداد', 'baghdad'],
  ['القدس', 'القدس الشريف', 'بيت المقدس', 'jerusalem'],
  ['الرباط', 'rabat'],
  ['الجزائر', 'algiers'],
  ['طرابلس', 'tripoli'],
  ['الخرطوم', 'khartoum'],
  ['لندن', 'london'],
  ['باريس', 'paris'],
  ['مدريد', 'madrid'],
  ['برشلونه', 'barcelona'],
  ['روما', 'rome'],
  ['ميلانو', 'milan'],
  ['برلين', 'berlin'],
  ['ميونخ', 'munich'],
  ['امستردام', 'amsterdam'],
  ['لشبونه', 'lisbon'],
  ['طوكيو', 'tokyo'],
  ['بكين', 'beijing'],
  ['سيول', 'سيؤول', 'seoul'],
  ['موسكو', 'moscow'],
  ['واشنطن', 'واشنطن دي سي', 'washington', 'washington dc'],
  ['نيويورك', 'new york', 'nyc'],
  ['اوتاوا', 'ottawa'],
  ['كانبرا', 'canberra'],
  ['برازيليا', 'brasilia'],
  ['بوينس ايرس', 'buenos aires'],
  ['سوكري', 'sucre'],
  ['اسطنبول', 'istanbul'],
  ['انقره', 'ankara'],

  // Continents, Oceans, Rivers, Mountains & Landmarks
  ['اسيا', 'قاره اسيا', 'asia'],
  ['افريقيا', 'قاره افريقيا', 'africa'],
  ['اوروبا', 'قاره اوروبا', 'europe'],
  ['امريكا الشماليه', 'north america'],
  ['امريكا الجنوبيه', 'south america'],
  ['استراليا', 'اوقيانوسيا', 'australia', 'oceania'],
  ['القاره القطبيه الجنوبيه', 'انتاركتيكا', 'antarctica'],
  ['المحيط الهادي', 'المحيط الهادئ', 'الهادئ', 'الهادي', 'pacific', 'pacific ocean'],
  ['المحيط الاطلسي', 'الاطلسي', 'atlantic', 'atlantic ocean'],
  ['المحيط الهندي', 'indian ocean'],
  ['البحر الاحمر', 'red sea'],
  ['البحر المتوسط', 'البحر الابيض المتوسط', 'mediterranean', 'mediterranean sea'],
  ['نهر النيل', 'النيل', 'nile', 'nile river'],
  ['نهر الامازون', 'الامازون', 'amazon', 'amazon river'],
  ['جبل ايفرست', 'ايفرست', 'افرست', 'everest', 'mount everest'],
  ['جبال الهيمالايا', 'الهيمالايا', 'himalayas'],
  ['برج ايفل', 'eiffel tower'],
  ['برج خليفه', 'burj khalifa'],
  ['تاج محل', 'taj mahal'],
  ['اهرامات الجيزه', 'الاهرامات', 'الهرم الاكبر', 'pyramids', 'giza pyramids'],

  // Football Stars, Clubs & Competitions
  ['ليونيل ميسي', 'ميسي', 'ليو ميسي', 'lionel messi', 'leo messi', 'messi'],
  ['كريستيانو رونالدو', 'كريستيانو', 'كرستيانو', 'الدون', 'cristiano ronaldo', 'cristiano', 'cr7'],
  ['كيليان مبابي', 'مبابي', 'kylian mbappe', 'mbappe'],
  ['نيمار', 'نيمار جونيور', 'neymar', 'neymar jr'],
  ['محمد صلاح', 'صلاح', 'mohamed salah', 'mo salah', 'salah'],
  ['كريم بنزيما', 'بنزيما', 'karim benzema', 'benzema'],
  ['لوكا مودريتش', 'مودريتش', 'luka modric', 'modric'],
  ['زين الدين زيدان', 'زيدان', 'zinedine zidane', 'zidane'],
  ['دييغو مارادونا', 'مارادونا', 'diego maradona', 'maradona'],
  ['بيليه', 'pele'],
  ['ايرلينغ هالاند', 'هالاند', 'erling haaland', 'haaland'],
  ['جود بيلينغهام', 'بيلينغهام', 'jude bellingham', 'bellingham'],
  ['فينيسيوس جونيور', 'فينيسيوس', 'فيني', 'vinicius junior', 'vinicius jr', 'vinicius', 'vini jr'],
  ['كيفن دي بروين', 'دي بروين', 'kevin de bruyne', 'de bruyne'],
  ['روبرت ليفاندوفسكي', 'ليفاندوفسكي', 'robert lewandowski', 'lewandowski'],
  ['سالم الدوسري', 'salem al dawsari', 'salem aldawsari'],
  ['ماجد عبدالله', 'ماجد عبد الله', 'majed abdullah'],
  ['سامي الجابر', 'sami al jaber'],
  ['ياسر القحطاني', 'yasser al qahtani'],
  ['ريال مدريد', 'الريال', 'الملكي', 'real madrid'],
  ['برشلونه', 'البارسا', 'fc barcelona', 'barcelona', 'barca'],
  ['مانشستر سيتي', 'السيتي', 'manchester city', 'man city'],
  ['مانشستر يونايتد', 'اليونايتد', 'manchester united', 'man united', 'man utd'],
  ['ليفربول', 'الريدز', 'liverpool'],
  ['ارسنال', 'الجانرز', 'arsenal'],
  ['تشيلسي', 'البلوز', 'chelsea'],
  ['بايرن ميونخ', 'البايرن', 'bayern munich', 'bayern'],
  ['باريس سان جيرمان', 'بي اس جي', 'paris saint germain', 'psg'],
  ['يوفنتوس', 'اليوفي', 'juventus', 'juve'],
  ['اي سي ميلان', 'ميلان', 'ac milan', 'milan'],
  ['انتر ميلان', 'الانتر', 'inter milan', 'inter'],
  ['الهلال', 'نادي الهلال', 'الزعيم', 'al hilal', 'alhilal'],
  ['النصر', 'نادي النصر', 'العالمي', 'al nassr', 'alnassr'],
  ['الاتحاد', 'نادي الاتحاد', 'العميد', 'al ittihad', 'alittihad'],
  ['الاهلي', 'نادي الاهلي', 'al ahly', 'al ahli'],
  ['كاس العالم', 'المونديال', 'world cup', 'fifa world cup'],
  ['دوري ابطال اوروبا', 'الشامبيونز ليغ', 'champions league', 'ucl'],
  ['الدوري الانجليزي', 'البريميرليغ', 'premier league', 'epl'],
  ['الدوري الاسباني', 'الليغا', 'la liga', 'laliga'],
  ['الدوري السعودي', 'دوري روشن', 'roshn saudi league', 'saudi pro league'],
  ['الكره الذهبيه', 'البالون دور', 'ballon dor', 'golden ball'],
  ['فورمولا 1', 'فورملا 1', 'فورمولا ون', 'فورملا ون', 'formula 1', 'formula one', 'f1'],
  ['يو اف سي', 'ufc'],
  ['ان بي اي', 'nba'],

  // Tech, Science, Chemistry & Currencies
  ['وحده المعالجه المركزيه', 'المعالج', 'cpu', 'central processing unit'],
  ['ذاكره الوصول العشوائي', 'الرام', 'ram', 'random access memory'],
  ['الذكاء الاصطناعي', 'ai', 'artificial intelligence'],
  ['عنوان البروتوكول', 'ip', 'ip address'],
  ['لغه ترميز النص التشعبي', 'html'],
  ['قواعد البيانات', 'sql'],
  ['مايكروسوفت', 'microsoft'],
  ['جوجل', 'غوغل', 'google'],
  ['ابل', 'apple'],
  ['امازون', 'amazon'],
  ['ميتا', 'فيسبوك', 'meta', 'facebook'],
  ['يوتيوب', 'youtube'],
  ['واتساب', 'واتس اب', 'whatsapp'],
  ['انستغرام', 'انستقرام', 'instagram'],
  ['تيك توك', 'tiktok'],
  ['اكس', 'تويتر', 'x', 'twitter'],
  ['تليغرام', 'تلقرام', 'تلغرام', 'telegram'],
  ['سناب شات', 'snapchat'],
  ['الذهب', 'ذهب', 'gold', 'au'],
  ['الفضه', 'فضه', 'silver', 'ag'],
  ['الحديد', 'حديد', 'iron', 'fe'],
  ['الاكسجين', 'اكسجين', 'oxygen', 'o2'],
  ['الهيدروجين', 'هيدروجين', 'hydrogen', 'h2'],
  ['النيتروجين', 'نيتروجين', 'nitrogen', 'n2'],
  ['الكربون', 'كربون', 'carbon'],
  ['ثاني اكسيد الكربون', 'co2', 'carbon dioxide'],
  ['الماء', 'ماء', 'مياه', 'h2o', 'water'],
  ['ملح الطعام', 'كلوريد الصوديوم', 'nacl', 'sodium chloride', 'salt'],
  ['الشمس', 'sun'],
  ['القمر', 'moon'],
  ['الارض', 'كوكب الارض', 'earth'],
  ['المريخ', 'كوكب المريخ', 'mars'],
  ['المشتري', 'كوكب المشتري', 'jupiter'],
  ['زحل', 'كوكب زحل', 'saturn'],
  ['عطارد', 'كوكب عطارد', 'mercury'],
  ['الزهره', 'كوكب الزهره', 'venus'],
  ['اورانوس', 'كوكب اورانوس', 'uranus'],
  ['نبتون', 'كوكب نبتون', 'neptune'],
  ['بلوتو', 'pluto'],
  ['ناسا', 'nasa'],
  ['الريال السعودي', 'ريال سعودي', 'ريال', 'sar', 'saudi riyal'],
  ['الدولار الامريكي', 'دولار امريكي', 'دولار', 'usd', 'dollar'],
  ['اليورو', 'يورو', 'eur', 'euro'],
  ['الجنيه الاسترليني', 'الاسترليني', 'gbp', 'pound sterling'],
  ['الدرهم الاماراتي', 'درهم اماراتي', 'درهم', 'aed'],
  ['الدينار الكويتي', 'دينار كويتي', 'دينار', 'kwd'],
  ['الين الياباني', 'ين ياباني', 'ين', 'jpy', 'yen'],
  ['اليوان الصيني', 'الرنمينبي', 'يوان', 'rmb', 'cny', 'yuan', 'renminbi'],

  // Games & Anime
  ['ماينكرافت', 'ماين كرافت', 'minecraft'],
  ['فورتنايت', 'fortnite'],
  ['روكيت ليغ', 'روكيت ليق', 'rocket league'],
  ['ريد ديد', 'ريد ديد ريدمبشن', 'red dead redemption', 'red dead', 'rdr2'],
  ['الدن رينغ', 'الدن رينق', 'elden ring'],
  ['ريزدنت ايفل', 'رزدنت ايفل', 'resident evil'],
  ['ميتل قير', 'ميتال جير', 'metal gear', 'mgs'],
  ['جي تي اي', 'قراند', 'gta', 'grand theft auto'],
  ['كول اوف ديوتي', 'كود', 'call of duty', 'cod'],
  ['ناروتو', 'ناروتو اوزوماكي', 'naruto', 'naruto uzumaki'],
  ['ون بيس', 'one piece'],
  ['لوفي', 'مونكي دي لوفي', 'luffy', 'monkey d luffy'],
  ['هنتر اكس هنتر', 'القناص', 'hunter x hunter', 'hxh'],
  ['هجوم العمالقه', 'attack on titan', 'aot', 'shingeki no kyojin'],
  ['مذكره الموت', 'ديث نوت', 'death note'],
  ['المحقق كونان', 'كونان', 'detective conan', 'conan'],
  ['دراغون بول', 'dragon ball'],
  ['غوكو', 'سون غوكو', 'goku', 'son goku'],
  ['بليتش', 'bleach'],
  ['جوجوتسو كايسن', 'jujutsu kaisen', 'jjk'],
  ['قاتل الشياطين', 'ديمون سلاير', 'demon slayer', 'kimetsu no yaiba'],

  // Islamic, History & Science Figures
  ['القران الكريم', 'القران', 'quran', 'holy quran'],
  ['ابو بكر الصديق', 'ابو بكر', 'الصديق'],
  ['عمر بن الخطاب', 'الفاروق'],
  ['عثمان بن عفان', 'ذو النورين'],
  ['علي بن ابي طالب', 'الامام علي'],
  ['خالد بن الوليد', 'سيف الله المسلول'],
  ['صلاح الدين الايوبي', 'صلاح الدين'],
  ['ابو عبيده عامر بن الجراح', 'ابو عبيده', 'امين الامه'],
  ['ابو الطيب المتنبي', 'المتنبي'],
  ['البرت اينشتاين', 'اينشتاين', 'albert einstein', 'einstein'],
  ['اسحاق نيوتن', 'نيوتن', 'isaac newton', 'newton'],
  ['توماس اديسون', 'اديسون', 'thomas edison', 'edison'],
  ['نيكولا تسلا', 'تسلا', 'nikola tesla', 'tesla'],
  ['ليوناردو دافنشي', 'دافنشي', 'leonardo da vinci', 'da vinci'],
  ['ويليام شكسبير', 'شكسبير', 'william shakespeare', 'shakespeare'],
  ['محمد علي كلاي', 'محمد علي', 'muhammad ali'],
  ['مايك تايسون', 'تايسون', 'mike tyson', 'tyson'],
  ['روجر فيدرر', 'فيدرر', 'roger federer', 'federer'],
  ['رافائيل نادال', 'نادال', 'rafael nadal', 'nadal'],
  ['نوفاك دجوكوفيتش', 'دجوكوفيتش', 'novak djokovic', 'djokovic'],
  ['حبيب نورمحمدوف', 'حبيب', 'khabib nurmagomedov', 'khabib'],
];

const EQUIVALENCE_GROUP_MAP = new Map<string, number[]>();

EQUIVALENCE_GROUPS_RAW.forEach((group, groupIdx) => {
  for (const rawTerm of group) {
    const norm = normalizeAnswerText(rawTerm);
    const noAl = stripDefiniteArticle(norm);
    const keys = [norm, noAl, noAl.replace(/\s+/g, '')].filter(Boolean);
    for (const k of keys) {
      const existing = EQUIVALENCE_GROUP_MAP.get(k);
      if (existing) {
        if (!existing.includes(groupIdx)) existing.push(groupIdx);
      } else {
        EQUIVALENCE_GROUP_MAP.set(k, [groupIdx]);
      }
    }
  }
});

function shareEquivalenceGroup(aNorm: string, bNorm: string): boolean {
  const aNoAl = stripDefiniteArticle(aNorm);
  const bNoAl = stripDefiniteArticle(bNorm);
  const aKeys = [aNorm, aNoAl, aNoAl.replace(/\s+/g, '')].filter(Boolean);
  const bKeys = [bNorm, bNoAl, bNoAl.replace(/\s+/g, '')].filter(Boolean);

  const aGroups = new Set<number>();
  for (const k of aKeys) {
    for (const gid of EQUIVALENCE_GROUP_MAP.get(k) || []) {
      aGroups.add(gid);
    }
  }
  if (aGroups.size === 0) return false;

  for (const k of bKeys) {
    for (const gid of EQUIVALENCE_GROUP_MAP.get(k) || []) {
      if (aGroups.has(gid)) return true;
    }
  }
  return false;
}

function getEquivalenceGroupSet(norm: string): Set<number> {
  const noAl = stripDefiniteArticle(norm);
  const out = new Set<number>();
  for (const k of [norm, noAl, noAl.replace(/\s+/g, '')].filter(Boolean)) {
    for (const gid of EQUIVALENCE_GROUP_MAP.get(k) || []) {
      out.add(gid);
    }
  }
  return out;
}

function getNormalizedTermsInSharedGroups(norm: string): string[] {
  const gids = getEquivalenceGroupSet(norm);
  if (gids.size === 0) return [];
  const terms: string[] = [];
  for (const gid of gids) {
    for (const raw of EQUIVALENCE_GROUPS_RAW[gid] || []) {
      terms.push(normalizeAnswerText(raw));
    }
  }
  return terms;
}

// ============================================================================
// CONTROLLED CROSS-SCRIPT PHONETIC TRANSLITERATION (Arabic <-> Latin)
// ============================================================================

function hasArabicScript(s: string): boolean {
  return /[\u0600-\u06FF]/.test(s);
}

function hasLatinScript(s: string): boolean {
  return /[a-z]/i.test(s);
}

function latinWordPhoneticSkeleton(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';
  w = w
    .replace(/ph/g, 'f')
    .replace(/kh/g, 'kh')
    .replace(/gh/g, 'g')
    .replace(/sh/g, 'sh')
    .replace(/ch/g, 'sh')
    .replace(/th/g, 'th')
    .replace(/qu/g, 'k')
    .replace(/ck/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/v/g, 'f')
    .replace(/p/g, 'b')
    .replace(/z/g, 'z')
    .replace(/q/g, 'k')
    .replace(/oo|ou|u|w/g, 'w')
    .replace(/ee|ea|ie|ei|i|y/g, 'y');

  // Keep initial vowel marker as 'a' if word starts with a/e/o
  const lead = /^[aeo]/.test(w) ? 'a' : '';
  let body = w.replace(/[aeo]/g, '');
  if (lead && !body.startsWith('a')) {
    body = lead + body;
  }
  // Collapse consecutive identical consonants (except multi-char placeholders)
  body = body.replace(/(.)\1+/g, '$1');
  return body;
}

function arabicWordPhoneticSkeleton(word: string): string {
  const clean = stripLeadingAlToken(word).replace(/[^\u0600-\u06FF]/g, '');
  if (!clean) return '';
  const map: Record<string, string> = {
    ا: '',
    ب: 'b',
    ت: 't',
    ث: 'th',
    ج: 'g',
    ح: 'h',
    خ: 'kh',
    د: 'd',
    ذ: 'z',
    ر: 'r',
    ز: 'z',
    س: 's',
    ش: 'sh',
    ص: 's',
    ض: 'd',
    ط: 't',
    ظ: 'z',
    ع: 'a',
    غ: 'g',
    ف: 'f',
    ق: 'k',
    ك: 'k',
    ل: 'l',
    م: 'm',
    ن: 'n',
    ه: 'h',
    و: 'w',
    ي: 'y',
  };
  let out = clean.startsWith('ا') ? 'a' : '';
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (i === 0 && ch === 'ا') continue;
    out += map[ch] ?? '';
  }
  out = out.replace(/(.)\1+/g, '$1');
  return out;
}

function phoneticTokensMatchCrossScript(
  tokA: string,
  tokB: string,
  isMultiWordContext = false
): boolean {
  const aAr = hasArabicScript(tokA);
  const bAr = hasArabicScript(tokB);
  const aLat = hasLatinScript(tokA);
  const bLat = hasLatinScript(tokB);

  // Strictly cross-script only (one Arabic, one Latin)
  if (!((aAr && bLat) || (aLat && bAr))) return false;

  const skelA = aAr ? arabicWordPhoneticSkeleton(tokA) : latinWordPhoneticSkeleton(tokA);
  const skelB = bAr ? arabicWordPhoneticSkeleton(tokB) : latinWordPhoneticSkeleton(tokB);

  if (skelA.length < 3 || skelB.length < 3) return false;
  if (skelA === skelB) return true;

  // Normalize g/j interchangeability (e.g. Google/جوجل, George/جورج) & trailing y/w vowels
  const relax = (s: string) => s.replace(/j/g, 'g').replace(/[yw]$/g, '');
  const rA = relax(skelA);
  const rB = relax(skelB);
  if (rA.length >= 4 && rA === rB) return true;

  // Strip internal vowel-glides (w/y) after leading char for Arabic و/ي <-> Latin o/u/i/e differences
  // e.g. فورمان (fwrmn) <-> foreman (frmn), جورج (gwrg) <-> george (grg)
  const core = (s: string) =>
    (s[0] || '') + s.slice(1).replace(/[wy]/g, '').replace(/j/g, 'g');
  const cA = core(rA);
  const cB = core(rB);
  const minCore = isMultiWordContext ? 3 : 4;
  if (cA.length >= minCore && cA === cB) return true;

  return false;
}

// ============================================================================
// ENTITY SHORT-FORM & GUARDRAIL ENGINE
// ============================================================================

const GENERIC_NON_DISTINCTIVE_TOKENS = new Set([
  // Connectors & particles
  'في', 'من', 'الي', 'على', 'عن', 'مع', 'بين', 'عند', 'ضد', 'نحو', 'بن', 'ابن',
  'ابو', 'ابي', 'ام', 'ال', 'و', 'او', 'ثم', 'كل', 'لكل', 'ذي', 'ذو', 'الذي', 'التي',
  'the', 'of', 'and', 'in', 'on', 'at', 'to', 'for', 'by', 'with', 'from', 'as', 'vs',
  'al', 'el', 'bin', 'ibn', 'abu', 'jr', 'junior', 'sr', 'ii', 'iii',
  // Generic nouns / category prefixes
  'سوره', 'ايه', 'حديث', 'غزوه', 'معركه', 'حرب', 'فتح', 'نادي', 'منتخب', 'فريق',
  'كاس', 'دوري', 'بطوله', 'جائزه', 'نهر', 'جبل', 'جبال', 'بحر', 'محيط', 'خليج',
  'مضيق', 'قناه', 'جزيره', 'جزر', 'شبه', 'مدينه', 'عاصمه', 'دوله', 'مملكه', 'جمهوريه',
  'سلطنه', 'اماره', 'ولايه', 'قاره', 'كتاب', 'معجم', 'ديوان', 'مسجد', 'جامع', 'قصر',
  'برج', 'ملعب', 'استاد', 'بئر', 'ركله', 'حركه', 'ضربه', 'عمليه', 'نظريه', 'قانون',
  'عنصر', 'معدن', 'لغه', 'عائله', 'عظمه', 'ملك', 'رئيس', 'وزير', 'امير', 'سلطان',
  'خليفه', 'شيخ', 'امام', 'قائد', 'دكتور', 'استاذ', 'شاعر', 'فنان', 'لاعب', 'مدرب',
  'صحابي', 'نبي', 'رسول', 'كوكب', 'نجم', 'مجره', 'لون', 'اتجاه', 'رقم', 'شخص',
  'عالم', 'عام', 'سنه', 'يوم', 'شهر', 'فصل', 'باب', 'نصف', 'ربع',
  'امين', 'سفير', 'مدير', 'مؤسس', 'وزاره', 'منظمه', 'هيئه', 'مخرج', 'بطل', 'مؤلف', 'مخترع', 'مكتشف',
  'cup', 'league', 'club', 'team', 'river', 'sea', 'ocean', 'mountain', 'mount',
  'city', 'country', 'state', 'republic', 'kingdom', 'king', 'queen', 'prince',
  'book', 'battle', 'war', 'operation', 'tower', 'stadium', 'pyramid', 'championship',
  'world', 'united', 'arab', 'south', 'north', 'east', 'west', 'new', 'old', 'great',
  'big', 'first', 'second', 'third', 'game', 'play', 'part',
  // Common first names (never accepted standalone without surname/full name)
  'محمد', 'احمد', 'علي', 'عمر', 'عثمان', 'خالد', 'عبدالله', 'عبدالرحمن', 'عبدالعزيز',
  'عبدالملك', 'سلمان', 'فهد', 'سعد', 'فيصل', 'يوسف', 'ابراهيم', 'موسي', 'عيسي',
  'حسن', 'حسين', 'طارق', 'سالم', 'ياسر', 'كريم', 'ماجد', 'سامي', 'بندر', 'تركي',
  'جون', 'مايك', 'مايكل', 'جورج', 'ديفيد', 'كريس', 'روبرت', 'جيمس', 'ويليام',
  'توماس', 'ريتشارد', 'مارك', 'دانيال', 'بول', 'بيتر', 'كيفن', 'فيل', 'جو', 'ليو',
  'ايدين', 'رود', 'بروك', 'دانا',
  'john', 'mike', 'michael', 'george', 'david', 'chris', 'robert', 'james', 'william',
  'thomas', 'richard', 'mark', 'daniel', 'paul', 'peter', 'kevin', 'phil', 'joe',
  'leo', 'eden', 'mohamed', 'muhammad', 'ahmed', 'ali', 'omar',
]);

const ARABIC_PATRONYMIC_JOINERS = new Set(['بن', 'ابن']);

const NON_DUAL_AN_IN_WORDS = new Set([
  'اليابان', 'عمان', 'لبنان', 'السودان', 'فلسطين', 'الصين', 'البحرين', 'الاردن', 'ايران',
  'باكستان', 'قران', 'القران', 'رمضان', 'شعبان', 'عثمان', 'سليمان', 'سلطان', 'انسان',
  'حيوان', 'بركان', 'مكان', 'زمان', 'ميزان', 'ميدان', 'عنوان', 'ايمان', 'امان', 'بيان',
  'الوان', 'اركان', 'اسنان', 'اوطان', 'ابدان', 'جدران', 'بلدان', 'حيتان', 'شبان', 'فرسان',
  'جيران', 'نيران', 'اخوان', 'بستان', 'فستان', 'برلين', 'لندن', 'واشنطن', 'نيوتن', 'داروين',
  'اينشتاين', 'بنسلين', 'اكسجين', 'هيدروجين', 'نيتروجين', 'كربون', 'شيطان', 'شريان',
]);

function arabicConsonantSkeleton(word: string): string {
  return stripLeadingAlToken(word)
    .replace(/[^\u0600-\u06FF]/g, '')
    .replace(/[اوي]/g, '');
}

function getArabicDualSingularStems(rawWord: string): string[] {
  const w = stripLeadingAlToken(rawWord);
  if (!/^[\u0600-\u06FF]{4,}$/.test(w)) return [];
  if (NON_DUAL_AN_IN_WORDS.has(w) || NON_DUAL_AN_IN_WORDS.has(rawWord)) return [];
  if (w.endsWith('تين') || w.endsWith('تان')) {
    if (w.length < 5) return [];
    const base = w.slice(0, -3);
    if (base.length < 2) return [];
    return [base, `${base}ه`, `${base}ت`];
  }
  if (w.endsWith('ان') || w.endsWith('ين')) {
    if (w.length < 4) return [];
    const base = w.slice(0, -2);
    if (base.length < 3) return [];
    return [base];
  }
  return [];
}

function shareArabicLexicalStem(aRaw: string, bRaw: string): boolean {
  const a = stripLeadingAlToken(aRaw);
  const b = stripLeadingAlToken(bRaw);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a))) {
    return true;
  }
  const aSkel = arabicConsonantSkeleton(a);
  const bSkel = arabicConsonantSkeleton(b);
  if (aSkel.length >= 3 && bSkel.length >= 3) {
    if (aSkel === bSkel || aSkel.startsWith(bSkel) || bSkel.startsWith(aSkel)) {
      return true;
    }
  }
  return false;
}

function extractArabicDualStemBase(rawWord: string): { kind: 'fem_dual' | 'masc_dual'; stem: string } | null {
  const w = stripLeadingAlToken(rawWord);
  if (!/^[\u0600-\u06FF]{4,}$/.test(w)) return null;
  if (NON_DUAL_AN_IN_WORDS.has(w) || NON_DUAL_AN_IN_WORDS.has(rawWord)) return null;
  if ((w.endsWith('تان') || w.endsWith('تين')) && w.length >= 5) {
    return { kind: 'fem_dual', stem: w.slice(0, -3) };
  }
  if ((w.endsWith('ان') || w.endsWith('ين')) && w.length >= 5) {
    return { kind: 'masc_dual', stem: w.slice(0, -2) };
  }
  return null;
}

function arabicTokensGrammaticallyEquivalent(tokA: string, tokB: string): boolean {
  const a = stripLeadingAlToken(tokA);
  const b = stripLeadingAlToken(tokB);
  if (!a || !b || !/^[\u0600-\u06FF]+$/.test(a) || !/^[\u0600-\u06FF]+$/.test(b)) {
    return false;
  }
  if (a === b) return true;

  // Dual nominative (-ان) <-> accusative/genitive (-ين)
  const dualA = extractArabicDualStemBase(a);
  const dualB = extractArabicDualStemBase(b);
  if (dualA && dualB && dualA.kind === dualB.kind && dualA.stem === dualB.stem) {
    return true;
  }

  // Sound masculine plural (-ون <-> -ين) when not Arabic number words
  if (
    !isArabicNumberToken(a) &&
    !isArabicNumberToken(b) &&
    a.length >= 5 &&
    b.length >= 5 &&
    ((a.endsWith('ون') && b.endsWith('ين')) || (a.endsWith('ين') && b.endsWith('ون')))
  ) {
    if (a.slice(0, -2) === b.slice(0, -2)) return true;
  }

  // Sound feminine singular (-ه) <-> plural (-ات)
  if (a.endsWith('ه') && b.endsWith('ات') && a.length >= 4 && b.length >= 5) {
    if (a.slice(0, -1) === b.slice(0, -2)) return true;
  }
  if (b.endsWith('ه') && a.endsWith('ات') && b.length >= 4 && a.length >= 5) {
    if (b.slice(0, -1) === a.slice(0, -2)) return true;
  }

  return false;
}

function hasCountQuestionCue(questionNorm: string): boolean {
  if (!questionNorm) return false;
  return /(?:^|\s)(?:كم|عدد|تعداد|how many)(?:\s|$)/.test(questionNorm);
}

function questionSharesCountUnitStems(
  questionNorm: string,
  unitTokens: string[]
): boolean {
  if (!hasCountQuestionCue(questionNorm) || unitTokens.length === 0) return false;
  const qTokens = questionNorm
    .split(' ')
    .map(stripLeadingAlToken)
    .filter((t) => t.length >= 3);
  if (qTokens.length === 0) return false;
  return unitTokens.every((uTok) => {
    const uClean = stripLeadingAlToken(uTok);
    if (NUMERIC_UNIT_FILLERS.has(uClean)) return true;
    return qTokens.some((qt) => shareArabicLexicalStem(uClean, qt));
  });
}

function isContextualDualTwoMatch(params: {
  dualPhraseClean: string;
  questionText?: string;
}): boolean {
  const qNorm = normalizeAnswerText(params.questionText || '');
  if (!hasCountQuestionCue(qNorm)) return false;

  const phraseTokens = params.dualPhraseClean
    .split(' ')
    .map(stripLeadingAlToken)
    .filter((t) => t && t !== 'و');
  if (phraseTokens.length === 0 || phraseTokens.length > 3) return false;

  const head = phraseTokens[0];
  const dualStems = getArabicDualSingularStems(head);
  if (dualStems.length === 0) return false;

  const qTokens = qNorm
    .split(' ')
    .map(stripLeadingAlToken)
    .filter((t) => t.length >= 3);

  const headMatchesQuestion = dualStems.some((stem) =>
    qTokens.some((qt) => shareArabicLexicalStem(stem, qt))
  );
  if (!headMatchesQuestion) return false;

  // If the dual phrase includes adjective modifiers (e.g. "بطاقتان صفراوان"),
  // require each modifier to either stem-match the question or also be dual-inflected and matching question context.
  for (let i = 1; i < phraseTokens.length; i++) {
    const modTok = phraseTokens[i];
    const modStems = getArabicDualSingularStems(modTok);
    const modCandidates = modStems.length > 0 ? modStems : [modTok];
    const modInQuestion = modCandidates.some((ms) =>
      qTokens.some((qt) => shareArabicLexicalStem(ms, qt))
    );
    if (!modInQuestion) {
      return false;
    }
  }

  return true;
}

function tokensMatch(tokSub: string, tokCand: string): boolean {
  const s = stripLeadingAlToken(tokSub);
  const c = stripLeadingAlToken(tokCand);
  if (!s || !c) return false;
  if (s === c) return true;
  if (arabicTokensGrammaticallyEquivalent(tokSub, tokCand)) return true;
  if (shareEquivalenceGroup(tokSub, tokCand)) return true;
  if (phoneticTokensMatchCrossScript(tokSub, tokCand)) return true;
  return false;
}

function isSafeEntityShortFormMatch(
  submittedTokensRaw: string[],
  candidateTokensRaw: string[]
): boolean {
  const subMeaningful = submittedTokensRaw
    .map(stripLeadingAlToken)
    .filter((t) => t && t !== 'the' && t !== 'a' && t !== 'an' && t !== 'و');
  const candMeaningful = candidateTokensRaw
    .map(stripLeadingAlToken)
    .filter((t) => t && t !== 'the' && t !== 'a' && t !== 'an' && t !== 'و');

  if (subMeaningful.length === 0 || candMeaningful.length <= 1) return false;
  if (subMeaningful.length > candMeaningful.length) return false;

  // Check if candidate uses Arabic patronymic "X بن Y" / "X ابن Y"
  const patronymicIdx = candMeaningful.findIndex((t) => ARABIC_PATRONYMIC_JOINERS.has(t));

  // Single-token submission against multi-token entity
  if (subMeaningful.length === 1) {
    const single = subMeaningful[0];
    if (single.length < 4) return false;
    if (GENERIC_NON_DISTINCTIVE_TOKENS.has(single)) return false;

    // Never accept father's name after "بن/ابن" alone (e.g. "عبد الملك" for "الوليد بن عبد الملك", "جبل" for "معاذ بن جبل")
    if (patronymicIdx >= 0) {
      return false;
    }

    const nonGenericCandIndices: number[] = [];
    candMeaningful.forEach((t, idx) => {
      if (!GENERIC_NON_DISTINCTIVE_TOKENS.has(t)) {
        nonGenericCandIndices.push(idx);
      }
    });
    if (nonGenericCandIndices.length === 0) return false;

    const lastNonGenericIdx = nonGenericCandIndices[nonGenericCandIndices.length - 1];
    const firstIdx = 0;

    // Accept surname / last meaningful token (e.g. "Messi" in "Lionel Messi", "المتنبي" in "أبو الطيب المتنبي")
    const lastToken = candMeaningful[lastNonGenericIdx];
    if (
      tokensMatch(single, lastToken) ||
      (single.length >= 5 && isSafeFuzzyMatch(single, lastToken, single, lastToken))
    ) {
      return true;
    }

    // Accept distinctive first token ONLY when candidate is a 2-3 word proper name & first token is >= 4 chars & non-generic
    // (e.g. "ناروتو" in "ناروتو أوزوماكي", "حبيب" in "حبيب نورمحمدوف", "كونور" in "كونور ماكغريغور")
    const firstToken = candMeaningful[firstIdx];
    if (
      candMeaningful.length <= 3 &&
      !GENERIC_NON_DISTINCTIVE_TOKENS.has(firstToken) &&
      firstToken.length >= 4 &&
      (tokensMatch(single, firstToken) ||
        (single.length >= 5 && isSafeFuzzyMatch(single, firstToken, single, firstToken)))
    ) {
      return true;
    }

    return false;
  }

  // Multi-token submission (>= 2 tokens): every token in submitted must match a token in candidate
  const matchedIndices: number[] = [];
  const usedCand = new Set<number>();

  for (const sTok of subMeaningful) {
    let foundIdx = -1;
    for (let j = 0; j < candMeaningful.length; j++) {
      if (!usedCand.has(j) && tokensMatch(sTok, candMeaningful[j])) {
        foundIdx = j;
        break;
      }
    }
    if (foundIdx === -1) {
      return false;
    }
    usedCand.add(foundIdx);
    matchedIndices.push(foundIdx);
  }

  // If candidate has "X بن Y", ensure primary subject before "بن" was NOT completely skipped
  if (patronymicIdx > 0) {
    const matchedBeforePatronymic = matchedIndices.some((idx) => idx < patronymicIdx);
    if (!matchedBeforePatronymic) {
      return false;
    }
  }

  // Ensure at least one matched token is distinctive (non-generic)
  const hasDistinctiveMatch = matchedIndices.some(
    (idx) => !GENERIC_NON_DISTINCTIVE_TOKENS.has(candMeaningful[idx])
  );
  if (!hasDistinctiveMatch) return false;

  return true;
}

// ============================================================================
// FUZZY TYPO MATCHING (with strict false-positive guardrails)
// ============================================================================

function damerauLevenshtein(a: string, b: string): number {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;

  const dp: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  for (let i = 0; i <= n; i++) dp[i][0] = i;
  for (let j = 0; j <= m; j++) dp[0][j] = j;

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
    }
  }
  return dp[n][m];
}

function isSafeFuzzyMatch(
  submittedNorm: string,
  candidateNorm: string,
  submittedCompact: string,
  candidateCompact: string
): boolean {
  if (!submittedCompact || !candidateCompact) return false;
  if (hasArabicScript(submittedCompact) !== hasArabicScript(candidateCompact)) {
    return false;
  }

  // Block fuzzy matching between two known distinct entities from different equivalence groups
  const subGroups = getEquivalenceGroupSet(submittedNorm);
  const candGroups = getEquivalenceGroupSet(candidateNorm);
  if (subGroups.size > 0 && candGroups.size > 0) {
    let overlaps = false;
    for (const g of subGroups) {
      if (candGroups.has(g)) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) return false;
  }

  const maxLen = Math.max(submittedCompact.length, candidateCompact.length);
  const lenDiff = Math.abs(submittedCompact.length - candidateCompact.length);
  const maxEdits = maxLen >= 11 ? 2 : maxLen >= 5 ? 1 : 0;
  if (maxEdits === 0 || lenDiff > maxEdits) return false;

  // Guard short words (<= 7 chars): block single-char substitution on the VERY FIRST character
  // (prevents e.g. كوريا vs سوريا, صالح vs فالح, بايرن vs تايرن), unless transposed or length 6+ insertion/deletion
  if (maxLen <= 7 && submittedCompact[0] !== candidateCompact[0]) {
    const isStartTransposition =
      submittedCompact.length >= 2 &&
      candidateCompact.length >= 2 &&
      submittedCompact[0] === candidateCompact[1] &&
      submittedCompact[1] === candidateCompact[0];
    const isLeadingVowelInsertion =
      lenDiff === 1 &&
      (submittedCompact.slice(1) === candidateCompact ||
        candidateCompact.slice(1) === submittedCompact);
    if (!isStartTransposition && !isLeadingVowelInsertion) {
      return false;
    }
  }

  const dist = damerauLevenshtein(submittedCompact, candidateCompact);
  return dist <= maxEdits;
}

// ============================================================================
// CANDIDATE EXTRACTION
// ============================================================================

export function extractAcceptedAnswerCandidates(
  correctAnswer: string,
  acceptedAnswers?: string[]
): string[] {
  const rawList: string[] = [];
  if (typeof correctAnswer === 'string' && correctAnswer.trim()) {
    rawList.push(correctAnswer.trim());
  }
  if (Array.isArray(acceptedAnswers)) {
    for (const alt of acceptedAnswers) {
      if (typeof alt === 'string' && alt.trim()) {
        rawList.push(alt.trim());
      }
    }
  }

  const expanded = new Set<string>();

  const addCandidate = (value: string) => {
    const cleaned = value.replace(/^(?:أو|او|or|مثل)\s+/i, '').trim();
    if (cleaned.length >= 1) {
      expanded.add(cleaned);
    }
  };

  for (const raw of rawList) {
    addCandidate(raw);

    // Extract text outside parentheses: e.g. "تسلا (Tesla)" -> "تسلا"
    const outsideParens = raw.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    if (outsideParens && outsideParens !== raw) {
      addCandidate(outsideParens);
    }

    // Extract text inside parentheses: e.g. "تسلا (Tesla)" -> "Tesla"
    const parenMatches = raw.match(/\(([^)]+)\)/g);
    if (parenMatches) {
      for (const m of parenMatches) {
        const inner = m.slice(1, -1).trim();
        if (inner) {
          addCandidate(inner);
        }
      }
    }
  }

  // Split explicit slash / "أو" / "or" / pipe / spaced-dash alternatives on all collected items
  const snapshot = Array.from(expanded);
  for (const item of snapshot) {
    const parts = item
      .split(/\s*[/|]\s*|\s+-\s+|\s+(?:أو|او|or)\s+/i)
      .map((p) => p.trim())
      .filter((p) => p.length >= 2);
    if (parts.length > 1) {
      for (const part of parts) {
        addCandidate(part);
      }
    }
  }

  // Add cleaned core variants (honorifics stripped, safe trailing descriptive/location tail stripped)
  const coreSnapshot = Array.from(expanded);
  for (const item of coreSnapshot) {
    const norm = normalizeAnswerText(item);
    const noHon = stripHonorificsAndTitles(norm);
    if (noHon && noHon !== norm) {
      expanded.add(noHon);
    }

    // Strip descriptive trailing location/attribution phrase only when >= 2 meaningful words precede it
    // e.g. "جبل فرواع في عسير" -> "جبل فرواع", "عظمة الركاب في الأذن الوسطى" -> "عظمة الركاب",
    // "كتاب العين للخليل بن أحمد الفراهيدي" -> "كتاب العين", "الركبة الطائرة في 5 ثوان" -> "الركبة الطائرة"
    const tailSplit = noHon.match(/^(.+?)\s+(?:في|عند|بعمق|بارتفاع|بطول)\s+.+$/);
    if (tailSplit?.[1]) {
      const prefix = tailSplit[1].trim();
      const prefixWords = prefix.split(' ').filter((w) => !GENERIC_NON_DISTINCTIVE_TOKENS.has(stripLeadingAlToken(w)));
      if (prefix.split(' ').length >= 2 && prefixWords.length >= 1) {
        expanded.add(prefix);
      }
    }

    const authorSplit = noHon.match(
      /^((?:كتاب|معجم|ديوان|قصيده|روايه|مسرحيه|موسوعه)\s+.+?)\s+لل[\u0600-\u06FF]{2,}(?:\s+.+)?$/
    );
    if (authorSplit?.[1]) {
      const prefix = authorSplit[1].trim();
      const prefixWords = prefix.split(' ').filter((w) => !GENERIC_NON_DISTINCTIVE_TOKENS.has(stripLeadingAlToken(w)));
      if (prefix.split(' ').length >= 2 && prefixWords.length >= 1) {
        expanded.add(prefix);
      }
    }
  }

  return Array.from(expanded);
}

// ============================================================================
// MAIN VERIFICATION ENTRY POINT
// ============================================================================

export function verifySubmittedAnswer(params: {
  submittedAnswer: string;
  correctAnswer: string;
  acceptedAnswers?: string[];
  questionText?: string;
}): AnswerVerificationResult {
  const normalizedSubmitted = normalizeAnswerText(params.submittedAnswer || '');
  if (!normalizedSubmitted) {
    return {
      isCorrect: false,
      normalizedSubmitted: '',
      matchMethod: 'empty',
    };
  }

  const candidates = extractAcceptedAnswerCandidates(
    params.correctAnswer,
    params.acceptedAnswers
  );

  const submittedClean = stripHonorificsAndTitles(normalizedSubmitted);
  const submittedNoAl = stripDefiniteArticle(submittedClean);
  const submittedCompact = submittedNoAl.replace(/\s+/g, '');
  const submittedParsed = parseNumbersFromNormalizedText(submittedClean);
  const submittedNumberSig = submittedParsed.numbers.join('|');
  const submittedNonUnitTokens = submittedParsed.nonNumberTokens
    .map(stripLeadingAlToken)
    .filter((t) => t && !NUMERIC_UNIT_FILLERS.has(t) && !NUMERIC_UNIT_FILLERS.has(`ال${t}`));

  const questionNorm = normalizeAnswerText(params.questionText || '');

  for (const rawCandidate of candidates) {
    const normCandidate = normalizeAnswerText(rawCandidate);
    if (!normCandidate) continue;

    // 1. Exact normalized match
    if (normalizedSubmitted === normCandidate) {
      return {
        isCorrect: true,
        normalizedSubmitted,
        matchedCandidate: rawCandidate,
        matchMethod: 'exact_normalized',
      };
    }

    const candidateClean = stripHonorificsAndTitles(normCandidate);
    const candidateParsed = parseNumbersFromNormalizedText(candidateClean);
    const candidateNumberSig = candidateParsed.numbers.join('|');

    // 1b. Context-aware Arabic dual <-> explicit number 2 ("بطاقتان" <-> "اثنين" / "2")
    if (
      submittedNumberSig === '2' &&
      submittedNonUnitTokens.length === 0 &&
      candidateNumberSig === '' &&
      isContextualDualTwoMatch({
        dualPhraseClean: candidateClean,
        questionText: params.questionText,
      })
    ) {
      return {
        isCorrect: true,
        normalizedSubmitted,
        matchedCandidate: rawCandidate,
        matchMethod: 'semantic_equivalent',
      };
    }
    if (
      candidateNumberSig === '2' &&
      submittedNumberSig === '' &&
      isContextualDualTwoMatch({
        dualPhraseClean: submittedClean,
        questionText: params.questionText,
      })
    ) {
      const candidateNonUnitForTwo = candidateParsed.nonNumberTokens
        .map(stripLeadingAlToken)
        .filter((t) => t && !NUMERIC_UNIT_FILLERS.has(t) && !NUMERIC_UNIT_FILLERS.has(`ال${t}`));
      if (candidateNonUnitForTwo.length === 0) {
        return {
          isCorrect: true,
          normalizedSubmitted,
          matchedCandidate: rawCandidate,
          matchMethod: 'semantic_equivalent',
        };
      }
    }

    // Enforce strict numeric equivalence whenever numbers appear in EITHER answer
    if (candidateNumberSig !== submittedNumberSig) {
      continue;
    }

    // 2. Pure numeric equivalence (e.g. "11", "eleven", "11 players", "11 لاعبا", "احد عشر")
    if (candidateNumberSig !== '') {
      const candidateNonUnitTokens = candidateParsed.nonNumberTokens
        .map(stripLeadingAlToken)
        .filter((t) => t && !NUMERIC_UNIT_FILLERS.has(t) && !NUMERIC_UNIT_FILLERS.has(`ال${t}`));

      if (candidateNonUnitTokens.length === 0 && submittedNonUnitTokens.length === 0) {
        return {
          isCorrect: true,
          normalizedSubmitted,
          matchedCandidate: rawCandidate,
          matchMethod: 'numeric_equivalent',
        };
      }

      // Allow bare number when question explicitly asks for the candidate's count noun (e.g. "206 عظمات" <- "206")
      if (
        submittedNonUnitTokens.length === 0 &&
        candidateNonUnitTokens.length > 0 &&
        questionSharesCountUnitStems(questionNorm, candidateNonUnitTokens)
      ) {
        return {
          isCorrect: true,
          normalizedSubmitted,
          matchedCandidate: rawCandidate,
          matchMethod: 'numeric_equivalent',
        };
      }

      // Mixed entity + number (e.g. "بئر الدمام رقم 7" vs "بئر الدمام السابع"):
      // compare non-unit tokens via normal normalized/article/equivalence checks!
      if (
        candidateNonUnitTokens.length > 0 &&
        submittedNonUnitTokens.length > 0
      ) {
        const subRejoined = submittedNonUnitTokens.join(' ');
        const candRejoined = candidateNonUnitTokens.join(' ');
        if (
          subRejoined === candRejoined ||
          shareEquivalenceGroup(subRejoined, candRejoined) ||
          (submittedNonUnitTokens.length === candidateNonUnitTokens.length &&
            submittedNonUnitTokens.every((t, idx) => tokensMatch(t, candidateNonUnitTokens[idx]))) ||
          isSafeEntityShortFormMatch(submittedNonUnitTokens, candidateNonUnitTokens)
        ) {
          return {
            isCorrect: true,
            normalizedSubmitted,
            matchedCandidate: rawCandidate,
            matchMethod: 'numeric_equivalent',
          };
        }
      }
      continue;
    }

    // 3. Definite article / honorific / qualifier stripped match
    const candidateNoAl = stripDefiniteArticle(candidateClean);
    if (candidateNoAl && submittedNoAl === candidateNoAl) {
      return {
        isCorrect: true,
        normalizedSubmitted,
        matchedCandidate: rawCandidate,
        matchMethod: 'article_stripped',
      };
    }

    // 4. Space-collapsed match (e.g. "عبد الله" vs "عبدالله", "ماين كرافت" vs "ماينكرافت")
    const candidateCompact = candidateNoAl.replace(/\s+/g, '');
    if (candidateCompact && submittedCompact === candidateCompact) {
      return {
        isCorrect: true,
        normalizedSubmitted,
        matchedCandidate: rawCandidate,
        matchMethod: 'space_collapsed',
      };
    }

    // 5. Bilingual / synonym / abbreviation equivalence group match
    if (
      shareEquivalenceGroup(normalizedSubmitted, normCandidate) ||
      shareEquivalenceGroup(submittedClean, candidateClean)
    ) {
      return {
        isCorrect: true,
        normalizedSubmitted,
        matchedCandidate: rawCandidate,
        matchMethod: 'bilingual_equivalent',
      };
    }

    // 5b. Grammatical Arabic inflection equivalence across equal-length phrases (dual -ان/-ين, plural -ون/-ين, fem singular/plural -ة/-ات)
    const subTokens = submittedClean.split(' ').filter(Boolean);
    const candTokens = candidateClean.split(' ').filter(Boolean);
    if (
      subTokens.length === candTokens.length &&
      subTokens.length >= 1 &&
      subTokens.every((t, idx) => arabicTokensGrammaticallyEquivalent(t, candTokens[idx]))
    ) {
      return {
        isCorrect: true,
        normalizedSubmitted,
        matchedCandidate: rawCandidate,
        matchMethod: 'semantic_equivalent',
      };
    }

    // 6. Controlled cross-script whole-phrase phonetic match (Arabic <-> English)
    if (
      subTokens.length === candTokens.length &&
      subTokens.length >= 1 &&
      subTokens.every((t, idx) =>
        phoneticTokensMatchCrossScript(t, candTokens[idx], subTokens.length >= 2)
      )
    ) {
      const totalSkelOk =
        subTokens.length >= 2 ||
        arabicWordPhoneticSkeleton(subTokens[0]).length >= 4 ||
        latinWordPhoneticSkeleton(subTokens[0]).length >= 4 ||
        arabicWordPhoneticSkeleton(candTokens[0]).length >= 4 ||
        latinWordPhoneticSkeleton(candTokens[0]).length >= 4;
      if (totalSkelOk) {
        return {
          isCorrect: true,
          normalizedSubmitted,
          matchedCandidate: rawCandidate,
          matchMethod: 'bilingual_equivalent',
        };
      }
    }

    // 7. Short-form / surname / partial-entity equivalent (e.g. "Messi" for "Lionel Messi", "القصيبي" for "غازي القصيبي")
    if (isSafeEntityShortFormMatch(subTokens, candTokens)) {
      return {
        isCorrect: true,
        normalizedSubmitted,
        matchedCandidate: rawCandidate,
        matchMethod: 'short_entity_equivalent',
      };
    }

    // 8. Controlled minor typo tolerance with strict false-positive guards
    if (isSafeFuzzyMatch(submittedClean, candidateClean, submittedCompact, candidateCompact)) {
      return {
        isCorrect: true,
        normalizedSubmitted,
        matchedCandidate: rawCandidate,
        matchMethod: 'fuzzy_typo',
      };
    }

    // Also allow safe minor typo against same-language aliases in candidate's equivalence group (e.g. "الرياض" -> "riyadh" -> "riyad")
    const groupAliases = getNormalizedTermsInSharedGroups(candidateClean);
    for (const aliasNorm of groupAliases) {
      const aliasCompact = stripDefiniteArticle(aliasNorm).replace(/\s+/g, '');
      if (isSafeFuzzyMatch(submittedClean, aliasNorm, submittedCompact, aliasCompact)) {
        return {
          isCorrect: true,
          normalizedSubmitted,
          matchedCandidate: rawCandidate,
          matchMethod: 'fuzzy_typo',
        };
      }
    }
  }

  return {
    isCorrect: false,
    normalizedSubmitted,
    matchMethod: 'no_match',
  };
}
