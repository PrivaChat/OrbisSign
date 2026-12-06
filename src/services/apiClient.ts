import { auth } from '../lib/firebase';
import type {
  ParsedCertificateInspection,
  ParsedIpaInfo,
  ServerCapabilities,
  SignedArtifactResult,
  VaultCertificateStatus,
} from '../types/orbis';
import { UPLOAD_CHUNK_BYTES, formatBytes } from '../utils/certLogic';
import { extractIpaManifestEntriesFromBlob } from '../utils/ipaZipClient';

export class ApiClientError extends Error {
  code: string;
  status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface UploadProgressSnapshot {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  stageLabel?: string;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth?.currentUser;
  if (!user) {
    throw new ApiClientError('AUTH_REQUIRED', 'Please sign in with Google to continue.', 401);
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
  };
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  let data: unknown;

  if (res.status === 413 && (!text || !contentType.includes('application/json'))) {
    throw new ApiClientError(
      'FILE_TOO_LARGE',
      'Upload rejected with HTTP 413 (Payload Too Large). Use chunked streaming upload or a smaller file.',
      413,
    );
  }

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      const hint = contentType.includes('text/html')
        ? `Server returned an HTML error page (HTTP ${res.status || 500}).`
        : `Server returned a non-JSON response (HTTP ${res.status || 500}).`;
      throw new ApiClientError('INVALID_RESPONSE', hint, res.status || 500);
    }
  } else {
    data = {};
  }

  if (!res.ok) {
    const errObj = (data && typeof data === 'object' ? data : {}) as {
      code?: string;
      message?: string;
    };
    throw new ApiClientError(
      errObj.code || (res.status === 413 ? 'FILE_TOO_LARGE' : 'REQUEST_FAILED'),
      errObj.message || `Request failed with status ${res.status}.`,
      res.status,
    );
  }
  return data as T;
}

async function safeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiClientError('UPLOAD_CANCELLED', 'Upload cancelled.', 499);
    }
    throw new ApiClientError(
      'NETWORK_ERROR',
      'Unable to reach the server. Check your internet connection and retry.',
      0,
    );
  }
}

function uploadChunkWithXhr(params: {
  url: string;
  headers: Record<string, string>;
  chunk: Blob;
  offset: number;
  totalBytes: number;
  onChunkProgress: (loadedWithinChunk: number) => void;
  signal?: AbortSignal;
}): Promise<{ uploadId: string; receivedBytes: number; totalSizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', params.url);

    Object.entries(params.headers).forEach(([k, v]) => {
      xhr.setRequestHeader(k, v);
    });
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('x-chunk-offset', String(params.offset));

    const handleAbortSignal = () => {
      xhr.abort();
    };

    if (params.signal) {
      if (params.signal.aborted) {
        reject(new ApiClientError('UPLOAD_CANCELLED', 'Upload cancelled.', 499));
        return;
      }
      params.signal.addEventListener('abort', handleAbortSignal, { once: true });
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        params.onChunkProgress(event.loaded);
      }
    };

    xhr.onabort = () => {
      params.signal?.removeEventListener('abort', handleAbortSignal);
      reject(new ApiClientError('UPLOAD_CANCELLED', 'Upload cancelled.', 499));
    };

    xhr.onerror = () => {
      params.signal?.removeEventListener('abort', handleAbortSignal);
      reject(
        new ApiClientError(
          'NETWORK_ERROR',
          'Network error while streaming IPA upload chunk. Incomplete upload will be cleaned up.',
          0,
        ),
      );
    };

    xhr.onload = () => {
      params.signal?.removeEventListener('abort', handleAbortSignal);
      if (xhr.status === 413) {
        reject(
          new ApiClientError(
            'FILE_TOO_LARGE',
            `Upload chunk rejected (HTTP 413). Total file size (${formatBytes(params.totalBytes)}) or chunk exceeded limit.`,
            413,
          ),
        );
        return;
      }
      let parsed: Record<string, unknown> = {};
      try {
        parsed = xhr.responseText ? (JSON.parse(xhr.responseText) as Record<string, unknown>) : {};
      } catch {
        reject(
          new ApiClientError(
            'INVALID_RESPONSE',
            `Server returned non-JSON response (HTTP ${xhr.status}).`,
            xhr.status || 500,
          ),
        );
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(
          new ApiClientError(
            typeof parsed.code === 'string' ? parsed.code : 'CHUNK_UPLOAD_FAILED',
            typeof parsed.message === 'string'
              ? parsed.message
              : `Chunk upload failed with HTTP ${xhr.status}.`,
            xhr.status,
          ),
        );
        return;
      }
      resolve(parsed as { uploadId: string; receivedBytes: number; totalSizeBytes: number });
    };

    xhr.send(params.chunk);
  });
}

