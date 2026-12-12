import { ANIME_QUESTIONS } from './anime.ts';
import { FOOTBALL_QUESTIONS } from './football.ts';
import { GAMES_QUESTIONS } from './games.ts';
import { GENERAL_QUESTIONS } from './general.ts';
import { GEOGRAPHY_QUESTIONS } from './geography.ts';
import { RELIGION_QUESTIONS } from './religion.ts';
import type { QuestionTemplate } from './religion.ts';
import { SPORTS_QUESTIONS } from './sports.ts';
import { ANIME_A_EXPANSION } from './expansions/animeA.ts';
import { ANIME_B_EXPANSION } from './expansions/animeB.ts';
import { FOOTBALL_EXPANSION } from './expansions/football.ts';
import { GAMES_EXPANSION } from './expansions/games.ts';
import { GENERAL_EXPANSION } from './expansions/general.ts';
import { GEOGRAPHY_EXPANSION } from './expansions/geography.ts';
import { RELIGION_EXPANSION } from './expansions/religion.ts';
import { SPORTS_EXPANSION } from './expansions/sports.ts';
import { ANIME_AVAILABLE_EXPANSION } from './availableExpansion/animeAvailable.ts';
import { FOOTBALL_AVAILABLE_EXPANSION } from './availableExpansion/footballAvailable.ts';
import { GAMES_AVAILABLE_EXPANSION } from './availableExpansion/gamesAvailable.ts';
import { GENERAL_AVAILABLE_EXPANSION } from './availableExpansion/generalAvailable.ts';
import { GEOGRAPHY_AVAILABLE_EXPANSION } from './availableExpansion/geographyAvailable.ts';
import { RELIGION_AVAILABLE_EXPANSION } from './availableExpansion/religionAvailable.ts';
import { SPORTS_AVAILABLE_EXPANSION } from './availableExpansion/sportsAvailable.ts';
import { SCIENCE_TECH_AVAILABLE_EXPANSION } from './availableExpansion/scienceTechAvailable.ts';
import { WAVE2_GENERAL_SPORT_GEO_RELIGION } from './availableExpansion/wave2GeneralSportGeoReligion.ts';
import { WAVE2_ANIME_GAMES } from './availableExpansion/wave2AnimeGames.ts';
import { TOP10_QUESTIONS } from './top10.ts';
import type { TriviaQuestion } from '../../types/game.ts';
import { DEFAULT_SUBCATEGORIES } from '../categoriesAndSeed.ts';

interface SubcategoryMeta {
  id: string;
  name: string;
  mainCategoryId: string;
  mainCategory: string;
}

/**
 * Exact metadata for the 78 currently active & playable subcategories across
 * the 7 available main categories (excluding deleted and coming-soon categories).
 */
