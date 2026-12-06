import 'dotenv/config';
import { execFile, execFileSync } from 'child_process';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import {
  CertificateParseError,
  buildParsedIpaInfo,
  inspectIpaFile,
  parseInfoPlistBuffer,
  parseMobileProvisionBuffer,
  parseP12Buffer,
} from './server/appleParser';
import {
  UploadStreamError,
  cleanupChunkedUpload,
  finalizeChunkedUpload,
  initChunkedUpload,
  writeChunkedUploadPart,
} from './server/uploadManager';
import {
  deleteEncryptedCertificate,
  isPersistentVaultConfigured,
  listUserVaultStatuses,
  loadEncryptedCertificateDetailed,
  loadSignedArtifact,
  saveEncryptedCertificate,
  saveSignedArtifact,
  saveSignedArtifactFromFile,
  verifySignedArtifactOtaAccess,
  wipeUserServerStorage,
} from './server/vault';
import type {
  IpaAppBundleMetadata,
  ParsedCertificateInspection,
  ServerCapabilities,
} from './src/types/orbis';
import {
  MAX_CERT_FILE_BYTES,
  MAX_IPA_FILE_BYTES,
  UPLOAD_CHUNK_BYTES,
  computeCertificateStatus,
  evaluateSigningCompatibility,
  formatBytes,
  normalizeSideloadingResponse,
} from './src/utils/certLogic';

const execFileAsync = promisify(execFile);

function parseLimitBytesFromMbEnv(envValue: string | undefined, fallbackBytes: number, minMb: number, maxMb: number): number {
  const parsed = Number(envValue);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallbackBytes;
  const clampedMb = Math.max(minMb, Math.min(maxMb, Math.round(parsed)));
  return clampedMb * 1024 * 1024;
}

const MAX_IPA_BYTES = parseLimitBytesFromMbEnv(process.env.MAX_IPA_UPLOAD_MB, MAX_IPA_FILE_BYTES, 10, 4096);
const MAX_CERT_BYTES = parseLimitBytesFromMbEnv(process.env.MAX_CERT_UPLOAD_MB, MAX_CERT_FILE_BYTES, 1, 50);

const PORT = Number(process.env.PORT || 3000);
const SIDELOADING_CHECK_URL = 'https://api.sideloading.net/api/certchecker/checkCert';
const TMP_IPA_DIR = path.resolve(os.tmpdir(), 'orbis-sign-ipa-tmp');
fs.mkdirSync(TMP_IPA_DIR, { recursive: true, mode: 0o700 });

// Load Firebase config from firebase-applet-config.json (used solely for verifyIdToken & capabilities)
let firebaseProjectId = '';
let firebaseStorageBucket = '';
try {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const parsedConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      projectId?: string;
      storageBucket?: string;
    };
    if (parsedConfig.projectId && parsedConfig.projectId !== 'remixed-project-id') {
      firebaseProjectId = parsedConfig.projectId;
    }
    if (parsedConfig.storageBucket) {
      firebaseStorageBucket = parsedConfig.storageBucket;
    }
  }
} catch {
  // Handled gracefully when missing
}

if (firebaseProjectId) {
  if (!getApps().length) {
    initializeApp({ projectId: firebaseProjectId });
  } else {
    getApp();
  }
}