export async function cleanupChunkedUploadClient(uploadId: string): Promise<void> {
  if (!uploadId) return;
  try {
    const headers = await getAuthHeaders();
    await fetch(`/api/uploads/${encodeURIComponent(uploadId)}`, {
      method: 'DELETE',
      headers,
    });
  } catch {
    // Best-effort cleanup; server also sweeps stale uploads
  }
}

export async function uploadIpaInChunks(params: {
  file: File;
  chunkSizeBytes?: number;
  onProgress?: (progress: UploadProgressSnapshot) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const headers = await getAuthHeaders();
  const initRes = await safeFetch('/api/uploads/init', {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fileName: params.file.name,
      totalSizeBytes: params.file.size,
    }),
    signal: params.signal,
  });

  const initData = await parseJsonResponse<{
    uploadId: string;
    chunkSizeBytes: number;
    maxBytes: number;
  }>(initRes);

  const uploadId = initData.uploadId;
  const chunkSize = Math.min(
    params.chunkSizeBytes || initData.chunkSizeBytes || UPLOAD_CHUNK_BYTES,
    UPLOAD_CHUNK_BYTES,
  );
  const totalBytes = params.file.size;

  try {
    let offset = 0;
    while (offset < totalBytes) {
      if (params.signal?.aborted) {
        throw new ApiClientError('UPLOAD_CANCELLED', 'Upload cancelled.', 499);
      }
      const nextEnd = Math.min(offset + chunkSize, totalBytes);
      const chunk = params.file.slice(offset, nextEnd);

      const freshHeaders = await getAuthHeaders();
      await uploadChunkWithXhr({
        url: `/api/uploads/${encodeURIComponent(uploadId)}/chunk`,
        headers: freshHeaders,
        chunk,
        offset,
        totalBytes,
        signal: params.signal,
        onChunkProgress: (loadedWithinChunk) => {
          const loaded = Math.min(totalBytes, offset + loadedWithinChunk);
          params.onProgress?.({
            loadedBytes: loaded,
            totalBytes,
            percent: Math.round((loaded / totalBytes) * 100),
            stageLabel: `Uploading IPA (${formatBytes(loaded)} / ${formatBytes(totalBytes)})`,
          });
        },
      });

      offset = nextEnd;
      params.onProgress?.({
        loadedBytes: offset,
        totalBytes,
        percent: Math.round((offset / totalBytes) * 100),
        stageLabel: `Uploading IPA (${formatBytes(offset)} / ${formatBytes(totalBytes)})`,
      });
    }

    return uploadId;
  } catch (err) {
    await cleanupChunkedUploadClient(uploadId);
    throw err;
  }
}

export async function fetchServerCapabilities(): Promise<ServerCapabilities> {
  const res = await safeFetch('/api/capabilities');
  return parseJsonResponse<ServerCapabilities>(res);
}

export async function fetchVaultCertificateStatuses(): Promise<{
  persistentVaultConfigured: boolean;
  certificates: Record<string, VaultCertificateStatus>;
}> {
  const headers = await getAuthHeaders();
  const res = await safeFetch('/api/certificates/vault-status', {
    headers,
  });
  return parseJsonResponse(res);
}

export async function inspectCertificateFiles(params: {
  p12File: File;
  provisionFile?: File | null;
  password: string;
  validateRemote: boolean;
}): Promise<ParsedCertificateInspection> {
  const headers = await getAuthHeaders();
  const formData = new FormData();
  formData.append('p12', params.p12File);
  if (params.provisionFile) {
    formData.append('mobileprovision', params.provisionFile);
  }
  formData.append('password', params.password);
  formData.append('validateRemote', params.validateRemote ? 'true' : 'false');

  const res = await safeFetch('/api/certificates/inspect', {
    method: 'POST',
    headers,
    body: formData,
  });
  return parseJsonResponse<ParsedCertificateInspection>(res);
}

