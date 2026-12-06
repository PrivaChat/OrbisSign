import AdmZip from 'adm-zip';
import { parseBuffer as parseBinaryPlist } from 'bplist-parser';
import forge from 'node-forge';
import { parse as parseXmlPlist } from 'plist';
import type { IpaAppBundleMetadata, ParsedIpaInfo } from '../src/types/orbis';
import { computeCertificateStatus } from '../src/utils/certLogic';

export class CertificateParseError extends Error {
  code:
    | 'INVALID_P12_PASSWORD'
    | 'INVALID_P12_FORMAT'
    | 'MISSING_PRIVATE_KEY'
    | 'INVALID_PROVISIONING_PROFILE'
    | 'INVALID_IPA';

  constructor(
    code:
      | 'INVALID_P12_PASSWORD'
      | 'INVALID_P12_FORMAT'
      | 'MISSING_PRIVATE_KEY'
      | 'INVALID_PROVISIONING_PROFILE'
      | 'INVALID_IPA',
    message: string,
  ) {
    super(message);
    this.code = code;
  }
}

export interface ParsedP12Details {
  commonName: string;
  teamId?: string;
  teamName?: string;
  serialNumber?: string;
  notBefore: string;
  expiresAt: string;
  hasPrivateKey: boolean;
  status: ReturnType<typeof computeCertificateStatus>;
}

export interface ParsedMobileProvisionDetails {
  name?: string;
  teamId?: string;
  teamName?: string;
  appIdName?: string;
  bundleIdPattern?: string;
  uuid?: string;
  expiresAt?: string;
  provisionedDeviceCount?: number;
  entitlementsSummary?: string;
}

function getAttr(
  attributes: Array<{ name?: string; shortName?: string; type?: string; value?: unknown }>,
  names: string[],
): string | undefined {
  for (const attr of attributes) {
    if (
      (attr.shortName && names.includes(attr.shortName)) ||
      (attr.name && names.includes(attr.name))
    ) {
      if (typeof attr.value === 'string' && attr.value.trim()) {
        return attr.value.trim();
      }
    }
  }
  return undefined;
}

export function parseP12Buffer(p12Buffer: Buffer, password: string): ParsedP12Details {
  if (!p12Buffer || p12Buffer.length === 0) {
    throw new CertificateParseError('INVALID_P12_FORMAT', 'The uploaded .p12 file is empty.');
  }

  let p12Asn1: forge.asn1.Asn1;
  try {
    const derBytes = forge.util.createBuffer(p12Buffer.toString('binary'));
    p12Asn1 = forge.asn1.fromDer(derBytes);
  } catch {
    throw new CertificateParseError(
      'INVALID_P12_FORMAT',
      'Invalid .p12 structure. Ensure you selected a valid PKCS#12 Apple certificate file.',
    );
  }

  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, false, password);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/mac|password|decrypt|pkcs12|invalid/i.test(msg)) {
      throw new CertificateParseError(
        'INVALID_P12_PASSWORD',
        'Incorrect certificate password. Please verify the passphrase used when exporting this .p12.',
      );
    }
    throw new CertificateParseError(
      'INVALID_P12_FORMAT',
      'Unable to decode the .p12 container. The file may be corrupted.',
    );
  }

  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
      forge.pki.oids.pkcs8ShroudedKeyBag
    ] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
  ];

  const primaryCert = certBags.find((b) => Boolean(b.cert))?.cert;
  if (!primaryCert) {
    throw new CertificateParseError(
      'INVALID_P12_FORMAT',
      'No X.509 signing certificate was found inside this .p12 archive.',
    );
  }

  const hasPrivateKey = keyBags.some((b) => Boolean(b.key));
  const attrs = primaryCert.subject.attributes || [];
  const commonName = getAttr(attrs, ['CN', 'commonName']) || 'Apple Signing Certificate';
  const teamId = getAttr(attrs, ['OU', 'organizationalUnitName']);
  const teamName = getAttr(attrs, ['O', 'organizationName']);
  const serialNumber = primaryCert.serialNumber?.toUpperCase();
  const notBefore = primaryCert.validity.notBefore.toISOString();
  const expiresAt = primaryCert.validity.notAfter.toISOString();
  const status = computeCertificateStatus(expiresAt, false);

  return {
    commonName,
    teamId,
    teamName,
    serialNumber,
    notBefore,
    expiresAt,
    hasPrivateKey,
    status,
  };
}

