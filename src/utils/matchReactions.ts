export interface PredefinedMatchReaction {
  id: string;
  kind: 'emoji' | 'phrase';
  label: string;
  ariaLabel: string;
}

export const MAX_ROOM_REACTIONS = 12;
export const REACTION_MIN_COOLDOWN_MS = 1500;
export const REACTION_WINDOW_MS = 15_000;
export const REACTION_MAX_PER_WINDOW = 5;
export const REACTION_DUPLICATE_COOLDOWN_MS = 3000;

export const MATCH_REACTIONS: readonly PredefinedMatchReaction[] = [
  { id: 'emoji_clap', kind: 'emoji', label: '👏', ariaLabel: 'تصفيق 👏' },
  { id: 'emoji_fire', kind: 'emoji', label: '🔥', ariaLabel: 'حماس 🔥' },
  { id: 'emoji_laugh', kind: 'emoji', label: '😂', ariaLabel: 'ضحك 😂' },
  { id: 'emoji_wow', kind: 'emoji', label: '😮', ariaLabel: 'دهشة 😮' },
  { id: 'emoji_cool', kind: 'emoji', label: '😎', ariaLabel: 'ثقة 😎' },
  { id: 'emoji_think', kind: 'emoji', label: '🤔', ariaLabel: 'تفكير 🤔' },
  { id: 'phrase_kafu', kind: 'phrase', label: 'كفو! 💪', ariaLabel: 'كفو' },
  { id: 'phrase_strong', kind: 'phrase', label: 'إجابة قوية! 🔥', ariaLabel: 'إجابة قوية' },
  { id: 'phrase_luck', kind: 'phrase', label: 'بالتوفيق! 🤝', ariaLabel: 'بالتوفيق' },
  { id: 'phrase_next', kind: 'phrase', label: 'معوّض خير 🍀', ariaLabel: 'معوض خير' },
  { id: 'phrase_hard', kind: 'phrase', label: 'سؤال صعب! 😅', ariaLabel: 'سؤال صعب' },
  { id: 'phrase_ready', kind: 'phrase', label: 'هيا نبدأ! ⚡', ariaLabel: 'هيا نبدأ' },
] as const;

const REACTION_MAP = new Map<string, PredefinedMatchReaction>(
  MATCH_REACTIONS.map((item) => [item.id, item])
);

export function getMatchReactionById(reactionId: string): PredefinedMatchReaction | null {
  const clean = String(reactionId || '').trim();
  if (!clean) return null;
  return REACTION_MAP.get(clean) || null;
}

export const MATCH_EMOJI_REACTIONS = MATCH_REACTIONS.filter((r) => r.kind === 'emoji');
export const MATCH_PHRASE_REACTIONS = MATCH_REACTIONS.filter((r) => r.kind === 'phrase');
