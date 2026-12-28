import { useState, useEffect, useCallback } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt: () => Promise<void>;
}

export type InstallGuideModalType = 'none' | 'ios' | 'guide';

const DISMISS_STORAGE_KEY = 'nizal_pwa_install_dismissed_at_v1';
const DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// Shared module-level state so all buttons (including mobile drawer before closing)
// control a single root modal instance and share early beforeinstallprompt events.
let earlyDeferredPrompt: BeforeInstallPromptEvent | null = null;
let sharedActiveModal: InstallGuideModalType = 'none';
let sharedIsInstalled = false;
let sharedBannerDismissed = false;

const promptSubscribers = new Set<(e: BeforeInstallPromptEvent | null) => void>();
const modalSubscribers = new Set<(modal: InstallGuideModalType) => void>();
const installedSubscribers = new Set<(installed: boolean) => void>();
const dismissSubscribers = new Set<(dismissed: boolean) => void>();

function setGlobalActiveModal(modal: InstallGuideModalType) {
  sharedActiveModal = modal;
  modalSubscribers.forEach((cb) => cb(modal));
}

function setGlobalInstalled(installed: boolean) {
  sharedIsInstalled = installed;
  installedSubscribers.forEach((cb) => cb(installed));
}

function setGlobalBannerDismissed(dismissed: boolean) {
  sharedBannerDismissed = dismissed;
  dismissSubscribers.forEach((cb) => cb(dismissed));
}

function checkStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    window.matchMedia?.('(display-mode: minimal-ui)')?.matches === true ||
    window.matchMedia?.('(display-mode: fullscreen)')?.matches === true ||
    window.matchMedia?.('(display-mode: window-controls-overlay)')?.matches === true ||
    nav.standalone === true
  );
}

function checkIsIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isAppleMobile = /iphone|ipad|ipod/i.test(ua);
  const isIPadOS =
    navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return isAppleMobile || isIPadOS;
}

