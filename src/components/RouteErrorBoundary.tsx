import React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { isDynamicImportFetchError } from '../utils/lazyWithRetry';
import { UI_CLASSES } from './ui';

interface RouteErrorBoundaryProps {
  resetKey?: string;
  onNavigateHome?: () => void;
  children: React.ReactNode;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
  error: unknown;
}

export class RouteErrorBoundary extends React.Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  constructor(props: RouteErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: unknown): RouteErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('Page render/load error caught by RouteErrorBoundary:', error, info);
  }

  componentDidUpdate(prevProps: RouteErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, error: null });
    }
  }

  private handleRetry = () => {
    if (isDynamicImportFetchError(this.state.error) && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, error: null });
  };

  private handleGoHome = () => {
    this.setState({ hasError: false, error: null });
    this.props.onNavigateHome?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isChunkError = isDynamicImportFetchError(this.state.error);

    return (
      <div className="max-w-[560px] mx-auto px-4 py-12 md:py-20" dir="rtl">
        <div className="bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-[#FEF2EC] dark:bg-[#2F1D16] border border-[#F07842]/30 text-[#F07842] flex items-center justify-center mx-auto">
            <AlertTriangle className="w-7 h-7" />
          </div>

          <div className="space-y-2">
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#1B1F1C] dark:text-[#F1F4EE]">
              {isChunkError
                ? 'تعذّر تحميل هذه الصفحة مؤقتاً'
                : 'حدث خطأ غير متوقع في الصفحة'}
            </h2>
            <p className="text-xs sm:text-sm text-[#52574E] dark:text-[#B5BFB7] leading-relaxed">
              {isChunkError
                ? 'قد يكون هناك تحديث جديد للتطبيق أو انقطاع لحظي في الاتصال. أعد المحاولة الآن للمتابعة.'
                : 'نعتذر عن هذا الخلل. يمكنك إعادة المحاولة أو العودة إلى الصفحة الرئيسية.'}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className={`${UI_CLASSES.btnGreen} w-full sm:w-auto text-xs sm:text-sm`}
            >
              <RotateCcw className="w-4 h-4" />
              <span>إعادة المحاولة</span>
            </button>

            {this.props.onNavigateHome && (
              <button
                type="button"
                onClick={this.handleGoHome}
                className={`${UI_CLASSES.btnOutline} w-full sm:w-auto text-xs sm:text-sm`}
              >
                <Home className="w-4 h-4 text-[#F07842]" />
                <span>العودة للرئيسية</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
