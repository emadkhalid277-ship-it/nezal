import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowLeft,
  Award,
  Bell,
  BellOff,
  Check,
  Clock,
  Edit3,
  Gamepad2,
  Heart,
  Image as ImageIcon,
  Lock,
  Radio,
  ShieldCheck,
  Sparkles,
  Trophy,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { MainCategoryMeta, PageView, SubcategoryItem } from '../types/game';
import { UserGameMatch } from '../types/match';
import { FriendRequest, Friendship, PlayerProfile, PresenceStatus } from '../types/social';
import { fetchAllMatchesForUser } from '../services/matchService';
import {
  formatPresenceLabel,
  resolveEffectivePresence,
} from '../services/presenceService';
import {
  PROFILE_BIO_MAX_LEN,
  checkAvatarUploadAvailable,
  computePlayerPublicStats,
  subscribeToPlayerProfile,
  syncMyProfileStats,
  updateOwnPlayerProfile,
  uploadPlayerAvatarImage,
} from '../services/profileService';
import {
  acceptFriendRequest,
  formatSocialErrorMessage,
  isBlockedBetween,
  sendFriendRequest,
  subscribeToFriendRequests,
  subscribeToFriendships,
} from '../services/socialService';
import {
  AVATAR_PRESETS,
  validateAvatarImageFile,
} from '../utils/playerAvatar';
import { validatePlayerDisplayName } from '../utils/playerDisplayName';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { PinnedBadgesRow } from '../components/PinnedBadgesRow';
import { PlayerPublicStatsGrid } from '../components/PlayerPublicStatsGrid';
import { UserMatchesStats } from '../components/UserMatchesStats';
import { AlertBanner, LoadingState, StatusBadge, UI_CLASSES } from '../components/ui';
import {
  computeLevelFromXp,
  getAllAchievements,
  getTitleRewardLabel,
} from '../data/achievementsAndRewards';
import {
  buildRewardsContext,
  evaluateAchievements,
  loadLocalRewardsState,
  mergeRewardsSources,
} from '../services/rewardsService';

interface PlayerProfilePageProps {
  user: User | null;
  isAdmin?: boolean;
  myProfile?: PlayerProfile | null;
  viewingUid?: string | null;
  mainCategories: MainCategoryMeta[];
  subcategories: SubcategoryItem[];
  onProfileUpdated?: (profile: PlayerProfile) => void;
  onOpenMyProfile?: () => void;
  onBack: () => void;
  onOpenAuthModal: () => void;
  onNavigate: (page: PageView) => void;
}

function getPresenceTone(status: PresenceStatus): 'green' | 'orange' | 'neutral' {
  if (status === 'online' || status === 'in_lobby') return 'green';
  if (status === 'in_match') return 'orange';
  return 'neutral';
}

