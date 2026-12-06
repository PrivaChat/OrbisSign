import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  AppAppearance,
  AppLanguage,
  SigningCertificate,
  SigningHistoryEntry,
  UserSettings,
} from '../types/orbis';

const DEFAULT_SETTINGS_DOC_ID = 'preferences';
const inFlightInitByUid = new Map<string, Promise<void>>();

function toDateOrNull(val: unknown): Date | null {
  if (val instanceof Timestamp) return val.toDate();
  if (val instanceof Date) return val;
  return null;
}

function clampStr(val: string | undefined, maxLen: number): string | undefined {
  if (val === undefined) return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined && value !== null) {
      clean[key] = value;
    }
  }
  return clean as Partial<T>;
}

async function runEnsureUserInitialized(user: User): Promise<void> {
  if (!db) return;
  if (auth?.currentUser && auth.currentUser.uid !== user.uid) {
    throw new Error('Authenticated session changed during profile initialization.');
  }

  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(userRef);
    const displayName = clampStr(user.displayName || 'Orbis Developer', 120) || 'Orbis Developer';
    const email = clampStr(user.email || undefined, 254);
    const photoURL = clampStr(user.photoURL || undefined, 1024);

    if (!snap.exists()) {
      await setDoc(
        userRef,
        stripUndefined({
          uid: user.uid,
          displayName,
          email,
          photoURL,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    } else {
      const existingData = snap.data();
      const needsRepair =
        existingData?.uid !== user.uid || !existingData?.createdAt;

      if (needsRepair) {
        await updateDoc(
          userRef,
          stripUndefined({
            uid: user.uid,
            displayName,
            email,
            photoURL,
            createdAt: existingData?.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      } else {
        await updateDoc(
          userRef,
          stripUndefined({
            displayName,
            email,
            photoURL,
            updatedAt: serverTimestamp(),
          }),
        );
      }
    }

    const settingsPath = `users/${user.uid}/settings/${DEFAULT_SETTINGS_DOC_ID}`;
    const settingsRef = doc(db, 'users', user.uid, 'settings', DEFAULT_SETTINGS_DOC_ID);
    const settingsSnap = await getDoc(settingsRef);
    if (!settingsSnap.exists()) {
      try {
        await setDoc(settingsRef, {
          ownerId: user.uid,
          appearance: 'obsidian',
          animationsEnabled: true,
          language: 'en',
          notificationsEnabled: true,
          updatedAt: serverTimestamp(),
        });
      } catch (settingsErr) {
        handleFirestoreError(settingsErr, OperationType.CREATE, settingsPath);
      }
    } else if (settingsSnap.data()?.ownerId !== user.uid) {
      try {
        await updateDoc(settingsRef, {
          ownerId: user.uid,
          updatedAt: serverTimestamp(),
        });
      } catch (settingsErr) {
        handleFirestoreError(settingsErr, OperationType.UPDATE, settingsPath);
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

export function ensureUserInitialized(user: User): Promise<void> {
  const existing = inFlightInitByUid.get(user.uid);
  if (existing) {
    return existing;
  }
  const promise = runEnsureUserInitialized(user).finally(() => {
    if (inFlightInitByUid.get(user.uid) === promise) {
      inFlightInitByUid.delete(user.uid);
    }
  });
  inFlightInitByUid.set(user.uid, promise);
  return promise;
}

export function subscribeSettings(
  uid: string,
  onData: (settings: UserSettings) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  if (!db) return () => {};
  const settingsPath = `users/${uid}/settings/${DEFAULT_SETTINGS_DOC_ID}`;
  const settingsRef = doc(db, 'users', uid, 'settings', DEFAULT_SETTINGS_DOC_ID);
  return onSnapshot(
    settingsRef,
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        onData({
          ownerId: String(d.ownerId || uid),
          appearance: (d.appearance as AppAppearance) || 'obsidian',
          animationsEnabled: d.animationsEnabled !== false,
          language: (d.language as AppLanguage) || 'en',
          notificationsEnabled: d.notificationsEnabled !== false,
          defaultCertificateId:
            typeof d.defaultCertificateId === 'string' ? d.defaultCertificateId : undefined,
          updatedAt: toDateOrNull(d.updatedAt),
        });
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, settingsPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function updateUserSettings(
  uid: string,
  patch: Partial<
    Pick<UserSettings, 'appearance' | 'animationsEnabled' | 'language' | 'notificationsEnabled' | 'defaultCertificateId'>
  >,
): Promise<void> {
  if (!db) return;
  const settingsPath = `users/${uid}/settings/${DEFAULT_SETTINGS_DOC_ID}`;
  const settingsRef = doc(db, 'users', uid, 'settings', DEFAULT_SETTINGS_DOC_ID);
  try {
    await updateDoc(
      settingsRef,
      stripUndefined({
        ...patch,
        defaultCertificateId:
          patch.defaultCertificateId !== undefined
            ? clampStr(patch.defaultCertificateId, 128)
            : undefined,
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, settingsPath);
  }
}

export function subscribeCertificates(
  uid: string,
  onData: (certs: SigningCertificate[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  if (!db) return () => {};
  const certsPath = `users/${uid}/certificates`;
  const q = query(
    collection(db, 'users', uid, 'certificates'),
    orderBy('importedAt', 'desc'),
    limit(50),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: SigningCertificate[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          ownerId: String(d.ownerId || uid),
          name: String(d.name || 'Signing Certificate'),
          commonName: String(d.commonName || ''),
          teamId: typeof d.teamId === 'string' ? d.teamId : undefined,
          teamName: typeof d.teamName === 'string' ? d.teamName : undefined,
          serialNumber: typeof d.serialNumber === 'string' ? d.serialNumber : undefined,
          status: d.status || 'unknown',
          validationProvider: d.validationProvider || 'local_pkcs12',
          validationMessage: typeof d.validationMessage === 'string' ? d.validationMessage : undefined,
          expiresAt: String(d.expiresAt || ''),
          importedAt: toDateOrNull(d.importedAt),
          updatedAt: toDateOrNull(d.updatedAt),
          isDefault: Boolean(d.isDefault),
          hasEncryptedVaultFile: Boolean(d.hasEncryptedVaultFile),
          hasSavedCredential:
            typeof d.hasSavedCredential === 'boolean' ? d.hasSavedCredential : undefined,
          provisioningProfileName:
            typeof d.provisioningProfileName === 'string' ? d.provisioningProfileName : undefined,
          bundleIdPattern: typeof d.bundleIdPattern === 'string' ? d.bundleIdPattern : undefined,
          appIdName: typeof d.appIdName === 'string' ? d.appIdName : undefined,
          profileUuid: typeof d.profileUuid === 'string' ? d.profileUuid : undefined,
          profileExpiresAt: typeof d.profileExpiresAt === 'string' ? d.profileExpiresAt : undefined,
          provisionedDeviceCount:
            typeof d.provisionedDeviceCount === 'number' ? d.provisionedDeviceCount : undefined,
          entitlementsSummary:
            typeof d.entitlementsSummary === 'string' ? d.entitlementsSummary : undefined,
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, certsPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function saveCertificateMetadata(
  uid: string,
  certificateId: string,
  cert: Omit<SigningCertificate, 'id' | 'ownerId' | 'importedAt' | 'updatedAt'>,
): Promise<void> {
  if (!db) return;
  const certPath = `users/${uid}/certificates/${certificateId}`;
  const certRef = doc(db, 'users', uid, 'certificates', certificateId);
  try {
    await setDoc(
      certRef,
      stripUndefined({
        ownerId: uid,
        name: clampStr(cert.name, 120) || 'Apple Certificate',
        commonName: clampStr(cert.commonName, 200) || 'Apple Signing Certificate',
        teamId: clampStr(cert.teamId, 64),
        teamName: clampStr(cert.teamName, 160),
        serialNumber: clampStr(cert.serialNumber, 128),
        status: cert.status,
        validationProvider: cert.validationProvider,
        validationMessage: clampStr(cert.validationMessage, 500),
        expiresAt: clampStr(cert.expiresAt, 64) || '',
        importedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        isDefault: Boolean(cert.isDefault),
        hasEncryptedVaultFile: Boolean(cert.hasEncryptedVaultFile),
        hasSavedCredential:
          typeof cert.hasSavedCredential === 'boolean' ? cert.hasSavedCredential : undefined,
        provisioningProfileName: clampStr(cert.provisioningProfileName, 200),
        bundleIdPattern: clampStr(cert.bundleIdPattern, 200),
        appIdName: clampStr(cert.appIdName, 200),
        profileUuid: clampStr(cert.profileUuid, 128),
        profileExpiresAt: clampStr(cert.profileExpiresAt, 64),
        provisionedDeviceCount:
          typeof cert.provisionedDeviceCount === 'number'
            ? Math.max(0, Math.min(100000, cert.provisionedDeviceCount))
            : undefined,
        entitlementsSummary: clampStr(cert.entitlementsSummary, 500),
      }),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, certPath);
  }
}

export async function renameCertificateMetadata(
  uid: string,
  certificateId: string,
  newName: string,
): Promise<void> {
  if (!db) return;
  const certPath = `users/${uid}/certificates/${certificateId}`;
  const certRef = doc(db, 'users', uid, 'certificates', certificateId);
  try {
    await updateDoc(certRef, {
      name: clampStr(newName, 120) || 'Apple Certificate',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, certPath);
  }
}

export async function setDefaultCertificate(
  uid: string,
  targetCertId: string,
  allCertificates: SigningCertificate[],
): Promise<void> {
  if (!db) return;
  const batchPath = `users/${uid}/certificates`;
  try {
    const batch = writeBatch(db);
    for (const c of allCertificates) {
      if (c.id === targetCertId && !c.isDefault) {
        batch.update(doc(db, 'users', uid, 'certificates', c.id), {
          isDefault: true,
          updatedAt: serverTimestamp(),
        });
      } else if (c.id !== targetCertId && c.isDefault) {
        batch.update(doc(db, 'users', uid, 'certificates', c.id), {
          isDefault: false,
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, batchPath);
  }
}

export async function updateCertificateValidation(
  uid: string,
  certificateId: string,
  patch: Pick<
    SigningCertificate,
    | 'status'
    | 'validationProvider'
    | 'validationMessage'
    | 'expiresAt'
    | 'teamId'
    | 'teamName'
    | 'commonName'
    | 'serialNumber'
  > & {
    hasEncryptedVaultFile?: boolean;
    hasSavedCredential?: boolean;
  },
): Promise<void> {
  if (!db) return;
  const certPath = `users/${uid}/certificates/${certificateId}`;
  const certRef = doc(db, 'users', uid, 'certificates', certificateId);
  try {
    await updateDoc(
      certRef,
      stripUndefined({
        status: patch.status,
        validationProvider: patch.validationProvider,
        validationMessage: clampStr(patch.validationMessage, 500),
        expiresAt: clampStr(patch.expiresAt, 64) || '',
        teamId: clampStr(patch.teamId, 64),
        teamName: clampStr(patch.teamName, 160),
        commonName: clampStr(patch.commonName, 200),
        serialNumber: clampStr(patch.serialNumber, 128),
        hasEncryptedVaultFile: patch.hasEncryptedVaultFile,
        hasSavedCredential: patch.hasSavedCredential,
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, certPath);
  }
}

export async function deleteCertificateMetadata(
  uid: string,
  certificateId: string,
): Promise<void> {
  if (!db) return;
  const certPath = `users/${uid}/certificates/${certificateId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'certificates', certificateId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, certPath);
  }
}

export function subscribeSigningHistory(
  uid: string,
  onData: (entries: SigningHistoryEntry[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  if (!db) return () => {};
  const historyPath = `users/${uid}/signingHistory`;
  const q = query(
    collection(db, 'users', uid, 'signingHistory'),
    orderBy('createdAt', 'desc'),
    limit(50),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: SigningHistoryEntry[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          ownerId: String(d.ownerId || uid),
          ipaFileName: String(d.ipaFileName || 'app.ipa'),
          ipaSizeBytes: typeof d.ipaSizeBytes === 'number' ? d.ipaSizeBytes : 0,
          certificateId: String(d.certificateId || ''),
          certificateName: String(d.certificateName || 'Certificate'),
          bundleId: String(d.bundleId || ''),
          originalBundleId:
            typeof d.originalBundleId === 'string' ? d.originalBundleId : undefined,
          displayName: String(d.displayName || 'Application'),
          version: String(d.version || '1.0'),
          status: d.status || 'failed',
          statusMessage: String(d.statusMessage || ''),
          artifactId: typeof d.artifactId === 'string' ? d.artifactId : undefined,
          createdAt: toDateOrNull(d.createdAt),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, historyPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function addSigningHistoryEntry(
  uid: string,
  signingId: string,
  entry: Omit<SigningHistoryEntry, 'id' | 'ownerId' | 'createdAt'>,
): Promise<void> {
  if (!db) return;
  const entryPath = `users/${uid}/signingHistory/${signingId}`;
  try {
    await setDoc(
      doc(db, 'users', uid, 'signingHistory', signingId),
      stripUndefined({
        ownerId: uid,
        ipaFileName: clampStr(entry.ipaFileName, 255) || 'app.ipa',
        ipaSizeBytes: Math.max(0, Number(entry.ipaSizeBytes) || 0),
        certificateId: entry.certificateId,
        certificateName: clampStr(entry.certificateName, 120) || 'Certificate',
        bundleId: clampStr(entry.bundleId, 200) || 'com.unknown.app',
        originalBundleId: clampStr(entry.originalBundleId, 200),
        displayName: clampStr(entry.displayName, 120) || 'Application',
        version: clampStr(entry.version, 64) || '1.0',
        status: entry.status,
        statusMessage: clampStr(entry.statusMessage, 500) || '',
        artifactId: clampStr(entry.artifactId, 128),
        createdAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, entryPath);
  }
}

export async function deleteSigningHistoryEntry(uid: string, signingId: string): Promise<void> {
  if (!db) return;
  const entryPath = `users/${uid}/signingHistory/${signingId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'signingHistory', signingId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, entryPath);
  }
}

async function deleteEntireSubcollection(
  uid: string,
  subcollection: 'certificates' | 'signingHistory' | 'settings',
): Promise<number> {
  if (!db) return 0;
  let totalDeleted = 0;
  // Loop in bounded batches so >100 documents are fully removed cleanly
  while (true) {
    const snap = await getDocs(query(collection(db, 'users', uid, subcollection), limit(100)));
    if (snap.empty) break;
    const batch = writeBatch(db);
    snap.docs.forEach((docSnap) => batch.delete(docSnap.ref));
    await batch.commit();
    totalDeleted += snap.docs.length;
    if (snap.docs.length < 100) break;
  }
  return totalDeleted;
}

export async function wipeUserCertificatesAndHistory(uid: string): Promise<{
  deletedCertificates: number;
  deletedHistory: number;
}> {
  if (!db) return { deletedCertificates: 0, deletedHistory: 0 };
  try {
    const deletedCertificates = await deleteEntireSubcollection(uid, 'certificates');
    const deletedHistory = await deleteEntireSubcollection(uid, 'signingHistory');

    // Clear stale defaultCertificateId while preserving user profile & preferences
    const settingsRef = doc(db, 'users', uid, 'settings', DEFAULT_SETTINGS_DOC_ID);
    const settingsSnap = await getDoc(settingsRef);
    if (settingsSnap.exists() && settingsSnap.data()?.defaultCertificateId) {
      await updateDoc(settingsRef, {
        defaultCertificateId: deleteField(),
        updatedAt: serverTimestamp(),
      });
    }

    return { deletedCertificates, deletedHistory };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}/certificates`);
  }
}

export async function deleteAllUserFirestoreData(uid: string): Promise<void> {
  if (!db) return;
  try {
    await deleteEntireSubcollection(uid, 'certificates');
    await deleteEntireSubcollection(uid, 'signingHistory');
    await deleteEntireSubcollection(uid, 'settings');
    await deleteDoc(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
  }
}
