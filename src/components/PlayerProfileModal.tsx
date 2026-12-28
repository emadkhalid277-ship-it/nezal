import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Award,
  Ban,
  Clock,
  ExternalLink,
  Heart,
  Radio,
  Sparkles,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { PlayerProfile, PresenceStatus } from '../types/social';
import {
  formatPresenceLabel,
  resolveEffectivePresence,
} from '../services/presenceService';
import { subscribeToPlayerProfile } from '../services/profileService';
import {
  acceptFriendRequest,
  formatSocialErrorMessage,
  isBlockedBetween,
  sendFriendRequest,
} from '../services/socialService';
import { PlayerAvatar } from './PlayerAvatar';
import { PinnedBadgesRow } from './PinnedBadgesRow';
import { PlayerPublicStatsGrid } from './PlayerPublicStatsGrid';
import { ModalShell, StatusBadge, UI_CLASSES } from './ui';
import {
  computeLevelFromXp,
  getAllAchievements,
  getTitleRewardLabel,
} from '../data/achievementsAndRewards';

export type ModalFriendRelation =
  | 'self'
  | 'none'
  | 'friends'
  | 'outgoing_pending'
  | 'incoming_pending'
  | 'blocked';

interface PlayerProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetUid: string | null;
  initialProfile?: Partial<PlayerProfile> | null;
  currentUser: User | null;
  relationHint?: ModalFriendRelation;
  onOpenFullProfile?: (uid: string) => void;
  onSendFriendRequestOverride?: () => Promise<void>;
  onAcceptFriendRequestOverride?: () => Promise<void>;
  disableFullPageNavigation?: boolean;
}

function getPresenceTone(status: PresenceStatus): 'green' | 'orange' | 'neutral' {
  if (status === 'online' || status === 'in_lobby') return 'green';
  if (status === 'in_match') return 'orange';
  return 'neutral';
}

