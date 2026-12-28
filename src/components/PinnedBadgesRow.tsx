import React, { useEffect, useState } from 'react';
import {
  RARITY_META,
  getRewardItemById,
  subscribeRewardsCatalog,
} from '../data/achievementsAndRewards';
import { renderRewardIcon } from './RewardIcon';

interface PinnedBadgesRowProps {
  badgeIds?: string[] | null;
  size?: 'xs' | 'sm';
  showLabels?: boolean;
  className?: string;
}

export const PinnedBadgesRow: React.FC<PinnedBadgesRowProps> = ({
  badgeIds,
  size = 'xs',
  showLabels = false,
  className = '',
}) => {
  const [, setCatalogTick] = useState(0);

  useEffect(() => {
    if (!badgeIds || !badgeIds.some((id) => id.startsWith('custom_'))) return;
    return subscribeRewardsCatalog(() => setCatalogTick((v) => v + 1));
  }, [badgeIds]);

  const items = (badgeIds || [])
    .slice(0, 3)
    .map((id) => getRewardItemById(id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  if (items.length === 0) return null;

  return (
    <div className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}>
      {items.map((item) => {
        const rarity = RARITY_META[item.rarity];
        return (
          <span
            key={item.id}
            title={item.label}
            className={`inline-flex items-center gap-1 rounded-lg border font-bold ${rarity.accentBgClass} ${rarity.borderClass} ${rarity.textClass} ${
              size === 'xs'
                ? showLabels
                  ? 'px-1.5 py-0.5 text-[10px]'
                  : 'w-6 h-6 justify-center'
                : showLabels
                ? 'px-2.5 py-1 text-[11px]'
                : 'w-8 h-8 justify-center'
            }`}
          >
            {renderRewardIcon(
              item.iconKey || (item.type === 'badge' ? 'trophy' : 'award'),
              size === 'xs' ? 'w-3 h-3' : 'w-4 h-4'
            )}
            {showLabels && <span className="truncate max-w-[110px]">{item.label}</span>}
          </span>
        );
      })}
    </div>
  );
};