export async function storeEncryptedCertificateFiles(params: {
  certificateId: string;
  p12File: File;
  provisionFile?: File | null;
  password: string;
}): Promise<{ stored: boolean; passwordStored: boolean; persistentVaultConfigured: boolean }> {
  const headers = await getAuthHeaders();
  const formData = new FormData();
  formData.append('certificateId', params.certificateId);
  formData.append('p12', params.p12File);
  if (params.provisionFile) {
    formData.append('mobileprovision', params.provisionFile);
  }
  formData.append('password', params.password);

  const res = await safeFetch('/api/certificates/store', {
    method: 'POST',
    headers,
    body: formData,
  });
  return parseJsonResponse<{ stored: boolean; passwordStored: boolean; persistentVaultConfigured: boolean }>(res);
}

export async function revalidateStoredCertificate(params: {
  certificateId: string;
  password?: string;
  checkRemote?: boolean;
}): Promise<{
  status: ParsedCertificateInspection['status'];
  validationProvider: ParsedCertificateInspection['validationProvider'];
  validationMessage: string;
  expiresAt: string;
  teamId?: string;
  teamName?: string;
  commonName: string;
  serialNumber?: string;
  hasSavedCredential?: boolean;
  remoteValidation?: ParsedCertificateInspection['remoteValidation'];
}> {
  const headers = await getAuthHeaders();
  const formData = new FormData();
  if (params.password) {
    formData.append('password', params.password);
  }
  formData.append('checkRemote', params.checkRemote !== false ? 'true' : 'false');

  const res = await safeFetch(`/api/certificates/${encodeURIComponent(params.certificateId)}/validate`, {
    method: 'POST',
    headers,
    body: formData,
  });
  return parseJsonResponse(res);
}

export async function deleteVaultCertificate(certificateId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await safeFetch(`/api/certificates/${encodeURIComponent(certificateId)}`, {
    method: 'DELETE',
    headers,
  });
  await parseJsonResponse<{ deleted: boolean }>(res);
}

export async function inspectIpaArchive(params: {
  ipaFile: File;
  chunkSizeBytes?: number;
  onProgress?: (progress: UploadProgressSnapshot) => void;
  signal?: AbortSignal;
}): Promise<ParsedIpaInfo & { preUploadedId?: string }> {
  const { ipaFile, onProgress, signal } = params;

  onProgress?.({
    loadedBytes: 0,
    totalBytes: ipaFile.size,
    percent: 15,
    stageLabel: 'Reading IPA ZIP Central Directory...',
  });

  const sliced = await extractIpaManifestEntriesFromBlob(ipaFile);

  if (sliced.supported && sliced.bundles.length === 0) {
    throw new ApiClientError(
      'INVALID_IPA',
      'Could not find Payload/*.app/Info.plist inside this IPA package.',
      400,
    );
  }

  if (sliced.supported && sliced.bundles.length > 0) {
    onProgress?.({
      loadedBytes: ipaFile.size,
      totalBytes: ipaFile.size,
      percent: 65,
      stageLabel: 'Extracting Info.plist metadata...',
    });

    const headers = await getAuthHeaders();
    const formData = new FormData();
    formData.append('fileName', ipaFile.name);
    formData.append('fileSizeBytes', String(ipaFile.size));
    formData.append('hasProvisioningProfileInside', sliced.hasProvisioningProfileInside ? 'true' : 'false');
    formData.append(
      'appBundlePaths',
      JSON.stringify(sliced.bundles.map((b) => b.appBundlePath)),
    );

    sliced.bundles.forEach((entry, idx) => {
      const copy = new Uint8Array(entry.plistBytes.byteLength);
      copy.set(entry.plistBytes);
      formData.append('plist', new Blob([copy], { type: 'application/octet-stream' }), `Info-${idx}.plist`);
    });

    const res = await safeFetch('/api/ipa/inspect-manifest', {
      method: 'POST',
      headers,
      body: formData,
      signal,
    });
    const parsed = await parseJsonResponse<ParsedIpaInfo>(res);
    onProgress?.({
      loadedBytes: ipaFile.size,
      totalBytes: ipaFile.size,
      percent: 100,
      stageLabel: 'Metadata extracted',
    });
    return parsed;
  }

  // Fallback for ZIP64 / non-deflate archives: stream in 4 MB raw binary chunks and keep uploadId for signing
  const uploadId = await uploadIpaInChunks({
    file: ipaFile,
    chunkSizeBytes: params.chunkSizeBytes,
    onProgress,
    signal,
  });

  try {
    const headers = await getAuthHeaders();
    const res = await safeFetch('/api/ipa/inspect-uploaded', {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ uploadId, keepForSigning: true }),
      signal,
    });
    const parsed = await parseJsonResponse<ParsedIpaInfo & { uploadId?: string }>(res);
    return {
      ...parsed,
      preUploadedId: parsed.uploadId,
    };
  } catch (err) {
    await cleanupChunkedUploadClient(uploadId);
    throw err;
  }
}