export function parseMobileProvisionBuffer(
  provisionBuffer: Buffer,
): ParsedMobileProvisionDetails {
  if (!provisionBuffer || provisionBuffer.length === 0) {
    throw new CertificateParseError(
      'INVALID_PROVISIONING_PROFILE',
      'The uploaded .mobileprovision file is empty.',
    );
  }

  const rawText = provisionBuffer.toString('utf8');
  const startIdx = rawText.indexOf('<plist');
  const endIdx = rawText.lastIndexOf('</plist>');

  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    throw new CertificateParseError(
      'INVALID_PROVISIONING_PROFILE',
      'Invalid provisioning profile. Could not locate signed XML plist payload.',
    );
  }

  const xmlSlice = rawText.slice(startIdx, endIdx + '</plist>'.length);
  let parsed: Record<string, unknown>;
  try {
    parsed = parseXmlPlist(xmlSlice) as Record<string, unknown>;
  } catch {
    throw new CertificateParseError(
      'INVALID_PROVISIONING_PROFILE',
      'Provisioning profile XML payload could not be parsed.',
    );
  }

  const entitlements =
    parsed.Entitlements && typeof parsed.Entitlements === 'object'
      ? (parsed.Entitlements as Record<string, unknown>)
      : {};

  const teamIdentifiers = Array.isArray(parsed.TeamIdentifier)
    ? (parsed.TeamIdentifier.filter((v) => typeof v === 'string') as string[])
    : [];
  const provisionedDevices = Array.isArray(parsed.ProvisionedDevices)
    ? parsed.ProvisionedDevices
    : [];

  const bundleIdPattern =
    typeof entitlements['application-identifier'] === 'string'
      ? entitlements['application-identifier']
      : typeof entitlements['com.apple.application-identifier'] === 'string'
        ? entitlements['com.apple.application-identifier']
        : undefined;

  const teamId =
    teamIdentifiers[0] ||
    (typeof entitlements['com.apple.developer.team-identifier'] === 'string'
      ? entitlements['com.apple.developer.team-identifier']
      : undefined);

  const expirationRaw = parsed.ExpirationDate;
  const expiresAt =
    expirationRaw instanceof Date
      ? expirationRaw.toISOString()
      : typeof expirationRaw === 'string'
        ? new Date(expirationRaw).toISOString()
        : undefined;

  const entitlementKeys = Object.keys(entitlements).slice(0, 6);
  const entitlementsSummary = entitlementKeys.length > 0 ? entitlementKeys.join(', ') : undefined;

  return {
    name: typeof parsed.Name === 'string' ? parsed.Name : undefined,
    teamId,
    teamName: typeof parsed.TeamName === 'string' ? parsed.TeamName : undefined,
    appIdName: typeof parsed.AppIDName === 'string' ? parsed.AppIDName : undefined,
    bundleIdPattern,
    uuid: typeof parsed.UUID === 'string' ? parsed.UUID : undefined,
    expiresAt,
    provisionedDeviceCount: provisionedDevices.length,
    entitlementsSummary,
  };
}

const DEVICE_FAMILY_NAMES: Record<number, string> = {
  1: 'iPhone',
  2: 'iPad',
  3: 'Apple TV',
  4: 'Apple Watch',
  6: 'Apple Vision',
};

function nonEmptyString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function mapDeviceFamilies(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const mapped: string[] = [];
  for (const item of raw) {
    const num = typeof item === 'number' ? item : Number(item);
    const label = DEVICE_FAMILY_NAMES[num];
    if (label && !mapped.includes(label)) {
      mapped.push(label);
    }
  }
  return mapped.length > 0 ? mapped : undefined;
}

function mapDeviceCapabilities(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const items = raw
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim());
    return items.length > 0 ? items : undefined;
  }
  if (raw && typeof raw === 'object') {
    const keys = Object.entries(raw as Record<string, unknown>)
      .filter(([, enabled]) => enabled === true)
      .map(([k]) => k);
    return keys.length > 0 ? keys : undefined;
  }
  return undefined;
}

function mapStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items = raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());
  return items.length > 0 ? items : undefined;
}

