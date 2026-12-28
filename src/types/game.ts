export type PageView =
  | 'home'
  | 'categories'
  | 'setup'
  | 'board'
  | 'results'
  | 'admin'
  | 'contact'
  | 'my_lists'
  | 'online_multiplayer'
  | 'my_matches'
  | 'friends'
  | 'profile'
  | 'achievements'
  | 'leaderboard'
  | 'how_to_play';

export type MainCategoryName = string;

export type CategoryName = string;

export type DifficultyLevel = 'سهل' | 'متوسط' | 'صعب' | 'صعب جداً' | 'خبير';

export type PointValue = 100 | 200 | 300 | 400 | 500;

export type QuestionType = 'direct' | 'mcq' | 'top10';

export interface Top10Entry {
  rank: number; // 1 (most obvious = 1 pt) to 10 (least obvious = 10 pts)
  answer: string;
  acceptedAnswers?: string[];
}

export interface Top10TiebreakerPrompt {
  id: string;
  prompt: string;
  correctAnswer: string;
  acceptedAnswers?: string[];
}

export type QuestionMediaType = 'text' | 'image' | 'audio';

export type ApprovalStatus = 'approved' | 'pending' | 'rejected';

export type MainCategoryIconName =
  | 'compass'
  | 'football'
  | 'trophy'
  | 'moon'
  | 'globe'
  | 'sparkles'
  | 'gamepad';

export interface SubcategoryItem {
  id: string;
  name: string;
  mainCategoryId: string;
  mainCategory: MainCategoryName;
  description: string;
  sortOrder: number;
  isActive: boolean;
  isComingSoon?: boolean;
  isDeleted?: boolean;
  imageUrl?: string;
  authorId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MainCategoryMeta {
  id: string;
  name: MainCategoryName;
  tagline: string;
  description: string;
  accentColor: string;
  bgTint: string;
  borderTint: string;
  imageUrl: string;
  sortOrder: number;
  isActive: boolean;
  isComingSoon?: boolean;
  isDeleted?: boolean;
  iconName: MainCategoryIconName;
  updatedBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ContactSettings {
  id: string;
  heading: string;
  message: string;
  whatsappUrl: string;
  whatsappDisplay: string;
  emailAddress: string;
  twitterUrl: string;
  instagramUrl: string;
  tiktokUrl: string;
  snapchatUrl: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface QuestionDedupSettings {
  id: string;
  allowRepeatAfterExhaustion: boolean;
  trackSpectators: boolean;
  updatedBy?: string;
  updatedAt?: string;
}

export interface VisualEffectsSettings {
  id: string;
  motionEffectsEnabled: boolean;
  correctAnswerEffect: boolean;
  wrongAnswerEffect: boolean;
  winnerCelebrationEffect: boolean;
  updatedBy?: string;
  updatedAt?: string;
}

export interface SeenQuestionRecord {
  id: string;
  userId: string;
  questionId: string;
  subcategoryId: string;
  category: string;
  firstSeenAtMs: number;
  lastSeenAtMs: number;
  seenCount: number;
  mode: 'local' | 'online';
}

export interface TriviaQuestion {
  id: string;
  subcategoryId?: string;
  category: string; // Subcategory name
  questionText: string;
  questionType: QuestionType;
  mediaType?: QuestionMediaType;
  difficulty: DifficultyLevel;
  points: PointValue;
  options: string[];
  correctAnswer: string;
  acceptedAnswers?: string[];
  top10Entries?: Top10Entry[];
  top10Criteria?: string;
  top10RelevantDate?: string;
  top10Tiebreakers?: Top10TiebreakerPrompt[];
  explanation: string;
  source: string;
  status: ApprovalStatus;
  imageUrl?: string;
  imageStoragePath?: string;
  imageDescription?: string;
  answerImageUrl?: string;
  answerImageStoragePath?: string;
  audioUrl?: string;
  audioStoragePath?: string;
  audioMaxPlays?: number | null;
  authorId: string;
  createdAt: string;
  reviewedAt: string;
}

export interface TeamConfig {
  id: string;
  name: string;
  color: string;
  avatarId?: string;
  players: string[];
  score: number;
  /** Up to 3 lifelines selected by this team before the match starts (duplicates allowed across teams). */
  selectedLifelineIds?: string[];
}

export const POINT_TO_DIFFICULTY: Record<PointValue, DifficultyLevel> = {
  100: 'سهل',
  200: 'متوسط',
  300: 'صعب',
  400: 'صعب جداً',
  500: 'خبير',
};

export const DIFFICULTY_TO_POINTS: Record<DifficultyLevel, PointValue> = {
  سهل: 100,
  متوسط: 200,
  صعب: 300,
  'صعب جداً': 400,
  خبير: 500,
};

export const SUBCATEGORIES_PER_TEAM = 3;
export const TARGET_QUESTIONS_PER_CATEGORY = 25;
export const TARGET_TOTAL_QUESTIONS = 3045;
export const DEFAULT_BRAND_NAME = 'نِزال';

export interface UserQuestionList {
  id: string;
  userId: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export type ContributionStatus = 'draft' | 'pending' | 'approved' | 'rejected';

export interface UserCustomQuestion {
  id: string;
  listId: string;
  userId: string;
  mainCategoryId: string;
  mainCategory: string;
  subcategoryId: string;
  category: string;
  questionText: string;
  correctAnswer: string;
  points: PointValue;
  difficulty: DifficultyLevel;
  explanation?: string;
  source?: string;
  imageUrl?: string;
  imageStoragePath?: string;
  imageDescription?: string;
  contributionStatus: ContributionStatus;
  contributionId?: string;
  rejectionReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserContribution {
  id: string;
  originalQuestionId: string;
  originalListId: string;
  userId: string;
  userName: string;
  userEmail: string;
  mainCategoryId: string;
  mainCategory: string;
  subcategoryId: string;
  category: string;
  questionText: string;
  correctAnswer: string;
  points: PointValue;
  difficulty: DifficultyLevel;
  explanation?: string;
  source?: string;
  imageUrl?: string;
  imageStoragePath?: string;
  imageDescription?: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  publishedQuestionId?: string;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}