function detectZsignBinary(): string | null {
  const envPath = process.env.ZSIGN_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }
  const bundledPath = path.resolve(process.cwd(), 'server/bin/zsign');
  if (fs.existsSync(bundledPath)) {
    return bundledPath;
  }
  try {
    const found = execFileSync('which', ['zsign'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return found || null;
  } catch {
    return null;
  }
}

function stripAnsiCodes(input: string): string {
  return input.replace(/\x1b\[[0-9;]*m/g, '').trim();
}

function buildPublicOrigin(req: Request): string {
  const forwardedProtoRaw = req.headers['x-forwarded-proto'];
  const forwardedHostRaw = req.headers['x-forwarded-host'];
  const host = (Array.isArray(forwardedHostRaw) ? forwardedHostRaw[0] : forwardedHostRaw) || req.get('host') || '';

  if (host) {
    const isLocal = /^localhost(?::|$)|^127\.0\.0\.1(?::|$)/i.test(host);
    const protoCandidate =
      (Array.isArray(forwardedProtoRaw) ? forwardedProtoRaw[0] : forwardedProtoRaw)?.split(',')[0]?.trim() ||
      req.protocol ||
      (isLocal ? 'http' : 'https');
    const proto = !isLocal && protoCandidate === 'http' ? 'https' : protoCandidate;
    return `${proto}://${host}`;
  }

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && !appUrl.includes('MY_APP_URL')) {
    return appUrl.replace(/\/+$/, '');
  }
  return `http://localhost:${PORT}`;
}

function buildOtaUrls(params: {
  req: Request;
  uid: string;
  artifactId: string;
  otaToken: string;
  fileName: string;
}): {
  manifestUrl: string;
  otaInstallUrl: string;
  otaDownloadUrl: string;
} {
  const origin = buildPublicOrigin(params.req);
  const encodedFile = encodeURIComponent(params.fileName || 'signed.ipa');
  const manifestUrl = `${origin}/api/sign/manifest/${encodeURIComponent(params.uid)}/${encodeURIComponent(params.artifactId)}/${encodeURIComponent(params.otaToken)}/install.plist`;
  const otaDownloadUrl = `${origin}/api/sign/ota/${encodeURIComponent(params.uid)}/${encodeURIComponent(params.artifactId)}/${encodeURIComponent(params.otaToken)}/${encodedFile}`;
  const otaInstallUrl = `itms-services://?action=download-manifest&url=${encodeURIComponent(manifestUrl)}`;
  return { manifestUrl, otaInstallUrl, otaDownloadUrl };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildOtaManifestPlist(params: {
  ipaUrl: string;
  bundleId: string;
  version: string;
  title: string;
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key>
          <string>software-package</string>
          <key>url</key>
          <string>${escapeXml(params.ipaUrl)}</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key>
        <string>${escapeXml(params.bundleId)}</string>
        <key>bundle-version</key>
        <string>${escapeXml(params.version)}</string>
        <key>kind</key>
        <string>software</string>
        <key>title</key>
        <string>${escapeXml(params.title)}</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>
`;
}

function getSigningServiceUrl(): string | null {
  const raw = process.env.SIGNING_SERVICE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function getServerCapabilities(): ServerCapabilities {
  const zsignPath = detectZsignBinary();
  const externalUrl = getSigningServiceUrl();
  const signingEngineType = zsignPath ? 'zsign' : externalUrl ? 'external_service' : 'none';
  return {
    persistentVaultConfigured: isPersistentVaultConfigured,
    signingEngineConfigured: signingEngineType !== 'none',
    signingEngineType,
    sideloadingApiUrl: SIDELOADING_CHECK_URL,
    flarestoreNotes:
      'localhost.flarestore.app is a client-side OTA itms-services installation callback domain used by FlareStore for iOS devices, not a public certificate validation or server-signing API.',
    maxIpaUploadBytes: MAX_IPA_BYTES,
    maxCertUploadBytes: MAX_CERT_BYTES,
    uploadChunkSizeBytes: UPLOAD_CHUNK_BYTES,
    firebaseStorageBucket: firebaseStorageBucket || undefined,
    firebaseStorageUploadEnabled: process.env.VITE_ENABLE_FIREBASE_STORAGE_UPLOAD === 'true',
  };
}

interface AuthenticatedRequest extends Request {
  uid?: string;
  userEmail?: string;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!firebaseProjectId) {
    res.status(503).json({
      code: 'FIREBASE_NOT_CONFIGURED',
      message: 'Firebase project configuration is missing on the server.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      code: 'AUTH_REQUIRED',
      message: 'Authentication required. Please sign in with Google.',
    });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({
      code: 'AUTH_REQUIRED',
      message: 'Missing authentication token.',
    });
    return;
  }

  try {
    const decoded = await getAuth().verifyIdToken(idToken);
    if (!decoded.uid) {
      res.status(401).json({
        code: 'INVALID_AUTH_TOKEN',
        message: 'Authenticated user identifier missing from token. Please sign in again.',
      });
      return;
    }
    req.uid = decoded.uid;
    req.userEmail = decoded.email;
    next();
  } catch {
    res.status(401).json({
      code: 'INVALID_AUTH_TOKEN',
      message: 'Your session expired or is invalid. Please sign in again.',
    });
  }
}

const certUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_CERT_BYTES,
    files: 2,
  },
});

const manifestUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024, // Info.plist manifests are typically a few KB (8 MB max ceiling)
    files: 16,
  },
});

const ipaUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, TMP_IPA_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() === '.ipa' ? '.ipa' : '.bin';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: {
    fileSize: MAX_IPA_BYTES,
    files: 1,
  },
});

async function callSideloadingChecker(
  p12Buffer: Buffer,
  p12Name: string,
  password: string,
  provisionBuffer?: Buffer,
  provisionName?: string,
): Promise<ParsedCertificateInspection['remoteValidation']> {
  try {
    const formData = new FormData();
    formData.append('p12', new Blob([new Uint8Array(p12Buffer)], { type: 'application/x-pkcs12' }), p12Name || 'cert.p12');
    formData.append('password', password);
    if (provisionBuffer) {
      formData.append(
        'mobileprovision',
        new Blob([new Uint8Array(provisionBuffer)], { type: 'application/octet-stream' }),
        provisionName || 'profile.mobileprovision',
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let response: globalThis.Response;
    try {
      response = await fetch(SIDELOADING_CHECK_URL, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      return {
        attempted: true,
        reachable: false,
        provider: 'sideloading.net',
        message: `Certificate validation service returned HTTP ${response.status}.`,
      };
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      return {
        attempted: true,
        reachable: true,
        provider: 'sideloading.net',
        status: 'unknown',
        message: 'Remote certificate validation service returned non-JSON output.',
      };
    }

    const normalized = normalizeSideloadingResponse(rawJson);
    return {
      attempted: true,
      reachable: true,
      provider: 'sideloading.net',
      status: normalized.status,
      message: normalized.message,
      rawStatusText: normalized.rawStatusText,
    };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Remote certificate validation timed out after 12 seconds.'
        : 'Unable to reach sideloading.net validation service from this server.';
    return {
      attempted: true,
      reachable: false,
      provider: 'sideloading.net',
      message: msg,
    };
  }
}

function safeUnlink(filePath?: string): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignore cleanup errors
  }
}

async function executeSigningJob(params: {
  req: Request;
  uid: string;
  ipaFilePath: string;
  ipaOriginalName: string;
  certificateId: string;
  profileCertificateId?: string;
  explicitPassword?: string;
  bundleId: string;
  displayName?: string;
  version?: string;
  res: Response;
}): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbis-sign-job-'));
  try {
    const zsignPath = detectZsignBinary();
    const externalSigningUrl = getSigningServiceUrl();

    if (!zsignPath && !externalSigningUrl) {
      params.res.status(503).json({
        code: 'SIGNING_BACKEND_UNAVAILABLE',
        message:
          'IPA code-signing backend is not configured on this server. Install zsign or configure SIGNING_SERVICE_URL to enable real Mach-O code signing.',
      });
      return;
    }

    const loadedCert = loadEncryptedCertificateDetailed(params.uid, params.certificateId);
    if (loadedCert.status === 'not_found') {
      params.res.status(404).json({
        code: 'VAULT_FILE_NOT_FOUND',
        message:
          'Encrypted certificate files were not found on the server. Re-import your .p12 certificate first.',
      });
      return;
    }
    if (loadedCert.status === 'decryption_failed') {
      params.res.status(422).json({
        code: 'CREDENTIAL_DECRYPT_FAILED',
        message: loadedCert.reason,
      });
      return;
    }

    const effectivePassword =
      (typeof params.explicitPassword === 'string' && params.explicitPassword.length > 0
        ? params.explicitPassword
        : undefined) || loadedCert.password;

    if (!effectivePassword) {
      params.res.status(422).json({
        code: 'CREDENTIAL_UNAVAILABLE',
        message:
          'Saved certificate passphrase is not available on the server. Re-import this .p12 certificate or enter its password once to unlock signing.',
      });
      return;
    }

    let provisionBuffer = loadedCert.provisionBuffer;
    if (params.profileCertificateId && params.profileCertificateId !== params.certificateId) {
      const profileLoaded = loadEncryptedCertificateDetailed(params.uid, params.profileCertificateId);
      if (profileLoaded.status === 'ok' && profileLoaded.provisionBuffer) {
        provisionBuffer = profileLoaded.provisionBuffer;
      }
    }

    const p12Info = parseP12Buffer(loadedCert.p12Buffer, effectivePassword);
    const provInfo = provisionBuffer ? parseMobileProvisionBuffer(provisionBuffer) : undefined;

    const compatibility = evaluateSigningCompatibility({
      certStatus: computeCertificateStatus(p12Info.expiresAt),
      certTeamId: p12Info.teamId,
      profileTeamId: provInfo?.teamId,
      profileBundlePattern: provInfo?.bundleIdPattern,
      profileExpiresAt: provInfo?.expiresAt,
      targetBundleId: params.bundleId,
    });

    if (!compatibility.canAttemptSign) {
      const failedCheck = compatibility.checks.find((c) => !c.passed);
      params.res.status(400).json({
        code: 'INCOMPATIBLE_SIGNING_CONFIG',
        message: failedCheck?.detail || 'Certificate and provisioning profile are incompatible with this IPA.',
      });
      return;
    }

    const artifactId = crypto.randomUUID();
    const outputIpaPath = path.join(workDir, 'signed.ipa');
    const zsignTmpDir = path.join(workDir, 'zsign-tmp');
    fs.mkdirSync(zsignTmpDir, { recursive: true, mode: 0o700 });

    if (zsignPath) {
      const p12Path = path.join(workDir, 'cert.p12');
      fs.writeFileSync(p12Path, loadedCert.p12Buffer, { mode: 0o600 });
      const args = [
        '-k',
        p12Path,
        '-p',
        effectivePassword,
        '-b',
        params.bundleId,
        '-f',
        '-z',
        '5',
        '-t',
        zsignTmpDir,
        '-o',
        outputIpaPath,
      ];
      if (params.displayName) {
        args.push('-n', params.displayName);
      }
      if (params.version) {
        args.push('-r', params.version);
      }
      if (provisionBuffer) {
        const provPath = path.join(workDir, 'profile.mobileprovision');
        fs.writeFileSync(provPath, provisionBuffer, { mode: 0o600 });
        args.push('-m', provPath);
      }
      args.push(params.ipaFilePath);

      try {
        await execFileAsync(zsignPath, args, {
          timeout: 180000,
          maxBuffer: 10 * 1024 * 1024,
        });
      } catch (zErr) {
        const execErr = zErr as { stdout?: string; stderr?: string; message?: string };
        const detail = stripAnsiCodes(`${execErr.stdout || ''}\n${execErr.stderr || ''}`);
        if (/can't find provision file/i.test(detail)) {
          params.res.status(400).json({
            code: 'MISSING_PROVISIONING_PROFILE',
            message:
              'This IPA does not contain an embedded .mobileprovision and the selected certificate has no attached provisioning profile. Import a matching .mobileprovision profile first.',
          });
          return;
        }
        if (/pkcs12|password|decrypt/i.test(detail)) {
          params.res.status(400).json({
            code: 'INVALID_P12_PASSWORD',
            message: 'The .p12 certificate passphrase was rejected during signing.',
          });
          return;
        }
        if (/unknown issuer|ca chain|wwdr|cms signature failed/i.test(detail)) {
          params.res.status(400).json({
            code: 'UNTRUSTED_CERT_CHAIN',
            message:
              'The .p12 certificate lacks a valid Apple WWDR issuer chain for Mach-O code signing. Export your .p12 from Keychain including the Apple intermediate certificate.',
          });
          return;
        }
        const tailLine = detail
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .pop();
        params.res.status(422).json({
          code: 'ZSIGN_FAILED',
          message: tailLine || 'zsign could not complete code signing for this IPA archive.',
        });
        return;
      }

      if (!fs.existsSync(outputIpaPath)) {
        params.res.status(500).json({
          code: 'SIGNED_OUTPUT_MISSING',
          message: 'Code signing finished without producing a signed .ipa output file.',
        });
        return;
      }

      const outputName = params.ipaOriginalName.replace(/\.ipa$/i, '') + '-signed.ipa';
      const saved = saveSignedArtifactFromFile({
        uid: params.uid,
        artifactId,
        fileName: outputName,
        sourcePath: outputIpaPath,
        bundleId: params.bundleId,
        displayName: params.displayName || outputName.replace(/-signed\.ipa$/i, ''),
        version: params.version || '1.0',
      });
      const otaUrls = buildOtaUrls({
        req: params.req,
        uid: params.uid,
        artifactId,
        otaToken: saved.otaToken,
        fileName: saved.fileName,
      });

      params.res.json({
        status: 'signed',
        artifactId,
        downloadUrl: `/api/sign/download/${artifactId}`,
        manifestUrl: otaUrls.manifestUrl,
        otaInstallUrl: otaUrls.otaInstallUrl,
        signedSizeBytes: saved.sizeBytes,
        bundleId: saved.bundleId,
        displayName: saved.displayName,
        version: saved.version,
        message: 'IPA signed cleanly with zsign and ready for iOS OTA installation or download.',
      });
      return;
    }

    if (externalSigningUrl) {
      const formData = new FormData();
      const ipaBuf = fs.readFileSync(params.ipaFilePath);
      formData.append('ipa', new Blob([new Uint8Array(ipaBuf)]), params.ipaOriginalName);
      formData.append('p12', new Blob([new Uint8Array(loadedCert.p12Buffer)]), 'cert.p12');
      formData.append('password', effectivePassword);
      formData.append('bundleId', params.bundleId);
      if (params.displayName) formData.append('displayName', params.displayName);
      if (params.version) formData.append('version', params.version);
      if (provisionBuffer) {
        formData.append(
          'mobileprovision',
          new Blob([new Uint8Array(provisionBuffer)]),
          'profile.mobileprovision',
        );
      }

      const headers: Record<string, string> = {};
      if (process.env.SIGNING_SERVICE_TOKEN) {
        headers.Authorization = `Bearer ${process.env.SIGNING_SERVICE_TOKEN}`;
      }

      const upstream = await fetch(externalSigningUrl, {
        method: 'POST',
        headers,
        body: formData,
      });

      if (!upstream.ok) {
        params.res.status(502).json({
          code: 'EXTERNAL_SIGNING_FAILED',
          message: `Configured signing service returned HTTP ${upstream.status}.`,
        });
        return;
      }

      const signedArrBuf = await upstream.arrayBuffer();
      const signedBuffer = Buffer.from(signedArrBuf);
      const outputName = params.ipaOriginalName.replace(/\.ipa$/i, '') + '-signed.ipa';
      const saved = saveSignedArtifact(params.uid, artifactId, outputName, signedBuffer, {
        bundleId: params.bundleId,
        displayName: params.displayName || outputName.replace(/-signed\.ipa$/i, ''),
        version: params.version || '1.0',
      });
      const otaUrls = buildOtaUrls({
        req: params.req,
        uid: params.uid,
        artifactId,
        otaToken: saved.otaToken,
        fileName: saved.fileName,
      });

      params.res.json({
        status: 'signed',
        artifactId,
        downloadUrl: `/api/sign/download/${artifactId}`,
        manifestUrl: otaUrls.manifestUrl,
        otaInstallUrl: otaUrls.otaInstallUrl,
        signedSizeBytes: saved.sizeBytes,
        bundleId: saved.bundleId,
        displayName: saved.displayName,
        version: saved.version,
        message: 'IPA signed via configured external signing service.',
      });
    }
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  app.use('/api', (req, res, next) => {
    if (!req.path.startsWith('/sign/ota/') && !req.path.startsWith('/sign/manifest/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    }
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'orbis-sign' });
  });

  app.get('/api/capabilities', (_req, res) => {
    res.json(getServerCapabilities());
  });

  // Check vault + saved credential status for all certificates owned by authenticated user (never returns passwords)
  app.get('/api/certificates/vault-status', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const certificates = listUserVaultStatuses(req.uid!);
      res.json({
        persistentVaultConfigured: isPersistentVaultConfigured,
        certificates,
      });
    } catch {
      res.status(500).json({
        code: 'VAULT_STATUS_FAILED',
        message: 'Unable to query server certificate vault status.',
      });
    }
  });

  // Inspect & validate .p12 + optional .mobileprovision (multipart/form-data)
  app.post(
    '/api/certificates/inspect',
    requireFirebaseAuth,
    certUpload.fields([
      { name: 'p12', maxCount: 1 },
      { name: 'mobileprovision', maxCount: 1 },
    ]),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const files = req.files as Record<string, Express.Multer.File[]> | undefined;
        const p12File = files?.p12?.[0];
        const provisionFile = files?.mobileprovision?.[0];
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        const validateRemote = req.body?.validateRemote === 'true';

        if (!p12File) {
          res.status(400).json({ code: 'MISSING_P12', message: 'Please upload a .p12 certificate file.' });
          return;
        }
        if (!p12File.originalname.toLowerCase().endsWith('.p12') && !p12File.originalname.toLowerCase().endsWith('.pfx')) {
          res.status(400).json({ code: 'INVALID_FILE_TYPE', message: 'Certificate file must have a .p12 extension.' });
          return;
        }
        if (!password) {
          res.status(400).json({ code: 'MISSING_PASSWORD', message: 'Please provide the password for this .p12 file.' });
          return;
        }

        const p12Details = parseP12Buffer(p12File.buffer, password);
        if (!p12Details.hasPrivateKey) {
          res.status(400).json({
            code: 'MISSING_PRIVATE_KEY',
            message: 'This .p12 file does not contain a private key and cannot sign IPA packages.',
          });
          return;
        }

        let provisionDetails: ReturnType<typeof parseMobileProvisionBuffer> | undefined;
        if (provisionFile) {
          if (!provisionFile.originalname.toLowerCase().endsWith('.mobileprovision')) {
            res.status(400).json({
              code: 'INVALID_PROVISIONING_PROFILE',
              message: 'Provisioning profile must have a .mobileprovision extension.',
            });
            return;
          }
          provisionDetails = parseMobileProvisionBuffer(provisionFile.buffer);
        }

        let remoteValidation: ParsedCertificateInspection['remoteValidation'] | undefined;
        let finalStatus = p12Details.status;
        let validationProvider: ParsedCertificateInspection['validationProvider'] = 'local_pkcs12';
        let validationMessage =
          p12Details.status === 'expired'
            ? 'Certificate has expired based on X.509 validity dates.'
            : p12Details.status === 'expiring_soon'
              ? 'Certificate signature and private key verified; expires within 30 days.'
              : 'PKCS#12 private key and X.509 certificate verified locally.';

        if (validateRemote) {
          remoteValidation = await callSideloadingChecker(
            p12File.buffer,
            p12File.originalname,
            password,
            provisionFile?.buffer,
            provisionFile?.originalname,
          );
          if (remoteValidation?.reachable && remoteValidation.status && remoteValidation.status !== 'unknown') {
            validationProvider = 'sideloading_net';
            if (remoteValidation.status === 'revoked' || remoteValidation.status === 'expired') {
              finalStatus = remoteValidation.status;
            }
            validationMessage = remoteValidation.message;
          } else if (remoteValidation) {
            validationMessage = `${validationMessage} (${remoteValidation.message})`;
          }
        }

        const responsePayload: ParsedCertificateInspection = {
          commonName: p12Details.commonName,
          teamId: p12Details.teamId || provisionDetails?.teamId,
          teamName: p12Details.teamName || provisionDetails?.teamName,
          serialNumber: p12Details.serialNumber,
          expiresAt: p12Details.expiresAt,
          notBefore: p12Details.notBefore,
          hasPrivateKey: p12Details.hasPrivateKey,
          status: finalStatus,
          validationProvider,
          validationMessage,
          provisioningProfile: provisionDetails,
          remoteValidation,
        };

        res.json(responsePayload);
      } catch (err) {
        if (err instanceof CertificateParseError) {
          res.status(400).json({ code: err.code, message: err.message });
          return;
        }
        res.status(500).json({
          code: 'INSPECT_FAILED',
          message: 'Unable to inspect certificate files on the server.',
        });
      }
    },
  );

  // Encrypt & store .p12 + .mobileprovision + associated password in user-isolated server vault
  app.post(
    '/api/certificates/store',
    requireFirebaseAuth,
    certUpload.fields([
      { name: 'p12', maxCount: 1 },
      { name: 'mobileprovision', maxCount: 1 },
    ]),
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const uid = req.uid!;
        const files = req.files as Record<string, Express.Multer.File[]> | undefined;
        const p12File = files?.p12?.[0];
        const provisionFile = files?.mobileprovision?.[0];
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        const certificateId = typeof req.body?.certificateId === 'string' ? req.body.certificateId : '';

        if (!p12File || !password || !certificateId) {
          res.status(400).json({
            code: 'MISSING_FIELDS',
            message: 'Certificate file, password, and certificate ID are required.',
          });
          return;
        }

        // Verify password and key integrity before encrypting into vault
        const parsed = parseP12Buffer(p12File.buffer, password);
        if (!parsed.hasPrivateKey) {
          res.status(400).json({
            code: 'MISSING_PRIVATE_KEY',
            message: 'Cannot store a certificate without a private signing key.',
          });
          return;
        }
        if (provisionFile) {
          parseMobileProvisionBuffer(provisionFile.buffer);
        }

        saveEncryptedCertificate(uid, certificateId, p12File.buffer, provisionFile?.buffer, password);
        res.json({
          stored: true,
          passwordStored: true,
          persistentVaultConfigured: isPersistentVaultConfigured,
        });
      } catch (err) {
        if (err instanceof CertificateParseError) {
          res.status(400).json({ code: err.code, message: err.message });
          return;
        }
        res.status(500).json({
          code: 'VAULT_STORE_FAILED',
          message: 'Failed to encrypt and store certificate material.',
        });
      }
    },
  );

  // Re-validate a stored certificate using multipart/form-data (and saved encrypted password if omitted)
  app.post(
    '/api/certificates/:certificateId/validate',
    requireFirebaseAuth,
    certUpload.none(),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const uid = req.uid!;
        const certificateId = req.params.certificateId;
        const explicitPassword = typeof req.body?.password === 'string' ? req.body.password : '';
        const checkRemoteRaw = req.body?.checkRemote;
        const checkRemote = checkRemoteRaw !== false && checkRemoteRaw !== 'false';

        const loaded = loadEncryptedCertificateDetailed(uid, certificateId);
        if (loaded.status === 'not_found') {
          res.status(404).json({
            code: 'VAULT_FILE_NOT_FOUND',
            message:
              'Encrypted certificate material was not found on this server. Re-import the .p12 file to validate.',
          });
          return;
        }
        if (loaded.status === 'decryption_failed') {
          res.status(422).json({
            code: 'CREDENTIAL_DECRYPT_FAILED',
            message: loaded.reason,
          });
          return;
        }

        const effectivePassword = explicitPassword || loaded.password || '';
        if (!effectivePassword) {
          res.status(422).json({
            code: 'CREDENTIAL_UNAVAILABLE',
            message:
              'No saved passphrase is bound to this certificate. Enter the .p12 password once to validate and save credentials.',
          });
          return;
        }

        const p12Details = parseP12Buffer(loaded.p12Buffer, effectivePassword);

        // Persist supplied password if none was stored previously
        if (explicitPassword && !loaded.hasPassword) {
          saveEncryptedCertificate(
            uid,
            certificateId,
            loaded.p12Buffer,
            loaded.provisionBuffer,
            explicitPassword,
          );
        }

        let status = p12Details.status;
        let validationProvider: 'local_pkcs12' | 'sideloading_net' = 'local_pkcs12';
        let validationMessage =
          status === 'expired'
            ? 'Certificate has expired.'
            : 'Certificate decrypted and verified locally.';

        let remoteValidation: ParsedCertificateInspection['remoteValidation'] | undefined;
        if (checkRemote) {
          remoteValidation = await callSideloadingChecker(
            loaded.p12Buffer,
            'certificate.p12',
            effectivePassword,
            loaded.provisionBuffer,
            loaded.provisionBuffer ? 'profile.mobileprovision' : undefined,
          );
          if (remoteValidation?.reachable && remoteValidation.status && remoteValidation.status !== 'unknown') {
            validationProvider = 'sideloading_net';
            if (remoteValidation.status === 'revoked' || remoteValidation.status === 'expired') {
              status = remoteValidation.status;
            }
            validationMessage = remoteValidation.message;
          } else if (remoteValidation) {
            validationMessage = `${validationMessage} (${remoteValidation.message})`;
          }
        }

        res.json({
          status,
          validationProvider,
          validationMessage,
          expiresAt: p12Details.expiresAt,
          teamId: p12Details.teamId,
          teamName: p12Details.teamName,
          commonName: p12Details.commonName,
          serialNumber: p12Details.serialNumber,
          hasSavedCredential: true,
          remoteValidation,
        });
      } catch (err) {
        if (err instanceof CertificateParseError) {
          res.status(400).json({ code: err.code, message: err.message });
          return;
        }
        res.status(500).json({
          code: 'VALIDATION_FAILED',
          message: 'Certificate validation failed.',
        });
      }
    },
  );

  app.delete('/api/certificates/:certificateId', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const deleted = deleteEncryptedCertificate(req.uid!, req.params.certificateId);
      res.json({ deleted });
    } catch {
      res.status(400).json({ code: 'DELETE_FAILED', message: 'Invalid certificate identifier.' });
    }
  });

  // Chunked streaming IPA upload endpoints (4 MB raw binary chunks, zero HTTP 413, zero Base64)
  app.post('/api/uploads/init', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : '';
      const totalSizeBytes = Number(req.body?.totalSizeBytes);
      const meta = initChunkedUpload({
        uid: req.uid!,
        fileName,
        totalSizeBytes,
        maxAllowedBytes: MAX_IPA_BYTES,
      });
      res.status(201).json({
        uploadId: meta.uploadId,
        chunkSizeBytes: UPLOAD_CHUNK_BYTES,
        maxBytes: MAX_IPA_BYTES,
      });
    } catch (err) {
      if (err instanceof UploadStreamError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      res.status(500).json({
        code: 'UPLOAD_INIT_FAILED',
        message: 'Failed to initialize streaming IPA upload.',
      });
    }
  });

  app.put(
    '/api/uploads/:uploadId/chunk',
    requireFirebaseAuth,
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const offsetHeader = req.headers['x-chunk-offset'];
        const offset = Number(Array.isArray(offsetHeader) ? offsetHeader[0] : offsetHeader);
        if (!Buffer.isBuffer(req.body)) {
          res.status(400).json({
            code: 'INVALID_BINARY_CHUNK',
            message: 'Chunk body must be raw binary (application/octet-stream).',
          });
          return;
        }
        const meta = writeChunkedUploadPart({
          uid: req.uid!,
          uploadId: req.params.uploadId,
          offset,
          chunkBuffer: req.body,
          maxAllowedBytes: MAX_IPA_BYTES,
        });
        res.json({
          uploadId: meta.uploadId,
          receivedBytes: meta.receivedBytes,
          totalSizeBytes: meta.totalSizeBytes,
        });
      } catch (err) {
        if (err instanceof UploadStreamError) {
          res.status(err.status).json({ code: err.code, message: err.message });
          return;
        }
        res.status(500).json({
          code: 'CHUNK_WRITE_FAILED',
          message: 'Failed to write upload chunk.',
        });
      }
    },
  );

  app.delete('/api/uploads/:uploadId', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const cleaned = cleanupChunkedUpload(req.uid!, req.params.uploadId);
      res.json({ cleaned });
    } catch (err) {
      if (err instanceof UploadStreamError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      res.status(400).json({ code: 'CLEANUP_FAILED', message: 'Invalid upload identifier.' });
    }
  });

  // Fast metadata extraction using client-sliced Info.plist manifests (never triggers HTTP 413 on large IPAs)
  app.post(
    '/api/ipa/inspect-manifest',
    requireFirebaseAuth,
    manifestUpload.array('plist', 12),
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const files = (req.files as Express.Multer.File[] | undefined) || [];
        const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : 'package.ipa';
        const fileSizeBytes = Number(req.body?.fileSizeBytes || 0);
        const hasProvisioningProfileInside = req.body?.hasProvisioningProfileInside === 'true';

        let appBundlePaths: string[] = [];
        try {
          const parsedPaths = JSON.parse(String(req.body?.appBundlePaths || '[]'));
          if (Array.isArray(parsedPaths)) {
            appBundlePaths = parsedPaths.map((p) => String(p));
          }
        } catch {
          res.status(400).json({
            code: 'INVALID_MANIFEST_METADATA',
            message: 'Invalid appBundlePaths metadata submitted with Info.plist.',
          });
          return;
        }

        if (!files.length) {
          res.status(400).json({
            code: 'INVALID_IPA',
            message: 'Could not find Payload/*.app/Info.plist inside this IPA package.',
          });
          return;
        }

        const bundles: IpaAppBundleMetadata[] = [];
        let lastError: CertificateParseError | null = null;

        for (let i = 0; i < files.length; i += 1) {
          const bundlePath = appBundlePaths[i] || `Payload/App${i + 1}.app`;
          try {
            bundles.push(parseInfoPlistBuffer(files[i].buffer, bundlePath));
          } catch (err) {
            if (err instanceof CertificateParseError) {
              lastError = err;
            }
          }
        }

        if (!bundles.length) {
          throw (
            lastError ||
            new CertificateParseError(
              'INVALID_IPA',
              'Could not extract valid application metadata from Info.plist.',
            )
          );
        }

        const result = buildParsedIpaInfo({
          fileName,
          fileSizeBytes,
          bundles,
          hasProvisioningProfileInside,
        });
        res.json(result);
      } catch (err) {
        if (err instanceof CertificateParseError) {
          res.status(400).json({ code: err.code, message: err.message });
          return;
        }
        res.status(500).json({ code: 'IPA_INSPECT_FAILED', message: 'Failed to inspect IPA manifest.' });
      }
    },
  );

  // Inspect a completed chunked upload on the server (fallback for ZIP64 / unusual archives)
  app.post('/api/ipa/inspect-uploaded', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId : '';
    const keepForSigning = req.body?.keepForSigning === true;
    try {
      const finalized = finalizeChunkedUpload(req.uid!, uploadId);
      const info = inspectIpaFile(finalized.filePath, finalized.fileName, finalized.fileSizeBytes);
      if (!keepForSigning) {
        cleanupChunkedUpload(req.uid!, uploadId);
      }
      res.json({ ...info, uploadId: keepForSigning ? uploadId : undefined });
    } catch (err) {
      if (uploadId) {
        try {
          cleanupChunkedUpload(req.uid!, uploadId);
        } catch {
          // Ignore cleanup errors
        }
      }
      if (err instanceof UploadStreamError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      if (err instanceof CertificateParseError) {
        res.status(400).json({ code: err.code, message: err.message });
        return;
      }
      res.status(500).json({ code: 'IPA_INSPECT_FAILED', message: 'Failed to inspect uploaded IPA archive.' });
    }
  });

  // Direct multipart IPA inspection (for small IPAs / API compatibility)
  app.post(
    '/api/ipa/inspect',
    requireFirebaseAuth,
    ipaUpload.single('ipa'),
    (req: AuthenticatedRequest, res: Response) => {
      const tempPath = req.file?.path;
      try {
        if (!req.file) {
          res.status(400).json({ code: 'MISSING_IPA', message: 'Please upload an .ipa file.' });
          return;
        }
        if (!req.file.originalname.toLowerCase().endsWith('.ipa')) {
          res.status(400).json({ code: 'INVALID_IPA', message: 'Selected file must have an .ipa extension.' });
          return;
        }
        const info = inspectIpaFile(req.file.path, req.file.originalname, req.file.size);
        res.json(info);
      } catch (err) {
        if (err instanceof CertificateParseError) {
          res.status(400).json({ code: err.code, message: err.message });
          return;
        }
        res.status(500).json({ code: 'IPA_INSPECT_FAILED', message: 'Failed to inspect IPA archive.' });
      } finally {
        safeUnlink(tempPath);
      }
    },
  );

  // Sign an IPA from a completed chunked upload (avoids HTTP 413 on large IPAs & uses stored encrypted password)
  app.post('/api/sign/from-upload', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.uid!;
    const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId : '';
    const certificateId = typeof req.body?.certificateId === 'string' ? req.body.certificateId : '';
    const profileCertificateId =
      typeof req.body?.profileCertificateId === 'string' ? req.body.profileCertificateId : undefined;
    const explicitPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    const targetBundleId = typeof req.body?.bundleId === 'string' ? req.body.bundleId.trim() : '';
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const version = typeof req.body?.version === 'string' ? req.body.version.trim() : '';

    try {
      if (!uploadId || !certificateId || !targetBundleId) {
        res.status(400).json({
          code: 'MISSING_SIGNING_PARAMS',
          message: 'Upload session, certificate, and target Bundle Identifier are required.',
        });
        return;
      }

      const finalized = finalizeChunkedUpload(uid, uploadId);
      await executeSigningJob({
        req,
        uid,
        ipaFilePath: finalized.filePath,
        ipaOriginalName: finalized.fileName,
        certificateId,
        profileCertificateId,
        explicitPassword,
        bundleId: targetBundleId,
        displayName,
        version,
        res,
      });
    } catch (err) {
      if (err instanceof UploadStreamError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      if (err instanceof CertificateParseError) {
        res.status(400).json({ code: err.code, message: err.message });
        return;
      }
      res.status(500).json({
        code: 'SIGNING_FAILED',
        message: 'IPA signing process failed on the server.',
      });
    } finally {
      if (uploadId) {
        try {
          cleanupChunkedUpload(uid, uploadId);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  });

  // Direct multipart IPA signing (uses stored encrypted password automatically when omitted)
  app.post(
    '/api/sign',
    requireFirebaseAuth,
    ipaUpload.single('ipa'),
    async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
      const tempIpaPath = req.file?.path;
      try {
        if (!req.file) {
          res.status(400).json({ code: 'MISSING_IPA', message: 'Upload an .ipa package to sign.' });
          return;
        }

        const certificateId = typeof req.body?.certificateId === 'string' ? req.body.certificateId : '';
        const profileCertificateId =
          typeof req.body?.profileCertificateId === 'string' ? req.body.profileCertificateId : undefined;
        const explicitPassword = typeof req.body?.password === 'string' ? req.body.password : '';
        const targetBundleId = typeof req.body?.bundleId === 'string' ? req.body.bundleId.trim() : '';
        const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
        const version = typeof req.body?.version === 'string' ? req.body.version.trim() : '';

        if (!certificateId || !targetBundleId) {
          res.status(400).json({
            code: 'MISSING_SIGNING_PARAMS',
            message: 'Certificate and target Bundle Identifier are required.',
          });
          return;
        }

        await executeSigningJob({
          req,
          uid,
          ipaFilePath: req.file.path,
          ipaOriginalName: req.file.originalname,
          certificateId,
          profileCertificateId,
          explicitPassword,
          bundleId: targetBundleId,
          displayName,
          version,
          res,
        });
      } catch (err) {
        if (err instanceof CertificateParseError) {
          res.status(400).json({ code: err.code, message: err.message });
          return;
        }
        res.status(500).json({
          code: 'SIGNING_FAILED',
          message: 'IPA signing process failed on the server.',
        });
      } finally {
        safeUnlink(tempIpaPath);
      }
    },
  );

  app.get('/api/sign/download/:artifactId', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const artifact = loadSignedArtifact(req.uid!, req.params.artifactId);
      if (!artifact) {
        res.status(404).json({
          code: 'ARTIFACT_NOT_FOUND',
          message: 'Signed IPA file is no longer retained on the server.',
        });
        return;
      }
      res.download(artifact.filePath, artifact.fileName);
    } catch {
      res.status(400).json({ code: 'INVALID_ARTIFACT_ID', message: 'Invalid artifact identifier.' });
    }
  });

  // Retrieve OTA install URLs for any signed artifact owned by the authenticated user
  app.get('/api/sign/ota-link/:artifactId', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.uid!;
      const artifact = loadSignedArtifact(uid, req.params.artifactId);
      if (!artifact) {
        res.status(404).json({
          code: 'ARTIFACT_NOT_FOUND',
          message: 'Signed IPA file is no longer retained on the server.',
        });
        return;
      }
      const otaUrls = buildOtaUrls({
        req,
        uid,
        artifactId: req.params.artifactId,
        otaToken: artifact.otaToken,
        fileName: artifact.fileName,
      });
      res.json({
        artifactId: req.params.artifactId,
        fileName: artifact.fileName,
        signedSizeBytes: artifact.sizeBytes,
        bundleId: artifact.bundleId,
        displayName: artifact.displayName,
        version: artifact.version,
        downloadUrl: `/api/sign/download/${req.params.artifactId}`,
        manifestUrl: otaUrls.manifestUrl,
        otaInstallUrl: otaUrls.otaInstallUrl,
      });
    } catch {
      res.status(400).json({ code: 'INVALID_ARTIFACT_ID', message: 'Invalid artifact identifier.' });
    }
  });

  // iOS itms-services OTA manifest plist (tokenized because iOS itunesstored fetches without Firebase headers)
  app.get('/api/sign/manifest/:uid/:artifactId/:token/install.plist', (req: Request, res: Response) => {
    try {
      const { uid, artifactId, token } = req.params;
      const artifact = verifySignedArtifactOtaAccess(uid, artifactId, token);
      if (!artifact) {
        res.status(404).type('text/plain').send('Signed app manifest not found or token expired.');
        return;
      }
      const otaUrls = buildOtaUrls({
        req,
        uid,
        artifactId,
        otaToken: artifact.otaToken,
        fileName: artifact.fileName,
      });
      const plistBody = buildOtaManifestPlist({
        ipaUrl: otaUrls.otaDownloadUrl,
        bundleId: artifact.bundleId || 'com.orbissign.app',
        version: artifact.version || '1.0',
        title: artifact.displayName || artifact.fileName.replace(/-signed\.ipa$/i, ''),
      });
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.status(200).send(plistBody);
    } catch {
      res.status(400).type('text/plain').send('Invalid OTA manifest request.');
    }
  });

  // iOS itunesstored IPA stream endpoint (tokenized + Range-request capable via express res.sendFile)
  app.get('/api/sign/ota/:uid/:artifactId/:token/:fileName', (req: Request, res: Response) => {
    try {
      const { uid, artifactId, token } = req.params;
      const artifact = verifySignedArtifactOtaAccess(uid, artifactId, token);
      if (!artifact) {
        res.status(404).type('text/plain').send('Signed IPA artifact not found or token expired.');
        return;
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${artifact.fileName}"`);
      res.sendFile(artifact.filePath);
    } catch {
      res.status(400).type('text/plain').send('Invalid OTA IPA request.');
    }
  });

  const handleWipeUserStorage = (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = wipeUserServerStorage(req.uid!);
      res.status(200).json({
        ok: true,
        wiped: true,
        deletedVaultFiles: result.deletedVaultFiles,
        deletedArtifacts: result.deletedArtifacts,
      });
    } catch {
      res.status(500).json({
        code: 'WIPE_FAILED',
        message: 'Failed to wipe encrypted server storage.',
      });
    }
  };

  app.post('/api/account/wipe', requireFirebaseAuth, handleWipeUserStorage);
  app.delete('/api/account/wipe', requireFirebaseAuth, handleWipeUserStorage);

  const handleAccountDeleteServer = (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.uid!;
      const result = wipeUserServerStorage(uid);
      res.status(200).json({
        ok: true,
        uid,
        serverStorageDeleted: true,
        deletedVaultFiles: result.deletedVaultFiles,
        deletedArtifacts: result.deletedArtifacts,
        requiresClientCleanup: true,
      });
    } catch {
      res.status(500).json({
        code: 'ACCOUNT_DELETE_FAILED',
        message: 'Failed to delete server-side user storage.',
      });
    }
  };

  app.post('/api/account/delete', requireFirebaseAuth, handleAccountDeleteServer);
  app.delete('/api/account', requireFirebaseAuth, handleAccountDeleteServer);

  // Ensure unmatched /api/* routes always return JSON (never fall through to SPA HTML)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      code: 'API_NOT_FOUND',
      message: 'The requested API endpoint does not exist.',
    });
  });

  // Express JSON error handler for all /api/* middleware errors (Multer, raw/JSON payload limit, syntax, etc.)
  app.use('/api', (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const isCertRoute = req.path.startsWith('/certificates');
        const maxBytes = isCertRoute ? MAX_CERT_BYTES : MAX_IPA_BYTES;
        res.status(413).json({
          code: 'FILE_TOO_LARGE',
          message: `Uploaded file exceeds the configured ${formatBytes(maxBytes)} limit.`,
        });
        return;
      }
      res.status(400).json({ code: 'UPLOAD_ERROR', message: err.message });
      return;
    }
    if (err && typeof err === 'object' && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({
        code: 'FILE_TOO_LARGE',
        message: 'Request chunk exceeds the maximum streaming chunk size (8 MB).',
      });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        code: 'INVALID_JSON',
        message: 'Request payload is not valid JSON.',
      });
      return;
    }
    res.status(500).json({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected server error occurred while processing your request.',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ORBIS SIGN server listening on http://0.0.0.0:${PORT}`);
  });
  server.requestTimeout = 10 * 60 * 1000;
  server.headersTimeout = 65 * 1000;
}

startServer().catch((err) => {
  console.error('Failed to start ORBIS SIGN server:', err);
  process.exit(1);
});
