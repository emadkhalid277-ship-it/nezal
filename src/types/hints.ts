export type HintStatus = 'pending' | 'approved' | 'rejected';

export type HintDefaultStatus = 'pending' | 'approved';

export type HintSource = 'assistant_seed' | 'admin' | 'auto';

export interface QuestionHintItem {
  id: string;
  questionId: string;
  questionText?: string;
  category?: string;
  correctAnswer?: string;
  hintText: string;
  status: HintStatus;
  source: HintSource;
  updatedAt: number;
  updatedBy?: string;
}

export interface HintBankSettings {
  id: 'hints';
  defaultStatus?: HintDefaultStatus;
  items: QuestionHintItem[];
  updatedBy?: string;
  updatedAt?: string;
}

export const MAX_HINT_LENGTH = 140;
export const MAX_HINTS_COUNT = 1000;
