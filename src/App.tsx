import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteUser,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { AppShell } from './components/AppShell';
import { AuthScreen } from './components/AuthScreen';
import { CertificateDetails } from './components/CertificateDetails';
import { CertificateImporter } from './components/CertificateImporter';
import { CertificatesLibrary } from './components/CertificatesLibrary';
import { Dashboard } from './components/Dashboard';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoadingScreen } from './components/LoadingScreen';
import { Settings } from './components/Settings';
import { SigningCenter } from './components/SigningCenter';
import { SigningHistory } from './components/SigningHistory';
import { TRANSLATIONS } from './i18n/translations';
import { auth, googleProvider, isFirebaseConfigured } from './lib/firebase';
import {
  deleteServerAccount,
  deleteVaultCertificate,
  fetchServerCapabilities,
  wipeServerCertificatesAndHistory,
} from './services/apiClient';
import {
  deleteAllUserFirestoreData,
  deleteCertificateMetadata,
  deleteSigningHistoryEntry,
  ensureUserInitialized,
  renameCertificateMetadata,
  setDefaultCertificate,
  subscribeCertificates,
  subscribeSettings,
  subscribeSigningHistory,
  updateUserSettings,
  wipeUserCertificatesAndHistory,
} from './services/firestoreService';
import type {
  AppTab,
  ServerCapabilities,
  SigningCertificate,
  SigningHistoryEntry,
  SyncErrorState,
  ToastMessage,
  UserProfile,
  UserSettings,
} from './types/orbis';
import { formatFriendlyError } from './utils/errorFormat';

const DEFAULT_SETTINGS: UserSettings = {
  ownerId: '',
  appearance: 'obsidian',
  animationsEnabled: true,
  language: 'en',
  notificationsEnabled: true,
  updatedAt: null,
};

function OrbisAppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profileReadyUid, setProfileReadyUid] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [isPreviewMode, setIsPreviewMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('autostart') === '1';
  });

  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [certificates, setCertificates] = useState<SigningCertificate[]>([]);
  const [history, setHistory] = useState<SigningHistoryEntry[]>([]);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [dataLoading, setDataLoading] = useState(false);
  const [capabilities, setCapabilities] = useState<ServerCapabilities | null>(null);

  const [showImporter, setShowImporter] = useState(false);
  const [selectedCert, setSelectedCert] = useState<SigningCertificate | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [syncError, setSyncError] = useState<SyncErrorState | null>(null);
  const [syncRetrying, setSyncRetrying] = useState(false);
  const [syncAttempt, setSyncAttempt] = useState(0);

  const notificationsEnabledRef = useRef(settings.notificationsEnabled);
  notificationsEnabledRef.current = settings.notificationsEnabled;

  const accountActionLockRef = useRef(false);
  const activeUidRef = useRef<string | null>(null);

  const addToast = useCallback(
    (type: ToastMessage['type'], title: string, description?: string) => {
      if (!notificationsEnabledRef.current && type === 'info') return;
      const safeTitle = title.trim();
      const safeDesc = description ? formatFriendlyError(description, 'api').message : undefined;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      setToasts((prev) => {
        const alreadyExists = prev.some(
          (t) => t.type === type && t.title === safeTitle && t.description === safeDesc,
        );
        if (alreadyExists) return prev;
        return [...prev.slice(-2), { id, type, title: safeTitle, description: safeDesc }];
      });

      const dismissMs = type === 'error' ? 7000 : 4500;
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, dismissMs);
    },
    [],
  );

  // Sync appearance & reduced motion classes on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.appearance === 'oled') root.classList.add('oled-mode');
    else root.classList.remove('oled-mode');

    if (!settings.animationsEnabled) root.classList.add('reduce-motion');
    else root.classList.remove('reduce-motion');
  }, [settings.appearance, settings.animationsEnabled]);

  // Fetch backend capabilities
  useEffect(() => {
    fetchServerCapabilities()
      .then(setCapabilities)
      .catch(() => {
        // Non-fatal if offline
      });
  }, []);

  const syncUserProfile = useCallback(async (user: User) => {
    setDataLoading(true);
    try {
      await ensureUserInitialized(user);
      if (activeUidRef.current === user.uid) {
        setSyncError(null);
        setProfileReadyUid(user.uid);
      }
    } catch (err) {
      if (activeUidRef.current === user.uid) {
        const friendly = formatFriendlyError(err, 'profile');
        setProfileReadyUid(null);
        setDataLoading(false);
        setSyncError({
          title: friendly.title,
          message: friendly.message,
          retryable: friendly.retryable,
        });
      }
    }
  }, []);

  // Auth listener (never re-subscribes on settings changes)
  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }

    const authInstance = auth;
    let cancelled = false;
    let unsubAuth: (() => void) | undefined;

    const initAuth = async () => {
      try {
        if (typeof authInstance.authStateReady === 'function') {
          await authInstance.authStateReady();
        }
      } catch {
        // Proceed to listener even if authStateReady rejects
      }
      if (cancelled) return;

      unsubAuth = onAuthStateChanged(authInstance, async (user) => {
        if (cancelled) return;
        const nextUid = user?.uid || null;
        activeUidRef.current = nextUid;
        setFirebaseUser(user);

        if (user) {
          setIsPreviewMode(false);
          setSyncError(null);
          await syncUserProfile(user);
        } else {
          setProfileReadyUid(null);
          setSyncError(null);
          setCertificates([]);
          setHistory([]);
          setSettings(DEFAULT_SETTINGS);
          setDataLoading(false);
        }
        setAuthReady(true);
      });
    };

    void initAuth();

    return () => {
      cancelled = true;
      if (unsubAuth) unsubAuth();
    };
  }, [syncUserProfile]);

  // Firestore real-time subscriptions strictly gated on BOTH authenticated UID & completed profile sync
  const uid = firebaseUser?.uid || null;
  const readyUid = uid && profileReadyUid === uid ? uid : null;

  useEffect(() => {
    if (!readyUid) return;
    if (auth?.currentUser && auth.currentUser.uid !== readyUid) return;

    setDataLoading(true);

    const handleSubError = (err: Error) => {
      setDataLoading(false);
      const friendly = formatFriendlyError(err, 'database');
      setSyncError({
        title: friendly.title,
        message: friendly.message,
        retryable: friendly.retryable,
      });
    };

    const unsubSettings = subscribeSettings(
      readyUid,
      (nextSettings) => {
        setSettings(nextSettings);
        setSyncError(null);
      },
      handleSubError,
    );
    const unsubCerts = subscribeCertificates(
      readyUid,
      (items) => {
        setCertificates(items);
        setDataLoading(false);
        setSyncError(null);
      },
      handleSubError,
    );
    const unsubHistory = subscribeSigningHistory(
      readyUid,
      (entries) => {
        setHistory(entries);
        setSyncError(null);
      },
      handleSubError,
    );

    return () => {
      unsubSettings();
      unsubCerts();
      unsubHistory();
    };
  }, [readyUid, syncAttempt]);

  const handleRetrySync = async () => {
    if (!firebaseUser || syncRetrying) return;
    setSyncRetrying(true);
    try {
      await syncUserProfile(firebaseUser);
      setSyncAttempt((n) => n + 1);
    } finally {
      setSyncRetrying(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!auth) {
      setAuthError('Firebase Auth is not configured.');
      return;
    }
    if (authLoading) return;
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const friendly = formatFriendlyError(err, 'auth');
      setAuthError(friendly.message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    if (isPreviewMode && !firebaseUser) {
      setIsPreviewMode(false);
      return;
    }
    if (!auth) return;
    await signOut(auth);
    setActiveTab('dashboard');
    setSyncError(null);
    addToast('info', 'Signed Out', 'Your session has ended.');
  };

  const handleDeleteAllData = async () => {
    if (!uid || accountActionLockRef.current) return;
    accountActionLockRef.current = true;
    try {
      await wipeServerCertificatesAndHistory();
      await wipeUserCertificatesAndHistory(uid);
      setCertificates([]);
      setHistory([]);
      setSelectedCert(null);
      setSettings((prev) => ({ ...prev, defaultCertificateId: undefined }));
      addToast(
        'success',
        'Certificates & History Wiped',
        'All certificates, signing history, and encrypted vault files were removed. Your Google account and settings remain active.',
      );
    } catch (err) {
      const friendly = formatFriendlyError(err, 'wipe');
      addToast('error', friendly.title, friendly.message);
      throw err;
    } finally {
      accountActionLockRef.current = false;
    }
  };

  const handleDeleteAccount = async () => {
    if (!uid || !firebaseUser || accountActionLockRef.current) return;
    accountActionLockRef.current = true;
    try {
      // Ensure recent authentication BEFORE deleting any server/Firestore data to avoid partial deletion
      const lastSignInMs = firebaseUser.metadata.lastSignInTime
        ? Date.parse(firebaseUser.metadata.lastSignInTime)
        : 0;
      const needsFreshAuth = !lastSignInMs || Date.now() - lastSignInMs > 4 * 60 * 1000;
      if (needsFreshAuth) {
        await reauthenticateWithPopup(firebaseUser, googleProvider);
      }

      const serverResult = await deleteServerAccount();
      if (!serverResult.ok || !serverResult.serverStorageDeleted) {
        throw new Error('Server storage cleanup did not complete.');
      }

      await deleteAllUserFirestoreData(uid);

      try {
        await deleteUser(firebaseUser);
      } catch (deleteErr) {
        const code = (deleteErr as { code?: string })?.code || '';
        if (code === 'auth/requires-recent-login') {
          await reauthenticateWithPopup(firebaseUser, googleProvider);
          await deleteUser(firebaseUser);
        } else {
          throw deleteErr;
        }
      }

      activeUidRef.current = null;
      setProfileReadyUid(null);
      setFirebaseUser(null);
      setCertificates([]);
      setHistory([]);
      setSettings(DEFAULT_SETTINGS);
      setSyncError(null);
      setActiveTab('dashboard');
      addToast(
        'info',
        'Account Deleted',
        'Your profile, certificates, signing history, and encrypted vault files have been permanently removed.',
      );
    } catch (err) {
      const friendly = formatFriendlyError(err, 'deleteAccount');
      addToast('error', friendly.title, friendly.message);
      throw err;
    } finally {
      accountActionLockRef.current = false;
    }
  };

  const userProfile: UserProfile | null = useMemo(() => {
    if (!firebaseUser) return null;
    return {
      uid: firebaseUser.uid,
      displayName: firebaseUser.displayName || 'Orbis Developer',
      email: firebaseUser.email || '',
      photoURL: firebaseUser.photoURL || undefined,
      createdAt: null,
      updatedAt: null,
    };
  }, [firebaseUser]);

  const langBundle = TRANSLATIONS[settings.language] || TRANSLATIONS.en;

  if (!authReady) {
    return <LoadingScreen />;
  }

  if (!firebaseUser && !isPreviewMode) {
    return (
      <AuthScreen
        onGoogleSignIn={handleGoogleSignIn}
        loading={authLoading}
        error={authError}
        isFirebaseReady={isFirebaseConfigured}
        onEnterPreview={() => setIsPreviewMode(true)}
      />
    );
  }

  const handleDeleteCertificate = async (cert: SigningCertificate) => {
    if (!uid) return;
    try {
      await deleteVaultCertificate(cert.id);
    } catch {
      // Proceed to remove Firestore record even if ephemeral vault file was absent
    }
    try {
      await deleteCertificateMetadata(uid, cert.id);
      addToast('info', 'Certificate Deleted', `${cert.name} was removed from your library.`);
    } catch (err) {
      const friendly = formatFriendlyError(err, 'database');
      addToast('error', 'Delete Failed', friendly.message);
    }
  };

  const handleRenameCertificate = async (cert: SigningCertificate, newName: string) => {
    if (!uid) return;
    try {
      await renameCertificateMetadata(uid, cert.id, newName);
      addToast('success', 'Certificate Renamed', `Updated name to "${newName}".`);
    } catch (err) {
      const friendly = formatFriendlyError(err, 'database');
      addToast('error', 'Rename Failed', friendly.message);
    }
  };

  const handleSetDefaultCertificate = async (cert: SigningCertificate) => {
    if (!uid) return;
    try {
      await setDefaultCertificate(uid, cert.id, certificates);
      await updateUserSettings(uid, { defaultCertificateId: cert.id });
      addToast('success', 'Default Updated', `"${cert.name}" is now your default signing certificate.`);
    } catch (err) {
      const friendly = formatFriendlyError(err, 'database');
      addToast('error', 'Update Failed', friendly.message);
    }
  };

  const handleDeleteHistoryEntry = async (entry: SigningHistoryEntry) => {
    if (!uid) return;
    try {
      await deleteSigningHistoryEntry(uid, entry.id);
      addToast('info', 'History Entry Removed', entry.ipaFileName);
    } catch (err) {
      const friendly = formatFriendlyError(err, 'database');
      addToast('error', 'Remove Failed', friendly.message);
    }
  };

  const handleUpdateSettings = async (
    patch: Partial<Pick<UserSettings, 'appearance' | 'animationsEnabled' | 'language' | 'notificationsEnabled'>>,
  ) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    if (readyUid) {
      try {
        await updateUserSettings(readyUid, patch);
      } catch (err) {
        const friendly = formatFriendlyError(err, 'database');
        addToast('error', 'Settings Sync Failed', friendly.message);
      }
    }
  };

  return (
    <AppShell
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onOpenImporter={() => setShowImporter(true)}
      user={userProfile}
      labels={langBundle.nav}
      certCount={certificates.length}
      toasts={toasts}
      onDismissToast={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      syncError={syncError}
      syncRetrying={syncRetrying}
      onRetrySync={() => void handleRetrySync()}
      onDismissSyncError={() => setSyncError(null)}
      isPreviewMode={isPreviewMode && !firebaseUser}
      onSignInFromPreview={() => setIsPreviewMode(false)}
    >
      {activeTab === 'dashboard' && (
        <Dashboard
          user={userProfile}
          certificates={certificates}
          history={history}
          loading={dataLoading}
          capabilities={capabilities}
          labels={langBundle.dashboard}
          isPreviewMode={isPreviewMode && !firebaseUser}
          onNavigate={setActiveTab}
          onOpenImporter={() => setShowImporter(true)}
          onSelectCertificate={(cert) => setSelectedCert(cert)}
        />
      )}

      {activeTab === 'certificates' && (
        <CertificatesLibrary
          certificates={certificates}
          loading={dataLoading}
          onOpenImporter={() => setShowImporter(true)}
          onViewDetails={(cert) => setSelectedCert(cert)}
          onValidate={(cert) => setSelectedCert(cert)}
          onRename={handleRenameCertificate}
          onDelete={handleDeleteCertificate}
          onSetDefault={handleSetDefaultCertificate}
        />
      )}

      {activeTab === 'signing' && (
        <SigningCenter
          uid={uid}
          isPreviewMode={isPreviewMode && !firebaseUser}
          certificates={certificates}
          capabilities={capabilities}
          onOpenImporter={() => setShowImporter(true)}
          onToast={addToast}
        />
      )}

      {activeTab === 'history' && (
        <SigningHistory
          entries={history}
          loading={dataLoading}
          onDelete={handleDeleteHistoryEntry}
          onToast={addToast}
        />
      )}

      {activeTab === 'settings' && (
        <Settings
          user={userProfile}
          settings={settings}
          capabilities={capabilities}
          labels={langBundle.settings}
          isPreviewMode={isPreviewMode && !firebaseUser}
          onUpdateSettings={handleUpdateSettings}
          onLogout={handleLogout}
          onDeleteAccount={handleDeleteAccount}
          onDeleteAllData={handleDeleteAllData}
        />
      )}

      {showImporter && (
        <CertificateImporter
          uid={uid}
          isPreviewMode={isPreviewMode && !firebaseUser}
          existingCertificates={certificates}
          capabilities={capabilities}
          onClose={() => setShowImporter(false)}
          onImported={(name, persistentVault) => {
            addToast(
              'success',
              'Certificate Imported',
              persistentVault
                ? `${name} encrypted and saved.`
                : `${name} imported (ephemeral session vault active).`,
            );
          }}
          onError={(title, desc) => addToast('error', title, desc)}
        />
      )}

      {selectedCert && (
        <CertificateDetails
          certificate={
            certificates.find((c) => c.id === selectedCert.id) || selectedCert
          }
          uid={uid}
          isPreviewMode={isPreviewMode && !firebaseUser}
          onClose={() => setSelectedCert(null)}
          onDeleted={(cert) => void handleDeleteCertificate(cert)}
          onToast={addToast}
        />
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <OrbisAppContent />
    </ErrorBoundary>
  );
}
