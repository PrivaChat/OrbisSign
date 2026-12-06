import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  fetchVaultCertificateStatuses,
  revalidateStoredCertificate,
} from '../services/apiClient';
import { updateCertificateValidation } from '../services/firestoreService';
import type { SigningCertificate, VaultCertificateStatus } from '../types/orbis';

interface CertificateDetailsProps {
  certificate: SigningCertificate;
  uid: string | null;
  isPreviewMode: boolean;
  onClose: () => void;
  onDeleted: (cert: SigningCertificate) => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export const CertificateDetails: React.FC<CertificateDetailsProps> = ({
  certificate,
  uid,
  isPreviewMode,
  onClose,
  onDeleted,
  onToast,
}) => {
  const [vaultStatus, setVaultStatus] = useState<VaultCertificateStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [validating, setValidating] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (isPreviewMode || !uid) return;
    let active = true;
    setStatusLoading(true);
    void fetchVaultCertificateStatuses()
      .then((res) => {
        if (!active) return;
        setVaultStatus(
          res.certificates[certificate.id] || {
            vaultStored: false,
            passwordStored: false,
            decryptable: false,
            reason: 'Encrypted certificate credentials were not found on this server.',
          },
        );
      })
      .catch(() => {
        // Fallback to metadata flags if vault status check fails temporarily
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, [certificate.id, isPreviewMode, uid]);

  const savedCredentialReady =
    vaultStatus !== null
      ? vaultStatus.vaultStored && vaultStatus.decryptable && vaultStatus.passwordStored
      : Boolean(certificate.hasEncryptedVaultFile && certificate.hasSavedCredential);

  const handleRevalidate = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (isPreviewMode || !uid) {
      setValidationError('Sign in with Google to run certificate validation.');
      return;
    }
    if (!savedCredentialReady && !password) {
      setValidationError(
        vaultStatus?.reason ||
          'Saved certificate passphrase is unavailable. Enter the .p12 password once to validate.',
      );
      return;
    }

    setValidating(true);
    try {
      const result = await revalidateStoredCertificate({
        certificateId: certificate.id,
        password: password || undefined,
        checkRemote: true,
      });

      await updateCertificateValidation(uid, certificate.id, {
        status: result.status,
        validationProvider: result.validationProvider,
        validationMessage: result.validationMessage,
        expiresAt: result.expiresAt,
        teamId: result.teamId,
        teamName: result.teamName,
        commonName: result.commonName,
        serialNumber: result.serialNumber,
        hasEncryptedVaultFile: true,
        hasSavedCredential: result.hasSavedCredential ?? true,
      });

      setVaultStatus({
        vaultStored: true,
        passwordStored: true,
        decryptable: true,
      });
      setPassword('');
      onToast('success', 'Certificate Validated', result.validationMessage);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Validation failed.';
      setValidationError(msg);
      onToast('error', 'Validation Failed', msg);
    } finally {
      setValidating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cert-details-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4 overflow-y-auto"
    >
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="w-full max-w-xl rounded-t-3xl sm:rounded-3xl liquid-glass-modal p-6 sm:p-7 max-h-[92vh] overflow-y-auto space-y-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#FF8738]">Certificate Inspector</p>
            <h2 id="cert-details-title" className="text-xl font-semibold text-white truncate mt-0.5">
              {certificate.name}
            </h2>
            <p className="text-xs text-[#A5A1AD] truncate mt-0.5">{certificate.commonName}</p>
          </div>
          <button
            type="button"
            aria-label="Close certificate details"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-full liquid-glass-control text-[#A5A1AD] hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Certificate Properties */}
        <div className="rounded-2xl liquid-glass-card p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#A5A1AD]">Status</span>
            <span
              className={`font-semibold capitalize ${
                certificate.status === 'valid'
                  ? 'text-[#36D399]'
                  : certificate.status === 'expiring_soon'
                    ? 'text-[#FF8738]'
                    : 'text-[#FF5555]'
              }`}
            >
              {certificate.status.replace('_', ' ')}
            </span>
          </div>
          <div className="h-px bg-white/[0.06]" />
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#A5A1AD]">Team Identifier</span>
            <span className="text-white font-mono-tabular">{certificate.teamId || 'Unavailable'}</span>
          </div>
          <div className="h-px bg-white/[0.06]" />
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#A5A1AD]">Organization</span>
            <span className="text-white truncate">{certificate.teamName || 'Unavailable'}</span>
          </div>
          <div className="h-px bg-white/[0.06]" />
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#A5A1AD]">Certificate Expiration</span>
            <span className="text-white tabular-nums">
              {certificate.expiresAt ? new Date(certificate.expiresAt).toLocaleString() : 'Unknown'}
            </span>
          </div>
          <div className="h-px bg-white/[0.06]" />
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#A5A1AD]">Serial Number</span>
            <span className="text-white font-mono-tabular truncate max-w-[220px]">
              {certificate.serialNumber || '—'}
            </span>
          </div>
          <div className="h-px bg-white/[0.06]" />
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#A5A1AD]">Encrypted Server Vault</span>
            <span className="inline-flex items-center gap-1.5 text-white">
              <Lock className="w-3.5 h-3.5 text-[#36D399]" />
              <span>
                {statusLoading
                  ? 'Checking vault...'
                  : savedCredentialReady
                    ? 'AES-256-GCM Credentials Ready'
                    : vaultStatus?.vaultStored
                      ? 'Vault Locked / Key Reset'
                      : 'Metadata Only'}
              </span>
            </span>
          </div>
        </div>

        {/* Provisioning Profile Section */}
        <div className="rounded-2xl liquid-glass-card p-4 space-y-3 text-xs">
          <p className="text-xs font-semibold text-white">Provisioning Profile</p>
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#A5A1AD]">Profile Name</span>
            <span className="text-white truncate">
              {certificate.provisioningProfileName || 'None attached'}
            </span>
          </div>
          <div className="h-px bg-white/[0.06]" />
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#A5A1AD]">Bundle ID Restriction</span>
            <span className="text-white font-mono-tabular truncate max-w-[240px]">
              {certificate.bundleIdPattern || 'None'}
            </span>
          </div>
          {certificate.profileExpiresAt && (
            <>
              <div className="h-px bg-white/[0.06]" />
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#A5A1AD]">Profile Expiration</span>
                <span className="text-white tabular-nums">
                  {new Date(certificate.profileExpiresAt).toLocaleDateString()}
                </span>
              </div>
            </>
          )}
          {typeof certificate.provisionedDeviceCount === 'number' && (
            <>
              <div className="h-px bg-white/[0.06]" />
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#A5A1AD]">Provisioned Devices</span>
                <span className="text-white tabular-nums">{certificate.provisionedDeviceCount}</span>
              </div>
            </>
          )}
          {certificate.entitlementsSummary && (
            <>
              <div className="h-px bg-white/[0.06]" />
              <div className="space-y-1">
                <span className="text-[#A5A1AD] block">Entitlements</span>
                <span className="text-white font-mono-tabular break-all block">
                  {certificate.entitlementsSummary}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Validation Result & Re-validate Form */}
        <div className="rounded-2xl liquid-glass-card p-4 space-y-3">
          <div className="flex items-start gap-2.5 text-xs">
            <ShieldCheck className="w-4 h-4 text-[#A66AFF] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-white">
                Validation Provider: {certificate.validationProvider.replace('_', ' ')}
              </p>
              <p className="text-[#A5A1AD] mt-0.5 leading-relaxed">
                {certificate.validationMessage || 'No validation notes recorded.'}
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleRevalidate(e)} className="space-y-3 pt-2">
            {savedCredentialReady ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[#36D399]/10 border border-[#36D399]/25 p-3">
                <div className="flex items-center gap-2 text-xs text-[#36D399]">
                  <KeyRound className="w-4 h-4 shrink-0" />
                  <span>Encrypted credential stored on backend. No password re-entry needed.</span>
                </div>
                <button
                  type="submit"
                  disabled={validating}
                  className="h-9 px-4 rounded-xl orbis-gradient text-xs font-semibold text-white inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${validating ? 'animate-spin' : ''}`} />
                  <span>{validating ? 'Checking...' : 'Check Status'}</span>
                </button>
              </div>
            ) : (
              <>
                {vaultStatus?.reason && (
                  <p className="text-[11px] text-[#FF8738] leading-relaxed">{vaultStatus.reason}</p>
                )}
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      aria-label="Certificate P12 password for validation"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter P12 password to unlock & re-validate"
                      className="w-full h-10 pl-3.5 pr-10 rounded-xl liquid-glass-input text-xs text-white placeholder-[#A5A1AD]/50 focus:outline-none focus:ring-2 focus:ring-[#A66AFF]"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-1 top-1/2 -translate-y-1/2 p-1.5 text-[#A5A1AD] hover:text-white cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={validating}
                    className="h-10 px-4 rounded-xl orbis-gradient text-xs font-semibold text-white inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${validating ? 'animate-spin' : ''}`} />
                    <span>{validating ? 'Checking...' : 'Check Status'}</span>
                  </button>
                </div>
              </>
            )}

            {validationError && (
              <div className="flex items-start gap-2 text-xs text-[#FF5555]">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{validationError}</span>
              </div>
            )}
          </form>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onDeleted(certificate);
              onClose();
            }}
            className="h-10 px-4 rounded-xl bg-[#FF5555]/12 hover:bg-[#FF5555]/20 text-xs font-semibold text-[#FF5555] inline-flex items-center gap-2 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete Certificate</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="h-10 px-5 rounded-xl liquid-glass-control text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-[#36D399]" />
            <span>Done</span>
          </button>
        </div>
      </motion.div>
    </div>
  );
};
