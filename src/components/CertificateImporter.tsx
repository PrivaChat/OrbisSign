import React, { useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileCode2,
  KeyRound,
  Lock,
  ShieldCheck,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  inspectCertificateFiles,
  storeEncryptedCertificateFiles,
} from '../services/apiClient';
import { IOSSwitch } from './OrbisMark';
import { saveCertificateMetadata } from '../services/firestoreService';
import type {
  ParsedCertificateInspection,
  ServerCapabilities,
  SigningCertificate,
} from '../types/orbis';
import { formatBytes, validateCertificateUploadInput } from '../utils/certLogic';

interface CertificateImporterProps {
  uid: string | null;
  isPreviewMode: boolean;
  existingCertificates: SigningCertificate[];
  capabilities: ServerCapabilities | null;
  onClose: () => void;
  onImported: (certName: string, persistentVault: boolean) => void;
  onError: (title: string, description: string) => void;
}

export const CertificateImporter: React.FC<CertificateImporterProps> = ({
  uid,
  isPreviewMode,
  existingCertificates,
  capabilities,
  onClose,
  onImported,
  onError,
}) => {
  const p12InputRef = useRef<HTMLInputElement>(null);
  const provInputRef = useRef<HTMLInputElement>(null);

  const [p12File, setP12File] = useState<File | null>(null);
  const [provisionFile, setProvisionFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [customName, setCustomName] = useState('');
  const [validateRemote, setValidateRemote] = useState(true);
  const [setAsDefault, setSetAsDefault] = useState(existingCertificates.length === 0);
  const [dragActive, setDragActive] = useState<'p12' | 'provision' | null>(null);

  const [progress, setProgress] = useState<number>(0);
  const [stageLabel, setStageLabel] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [inspectionPreview, setInspectionPreview] =
    useState<ParsedCertificateInspection | null>(null);

  const handleP12Selection = (file: File | null) => {
    setFormError(null);
    setInspectionPreview(null);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.p12') && !file.name.toLowerCase().endsWith('.pfx')) {
      setFormError('Invalid file type. Please choose an Apple .p12 certificate file.');
      return;
    }
    setP12File(file);
    if (!customName) {
      setCustomName(file.name.replace(/\.(p12|pfx)$/i, ''));
    }
  };

  const handleProvisionSelection = (file: File | null) => {
    setFormError(null);
    setInspectionPreview(null);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.mobileprovision')) {
      setFormError('Invalid profile type. Please choose a .mobileprovision file.');
      return;
    }
    setProvisionFile(file);
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (isPreviewMode || !uid) {
      setFormError('Sign in with Google to import and encrypt signing certificates.');
      return;
    }

    const validation = validateCertificateUploadInput({
      p12Name: p12File?.name,
      p12Size: p12File?.size,
      provisionName: provisionFile?.name,
      provisionSize: provisionFile?.size,
      password,
      maxCertBytes: capabilities?.maxCertUploadBytes,
    });

    if (!validation.valid || !p12File) {
      setFormError(validation.error || 'Please check your certificate files and password.');
      return;
    }

    setSubmitting(true);
    setProgress(25);
    setStageLabel('Inspecting PKCS#12 & provisioning profile...');

    try {
      const inspected = await inspectCertificateFiles({
        p12File,
        provisionFile,
        password,
        validateRemote,
      });
      setInspectionPreview(inspected);
      setProgress(65);
      setStageLabel('Encrypting certificate into private server vault...');

      const certId = crypto.randomUUID().replace(/-/g, '');
      const vaultResult = await storeEncryptedCertificateFiles({
        certificateId: certId,
        p12File,
        provisionFile,
        password,
      });

      setProgress(88);
      setStageLabel('Saving metadata to isolated Firestore collection...');

      const certDisplayName =
        customName.trim() || inspected.commonName || p12File.name.replace(/\.p12$/i, '');

      await saveCertificateMetadata(uid, certId, {
        name: certDisplayName,
        commonName: inspected.commonName,
        teamId: inspected.teamId,
        teamName: inspected.teamName,
        serialNumber: inspected.serialNumber,
        status: inspected.status,
        validationProvider: inspected.validationProvider,
        validationMessage: inspected.validationMessage,
        expiresAt: inspected.expiresAt,
        isDefault: setAsDefault,
        hasEncryptedVaultFile: vaultResult.stored,
        hasSavedCredential: vaultResult.passwordStored,
        provisioningProfileName: inspected.provisioningProfile?.name,
        bundleIdPattern: inspected.provisioningProfile?.bundleIdPattern,
        appIdName: inspected.provisioningProfile?.appIdName,
        profileUuid: inspected.provisioningProfile?.uuid,
        profileExpiresAt: inspected.provisioningProfile?.expiresAt,
        provisionedDeviceCount: inspected.provisioningProfile?.provisionedDeviceCount,
        entitlementsSummary: inspected.provisioningProfile?.entitlementsSummary,
      });

      setProgress(100);
      setStageLabel('Certificate imported');
      onImported(certDisplayName, vaultResult.persistentVaultConfigured);
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to import certificate.';
      setFormError(message);
      onError('Certificate Import Failed', message);
      setProgress(0);
      setStageLabel('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="importer-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4 overflow-y-auto"
    >
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 24 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-2xl rounded-t-3xl sm:rounded-3xl liquid-glass-modal p-6 sm:p-7 max-h-[92vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-4 pb-5">
          <div>
            <h2 id="importer-title" className="text-xl font-semibold text-white">
              Import Signing Certificate
            </h2>
            <p className="text-xs text-[#A5A1AD] mt-1">
              Upload your Apple .p12 certificate and optional .mobileprovision profile
            </p>
          </div>
          <button
            type="button"
            aria-label="Close certificate importer"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-full liquid-glass-control text-[#A5A1AD] hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleImportSubmit(e)} className="space-y-5">
          {/* File Dropzones */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* P12 Selector */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive('p12');
              }}
              onDragLeave={() => setDragActive(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(null);
                handleP12Selection(e.dataTransfer.files?.[0] || null);
              }}
              className={`rounded-2xl liquid-glass-card p-4 border transition-colors ${
                dragActive === 'p12'
                  ? 'border-[#FF8738]'
                  : p12File
                    ? 'border-[#36D399]/50'
                    : 'border-dashed border-white/15'
              }`}
            >
              <input
                ref={p12InputRef}
                id="p12-file-input"
                type="file"
                accept=".p12,.pfx,application/x-pkcs12"
                className="sr-only"
                onChange={(e) => handleP12Selection(e.target.files?.[0] || null)}
              />
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-[#FF8738]/15 text-[#FF8738] flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                {p12File && <CheckCircle2 className="w-5 h-5 text-[#36D399] shrink-0" />}
              </div>
              <p className="text-sm font-semibold text-white">Certificate (.p12)</p>
              <p className="text-xs text-[#A5A1AD] mt-1 truncate">
                {p12File ? `${p12File.name} · ${formatBytes(p12File.size)}` : 'Drag & drop or choose file'}
              </p>
              <button
                type="button"
                onClick={() => p12InputRef.current?.click()}
                className="mt-3 w-full h-10 rounded-xl liquid-glass-control text-xs font-medium text-white inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <UploadCloud className="w-4 h-4 text-[#FF8738]" />
                <span>{p12File ? 'Replace .p12' : 'Select .p12 File'}</span>
              </button>
            </div>

            {/* MobileProvision Selector */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive('provision');
              }}
              onDragLeave={() => setDragActive(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(null);
                handleProvisionSelection(e.dataTransfer.files?.[0] || null);
              }}
              className={`rounded-2xl liquid-glass-card p-4 border transition-colors ${
                dragActive === 'provision'
                  ? 'border-[#A66AFF]'
                  : provisionFile
                    ? 'border-[#36D399]/50'
                    : 'border-dashed border-white/15'
              }`}
            >
              <input
                ref={provInputRef}
                id="provision-file-input"
                type="file"
                accept=".mobileprovision"
                className="sr-only"
                onChange={(e) => handleProvisionSelection(e.target.files?.[0] || null)}
              />
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl bg-[#A66AFF]/15 text-[#A66AFF] flex items-center justify-center shrink-0">
                  <FileCode2 className="w-5 h-5" />
                </div>
                {provisionFile && <CheckCircle2 className="w-5 h-5 text-[#36D399] shrink-0" />}
              </div>
              <p className="text-sm font-semibold text-white">Provisioning Profile</p>
              <p className="text-xs text-[#A5A1AD] mt-1 truncate">
                {provisionFile
                  ? `${provisionFile.name} · ${formatBytes(provisionFile.size)}`
                  : 'Optional .mobileprovision file'}
              </p>
              <button
                type="button"
                onClick={() => provInputRef.current?.click()}
                className="mt-3 w-full h-10 rounded-xl liquid-glass-control text-xs font-medium text-white inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <UploadCloud className="w-4 h-4 text-[#A66AFF]" />
                <span>{provisionFile ? 'Replace Profile' : 'Select Profile'}</span>
              </button>
            </div>
          </div>

          {/* Label & Password */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="cert-display-name" className="block text-xs font-medium text-[#A5A1AD]">
                Certificate Label
              </label>
              <input
                id="cert-display-name"
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="e.g. Distribution Enterprise"
                maxLength={120}
                className="w-full h-11 px-4 rounded-2xl liquid-glass-input text-sm text-white placeholder-[#A5A1AD]/50 focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="p12-password" className="block text-xs font-medium text-[#A5A1AD]">
                P12 Certificate Password
              </label>
              <div className="relative">
                <input
                  id="p12-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter .p12 passphrase"
                  autoComplete="new-password"
                  className="w-full h-11 pl-4 pr-11 rounded-2xl liquid-glass-input text-sm text-white placeholder-[#A5A1AD]/50 focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-[#A5A1AD] hover:text-white cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* Options */}
          <div className="rounded-2xl liquid-glass-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="switch-validate-remote" className="min-w-0 cursor-pointer">
                <span className="block text-sm font-medium text-white">
                  Verify revocation via sideloading.net
                </span>
                <span className="block text-xs text-[#A5A1AD] mt-0.5">
                  Proxied through our secure server without logging your password
                </span>
              </label>
              <IOSSwitch
                id="switch-validate-remote"
                label="Verify revocation via sideloading.net"
                checked={validateRemote}
                onChange={setValidateRemote}
              />
            </div>

            <div className="h-px bg-white/[0.06]" />

            <div className="flex items-center justify-between gap-4">
              <label htmlFor="switch-set-default" className="min-w-0 cursor-pointer">
                <span className="block text-sm font-medium text-white">
                  Set as default signing certificate
                </span>
                <span className="block text-xs text-[#A5A1AD] mt-0.5">
                  Automatically pre-selects this certificate in the IPA Signing Center
                </span>
              </label>
              <IOSSwitch
                id="switch-set-default"
                label="Set as default signing certificate"
                checked={setAsDefault}
                onChange={setSetAsDefault}
              />
            </div>
          </div>

          {/* Security Notice */}
          <div className="rounded-2xl liquid-glass-card p-3.5 flex items-start gap-3 text-xs text-[#A5A1AD]">
            <Lock className="w-4 h-4 text-[#36D399] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Your .p12 passphrase is encrypted with AES-256-GCM on the server and bound to your Firebase UID so you do not need to re-enter it when signing. Passwords are never stored in Firestore or exposed to frontend logs.{' '}
              {capabilities && !capabilities.persistentVaultConfigured
                ? 'Note: CERT_ENCRYPTION_KEY is not configured in server environment secrets, so encrypted vault storage uses an ephemeral session key and will clear on server restart.'
                : 'Persistent vault encryption is active with CERT_ENCRYPTION_KEY.'}
            </p>
          </div>

          {inspectionPreview && (
            <div className="rounded-2xl bg-[#36D399]/10 border border-[#36D399]/25 p-4 space-y-1.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#36D399]">
                <ShieldCheck className="w-4 h-4" />
                <span>Parsed: {inspectionPreview.commonName}</span>
              </div>
              <p className="text-[#A5A1AD]">
                {inspectionPreview.validationMessage}
              </p>
            </div>
          )}

          {formError && (
            <div
              role="alert"
              className="rounded-2xl bg-[#FF5555]/12 border border-[#FF5555]/25 p-4 flex items-start gap-3 text-xs text-[#FF5555]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed text-white/90">{formError}</p>
            </div>
          )}

          {submitting && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-[#A5A1AD]">
                <span>{stageLabel}</span>
                <span className="font-mono-tabular">{progress}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-[#1B1922] overflow-hidden">
                <div
                  className="h-full orbis-gradient transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="h-11 px-5 rounded-2xl liquid-glass-control text-sm font-medium text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-11 px-6 rounded-2xl orbis-gradient text-sm font-semibold text-white shadow-lg shadow-[#FF8738]/20 active:scale-[0.98] transition-transform disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Importing...' : 'Validate & Import'}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
};