export function parseInfoPlistBuffer(
  plistBuffer: Buffer,
  appBundlePath: string,
): IpaAppBundleMetadata {
  if (!plistBuffer || plistBuffer.length === 0) {
    throw new CertificateParseError(
      'INVALID_IPA',
      `Info.plist inside ${appBundlePath} is empty.`,
    );
  }

  let infoObj: Record<string, unknown> = {};
  try {
    if (plistBuffer.subarray(0, 6).toString('ascii') === 'bplist') {
      const parsedArr = parseBinaryPlist(plistBuffer);
      if (Array.isArray(parsedArr) && parsedArr[0] && typeof parsedArr[0] === 'object') {
        infoObj = parsedArr[0] as Record<string, unknown>;
      }
    } else {
      const xmlStr = plistBuffer.toString('utf8');
      const parsed = parseXmlPlist(xmlStr);
      if (parsed && typeof parsed === 'object') {
        infoObj = parsed as Record<string, unknown>;
      }
    }
  } catch {
    throw new CertificateParseError(
      'INVALID_IPA',
      `Failed to decode Info.plist inside ${appBundlePath}. The manifest may be corrupted.`,
    );
  }

  const bundleId = nonEmptyString(infoObj.CFBundleIdentifier);
  if (!bundleId) {
    throw new CertificateParseError(
      'INVALID_IPA',
      `Info.plist inside ${appBundlePath} does not specify a CFBundleIdentifier.`,
    );
  }

  const cfDisplayName = nonEmptyString(infoObj.CFBundleDisplayName);
  const cfBundleName = nonEmptyString(infoObj.CFBundleName);
  const displayName = cfDisplayName || cfBundleName;
  const version = nonEmptyString(infoObj.CFBundleShortVersionString);
  const buildVersion = nonEmptyString(infoObj.CFBundleVersion);
  const minOsVersion = nonEmptyString(infoObj.MinimumOSVersion);
  const supportedDevices = mapDeviceFamilies(infoObj.UIDeviceFamily);
  const requiredDeviceCapabilities = mapDeviceCapabilities(infoObj.UIRequiredDeviceCapabilities);
  const supportedPlatforms = mapStringList(infoObj.CFBundleSupportedPlatforms);

  return {
    appBundlePath,
    bundleId,
    displayName,
    appName: cfBundleName,
    version,
    buildVersion,
    minOsVersion,
    supportedDevices,
    requiredDeviceCapabilities,
    supportedPlatforms,
  };
}

export function buildParsedIpaInfo(params: {
  fileName: string;
  fileSizeBytes: number;
  bundles: IpaAppBundleMetadata[];
  hasProvisioningProfileInside: boolean;
}): ParsedIpaInfo {
  if (!params.bundles.length) {
    throw new CertificateParseError(
      'INVALID_IPA',
      'No valid Payload/*.app/Info.plist application bundle was found inside this IPA.',
    );
  }

  const primary = params.bundles[0];
  return {
    fileName: params.fileName,
    fileSizeBytes: params.fileSizeBytes,
    appBundlePath: primary.appBundlePath,
    bundleId: primary.bundleId,
    displayName: primary.displayName,
    appName: primary.appName,
    version: primary.version,
    buildVersion: primary.buildVersion,
    minOsVersion: primary.minOsVersion,
    supportedDevices: primary.supportedDevices,
    requiredDeviceCapabilities: primary.requiredDeviceCapabilities,
    supportedPlatforms: primary.supportedPlatforms,
    detectedBundles: params.bundles,
    hasProvisioningProfileInside: params.hasProvisioningProfileInside,
  };
}

export function inspectIpaFile(
  ipaPathOrBuffer: string | Buffer,
  fileName: string,
  fileSizeBytes: number,
): ParsedIpaInfo {
  let zip: AdmZip;
  try {
    zip = new AdmZip(ipaPathOrBuffer);
  } catch {
    throw new CertificateParseError('INVALID_IPA', 'The selected file is not a valid ZIP/IPA archive.');
  }

  const entries = zip.getEntries();
  const topLevelInfoEntries = entries
    .map((entry) => {
      const normalized = entry.entryName.replace(/\\/g, '/');
      const match = /^Payload\/([^/]+\.app)\/Info\.plist$/i.exec(normalized);
      return match ? { entry, appBundlePath: `Payload/${match[1]}` } : null;
    })
    .filter((item): item is { entry: AdmZip.IZipEntry; appBundlePath: string } => item !== null);

  if (topLevelInfoEntries.length === 0) {
    throw new CertificateParseError(
      'INVALID_IPA',
      'Could not find Payload/*.app/Info.plist inside this IPA package.',
    );
  }

  const bundles: IpaAppBundleMetadata[] = [];
  let lastParseError: CertificateParseError | null = null;

  for (const item of topLevelInfoEntries) {
    try {
      const parsed = parseInfoPlistBuffer(item.entry.getData(), item.appBundlePath);
      bundles.push(parsed);
    } catch (err) {
      if (err instanceof CertificateParseError) {
        lastParseError = err;
      }
    }
  }

  if (bundles.length === 0) {
    throw (
      lastParseError ||
      new CertificateParseError(
        'INVALID_IPA',
        'Could not extract valid application metadata from Payload/*.app/Info.plist.',
      )
    );
  }

  const hasProvisioningProfileInside = entries.some((entry) =>
    /^Payload\/[^/]+\.app\/embedded\.mobileprovision$/i.test(entry.entryName.replace(/\\/g, '/')),
  );

  return buildParsedIpaInfo({
    fileName,
    fileSizeBytes,
    bundles,
    hasProvisioningProfileInside,
  });
}
