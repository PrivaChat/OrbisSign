import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { VaultCertificateStatus } from '../src/types/orbis';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const VAULT_ROOT = path.resolve(process.cwd(), '.orbis-vault');
const ARTIFACTS_ROOT = path.resolve(process.cwd(), '.orbis-artifacts');
const UPLOADS_ROOT = path.resolve(process.cwd(), '.orbis-uploads');

// Persistent encryption key from CERT_ENCRYPTION_KEY env secret or confined server keyfile (.orbis-vault/.vault-master.key)
const rawEnvKey = process.env.CERT_ENCRYPTION_KEY?.trim() || '';
const VAULT_KEY_FILE = path.resolve(VAULT_ROOT, '.vault-master.key');

function loadOrCreateMasterKey(): { key: Buffer; persistent: boolean } {
  if (rawEnvKey.length >= 16) {
    return {
      key: crypto.scryptSync(rawEnvKey, 'orbis-sign-aes256-vault-v1', 32),
      persistent: true,
    };
  }
  try {
    fs.mkdirSync(VAULT_ROOT, { recursive: true, mode: 0o700 });
    if (fs.existsSync(VAULT_KEY_FILE)) {
      const storedHex = fs.readFileSync(VAULT_KEY_FILE, 'utf8').trim();
      if (/^[0-9a-fA-F]{64}$/.test(storedHex)) {
        return { key: Buffer.from(storedHex, 'hex'), persistent: true };
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(VAULT_KEY_FILE, generated.toString('hex'), { mode: 0o600 });
    return { key: generated, persistent: true };
  } catch {
    return { key: crypto.randomBytes(32), persistent: false };
  }
}

const masterKeyState = loadOrCreateMasterKey();
export const isPersistentVaultConfigured = masterKeyState.persistent;
const vaultMasterKey: Buffer = masterKeyState.key;

export interface StoredVaultEnvelope {
  version: 1 | 2;
  ivBase64: string;
  authTagBase64: string;
  ciphertextBase64: string;
}

export interface VaultCertBundle {
  ownerUid?: string;
  certificateId?: string;
  p12Base64: string;
  mobileprovisionBase64?: string;
  p12Password?: string;
  storedAt: string;
}

export type LoadedVaultResult =
  | {
      status: 'ok';
      p12Buffer: Buffer;
      provisionBuffer?: Buffer;
      hasPassword: boolean;
      password?: string;
    }
  | { status: 'not_found' }
  | { status: 'decryption_failed'; reason: string };

function assertSafeId(value: string, label: string): void {
  if (!SAFE_ID_REGEX.test(value)) {
    throw new Error(`Invalid ${label} identifier.`);
  }
}

function buildVaultAad(uid: string, certificateId: string): Buffer {
  return Buffer.from(`${uid}:${certificateId}:v2`, 'utf8');
}

function resolveConfinedPath(baseDir: string, ...segments: string[]): string {
  const resolved = path.resolve(baseDir, ...segments);
  const normalizedBase = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  if (!resolved.startsWith(normalizedBase)) {
    throw new Error('Path confinement violation.');
  }
  return resolved;
}

export function encryptVaultBundle(
  bundle: VaultCertBundle,
  aadBinding?: { uid: string; certificateId: string },
): StoredVaultEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', vaultMasterKey, iv);
  if (aadBinding) {
    cipher.setAAD(buildVaultAad(aadBinding.uid, aadBinding.certificateId));
  }
  const plaintext = Buffer.from(JSON.stringify(bundle), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    version: aadBinding ? 2 : 1,
    ivBase64: iv.toString('base64'),
    authTagBase64: authTag.toString('base64'),
    ciphertextBase64: ciphertext.toString('base64'),
  };
}

export function decryptVaultBundle(
  envelope: StoredVaultEnvelope,
  aadBinding?: { uid: string; certificateId: string },
): VaultCertBundle {
  const iv = Buffer.from(envelope.ivBase64, 'base64');
  const authTag = Buffer.from(envelope.authTagBase64, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', vaultMasterKey, iv);
  if (envelope.version === 2) {
    if (!aadBinding) {
      throw new Error('Missing vault binding context for v2 envelope.');
    }
    decipher.setAAD(buildVaultAad(aadBinding.uid, aadBinding.certificateId));
  }
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const parsed = JSON.parse(plaintext.toString('utf8')) as VaultCertBundle;
  if (
    aadBinding &&
    parsed.ownerUid &&
    (parsed.ownerUid !== aadBinding.uid || parsed.certificateId !== aadBinding.certificateId)
  ) {
    throw new Error('Certificate vault ownership binding mismatch.');
  }
  return parsed;
}

export function saveEncryptedCertificate(
  uid: string,
  certificateId: string,
  p12Buffer: Buffer,
  provisionBuffer?: Buffer,
  p12Password?: string,
): void {
  assertSafeId(uid, 'user');
  assertSafeId(certificateId, 'certificate');

  const userDir = resolveConfinedPath(VAULT_ROOT, uid);
  fs.mkdirSync(userDir, { recursive: true, mode: 0o700 });

  const filePath = resolveConfinedPath(userDir, `${certificateId}.enc.json`);
  const envelope = encryptVaultBundle(
    {
      ownerUid: uid,
      certificateId,
      p12Base64: p12Buffer.toString('base64'),
      mobileprovisionBase64: provisionBuffer ? provisionBuffer.toString('base64') : undefined,
      p12Password: typeof p12Password === 'string' && p12Password.length > 0 ? p12Password : undefined,
      storedAt: new Date().toISOString(),
    },
    { uid, certificateId },
  );

  fs.writeFileSync(filePath, JSON.stringify(envelope), { mode: 0o600 });
}

export function loadEncryptedCertificateDetailed(
  uid: string,
  certificateId: string,
): LoadedVaultResult {
  assertSafeId(uid, 'user');
  assertSafeId(certificateId, 'certificate');

  const userDir = resolveConfinedPath(VAULT_ROOT, uid);
  const filePath = resolveConfinedPath(userDir, `${certificateId}.enc.json`);
  if (!fs.existsSync(filePath)) {
    return { status: 'not_found' };
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const envelope = JSON.parse(raw) as StoredVaultEnvelope;
    const bundle = decryptVaultBundle(envelope, { uid, certificateId });
    const hasPassword = typeof bundle.p12Password === 'string' && bundle.p12Password.length > 0;
    return {
      status: 'ok',
      p12Buffer: Buffer.from(bundle.p12Base64, 'base64'),
      provisionBuffer: bundle.mobileprovisionBase64
        ? Buffer.from(bundle.mobileprovisionBase64, 'base64')
        : undefined,
      hasPassword,
      password: hasPassword ? bundle.p12Password : undefined,
    };
  } catch {
    return {
      status: 'decryption_failed',
      reason: isPersistentVaultConfigured
        ? 'Encrypted certificate credentials could not be decrypted with the current CERT_ENCRYPTION_KEY. Re-import this .p12 certificate.'
        : 'Encrypted certificate credentials could not be unlocked because this server restarted with a new ephemeral session key. Set CERT_ENCRYPTION_KEY or re-import the .p12 certificate.',
    };
  }
}

export function loadEncryptedCertificate(
  uid: string,
  certificateId: string,
): { p12Buffer: Buffer; provisionBuffer?: Buffer; password?: string } | null {
  const loaded = loadEncryptedCertificateDetailed(uid, certificateId);
  if (loaded.status !== 'ok') return null;
  return {
    p12Buffer: loaded.p12Buffer,
    provisionBuffer: loaded.provisionBuffer,
    password: loaded.password,
  };
}

export function getVaultCertificateStatus(
  uid: string,
  certificateId: string,
): VaultCertificateStatus {
  const loaded = loadEncryptedCertificateDetailed(uid, certificateId);
  if (loaded.status === 'not_found') {
    return {
      vaultStored: false,
      passwordStored: false,
      decryptable: false,
      reason: 'Encrypted certificate files are not present on this server.',
    };
  }
  if (loaded.status === 'decryption_failed') {
    return {
      vaultStored: true,
      passwordStored: false,
      decryptable: false,
      reason: loaded.reason,
    };
  }
  return {
    vaultStored: true,
    passwordStored: loaded.hasPassword,
    decryptable: true,
    reason: loaded.hasPassword
      ? undefined
      : 'Certificate files are stored, but no saved passphrase is bound to this entry.',
  };
}

export function listUserVaultStatuses(uid: string): Record<string, VaultCertificateStatus> {
  assertSafeId(uid, 'user');
  const userDir = resolveConfinedPath(VAULT_ROOT, uid);
  const statuses: Record<string, VaultCertificateStatus> = {};
  if (!fs.existsSync(userDir)) {
    return statuses;
  }

  for (const file of fs.readdirSync(userDir)) {
    if (!file.endsWith('.enc.json')) continue;
    const certId = file.slice(0, -'.enc.json'.length);
    if (!SAFE_ID_REGEX.test(certId)) continue;
    statuses[certId] = getVaultCertificateStatus(uid, certId);
  }
  return statuses;
}

export function deleteEncryptedCertificate(uid: string, certificateId: string): boolean {
  assertSafeId(uid, 'user');
  assertSafeId(certificateId, 'certificate');

  const userDir = resolveConfinedPath(VAULT_ROOT, uid);
  const filePath = resolveConfinedPath(userDir, `${certificateId}.enc.json`);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    return true;
  }
  return false;
}

export interface SignedArtifactMeta {
  fileName: string;
  bundleId?: string;
  displayName?: string;
  version?: string;
  sizeBytes?: number;
  otaToken: string;
  createdAt: string;
}

export interface LoadedSignedArtifact {
  filePath: string;
  fileName: string;
  bundleId?: string;
  displayName?: string;
  version?: string;
  sizeBytes: number;
  otaToken: string;
}

export function saveSignedArtifactFromFile(params: {
  uid: string;
  artifactId: string;
  fileName: string;
  sourcePath: string;
  bundleId?: string;
  displayName?: string;
  version?: string;
}): LoadedSignedArtifact {
  assertSafeId(params.uid, 'user');
  assertSafeId(params.artifactId, 'artifact');

  const userDir = resolveConfinedPath(ARTIFACTS_ROOT, params.uid);
  fs.mkdirSync(userDir, { recursive: true, mode: 0o700 });
  const safeName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const metaPath = resolveConfinedPath(userDir, `${params.artifactId}.meta.json`);
  const dataPath = resolveConfinedPath(userDir, `${params.artifactId}.ipa`);

  fs.copyFileSync(params.sourcePath, dataPath);
  fs.chmodSync(dataPath, 0o600);
  const sizeBytes = fs.statSync(dataPath).size;
  const otaToken = crypto.randomBytes(24).toString('base64url');

  const meta: SignedArtifactMeta = {
    fileName: safeName,
    bundleId: params.bundleId,
    displayName: params.displayName,
    version: params.version,
    sizeBytes,
    otaToken,
    createdAt: new Date().toISOString(),
  };

  fs.writeFileSync(metaPath, JSON.stringify(meta), { mode: 0o600 });
  return {
    filePath: dataPath,
    fileName: safeName,
    bundleId: params.bundleId,
    displayName: params.displayName,
    version: params.version,
    sizeBytes,
    otaToken,
  };
}

export function saveSignedArtifact(
  uid: string,
  artifactId: string,
  fileName: string,
  ipaBuffer: Buffer,
  metadata?: { bundleId?: string; displayName?: string; version?: string },
): LoadedSignedArtifact {
  assertSafeId(uid, 'user');
  assertSafeId(artifactId, 'artifact');

  const userDir = resolveConfinedPath(ARTIFACTS_ROOT, uid);
  fs.mkdirSync(userDir, { recursive: true, mode: 0o700 });
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const metaPath = resolveConfinedPath(userDir, `${artifactId}.meta.json`);
  const dataPath = resolveConfinedPath(userDir, `${artifactId}.ipa`);
  fs.writeFileSync(dataPath, ipaBuffer, { mode: 0o600 });
  const otaToken = crypto.randomBytes(24).toString('base64url');

  const meta: SignedArtifactMeta = {
    fileName: safeName,
    bundleId: metadata?.bundleId,
    displayName: metadata?.displayName,
    version: metadata?.version,
    sizeBytes: ipaBuffer.length,
    otaToken,
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta), { mode: 0o600 });
  return {
    filePath: dataPath,
    fileName: safeName,
    bundleId: metadata?.bundleId,
    displayName: metadata?.displayName,
    version: metadata?.version,
    sizeBytes: ipaBuffer.length,
    otaToken,
  };
}

