import type { CertificateStatus, SigningCertificate } from '../types/orbis';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_CERT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB default
export const MAX_IPA_FILE_BYTES = 500 * 1024 * 1024; // 500 MB default
export const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB chunks (safely under Cloud Run 32 MB proxy limit)

export function computeCertificateStatus(
  expiresAtIso: string | undefined | null,
  revoked = false,
  nowMs: number = Date.now(),
): CertificateStatus {
  if (revoked) return 'revoked';
  if (!expiresAtIso) return 'unknown';
  const expMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expMs)) return 'unknown';
  if (expMs <= nowMs) return 'expired';
  if (expMs - nowMs <= THIRTY_DAYS_MS) return 'expiring_soon';
  return 'valid';
}

export function stripTeamPrefixFromAppId(appIdPattern: string): string {
  // Apple entitlements often look like "ABCDE12345.com.example.app" or "ABCDE12345.*"
  const trimmed = appIdPattern.trim();
  const match = /^[A-Z0-9]{10}\.(.+)$/.exec(trimmed);
  return match ? match[1] : trimmed;
}

export function matchesBundlePattern(
  bundleId: string,
  pattern: string | undefined | null,
): { compatible: boolean; reason: string } {
  const cleanBundle = bundleId.trim();
  if (!cleanBundle) {
    return { compatible: false, reason: 'Bundle identifier cannot be empty.' };
  }
  if (!/^[a-zA-Z0-9.-]+$/.test(cleanBundle) || !cleanBundle.includes('.')) {
    return {
      compatible: false,
      reason: 'Bundle identifier must use reverse-DNS format (e.g., com.company.app).',
    };
  }
  if (!pattern || !pattern.trim()) {
    return {
      compatible: true,
      reason: 'No provisioning profile bundle restriction specified.',
    };
  }

  const normalizedPattern = stripTeamPrefixFromAppId(pattern);
  if (normalizedPattern === '*') {
    return {
      compatible: true,
      reason: 'Wildcard provisioning profile (*) allows any bundle identifier.',
    };
  }
  if (normalizedPattern.endsWith('.*')) {
    const prefix = normalizedPattern.slice(0, -1); // keep trailing dot
    if (cleanBundle.startsWith(prefix) && cleanBundle.length > prefix.length) {
      return {
        compatible: true,
        reason: `Matches wildcard profile prefix "${normalizedPattern}".`,
      };
    }
    return {
      compatible: false,
      reason: `Bundle ID "${cleanBundle}" does not match profile prefix "${normalizedPattern}".`,
    };
  }

  if (cleanBundle === normalizedPattern) {
    return {
      compatible: true,
      reason: `Exact match with provisioning profile App ID "${normalizedPattern}".`,
    };
  }

  return {
    compatible: false,
    reason: `Explicit provisioning profile requires "${normalizedPattern}" (current: "${cleanBundle}").`,
  };
}

export function validateCertificateUploadInput(input: {
  p12Name?: string;
  p12Size?: number;
  provisionName?: string;
  provisionSize?: number;
  password?: string;
  maxCertBytes?: number;
}): { valid: boolean; error?: string } {
  const limitBytes = input.maxCertBytes && input.maxCertBytes > 0 ? input.maxCertBytes : MAX_CERT_FILE_BYTES;
  if (!input.p12Name) {
    return { valid: false, error: 'Select a .p12 signing certificate file.' };
  }
  if (!input.p12Name.toLowerCase().endsWith('.p12') && !input.p12Name.toLowerCase().endsWith('.pfx')) {
    return { valid: false, error: 'Certificate file must have a .p12 extension.' };
  }
  if (!input.p12Size || input.p12Size <= 0) {
    return { valid: false, error: 'Selected .p12 file is empty.' };
  }
  if (input.p12Size > limitBytes) {
    return {
      valid: false,
      error: `Certificate .p12 file (${formatBytes(input.p12Size)}) exceeds the ${formatBytes(limitBytes)} limit.`,
    };
  }
  if (!input.password || input.password.length === 0) {
    return { valid: false, error: 'Enter the password associated with your .p12 certificate.' };
  }
  if (input.provisionName) {
    if (!input.provisionName.toLowerCase().endsWith('.mobileprovision')) {
      return { valid: false, error: 'Provisioning profile must have a .mobileprovision extension.' };
    }
    if (!input.provisionSize || input.provisionSize <= 0) {
      return { valid: false, error: 'Selected .mobileprovision file is empty.' };
    }
    if (input.provisionSize > limitBytes) {
      return {
        valid: false,
        error: `Provisioning profile (${formatBytes(input.provisionSize)}) exceeds the ${formatBytes(limitBytes)} limit.`,
      };
    }
  }
  return { valid: true };
}

