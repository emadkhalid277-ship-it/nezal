import React from 'react';
import {
  Award,
  BookOpen,
  Compass,
  Crown,
  Flame,
  Gamepad2,
  Shield,
  Sparkles,
  Star,
  Swords,
  Target,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import type { AchievementIconKey } from '../types/rewards';

export function renderRewardIcon(
  iconKey: AchievementIconKey | undefined,
  className: string
): React.ReactElement {
  switch (iconKey) {
    case 'gamepad':
      return <Gamepad2 className={className} />;
    case 'flame':
      return <Flame className={className} />;
    case 'trophy':
      return <Trophy className={className} />;
    case 'crown':
      return <Crown className={className} />;
    case 'target':
      return <Target className={className} />;
    case 'zap':
      return <Zap className={className} />;
    case 'award':
      return <Award className={className} />;
    case 'book':
      return <BookOpen className={className} />;
    case 'compass':
      return <Compass className={className} />;
    case 'users':
      return <Users className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    case 'shield':
      return <Shield className={className} />;
    case 'swords':
      return <Swords className={className} />;
    case 'star':
    default:
      return <Star className={className} />;
  }
}