function checkIsIOSNonSafari(): boolean {
  if (!checkIsIOS() || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isThirdPartyBrowser =
    /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|YaBrowser|Instagram|FBAN|FBAV|Line|Snapchat|Twitter|MicroMessenger/i.test(
      ua
    );
  const hasSafariToken = /Safari/i.test(ua);
  return isThirdPartyBrowser || !hasSafariToken;
}

function checkIsAndroid(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

function checkIsInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function isBannerDismissedRecently(): boolean {
  try {
    const raw = localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined') {
  sharedIsInstalled = checkStandaloneMode();
  sharedBannerDismissed = isBannerDismissedRecently();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    earlyDeferredPrompt = e as BeforeInstallPromptEvent;
    promptSubscribers.forEach((cb) => cb(earlyDeferredPrompt));
    if (!checkStandaloneMode()) {
      setGlobalInstalled(false);
    }
  });

  window.addEventListener('appinstalled', () => {
    earlyDeferredPrompt = null;
    promptSubscribers.forEach((cb) => cb(null));
    setGlobalInstalled(true);
    setGlobalActiveModal('none');
  });
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(() => earlyDeferredPrompt);
  const [isInstalled, setIsInstalled] = useState<boolean>(
    () => sharedIsInstalled || checkStandaloneMode()
  );
  const [isIOS] = useState<boolean>(checkIsIOS);
  const [isIOSNonSafari] = useState<boolean>(checkIsIOSNonSafari);
  const [isAndroid] = useState<boolean>(checkIsAndroid);
  const [isInIframe] = useState<boolean>(checkIsInIframe);
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(
    () => sharedBannerDismissed || isBannerDismissedRecently()
  );
  const [activeModal, setActiveModalState] = useState<InstallGuideModalType>(
    () => sharedActiveModal
  );

  useEffect(() => {
    let mounted = true;
    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');

    const handleDisplayChange = () => {
      if (mounted) {
        setGlobalInstalled(checkStandaloneMode());
      }
    };

    const handlePromptUpdate = (evt: BeforeInstallPromptEvent | null) => {
      if (mounted) {
        setDeferredPrompt(evt);
      }
    };

    const handleModalUpdate = (modal: InstallGuideModalType) => {
      if (mounted) {
        setActiveModalState(modal);
      }
    };

    const handleInstalledUpdate = (installed: boolean) => {
      if (mounted) {
        setIsInstalled(installed);
      }
    };

    const handleDismissUpdate = (dismissed: boolean) => {
      if (mounted) {
        setBannerDismissed(dismissed);
      }
    };

    promptSubscribers.add(handlePromptUpdate);
    modalSubscribers.add(handleModalUpdate);
    installedSubscribers.add(handleInstalledUpdate);
    dismissSubscribers.add(handleDismissUpdate);

    if (earlyDeferredPrompt) {
      setDeferredPrompt((prev) => prev ?? earlyDeferredPrompt);
    }

    // Check installed related apps on supporting browsers (Chrome/Android)
    const navWithRelated = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ platform?: string }>>;
    };
    if (typeof navWithRelated.getInstalledRelatedApps === 'function') {
      navWithRelated
        .getInstalledRelatedApps()
        .then((apps) => {
          if (mounted && Array.isArray(apps) && apps.length > 0) {
            setGlobalInstalled(true);
          }
        })
        .catch(() => {
          // ignore if unsupported or blocked
        });
    }

    mediaQuery?.addEventListener?.('change', handleDisplayChange);

    return () => {
      mounted = false;
      promptSubscribers.delete(handlePromptUpdate);
      modalSubscribers.delete(handleModalUpdate);
      installedSubscribers.delete(handleInstalledUpdate);
      dismissSubscribers.delete(handleDismissUpdate);
      mediaQuery?.removeEventListener?.('change', handleDisplayChange);
    };
  }, []);

  const canPromptNative = Boolean(deferredPrompt) && !isInstalled;
  const shouldShowHeaderButton = !isInstalled;
  const canShowInstallOption = !isInstalled && (canPromptNative || isIOS);
  const shouldShowBanner = canShowInstallOption && !bannerDismissed && !isInIframe;

  const showIOSModal = activeModal === 'ios';
  const showBrowserGuideModal = activeModal === 'guide';

  const setShowIOSModal = useCallback((open: boolean) => {
    setGlobalActiveModal(open ? 'ios' : 'none');
  }, []);

  const setShowBrowserGuideModal = useCallback((open: boolean) => {
    setGlobalActiveModal(open ? 'guide' : 'none');
  }, []);

  const openInstallGuide = useCallback(() => {
    setGlobalActiveModal(isIOS ? 'ios' : 'guide');
  }, [isIOS]);

  const closeInstallModals = useCallback(() => {
    setGlobalActiveModal('none');
  }, []);

  const triggerInstall = useCallback(async (): Promise<
    'accepted' | 'dismissed' | 'ios-guide' | 'browser-guide' | 'already-installed'
  > => {
    if (isInstalled) return 'already-installed';

    const activePrompt = deferredPrompt || earlyDeferredPrompt;
    if (activePrompt) {
      try {
        await activePrompt.prompt();
        const { outcome } = await activePrompt.userChoice;
        earlyDeferredPrompt = null;
        promptSubscribers.forEach((cb) => cb(null));
        setDeferredPrompt(null);
        if (outcome === 'accepted') {
          setGlobalInstalled(true);
          setGlobalActiveModal('none');
        }
        return outcome;
      } catch {
        // Fall through to helpful guide modal if browser rejected prompt call
      }
    }

    if (isIOS) {
      setGlobalActiveModal('ios');
      return 'ios-guide';
    }

    setGlobalActiveModal('guide');
    return 'browser-guide';
  }, [deferredPrompt, isInstalled, isIOS]);

  const dismissBanner = useCallback(() => {
    setGlobalBannerDismissed(true);
    try {
      localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // ignore storage errors
    }
  }, []);

  return {
    isInstalled,
    isIOS,
    isIOSNonSafari,
    isAndroid,
    isInIframe,
    canPromptNative,
    shouldShowHeaderButton,
    canShowInstallOption,
    shouldShowBanner,
    showIOSModal,
    setShowIOSModal,
    showBrowserGuideModal,
    setShowBrowserGuideModal,
    openInstallGuide,
    closeInstallModals,
    triggerInstall,
    dismissBanner,
  };
}
