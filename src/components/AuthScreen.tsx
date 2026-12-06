import React from 'react';
import { motion } from 'motion/react';
import { AlertCircle, CheckCircle2, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { OrbisMark, PWAInstallButton } from './OrbisMark';

interface AuthScreenProps {
  onGoogleSignIn: () => Promise<void>;
  loading: boolean;
  error: string | null;
  isFirebaseReady: boolean;
  onEnterPreview?: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onGoogleSignIn,
  loading,
  error,
  isFirebaseReady,
  onEnterPreview,
}) => {
  return (
    <div className="min-h-screen liquid-glass-backdrop text-white flex flex-col justify-between px-5 py-8 sm:px-8 pt-safe pb-safe">
      {/* Dynamic Island inspired compact header */}
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <div className="flex items-center gap-3">
          <OrbisMark size={38} />
          <span className="text-base font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
            ORBIS SIGN
          </span>
        </div>
        <div className="flex items-center gap-3">
          <PWAInstallButton compact />
        </div>
      </div>

      {/* Main Content */}
      <main className="max-w-5xl w-full mx-auto my-auto py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-7 space-y-6"
        >
          <div className="space-y-4">
            <p className="text-xs font-medium tracking-wide text-[#FF8738]">
              iOS Certificate &amp; IPA Studio
            </p>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.1] text-balance">
              Manage Apple certificates and IPA signing with native clarity.
            </h1>
            <p className="text-base text-[#A5A1AD] max-w-xl leading-relaxed">
              Import your .p12 and .mobileprovision assets into an encrypted per-account vault, verify expiration and revocation status, and prepare IPA builds from any device.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            <div className="rounded-2xl liquid-glass-surface p-4 space-y-2">
              <Lock className="w-5 h-5 text-[#FF8738]" />
              <h2 className="text-sm font-semibold text-white">UID-Isolated Vault</h2>
              <p className="text-xs text-[#A5A1AD] leading-relaxed">
                Each Google account accesses only its own Firestore records and AES-256-GCM encrypted files.
              </p>
            </div>
            <div className="rounded-2xl liquid-glass-surface p-4 space-y-2">
              <ShieldCheck className="w-5 h-5 text-[#A66AFF]" />
              <h2 className="text-sm font-semibold text-white">Real PKCS#12 Parsing</h2>
              <p className="text-xs text-[#A5A1AD] leading-relaxed">
                Inspects X.509 Team IDs, entitlements, and optional sideloading.net validation without faking results.
              </p>
            </div>
            <div className="rounded-2xl liquid-glass-surface p-4 space-y-2">
              <KeyRound className="w-5 h-5 text-[#36D399]" />
              <h2 className="text-sm font-semibold text-white">Zero Plaintext Secrets</h2>
              <p className="text-xs text-[#A5A1AD] leading-relaxed">
                P12 passwords and private keys are never stored in Firestore or exposed to browser logs.
              </p>
            </div>
          </div>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-5"
        >
          <div className="rounded-3xl liquid-glass-hero p-6 sm:p-8 space-y-6">
            <div className="flex items-center gap-4">
              <OrbisMark size={52} />
              <div>
                <h2 className="text-xl font-semibold text-white">Sign in to ORBIS SIGN</h2>
                <p className="text-xs text-[#A5A1AD] mt-0.5">
                  Authenticated workspace synced to your Google account
                </p>
              </div>
            </div>

            {!isFirebaseReady && (
              <div
                role="alert"
                className="rounded-2xl bg-[#FF5555]/12 p-4 flex items-start gap-3 text-sm text-[#FF5555]"
              >
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Firebase configuration missing</p>
                  <p className="text-xs text-[#A5A1AD] mt-1">
                    Check firebase-applet-config.json to enable Google Sign-In and Firestore persistence.
                  </p>
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-2xl bg-[#FF5555]/12 p-4 flex items-start gap-3 text-sm text-[#FF5555]"
              >
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">Authentication Error</p>
                  <p className="text-xs text-white/90 leading-relaxed">{error}</p>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void onGoogleSignIn()}
              disabled={loading || !isFirebaseReady}
              className="w-full h-12 rounded-2xl orbis-gradient text-white font-semibold text-sm flex items-center justify-center gap-3 shadow-lg shadow-[#FF8738]/20 transition-transform active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {loading ? (
                <span>Connecting to Google...</span>
              ) : (
                <>
                  <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#FFFFFF"
                      d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </>
              )}
            </button>

            <div className="space-y-2.5 pt-2">
              <div className="flex items-center gap-2.5 text-xs text-[#A5A1AD]">
                <CheckCircle2 className="w-4 h-4 text-[#36D399] shrink-0" />
                <span>Persistent session across reloads &amp; standalone PWA</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-[#A5A1AD]">
                <CheckCircle2 className="w-4 h-4 text-[#36D399] shrink-0" />
                <span>Private Firestore security rules bound to Firebase UID</span>
              </div>
            </div>

            {onEnterPreview && (
              <div className="pt-2 border-t border-white/10">
                <button
                  type="button"
                  onClick={onEnterPreview}
                  className="w-full h-10 rounded-xl liquid-glass-control text-xs font-medium text-[#A5A1AD] hover:text-white cursor-pointer"
                >
                  Inspect Read-Only Interface Preview
                </button>
              </div>
            )}
          </div>
        </motion.section>
      </main>

      <footer className="max-w-5xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-[#A5A1AD]">
        <span>ORBIS SIGN · Standalone Web App</span>
        <span>Encrypted Server Vault · Firebase Auth</span>
      </footer>
    </div>
  );
};