export function validateIpaUploadInput(
  input: { name?: string; size?: number },
  maxIpaBytes: number = MAX_IPA_FILE_BYTES,
): { valid: boolean; error?: string } {
  const limitBytes = maxIpaBytes > 0 ? maxIpaBytes : MAX_IPA_FILE_BYTES;
  if (!input.name) {
    return { valid: false, error: 'Select an .ipa archive first.' };
  }
  if (!input.name.toLowerCase().endsWith('.ipa')) {
    return { valid: false, error: 'Invalid file selected. Please select an Apple .ipa archive.' };
  }
  if (!input.size || input.size <= 0) {
    return { valid: false, error: 'Selected .ipa archive is empty (0 bytes).' };
  }
  if (input.size > limitBytes) {
    return {
      valid: false,
      error: `IPA archive (${formatBytes(input.size)}) exceeds the maximum upload limit of ${formatBytes(limitBytes)}.`,
    };
  }
  return { valid: true };
}

export function selectBestProvisioningProfile(
  certificates: SigningCertificate[],
  selectedCert: SigningCertificate | null,
  targetBundleId: string,
  nowMs: number = Date.now(),
): { recommendedCertId: string | null; reason: string } {
  if (!certificates.length) {
    return { recommendedCertId: null, reason: 'No certificates or profiles available.' };
  }

  const cleanBundle = targetBundleId.trim();
  let bestId: string | null = selectedCert?.id || certificates[0].id;
  let bestScore = -1;
  let bestReason = 'Using active certificate provisioning profile.';

  for (const candidate of certificates) {
    const hasProfile = Boolean(candidate.provisioningProfileName || candidate.bundleIdPattern);
    if (!hasProfile) continue;

    // Check profile expiration
    if (candidate.profileExpiresAt) {
      const expMs = Date.parse(candidate.profileExpiresAt);
      if (!Number.isNaN(expMs) && expMs <= nowMs) {
        continue;
      }
    }

    // Check Team ID compatibility with selected certificate
    if (
      selectedCert?.teamId &&
      candidate.teamId &&
      selectedCert.teamId.toUpperCase() !== candidate.teamId.toUpperCase()
    ) {
      continue;
    }

    let score = 0;
    let reason = `Selected profile "${candidate.provisioningProfileName || candidate.name}"`;

    if (cleanBundle && candidate.bundleIdPattern) {
      const match = matchesBundlePattern(cleanBundle, candidate.bundleIdPattern);
      if (!match.compatible) {
        continue;
      }
      const stripped = stripTeamPrefixFromAppId(candidate.bundleIdPattern);
      if (stripped === cleanBundle) {
        score += 100;
        reason = `Auto-selected exact App ID profile "${candidate.provisioningProfileName || candidate.name}".`;
      } else if (stripped.endsWith('.*')) {
        score += 70;
        reason = `Auto-selected matching wildcard prefix profile "${candidate.provisioningProfileName || candidate.name}".`;
      } else if (stripped === '*') {
        score += 40;
        reason = `Auto-selected wildcard (*) profile "${candidate.provisioningProfileName || candidate.name}".`;
      }
    } else if (cleanBundle) {
      score += 10;
    }

    if (selectedCert && candidate.id === selectedCert.id) {
      score += 15;
    }
    if (selectedCert?.teamId && candidate.teamId?.toUpperCase() === selectedCert.teamId.toUpperCase()) {
      score += 20;
    }

    if (score > bestScore) {
      bestScore = score;
      bestId = candidate.id;
      bestReason = reason;
    }
  }

  return {
    recommendedCertId: bestId,
    reason: bestScore > 0 ? bestReason : 'No compatible non-expired provisioning profile matched this Bundle ID.',
  };
}