export const PlayerProfileModal: React.FC<PlayerProfileModalProps> = ({
  isOpen,
  onClose,
  targetUid,
  initialProfile,
  currentUser,
  relationHint,
  onOpenFullProfile,
  onSendFriendRequestOverride,
  onAcceptFriendRequestOverride,
  disableFullPageNavigation = false,
}) => {
  const [liveProfile, setLiveProfile] = useState<PlayerProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [localSentRequest, setLocalSentRequest] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);

  useEffect(() => {
    if (!isOpen || !targetUid) {
      setLiveProfile(null);
      setActionFeedback(null);
      setLocalSentRequest(false);
      setIsBlocked(false);
      return;
    }

    setLoading(true);
    const unsub = subscribeToPlayerProfile(
      targetUid,
      (prof) => {
        setLiveProfile(prof);
        setLoading(false);
      },
      currentUser?.uid
    );

    if (currentUser?.uid && targetUid !== currentUser.uid && !relationHint) {
      isBlockedBetween(currentUser.uid, targetUid)
        .then((res) => setIsBlocked(res.blockedByMe || res.blockedMe))
        .catch(() => {});
    }

    return () => {
      unsub();
    };
  }, [isOpen, targetUid, currentUser?.uid, relationHint]);

  const profile: Partial<PlayerProfile> | null = liveProfile || initialProfile || null;
  const displayName = profile?.displayName || 'لاعب نِزال';
  const isSelf = Boolean(currentUser?.uid && targetUid === currentUser.uid);
  const effectivePresence = resolveEffectivePresence(profile);
  const effectiveRelation: ModalFriendRelation = isSelf
    ? 'self'
    : isBlocked
    ? 'blocked'
    : localSentRequest
    ? 'outgoing_pending'
    : relationHint || 'none';

  const handleAddFriend = async () => {
    if (!currentUser || !targetUid || actionBusy) return;
    setActionBusy(true);
    setActionFeedback(null);
    try {
      if (onSendFriendRequestOverride) {
        await onSendFriendRequestOverride();
      } else {
        await sendFriendRequest(currentUser, {
          uid: targetUid,
          displayName,
          photoURL: profile?.photoURL || '',
        });
      }
      setLocalSentRequest(true);
      setActionFeedback({
        type: 'success',
        text: `تم إرسال طلب صداقة إلى ${displayName}.`,
      });
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: formatSocialErrorMessage(err, 'تعذر إرسال طلب الصداقة.'),
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleAcceptFriend = async () => {
    if (!currentUser || !targetUid || actionBusy || !onAcceptFriendRequestOverride) return;
    setActionBusy(true);
    setActionFeedback(null);
    try {
      await onAcceptFriendRequestOverride();
      setActionFeedback({
        type: 'success',
        text: `أصبحتما أصدقاء مع ${displayName}!`,
      });
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: formatSocialErrorMessage(err, 'تعذر قبول طلب الصداقة.'),
      });
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <ModalShell
      isOpen={isOpen && Boolean(targetUid)}
      onClose={onClose}
      title="ملف اللاعب والإحصائيات"
      icon={<Sparkles className="w-5 h-5 text-[#F07842]" />}
      headerTone="light"
      maxWidth="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {!isSelf && currentUser && effectiveRelation === 'none' && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleAddFriend()}
                className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
              >
                <UserPlus className="w-4 h-4" />
                <span>{actionBusy ? 'جاري الإرسال...' : 'إضافة صديق'}</span>
              </button>
            )}

            {!isSelf && currentUser && effectiveRelation === 'incoming_pending' && onAcceptFriendRequestOverride && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleAcceptFriend()}
                className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
              >
                <UserCheck className="w-4 h-4" />
                <span>{actionBusy ? 'جاري القبول...' : 'قبول الصداقة'}</span>
              </button>
            )}

            {!disableFullPageNavigation && onOpenFullProfile && targetUid && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFullProfile(targetUid);
                }}
                className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>فتح الصفحة الكاملة</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className={`${UI_CLASSES.btnNeutral} text-xs`}
          >
            إغلاق
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {actionFeedback && (
          <div
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold ${
              actionFeedback.type === 'success'
                ? 'bg-[#EAF2EE] dark:bg-[#143326] border-[#14543D]/25 text-[#14543D] dark:text-[#5CE0A4]'
                : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
            }`}
          >
            {actionFeedback.text}
          </div>
        )}

        {/* Player Identity Header */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830]">
          <PlayerAvatar
            displayName={displayName}
            photoURL={profile?.photoURL}
            avatarPreset={profile?.avatarPreset}
            frameId={profile?.rewards?.equippedFrameId}
            size="lg"
          />

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                {displayName}
              </h3>

              <StatusBadge tone={getPresenceTone(effectivePresence)}>
                <Radio className="w-3 h-3" />
                <span>{formatPresenceLabel(effectivePresence)}</span>
              </StatusBadge>

              {effectiveRelation === 'friends' && (
                <StatusBadge tone="green">
                  <UserCheck className="w-3 h-3" />
                  <span>صديق</span>
                </StatusBadge>
              )}
              {effectiveRelation === 'outgoing_pending' && (
                <StatusBadge tone="neutral">
                  <Clock className="w-3 h-3" />
                  <span>تم إرسال الطلب</span>
                </StatusBadge>
              )}
              {effectiveRelation === 'blocked' && (
                <StatusBadge tone="danger">
                  <Ban className="w-3 h-3" />
                  <span>محظور</span>
                </StatusBadge>
              )}
            </div>

            {profile?.rewards && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]">
                <span className="inline-flex items-center gap-1 text-[#14543D] dark:text-[#5CE0A4]">
                  <Award className="w-3.5 h-3.5 text-[#F07842]" />
                  <span>{getTitleRewardLabel(profile.rewards.equippedTitleId) || 'لاعب نِزال'}</span>
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  المستوى {computeLevelFromXp(profile.rewards.xp).level}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {profile.rewards.claimedAchievementIds?.length || 0} / {getAllAchievements().length} إنجازاً
                </span>
              </div>
            )}

            {profile?.rewards?.pinnedBadgeIds &&
              profile.rewards.pinnedBadgeIds.length > 0 && (
                <PinnedBadgesRow
                  badgeIds={profile.rewards.pinnedBadgeIds}
                  size="xs"
                  showLabels
                />
              )}

            {profile?.bio ? (
              <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7] leading-relaxed break-words">
                {profile.bio}
              </p>
            ) : (
              <p className="text-xs text-[#666B62] dark:text-[#8E9A92]">
                {loading && !profile
                  ? 'جاري تحميل ملف اللاعب...'
                  : 'لم يضف هذا اللاعب نبذة شخصية بعد.'}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
              {profile?.favoriteCategory && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-[#14543D] dark:text-[#5CE0A4] font-bold">
                  <Heart className="w-3 h-3 text-[#F07842]" />
                  <span>الفئة المفضلة: {profile.favoriteCategory}</span>
                </span>
              )}
              {profile?.acceptsInvites === false && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300 font-bold">
                  الدعوات متوقفة حالياً
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Public Stats */}
        <div className="space-y-2.5">
          <div className="text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            الإحصائيات العامة
          </div>
          <PlayerPublicStatsGrid
            stats={profile?.stats}
            compact
            isOwnProfile={isSelf}
          />
        </div>
      </div>
    </ModalShell>
  );
};
