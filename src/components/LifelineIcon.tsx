import React from 'react';
import {
  Award,
  Ban,
  Bomb,
  Clock,
  Crown,
  Flame,
  Hand,
  Lightbulb,
  Phone,
  RefreshCw,
  Shield,
  Snowflake,
  Sparkles,
  Star,
  Zap,
} from 'lucide-react';
import type { LifelineIconKey } from '../types/lifelines';

export const LifelineIcon: React.FC<{
  iconKey?: LifelineIconKey;
  className?: string;
}> = ({ iconKey = 'sparkles', className = 'w-4 h-4' }) => {
  switch (iconKey) {
    case 'zap':
      return <Zap className={className} />;
    case 'clock':
      return <Clock className={className} />;
    case 'lightbulb':
      return <Lightbulb className={className} />;
    case 'snowflake':
      return <Snowflake className={className} />;
    case 'refresh':
      return <RefreshCw className={className} />;
    case 'phone':
      return <Phone className={className} />;
    case 'shield':
      return <Shield className={className} />;
    case 'ban':
      return <Ban className={className} />;
    case 'bomb':
      return <Bomb className={className} />;
    case 'hand':
      return <Hand className={className} />;
    case 'star':
      return <Star className={className} />;
    case 'flame':
      return <Flame className={className} />;
    case 'crown':
      return <Crown className={className} />;
    case 'award':
      return <Award className={className} />;
    case 'sparkles':
    default:
      return <Sparkles className={className} />;
  }
};
