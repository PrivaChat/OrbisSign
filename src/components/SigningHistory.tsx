import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  Search,
  ShieldAlert,
  Smartphone,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { downloadSignedIpaArtifact, fetchArtifactOtaLink } from '../services/apiClient';
import type { SigningHistoryEntry } from '../types/orbis';
import { formatBytes } from '../utils/certLogic';

interface SigningHistoryProps {
  entries: SigningHistoryEntry[];
  loading: boolean;
  onDelete: (entry: SigningHistoryEntry) => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export const SigningHistory: React.FC<SigningHistoryProps> = ({
  entries,
  loading,
  onDelete,
  onToast,
}) => {
  const [searchText, setSearchText] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<SigningHistoryEntry | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [loadingOtaId, setLoadingOtaId] = useState<string | null>(null);
  const [otaModal, setOtaModal] = useState<{
    entry: SigningHistoryEntry;
    otaInstallUrl: string;
    manifestUrl: string;
  } | null>(null);
  const [copiedOta, setCopiedOta] = useState(false);

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.ipaFileName.toLowerCase().includes(q) ||
        e.bundleId.toLowerCase().includes(q) ||
        e.certificateName.toLowerCase().includes(q),
    );
  }, [entries, searchText]);

  const handleDownload = async (entry: SigningHistoryEntry) => {
    if (!entry.artifactId) return;
    try {
      const name = entry.ipaFileName.replace(/\.ipa$/i, '') + '-signed.ipa';
      await downloadSignedIpaArtifact(entry.artifactId, name);
    } catch (err) {
      onToast(
        'error',
        'Download Unavailable',
        err instanceof Error ? err.message : 'Signed artifact is no longer retained on the server.',
      );
    }
  };

  const handlePrepareInstall = async (entry: SigningHistoryEntry) => {
    if (!entry.artifactId) return;
    setLoadingOtaId(entry.id);
    setCopiedOta(false);
    try {
      const res = await fetchArtifactOtaLink(entry.artifactId);
      setOtaModal({
        entry,
        otaInstallUrl: res.otaInstallUrl,
        manifestUrl: res.manifestUrl,
      });
    } catch (err) {
      onToast(
        'error',
        'Install Link Unavailable',
        err instanceof Error ? err.message : 'Signed IPA artifact is no longer retained on the server.',
      );
    } finally {
      setLoadingOtaId(null);
    }
  };

  const handleDelete = async (entry: SigningHistoryEntry) => {
    setDeletingId(entry.id);
    try {
      await onDelete(entry);
      if (selectedEntry?.id === entry.id) setSelectedEntry(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-[#A5A1AD] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          aria-label="Search signing history"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          placeholder="Search IPA filename, bundle ID, or certificate..."
          className="w-full h-11 pl-11 pr-4 rounded-2xl liquid-glass-input text-sm text-white placeholder-[#A5A1AD]/60 focus:outline-none focus:ring-2 focus:ring-[#A66AFF]"
        />
      </div>

      {loading ? (
        <div className="rounded-3xl liquid-glass-surface p-5 space-y-3 animate-pulse">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-16 rounded-2xl bg-[#1B1922]" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-3xl liquid-glass-surface p-10 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl liquid-glass-card text-[#A66AFF] flex items-center justify-center mx-auto">
            <Clock className="w-7 h-7" />
          </div>
          <h2 className="text-base font-semibold text-white">No Signing History</h2>
          <p className="text-xs text-[#A5A1AD] max-w-sm mx-auto leading-relaxed">
            Every IPA signing attempt and generated artifact from the Signing Center will appear here with timestamps and status details.
          </p>
        </div>
      ) : (
        <div className="rounded-3xl liquid-glass-surface divide-y divide-white/[0.06] overflow-hidden">
          {filtered.map((entry) => {
            const StatusIcon =
              entry.status === 'signed'
                ? CheckCircle2
                : entry.status === 'unavailable'
                  ? ShieldAlert
                  : XCircle;
            const statusColor =
              entry.status === 'signed'
                ? 'text-[#36D399]'
                : entry.status === 'unavailable'
                  ? 'text-[#FF8738]'
                  : 'text-[#FF5555]';

            return (
              <div
                key={entry.id}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className={`inline-flex items-center gap-1.5 font-semibold capitalize ${statusColor}`}>
                      <StatusIcon className="w-3.5 h-3.5" />
                      <span>{entry.status}</span>
                    </span>
                    <span aria-hidden="true" className="text-[#A5A1AD]">·</span>
                    <span className="text-[#A5A1AD] tabular-nums">
                      {entry.createdAt ? entry.createdAt.toLocaleString() : 'Just now'}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-white truncate">{entry.ipaFileName}</p>
                  <p className="text-xs text-[#A5A1AD] truncate">
                    <span className="font-mono-tabular">{entry.bundleId}</span>
                    <span aria-hidden="true"> · </span>
                    <span>v{entry.version}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{entry.certificateName}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    aria-label={`View details for ${entry.ipaFileName}`}
                    onClick={() => setSelectedEntry(entry)}
                    className="h-10 px-3.5 rounded-xl liquid-glass-control text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#A5A1AD]" />
                    <span>Details</span>
                  </button>

                  {entry.status === 'signed' && entry.artifactId && (
                    <>
                      <button
                        type="button"
                        aria-label={`Install ${entry.ipaFileName} on iOS`}
                        disabled={loadingOtaId === entry.id}
                        onClick={() => void handlePrepareInstall(entry)}
                        className="h-10 px-3.5 rounded-xl orbis-gradient text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>{loadingOtaId === entry.id ? 'Preparing...' : 'Install'}</span>
                      </button>

                      <button
                        type="button"
                        aria-label={`Download ${entry.ipaFileName}`}
                        onClick={() => void handleDownload(entry)}
                        className="h-10 px-3.5 rounded-xl bg-[#36D399]/15 hover:bg-[#36D399]/25 text-xs font-semibold text-[#36D399] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    aria-label={`Delete history entry ${entry.ipaFileName}`}
                    disabled={deletingId === entry.id}
                    onClick={() => void handleDelete(entry)}
                    className="min-h-[40px] min-w-[40px] rounded-xl liquid-glass-control hover:bg-[#FF5555]/15 text-[#A5A1AD] hover:text-[#FF5555] flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Detail Modal */}
      {selectedEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="history-detail-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-3xl liquid-glass-modal p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#A66AFF]">Signing Record</p>
                <h3 id="history-detail-title" className="text-lg font-semibold text-white truncate mt-0.5">
                  {selectedEntry.ipaFileName}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close history details"
                onClick={() => setSelectedEntry(null)}
                className="min-h-[40px] min-w-[40px] rounded-full liquid-glass-control text-[#A5A1AD] hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <dl className="rounded-2xl liquid-glass-card p-4 space-y-2.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-[#A5A1AD]">Display Name</dt>
                <dd className="text-white">{selectedEntry.displayName}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#A5A1AD]">Bundle ID</dt>
                <dd className="text-white font-mono-tabular">{selectedEntry.bundleId}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#A5A1AD]">Version</dt>
                <dd className="text-white font-mono-tabular">{selectedEntry.version}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#A5A1AD]">Package Size</dt>
                <dd className="text-white tabular-nums">{formatBytes(selectedEntry.ipaSizeBytes)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#A5A1AD]">Certificate Used</dt>
                <dd className="text-white">{selectedEntry.certificateName}</dd>
              </div>
              <div className="pt-2 border-t border-white/[0.06] space-y-1">
                <dt className="text-[#A5A1AD]">Outcome Message</dt>
                <dd className="text-white leading-relaxed">{selectedEntry.statusMessage}</dd>
              </div>
            </dl>

            <button
              type="button"
              onClick={() => setSelectedEntry(null)}
              className="w-full h-11 rounded-2xl liquid-glass-control text-xs font-semibold text-white cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* iOS OTA Install Modal */}
      {otaModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ota-install-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-3xl liquid-glass-modal p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#FF8738]">iOS Over-The-Air Install</p>
                <h3 id="ota-install-title" className="text-lg font-semibold text-white truncate mt-0.5">
                  {otaModal.entry.displayName || otaModal.entry.ipaFileName}
                </h3>
                <p className="text-xs text-[#A5A1AD] font-mono-tabular truncate mt-0.5">
                  {otaModal.entry.bundleId} · v{otaModal.entry.version}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close install dialog"
                onClick={() => setOtaModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-full liquid-glass-control text-[#A5A1AD] hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <a
                href={otaModal.otaInstallUrl}
                className="w-full h-12 px-5 rounded-2xl orbis-gradient text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-lg shadow-[#FF8738]/20"
              >
                <Smartphone className="w-4 h-4" />
                <span>Install App on iPhone / iPad</span>
              </a>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleDownload(otaModal.entry)}
                  className="h-10 px-4 rounded-xl bg-[#36D399]/15 text-xs font-semibold text-[#36D399] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .ipa</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(otaModal.otaInstallUrl);
                    setCopiedOta(true);
                    setTimeout(() => setCopiedOta(false), 2500);
                  }}
                  className="h-10 px-4 rounded-xl liquid-glass-control text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedOta ? (
                    <Check className="w-3.5 h-3.5 text-[#36D399]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[#A5A1AD]" />
                  )}
                  <span>{copiedOta ? 'Copied' : 'Copy OTA Link'}</span>
                </button>
              </div>
            </div>

            <p className="text-[11px] text-[#A5A1AD] leading-relaxed">
              Tap <strong className="text-white">Install App on iPhone / iPad</strong> in Safari on your iOS device. After installation, trust your certificate in <strong className="text-white">Settings → General → VPN &amp; Device Management</strong>.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
