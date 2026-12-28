import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Monitor,
  MonitorDown,
  MoreVertical,
  PlusSquare,
  RefreshCw,
  Share,
  Smartphone,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { ModalShell, UI_CLASSES } from './ui';

export type PWAInstallButtonVariant = 'header' | 'drawer' | 'footer' | 'inline';

interface PWAInstallButtonProps {
  variant?: PWAInstallButtonVariant;
  onAction?: () => void;
}

type PlatformTab = 'android' | 'ios' | 'desktop';

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  onAction,
}) => {
  const {
    shouldShowHeaderButton,
    canPromptNative,
    isIOS,
    triggerInstall,
  } = usePWAInstall();

  if (!shouldShowHeaderButton) return null;

  const handleClick = () => {
    onAction?.();
    void triggerInstall();
  };

  if (variant === 'drawer') {
    return (
      <button
        type="button"
        onClick={handleClick}
        data-testid="drawer-pwa-install-btn"
        className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] text-white text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors"
      >
        <span className="flex items-center gap-2">
          <Download className="w-4 h-4 text-[#F07842] shrink-0" />
          <span>تنزيل وتثبيت التطبيق</span>
        </span>
        <span className="text-[10px] font-semibold text-white/85">
          {canPromptNative ? 'تثبيت مباشر' : 'PWA'}
        </span>
      </button>
    );
  }

  if (variant === 'footer') {
    return (
      <button
        type="button"
        onClick={handleClick}
        data-testid="footer-pwa-install-btn"
        className="group inline-flex items-center gap-2 min-h-[44px] sm:min-h-[36px] text-[#C5CBBF] hover:text-[#F07842] transition-all duration-200 hover:-translate-x-1 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4] group-hover:text-[#F07842] transition-colors shrink-0" />
        <span>تثبيت التطبيق (PWA)</span>
      </button>
    );
  }

  if (variant === 'inline') {
    return (
      <button
        type="button"
        onClick={handleClick}
        data-testid="hero-pwa-install-btn"
        className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3 py-1 rounded-xl bg-[#EAF2EE] dark:bg-[#143326] hover:bg-[#DDECE4] dark:hover:bg-[#1B4232] border border-[#14543D]/20 dark:border-[#5CE0A4]/30 text-[#14543D] dark:text-[#5CE0A4] font-bold transition-colors cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 text-[#F07842] shrink-0" />
        <span>{canPromptNative ? 'تثبيت التطبيق الآن' : 'تثبيت التطبيق على جهازك'}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      data-testid="navbar-pwa-install-btn"
      title={
        isIOS
          ? 'تعليمات إضافة تطبيق نِزال إلى الشاشة الرئيسية'
          : canPromptNative
          ? 'تثبيت تطبيق نِزال على جهازك مباشرة'
          : 'تنزيل وتثبيت تطبيق نِزال (PWA)'
      }
      aria-label="تنزيل التطبيق"
      className="inline-flex items-center justify-center gap-1.5 min-w-[36px] min-h-[36px] sm:min-h-[40px] px-2 sm:px-3.5 py-1.5 rounded-xl bg-[#14543D] hover:bg-[#0E3F2D] active:scale-[0.98] text-white border border-[#14543D] dark:border-[#5CE0A4]/50 text-xs font-bold shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
    >
      <span className="hidden sm:inline">تنزيل التطبيق</span>
      <Download className="w-4 h-4 text-[#F07842] shrink-0" />
    </button>
  );
};

export const NavbarPWAInstallButton = PWAInstallButton;

export const PWAInstallBanner: React.FC = () => {
  const {
    shouldShowBanner,
    isIOS,
    canPromptNative,
    isInIframe,
    isIOSNonSafari,
    isAndroid,
    triggerInstall,
    dismissBanner,
    showIOSModal,
    showBrowserGuideModal,
    closeInstallModals,
  } = usePWAInstall();

  const isGuideOpen = showIOSModal || showBrowserGuideModal;

  return (
    <>
      {shouldShowBanner && (
        <div
          role="region"
          aria-label="تثبيت تطبيق نِزال"
          className="fixed bottom-[68px] sm:bottom-4 left-3 right-3 sm:left-6 sm:right-auto sm:max-w-sm z-40 bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 rounded-2xl p-4 shadow-xl flex items-start gap-3"
        >
          <div className="w-11 h-11 rounded-xl bg-[#14543D] flex items-center justify-center shrink-0 overflow-hidden p-1">
            <img
              src="/pwa-192x192.png"
              alt="أيقونة نِزال"
              className="w-full h-full object-contain"
            />
          </div>

          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
                  ثبّت تطبيق نِزال على جهازك
                </h3>
                <p className="text-xs text-[#52574E] dark:text-[#B5BFB7] leading-relaxed">
                  {isIOS
                    ? 'أضفه إلى الشاشة الرئيسية للعب المحلي دون إنترنت بملء الشاشة.'
                    : 'وصول أسرع وتجربة تطبيق متكاملة مع اللعب المحلي دون إنترنت.'}
                </p>
              </div>
              <button
                type="button"
                onClick={dismissBanner}
                aria-label="إغلاق إشعار التثبيت"
                className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-xl text-[#52574E] dark:text-[#B5BFB7] hover:bg-[#F3F5E9] dark:hover:bg-[#1E2722] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] cursor-pointer shrink-0 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void triggerInstall()}
                className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{canPromptNative ? 'تثبيت الآن' : 'طريقة التثبيت'}</span>
              </button>
              <button
                type="button"
                onClick={dismissBanner}
                className="min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE] hover:bg-[#F3F5E9] dark:hover:bg-[#1E2722] cursor-pointer transition-colors"
              >
                لاحقاً
              </button>
            </div>
          </div>
        </div>
      )}

      {isGuideOpen && (
        <UnifiedPWAInstallModal
          defaultPlatform={isIOS ? 'ios' : isAndroid ? 'android' : 'desktop'}
          canPromptNative={canPromptNative}
          isInIframe={isInIframe}
          isIOSNonSafari={isIOSNonSafari}
          onDirectInstall={() => void triggerInstall()}
          onClose={closeInstallModals}
        />
      )}
    </>
  );
};

interface UnifiedPWAInstallModalProps {
  defaultPlatform: PlatformTab;
  canPromptNative: boolean;
  isInIframe: boolean;
  isIOSNonSafari: boolean;
  onDirectInstall: () => void;
  onClose: () => void;
}

const UnifiedPWAInstallModal: React.FC<UnifiedPWAInstallModalProps> = ({
  defaultPlatform,
  canPromptNative,
  isInIframe,
  isIOSNonSafari,
  onDirectInstall,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<PlatformTab>(defaultPlatform);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    setActiveTab(defaultPlatform);
  }, [defaultPlatform]);

  const currentUrl =
    typeof window !== 'undefined' ? window.location.href : '';

  const handleCopyUrl = async () => {
    if (!currentUrl) return;
    try {
      await navigator.clipboard.writeText(currentUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      try {
        const input = document.createElement('input');
        input.value = currentUrl;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        setCopiedUrl(true);
        window.setTimeout(() => setCopiedUrl(false), 2500);
      } catch {
        // ignore if clipboard blocked
      }
    }
  };

  const tabs: { id: PlatformTab; label: string; icon: React.ReactNode }[] = [
    {
      id: 'android',
      label: 'أندرويد',
      icon: <Smartphone className="w-3.5 h-3.5" />,
    },
    {
      id: 'ios',
      label: 'آيفون وآيباد',
      icon: <Share className="w-3.5 h-3.5" />,
    },
    {
      id: 'desktop',
      label: 'الكمبيوتر',
      icon: <Monitor className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <ModalShell
      isOpen={true}
      onClose={onClose}
      title="تثبيت تطبيق نِزال على جهازك"
      subtitle="تشغيل فوري من الشاشة الرئيسية ولعب محلي دون إنترنت"
      icon={
        <div className="w-9 h-9 rounded-xl bg-[#14543D] flex items-center justify-center p-1 overflow-hidden shrink-0">
          <img
            src="/pwa-192x192.png"
            alt="شعار نِزال"
            className="w-full h-full object-contain"
          />
        </div>
      }
      headerTone="light"
      maxWidth="lg"
      bodyClassName="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1"
      footer={
        <div className="flex items-center justify-between gap-2">
          {canPromptNative ? (
            <button
              type="button"
              onClick={onDirectInstall}
              className={`${UI_CLASSES.btnPrimary} flex-1 text-xs sm:text-sm`}
            >
              <Download className="w-4 h-4" />
              <span>تثبيت نِزال الآن</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className={`${canPromptNative ? UI_CLASSES.btnNeutral : UI_CLASSES.btnGreen} ${
              canPromptNative ? '' : 'w-full'
            } text-xs sm:text-sm`}
          >
            {canPromptNative ? 'إغلاق' : 'حسناً، فهمت'}
          </button>
        </div>
      }
    >
      {/* Direct Native Install Banner */}
      {canPromptNative && (
        <div className="p-4 rounded-2xl bg-[#EAF2EE] dark:bg-[#143326] border border-[#14543D]/25 dark:border-[#5CE0A4]/30 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#14543D] text-white flex items-center justify-center shrink-0">
              <MonitorDown className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="font-display text-sm font-bold text-[#14543D] dark:text-[#5CE0A4]">
                التثبيت المباشر متاح الآن
              </h3>
              <p className="text-xs text-[#1B1F1C]/85 dark:text-[#D5DDD7] leading-relaxed">
                متصفحك يدعم التثبيت الفوري بنقرة واحدة ليظهر نِزال كتطبيق مستقل على جهازك.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onDirectInstall}
            data-testid="modal-direct-pwa-install-btn"
            className={`${UI_CLASSES.btnPrimary} w-full text-sm`}
          >
            <Download className="w-4 h-4" />
            <span>تثبيت نِزال الآن</span>
          </button>
        </div>
      )}

      {/* Embedded Preview / Iframe Notice */}
      {isInIframe && (
        <div className="p-3.5 rounded-2xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/35 space-y-3">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm text-[#1B1F1C] dark:text-[#F1F4EE] leading-relaxed">
            <ExternalLink className="w-4 h-4 text-[#F07842] shrink-0 mt-0.5" />
            <span>
              أنت تتصفح التطبيق حالياً داخل نافذة معاينة مضمّنة. لتفعيل التثبيت المباشر، افتح نِزال في علامة تبويب مستقلة في المتصفح:
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {currentUrl && (
              <a
                href={currentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>فتح في علامة تبويب مستقلة</span>
              </a>
            )}
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FFFFFF] dark:bg-[#1E2722] hover:bg-[#F3F5E9] dark:hover:bg-[#26322B] border border-[#E5E8DD] dark:border-[#2B3830] text-[#1B1F1C] dark:text-[#F1F4EE] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {copiedUrl ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#14543D] dark:text-[#5CE0A4]" />
                  <span>تم نسخ الرابط!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[#F07842]" />
                  <span>نسخ رابط التطبيق</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Platform Switcher Tabs */}
      <div className="space-y-3">
        <div
          role="tablist"
          aria-label="اختر نوع الجهاز"
          className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-[#F3F5E9] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830]"
        >
          {tabs.map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[40px] px-2.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#14543D] text-white shadow-xs'
                    : 'text-[#52574E] dark:text-[#B5BFB7] hover:text-[#1B1F1C] dark:hover:text-[#F1F4EE]'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Android Steps */}
        {activeTab === 'android' && (
          <div className="space-y-3">
            <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7] leading-relaxed">
              لتثبيت تطبيق نِزال على أجهزة <strong>Android</strong> عبر متصفح Chrome أو Samsung Internet:
            </p>
            <ol className="space-y-2.5 text-xs sm:text-sm text-[#1B1F1C] dark:text-[#F1F4EE]">
              <li className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#14543D] text-white font-mono font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span className="flex items-center gap-1.5 flex-wrap">
                  افتح قائمة المتصفح <MoreVertical className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4] inline" /> في أعلى الشاشة.
                </span>
              </li>
              <li className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#F07842] text-white font-mono font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <span>
                  اختر <strong>«تثبيت التطبيق»</strong> أو <strong>«إضافة إلى الشاشة الرئيسية»</strong> (Install App / Add to Home Screen).
                </span>
              </li>
              <li className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#14543D] text-white font-mono font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <span>
                  اضغط <strong>«تثبيت» (Install)</strong> ليُضاف نِزال كتطبيق مستقل على هاتفك.
                </span>
              </li>
            </ol>
          </div>
        )}

        {/* iOS Steps */}
        {activeTab === 'ios' && (
          <div className="space-y-3">
            {isIOSNonSafari && (
              <div className="p-3.5 rounded-2xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/35 space-y-2.5">
                <p className="text-xs sm:text-sm text-[#1B1F1C] dark:text-[#F1F4EE] leading-relaxed font-medium">
                  يبدو أنك تستخدم متصفحاً غير Safari (أو متصفحاً داخلياً). يتطلب نظام iOS فتح الرابط في <strong>Safari</strong> لتفعيل خيار الإضافة للشاشة الرئيسية.
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F07842] hover:bg-[#D9632E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>تم نسخ الرابط — الصقه في Safari</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>نسخ الرابط لفتحه في Safari</span>
                    </>
                  )}
                </button>
              </div>
            )}

            <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7] leading-relaxed">
              لتثبيت نِزال كتطبيق بملء الشاشة على <strong>iPhone و iPad</strong> عبر متصفح <strong>Safari</strong>:
            </p>
            <ol className="space-y-2.5 text-xs sm:text-sm text-[#1B1F1C] dark:text-[#F1F4EE]">
              <li className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#14543D] text-white font-mono font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span className="flex items-center gap-1.5 flex-wrap">
                  اضغط على زر <strong>المشاركة</strong> <Share className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4] inline" /> في شريط متصفح Safari.
                </span>
              </li>
              <li className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#F07842] text-white font-mono font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <span className="flex items-center gap-1.5 flex-wrap">
                  مرّر للأسفل واختر <strong>إضافة إلى الصفحة الرئيسية</strong> <PlusSquare className="w-4 h-4 text-[#F07842] inline" /> (Add to Home Screen).
                </span>
              </li>
              <li className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#14543D] text-white font-mono font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <span>
                  اضغط <strong>إضافة (Add)</strong> في الزاوية العلوية ليظهر تطبيق نِزال على شاشتك.
                </span>
              </li>
            </ol>
          </div>
        )}

        {/* Desktop Steps */}
        {activeTab === 'desktop' && (
          <div className="space-y-3">
            <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7] leading-relaxed">
              لتثبيت نِزال كتطبيق سطح مكتب مستقل على <strong>Windows أو macOS</strong> عبر Chrome أو Edge:
            </p>
            <ol className="space-y-2.5 text-xs sm:text-sm text-[#1B1F1C] dark:text-[#F1F4EE]">
              <li className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#14543D] text-white font-mono font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span className="flex items-center gap-1.5 flex-wrap">
                  ابحث عن أيقونة التثبيت <MonitorDown className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4] inline" /> في طرف شريط العنوان، أو افتح قائمة المتصفح <MoreVertical className="w-4 h-4 text-[#52574E] dark:text-[#B5BFB7] inline" />.
                </span>
              </li>
              <li className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#F07842] text-white font-mono font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <span>
                  اختر <strong>«تثبيت نِزال»</strong> (Install Nizal) أو من القائمة الفرعية <strong>Save and share → Install page as app</strong>.
                </span>
              </li>
              <li className="p-3 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-3">
                <span className="w-7 h-7 rounded-lg bg-[#14543D] text-white font-mono font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <span>
                  أكّد التثبيت ليُفتح نِزال في نافذة تطبيق خاصة وسريعة الوصول من سطح المكتب.
                </span>
              </li>
            </ol>
          </div>
        )}
      </div>

      {/* Benefits Summary Row */}
      <div className="pt-2 border-t border-[#E5E8DD] dark:border-[#2B3830] grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div className="p-2.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#F07842] shrink-0" />
          <span className="text-[11px] font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            تشغيل من الشاشة الرئيسية
          </span>
        </div>
        <div className="p-2.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-2">
          <WifiOff className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4] shrink-0" />
          <span className="text-[11px] font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            اللعب المحلي دون إنترنت
          </span>
        </div>
        <div className="p-2.5 rounded-xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] flex items-center gap-2">
          <RefreshCw className="w-4 h-4 text-[#F07842] shrink-0" />
          <span className="text-[11px] font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
            تحديثات تلقائية فورية
          </span>
        </div>
      </div>
    </ModalShell>
  );
};

export const IOSInstallGuideModal: React.FC<{ onClose: () => void }> = ({
  onClose,
}) => (
  <UnifiedPWAInstallModal
    defaultPlatform="ios"
    canPromptNative={false}
    isInIframe={false}
    isIOSNonSafari={false}
    onDirectInstall={() => {}}
    onClose={onClose}
  />
);

export default PWAInstallButton;
