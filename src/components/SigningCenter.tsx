import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FileSignature,
  KeyRound,
  Layers,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import {
  cleanupChunkedUploadClient,
  downloadSignedIpaArtifact,
  fetchVaultCertificateStatuses,
  inspectIpaArchive,
  submitIpaSignRequest,
  type UploadProgressSnapshot,
} from '../services/apiClient';
import { addSigningHistoryEntry } from '../services/firestoreService';
import type {
  IpaAppBundleMetadata,
  ParsedIpaInfo,
  ServerCapabilities,
  SigningCertificate,
  VaultCertificateStatus,
} from '../types/orbis';
import {
  MAX_IPA_FILE_BYTES,
  computeCertificateStatus,
  evaluateSigningCompatibility,
  formatBytes,
  selectBestProvisioningProfile,
  validateIpaUploadInput,
} from '../utils/certLogic';
import { SigningProgress, type SigningStepState } from './SigningProgress';

interface SigningCenterProps {
  uid: string | null;
  isPreviewMode: boolean;
  certificates: SigningCertificate[];
  capabilities: ServerCapabilities | null;
  onOpenImporter: () => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export const SigningCenter: React.FC<SigningCenterProps> = ({
  uid,
  isPreviewMode,
  certificates,
  capabilities,
  onOpenImporter,
  onToast,
}) => {
  const ipaInputRef = useRef<HTMLInputElement>(null);
  const activeAbortRef = useRef<AbortController | null>(null);

  const maxIpaBytes = capabilities?.maxIpaUploadBytes || MAX_IPA_FILE_BYTES;
  const chunkSizeBytes = capabilities?.uploadChunkSizeBytes;

  const defaultCert = useMemo(
    () => certificates.find((c) => c.isDefault) || certificates[0] || null,
    [certificates],
  );

  const [selectedCertId, setSelectedCertId] = useState<string>(defaultCert?.id || '');
  const [selectedProfileSourceId, setSelectedProfileSourceId] = useState<string>(
    defaultCert?.id || '',
  );
  const [manualProfileOverride, setManualProfileOverride] = useState(false);
  const [autoProfileReason, setAutoProfileReason] = useState<string>('');

  const [vaultStatuses, setVaultStatuses] = useState<Record<string, VaultCertificateStatus>>({});
  const [vaultStatusLoaded, setVaultStatusLoaded] = useState(false);

  const [ipaFile, setIpaFile] = useState<File | null>(null);
  const [preUploadedId, setPreUploadedId] = useState<string | undefined>(undefined);
  const [ipaInfo, setIpaInfo] = useState<ParsedIpaInfo | null>(null);
  const [selectedBundlePath, setSelectedBundlePath] = useState<string>('');
  const [inspectingIpa, setInspectingIpa] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState<UploadProgressSnapshot | null>(null);
  const [dragActive, setDragActive] = useState(false);

  // Editable user overrides (populated from original extracted metadata)
  const [bundleId, setBundleId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [version, setVersion] = useState('');
  const [buildVersion, setBuildVersion] = useState('');

  // Fallback recovery password ONLY used if saved credential is unavailable or undecryptable
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [showRecoveryPassword, setShowRecoveryPassword] = useState(false);

  const [signing, setSigning] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressSnapshot | null>(null);
  const [signingError, setSigningError] = useState<string | null>(null);
  const [copiedOta, setCopiedOta] = useState(false);
  const [signedResult, setSignedResult] = useState<{
    artifactId: string;
    fileName: string;
    sizeBytes: number;
    otaInstallUrl?: string;
    manifestUrl?: string;
    bundleId?: string;
    displayName?: string;
    version?: string;
  } | null>(null);

  const [pipelineSteps, setPipelineSteps] = useState<SigningStepState[]>([
    { id: 'ipa', label: 'Inspect IPA bundle & Info.plist', status: 'pending' },
    { id: 'compat', label: 'Verify credentials & entitlements', status: 'pending' },
    { id: 'sign', label: 'Stream IPA & sign package', status: 'pending' },
  ]);
  const [pipelineProgress, setPipelineProgress] = useState(0);

  // Cleanup any unconsumed pre-uploaded file if component unmounts or user swaps IPA
  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
    };
  }, []);

  // Load backend vault + credential availability (never exposes passwords)
  useEffect(() => {
    if (isPreviewMode || !uid || certificates.length === 0) {
      setVaultStatuses({});
      setVaultStatusLoaded(false);
      return;
    }
    let active = true;
    void fetchVaultCertificateStatuses()
      .then((res) => {
        if (!active) return;
        setVaultStatuses(res.certificates || {});
        setVaultStatusLoaded(true);
      })
      .catch(() => {
        if (active) setVaultStatusLoaded(false);
      });
    return () => {
      active = false;
    };
  }, [uid, isPreviewMode, certificates]);

  // Keep selected certificate initialized
  useEffect(() => {
    if ((!selectedCertId || !certificates.some((c) => c.id === selectedCertId)) && defaultCert) {
      setSelectedCertId(defaultCert.id);
      setManualProfileOverride(false);
    }
  }, [defaultCert, selectedCertId, certificates]);

  const selectedCert = useMemo(
    () => certificates.find((c) => c.id === selectedCertId) || null,
    [certificates, selectedCertId],
  );

  // Step 4: Automatically select compatible provisioning profile unless user explicitly overrides
  useEffect(() => {
    if (!certificates.length || manualProfileOverride) return;
    const recommendation = selectBestProvisioningProfile(
      certificates,
      selectedCert,
      bundleId || ipaInfo?.bundleId || '',
    );
    if (recommendation.recommendedCertId) {
      setSelectedProfileSourceId(recommendation.recommendedCertId);
    }
    setAutoProfileReason(recommendation.reason);
  }, [certificates, selectedCert, bundleId, ipaInfo, manualProfileOverride]);

  const selectedProfileCert = useMemo(
    () => certificates.find((c) => c.id === selectedProfileSourceId) || selectedCert,
    [certificates, selectedProfileSourceId, selectedCert],
  );

  const activeOriginalBundle: IpaAppBundleMetadata | null = useMemo(() => {
    if (!ipaInfo) return null;
    if (ipaInfo.detectedBundles && ipaInfo.detectedBundles.length > 0) {
      return (
        ipaInfo.detectedBundles.find((b) => b.appBundlePath === selectedBundlePath) ||
        ipaInfo.detectedBundles[0]
      );
    }
    return {
      appBundlePath: ipaInfo.appBundlePath,
      bundleId: ipaInfo.bundleId,
      displayName: ipaInfo.displayName,
      appName: ipaInfo.appName,
      version: ipaInfo.version,
      buildVersion: ipaInfo.buildVersion,
      minOsVersion: ipaInfo.minOsVersion,
      supportedDevices: ipaInfo.supportedDevices,
      requiredDeviceCapabilities: ipaInfo.requiredDeviceCapabilities,
      supportedPlatforms: ipaInfo.supportedPlatforms,
    };
  }, [ipaInfo, selectedBundlePath]);

  const applyBundleMetadataToFields = (bundle: IpaAppBundleMetadata) => {
    setSelectedBundlePath(bundle.appBundlePath);
    setBundleId(bundle.bundleId || '');
    setDisplayName(bundle.displayName || '');
    setVersion(bundle.version || '');
    setBuildVersion(bundle.buildVersion || '');
  };

  const hasUserModifications = useMemo(() => {
    if (!activeOriginalBundle) return false;
    return (
      bundleId !== (activeOriginalBundle.bundleId || '') ||
      displayName !== (activeOriginalBundle.displayName || '') ||
      version !== (activeOriginalBundle.version || '') ||
      buildVersion !== (activeOriginalBundle.buildVersion || '')
    );
  }, [activeOriginalBundle, bundleId, displayName, version, buildVersion]);

  const selectedCertVaultStatus: VaultCertificateStatus | null = useMemo(() => {
    if (!selectedCert) return null;
    if (vaultStatusLoaded && vaultStatuses[selectedCert.id]) {
      return vaultStatuses[selectedCert.id];
    }
    if (vaultStatusLoaded) {
      return {
        vaultStored: false,
        passwordStored: false,
        decryptable: false,
        reason: 'Encrypted certificate files were not found on this server.',
      };
    }
    return {
      vaultStored: Boolean(selectedCert.hasEncryptedVaultFile),
      passwordStored: Boolean(selectedCert.hasSavedCredential),
      decryptable: Boolean(selectedCert.hasEncryptedVaultFile),
    };
  }, [selectedCert, vaultStatusLoaded, vaultStatuses]);

  const savedCredentialReady = Boolean(
    selectedCertVaultStatus?.vaultStored &&
      selectedCertVaultStatus?.decryptable &&
      selectedCertVaultStatus?.passwordStored,
  );

  const compatibility = useMemo(() => {
    if (!selectedCert) return null;
    const effectiveStatus =
      selectedCert.status === 'revoked'
        ? 'revoked'
        : computeCertificateStatus(selectedCert.expiresAt, false);
    return evaluateSigningCompatibility({
      certStatus: effectiveStatus,
      certTeamId: selectedCert.teamId,
      profileTeamId: selectedProfileCert?.teamId,
      profileBundlePattern: selectedProfileCert?.bundleIdPattern,
      profileExpiresAt: selectedProfileCert?.profileExpiresAt,
      targetBundleId: bundleId || activeOriginalBundle?.bundleId || 'com.example.app',
    });
  }, [selectedCert, selectedProfileCert, bundleId, activeOriginalBundle]);

  const handleCancelActiveTransfer = () => {
    activeAbortRef.current?.abort();
    if (preUploadedId) {
      void cleanupChunkedUploadClient(preUploadedId);
      setPreUploadedId(undefined);
    }
  };

  const handleIpaFile = async (file: File | null) => {
    activeAbortRef.current?.abort();
    if (preUploadedId) {
      void cleanupChunkedUploadClient(preUploadedId);
      setPreUploadedId(undefined);
    }

    setSigningError(null);
    setSignedResult(null);
    setIpaInfo(null);
    setSelectedBundlePath('');
    setBundleId('');
    setDisplayName('');
    setVersion('');
    setBuildVersion('');
    setAnalysisProgress(null);

    if (!file) {
      setIpaFile(null);
      return;
    }

    const fileValidation = validateIpaUploadInput(
      { name: file.name, size: file.size },
      maxIpaBytes,
    );
    if (!fileValidation.valid) {
      setIpaFile(null);
      setSigningError(fileValidation.error || 'Invalid IPA file.');
      return;
    }

    setIpaFile(file);

    if (isPreviewMode || !uid) {
      setPipelineProgress(0);
      setPipelineSteps([
        {
          id: 'ipa',
          label: 'Inspect IPA bundle & Info.plist',
          status: 'error',
          detail: 'Sign in with Google to extract Info.plist metadata on the server.',
        },
        { id: 'compat', label: 'Verify credentials & entitlements', status: 'pending' },
        { id: 'sign', label: 'Stream IPA & sign package', status: 'pending' },
      ]);
      setSigningError('Sign in with Google to analyze IPA archives and extract Info.plist metadata.');
      return;
    }

    const controller = new AbortController();
    activeAbortRef.current = controller;

    setInspectingIpa(true);
    setPipelineSteps([
      {
        id: 'ipa',
        label: 'Inspect IPA bundle & Info.plist',
        status: 'active',
        detail: 'Extracting application metadata...',
      },
      { id: 'compat', label: 'Verify credentials & entitlements', status: 'pending' },
      { id: 'sign', label: 'Stream IPA & sign package', status: 'pending' },
    ]);
    setPipelineProgress(25);

    try {
      const info = await inspectIpaArchive({
        ipaFile: file,
        chunkSizeBytes,
        signal: controller.signal,
        onProgress: (snap) => setAnalysisProgress(snap),
      });

      setIpaInfo(info);
      setPreUploadedId(info.preUploadedId);

      const primaryBundle: IpaAppBundleMetadata =
        (info.detectedBundles && info.detectedBundles[0]) || {
          appBundlePath: info.appBundlePath,
          bundleId: info.bundleId,
          displayName: info.displayName,
          appName: info.appName,
          version: info.version,
          buildVersion: info.buildVersion,
          minOsVersion: info.minOsVersion,
          supportedDevices: info.supportedDevices,
          requiredDeviceCapabilities: info.requiredDeviceCapabilities,
          supportedPlatforms: info.supportedPlatforms,
        };

      applyBundleMetadataToFields(primaryBundle);
      setManualProfileOverride(false);
      setPipelineProgress(45);
      setPipelineSteps([
        {
          id: 'ipa',
          label: 'Inspect IPA bundle & Info.plist',
          status: 'done',
          detail: `${primaryBundle.displayName || primaryBundle.bundleId} (${primaryBundle.bundleId}${primaryBundle.version ? ` · v${primaryBundle.version}` : ''})`,
        },
        {
          id: 'compat',
          label: 'Verify credentials & entitlements',
          status: 'done',
          detail: 'Original metadata extracted from Info.plist',
        },
        { id: 'sign', label: 'Stream IPA & sign package', status: 'pending' },
      ]);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to parse Info.plist from this IPA.';
      setSigningError(msg);
      setPipelineProgress(0);
      setPipelineSteps([
        { id: 'ipa', label: 'Inspect IPA bundle & Info.plist', status: 'error', detail: msg },
        { id: 'compat', label: 'Verify credentials & entitlements', status: 'pending' },
        { id: 'sign', label: 'Stream IPA & sign package', status: 'pending' },
      ]);
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      setInspectingIpa(false);
      setAnalysisProgress(null);
    }
  };

  const handleStartSigning = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningError(null);
    setSignedResult(null);

    if (isPreviewMode || !uid) {
      setSigningError('Sign in with Google to perform backend IPA signing.');
      return;
    }
    if (!ipaFile) {
      setSigningError('Select an .ipa package first.');
      return;
    }
    if (!selectedCert) {
      setSigningError('Select or import a signing certificate first.');
      return;
    }
    if (!savedCredentialReady && !recoveryPassword) {
      setSigningError(
        selectedCertVaultStatus?.reason ||
          'Saved certificate passphrase is unavailable. Re-import your .p12 certificate or enter its passphrase below.',
      );
      return;
    }
    if (!bundleId.trim()) {
      setSigningError('Target Bundle Identifier is required.');
      return;
    }

    if (compatibility && !compatibility.canAttemptSign) {
      const failed = compatibility.checks.find((c) => !c.passed);
      setSigningError(failed?.detail || 'Compatibility checks failed.');
      return;
    }

    const controller = new AbortController();
    activeAbortRef.current = controller;

    setSigning(true);
    setUploadProgress({
      loadedBytes: 0,
      totalBytes: ipaFile.size,
      percent: 0,
      stageLabel: 'Initializing chunked binary stream...',
    });
    setPipelineProgress(55);
    setPipelineSteps([
      { id: 'ipa', label: 'Inspect IPA bundle & Info.plist', status: 'done' },
      { id: 'compat', label: 'Verify credentials & entitlements', status: 'done' },
      {
        id: 'sign',
        label: 'Stream IPA & sign package',
        status: 'active',
        detail: 'Streaming IPA chunks to signing backend...',
      },
    ]);

    const signingId = crypto.randomUUID().replace(/-/g, '');
    const effectiveDisplayName = displayName.trim() || activeOriginalBundle?.displayName || activeOriginalBundle?.appName || bundleId.trim();
    const effectiveVersion = version.trim() || activeOriginalBundle?.version || '';

    try {
      const res = await submitIpaSignRequest({
        ipaFile,
        preUploadedId,
        certificateId: selectedCert.id,
        profileCertificateId: selectedProfileCert?.id,
        password: recoveryPassword || undefined,
        bundleId: bundleId.trim(),
        displayName: effectiveDisplayName,
        version: effectiveVersion,
        chunkSizeBytes,
        signal: controller.signal,
        onUploadProgress: (snap) => {
          setUploadProgress(snap);
          setPipelineProgress(50 + Math.round((snap.percent / 100) * 35));
          setPipelineSteps([
            { id: 'ipa', label: 'Inspect IPA bundle & Info.plist', status: 'done' },
            { id: 'compat', label: 'Verify credentials & entitlements', status: 'done' },
            {
              id: 'sign',
              label: 'Stream IPA & sign package',
              status: 'active',
              detail: snap.stageLabel || `Uploading ${snap.percent}%`,
            },
          ]);
        },
      });

      setPreUploadedId(undefined);
      setCopiedOta(false);
      const signedName = ipaFile.name.replace(/\.ipa$/i, '') + '-signed.ipa';
      setSignedResult({
        artifactId: res.artifactId,
        fileName: signedName,
        sizeBytes: res.signedSizeBytes,
        otaInstallUrl: res.otaInstallUrl,
        manifestUrl: res.manifestUrl,
        bundleId: res.bundleId || bundleId.trim(),
        displayName: res.displayName || effectiveDisplayName,
        version: res.version || effectiveVersion || buildVersion.trim() || '1.0',
      });
      setPipelineProgress(100);
      setPipelineSteps([
        { id: 'ipa', label: 'Inspect IPA bundle & Info.plist', status: 'done' },
        { id: 'compat', label: 'Verify credentials & entitlements', status: 'done' },
        {
          id: 'sign',
          label: 'Stream IPA & sign package',
          status: 'done',
          detail: res.message,
        },
      ]);

      setRecoveryPassword('');
      onToast(
        'success',
        'IPA Signed & Ready',
        `${signedName} is ready to install on iOS or download.`,
      );

      // Log history independently so a Firestore sync hiccup never marks a 200 OK signed IPA as failed
      try {
        await addSigningHistoryEntry(uid, signingId, {
          ipaFileName: ipaFile.name,
          ipaSizeBytes: ipaFile.size,
          certificateId: selectedCert.id,
          certificateName: selectedCert.name,
          bundleId: bundleId.trim(),
          originalBundleId: activeOriginalBundle?.bundleId,
          displayName: effectiveDisplayName,
          version: effectiveVersion || buildVersion.trim() || 'Unknown',
          status: 'signed',
          statusMessage: res.message,
          artifactId: res.artifactId,
        });
      } catch {
        onToast(
          'info',
          'History Sync Delayed',
          'Your signed IPA is ready to install below, though saving the build log to Firestore was skipped.',
        );
      }
    } catch (err) {
      setPreUploadedId(undefined);
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : 'IPA signing failed.';
      const isCancelled = code === 'UPLOAD_CANCELLED';
      const isUnavailable =
        code === 'SIGNING_BACKEND_UNAVAILABLE' || /not configured|unavailable/i.test(msg);

      setSigningError(msg);
      setPipelineProgress(45);
      setPipelineSteps([
        { id: 'ipa', label: 'Inspect IPA bundle & Info.plist', status: 'done' },
        { id: 'compat', label: 'Verify credentials & entitlements', status: 'done' },
        {
          id: 'sign',
          label: 'Stream IPA & sign package',
          status: 'error',
          detail: msg,
        },
      ]);

      if (!isCancelled) {
        try {
          await addSigningHistoryEntry(uid, signingId, {
            ipaFileName: ipaFile.name,
            ipaSizeBytes: ipaFile.size,
            certificateId: selectedCert.id,
            certificateName: selectedCert.name,
            bundleId: bundleId.trim(),
            originalBundleId: activeOriginalBundle?.bundleId,
            displayName: effectiveDisplayName,
            version: effectiveVersion || buildVersion.trim() || 'Unknown',
            status: isUnavailable ? 'unavailable' : 'failed',
            statusMessage: msg,
          });
        } catch {
          // Ignore history logging error
        }

        onToast(
          'error',
          isUnavailable ? 'Signing Backend Unavailable' : 'Signing Failed',
          msg,
        );
      } else {
        onToast('info', 'Upload Cancelled', 'Incomplete upload files were cleaned up.');
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      setSigning(false);
      setUploadProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Honest Backend Capability Banner */}
      {capabilities && !capabilities.signingEngineConfigured && (
        <div
          role="status"
          className="rounded-3xl liquid-glass-surface p-5 flex items-start gap-4 border-[#FF8738]/25"
        >
          <div className="w-10 h-10 rounded-2xl bg-[#FF8738]/15 text-[#FF8738] flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-white">
              Backend Signing Binary Not Configured
            </h2>
            <p className="text-xs text-[#A5A1AD] leading-relaxed">
              This server currently does not have <code className="font-mono-tabular text-white">zsign</code> or <code className="font-mono-tabular text-white">SIGNING_SERVICE_URL</code> configured, so actual Mach-O IPA code signing is unavailable. ORBIS SIGN will never simulate a fake signed IPA; you can still analyze .ipa Info.plist manifests, verify compatibility, and test chunked streaming up to {formatBytes(maxIpaBytes)}.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: 5-Step Guided Workflow */}
        <form onSubmit={(e) => void handleStartSigning(e)} className="lg:col-span-7 space-y-5">
          {/* STEP 1 — IMPORT IPA */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void handleIpaFile(e.dataTransfer.files?.[0] || null);
            }}
            className={`rounded-3xl liquid-glass-surface p-6 border transition-colors ${
              dragActive
                ? 'border-[#FF8738]'
                : ipaInfo
                  ? 'border-[#36D399]/40'
                  : 'border-dashed border-white/15'
            }`}
          >
            <input
              ref={ipaInputRef}
              id="ipa-file-input"
              type="file"
              accept=".ipa,application/octet-stream"
              className="sr-only"
              onChange={(e) => void handleIpaFile(e.target.files?.[0] || null)}
            />

            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#FF8738]">
                Step 1 · Import IPA
              </span>
              <span className="text-[11px] font-mono-tabular text-[#A5A1AD]">
                Max {formatBytes(maxIpaBytes)}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-[#A66AFF]/15 text-[#A66AFF] flex items-center justify-center shrink-0">
                  <FileArchive className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-white truncate">
                    {ipaFile ? ipaFile.name : 'Select IPA Package'}
                  </h3>
                  <p className="text-xs text-[#A5A1AD] mt-0.5 leading-relaxed break-words">
                    {inspectingIpa
                      ? analysisProgress?.stageLabel || 'Analyzing archive structure...'
                      : ipaInfo
                        ? `${formatBytes(ipaInfo.fileSizeBytes)} · ${ipaInfo.appBundlePath}`
                        : `Drag & drop an .ipa archive or browse files (up to ${formatBytes(maxIpaBytes)})`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {inspectingIpa && (
                  <button
                    type="button"
                    onClick={handleCancelActiveTransfer}
                    className="h-11 px-3.5 rounded-2xl bg-[#FF5555]/15 text-xs font-semibold text-[#FF5555] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                    <span>Cancel</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={signing}
                  onClick={() => ipaInputRef.current?.click()}
                  className="h-11 px-4 rounded-2xl liquid-glass-control text-xs font-semibold text-white inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <UploadCloud className="w-4 h-4 text-[#FF8738]" />
                  <span>{ipaFile ? 'Change IPA' : 'Choose .ipa'}</span>
                </button>
              </div>
            </div>

            {inspectingIpa && analysisProgress && (
              <div className="mt-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[#A5A1AD]">
                  <span>{analysisProgress.stageLabel}</span>
                  <span className="font-mono-tabular">{analysisProgress.percent}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-[#1B1922] overflow-hidden">
                  <div
                    className="h-full orbis-gradient transition-all duration-200"
                    style={{ width: `${analysisProgress.percent}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* STEP 2 — AUTOMATIC METADATA DETECTION & OVERRIDES */}
          <div className="rounded-3xl liquid-glass-surface p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#A66AFF] block">
                  Step 2 · Extracted Metadata &amp; Overrides
                </span>
                <h3 className="text-base font-semibold text-white mt-0.5">Bundle Configuration</h3>
              </div>

              {hasUserModifications && activeOriginalBundle && (
                <button
                  type="button"
                  onClick={() => applyBundleMetadataToFields(activeOriginalBundle)}
                  className="h-8 px-3 rounded-xl liquid-glass-control text-xs font-medium text-[#FF8738] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset to Original</span>
                </button>
              )}
            </div>

            {/* Multiple .app bundles selector if IPA contains >1 top-level bundle */}
            {ipaInfo?.detectedBundles && ipaInfo.detectedBundles.length > 1 && (
              <div className="rounded-2xl liquid-glass-card p-3.5 space-y-2 border-[#A66AFF]/30">
                <label
                  htmlFor="ipa-bundle-selector"
                  className="flex items-center gap-2 text-xs font-semibold text-[#A66AFF]"
                >
                  <Layers className="w-4 h-4" />
                  <span>
                    Multiple Application Bundles Detected ({ipaInfo.detectedBundles.length})
                  </span>
                </label>
                <div className="relative">
                  <select
                    id="ipa-bundle-selector"
                    value={selectedBundlePath}
                    onChange={(e) => {
                      const chosen = ipaInfo.detectedBundles?.find(
                        (b) => b.appBundlePath === e.target.value,
                      );
                      if (chosen) applyBundleMetadataToFields(chosen);
                    }}
                    className="w-full h-10 pl-3.5 pr-9 appearance-none rounded-xl liquid-glass-input text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#A66AFF] cursor-pointer"
                  >
                    {ipaInfo.detectedBundles.map((b) => (
                      <option key={b.appBundlePath} value={b.appBundlePath}>
                        {b.appBundlePath} — {b.displayName || b.bundleId} ({b.bundleId})
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-[#A5A1AD] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                </div>
              </div>
            )}

            {/* Original Info.plist Snapshot (kept separate from user edits) */}
            {activeOriginalBundle && (
              <div className="rounded-2xl liquid-glass-card p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">Original Info.plist Metadata</span>
                  <span className="font-mono-tabular text-[11px] text-[#36D399]">Read-only</span>
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 pt-1">
                  <div>
                    <dt className="text-[#A5A1AD]">Application Name</dt>
                    <dd className="text-white truncate">
                      {activeOriginalBundle.displayName || activeOriginalBundle.appName || 'Not specified'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#A5A1AD]">Bundle Identifier</dt>
                    <dd className="text-white font-mono-tabular truncate">
                      {activeOriginalBundle.bundleId}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#A5A1AD]">Marketing Version · Build</dt>
                    <dd className="text-white font-mono-tabular truncate">
                      {activeOriginalBundle.version || 'Not specified'}
                      {activeOriginalBundle.buildVersion
                        ? ` (${activeOriginalBundle.buildVersion})`
                        : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#A5A1AD]">Minimum iOS · Devices</dt>
                    <dd className="text-white truncate">
                      {activeOriginalBundle.minOsVersion
                        ? `iOS ${activeOriginalBundle.minOsVersion}`
                        : 'Not specified'}
                      {activeOriginalBundle.supportedDevices?.length
                        ? ` · ${activeOriginalBundle.supportedDevices.join(', ')}`
                        : ''}
                    </dd>
                  </div>
                  {activeOriginalBundle.requiredDeviceCapabilities?.length ? (
                    <div className="sm:col-span-2">
                      <dt className="text-[#A5A1AD]">Required Capabilities</dt>
                      <dd className="text-white font-mono-tabular truncate">
                        {activeOriginalBundle.requiredDeviceCapabilities.join(', ')}
                      </dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            )}

            {/* Editable Signing Fields */}
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="target-bundle-id" className="block text-xs font-medium text-[#A5A1AD]">
                    Target Bundle Identifier
                  </label>
                  {activeOriginalBundle && bundleId !== activeOriginalBundle.bundleId && (
                    <span className="text-[11px] text-[#FF8738]">Modified</span>
                  )}
                </div>
                <input
                  id="target-bundle-id"
                  type="text"
                  value={bundleId}
                  onChange={(e) => setBundleId(e.target.value)}
                  placeholder="Populated automatically from Info.plist"
                  className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm font-mono-tabular text-white placeholder-[#A5A1AD]/50 focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5 sm:col-span-1">
                  <div className="flex items-center justify-between">
                    <label htmlFor="target-display-name" className="block text-xs font-medium text-[#A5A1AD]">
                      Display Name
                    </label>
                    {activeOriginalBundle &&
                      displayName !== (activeOriginalBundle.displayName || '') && (
                        <span className="text-[11px] text-[#FF8738]">Edited</span>
                      )}
                  </div>
                  <input
                    id="target-display-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="App display name"
                    className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-white placeholder-[#A5A1AD]/50 focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="target-version" className="block text-xs font-medium text-[#A5A1AD]">
                      App Version
                    </label>
                    {activeOriginalBundle &&
                      version !== (activeOriginalBundle.version || '') && (
                        <span className="text-[11px] text-[#FF8738]">Edited</span>
                      )}
                  </div>
                  <input
                    id="target-version"
                    type="text"
                    value={version}
                    onChange={(e) => setVersion(e.target.value)}
                    placeholder="e.g. 1.0.0"
                    className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm font-mono-tabular text-white placeholder-[#A5A1AD]/50 focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="target-build-version" className="block text-xs font-medium text-[#A5A1AD]">
                    Build Number
                  </label>
                  <input
                    id="target-build-version"
                    type="text"
                    value={buildVersion}
                    onChange={(e) => setBuildVersion(e.target.value)}
                    placeholder="e.g. 100"
                    className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm font-mono-tabular text-white placeholder-[#A5A1AD]/50 focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* STEP 3 & STEP 4 — CERTIFICATE & PROVISIONING PROFILE SELECTION */}
          <div className="rounded-3xl liquid-glass-surface p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#FF8738] block">
                  Step 3 &amp; 4 · Certificate &amp; Profile
                </span>
                <h3 className="text-base font-semibold text-white mt-0.5">Signing Identity</h3>
              </div>
              {certificates.length === 0 && (
                <button
                  type="button"
                  onClick={onOpenImporter}
                  className="text-xs font-semibold text-[#FF8738] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Import Certificate</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="signing-cert-select" className="block text-xs font-medium text-[#A5A1AD]">
                  Certificate (.p12)
                </label>
                <div className="relative">
                  <select
                    id="signing-cert-select"
                    value={selectedCertId}
                    onChange={(e) => {
                      setSelectedCertId(e.target.value);
                      setManualProfileOverride(false);
                      setRecoveryPassword('');
                    }}
                    className="w-full h-11 pl-3.5 pr-9 appearance-none rounded-2xl liquid-glass-input text-sm text-white focus:outline-none focus:ring-2 focus:ring-[#FF8738] cursor-pointer"
                  >
                    {certificates.length === 0 ? (
                      <option value="">No certificates imported</option>
                    ) : (
                      certificates.map((cert) => (
                        <option key={cert.id} value={cert.id}>
                          {cert.name} {cert.teamId ? `(${cert.teamId})` : ''}
                        </option>
                      ))
                    )}
                  </select>
                  <ChevronDown className="w-4 h-4 text-[#A5A1AD] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="signing-profile-select" className="block text-xs font-medium text-[#A5A1AD]">
                    Provisioning Profile
                  </label>
                  {!manualProfileOverride && certificates.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#36D399]">
                      <Sparkles className="w-3 h-3" />
                      <span>Auto-matched</span>
                    </span>
                  )}
                </div>
                <div className="relative">
                  <select
                    id="signing-profile-select"
                    value={selectedProfileSourceId}
                    onChange={(e) => {
                      setSelectedProfileSourceId(e.target.value);
                      setManualProfileOverride(true);
                    }}
                    className="w-full h-11 pl-3.5 pr-9 appearance-none rounded-2xl liquid-glass-input text-sm text-white focus:outline-none focus:ring-2 focus:ring-[#A66AFF] cursor-pointer"
                  >
                    {certificates.length === 0 ? (
                      <option value="">No profiles available</option>
                    ) : (
                      certificates.map((cert) => (
                        <option key={cert.id} value={cert.id}>
                          {cert.provisioningProfileName || `${cert.name} (No profile)`}
                        </option>
                      ))
                    )}
                  </select>
                  <ChevronDown className="w-4 h-4 text-[#A5A1AD] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                </div>
              </div>
            </div>

            {autoProfileReason && certificates.length > 0 && !manualProfileOverride && (
              <p className="text-[11px] text-[#A5A1AD] leading-relaxed">{autoProfileReason}</p>
            )}

            {/* Stored Credential Status (never asks for P12 password again when saved!) */}
            {selectedCert && (
              savedCredentialReady ? (
                <div className="rounded-2xl bg-[#36D399]/10 border border-[#36D399]/25 p-3.5 flex items-start gap-3 text-xs">
                  <KeyRound className="w-4 h-4 text-[#36D399] shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold text-[#36D399]">
                      Saved Encrypted Credential Active
                    </p>
                    <p className="text-[#A5A1AD] leading-relaxed">
                      The backend vault holds an AES-256-GCM encrypted passphrase bound to this certificate and your Firebase UID. No password re-entry required.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl bg-[#FF8738]/10 border border-[#FF8738]/30 p-4 space-y-3 text-xs">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-[#FF8738] shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-white">Saved Credential Unavailable</p>
                      <p className="text-[#A5A1AD] mt-0.5 leading-relaxed">
                        {selectedCertVaultStatus?.reason ||
                          'No encrypted passphrase is available on the server for this certificate. Re-import the .p12 certificate or enter its passphrase below if the .p12 file is present.'}
                      </p>
                    </div>
                  </div>
                  {selectedCertVaultStatus?.vaultStored && (
                    <div className="relative">
                      <input
                        id="signing-p12-recovery-password"
                        type={showRecoveryPassword ? 'text' : 'password'}
                        value={recoveryPassword}
                        onChange={(e) => setRecoveryPassword(e.target.value)}
                        placeholder="Enter P12 passphrase to unlock this certificate"
                        autoComplete="off"
                        className="w-full h-10 pl-3.5 pr-10 rounded-xl liquid-glass-input text-xs text-white placeholder-[#A5A1AD]/50 focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                      />
                      <button
                        type="button"
                        aria-label={showRecoveryPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowRecoveryPassword((v) => !v)}
                        className="absolute right-1 top-1/2 -translate-y-1/2 p-1.5 text-[#A5A1AD] hover:text-white cursor-pointer"
                      >
                        {showRecoveryPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )
            )}
          </div>

          {/* STEP 5 — SIGN & STREAM PROGRESS */}
          <div className="rounded-3xl liquid-glass-surface p-6 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#A66AFF]">
                Step 5 · Sign Package
              </span>
              {ipaFile && (
                <span className="text-[11px] font-mono-tabular text-[#A5A1AD]">
                  {formatBytes(ipaFile.size)}
                </span>
              )}
            </div>

            {signing && uploadProgress && (
              <div className="rounded-2xl liquid-glass-card p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-white font-medium truncate">
                    {uploadProgress.stageLabel || 'Streaming IPA...'}
                  </span>
                  <span className="font-mono-tabular text-[#FF8738] shrink-0">
                    {uploadProgress.percent}%
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#1B1922] overflow-hidden">
                  <div
                    className="h-full orbis-gradient transition-all duration-150"
                    style={{ width: `${uploadProgress.percent}%` }}
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleCancelActiveTransfer}
                    className="text-xs font-medium text-[#FF5555] hover:underline cursor-pointer"
                  >
                    Cancel Upload &amp; Clean Up
                  </button>
                </div>
              </div>
            )}

            {signingError && (
              <div
                role="alert"
                className="rounded-2xl bg-[#FF5555]/12 p-4 flex items-start gap-3 text-xs text-[#FF5555]"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="text-white/90 leading-relaxed">{signingError}</p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={signing || inspectingIpa}
                className="flex-1 h-12 px-6 rounded-2xl orbis-gradient text-sm font-semibold text-white inline-flex items-center justify-center gap-2 shadow-lg shadow-[#FF8738]/20 active:scale-[0.98] transition-transform disabled:opacity-60 cursor-pointer"
              >
                <FileSignature className="w-4 h-4" />
                <span>{signing ? 'Streaming & Signing IPA...' : 'Sign IPA Package'}</span>
              </button>
            </div>

            {signedResult && (
              <div className="rounded-2xl bg-[#36D399]/10 border border-[#36D399]/30 p-4 space-y-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <CheckCircle2 className="w-5 h-5 text-[#36D399] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        {signedResult.displayName || signedResult.fileName} Ready
                      </p>
                      <p className="text-xs text-[#A5A1AD] font-mono-tabular truncate mt-0.5">
                        {signedResult.bundleId} · {formatBytes(signedResult.sizeBytes)}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {signedResult.otaInstallUrl && (
                    <a
                      href={signedResult.otaInstallUrl}
                      className="flex-1 min-w-[200px] h-11 px-5 rounded-xl orbis-gradient text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-md shadow-[#FF8738]/20"
                    >
                      <Smartphone className="w-4 h-4" />
                      <span>Install App on iOS (OTA)</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      void downloadSignedIpaArtifact(signedResult.artifactId, signedResult.fileName)
                    }
                    className="h-11 px-4 rounded-xl bg-[#36D399] text-[#09090D] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download .ipa</span>
                  </button>

                  {signedResult.otaInstallUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!signedResult.otaInstallUrl) return;
                        void navigator.clipboard?.writeText(signedResult.otaInstallUrl);
                        setCopiedOta(true);
                        setTimeout(() => setCopiedOta(false), 2500);
                      }}
                      className="h-11 px-3.5 rounded-xl liquid-glass-control text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedOta ? (
                        <Check className="w-3.5 h-3.5 text-[#36D399]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-[#A5A1AD]" />
                      )}
                      <span>{copiedOta ? 'Copied' : 'Copy OTA Link'}</span>
                    </button>
                  )}
                </div>

                <p className="text-[11px] text-[#A5A1AD] leading-relaxed">
                  On iPhone or iPad, tap <strong className="text-white">Install App on iOS (OTA)</strong> in Safari to begin installation on your home screen. If prompted after installing, trust the certificate under <strong className="text-white">Settings → General → VPN &amp; Device Management</strong>.
                </p>
              </div>
            )}
          </div>
        </form>

        {/* Right: Compatibility & Pipeline */}
        <div className="lg:col-span-5 space-y-5">
          {/* Compatibility Matrix */}
          <section className="rounded-3xl liquid-glass-surface p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-[#A66AFF]" />
              <h3 className="text-sm font-semibold text-white">Compatibility &amp; Entitlements</h3>
            </div>

            {!compatibility ? (
              <p className="text-xs text-[#A5A1AD] leading-relaxed">
                Select or import a certificate to inspect Team ID alignment and Bundle Identifier entitlement compatibility.
              </p>
            ) : (
              <ul className="space-y-3">
                {compatibility.checks.map((check) => (
                  <li key={check.id} className="flex items-start gap-3 text-xs">
                    {check.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-[#36D399] shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-[#FF5555] shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-medium text-white">{check.label}</p>
                      <p className="text-[#A5A1AD] mt-0.5 leading-relaxed">{check.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <SigningProgress steps={pipelineSteps} overallProgress={pipelineProgress} />
        </div>
      </div>
    </div>
  );
};
