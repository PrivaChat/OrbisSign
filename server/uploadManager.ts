import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const UPLOADS_ROOT = path.resolve(process.cwd(), '.orbis-uploads');
const STALE_UPLOAD_TTL_MS = 30 * 60 * 1000; // 30 minutes

export class UploadStreamError extends Error {
  code: string;
  status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface ChunkedUploadMeta {
  uploadId: string;
  uid: string;
  fileName: string;
  totalSizeBytes: number;
  receivedBytes: number;
  createdAtMs: number;
  updatedAtMs: number;
}

function assertSafeId(value: string, label: string): void {
  if (!SAFE_ID_REGEX.test(value)) {
    throw new UploadStreamError('INVALID_ID', 400, `Invalid ${label} identifier.`);
  }
}

function resolveConfinedPath(baseDir: string, ...segments: string[]): string {
  const resolved = path.resolve(baseDir, ...segments);
  const normalizedBase = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  if (!resolved.startsWith(normalizedBase)) {
    throw new UploadStreamError('PATH_VIOLATION', 400, 'Invalid upload path.');
  }
  return resolved;
}

export function sweepStaleUploads(nowMs: number = Date.now()): number {
  if (!fs.existsSync(UPLOADS_ROOT)) return 0;
  let removed = 0;

  for (const uidEntry of fs.readdirSync(UPLOADS_ROOT)) {
    if (!SAFE_ID_REGEX.test(uidEntry)) continue;
    const userDir = resolveConfinedPath(UPLOADS_ROOT, uidEntry);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(userDir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;

    for (const uploadId of fs.readdirSync(userDir)) {
      if (!SAFE_ID_REGEX.test(uploadId)) continue;
      const uploadDir = resolveConfinedPath(userDir, uploadId);
      const metaPath = resolveConfinedPath(uploadDir, 'meta.json');
      try {
        let updatedAtMs = fs.statSync(uploadDir).mtimeMs;
        if (fs.existsSync(metaPath)) {
          const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<ChunkedUploadMeta>;
          if (typeof meta.updatedAtMs === 'number') {
            updatedAtMs = meta.updatedAtMs;
          }
        }
        if (nowMs - updatedAtMs > STALE_UPLOAD_TTL_MS) {
          fs.rmSync(uploadDir, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // Ignore individual cleanup failures
      }
    }
  }

  return removed;
}

export function initChunkedUpload(params: {
  uid: string;
  fileName: string;
  totalSizeBytes: number;
  maxAllowedBytes: number;
}): ChunkedUploadMeta {
  assertSafeId(params.uid, 'user');
  sweepStaleUploads();

  const cleanName = path.basename(params.fileName || 'package.ipa').replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleanName.toLowerCase().endsWith('.ipa')) {
    throw new UploadStreamError('INVALID_IPA', 400, 'Uploaded file must have an .ipa extension.');
  }
  if (!Number.isFinite(params.totalSizeBytes) || params.totalSizeBytes <= 0) {
    throw new UploadStreamError('INVALID_FILE_SIZE', 400, 'Upload file size must be greater than 0 bytes.');
  }
  if (params.totalSizeBytes > params.maxAllowedBytes) {
    const maxMb = Math.round(params.maxAllowedBytes / (1024 * 1024));
    throw new UploadStreamError(
      'FILE_TOO_LARGE',
      413,
      `IPA file size exceeds the configured maximum limit of ${maxMb} MB.`,
    );
  }

  const uploadId = crypto.randomUUID();
  const uploadDir = resolveConfinedPath(UPLOADS_ROOT, params.uid, uploadId);
  fs.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });

  const nowMs = Date.now();
  const meta: ChunkedUploadMeta = {
    uploadId,
    uid: params.uid,
    fileName: cleanName,
    totalSizeBytes: Math.floor(params.totalSizeBytes),
    receivedBytes: 0,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };

  const partPath = resolveConfinedPath(uploadDir, 'payload.ipa');
  const metaPath = resolveConfinedPath(uploadDir, 'meta.json');
  fs.writeFileSync(partPath, Buffer.alloc(0), { mode: 0o600 });
  fs.writeFileSync(metaPath, JSON.stringify(meta), { mode: 0o600 });

  return meta;
}

export function writeChunkedUploadPart(params: {
  uid: string;
  uploadId: string;
  offset: number;
  chunkBuffer: Buffer;
  maxAllowedBytes: number;
}): ChunkedUploadMeta {
  assertSafeId(params.uid, 'user');
  assertSafeId(params.uploadId, 'upload');

  const uploadDir = resolveConfinedPath(UPLOADS_ROOT, params.uid, params.uploadId);
  const metaPath = resolveConfinedPath(uploadDir, 'meta.json');
  const partPath = resolveConfinedPath(uploadDir, 'payload.ipa');

  if (!fs.existsSync(metaPath) || !fs.existsSync(partPath)) {
    throw new UploadStreamError(
      'UPLOAD_NOT_FOUND',
      404,
      'Upload session not found or already cleaned up. Please retry the upload.',
    );
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ChunkedUploadMeta;
  if (meta.uid !== params.uid) {
    throw new UploadStreamError('FORBIDDEN', 403, 'Upload session belongs to a different account.');
  }

  if (!Number.isInteger(params.offset) || params.offset < 0) {
    throw new UploadStreamError('INVALID_OFFSET', 400, 'Chunk offset must be a non-negative integer.');
  }

  const chunkEnd = params.offset + params.chunkBuffer.length;
  if (chunkEnd > meta.totalSizeBytes || chunkEnd > params.maxAllowedBytes) {
    cleanupChunkedUpload(params.uid, params.uploadId);
    throw new UploadStreamError(
      'FILE_TOO_LARGE',
      413,
      'Uploaded binary stream exceeded the declared file size or server limit. Incomplete upload cleaned up.',
    );
  }

  const fd = fs.openSync(partPath, 'r+');
  try {
    fs.writeSync(fd, params.chunkBuffer, 0, params.chunkBuffer.length, params.offset);
  } finally {
    fs.closeSync(fd);
  }

  meta.receivedBytes = Math.max(meta.receivedBytes, chunkEnd);
  meta.updatedAtMs = Date.now();
  fs.writeFileSync(metaPath, JSON.stringify(meta), { mode: 0o600 });

  return meta;
}

export function finalizeChunkedUpload(
  uid: string,
  uploadId: string,
): { filePath: string; fileName: string; fileSizeBytes: number } {
  assertSafeId(uid, 'user');
  assertSafeId(uploadId, 'upload');

  const uploadDir = resolveConfinedPath(UPLOADS_ROOT, uid, uploadId);
  const metaPath = resolveConfinedPath(uploadDir, 'meta.json');
  const partPath = resolveConfinedPath(uploadDir, 'payload.ipa');

  if (!fs.existsSync(metaPath) || !fs.existsSync(partPath)) {
    throw new UploadStreamError(
      'UPLOAD_NOT_FOUND',
      404,
      'Upload session was not found on the server. Please re-select the .ipa file.',
    );
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ChunkedUploadMeta;
  if (meta.uid !== uid) {
    throw new UploadStreamError('FORBIDDEN', 403, 'Upload session belongs to a different account.');
  }

  const actualSize = fs.statSync(partPath).size;
  if (actualSize !== meta.totalSizeBytes || meta.receivedBytes < meta.totalSizeBytes) {
    cleanupChunkedUpload(uid, uploadId);
    throw new UploadStreamError(
      'INCOMPLETE_UPLOAD',
      400,
      `IPA upload was incomplete (${actualSize} of ${meta.totalSizeBytes} bytes received). Incomplete upload was removed; please try again.`,
    );
  }

  return {
    filePath: partPath,
    fileName: meta.fileName,
    fileSizeBytes: actualSize,
  };
}

export function cleanupChunkedUpload(uid: string, uploadId: string): boolean {
  assertSafeId(uid, 'user');
  assertSafeId(uploadId, 'upload');

  const uploadDir = resolveConfinedPath(UPLOADS_ROOT, uid, uploadId);
  if (fs.existsSync(uploadDir)) {
    fs.rmSync(uploadDir, { recursive: true, force: true });
    return true;
  }
  return false;
}
