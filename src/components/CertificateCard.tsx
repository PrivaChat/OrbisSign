import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Eye,
  MoreVertical,
  RefreshCw,
  Star,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { SigningCertificate } from '../types/orbis';
import { computeCertificateStatus } from '../utils/certLogic';

interface CertificateCardProps {
  certificate: SigningCertificate;
  onViewDetails: (cert: SigningCertificate) => void;
  onValidate: (cert: SigningCertificate) => void;
  onRename: (cert: SigningCertificate, newName: string) => Promise<void>;
  onDelete: (cert: SigningCertificate) => void;
  onSetDefault: (cert: SigningCertificate) => Promise<void>;
}

export const CertificateCard: React.FC<CertificateCardProps> = ({
  certificate,
  onViewDetails,
  onValidate,
  onRename,
  onDelete,
  onSetDefault,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(certificate.name);
  const [busy, setBusy] = useState(false);

  const effectiveStatus =
    certificate.status === 'revoked'
      ? 'revoked'
      : computeCertificateStatus(certificate.expiresAt, false);

  const statusConfig = {
    valid: {
      label: 'Valid',
      color: 'text-[#36D399]',
      icon: CheckCircle2,
    },
    expiring_soon: {
      label: 'Expiring Soon',
      color: 'text-[#FF8738]',
      icon: AlertTriangle,
    },
    expired: {
      label: 'Expired',
      color: 'text-[#FF5555]',
      icon: XCircle,
    },
    revoked: {
      label: 'Revoked',
      color: 'text-[#FF5555]',
      icon: XCircle,
    },
    unknown: {
      label: 'Unverified',
      color: 'text-[#A5A1AD]',
      icon: AlertTriangle,
    },
  }[effectiveStatus];

  const StatusIcon = statusConfig.icon;
  const expiryDisplay = certificate.expiresAt
    ? new Date(certificate.expiresAt).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : 'Unknown';

  const importDisplay = certificate.importedAt
    ? certificate.importedAt.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : 'Just now';

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed || trimmed === certificate.name) {
      setRenaming(false);
      return;
    }
    setBusy(true);
    try {
      await onRename(certificate, trimmed);
      setRenaming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article
      className={`rounded-3xl liquid-glass-card liquid-glass-interactive p-5 flex flex-col justify-between gap-5 relative ${
        effectiveStatus === 'expired' || effectiveStatus === 'revoked' ? 'opacity-85' : ''
      }`}
    >
      {/* Top Row: Name + Context Menu */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center gap-2 text-xs">
            <span className={`inline-flex items-center gap-1.5 font-semibold ${statusConfig.color}`}>
              <StatusIcon className="w-3.5 h-3.5 shrink-0" />
              <span>{statusConfig.label}</span>
            </span>
            {certificate.isDefault && (
              <>
                <span aria-hidden="true" className="text-[#A5A1AD]">·</span>
                <span className="inline-flex items-center gap-1 text-[#FF8738] font-medium">
                  <Star className="w-3 h-3 fill-[#FF8738]" />
                  <span>Default</span>
                </span>
              </>
            )}
          </div>

          {renaming ? (
            <form onSubmit={(e) => void handleRenameSubmit(e)} className="flex items-center gap-2 pt-1">
              <input
                type="text"
                aria-label="New certificate name"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                maxLength={120}
                autoFocus
                className="flex-1 min-w-0 h-9 px-3 rounded-xl liquid-glass-input text-sm text-white focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
              />
              <button
                type="submit"
                disabled={busy}
                className="h-9 px-3 rounded-xl orbis-gradient text-xs font-semibold text-white cursor-pointer"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraftName(certificate.name);
                  setRenaming(false);
                }}
                className="h-9 px-2.5 rounded-xl liquid-glass-control text-xs text-[#A5A1AD] cursor-pointer"
              >
                Cancel
              </button>
            </form>
          ) : (
            <h3 className="text-base font-semibold text-white truncate">{certificate.name}</h3>
          )}

          <p className="text-xs text-[#A5A1AD] truncate">{certificate.commonName}</p>
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            aria-label={`Actions for ${certificate.name}`}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
            className="min-h-[44px] min-w-[44px] rounded-xl liquid-glass-control text-[#A5A1AD] hover:text-white flex items-center justify-center cursor-pointer"
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-12 z-20 w-48 rounded-2xl liquid-glass-modal p-1.5"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onViewDetails(certificate);
                }}
                className="w-full px-3 py-2.5 rounded-xl text-left text-xs font-medium text-white hover:bg-[#1B1922] flex items-center gap-2.5 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-[#A5A1AD]" />
                <span>View details</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onValidate(certificate);
                }}
                className="w-full px-3 py-2.5 rounded-xl text-left text-xs font-medium text-white hover:bg-[#1B1922] flex items-center gap-2.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#A66AFF]" />
                <span>Validate</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setDraftName(certificate.name);
                  setRenaming(true);
                }}
                className="w-full px-3 py-2.5 rounded-xl text-left text-xs font-medium text-white hover:bg-[#1B1922] flex items-center gap-2.5 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-[#A5A1AD]" />
                <span>Rename</span>
              </button>
              {!certificate.isDefault && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void onSetDefault(certificate);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl text-left text-xs font-medium text-white hover:bg-[#1B1922] flex items-center gap-2.5 cursor-pointer"
                >
                  <Star className="w-3.5 h-3.5 text-[#FF8738]" />
                  <span>Set as default</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onDelete(certificate);
                }}
                className="w-full px-3 py-2.5 rounded-xl text-left text-xs font-medium text-[#FF5555] hover:bg-[#FF5555]/10 flex items-center gap-2.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Metadata Grid */}
      <dl className="grid grid-cols-2 gap-3 text-xs pt-1">
        <div>
          <dt className="text-[#A5A1AD]">Team ID</dt>
          <dd className="text-white font-mono-tabular mt-0.5 truncate">
            {certificate.teamId || '—'}
          </dd>
        </div>
        <div>
          <dt className="text-[#A5A1AD]">Expires</dt>
          <dd
            className={`tabular-nums mt-0.5 truncate ${
              effectiveStatus === 'expired'
                ? 'text-[#FF5555] font-medium'
                : effectiveStatus === 'expiring_soon'
                  ? 'text-[#FF8738] font-medium'
                  : 'text-white'
            }`}
          >
            {expiryDisplay}
          </dd>
        </div>
        <div>
          <dt className="text-[#A5A1AD]">Provisioning Profile</dt>
          <dd className="text-white mt-0.5 truncate">
            {certificate.provisioningProfileName || 'None attached'}
          </dd>
        </div>
        <div>
          <dt className="text-[#A5A1AD]">Imported</dt>
          <dd className="text-white tabular-nums mt-0.5 truncate">{importDisplay}</dd>
        </div>
      </dl>

      {/* Primary Row Actions */}
      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => onViewDetails(certificate)}
          className="flex-1 h-10 rounded-xl liquid-glass-control text-xs font-medium text-white cursor-pointer"
        >
          Details
        </button>
        <button
          type="button"
          onClick={() => onValidate(certificate)}
          className="flex-1 h-10 rounded-xl liquid-glass-control text-xs font-medium text-[#A66AFF] cursor-pointer"
        >
          Validate
        </button>
      </div>
    </article>
  );
};
