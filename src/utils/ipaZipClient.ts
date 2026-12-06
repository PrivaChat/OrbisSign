export interface ExtractedIpaPlistEntry {
  appBundlePath: string;
  plistBytes: Uint8Array;
}

export interface ClientIpaSliceResult {
  supported: boolean;
  reason?: string;
  bundles: ExtractedIpaPlistEntry[];
  hasProvisioningProfileInside: boolean;
}

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_EOCD_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;

function readUint16LE(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readUint32LE(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new Error('DecompressionStream is unavailable in this environment.');
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/**
 * Extracts only Payload/*.app/Info.plist entries from a ZIP/IPA Blob using random-access slicing.
 * Avoids reading multi-hundred-MB IPA files into memory or hitting HTTP 413 payload limits.
 */
export async function extractIpaManifestEntriesFromBlob(
  blob: Blob,
): Promise<ClientIpaSliceResult> {
  if (blob.size < 22) {
    return {
      supported: true,
      bundles: [],
      hasProvisioningProfileInside: false,
    };
  }

  // ZIP End of Central Directory (EOCD) is at most 65,535 comment bytes + 22 fixed bytes from EOF
  const tailSize = Math.min(blob.size, 65557);
  const tailStart = blob.size - tailSize;
  const tailBuf = new Uint8Array(await blob.slice(tailStart, blob.size).arrayBuffer());
  const tailView = new DataView(tailBuf.buffer, tailBuf.byteOffset, tailBuf.byteLength);

  let eocdOffsetInTail = -1;
  for (let i = tailBuf.length - 22; i >= 0; i -= 1) {
    if (readUint32LE(tailView, i) === EOCD_SIGNATURE) {
      const commentLen = readUint16LE(tailView, i + 20);
      if (i + 22 + commentLen === tailBuf.length) {
        eocdOffsetInTail = i;
        break;
      }
    }
  }

  if (eocdOffsetInTail === -1) {
    return {
      supported: false,
      reason: 'Could not locate ZIP End of Central Directory cleanly.',
      bundles: [],
      hasProvisioningProfileInside: false,
    };
  }

  // Detect ZIP64 locator immediately preceding EOCD
  if (
    eocdOffsetInTail >= 20 &&
    readUint32LE(tailView, eocdOffsetInTail - 20) === ZIP64_EOCD_LOCATOR_SIGNATURE
  ) {
    return {
      supported: false,
      reason: 'ZIP64 central directory requires streaming server fallback.',
      bundles: [],
      hasProvisioningProfileInside: false,
    };
  }

  const centralDirSize = readUint32LE(tailView, eocdOffsetInTail + 12);
  const centralDirOffset = readUint32LE(tailView, eocdOffsetInTail + 16);

  if (
    centralDirSize === 0xffffffff ||
    centralDirOffset === 0xffffffff ||
    centralDirOffset + centralDirSize > blob.size
  ) {
    return {
      supported: false,
      reason: 'Archive offsets exceed 32-bit ZIP bounds; falling back to streaming upload.',
      bundles: [],
      hasProvisioningProfileInside: false,
    };
  }

  // Cap single Central Directory read at 16 MB
  if (centralDirSize > 16 * 1024 * 1024) {
    return {
      supported: false,
      reason: 'Central Directory exceeds client inspection buffer; falling back to streaming upload.',
      bundles: [],
      hasProvisioningProfileInside: false,
    };
  }

  const cdBytes = new Uint8Array(
    await blob.slice(centralDirOffset, centralDirOffset + centralDirSize).arrayBuffer(),
  );
  const cdView = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength);

  const candidatePlists: Array<{
    appBundlePath: string;
    compressionMethod: number;
    compressedSize: number;
    localHeaderOffset: number;
  }> = [];
  let hasProvisioningProfileInside = false;

  let cursor = 0;
  while (cursor + 46 <= cdBytes.length) {
    if (readUint32LE(cdView, cursor) !== CENTRAL_DIR_SIGNATURE) {
      return {
        supported: false,
        reason: 'Unexpected ZIP Central Directory signature.',
        bundles: [],
        hasProvisioningProfileInside: false,
      };
    }

    const compressionMethod = readUint16LE(cdView, cursor + 10);
    const compressedSize = readUint32LE(cdView, cursor + 20);
    const fileNameLen = readUint16LE(cdView, cursor + 28);
    const extraLen = readUint16LE(cdView, cursor + 30);
    const commentLen = readUint16LE(cdView, cursor + 32);
    const localHeaderOffset = readUint32LE(cdView, cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd > cdBytes.length) break;

    const entryName = decodeUtf8(cdBytes.subarray(nameStart, nameEnd)).replace(/\\/g, '/');

    if (/^Payload\/[^/]+\.app\/embedded\.mobileprovision$/i.test(entryName)) {
      hasProvisioningProfileInside = true;
    }

    const plistMatch = /^Payload\/([^/]+\.app)\/Info\.plist$/i.exec(entryName);
    if (plistMatch) {
      if (compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
        return {
          supported: false,
          reason: 'ZIP64 entry requires server streaming inspection.',
          bundles: [],
          hasProvisioningProfileInside: false,
        };
      }
      candidatePlists.push({
        appBundlePath: `Payload/${plistMatch[1]}`,
        compressionMethod,
        compressedSize,
        localHeaderOffset,
      });
    }

    cursor = nameEnd + extraLen + commentLen;
  }

  const bundles: ExtractedIpaPlistEntry[] = [];
  for (const item of candidatePlists) {
    // Reject absurdly huge Info.plist (> 8 MB)
    if (item.compressedSize > 8 * 1024 * 1024) {
      continue;
    }
    const headerSlice = new Uint8Array(
      await blob.slice(item.localHeaderOffset, item.localHeaderOffset + 30).arrayBuffer(),
    );
    if (headerSlice.length < 30) continue;
    const hView = new DataView(headerSlice.buffer, headerSlice.byteOffset, headerSlice.byteLength);
    if (readUint32LE(hView, 0) !== LOCAL_FILE_SIGNATURE) continue;

    const localNameLen = readUint16LE(hView, 26);
    const localExtraLen = readUint16LE(hView, 28);
    const dataStart = item.localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + item.compressedSize;
    if (dataEnd > blob.size) continue;

    const compressedBytes = new Uint8Array(await blob.slice(dataStart, dataEnd).arrayBuffer());

    let plistBytes: Uint8Array;
    if (item.compressionMethod === 0) {
      plistBytes = compressedBytes;
    } else if (item.compressionMethod === 8) {
      try {
        plistBytes = await inflateRawBytes(compressedBytes);
      } catch {
        return {
          supported: false,
          reason: 'Deflate stream fallback triggered.',
          bundles: [],
          hasProvisioningProfileInside,
        };
      }
    } else {
      return {
        supported: false,
        reason: `Unsupported ZIP compression method (${item.compressionMethod}); using streaming server fallback.`,
        bundles: [],
        hasProvisioningProfileInside,
      };
    }

    bundles.push({
      appBundlePath: item.appBundlePath,
      plistBytes,
    });
  }

  return {
    supported: true,
    bundles,
    hasProvisioningProfileInside,
  };
}
