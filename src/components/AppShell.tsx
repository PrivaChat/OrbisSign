import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, CheckCircle2, Info, Plus, RefreshCw, WifiOff, X } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { TranslationBundle } from '../i18n/translations';
import type { AppTab, SyncErrorState, ToastMessage, UserProfile } from '../types/orbis';
import { BottomNavigation } from './BottomNavigation';
import { OrbisMark, PWAInstallButton } from './OrbisMark';
import { Sidebar } from './Sidebar';

interface AppShellProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onOpenImporter: () => void;
  user: UserProfile | null;
  labels: TranslationBundle['nav'];
  certCount: number;
  toasts: ToastMessage[];
  onDismissToast: (id: string) => void;
  syncError: SyncErrorState | null;
  syncRetrying: boolean;
  onRetrySync: () => void;
  onDismissSyncError: () => void;
  isPreviewMode: boolean;
  onSignInFromPreview?: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  onOpenImporter,
  user,
  labels,
  certCount,
  toasts,
  onDismissToast,
  syncError,
  syncRetrying,
  onRetrySync,
  onDismissSyncError,
  isPreviewMode,
  onSignInFromPreview,
  children,
}) => {
  const isOnline = useOnlineStatus();

  const currentTitle =
    activeTab === 'dashboard'
      ? labels.dashboard
      : activeTab === 'certificates'
        ? labels.certificates
        : activeTab === 'signing'
          ? labels.signing
          : activeTab === 'history'
            ? labels.history
            : labels.settings;

  return (
    <div className="min-h-screen liquid-glass-backdrop text-white flex flex-col lg:flex-row">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={onSelectTab}
        onOpenImporter={onOpenImporter}
        user={user}
        labels={labels}
        certCount={certCount}
        isPreviewMode={isPreviewMode}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile Liquid Glass Header */}
        <header className="lg:hidden sticky top-0 z-30 liquid-glass-bar pt-safe">
          <div className="h-[54px] px-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <OrbisMark size={30} />
              <span className="text-base font-semibold tracking-tight text-white truncate">
                {currentTitle}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={onOpenImporter}
                aria-label="Import Certificate"
                className="min-h-[40px] min-w-[40px] rounded-full orbis-gradient text-white flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
              >
                <Plus className="w-5 h-5" />
              </button>
            </div>
          </div>
        </header>

        {/* Desktop Liquid Glass Top Bar */}
        <header className="hidden lg:flex items-center justify-between px-8 py-4 sticky top-0 z-20 liquid-glass-bar">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-white">{currentTitle}</h1>
          </div>

          <div className="flex items-center gap-3">
            {isPreviewMode && onSignInFromPreview && (
              <button
                type="button"
                onClick={onSignInFromPreview}
                className="h-10 px-4 rounded-full liquid-glass-control text-xs font-medium text-[#FF8738] cursor-pointer"
              >
                Sign in with Google to Sync
              </button>
            )}
            <div className="h-10 px-4 rounded-full liquid-glass-card flex items-center gap-2.5 text-xs text-[#A5A1AD]">
              <span className="font-medium text-white">ORBIS SIGN</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{certCount} Certificates</span>
            </div>
          </div>
        </header>

        {/* Offline / Preview / Single Manageable Sync Error Notices */}
        {!isOnline && (
          <div
            role="status"
            className="mx-4 lg:mx-8 mt-3 rounded-2xl liquid-glass-card border-[#FF8738]/25 bg-[#FF8738]/12 px-4 py-2.5 flex items-center gap-2.5 text-xs font-medium text-[#FF8738]"
          >
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>Offline mode — cached data is shown. Network validation &amp; signing require connectivity.</span>
          </div>
        )}

        {syncError && (
          <div
            role="alert"
            className="mx-4 lg:mx-8 mt-3 rounded-2xl liquid-glass-card border-[#FF5555]/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 text-[#FF5555] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white">{syncError.title}</p>
                <p className="text-xs text-[#A5A1AD] mt-0.5 leading-relaxed">{syncError.message}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {syncError.retryable && (
                <button
                  type="button"
                  disabled={syncRetrying}
                  onClick={onRetrySync}
                  className="h-8 px-3.5 rounded-xl liquid-glass-control text-xs font-semibold text-[#FF8738] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncRetrying ? 'animate-spin' : ''}`} />
                  <span>{syncRetrying ? 'Retrying...' : 'Retry'}</span>
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss sync notice"
                onClick={onDismissSyncError}
                className="min-h-[32px] min-w-[32px] rounded-xl liquid-glass-control text-[#A5A1AD] hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {isPreviewMode && (
          <div className="mx-4 lg:mx-8 mt-3 rounded-2xl liquid-glass-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#A5A1AD]">
            <span>
              Viewing read-only preview mode. Sign in with Google to import encrypted certificates and sync Firestore history.
            </span>
            {onSignInFromPreview && (
              <button
                type="button"
                onClick={onSignInFromPreview}
                className="text-[#FF8738] font-semibold hover:underline cursor-pointer lg:hidden"
              >
                Sign in
              </button>
            )}
          </div>
        )}

        {/* Main Viewport (extra bottom clearance for floating dock) */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 pt-5 pb-28 lg:pb-10 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Liquid Glass Toast Stack (deduplicated & auto-dismissed) */}
      <div
        aria-live="polite"
        className="fixed top-4 right-4 z-50 flex flex-col gap-2 w-[calc(100%-2rem)] max-w-sm pointer-events-none"
      >
        <AnimatePresence>
          {toasts.map((toast) => (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: -12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.96 }}
              transition={{ duration: 0.2 }}
              className="pointer-events-auto rounded-2xl liquid-glass-toast p-4 flex items-start gap-3"
            >
              {toast.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 text-[#36D399] shrink-0 mt-0.5" />
              ) : toast.type === 'error' ? (
                <AlertCircle className="w-5 h-5 text-[#FF5555] shrink-0 mt-0.5" />
              ) : (
                <Info className="w-5 h-5 text-[#A66AFF] shrink-0 mt-0.5" />
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-white">{toast.title}</p>
                {toast.description && (
                  <p className="text-xs text-[#A5A1AD] mt-0.5 leading-relaxed break-words">
                    {toast.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => onDismissToast(toast.id)}
                className="text-[#A5A1AD] hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      <BottomNavigation activeTab={activeTab} onSelectTab={onSelectTab} labels={labels} />
    </div>
  );
};
