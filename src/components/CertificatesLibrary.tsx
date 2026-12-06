import React, { useMemo, useState } from 'react';
import { Award, Plus, Search, Trash2 } from 'lucide-react';
import type { SigningCertificate } from '../types/orbis';
import { computeCertificateStatus } from '../utils/certLogic';
import { CertificateCard } from './CertificateCard';

interface CertificatesLibraryProps {
  certificates: SigningCertificate[];
  loading: boolean;
  onOpenImporter: () => void;
  onViewDetails: (cert: SigningCertificate) => void;
  onValidate: (cert: SigningCertificate) => void;
  onRename: (cert: SigningCertificate, newName: string) => Promise<void>;
  onDelete: (cert: SigningCertificate) => Promise<void>;
  onSetDefault: (cert: SigningCertificate) => Promise<void>;
}

type CertFilter = 'all' | 'valid' | 'expiring_soon' | 'expired';

export const CertificatesLibrary: React.FC<CertificatesLibraryProps> = ({
  certificates,
  loading,
  onOpenImporter,
  onViewDetails,
  onValidate,
  onRename,
  onDelete,
  onSetDefault,
}) => {
  const [queryText, setQueryText] = useState('');
  const [filter, setFilter] = useState<CertFilter>('all');
  const [pendingDelete, setPendingDelete] = useState<SigningCertificate | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return certificates.filter((cert) => {
      const effectiveStatus =
        cert.status === 'revoked' ? 'revoked' : computeCertificateStatus(cert.expiresAt, false);
      if (filter === 'valid' && effectiveStatus !== 'valid') return false;
      if (filter === 'expiring_soon' && effectiveStatus !== 'expiring_soon') return false;
      if (filter === 'expired' && effectiveStatus !== 'expired' && effectiveStatus !== 'revoked') {
        return false;
      }
      if (!q) return true;
      return (
        cert.name.toLowerCase().includes(q) ||
        cert.commonName.toLowerCase().includes(q) ||
        (cert.teamId || '').toLowerCase().includes(q) ||
        (cert.provisioningProfileName || '').toLowerCase().includes(q)
      );
    });
  }, [certificates, filter, queryText]);

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await onDelete(pendingDelete);
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#A5A1AD] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label="Search certificates"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search by name, Team ID, or profile..."
            className="w-full h-11 pl-11 pr-4 rounded-2xl liquid-glass-input text-sm text-white placeholder-[#A5A1AD]/60 focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
          />
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div
            role="tablist"
            aria-label="Filter certificates by status"
            className="flex items-center gap-1 p-1 rounded-2xl liquid-glass-surface"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'valid', label: 'Valid' },
                { id: 'expiring_soon', label: 'Expiring' },
                { id: 'expired', label: 'Expired' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`h-9 px-3.5 rounded-xl text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                  filter === tab.id
                    ? 'liquid-glass-pill-active text-white'
                    : 'text-[#A5A1AD] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenImporter}
            className="h-11 px-5 rounded-2xl orbis-gradient text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Import</span>
          </button>
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="rounded-3xl liquid-glass-card p-5 h-56 animate-pulse space-y-4">
              <div className="h-4 w-24 rounded bg-[#14131A]" />
              <div className="h-6 w-48 rounded bg-[#14131A]" />
              <div className="h-16 w-full rounded bg-[#14131A]" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-3xl liquid-glass-surface p-10 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl liquid-glass-card text-[#FF8738] flex items-center justify-center mx-auto">
            <Award className="w-7 h-7" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="text-base font-semibold text-white">
              {certificates.length === 0
                ? 'Your Certificate Library is Empty'
                : 'No Matching Certificates'}
            </h2>
            <p className="text-xs text-[#A5A1AD] leading-relaxed">
              {certificates.length === 0
                ? 'Import an Apple .p12 signing certificate and .mobileprovision profile to validate expiration, Team ID, and entitlements.'
                : 'Try adjusting your search query or status filter.'}
            </p>
          </div>
          {certificates.length === 0 && (
            <button
              type="button"
              onClick={onOpenImporter}
              className="h-11 px-5 rounded-2xl orbis-gradient text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Import Certificate</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((cert) => (
            <CertificateCard
              key={cert.id}
              certificate={cert}
              onViewDetails={onViewDetails}
              onValidate={onValidate}
              onRename={onRename}
              onDelete={(c) => setPendingDelete(c)}
              onSetDefault={onSetDefault}
            />
          ))}
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {pendingDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-cert-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-sm rounded-3xl liquid-glass-modal p-6 space-y-5">
            <div className="w-12 h-12 rounded-2xl bg-[#FF5555]/15 text-[#FF5555] flex items-center justify-center">
              <Trash2 className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h3 id="delete-cert-title" className="text-lg font-semibold text-white">
                Delete Certificate?
              </h3>
              <p className="text-xs text-[#A5A1AD] leading-relaxed">
                This permanently removes <strong className="text-white">{pendingDelete.name}</strong> from your Firestore library and wipes its encrypted .p12 file from the server vault.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                disabled={deleting}
                className="flex-1 h-11 rounded-2xl liquid-glass-control text-xs font-medium text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                disabled={deleting}
                className="flex-1 h-11 rounded-2xl bg-[#FF5555] text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
