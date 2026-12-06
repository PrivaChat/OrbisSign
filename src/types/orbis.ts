export type CertificateStatus = 'valid' | 'expiring_soon' | 'expired' | 'revoked' | 'unknown';

export type ValidationProvider = 'local_pkcs12' | 'sideloading_net' | 'unverified';

export type AppTab = 'dashboard' | 'certificates' | 'signing' | 'history' | 'settings';

export type AppAppearance = 'obsidian' | 'oled';
export type AppLanguage = 'en' | 'de' | 'es' | 'fr' | 'ja';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface UserSettings {
  ownerId: string;
  appearance: AppAppearance;
  animationsEnabled: boolean;
  language: AppLanguage;
  notificationsEnabled: boolean;
  defaultCertificateId?: string;
  updatedAt: Date | null;
}

export interface SigningCertificate {
  id: string;
  ownerId: string;
  name: string;
  commonName: string;
  teamId?: string;
  teamName?: string;
  serialNumber?: string;
  status: CertificateStatus;
  validationProvider: ValidationProvider;
  validationMessage?: string;
  expiresAt: string;
  importedAt: Date | null;
  updatedAt: Date | null;
  isDefault: boolean;
  hasEncryptedVaultFile: boolean;
  hasSavedCredential?: boolean;
  provisioningProfileName?: string;
  bundleIdPattern?: string;
  appIdName?: string;
  profileUuid?: string;
  profileExpiresAt?: string;
  provisionedDeviceCount?: number;
  entitlementsSummary?: string;
}

export type SigningOutcomeStatus = 'signed' | 'failed' | 'unavailable';

export interface SigningHistoryEntry {
  id: string;
  ownerId: string;
  ipaFileName: string;
  ipaSizeBytes: number;
  certificateId: string;
  certificateName: string;
  bundleId: string;
  originalBundleId?: string;
  displayName: string;
  version: string;
  status: SigningOutcomeStatus;
  statusMessage: string;
  artifactId?: string;
  createdAt: Date | null;
}

export interface ServerCapabilities {
  persistentVaultConfigured: boolean;
  signingEngineConfigured: boolean;
  signingEngineType: 'zsign' | 'external_service' | 'none';
  sideloadingApiUrl: string;
  flarestoreNotes: string;
  maxIpaUploadBytes: number;
  maxCertUploadBytes: number;
  uploadChunkSizeBytes: number;
  firebaseStorageBucket?: string;
  firebaseStorageUploadEnabled: boolean;
}

export interface ParsedCertificateInspection {
  commonName: string;
  teamId?: string;
  teamName?: string;
  serialNumber?: string;
  expiresAt: string;
  notBefore?: string;
  hasPrivateKey: boolean;
  status: CertificateStatus;
  validationProvider: ValidationProvider;
  validationMessage: string;
  provisioningProfile?: {
    name?: string;
    teamId?: string;
    teamName?: string;
    appIdName?: string;
    bundleIdPattern?: string;
    uuid?: string;
    expiresAt?: string;
    provisionedDeviceCount?: number;
    entitlementsSummary?: string;
  };
  remoteValidation?: {
    attempted: boolean;
    reachable: boolean;
    provider: 'sideloading.net';
    status?: CertificateStatus;
    message: string;
    rawStatusText?: string;
  };
}

export interface IpaAppBundleMetadata {
  appBundlePath: string;
  bundleId: string;
  displayName?: string;
  appName?: string;
  version?: string;
  buildVersion?: string;
  minOsVersion?: string;
  supportedDevices?: string[];
  requiredDeviceCapabilities?: string[];
  supportedPlatforms?: string[];
}

export interface ParsedIpaInfo {
  fileName: string;
  fileSizeBytes: number;
  appBundlePath: string;
  bundleId: string;
  displayName?: string;
  appName?: string;
  version?: string;
  buildVersion?: string;
  minOsVersion?: string;
  supportedDevices?: string[];
  requiredDeviceCapabilities?: string[];
  supportedPlatforms?: string[];
  detectedBundles?: IpaAppBundleMetadata[];
  hasProvisioningProfileInside: boolean;
}

export interface VaultCertificateStatus {
  vaultStored: boolean;
  passwordStored: boolean;
  decryptable: boolean;
  reason?: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}

export interface SignedArtifactResult {
  status: 'signed';
  artifactId: string;
  downloadUrl: string;
  manifestUrl?: string;
  otaInstallUrl?: string;
  signedSizeBytes: number;
  bundleId?: string;
  displayName?: string;
  version?: string;
  message: string;
}

export interface SyncErrorState {
  title: string;
  message: string;
  retryable: boolean;
}