export async function submitIpaSignRequest(params: {
  ipaFile: File;
  preUploadedId?: string;
  certificateId: string;
  profileCertificateId?: string;
  password?: string;
  bundleId: string;
  displayName: string;
  version: string;
  chunkSizeBytes?: number;
  onUploadProgress?: (progress: UploadProgressSnapshot) => void;
  signal?: AbortSignal;
}): Promise<SignedArtifactResult> {
  let uploadId = params.preUploadedId || '';
  if (!uploadId) {
    uploadId = await uploadIpaInChunks({
      file: params.ipaFile,
      chunkSizeBytes: params.chunkSizeBytes,
      onProgress: params.onUploadProgress,
      signal: params.signal,
    });
  }

  const headers = await getAuthHeaders();
  const res = await safeFetch('/api/sign/from-upload', {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      uploadId,
      certificateId: params.certificateId,
      profileCertificateId: params.profileCertificateId,
      password: params.password || undefined,
      bundleId: params.bundleId,
      displayName: params.displayName,
      version: params.version,
    }),
    signal: params.signal,
  });
  return parseJsonResponse<SignedArtifactResult>(res);
}

export async function fetchArtifactOtaLink(artifactId: string): Promise<{
  artifactId: string;
  fileName: string;
  signedSizeBytes: number;
  bundleId?: string;
  displayName?: string;
  version?: string;
  downloadUrl: string;
  manifestUrl: string;
  otaInstallUrl: string;
}> {
  const headers = await getAuthHeaders();
  const res = await safeFetch(`/api/sign/ota-link/${encodeURIComponent(artifactId)}`, {
    headers,
  });
  return parseJsonResponse(res);
}

export async function downloadSignedIpaArtifact(artifactId: string, fallbackName: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await safeFetch(`/api/sign/download/${encodeURIComponent(artifactId)}`, {
    headers,
  });
  if (!res.ok) {
    await parseJsonResponse(res);
    return;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackName.endsWith('.ipa') ? fallbackName : `${fallbackName}.ipa`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function wipeServerCertificatesAndHistory(): Promise<{
  wiped: boolean;
  deletedVaultFiles: number;
  deletedArtifacts: number;
}> {
  const headers = await getAuthHeaders();
  const res = await safeFetch('/api/account/wipe', {
    method: 'POST',
    headers,
  });
  return parseJsonResponse<{
    wiped: boolean;
    deletedVaultFiles: number;
    deletedArtifacts: number;
  }>(res);
}

export async function deleteServerAccount(): Promise<{
  ok: boolean;
  uid: string;
  serverStorageDeleted: boolean;
  requiresClientCleanup: boolean;
}> {
  const headers = await getAuthHeaders();
  const res = await safeFetch('/api/account/delete', {
    method: 'POST',
    headers,
  });
  return parseJsonResponse<{
    ok: boolean;
    uid: string;
    serverStorageDeleted: boolean;
    requiresClientCleanup: boolean;
  }>(res);
}
