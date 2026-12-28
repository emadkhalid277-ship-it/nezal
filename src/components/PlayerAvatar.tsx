import React, { useState, useEffect } from 'react';
import {
  Compass,
  Crown,
  Feather,
  Flame,
  Globe,
  Shield,
  Sparkles,
  Star,
  Swords,
  Trophy,
} from 'lucide-react';
import { getAvatarPresetById } from '../utils/playerAvatar';
import { getFrameRingClass, subscribeRewardsCatalog } from '../data/achievementsAndRewards';

interface PlayerAvatarProps {
  displayName?: string | null;
  photoURL?: string | null;
  avatarPreset?: string | null;
  frameId?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<PlayerAvatarProps['size']>, string> = {
  xs: 'w-6 h-6 rounded-lg text-[10px]',
  sm: 'w-9 h-9 rounded-xl text-xs',
  md: 'w-11 h-11 rounded-2xl text-sm',
  lg: 'w-16 h-16 rounded-2xl text-xl',
  xl: 'w-20 h-20 sm:w-24 sm:h-24 rounded-3xl text-2xl sm:text-3xl',
};

const ICON_SIZE_CLASSES: Record<NonNullable<PlayerAvatarProps['size']>, string> = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-7 h-7',
  xl: 'w-9 h-9 sm:w-10 sm:h-10',
};

function renderPresetIcon(
  iconKey: NonNullable<ReturnType<typeof getAvatarPresetById>>['iconKey'],
  iconClass: string
) {
  switch (iconKey) {
    case 'falcon':
      return <Feather className={iconClass} />;
    case 'flame':
      return <Flame className={iconClass} />;
    case 'crown':
      return <Crown className={iconClass} />;
    case 'compass':
      return <Compass className={iconClass} />;
    case 'shield':
      return <Shield className={iconClass} />;
    case 'sword':
      return <Swords className={iconClass} />;
    case 'star':
      return <Star className={iconClass} />;
    case 'trophy':
      return <Trophy className={iconClass} />;
    case 'sparkles':
      return <Sparkles className={iconClass} />;
    case 'globe':
    default:
      return <Globe className={iconClass} />;
  }
}

export const PlayerAvatar: React.FC<PlayerAvatarProps> = ({
  displayName,
  photoURL,
  avatarPreset,
  frameId,
  size = 'md',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);
  const [, setCatalogTick] = useState(0);

  useEffect(() => {
    setImgError(false);
  }, [photoURL]);

  useEffect(() => {
    if (!frameId || !frameId.startsWith('custom_')) return;
    return subscribeRewardsCatalog(() => setCatalogTick((v) => v + 1));
  }, [frameId]);

  const cleanPhoto = (photoURL || '').trim();
  const preset = getAvatarPresetById(avatarPreset);
  const sizeClass = SIZE_CLASSES[size];
  const iconClass = ICON_SIZE_CLASSES[size];
  const frameClass = getFrameRingClass(frameId);
  const initial = (displayName || 'ن').trim()[0]?.toUpperCase() || 'ن';

  if (cleanPhoto && !imgError) {
    return (
      <img
        src={cleanPhoto}
        alt={displayName || 'صورة اللاعب'}
        onError={() => setImgError(true)}
        referrerPolicy="no-referrer"
        className={`${sizeClass} object-cover border border-[#E5E8DD] dark:border-[#2B3830] shrink-0 bg-[#F3F5E9] dark:bg-[#1E2722] ${frameClass} ${className}`}
      />
    );
  }

  if (preset) {
    return (
      <div
        aria-label={preset.label}
        title={preset.label}
        className={`${sizeClass} bg-gradient-to-br ${preset.gradientClass} text-white flex items-center justify-center font-display font-bold shrink-0 shadow-xs ${
          frameClass || 'ring-1 ring-white/15'
        } ${className}`}
      >
        {renderPresetIcon(preset.iconKey, iconClass)}
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} bg-[#14543D] text-white flex items-center justify-center font-display font-bold shrink-0 ${frameClass} ${className}`}
    >
      {initial}
    </div>
  );
};