export function loadSignedArtifact(
  uid: string,
  artifactId: string,
): LoadedSignedArtifact | null {
  assertSafeId(uid, 'user');
  assertSafeId(artifactId, 'artifact');

  const userDir = resolveConfinedPath(ARTIFACTS_ROOT, uid);
  const dataPath = resolveConfinedPath(userDir, `${artifactId}.ipa`);
  const metaPath = resolveConfinedPath(userDir, `${artifactId}.meta.json`);
  if (!fs.existsSync(dataPath)) return null;

  const sizeBytes = fs.statSync(dataPath).size;
  let meta: Partial<SignedArtifactMeta> = {};
  if (fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<SignedArtifactMeta>;
    } catch {
      meta = {};
    }
  }

  let otaToken = typeof meta.otaToken === 'string' && meta.otaToken.length >= 16 ? meta.otaToken : '';
  if (!otaToken) {
    // Backfill an OTA token for pre-existing artifacts so OTA install works retroactively
    otaToken = crypto.randomBytes(24).toString('base64url');
    try {
      fs.writeFileSync(
        metaPath,
        JSON.stringify({
          fileName: meta.fileName || `signed-${artifactId}.ipa`,
          bundleId: meta.bundleId,
          displayName: meta.displayName,
          version: meta.version,
          sizeBytes,
          otaToken,
          createdAt: meta.createdAt || new Date().toISOString(),
        }),
        { mode: 0o600 },
      );
    } catch {
      // Ignore backfill failure
    }
  }

  return {
    filePath: dataPath,
    fileName: meta.fileName || `signed-${artifactId}.ipa`,
    bundleId: meta.bundleId,
    displayName: meta.displayName,
    version: meta.version,
    sizeBytes,
    otaToken,
  };
}

