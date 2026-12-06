import React from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  CheckCircle2,
  Clock,
  FileSignature,
  Plus,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { TranslationBundle } from '../i18n/translations';
import type {
  AppTab,
  ServerCapabilities,
  SigningCertificate,
  SigningHistoryEntry,
  UserProfile,
} from '../types/orbis';
import { computeCertificateStatus, formatBytes } from '../utils/certLogic';

interface DashboardProps {
  user: UserProfile | null;
  certificates: SigningCertificate[];
  history: SigningHistoryEntry[];
  loading: boolean;
  capabilities: ServerCapabilities | null;
  labels: TranslationBundle['dashboard'];
  isPreviewMode: boolean;
  onNavigate: (tab: AppTab) => void;
  onOpenImporter: () => void;
  onSelectCertificate: (cert: SigningCertificate) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  user,
  certificates,
  history,
  loading,
  capabilities,
  labels,
  isPreviewMode,
  onNavigate,
  onOpenImporter,
  onSelectCertificate,
}) => {
  const formattedDate = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date());

  const counts = certificates.reduce(
    (acc, cert) => {
      const effectiveStatus =
        cert.status === 'revoked' ? 'revoked' : computeCertificateStatus(cert.expiresAt, false);
      acc.total += 1;
      if (effectiveStatus === 'valid') acc.valid += 1;
      else if (effectiveStatus === 'expiring_soon') acc.expiringSoon += 1;
      else if (effectiveStatus === 'expired' || effectiveStatus === 'revoked') acc.expired += 1;
      return acc;
    },
    { total: 0, valid: 0, expiringSoon: 0, expired: 0 },
  );

  const recentActivities = [
    ...certificates.slice(0, 3).map((cert) => ({
      id: `cert-${cert.id}`,
      kind: 'certificate' as const,
      title: cert.name,
      subtitle: `${cert.teamId ? `Team ${cert.teamId} · ` : ''}${cert.commonName}`,
      date: cert.importedAt,
      status: cert.status,
      cert,
    })),
    ...history.slice(0, 4).map((entry) => ({
      id: `hist-${entry.id}`,
      kind: 'signing' as const,
      title: entry.ipaFileName,
      subtitle: `${entry.bundleId} · ${formatBytes(entry.ipaSizeBytes)}`,
      date: entry.createdAt,
      status: entry.status,
      entry,
    })),
  ]
    .sort((a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0))
    .slice(0, 6);

  return (
    <div className="space-y-8">
      {/* Welcome Hero Card */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="rounded-3xl liquid-glass-hero p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-6"
      >
        <div className="flex items-center gap-4 min-w-0">
          {user?.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName}
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-2xl object-cover shrink-0 ring-1 ring-white/15"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl orbis-gradient flex items-center justify-center text-lg font-bold text-white shrink-0">
              {(user?.displayName?.[0] || 'O').toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#A5A1AD]">{formattedDate}</p>
            <h2 className="text-xl sm:text-2xl font-semibold text-white tracking-tight truncate mt-0.5">
              {labels.welcomePrefix}, {isPreviewMode ? 'Guest' : user?.displayName || 'Developer'}
            </h2>
            {!isPreviewMode && user?.email && (
              <p className="text-xs text-[#A5A1AD] truncate mt-0.5">{user.email}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenImporter}
            className="h-11 px-5 rounded-2xl orbis-gradient text-white text-sm font-semibold inline-flex items-center gap-2 active:scale-[0.98] transition-transform whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{labels.importCert}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('signing')}
            className="h-11 px-5 rounded-2xl liquid-glass-control text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <FileSignature className="w-4 h-4 text-[#A66AFF]" />
            <span>{labels.startSigning}</span>
          </button>
        </div>
      </motion.section>

      {/* Certificate Overview Stats */}
      <section aria-labelledby="overview-heading" className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 id="overview-heading" className="text-base font-semibold text-white">
            {labels.overviewTitle}
          </h3>
          <button
            type="button"
            onClick={() => onNavigate('certificates')}
            className="text-xs font-medium text-[#FF8738] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <span>{labels.viewCerts}</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="rounded-3xl liquid-glass-surface p-5 space-y-3 animate-pulse">
                <div className="h-4 w-24 rounded bg-[#1B1922]" />
                <div className="h-8 w-12 rounded bg-[#1B1922]" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-3xl liquid-glass-surface p-5 space-y-2">
              <div className="flex items-center justify-between text-xs text-[#A5A1AD]">
                <span>{labels.totalCerts}</span>
                <Award className="w-4 h-4 text-[#A66AFF]" />
              </div>
              <p className="text-3xl font-bold text-white tabular-nums">{counts.total}</p>
            </div>

            <div className="rounded-3xl liquid-glass-surface p-5 space-y-2">
              <div className="flex items-center justify-between text-xs text-[#A5A1AD]">
                <span>{labels.validCerts}</span>
                <CheckCircle2 className="w-4 h-4 text-[#36D399]" />
              </div>
              <p className="text-3xl font-bold text-[#36D399] tabular-nums">{counts.valid}</p>
            </div>

            <div className="rounded-3xl liquid-glass-surface p-5 space-y-2">
              <div className="flex items-center justify-between text-xs text-[#A5A1AD]">
                <span>{labels.expiringSoon}</span>
                <AlertTriangle className="w-4 h-4 text-[#FF8738]" />
              </div>
              <p className="text-3xl font-bold text-[#FF8738] tabular-nums">
                {counts.expiringSoon}
              </p>
            </div>

            <div className="rounded-3xl liquid-glass-surface p-5 space-y-2">
              <div className="flex items-center justify-between text-xs text-[#A5A1AD]">
                <span>{labels.expiredCerts}</span>
                <XCircle className="w-4 h-4 text-[#FF5555]" />
              </div>
              <p className="text-3xl font-bold text-[#FF5555] tabular-nums">{counts.expired}</p>
            </div>
          </div>
        )}
      </section>

      {/* Quick Actions & Backend Environment */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section aria-labelledby="quick-actions-heading" className="lg:col-span-5 space-y-4">
          <h3 id="quick-actions-heading" className="text-base font-semibold text-white">
            {labels.quickActions}
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onOpenImporter}
              className="rounded-2xl liquid-glass-card liquid-glass-interactive p-4 text-left space-y-3 cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-[#FF8738]/15 text-[#FF8738] flex items-center justify-center">
                <Plus className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">{labels.importCert}</p>
                <p className="text-xs text-[#A5A1AD] mt-0.5">.p12 &amp; profile</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('signing')}
              className="rounded-2xl liquid-glass-card liquid-glass-interactive p-4 text-left space-y-3 cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-[#A66AFF]/15 text-[#A66AFF] flex items-center justify-center">
                <FileSignature className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">{labels.startSigning}</p>
                <p className="text-xs text-[#A5A1AD] mt-0.5">Configure &amp; sign IPA</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('certificates')}
              className="rounded-2xl liquid-glass-card liquid-glass-interactive p-4 text-left space-y-3 cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-[#36D399]/15 text-[#36D399] flex items-center justify-center">
                <Award className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">{labels.viewCerts}</p>
                <p className="text-xs text-[#A5A1AD] mt-0.5">Manage library</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="rounded-2xl liquid-glass-card liquid-glass-interactive p-4 text-left space-y-3 cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">{labels.signingHistory}</p>
                <p className="text-xs text-[#A5A1AD] mt-0.5">Inspect builds</p>
              </div>
            </button>
          </div>

          {capabilities && (
            <div className="rounded-2xl liquid-glass-surface p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                {capabilities.signingEngineConfigured ? (
                  <ShieldCheck className="w-4 h-4 text-[#36D399]" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-[#FF8738]" />
                )}
                <span>Server Environment</span>
              </div>
              <p className="text-xs text-[#A5A1AD] leading-relaxed">
                {capabilities.signingEngineConfigured
                  ? `Code signing engine active (${capabilities.signingEngineType}).`
                  : 'IPA binary signing engine (zsign / SIGNING_SERVICE_URL) is not configured on this host. Certificate inspection, validation, and IPA manifest analysis are active.'}
              </p>
              <p className="text-xs text-[#A5A1AD] leading-relaxed">
                {capabilities.persistentVaultConfigured
                  ? 'Persistent AES-256-GCM certificate encryption key is configured.'
                  : 'Vault encryption uses an ephemeral session key until CERT_ENCRYPTION_KEY is set in environment secrets.'}
              </p>
            </div>
          )}
        </section>

        {/* Recent Activity */}
        <section aria-labelledby="recent-activity-heading" className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h3 id="recent-activity-heading" className="text-base font-semibold text-white">
              {labels.recentActivity}
            </h3>
            {history.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="text-xs font-medium text-[#A5A1AD] hover:text-white cursor-pointer"
              >
                View all
              </button>
            )}
          </div>

          {loading ? (
            <div className="rounded-3xl liquid-glass-surface p-5 space-y-3 animate-pulse">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-14 rounded-2xl bg-[#1B1922]" />
              ))}
            </div>
          ) : recentActivities.length === 0 ? (
            <div className="rounded-3xl liquid-glass-surface p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl liquid-glass-card text-[#FF8738] flex items-center justify-center mx-auto">
                <Award className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-sm mx-auto">
                <p className="text-sm font-semibold text-white">No certificate activity yet</p>
                <p className="text-xs text-[#A5A1AD] leading-relaxed">
                  Import your first Apple .p12 signing certificate and .mobileprovision profile to validate dates, inspect entitlements, and prepare IPA builds.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenImporter}
                className="h-10 px-5 rounded-xl orbis-gradient text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{labels.importCert}</span>
              </button>
            </div>
          ) : (
            <div className="rounded-3xl liquid-glass-surface divide-y divide-white/[0.06] overflow-hidden">
              {recentActivities.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.kind === 'certificate') {
                      onSelectCertificate(item.cert);
                    } else {
                      onNavigate('history');
                    }
                  }}
                  className="w-full p-4 flex items-center justify-between gap-4 hover:bg-white/[0.04] transition-colors text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        item.kind === 'certificate'
                          ? 'bg-[#FF8738]/15 text-[#FF8738]'
                          : 'bg-[#A66AFF]/15 text-[#A66AFF]'
                      }`}
                    >
                      {item.kind === 'certificate' ? (
                        <Award className="w-5 h-5" />
                      ) : (
                        <FileSignature className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{item.title}</p>
                      <p className="text-xs text-[#A5A1AD] truncate mt-0.5">{item.subtitle}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`text-xs font-medium capitalize ${
                        item.status === 'valid' || item.status === 'signed'
                          ? 'text-[#36D399]'
                          : item.status === 'expiring_soon' || item.status === 'unavailable'
                            ? 'text-[#FF8738]'
                            : 'text-[#FF5555]'
                      }`}
                    >
                      {item.status.replace('_', ' ')}
                    </span>
                    <p className="text-[11px] text-[#A5A1AD] tabular-nums mt-0.5">
                      {item.date
                        ? item.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                        : 'Pending'}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