export function evaluateSigningCompatibility(params: {
  certStatus: CertificateStatus;
  certTeamId?: string;
  profileTeamId?: string;
  profileBundlePattern?: string;
  profileExpiresAt?: string;
  targetBundleId: string;
  nowMs?: number;
}): {
  canAttemptSign: boolean;
  checks: Array<{ id: string; label: string; passed: boolean; detail: string }>;
} {
  const nowMs = params.nowMs ?? Date.now();
  const certValid = params.certStatus === 'valid' || params.certStatus === 'expiring_soon';
  const certCheck = {
    id: 'certificate_validity',
    label: 'Signing Certificate',
    passed: certValid,
    detail:
      params.certStatus === 'expired'
        ? 'Certificate is expired and cannot produce trusted signatures.'
        : params.certStatus === 'revoked'
          ? 'Certificate was reported as revoked.'
          : params.certStatus === 'unknown'
            ? 'Certificate validity could not be verified.'
            : params.certStatus === 'expiring_soon'
              ? 'Certificate is active (expiring within 30 days).'
              : 'Certificate is active and valid.',
  };

  let profileValid = true;
  let profileDetail = 'Provisioning profile dates are valid.';
  if (params.profileExpiresAt) {
    const expMs = Date.parse(params.profileExpiresAt);
    if (!Number.isNaN(expMs) && expMs <= nowMs) {
      profileValid = false;
      profileDetail = 'Associated provisioning profile has expired.';
    }
  } else {
    profileDetail = 'No separate provisioning profile expiration recorded.';
  }
  const profileDateCheck = {
    id: 'profile_expiry',
    label: 'Provisioning Profile',
    passed: profileValid,
    detail: profileDetail,
  };

  const teamMatches =
    !params.certTeamId ||
    !params.profileTeamId ||
    params.certTeamId.toUpperCase() === params.profileTeamId.toUpperCase();
  const teamCheck = {
    id: 'team_match',
    label: 'Team Identifier Alignment',
    passed: teamMatches,
    detail: teamMatches
      ? params.certTeamId
        ? `Team ID ${params.certTeamId} matches profile.`
        : 'Team ID alignment check passed.'
      : `Certificate Team ID (${params.certTeamId}) differs from profile (${params.profileTeamId}).`,
  };

  const bundleResult = matchesBundlePattern(params.targetBundleId, params.profileBundlePattern);
  const bundleCheck = {
    id: 'bundle_match',
    label: 'Bundle Identifier Entitlement',
    passed: bundleResult.compatible,
    detail: bundleResult.reason,
  };

  const checks = [certCheck, profileDateCheck, teamCheck, bundleCheck];
  return {
    canAttemptSign: checks.every((c) => c.passed),
    checks,
  };
}

export interface NormalizedSideloadingResult {
  recognized: boolean;
  status: CertificateStatus;
  message: string;
  rawStatusText?: string;
  teamId?: string;
  commonName?: string;
  expiresAt?: string;
}