export const PlayerProfilePage: React.FC<PlayerProfilePageProps> = ({
  user,
  isAdmin = false,
  myProfile,
  viewingUid,
  mainCategories,
  subcategories,
  onProfileUpdated,
  onOpenMyProfile,
  onBack,
  onOpenAuthModal,
  onNavigate,
}) => {
  const isOwnProfile = Boolean(user && (!viewingUid || viewingUid === user.uid));
  const targetUid = isOwnProfile ? user?.uid || null : viewingUid || null;

  // Public profile state (used when viewing someone else, or as live snapshot)
  const [viewedProfile, setViewedProfile] = useState<PlayerProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  // Own matches + detailed analytics
  const [matches, setMatches] = useState<UserGameMatch[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(false);

  // Edit profile form state
  const [isEditing, setIsEditing] = useState(false);
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [bioInput, setBioInput] = useState('');
  const [favoriteCategoryInput, setFavoriteCategoryInput] = useState('');
  const [avatarPresetInput, setAvatarPresetInput] = useState('');
  const [photoUrlInput, setPhotoUrlInput] = useState('');
  const [acceptsInvitesInput, setAcceptsInvitesInput] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarUploadSupported, setAvatarUploadSupported] = useState(false);

  // Feedback banner
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Social relation state when viewing another player
  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [ownFriendsCount, setOwnFriendsCount] = useState(0);
  const [incomingRequests, setIncomingRequests] = useState<FriendRequest[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<FriendRequest[]>([]);
  const [isBlockedWithTarget, setIsBlockedWithTarget] = useState(false);
  const [friendActionBusy, setFriendActionBusy] = useState(false);

  const subcategoryMap = useMemo(() => {
    const map = new Map<string, string>();
    subcategories.forEach((s) => {
      if (s.id) map.set(s.id, s.name);
      if (s.name) map.set(s.name, s.name);
    });
    return map;
  }, [subcategories]);

  const resolveCategoryName = useCallback(
    (token: string) => {
      const clean = String(token || '').trim();
      return subcategoryMap.get(clean) || clean;
    },
    [subcategoryMap]
  );

  // Check if Cloudinary avatar upload is configured on backend
  useEffect(() => {
    if (!isOwnProfile || !isEditing) return;
    let active = true;
    checkAvatarUploadAvailable()
      .then((ok) => {
        if (active) setAvatarUploadSupported(ok);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOwnProfile, isEditing]);

  // Subscribe to target profile if viewing another player (or fallback when myProfile hasn't loaded yet)
  useEffect(() => {
    if (!user?.uid || !targetUid) {
      setViewedProfile(null);
      return;
    }
    if (isOwnProfile && myProfile) {
      setViewedProfile(myProfile);
      return;
    }

    setProfileLoading(true);
    const unsub = subscribeToPlayerProfile(
      targetUid,
      (prof) => {
        setViewedProfile(prof);
        setProfileLoading(false);
      },
      user.uid
    );
    return () => unsub();
  }, [user?.uid, targetUid, isOwnProfile, myProfile]);

  // Load own matches & auto-sync public stats to playerProfiles/{uid}.stats
  useEffect(() => {
    if (!user || !isOwnProfile) {
      setMatches([]);
      return;
    }
    let active = true;
    setMatchesLoading(true);
    fetchAllMatchesForUser(user.uid)
      .then((loaded) => {
        if (!active) return;
        setMatches(loaded);
        syncMyProfileStats(user, loaded, { resolveCategoryName }).catch(() => {});
      })
      .catch((err) => {
        console.warn('Could not fetch matches on profile page:', err);
      })
      .finally(() => {
        if (active) setMatchesLoading(false);
      });

    const unsubOwnFriends = subscribeToFriendships(user.uid, (list) => {
      if (active) setOwnFriendsCount(list.length);
    });

    return () => {
      active = false;
      unsubOwnFriends();
    };
  }, [user, isOwnProfile, resolveCategoryName]);

  // Subscribe to social relationship when viewing someone else
  useEffect(() => {
    if (!user?.uid || isOwnProfile || !targetUid) {
      setFriendships([]);
      setIncomingRequests([]);
      setOutgoingRequests([]);
      setIsBlockedWithTarget(false);
      return;
    }

    const unsubF = subscribeToFriendships(user.uid, setFriendships);
    const unsubR = subscribeToFriendRequests(user.uid, ({ incoming, outgoing }) => {
      setIncomingRequests(incoming);
      setOutgoingRequests(outgoing);
    });
    isBlockedBetween(user.uid, targetUid)
      .then((res) => setIsBlockedWithTarget(res.blockedByMe || res.blockedMe))
      .catch(() => {});

    return () => {
      unsubF();
      unsubR();
    };
  }, [user?.uid, isOwnProfile, targetUid]);

  // Reset editing state when switching profile target
  useEffect(() => {
    setIsEditing(false);
    setFeedback(null);
  }, [targetUid]);

  const activeProfile: Partial<PlayerProfile> | null = isOwnProfile
    ? myProfile || viewedProfile
    : viewedProfile;

  const startEditing = () => {
    if (!user || !isOwnProfile) return;
    setDisplayNameInput(
      activeProfile?.displayName ||
        user.displayName ||
        user.email?.split('@')[0] ||
        ''
    );
    setBioInput(activeProfile?.bio || '');
    setFavoriteCategoryInput(activeProfile?.favoriteCategory || '');
    setAvatarPresetInput(activeProfile?.avatarPreset || 'emerald_falcon');
    setPhotoUrlInput(activeProfile?.photoURL ?? user.photoURL ?? '');
    setAcceptsInvitesInput(activeProfile?.acceptsInvites !== false);
    setFeedback(null);
    setIsEditing(true);
  };

  const handleUploadAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validationError = validateAvatarImageFile(file);
    if (validationError) {
      setFeedback({ type: 'error', text: validationError });
      return;
    }

    setUploadingAvatar(true);
    setFeedback(null);
    try {
      const uploaded = await uploadPlayerAvatarImage(file);
      setPhotoUrlInput(uploaded.imageUrl);
      setFeedback({
        type: 'success',
        text: 'تم رفع الصورة بنجاح. اضغط "حفظ التعديلات" لاعتمادها في ملفك.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'تعذر رفع صورة الملف الشخصي.',
      });
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isOwnProfile || savingProfile) return;

    const nameCheck = validatePlayerDisplayName(displayNameInput);
    if (!nameCheck.valid) {
      setFeedback({ type: 'error', text: nameCheck.error || 'اسم العرض غير صالح.' });
      return;
    }

    setSavingProfile(true);
    setFeedback(null);
    try {
      const prevName = (activeProfile?.displayName || user.displayName || '').trim();
      const saved = await updateOwnPlayerProfile(user, {
        displayName: nameCheck.normalized,
        bio: bioInput,
        favoriteCategory: favoriteCategoryInput,
        avatarPreset: avatarPresetInput,
        photoURL: photoUrlInput,
        acceptsInvites: acceptsInvitesInput,
      });

      if (matches.length > 0 && prevName !== nameCheck.normalized) {
        const nextStats = await syncMyProfileStats(user, matches, {
          force: true,
          resolveCategoryName,
        }).catch(() => saved.stats);
        if (nextStats) {
          saved.stats = nextStats;
        }
      }

      onProfileUpdated?.(saved);
      setViewedProfile(saved);
      setIsEditing(false);
      setFeedback({
        type: 'success',
        text: 'تم تحديث ملفك الشخصي بنجاح وظهرت التغييرات لجميع اللاعبين.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'حدث خطأ أثناء حفظ تعديلات الملف الشخصي.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  // Own profile computed stats (live fallback even before Firestore stats doc updates)
  const ownComputedStats = useMemo(() => {
    if (!isOwnProfile) return null;
    if (matches.length > 0) {
      return computePlayerPublicStats(matches, {
        displayName: activeProfile?.displayName || user?.displayName,
        resolveCategoryName,
      });
    }
    return activeProfile?.stats || null;
  }, [
    isOwnProfile,
    matches,
    activeProfile?.displayName,
    activeProfile?.stats,
    user?.displayName,
    resolveCategoryName,
  ]);

  const displayedStats = isOwnProfile ? ownComputedStats : activeProfile?.stats;

  // Social status for public profile view
  const isFriend = useMemo(() => {
    if (!user?.uid || !targetUid || isOwnProfile) return false;
    return friendships.some(
      (f) =>
        (f.user1 === user.uid && f.user2 === targetUid) ||
        (f.user2 === user.uid && f.user1 === targetUid)
    );
  }, [friendships, user?.uid, targetUid, isOwnProfile]);

  const incomingReqFromTarget = useMemo(() => {
    if (!targetUid || isOwnProfile) return null;
    return incomingRequests.find((r) => r.fromUid === targetUid) || null;
  }, [incomingRequests, targetUid, isOwnProfile]);

  const hasOutgoingReqToTarget = useMemo(() => {
    if (!targetUid || isOwnProfile) return false;
    return outgoingRequests.some((r) => r.toUid === targetUid);
  }, [outgoingRequests, targetUid, isOwnProfile]);

  const handleSendFriendToViewed = async () => {
    if (!user || !targetUid || isOwnProfile || friendActionBusy) return;
    setFriendActionBusy(true);
    setFeedback(null);
    try {
      await sendFriendRequest(user, {
        uid: targetUid,
        displayName: activeProfile?.displayName || 'لاعب نِزال',
        photoURL: activeProfile?.photoURL || '',
      });
      setFeedback({
        type: 'success',
        text: `تم إرسال طلب صداقة إلى ${activeProfile?.displayName || 'اللاعب'}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatSocialErrorMessage(err, 'تعذر إرسال طلب الصداقة.'),
      });
    } finally {
      setFriendActionBusy(false);
    }
  };

  const handleAcceptViewedFriend = async () => {
    if (!user || !incomingReqFromTarget || friendActionBusy) return;
    setFriendActionBusy(true);
    setFeedback(null);
    try {
      await acceptFriendRequest(user, incomingReqFromTarget);
      setFeedback({
        type: 'success',
        text: `أصبحتما أصدقاء مع ${activeProfile?.displayName || 'اللاعب'}!`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatSocialErrorMessage(err, 'تعذر قبول طلب الصداقة.'),
      });
    } finally {
      setFriendActionBusy(false);
    }
  };

  const ownRewardsState = useMemo(
    () =>
      isOwnProfile
        ? mergeRewardsSources(
            activeProfile?.rewards,
            loadLocalRewardsState(user?.uid)
          )
        : null,
    [isOwnProfile, activeProfile?.rewards, user?.uid]
  );

  const ownRewardsContext = useMemo(() => {
    if (!isOwnProfile) return null;
    return buildRewardsContext({
      matches,
      profile: activeProfile,
      friendsCount: ownFriendsCount,
      displayName: activeProfile?.displayName || user?.displayName,
    });
  }, [
    isOwnProfile,
    matches,
    activeProfile,
    ownFriendsCount,
    user?.displayName,
  ]);

  const ownClaimableCount = useMemo(() => {
    if (!isOwnProfile || !ownRewardsContext || !ownRewardsState) return 0;
    return evaluateAchievements(ownRewardsContext, ownRewardsState).filter(
      (e) => e.claimable
    ).length;
  }, [isOwnProfile, ownRewardsContext, ownRewardsState]);

  // Sign-in gate
  if (!user) {
    return (
      <div className="max-w-[700px] mx-auto px-3 sm:px-6 py-8 md:py-16 text-center space-y-6">
        <div className="w-16 h-16 rounded-3xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/20 dark:border-[#5CE0A4]/30 text-[#14543D] dark:text-[#5CE0A4] flex items-center justify-center mx-auto">
          <Sparkles className="w-8 h-8 text-[#F07842]" />
        </div>
        <div className="space-y-2">
          <h1 className="font-display text-2xl md:text-3xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            ملف اللاعب والإحصائيات
          </h1>
          <p className="text-sm text-[#52574E] dark:text-[#B5BFB7] max-w-md mx-auto">
            سجّل دخولك لتخصيص ملفك الشخصي، متابعة إحصائياتك وأدائك في المباريات، واستعراض ملفات اللاعبين الآخرين.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={onOpenAuthModal}
            className={`${UI_CLASSES.btnGreen} w-full sm:w-auto px-7 min-h-[46px] rounded-2xl`}
          >
            تسجيل الدخول / إنشاء حساب
          </button>
          <button
            type="button"
            onClick={onBack}
            className={`${UI_CLASSES.btnOutline} w-full sm:w-auto px-6 min-h-[46px] rounded-2xl text-[#52574E] dark:text-[#B5BFB7]`}
          >
            العودة للرئيسية
          </button>
        </div>
      </div>
    );
  }

  const resolvedDisplayName = isOwnProfile
    ? activeProfile?.displayName ||
      user.displayName ||
      user.email?.split('@')[0] ||
      'لاعب نِزال'
    : activeProfile?.displayName || 'لاعب نِزال';

  const resolvedPhotoURL = isOwnProfile
    ? activeProfile?.photoURL ?? user.photoURL ?? ''
    : activeProfile?.photoURL || '';

  const resolvedPreset = activeProfile?.avatarPreset || '';
  const effectivePresence: PresenceStatus = isOwnProfile
    ? resolveEffectivePresence(
        activeProfile || {
          presenceStatus: 'online',
          isExplicitlyOnline: true,
          lastHeartbeat: Date.now(),
        }
      )
    : resolveEffectivePresence(activeProfile);

  const visibleMainCategories = mainCategories.filter(
    (m) => m.isActive && !m.isDeleted
  );

  const nameValidationPreview = validatePlayerDisplayName(displayNameInput);

  const displayedRewardsState = isOwnProfile
    ? ownRewardsState
    : activeProfile?.rewards || null;
  const displayedLevelInfo = displayedRewardsState
    ? computeLevelFromXp(displayedRewardsState.xp)
    : computeLevelFromXp(0);
  const displayedTitleLabel = displayedRewardsState
    ? getTitleRewardLabel(displayedRewardsState.equippedTitleId) || 'لاعب نِزال'
    : 'لاعب نِزال';

  return (
    <div className="max-w-[1080px] mx-auto px-3 sm:px-6 py-5 md:py-10 space-y-6 md:space-y-8">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-3 rounded-xl text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] hover:text-[#14543D] dark:hover:text-[#5CE0A4] hover:bg-[#FFFFFF] dark:hover:bg-[#171E1A] border border-transparent hover:border-[#E5E8DD] dark:hover:border-[#2B3830] cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-4 h-4 rotate-180" />
          <span>العودة</span>
        </button>

        {!isOwnProfile && onOpenMyProfile && (
          <button
            type="button"
            onClick={onOpenMyProfile}
            className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 text-xs font-bold text-[#14543D] dark:text-[#5CE0A4] hover:bg-[#DDECE4] dark:hover:bg-[#1B4232] cursor-pointer transition-colors"
          >
            الانتقال إلى ملفي الشخصي
          </button>
        )}
      </div>

      {feedback && (
        <AlertBanner
          tone={feedback.type === 'success' ? 'success' : 'error'}
          onDismiss={() => setFeedback(null)}
        >
          {feedback.text}
        </AlertBanner>
      )}

      {!isOwnProfile && profileLoading && !activeProfile ? (
        <LoadingState message="جاري تحميل ملف اللاعب..." />
      ) : !isOwnProfile && !profileLoading && !activeProfile ? (
        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-8 text-center space-y-3">
          <div className="font-display text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            تعذر العثور على هذا الملف الشخصي
          </div>
          <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
            قد يكون اللاعب لم ينشئ ملفه العام بعد أو تم حذفه.
          </p>
        </div>
      ) : (
        <>
          {/* HERO IDENTITY CARD */}
          <section className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-5 sm:p-7 shadow-xs space-y-6">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5 min-w-0">
                <PlayerAvatar
                  displayName={resolvedDisplayName}
                  photoURL={resolvedPhotoURL}
                  avatarPreset={resolvedPreset}
                  frameId={displayedRewardsState?.equippedFrameId}
                  size="xl"
                />

                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                      {resolvedDisplayName}
                    </h1>

                    {isOwnProfile && isAdmin ? (
                      <StatusBadge tone="orange">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>مشرف</span>
                      </StatusBadge>
                    ) : (
                      <StatusBadge tone="green">
                        <span>{displayedTitleLabel}</span>
                      </StatusBadge>
                    )}

                    <StatusBadge tone={getPresenceTone(effectivePresence)}>
                      <Radio className="w-3 h-3" />
                      <span>{formatPresenceLabel(effectivePresence)}</span>
                    </StatusBadge>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-bold text-[#52574E] dark:text-[#B5BFB7]">
                    <span className="font-mono tabular-nums text-[#14543D] dark:text-[#5CE0A4]">
                      المستوى {displayedLevelInfo.level}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{displayedLevelInfo.rankLabel}</span>
                    {isOwnProfile && isAdmin && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{displayedTitleLabel}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {displayedRewardsState?.claimedAchievementIds?.length || 0} /{' '}
                      {getAllAchievements().length} إنجازاً
                    </span>
                  </div>

                  {displayedRewardsState?.pinnedBadgeIds &&
                    displayedRewardsState.pinnedBadgeIds.length > 0 && (
                      <div className="pt-0.5">
                        <PinnedBadgesRow
                          badgeIds={displayedRewardsState.pinnedBadgeIds}
                          size="sm"
                          showLabels
                        />
                      </div>
                    )}

                  {activeProfile?.bio ? (
                    <p className="text-sm text-[#52574E] dark:text-[#B5BFB7] max-w-2xl leading-relaxed break-words">
                      {activeProfile.bio}
                    </p>
                  ) : (
                    <p className="text-xs text-[#666B62] dark:text-[#8E9A92]">
                      {isOwnProfile
                        ? 'أضف نبذة قصيرة وفئتك المفضلة من زر "تعديل الملف الشخصي" ليتعرف عليك اللاعبون.'
                        : 'لم يضف هذا اللاعب نبذة شخصية بعد.'}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                    {activeProfile?.favoriteCategory && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#14543D] dark:text-[#5CE0A4] font-bold">
                        <Heart className="w-3.5 h-3.5 text-[#F07842]" />
                        <span>الفئة المفضلة: {activeProfile.favoriteCategory}</span>
                      </span>
                    )}

                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border text-xs font-bold ${
                        activeProfile?.acceptsInvites !== false
                          ? 'bg-[#EAF2EE]/75 dark:bg-[#143326]/75 border-[#14543D]/20 dark:border-[#5CE0A4]/25 text-[#14543D] dark:text-[#5CE0A4]'
                          : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {activeProfile?.acceptsInvites !== false ? (
                        <>
                          <Bell className="w-3.5 h-3.5" />
                          <span>يستقبل الدعوات</span>
                        </>
                      ) : (
                        <>
                          <BellOff className="w-3.5 h-3.5" />
                          <span>الدعوات متوقفة</span>
                        </>
                      )}
                    </span>

                    {isOwnProfile && user.email && (
                      <span
                        title="البريد الإلكتروني خاص بك ولا يظهر للآخرين"
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]"
                      >
                        <Lock className="w-3 h-3 text-[#666B62] dark:text-[#8E9A92]" />
                        <span dir="ltr">{user.email}</span>
                        <span className="text-[10px] text-[#666B62] dark:text-[#8E9A92]">
                          (خاص)
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {isOwnProfile ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        isEditing ? setIsEditing(false) : startEditing()
                      }
                      data-testid="toggle-edit-profile-btn"
                      className={`min-h-[44px] sm:min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                        isEditing
                          ? 'bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C] dark:text-[#F1F4EE]'
                          : 'bg-[#14543D] hover:bg-[#0E3F2D] text-white shadow-xs'
                      }`}
                    >
                      {isEditing ? (
                        <>
                          <X className="w-4 h-4" />
                          <span>إلغاء التعديل</span>
                        </>
                      ) : (
                        <>
                          <Edit3 className="w-4 h-4" />
                          <span>تعديل الملف الشخصي</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onNavigate('achievements')}
                      className="min-h-[44px] sm:min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FEF2EC] dark:bg-[#2F1D16] hover:bg-[#FDE5D9] dark:hover:bg-[#3A241B] border border-[#F07842]/30 text-xs font-bold text-[#C24B18] dark:text-[#F69B71] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Award className="w-4 h-4 text-[#F07842]" />
                      <span>المكافآت والإنجازات</span>
                      {ownClaimableCount > 0 && (
                        <span className="font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-[#F07842] text-white text-[10px] leading-none">
                          {ownClaimableCount}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onNavigate('leaderboard')}
                      className="min-h-[44px] sm:min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#143326] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trophy className="w-4 h-4 text-[#F07842]" />
                      <span>المتصدرون</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onNavigate('my_matches')}
                      className="min-h-[44px] sm:min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#143326] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Gamepad2 className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
                      <span>سجل مبارياتي</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onNavigate('friends')}
                      className="min-h-[44px] sm:min-h-[42px] px-3.5 py-2 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] hover:bg-[#EAF2EE] dark:hover:bg-[#143326] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Users className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
                      <span>الأصدقاء</span>
                    </button>
                  </>
                ) : (
                  <>
                    {isBlockedWithTarget ? (
                      <StatusBadge tone="danger">محظور</StatusBadge>
                    ) : isFriend ? (
                      <StatusBadge tone="green">
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>أصدقاء</span>
                      </StatusBadge>
                    ) : incomingReqFromTarget ? (
                      <button
                        type="button"
                        disabled={friendActionBusy}
                        onClick={() => void handleAcceptViewedFriend()}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <UserCheck className="w-4 h-4" />
                        <span>{friendActionBusy ? 'جاري القبول...' : 'قبول الصداقة'}</span>
                      </button>
                    ) : hasOutgoingReqToTarget ? (
                      <StatusBadge tone="neutral">
                        <Clock className="w-3.5 h-3.5" />
                        <span>تم إرسال طلب الصداقة</span>
                      </StatusBadge>
                    ) : (
                      <button
                        type="button"
                        disabled={friendActionBusy}
                        onClick={() => void handleSendFriendToViewed()}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>{friendActionBusy ? 'جاري الإرسال...' : 'إضافة صديق'}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* EDIT PROFILE FORM (ONLY FOR OWN PROFILE) */}
            {isOwnProfile && isEditing && (
              <form
                onSubmit={handleSaveProfile}
                className="pt-6 border-t border-[#E5E8DD] dark:border-[#2B3830] space-y-6"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      تعديل بيانات الملف الشخصي
                    </h2>
                    <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                      تظهر هذه المعلومات لأصدقائك واللاعبين في المنافسات الجماعية.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {/* Display Name */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="profile-display-name"
                      className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                    >
                      اسم العرض
                    </label>
                    <input
                      id="profile-display-name"
                      type="text"
                      value={displayNameInput}
                      onChange={(e) => setDisplayNameInput(e.target.value)}
                      maxLength={32}
                      placeholder="اكتب اسمك الظاهر للاعبين..."
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] focus:bg-[#FFFFFF] dark:focus:bg-[#171E1A] focus:border-[#F07842] focus:ring-2 focus:ring-[#F07842]/15 text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] outline-none transition-colors"
                    />
                    {!nameValidationPreview.valid && displayNameInput.trim().length > 0 && (
                      <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                        {nameValidationPreview.error}
                      </p>
                    )}
                  </div>

                  {/* Favorite Category */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="profile-favorite-category"
                      className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                    >
                      الفئة المفضلة
                    </label>
                    <select
                      id="profile-favorite-category"
                      value={favoriteCategoryInput}
                      onChange={(e) => setFavoriteCategoryInput(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] focus:bg-[#FFFFFF] dark:focus:bg-[#171E1A] focus:border-[#F07842] focus:ring-2 focus:ring-[#F07842]/15 text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] outline-none transition-colors"
                    >
                      <option value="">بدون تحديد</option>
                      {visibleMainCategories.map((cat) => (
                        <option key={cat.id} value={cat.name}>
                          {cat.name}
                        </option>
                      ))}
                      {favoriteCategoryInput &&
                        !visibleMainCategories.some(
                          (c) => c.name === favoriteCategoryInput
                        ) && (
                          <option value={favoriteCategoryInput}>
                            {favoriteCategoryInput}
                          </option>
                        )}
                    </select>
                  </div>

                  {/* Bio */}
                  <div className="md:col-span-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="profile-bio"
                        className="block text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]"
                      >
                        النبذة الشخصية
                      </label>
                      <span className="text-[11px] font-mono tabular-nums text-[#666B62] dark:text-[#8E9A92]">
                        {bioInput.length} / {PROFILE_BIO_MAX_LEN}
                      </span>
                    </div>
                    <textarea
                      id="profile-bio"
                      rows={2}
                      value={bioInput}
                      onChange={(e) =>
                        setBioInput(e.target.value.slice(0, PROFILE_BIO_MAX_LEN))
                      }
                      maxLength={PROFILE_BIO_MAX_LEN}
                      placeholder="نبذة قصيرة عنك أو شعارك في المنافسات..."
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#F7F8F1] dark:bg-[#1E2722] focus:bg-[#FFFFFF] dark:focus:bg-[#171E1A] focus:border-[#F07842] focus:ring-2 focus:ring-[#F07842]/15 text-sm text-[#1B1F1C] dark:text-[#F1F4EE] outline-none transition-colors resize-none"
                    />
                  </div>
                </div>

                {/* Avatar & Photo Selection */}
                <div className="p-4 sm:p-5 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <PlayerAvatar
                        displayName={displayNameInput || resolvedDisplayName}
                        photoURL={photoUrlInput}
                        avatarPreset={avatarPresetInput}
                        frameId={displayedRewardsState?.equippedFrameId}
                        size="md"
                      />
                      <div>
                        <div className="text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                          شعار اللاعب أو الصورة الشخصية
                        </div>
                        <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                          اختر أفاتار نِزال جاهزاً أو أضف رابط صورة (HTTPS).
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {avatarUploadSupported && (
                        <label className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                          <Upload className="w-3.5 h-3.5" />
                          <span>{uploadingAvatar ? 'جاري الرفع...' : 'رفع صورة'}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={uploadingAvatar}
                            onChange={handleUploadAvatarFile}
                            className="hidden"
                          />
                        </label>
                      )}
                      {photoUrlInput.trim() && (
                        <button
                          type="button"
                          onClick={() => setPhotoUrlInput('')}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-xs font-bold text-[#52574E] dark:text-[#B5BFB7] hover:text-rose-600 cursor-pointer transition-colors"
                        >
                          إزالة الصورة واستخدام الأفاتار
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 10 Curated Presets */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {AVATAR_PRESETS.map((preset) => {
                      const selected = avatarPresetInput === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setAvatarPresetInput(preset.id);
                            setPhotoUrlInput('');
                          }}
                          className={`p-2 rounded-xl border text-right flex items-center gap-2 cursor-pointer transition-all ${
                            selected && !photoUrlInput.trim()
                              ? 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#F07842] ring-2 ring-[#F07842]/20'
                              : 'bg-[#FFFFFF]/70 dark:bg-[#171E1A]/70 border-[#E5E8DD] dark:border-[#2B3830] hover:border-[#14543D]/40'
                          }`}
                        >
                          <PlayerAvatar avatarPreset={preset.id} size="sm" />
                          <span className="text-[11px] font-bold text-[#1B1F1C] dark:text-[#F1F4EE] truncate">
                            {preset.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Optional HTTPS URL */}
                  <div className="space-y-1">
                    <label
                      htmlFor="profile-photo-url"
                      className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#52574E] dark:text-[#B5BFB7]"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-[#F07842]" />
                      <span>أو رابط صورة خارجية (اختياري)</span>
                    </label>
                    <input
                      id="profile-photo-url"
                      type="url"
                      dir="ltr"
                      value={photoUrlInput}
                      onChange={(e) => setPhotoUrlInput(e.target.value)}
                      placeholder="https://example.com/avatar.png"
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-[#E5E8DD] dark:border-[#2B3830] bg-[#FFFFFF] dark:bg-[#171E1A] focus:border-[#F07842] text-xs font-mono text-[#1B1F1C] dark:text-[#F1F4EE] outline-none"
                    />
                  </div>
                </div>

                {/* Accepts Invites Toggle */}
                <div className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830]">
                  <div className="space-y-0.5">
                    <div className="text-xs sm:text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      استقبال دعوات اللعب والمشاهدة
                    </div>
                    <div className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
                      اسمح لأصدقائك بدعوتك مباشرة إلى غرف المنافسة أونلاين.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={acceptsInvitesInput}
                    onClick={() => setAcceptsInvitesInput((prev) => !prev)}
                    className={`min-w-[64px] min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 ${
                      acceptsInvitesInput
                        ? 'bg-[#14543D] border-[#14543D] text-white'
                        : 'bg-[#FFFFFF] dark:bg-[#171E1A] border-[#E5E8DD] dark:border-[#2B3830] text-[#52574E] dark:text-[#B5BFB7]'
                    }`}
                  >
                    {acceptsInvitesInput ? 'مفعّل' : 'متوقف'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    className={`${UI_CLASSES.btnNeutral} text-xs`}
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={savingProfile || !nameValidationPreview.valid}
                    data-testid="save-profile-btn"
                    className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#F07842] hover:bg-[#D9632E] disabled:opacity-55 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors shadow-xs"
                  >
                    <Check className="w-4 h-4" />
                    <span>{savingProfile ? 'جاري الحفظ...' : 'حفظ التعديلات'}</span>
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* REWARDS & ACHIEVEMENTS SUMMARY CARD */}
          {isOwnProfile && displayedRewardsState && (
            <section className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-5 sm:p-7 shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/30 flex items-center justify-center shrink-0">
                    <Award className="w-5 h-5 text-[#F07842]" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                      المكافآت والإنجازات
                    </h2>
                    <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                      {ownClaimableCount > 0
                        ? `لديك ${ownClaimableCount} مكافأة جاهزة للاستلام الآن!`
                        : `المستوى ${displayedLevelInfo.level} · ${displayedRewardsState.rewardPoints.toLocaleString('en-US')} نقطة نِزال متاحة للاستبدال.`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate('achievements')}
                  className="min-h-[44px] sm:min-h-[40px] px-5 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors shrink-0 shadow-xs"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {ownClaimableCount > 0
                      ? `استلام المكافآت (${ownClaimableCount})`
                      : 'فتح صفحة المكافآت'}
                  </span>
                </button>
              </div>

              <div className="space-y-1.5 pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830]">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-[#1B1F1C] dark:text-[#F1F4EE]">
                    {displayedLevelInfo.isMaxLevel
                      ? 'المستوى الأقصى'
                      : `التقدّم للمستوى ${displayedLevelInfo.level + 1}`}
                  </span>
                  <span className="font-mono tabular-nums text-[#52574E] dark:text-[#B5BFB7]">
                    {displayedLevelInfo.progressPct}% ({displayedLevelInfo.totalXp.toLocaleString('en-US')} خبرة)
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[#F3F5E9] dark:bg-[#1E2722] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-l from-[#F07842] to-[#14543D] transition-all duration-300"
                    style={{ width: `${displayedLevelInfo.progressPct}%` }}
                  />
                </div>
              </div>
            </section>
          )}

          {/* PUBLIC STATS SECTION */}
          <section className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-5 sm:p-7 space-y-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E5E8DD] dark:border-[#2B3830] pb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/20 dark:border-[#5CE0A4]/30 flex items-center justify-center">
                  <Gamepad2 className="w-4 h-4 text-[#F07842]" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                    الإحصائيات العامة
                  </h2>
                  <p className="text-xs text-[#52574E] dark:text-[#B5BFB7]">
                    {isOwnProfile
                      ? 'تُحدّث تلقائياً من سجل مبارياتك وتظهر في ملفك للاعبين الآخرين.'
                      : `ملخص إنجازات ${resolvedDisplayName} في نِزال.`}
                  </p>
                </div>
              </div>
            </div>

            {isOwnProfile && matchesLoading && !displayedStats ? (
              <LoadingState message="جاري حساب إحصائياتك..." />
            ) : (
              <PlayerPublicStatsGrid
                stats={displayedStats}
                isOwnProfile={isOwnProfile}
              />
            )}
          </section>

          {/* DETAILED ANALYTICS CHARTS FOR OWN PROFILE */}
          {isOwnProfile && matches.length > 0 && (
            <UserMatchesStats matches={matches} />
          )}
        </>
      )}
    </div>
  );
};