export function verifySignedArtifactOtaAccess(
  uid: string,
  artifactId: string,
  token: string,
): LoadedSignedArtifact | null {
  if (!token || token.length < 16 || token.length > 128) return null;
  const loaded = loadSignedArtifact(uid, artifactId);
  if (!loaded || !loaded.otaToken) return null;

  const a = Buffer.from(loaded.otaToken, 'utf8');
  const b = Buffer.from(token, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return loaded;
}

export function wipeUserServerStorage(uid: string): {
  deletedVaultFiles: number;
  deletedArtifacts: number;
} {
  assertSafeId(uid, 'user');
  const vaultDir = resolveConfinedPath(VAULT_ROOT, uid);
  const artifactsDir = resolveConfinedPath(ARTIFACTS_ROOT, uid);
  const uploadsDir = resolveConfinedPath(UPLOADS_ROOT, uid);
  let deletedVaultFiles = 0;
  let deletedArtifacts = 0;

  if (fs.existsSync(vaultDir)) {
    deletedVaultFiles = fs.readdirSync(vaultDir).length;
    fs.rmSync(vaultDir, { recursive: true, force: true });
  }
  if (fs.existsSync(artifactsDir)) {
    deletedArtifacts = fs.readdirSync(artifactsDir).filter((f) => f.endsWith('.ipa')).length;
    fs.rmSync(artifactsDir, { recursive: true, force: true });
  }
  if (fs.existsSync(uploadsDir)) {
    fs.rmSync(uploadsDir, { recursive: true, force: true });
  }

  return { deletedVaultFiles, deletedArtifacts };
}