export function normalizeSideloadingResponse(raw: unknown): NormalizedSideloadingResult {
  if (!raw || typeof raw !== 'object') {
    return {
      recognized: false,
      status: 'unknown',
      message: 'Remote validator returned an empty or non-JSON response.',
    };
  }

  const data = raw as Record<string, unknown>;
  const errorText = typeof data.error === 'string' ? data.error : typeof data.err === 'string' ? data.err : undefined;
  if (errorText || data.success === false) {
    const msg = errorText || (typeof data.message === 'string' ? data.message : 'Validation request failed.');
    return {
      recognized: true,
      status: 'unknown',
      message: msg,
      rawStatusText: msg,
    };
  }

  const p12Obj =
    typeof data.p12 === 'object' && data.p12 ? (data.p12 as Record<string, unknown>) : undefined;
  const certObj =
    typeof data.certificate === 'object' && data.certificate
      ? (data.certificate as Record<string, unknown>)
      : undefined;

  // Inspect known fields from api.sideloading.net / certchecker responses without inventing success
  const statusSources = [
    data.status,
    data.certStatus,
    data.state,
    p12Obj?.status,
    p12Obj?.['OCSP Status'],
    p12Obj?.ocspStatus,
    p12Obj?.ocsp_status,
    certObj?.status,
  ];
  const rawStatus = statusSources.find((v) => typeof v === 'string') as string | undefined;
  const revokedFlag =
    data.revoked === true ||
    p12Obj?.revoked === true ||
    p12Obj?.Revoked === true ||
    (rawStatus && /revoked/i.test(rawStatus));
  const expiredFlag =
    data.expired === true ||
    p12Obj?.expired === true ||
    (rawStatus && /expired/i.test(rawStatus));
  const validFlag =
    data.valid === true ||
    p12Obj?.valid === true ||
    (rawStatus && /^(good|valid|signed|active|ok)$/i.test(rawStatus.trim()));

  const expiresAtCandidates = [
    data.expiresAt,
    data.expirationDate,
    data.notAfter,
    p12Obj?.expiresAt,
    p12Obj?.['Valid To'],
    p12Obj?.validTo,
  ];
  const rawExpiresAt = expiresAtCandidates.find((v) => typeof v === 'string') as string | undefined;
  const parsedExpiresMs = rawExpiresAt ? Date.parse(rawExpiresAt) : Number.NaN;
  const expiresAt = Number.isNaN(parsedExpiresMs) ? rawExpiresAt : new Date(parsedExpiresMs).toISOString();

  const teamIdCandidates = [
    data.teamId,
    data.team_id,
    data.organizationUnit,
    p12Obj?.['Team ID'],
    p12Obj?.teamId,
  ];
  const teamId = teamIdCandidates.find((v) => typeof v === 'string') as string | undefined;

  const nameCandidates = [
    data.commonName,
    data.name,
    data.certName,
    p12Obj?.['Common Name'],
    p12Obj?.commonName,
  ];
  const commonName = nameCandidates.find((v) => typeof v === 'string') as string | undefined;

  let status: CertificateStatus = 'unknown';
  if (revokedFlag) {
    status = 'revoked';
  } else if (expiredFlag) {
    status = 'expired';
  } else if (validFlag) {
    status = expiresAt ? computeCertificateStatus(expiresAt, false) : 'valid';
  } else if (expiresAt) {
    status = computeCertificateStatus(expiresAt, false);
  }

  const certType = typeof p12Obj?.['Certificate Type'] === 'string' ? p12Obj['Certificate Type'] : undefined;
  const message =
    typeof data.message === 'string'
      ? data.message
      : rawStatus
        ? `Remote validator reported: ${rawStatus}`
        : status !== 'unknown'
          ? `Remote validator verified certificate (${status}${certType && certType !== 'Unknown' ? ` · ${certType}` : ''}).`
          : 'Remote validator responded without a recognized certificate status.';

  return {
    recognized: status !== 'unknown' || Boolean(rawStatus) || Boolean(p12Obj),
    status,
    message,
    rawStatusText: rawStatus,
    teamId,
    commonName,
    expiresAt,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value >= 10 || i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}
