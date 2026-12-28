import React from 'react';
import {
  Compass,
  Crown,
  Feather,
  Flame,
  Gem,
  Rocket,
  Shield,
  Star,
  Swords,
  Target,
  Trophy,
  Zap,
} from 'lucide-react';

export type TeamAvatarId =
  | 'shield'
  | 'crown'
  | 'flame'
  | 'swords'
  | 'trophy'
  | 'star'
  | 'rocket'
  | 'zap'
  | 'compass'
  | 'feather'
  | 'gem'
  | 'target';

export interface TeamAvatarOption {
  id: TeamAvatarId;
  label: string;
}

export const TEAM_AVATAR_OPTIONS: TeamAvatarOption[] = [
  { id: 'shield', label: 'درع' },
  { id: 'crown', label: 'تاج' },
  { id: 'flame', label: 'لهب' },
  { id: 'swords', label: 'سيوف' },
  { id: 'trophy', label: 'كأس' },
  { id: 'star', label: 'نجمة' },
  { id: 'rocket', label: 'صاروخ' },
  { id: 'zap', label: 'برق' },
  { id: 'compass', label: 'بوصلة' },
  { id: 'feather', label: 'صقر' },
  { id: 'gem', label: 'جوهرة' },
  { id: 'target', label: 'هدف' },
];

export const ENHANCED_TEAM_COLOR_OPTIONS = [
  { name: 'عنابي نِزال', hex: '#7A2033' },
  { name: 'بنفسجي ملكي', hex: '#4B286D' },
  { name: 'أخضر زمردي', hex: '#14543D' },
  { name: 'كحلي ليلي', hex: '#1D3557' },
  { name: 'برتقالي ناري', hex: '#D9602B' },
  { name: 'ذهبي داكن', hex: '#B47B15' },
  { name: 'تركوازي عميق', hex: '#0F6A73' },
  { name: 'أحمر قرمزي', hex: '#B3261E' },
  { name: 'وردي توتي', hex: '#A42B64' },
  { name: 'فحمي أنيق', hex: '#334155' },
];

export function resolveTeamAvatarId(avatarId?: string, fallbackIndex: number = 0): TeamAvatarId {
  if (avatarId && TEAM_AVATAR_OPTIONS.some((o) => o.id === avatarId)) {
    return avatarId as TeamAvatarId;
  }
  return TEAM_AVATAR_OPTIONS[Math.abs(fallbackIndex) % TEAM_AVATAR_OPTIONS.length].id;
}

export const TeamAvatarIcon: React.FC<{
  avatarId?: string;
  fallbackIndex?: number;
  className?: string;
}> = ({ avatarId, fallbackIndex = 0, className = 'w-4 h-4' }) => {
  const id = resolveTeamAvatarId(avatarId, fallbackIndex);
  switch (id) {
    case 'crown':
      return <Crown className={className} />;
    case 'flame':
      return <Flame className={className} />;
    case 'swords':
      return <Swords className={className} />;
    case 'trophy':
      return <Trophy className={className} />;
    case 'star':
      return <Star className={className} />;
    case 'rocket':
      return <Rocket className={className} />;
    case 'zap':
      return <Zap className={className} />;
    case 'compass':
      return <Compass className={className} />;
    case 'feather':
      return <Feather className={className} />;
    case 'gem':
      return <Gem className={className} />;
    case 'target':
      return <Target className={className} />;
    case 'shield':
    default:
      return <Shield className={className} />;
  }
};

export const TeamAvatarBadge: React.FC<{
  color: string;
  avatarId?: string;
  fallbackIndex?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}> = ({ color, avatarId, fallbackIndex = 0, size = 'md', className = '' }) => {
  const sizeClass =
    size === 'xs'
      ? 'w-5 h-5 rounded-md'
      : size === 'sm'
      ? 'w-7 h-7 rounded-lg'
      : size === 'lg'
      ? 'w-11 h-11 rounded-2xl'
      : 'w-9 h-9 rounded-xl';
  const iconClass =
    size === 'xs'
      ? 'w-3 h-3'
      : size === 'sm'
      ? 'w-4 h-4'
      : size === 'lg'
      ? 'w-5 h-5'
      : 'w-4 h-4';

  return (
    <span
      className={`${sizeClass} inline-flex items-center justify-center text-white shrink-0 shadow-xs ${className}`}
      style={{ backgroundColor: color }}
      aria-hidden="true"
    >
      <TeamAvatarIcon avatarId={avatarId} fallbackIndex={fallbackIndex} className={iconClass} />
    </span>
  );
};
