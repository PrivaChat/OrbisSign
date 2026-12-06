import React, { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronRight,
  Globe,
  Info,
  Lock,
  LogOut,
  Palette,
  Shield,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { IOSSwitch } from './OrbisMark';
import type { TranslationBundle } from '../i18n/translations';
import type {
  AppAppearance,
  AppLanguage,
  ServerCapabilities,
  UserProfile,
  UserSettings,
} from '../types/orbis';

interface SettingsProps {
  user: UserProfile | null;
  settings: UserSettings;
  capabilities: ServerCapabilities | null;
  labels: TranslationBundle['settings'];
  isPreviewMode: boolean;
  onUpdateSettings: (
    patch: Partial<Pick<UserSettings, 'appearance' | 'animationsEnabled' | 'language' | 'notificationsEnabled'>>,
  ) => Promise<void>;
  onLogout: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
  onDeleteAllData: () => Promise<void>;
}

export const Settings: React.FC<SettingsProps> = ({
  user,
  settings,
  capabilities,
  labels,
  isPreviewMode,
  onUpdateSettings,
  onLogout,
  onDeleteAccount,
  onDeleteAllData,
}) => {
  const [confirmModal, setConfirmModal] = useState<'deleteAccount' | 'deleteData' | null>(null);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);
  const [busy, setBusy] = useState(false);

  const handleConfirmAction = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (confirmModal === 'deleteAccount') {
        await onDeleteAccount();
      } else if (confirmModal === 'deleteData') {
        await onDeleteAllData();
      }
      setConfirmModal(null);
    } catch {
      // Error toast is already surfaced by App handler; close modal cleanly
      setConfirmModal(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-8">
      {/* ACCOUNT */}
      <section aria-labelledby="settings-account" className="space-y-3">
        <h2 id="settings-account" className="text-xs font-semibold tracking-wider text-[#A5A1AD] uppercase px-2">
          {labels.account}
        </h2>
        <div className="rounded-3xl liquid-glass-surface overflow-hidden divide-y divide-white/[0.06]">
          <div className="p-5 flex items-center gap-4">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName}
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-full object-cover shrink-0 ring-1 ring-white/15"
              />
            ) : (
              <div className="w-14 h-14 rounded-full orbis-gradient flex items-center justify-center text-lg font-bold text-white shrink-0">
                {(user?.displayName?.[0] || 'O').toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold text-white truncate">
                {isPreviewMode ? 'Preview Guest' : user?.displayName || 'Google User'}
              </p>
              <p className="text-xs text-[#A5A1AD] truncate mt-0.5">
                {isPreviewMode ? 'Not signed in' : user?.email || ''}
              </p>
              {!isPreviewMode && user?.uid && (
                <p className="text-[11px] font-mono-tabular text-[#A5A1AD]/70 truncate mt-1">
                  UID: {user.uid}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onLogout()}
            className="w-full px-5 py-4 flex items-center justify-between text-sm font-medium text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <LogOut className="w-4 h-4 text-[#FF8738]" />
              <span>{isPreviewMode ? 'Exit Preview & Sign In' : 'Sign Out'}</span>
            </span>
            <ChevronRight className="w-4 h-4 text-[#A5A1AD]" />
          </button>

          {!isPreviewMode && (
            <button
              type="button"
              onClick={() => setConfirmModal('deleteAccount')}
              className="w-full px-5 py-4 flex items-center justify-between text-sm font-medium text-[#FF5555] hover:bg-[#FF5555]/10 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <Trash2 className="w-4 h-4" />
                <span>Delete Account Permanently</span>
              </span>
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </section>

      {/* APPLICATION */}
      <section aria-labelledby="settings-app" className="space-y-3">
        <h2 id="settings-app" className="text-xs font-semibold tracking-wider text-[#A5A1AD] uppercase px-2">
          {labels.application}
        </h2>
        <div className="rounded-3xl liquid-glass-surface overflow-hidden divide-y divide-white/[0.06]">
          {/* Appearance */}
          <div className="px-5 py-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Palette className="w-4 h-4 text-[#FF8738]" />
              <div>
                <p className="text-sm font-medium text-white">Appearance</p>
                <p className="text-xs text-[#A5A1AD]">Dark surface contrast level</p>
              </div>
            </div>
            <div className="relative">
              <select
                aria-label="Appearance theme"
                value={settings.appearance}
                onChange={(e) =>
                  void onUpdateSettings({ appearance: e.target.value as AppAppearance })
                }
                className="h-9 pl-3 pr-8 appearance-none rounded-xl liquid-glass-input text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-[#FF8738] cursor-pointer"
              >
                <option value="obsidian">Obsidian (#09090D)</option>
                <option value="oled">True Black OLED</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#A5A1AD] pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          {/* Animations */}
          <div className="px-5 py-4 flex items-center justify-between gap-4">
            <label htmlFor="switch-animations" className="flex items-center gap-3 cursor-pointer">
              <Sparkles className="w-4 h-4 text-[#A66AFF]" />
              <span>
                <span className="block text-sm font-medium text-white">Animations</span>
                <span className="block text-xs text-[#A5A1AD]">Smooth iOS transitions and motion</span>
              </span>
            </label>
            <IOSSwitch
              id="switch-animations"
              label="Animations"
              checked={settings.animationsEnabled}
              onChange={(checked) => void onUpdateSettings({ animationsEnabled: checked })}
            />
          </div>

          {/* Language */}
          <div className="px-5 py-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Globe className="w-4 h-4 text-[#36D399]" />
              <div>
                <p className="text-sm font-medium text-white">Language</p>
                <p className="text-xs text-[#A5A1AD]">Interface labels and navigation</p>
              </div>
            </div>
            <div className="relative">
              <select
                aria-label="Interface language"
                value={settings.language}
                onChange={(e) =>
                  void onUpdateSettings({ language: e.target.value as AppLanguage })
                }
                className="h-9 pl-3 pr-8 appearance-none rounded-xl liquid-glass-input text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-[#A66AFF] cursor-pointer"
              >
                <option value="en">English</option>
                <option value="de">Deutsch</option>
                <option value="es">Español</option>
                <option value="fr">Français</option>
                <option value="ja">日本語</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#A5A1AD] pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          {/* Notifications */}
          <div className="px-5 py-4 flex items-center justify-between gap-4">
            <label htmlFor="switch-notifications" className="flex items-center gap-3 cursor-pointer">
              <Bell className="w-4 h-4 text-[#FF8738]" />
              <span>
                <span className="block text-sm font-medium text-white">Notifications</span>
                <span className="block text-xs text-[#A5A1AD]">In-app signing &amp; certificate alerts</span>
              </span>
            </label>
            <IOSSwitch
              id="switch-notifications"
              label="Notifications"
              checked={settings.notificationsEnabled}
              onChange={(checked) => void onUpdateSettings({ notificationsEnabled: checked })}
            />
          </div>
        </div>
      </section>

      {/* SECURITY */}
      <section aria-labelledby="settings-security" className="space-y-3">
        <h2 id="settings-security" className="text-xs font-semibold tracking-wider text-[#A5A1AD] uppercase px-2">
          {labels.security}
        </h2>
        <div className="rounded-3xl liquid-glass-surface overflow-hidden divide-y divide-white/[0.06]">
          <div className="p-5 space-y-2">
            <div className="flex items-center gap-2.5 text-sm font-medium text-white">
              <Lock className="w-4 h-4 text-[#36D399]" />
              <span>Certificate Storage Architecture</span>
            </div>
            <p className="text-xs text-[#A5A1AD] leading-relaxed">
              Non-secret certificate metadata is stored in Firestore isolated strictly under your Firebase UID. Your .p12 binary and passphrase are encrypted server-side with AES-256-GCM bound to your UID and certificate ID—never stored in Firestore or exposed to frontend JavaScript{' '}
              {capabilities?.persistentVaultConfigured
                ? 'using the configured CERT_ENCRYPTION_KEY.'
                : '(currently using an ephemeral session key because CERT_ENCRYPTION_KEY is not configured in environment secrets).'}
            </p>
          </div>

          <div className="p-5 space-y-2">
            <div className="flex items-center gap-2.5 text-sm font-medium text-white">
              <Shield className="w-4 h-4 text-[#A66AFF]" />
              <span>Session Management</span>
            </div>
            <p className="text-xs text-[#A5A1AD] leading-relaxed">
              Every backend API call validates your Firebase ID token server-side and enforces verified Google account identity.
            </p>
          </div>

          {!isPreviewMode && (
            <button
              type="button"
              onClick={() => setConfirmModal('deleteData')}
              className="w-full px-5 py-4 flex items-center justify-between text-sm font-medium text-[#FF5555] hover:bg-[#FF5555]/10 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <Trash2 className="w-4 h-4" />
                <span>Wipe Certificates &amp; History</span>
              </span>
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </section>

      {/* ABOUT */}
      <section aria-labelledby="settings-about" className="space-y-3">
        <h2 id="settings-about" className="text-xs font-semibold tracking-wider text-[#A5A1AD] uppercase px-2">
          {labels.about}
        </h2>
        <div className="rounded-3xl liquid-glass-surface overflow-hidden divide-y divide-white/[0.06]">
          <div className="px-5 py-4 flex items-center justify-between text-sm">
            <span className="flex items-center gap-3 text-white font-medium">
              <Info className="w-4 h-4 text-[#A5A1AD]" />
              <span>App Version</span>
            </span>
            <span className="font-mono-tabular text-xs text-[#A5A1AD]">1.0.0</span>
          </div>

          <button
            type="button"
            onClick={() => setLegalModal('privacy')}
            className="w-full px-5 py-4 flex items-center justify-between text-sm font-medium text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <span>Privacy Policy</span>
            <ChevronRight className="w-4 h-4 text-[#A5A1AD]" />
          </button>

          <button
            type="button"
            onClick={() => setLegalModal('terms')}
            className="w-full px-5 py-4 flex items-center justify-between text-sm font-medium text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <span>Terms of Service</span>
            <ChevronRight className="w-4 h-4 text-[#A5A1AD]" />
          </button>
        </div>
      </section>

      {/* Confirmation Dialog */}
      {confirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-sm rounded-3xl liquid-glass-modal p-6 space-y-5">
            <div className="w-12 h-12 rounded-2xl bg-[#FF5555]/15 text-[#FF5555] flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h3 id="settings-confirm-title" className="text-lg font-semibold text-white">
                {confirmModal === 'deleteAccount'
                  ? 'Delete Your Account?'
                  : 'Wipe Certificates & History?'}
              </h3>
              <p className="text-xs text-[#A5A1AD] leading-relaxed">
                {confirmModal === 'deleteAccount'
                  ? 'This permanently deletes your Firestore profile, all certificates, signing history, encrypted vault files, and your Firebase Auth account.'
                  : 'This permanently removes all imported certificates, signing history, and encrypted server vault files while keeping your Google account and app settings intact.'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                disabled={busy}
                className="flex-1 h-11 rounded-2xl liquid-glass-control text-xs font-medium text-white cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmAction()}
                disabled={busy}
                className="flex-1 h-11 rounded-2xl bg-[#FF5555] text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Processing...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Privacy / Terms Modal */}
      {legalModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="legal-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-lg rounded-3xl liquid-glass-modal p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 id="legal-modal-title" className="text-lg font-semibold text-white">
                {legalModal === 'privacy' ? 'Privacy Policy' : 'Terms of Service'}
              </h3>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setLegalModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-full liquid-glass-control text-[#A5A1AD] hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-[#A5A1AD] leading-relaxed space-y-3 max-h-72 overflow-y-auto pr-1">
              {legalModal === 'privacy' ? (
                <>
                  <p>
                    ORBIS SIGN authenticates users exclusively via Google Sign-In (Firebase Authentication) and scopes all stored certificate metadata and signing records strictly to your Firebase UID.
                  </p>
                  <p>
                    Certificate passphrases are encrypted server-side with AES-256-GCM bound exclusively to your Firebase UID and certificate ID so you never need to re-enter them during signing. Passphrases are never stored in Firestore, server logs, or frontend JavaScript.
                  </p>
                  <p>
                    You may wipe your server vault, Firestore collections, and account at any time from Settings.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    ORBIS SIGN is a certificate management and IPA signing studio intended for legitimate iOS app developers managing their own Apple Developer signing certificates and provisioning profiles.
                  </p>
                  <p>
                    You are solely responsible for ensuring you possess valid rights and authorization for any .p12 certificate, provisioning profile, or .ipa package processed through this service.
                  </p>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setLegalModal(null)}
              className="w-full h-11 rounded-2xl orbis-gradient text-xs font-semibold text-white cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