const LIVE_AVAILABLE_SUBCATEGORIES_META: SubcategoryMeta[] = [
  // عام (9)
  { id: 'sub-general-info', name: 'معلومات عامة', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1793868508434-gnge', name: 'سيارات', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1793868587059-qe2t', name: 'منتجات', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1793868616868-ng5b', name: 'مطاعم', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1793868623827-l2tp', name: 'شعارات', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1793868708153-q5t9', name: 'لغة وادب', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1793868719579-3w3j', name: 'تطبيقات', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1793868728531-5gjp', name: 'عالم الشعر', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1793868743806-1yh9', name: 'امثال والغاز', mainCategoryId: 'main-general', mainCategory: 'عام' },

  // كرة قدم (14)
  { id: 'sub-1793868782501-qijy', name: 'كرة القدم', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868788878-1lrm', name: 'كاس العالم', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868795118-w1as', name: 'كاس الخليج', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868803319-967b', name: 'دوري ابطال اوروبا', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868824715-c9g0', name: 'البالون دور', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868836411-4a99', name: 'كرة القدم السعودية', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868878965-3ltz', name: 'الدوري الانجليزي', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868890094-o8rb', name: 'الدوريات الخمس الكبرى', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868909116-eclb', name: 'شعارات كرة القدم', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868927295-meqw', name: 'كرة القدم القديمة', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868935213-ivzm', name: 'منتخبات', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793868942472-0s4q', name: 'خمن اللاعب', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793869315670-lkne', name: 'الدوري الاسباني', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },
  { id: 'sub-1793869383154-82b4', name: 'ملاعب', mainCategoryId: 'main-football', mainCategory: 'كرة قدم' },

  // رياضة (5)
  { id: 'sub-1793869086761-jwof', name: 'كرة السلة', mainCategoryId: 'main-sports', mainCategory: 'رياضة' },
  { id: 'sub-1793869090336-n3l6', name: 'تنس', mainCategoryId: 'main-sports', mainCategory: 'رياضة' },
  { id: 'sub-1793869125079-nchi', name: 'مصارعة', mainCategoryId: 'main-sports', mainCategory: 'رياضة' },
  { id: 'sub-1793869136861-8zgs', name: 'فورملا ون', mainCategoryId: 'main-sports', mainCategory: 'رياضة' },
  { id: 'sub-1793869150079-k1mv', name: 'ملاكمة UFC', mainCategoryId: 'main-sports', mainCategory: 'رياضة' },

  // الدين (9)
  { id: 'sub-1793868990183-dkn4', name: 'القران الكريم', mainCategoryId: 'main-religion', mainCategory: 'الدين' },
  { id: 'sub-1793868995561-z4l9', name: 'اسلاميات', mainCategoryId: 'main-religion', mainCategory: 'الدين' },
  { id: 'sub-1793869001595-s2bz', name: 'قصص الانبياء', mainCategoryId: 'main-religion', mainCategory: 'الدين' },
  { id: 'sub-1793869008869-gftk', name: 'الصحابة', mainCategoryId: 'main-religion', mainCategory: 'الدين' },
  { id: 'sub-1793869014953-f9hm', name: 'جزء عم', mainCategoryId: 'main-religion', mainCategory: 'الدين' },
  { id: 'sub-1793869023013-613z', name: 'خمن القارئ', mainCategoryId: 'main-religion', mainCategory: 'الدين' },
  { id: 'sub-1793869034239-1d7p', name: 'احاديث', mainCategoryId: 'main-religion', mainCategory: 'الدين' },
  { id: 'sub-1793869050604-30kd', name: 'السيرة النبوية', mainCategoryId: 'main-religion', mainCategory: 'الدين' },
  { id: 'sub-1793869073798-fqec', name: 'اكمل الاية', mainCategoryId: 'main-religion', mainCategory: 'الدين' },

  // جغرافيا وتاريخ (10)
  { id: 'sub-1793869548530-pbnl', name: 'دول وعواصم', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
  { id: 'sub-1793869557496-rzc6', name: 'خمن الدولة', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
  { id: 'sub-1793869565270-1a41', name: 'اعلام', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
  { id: 'sub-1793869574475-1c01', name: 'جغرافيا', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
  { id: 'sub-1793869580018-bsyz', name: 'العرب', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
  { id: 'sub-1793869590220-1sh2', name: 'الخليج', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
  { id: 'sub-1793869610500-z2w4', name: 'لغات ولهجات', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
  { id: 'sub-1793869622160-kgkl', name: 'خرائط', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
  { id: 'sub-1793869629123-pkyu', name: 'عملات العالم', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
  { id: 'sub-1793869646128-xnsk', name: 'الحرب العالمية', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },

  // أنمي (20)
  { id: 'sub-1793869726278-cwoj', name: 'انمي عام', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869735465-hdu8', name: 'هجوم العمالقة', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869740582-xk3e', name: 'ون بيس', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869748207-d5sk', name: 'ناروتو', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869754945-ttsx', name: 'ديث نوت', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869762598-g4nt', name: 'ديمون سلاير', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869768701-9ram', name: 'كونان', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869773918-jw32', name: 'بليتش', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869786566-8j82', name: 'هنتر x هنتر', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869797648-iski', name: 'سولو ليفيلينغ', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869808346-jyfm', name: 'بلاك كلوفر', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869815104-2vv8', name: 'دراغون بول', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869824767-xi0e', name: 'جوجوتسو كايسن', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869834144-p2j6', name: 'من اكون', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869840126-siu8', name: 'خمن الانمي', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869848669-enk8', name: 'الجيل الجديد', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869857110-6mgu', name: 'انميات رياضية', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869869646-7xmi', name: 'اسلحة انمي', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869876347-9yck', name: 'قصة انمي', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },
  { id: 'sub-1793869883128-wmht', name: 'سبيستون', mainCategoryId: 'main-anime', mainCategory: 'أنمي' },

  // ألعاب (11)
  { id: 'sub-1793870003427-6o59', name: 'العاب عام', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
  { id: 'sub-1793870011382-09mr', name: 'ريد ديد', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
  { id: 'sub-1793870018104-27jz', name: 'ماين كرافت', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
  { id: 'sub-1793870029869-bu1o', name: 'الدن رينق', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
  { id: 'sub-1793870039968-7zq2', name: 'رزدننت ايفل', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
  { id: 'sub-1793870058811-7uyn', name: 'ميتل قير', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
  { id: 'sub-1793870077826-14p7', name: 'روكيت ليق', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
  { id: 'sub-1793870085317-in2o', name: 'فورتنايت', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
  { id: 'sub-1793870093102-m2zb', name: 'فيفا', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
  { id: 'sub-1793870111720-nbmz', name: 'خمن الشخصية', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
  { id: 'sub-1793870120396-hyhl', name: 'خمن اللعبة', mainCategoryId: 'main-games', mainCategory: 'ألعاب' },
];

/**
 * Additional live & upcoming subcategories in Firestore (العلوم والتكنولوجيا + coming soon عام/جغرافيا).
 */
const EXTENDED_SUBCATEGORIES_META: SubcategoryMeta[] = [
  // العلوم والتكنولوجيا (9)
  { id: 'sub-1795374965069-9k51', name: 'الأحياء وعلوم الحياة', mainCategoryId: 'main-1795374560704-m47w', mainCategory: 'العلوم والتكنولوجيا' },
  { id: 'sub-1795374988133-q9e6', name: 'علوم الكيمياء', mainCategoryId: 'main-1795374560704-m47w', mainCategory: 'العلوم والتكنولوجيا' },
  { id: 'sub-1795375017196-8wy4', name: 'علوم الفيزياء', mainCategoryId: 'main-1795374560704-m47w', mainCategory: 'العلوم والتكنولوجيا' },
  { id: 'sub-1795375036660-hvlw', name: 'الفضاء والفلك', mainCategoryId: 'main-1795374560704-m47w', mainCategory: 'العلوم والتكنولوجيا' },
  { id: 'sub-1795375060514-yaxe', name: 'الطب والعلوم الصحية', mainCategoryId: 'main-1795374560704-m47w', mainCategory: 'العلوم والتكنولوجيا' },
  { id: 'sub-1795375080434-y9mu', name: 'الأرض والطبيعة', mainCategoryId: 'main-1795374560704-m47w', mainCategory: 'العلوم والتكنولوجيا' },
  { id: 'sub-1795375102897-4dp4', name: 'التكنولوجيا والهندسة', mainCategoryId: 'main-1795374560704-m47w', mainCategory: 'العلوم والتكنولوجيا' },
  { id: 'sub-1795375125034-fgav', name: 'الرياضيات', mainCategoryId: 'main-1795374560704-m47w', mainCategory: 'العلوم والتكنولوجيا' },
  { id: 'sub-1795375151403-wjz7', name: 'معلومات علمية متنوعة', mainCategoryId: 'main-1795374560704-m47w', mainCategory: 'العلوم والتكنولوجيا' },

  // عام (قريباً / في التوسعة)
  { id: 'sub-1795373161407-m5f1', name: 'حيوانات', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1795373654795-2lym', name: 'اختراعات واكتشافات', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1795375678319-xwes', name: 'المهن والوظائف', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1795375939268-s9en', name: 'موسوعة غينيس', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1796142842965-rpg5', name: 'يوتيوبرز ومشهاير', mainCategoryId: 'main-general', mainCategory: 'عام' },
  { id: 'sub-1796142872217-zc2y', name: 'ما الرابط ؟', mainCategoryId: 'main-general', mainCategory: 'عام' },

  // جغرافيا وتاريخ (قريباً / في التوسعة)
  { id: 'sub-1795373580371-aiwo', name: 'معالم حول العالم', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
  { id: 'sub-1795375730289-rv30', name: 'اطعمة حول العالم', mainCategoryId: 'main-geo-history', mainCategory: 'جغرافيا وتاريخ' },
];

function normalizeName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[×✕]/g, 'x')
    .replace(/\s+/g, ' ');
}

/**
 * Verified, unambiguous mapping between raw question dictionary keys and
 * canonical DEFAULT_SUBCATEGORIES IDs.
 * Ambiguous/multi-category keys are intentionally excluded rather than guessed.
 */
const EXPLICIT_SUBCATEGORY_KEY_MAP: Record<string, string> = {
  // Anime
  'هنتر x هنتر': 'sub-hxh',

  // Football
  'كرة القدم': 'sub-football-general',
  'الدوري الانجليزي': 'sub-football-general',
  'الدوريات الخمس الكبرى': 'sub-football-general',
  'الدوري الاسباني': 'sub-football-general',
  'كرة القدم السعودية': 'sub-saudi-league',

  // Games
  'العاب عام': 'sub-video-games',
  'ماين كرافت': 'sub-video-games',
  'فيفا': 'sub-esports-fifa',
  'روكيت ليق': 'sub-esports-fifa',
  'فورتنايت': 'sub-esports-fifa',
  'ريد ديد': 'sub-story-games',
  'رزدننت ايفل': 'sub-story-games',
  'الدن رينق': 'sub-story-games',
  'ميتل قير': 'sub-story-games',

  // General
  'علوم وطب': 'sub-science',
  'تطبيقات': 'sub-tech',
  'عالم الشعر': 'sub-arabic',

  // Geography & History
  'جغرافيا': 'sub-geo-history-general',
  'خرائط': 'sub-geo-history-general',
  'الحرب العالمية': 'sub-geo-history-general',
  'دول وعواصم': 'sub-world-capitals',
  'اعلام': 'sub-flags-landmarks',

  // Religion
  'القران الكريم': 'sub-quran-sciences',
  'جزء عم': 'sub-quran-sciences',
  'اكمل الاية': 'sub-quran-sciences',
  'السيرة النبوية': 'sub-seerah-prophets',
  'قصص الانبياء': 'sub-seerah-prophets',
  'الصحابة': 'sub-companions-history',
  'احاديث': 'sub-islamic-general',

  // Sports
  'كرة السلة': 'sub-basketball-tennis',
  'تنس': 'sub-basketball-tennis',
  'فورملا ون': 'sub-motorsports',
  'ملاكمة ufc': 'sub-combat-sports',
};

const NORMALIZED_EXPLICIT_KEY_MAP = new Map<string, string>(
  Object.entries(EXPLICIT_SUBCATEGORY_KEY_MAP).map(([k, id]) => [normalizeName(k), id])
);

// Visual category helpers with verified Wikimedia / official CDN images
const VISUAL_IMAGES_MAP: Record<string, { url: string; desc: string }> = {
  // أعلام
  'علم السعودية': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/0/0d/Flag_of_Saudi_Arabia.svg',
    desc: 'علم المملكة العربية السعودية الأخضر مع الشهادتين والسيف'
  },
  'علم اليابان': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/9/9e/Flag_of_Japan.svg',
    desc: 'علم اليابان الدائرة الحمراء على خلفية بيضاء'
  },
  'علم البرازيل': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/0/05/Flag_of_Brazil.svg',
    desc: 'علم البرازيل بالقرص الأزرق المعين الذهبي والخلفية الخضراء'
  },
  'علم مصر': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/f/fe/Flag_of_Egypt.svg',
    desc: 'علم جمهورية مصر العربية مع نسر صلاح الدين الذهبي'
  },
  'علم كندا': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/d/d9/Flag_of_Canada_%28Pantone%29.svg',
    desc: 'علم كندا بورقة شجر القيقب الحمراء'
  },
  // معالم خمن الدولة
  'برج إيفل': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/85/Tour_Eiffel_Wikimedia_Commons_%28cropped%29.jpg/640px-Tour_Eiffel_Wikimedia_Commons_%28cropped%29.jpg',
    desc: 'المعلم الحديدي الشهير في باريس'
  },
  'تاج محل': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/1d/Taj_Mahal_%28Edited%29.jpeg/640px-Taj_Mahal_%28Edited%29.jpeg',
    desc: 'ضريح الرخام الأبيض الشهير في أغرا'
  },
  'أهرامات الجيزة': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/e3/Kheops-Pyramid.jpg/640px-Kheops-Pyramid.jpg',
    desc: 'الهرم الأكبر في الجيزة إحدى عجائب الدنيا السبع القديمة'
  },
  'برج خليفة': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/93/Burj_Khalifa.jpg/640px-Burj_Khalifa.jpg',
    desc: 'أطول ناطحة سحاب في العالم في دبي'
  },
  'ساعة بيغ بن': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/93/Clock_Tower_-_Palace_of_Westminster%2C_London_-_May_2007.jpg/640px-Clock_Tower_-_Palace_of_Westminster%2C_London_-_May_2007.jpg',
    desc: 'برج الساعة الشهير وقصر وستمنستر في لندن'
  },
  // ملاعب وشعارات كروية
  'كأس العالم': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/92/World_Cup_Trophy.jpg/640px-World_Cup_Trophy.jpg',
    desc: 'المجسم الذهبي الأصلي لكأس العالم لكرة القدم'
  },
  'الكرة الذهبية': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/d/d1/Ballon_d%27Or_%28vector%29.svg/640px-Ballon_d%27Or_%28vector%29.svg.png',
    desc: 'جائزة الكرة الذهبية (Ballon d\'Or) من فرانس فوتبول'
  },
  'ملعب ماراكانا': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/98/Maracana_Stadium_in_Rio_de_Janeiro.jpg/640px-Maracana_Stadium_in_Rio_de_Janeiro.jpg',
    desc: 'استاد ماراكانا الأسطوري في ريو دي جانيرو بالبرازيل'
  },
  'ملعب سانتياغو برنابيو': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/1f/Estadio_Santiago_Bernab%C3%A9u_-_2022.jpg/640px-Estadio_Santiago_Bernab%C3%A9u_-_2022.jpg',
    desc: 'ملعب سانتياغو برنابيو معقل ريال مدريد'
  },
  'ملعب كامب نو': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/43/Camp_Nou_interior%2C_2021.jpg/640px-Camp_Nou_interior%2C_2021.jpg',
    desc: 'استاد كامب نو معقل نادي برشلونة'
  },
  // خرائط
  'مضيق هرمز': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a2/Strait_of_Hormuz.png/640px-Strait_of_Hormuz.png',
    desc: 'خريطة مضيق هرمز شريان تصدير النفط العالمي'
  },
  'قناة السويس': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/87/Suez_Canal_map_en.svg/640px-Suez_Canal_map_en.svg.png',
    desc: 'خريطة المجرى الملاحي لقناة السويس الرابط بين البحرين'
  },
  'مضيق جبل طارق': {
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/6/6d/Strait_of_gibraltar.jpg/640px-Strait_of_gibraltar.jpg',
    desc: 'مضيق جبل طارق الفاصل بين القارتين الإفريقية والأوروبية'
  }
};

export function buildExpandedQuestionBank(): TriviaQuestion[] {
  const subcategories: SubcategoryMeta[] = DEFAULT_SUBCATEGORIES;
  const normalizedMap = new Map<string, SubcategoryMeta>();
  const subById = new Map<string, SubcategoryMeta>();
  subcategories.forEach(sub => {
    normalizedMap.set(normalizeName(sub.name), sub);
    subById.set(sub.id, sub);
  });

  const allDicts: Record<string, QuestionTemplate[]>[] = [
    ANIME_QUESTIONS,
    FOOTBALL_QUESTIONS,
    GAMES_QUESTIONS,
    GENERAL_QUESTIONS,
    GEOGRAPHY_QUESTIONS,
    RELIGION_QUESTIONS,
    SPORTS_QUESTIONS
  ];

  const exactEntries: Array<{ meta: SubcategoryMeta; qList: QuestionTemplate[] }> = [];
  const mappedEntries: Array<{ meta: SubcategoryMeta; qList: QuestionTemplate[] }> = [];

  for (const dict of allDicts) {
    for (const [subName, qList] of Object.entries(dict)) {
      const normalizedKey = normalizeName(subName);
      const exactMeta = normalizedMap.get(normalizedKey);
      if (exactMeta) {
        exactEntries.push({ meta: exactMeta, qList });
        continue;
      }

      const explicitSubId = NORMALIZED_EXPLICIT_KEY_MAP.get(normalizedKey);
      const mappedMeta = explicitSubId ? subById.get(explicitSubId) : undefined;
      if (mappedMeta) {
        mappedEntries.push({ meta: mappedMeta, qList });
      }
    }
  }

  const results: TriviaQuestion[] = [];
  const perSubcategoryCount = new Map<string, number>();

  const appendBatch = ({ meta, qList }: { meta: SubcategoryMeta; qList: QuestionTemplate[] }) => {
    const startOffset = perSubcategoryCount.get(meta.id) ?? 0;

    qList.forEach((q, idx) => {
      const id = `q-${meta.id}-${q.points}-${startOffset + idx + 1}`;

      // Check if question benefits from a visual illustration
      let imageUrl: string | undefined = undefined;
      let imageDescription: string | undefined = undefined;

      for (const [keyword, visual] of Object.entries(VISUAL_IMAGES_MAP)) {
        if (q.questionText.includes(keyword) || q.correctAnswer.includes(keyword)) {
          imageUrl = visual.url;
          imageDescription = visual.desc;
          break;
        }
      }

      results.push({
        id,
        subcategoryId: meta.id,
        category: meta.name,
        questionText: q.questionText,
        questionType: 'direct',
        difficulty: q.difficulty,
        points: q.points,
        options: [],
        correctAnswer: q.correctAnswer,
        ...(Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length > 0
          ? { acceptedAnswers: q.acceptedAnswers }
          : {}),
        explanation: q.explanation || '',
        source: q.source || 'بنك أسئلة نِزال المعتمد',
        status: 'pending',
        imageUrl,
        imageDescription,
        authorId: 'system',
        createdAt: '2026-11-06T00:00:00.000Z',
        reviewedAt: '2026-11-06T00:00:00.000Z'
      });
    });

    perSubcategoryCount.set(meta.id, startOffset + qList.length);
  };

  // Process direct exact matches first so all original question IDs stay identical,
  // then append confirmed mapped keys with non-overlapping per-subcategory offsets.
  exactEntries.forEach(appendBatch);
  mappedEntries.forEach(appendBatch);

  const expansionDicts: Record<string, QuestionTemplate[]>[] = [
    GENERAL_EXPANSION,
    FOOTBALL_EXPANSION,
    SPORTS_EXPANSION,
    RELIGION_EXPANSION,
    GEOGRAPHY_EXPANSION,
    ANIME_A_EXPANSION,
    ANIME_B_EXPANSION,
    GAMES_EXPANSION,
  ];

  const appendExpansionBatch = (meta: SubcategoryMeta, qList: QuestionTemplate[]) => {
    const startOffset = perSubcategoryCount.get(meta.id) ?? 0;

    qList.forEach((q, idx) => {
      const id = `q-${meta.id}-${q.points}-exp-${idx + 1}`;

      let imageUrl: string | undefined = undefined;
      let imageDescription: string | undefined = undefined;

      for (const [keyword, visual] of Object.entries(VISUAL_IMAGES_MAP)) {
        if (q.questionText.includes(keyword) || q.correctAnswer.includes(keyword)) {
          imageUrl = visual.url;
          imageDescription = visual.desc;
          break;
        }
      }

      results.push({
        id,
        subcategoryId: meta.id,
        category: meta.name,
        questionText: q.questionText,
        questionType: 'direct',
        difficulty: q.difficulty,
        points: q.points,
        options: [],
        correctAnswer: q.correctAnswer,
        ...(Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length > 0
          ? { acceptedAnswers: q.acceptedAnswers }
          : {}),
        explanation: q.explanation || '',
        source: q.source || 'بنك أسئلة نِزال المعتمد',
        status: 'pending',
        imageUrl,
        imageDescription,
        authorId: 'system',
        createdAt: '2026-11-28T00:00:00.000Z',
        reviewedAt: '2026-11-28T00:00:00.000Z',
      });
    });

    perSubcategoryCount.set(meta.id, startOffset + qList.length);
  };

  for (const dict of expansionDicts) {
    for (const [subKey, qList] of Object.entries(dict)) {
      const meta = subById.get(subKey) || normalizedMap.get(normalizeName(subKey));
      if (meta) {
        appendExpansionBatch(meta, qList);
      }
    }
  }

  const liveAvailableMetaById = new Map<string, SubcategoryMeta>(
    LIVE_AVAILABLE_SUBCATEGORIES_META.map(meta => [meta.id, meta])
  );

  const availableExpansionDicts: Record<string, QuestionTemplate[]>[] = [
    GENERAL_AVAILABLE_EXPANSION,
    FOOTBALL_AVAILABLE_EXPANSION,
    SPORTS_AVAILABLE_EXPANSION,
    RELIGION_AVAILABLE_EXPANSION,
    GEOGRAPHY_AVAILABLE_EXPANSION,
    ANIME_AVAILABLE_EXPANSION,
    GAMES_AVAILABLE_EXPANSION,
  ];

  const appendAvailableExpansionBatch = (meta: SubcategoryMeta, qList: QuestionTemplate[]) => {
    const startOffset = perSubcategoryCount.get(meta.id) ?? 0;

    qList.forEach((q, idx) => {
      const id = `q-avail-${meta.id}-${q.points}-${idx + 1}`;

      let imageUrl: string | undefined = undefined;
      let imageDescription: string | undefined = undefined;

      for (const [keyword, visual] of Object.entries(VISUAL_IMAGES_MAP)) {
        if (q.questionText.includes(keyword) || q.correctAnswer.includes(keyword)) {
          imageUrl = visual.url;
          imageDescription = visual.desc;
          break;
        }
      }

      results.push({
        id,
        subcategoryId: meta.id,
        category: meta.name,
        questionText: q.questionText,
        questionType: 'direct',
        difficulty: q.difficulty,
        points: q.points,
        options: [],
        correctAnswer: q.correctAnswer,
        ...(Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length > 0
          ? { acceptedAnswers: q.acceptedAnswers }
          : {}),
        explanation: q.explanation || '',
        source: q.source || 'بنك أسئلة نِزال المعتمد',
        status: 'approved',
        imageUrl,
        imageDescription,
        authorId: 'system',
        createdAt: '2026-12-08T00:00:00.000Z',
        reviewedAt: '2026-12-08T00:00:00.000Z',
      });
    });

    perSubcategoryCount.set(meta.id, startOffset + qList.length);
  };

  for (const dict of availableExpansionDicts) {
    for (const [subId, qList] of Object.entries(dict)) {
      const meta = liveAvailableMetaById.get(subId);
      if (meta) {
        appendAvailableExpansionBatch(meta, qList);
      }
    }
  }

  const wave5MetaById = new Map<string, SubcategoryMeta>([
    ...LIVE_AVAILABLE_SUBCATEGORIES_META.map((meta): [string, SubcategoryMeta] => [meta.id, meta]),
    ...EXTENDED_SUBCATEGORIES_META.map((meta): [string, SubcategoryMeta] => [meta.id, meta]),
  ]);

  const wave5ExpansionDicts: Record<string, QuestionTemplate[]>[] = [
    SCIENCE_TECH_AVAILABLE_EXPANSION,
    WAVE2_GENERAL_SPORT_GEO_RELIGION,
    WAVE2_ANIME_GAMES,
  ];

  const appendWave5Batch = (meta: SubcategoryMeta, qList: QuestionTemplate[]) => {
    const startOffset = perSubcategoryCount.get(meta.id) ?? 0;

    qList.forEach((q, idx) => {
      const id = `q-v5-${meta.id}-${q.points}-${idx + 1}`;

      let imageUrl: string | undefined = undefined;
      let imageDescription: string | undefined = undefined;

      for (const [keyword, visual] of Object.entries(VISUAL_IMAGES_MAP)) {
        if (q.questionText.includes(keyword) || q.correctAnswer.includes(keyword)) {
          imageUrl = visual.url;
          imageDescription = visual.desc;
          break;
        }
      }

      results.push({
        id,
        subcategoryId: meta.id,
        category: meta.name,
        questionText: q.questionText,
        questionType: 'direct',
        difficulty: q.difficulty,
        points: q.points,
        options: [],
        correctAnswer: q.correctAnswer,
        ...(Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length > 0
          ? { acceptedAnswers: q.acceptedAnswers }
          : {}),
        explanation: q.explanation || '',
        source: q.source || 'بنك أسئلة نِزال المعتمد',
        status: 'approved',
        imageUrl,
        imageDescription,
        authorId: 'system',
        createdAt: '2026-12-12T00:00:00.000Z',
        reviewedAt: '2026-12-12T00:00:00.000Z',
      });
    });

    perSubcategoryCount.set(meta.id, startOffset + qList.length);
  };

  for (const dict of wave5ExpansionDicts) {
    for (const [subId, qList] of Object.entries(dict)) {
      const meta = wave5MetaById.get(subId);
      if (meta) {
        appendWave5Batch(meta, qList);
      }
    }
  }

  for (const top10Q of TOP10_QUESTIONS) {
    results.push(top10Q);
  }

  return results;
}

export const ALL_EXPANDED_QUESTIONS: TriviaQuestion[] = buildExpandedQuestionBank();
