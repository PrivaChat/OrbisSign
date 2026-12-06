import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import forge from 'node-forge';
import AdmZip from 'adm-zip';
import {
  CertificateParseError,
  inspectIpaFile,
  parseMobileProvisionBuffer,
  parseP12Buffer,
} from './appleParser';
import {
  cleanupChunkedUpload,
  finalizeChunkedUpload,
  initChunkedUpload,
  UploadStreamError,
  writeChunkedUploadPart,
} from './uploadManager';
import {
  decryptVaultBundle,
  deleteEncryptedCertificate,
  encryptVaultBundle,
  getVaultCertificateStatus,
  loadEncryptedCertificateDetailed,
  loadSignedArtifact,
  saveEncryptedCertificate,
  saveSignedArtifactFromFile,
  verifySignedArtifactOtaAccess,
  wipeUserServerStorage,
} from './vault';

function createTestP12Buffer(password: string, cn = 'Apple Development: Orbis Tester (TEAM999888)'): Buffer {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01AB23CD';
  cert.validity.notBefore = new Date(Date.now() - 24 * 60 * 60 * 1000);
  cert.validity.notAfter = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);

  const attrs = [
    { shortName: 'CN', value: cn },
    { shortName: 'OU', value: 'TEAM999888' },
    { shortName: 'O', value: 'Orbis Studio' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());

  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, {
    algorithm: '3des',
  });
  const der = forge.asn1.toDer(p12Asn1).getBytes();
  return Buffer.from(der, 'binary');
}

function createTestMobileProvisionBuffer(): Buffer {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>AppIDName</key>
  <string>Orbis Wildcard Dev</string>
  <key>Entitlements</key>
  <dict>
    <key>application-identifier</key>
    <string>TEAM999888.com.orbis.*</string>
    <key>com.apple.developer.team-identifier</key>
    <string>TEAM999888</string>
  </dict>
  <key>ExpirationDate</key>
  <date>2027-06-01T00:00:00Z</date>
  <key>Name</key>
  <string>Orbis Dev Profile</string>
  <key>ProvisionedDevices</key>
  <array>
    <string>00008110-0011223344556677</string>
  </array>
  <key>TeamIdentifier</key>
  <array>
    <string>TEAM999888</string>
  </array>
  <key>TeamName</key>
  <string>Orbis Studio</string>
  <key>UUID</key>
  <string>11112222-3333-4444-5555-666677778888</string>
</dict>
</plist>`;
  return Buffer.concat([Buffer.from([0x30, 0x82, 0x01, 0x00]), Buffer.from(xml, 'utf8'), Buffer.from([0x00, 0x00])]);
}

test('parseP12Buffer extracts certificate fields with correct password and rejects wrong password', () => {
  const p12Buf = createTestP12Buffer('orbis-pass-123');
  const parsed = parseP12Buffer(p12Buf, 'orbis-pass-123');

  assert.equal(parsed.commonName, 'Apple Development: Orbis Tester (TEAM999888)');
  assert.equal(parsed.teamId, 'TEAM999888');
  assert.equal(parsed.teamName, 'Orbis Studio');
  assert.equal(parsed.hasPrivateKey, true);
  assert.equal(parsed.status, 'valid');

  assert.throws(
    () => parseP12Buffer(p12Buf, 'wrong-password'),
    (err: unknown) => err instanceof CertificateParseError && err.code === 'INVALID_P12_PASSWORD',
  );
});

test('parseMobileProvisionBuffer parses embedded XML plist from CMS envelope', () => {
  const provBuf = createTestMobileProvisionBuffer();
  const parsed = parseMobileProvisionBuffer(provBuf);

  assert.equal(parsed.name, 'Orbis Dev Profile');
  assert.equal(parsed.teamId, 'TEAM999888');
  assert.equal(parsed.bundleIdPattern, 'TEAM999888.com.orbis.*');
  assert.equal(parsed.provisionedDeviceCount, 1);
  assert.equal(parsed.uuid, '11112222-3333-4444-5555-666677778888');
});

test('inspectIpaFile extracts full Info.plist metadata, CFBundleName fallback, and device info without inventing missing fields', () => {
  const zip = new AdmZip();
  const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>com.orbis.sampleapp</string>
  <key>CFBundleName</key>
  <string>OrbisFallbackName</string>
  <key>CFBundleShortVersionString</key>
  <string>2.4.1</string>
  <key>CFBundleVersion</key>
  <string>410</string>
  <key>MinimumOSVersion</key>
  <string>16.0</string>
  <key>UIDeviceFamily</key>
  <array>
    <integer>1</integer>
    <integer>2</integer>
  </array>
  <key>UIRequiredDeviceCapabilities</key>
  <array>
    <string>arm64</string>
  </array>
  <key>CFBundleSupportedPlatforms</key>
  <array>
    <string>iPhoneOS</string>
  </array>
</dict>
</plist>`;
  zip.addFile('Payload/OrbisSample.app/Info.plist', Buffer.from(infoPlist, 'utf8'));

  const inspected = inspectIpaFile(zip.toBuffer(), 'DifferentFileName.ipa', 1024);
  assert.equal(inspected.bundleId, 'com.orbis.sampleapp');
  assert.equal(inspected.displayName, 'OrbisFallbackName');
  assert.equal(inspected.appName, 'OrbisFallbackName');
  assert.equal(inspected.version, '2.4.1');
  assert.equal(inspected.buildVersion, '410');
  assert.equal(inspected.minOsVersion, '16.0');
  assert.deepEqual(inspected.supportedDevices, ['iPhone', 'iPad']);
  assert.deepEqual(inspected.requiredDeviceCapabilities, ['arm64']);
  assert.deepEqual(inspected.supportedPlatforms, ['iPhoneOS']);
});

test('inspectIpaFile handles multiple .app bundles, leaves missing version undefined, and rejects invalid IPAs', () => {
  const multiZip = new AdmZip();
  multiZip.addFile(
    'Payload/Alpha.app/Info.plist',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.orbis.alpha</string>
  <key>CFBundleDisplayName</key><string>Alpha App</string>
</dict></plist>`,
      'utf8',
    ),
  );
  multiZip.addFile(
    'Payload/Beta.app/Info.plist',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.orbis.beta</string>
  <key>CFBundleDisplayName</key><string>Beta App</string>
  <key>CFBundleShortVersionString</key><string>3.0.0</string>
</dict></plist>`,
      'utf8',
    ),
  );
  // Nested extension .app should NOT be treated as top-level app bundle
  multiZip.addFile(
    'Payload/Alpha.app/PlugIns/Widget.app/Info.plist',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.orbis.alpha.widget</string>
</dict></plist>`,
      'utf8',
    ),
  );

  const multi = inspectIpaFile(multiZip.toBuffer(), 'Multi.ipa', 2048);
  assert.equal(multi.detectedBundles?.length, 2);
  assert.equal(multi.version, undefined); // Never invents '1.0.0'

  // Corrupt ZIP rejected
  assert.throws(
    () => inspectIpaFile(Buffer.from('not-a-zip-archive'), 'corrupt.ipa', 18),
    (err: unknown) => err instanceof CertificateParseError && err.code === 'INVALID_IPA',
  );

  // Missing CFBundleIdentifier rejected
  const missingBundleZip = new AdmZip();
  missingBundleZip.addFile(
    'Payload/Broken.app/Info.plist',
    Buffer.from(`<plist version="1.0"><dict><key>CFBundleName</key><string>Broken</string></dict></plist>`, 'utf8'),
  );
  assert.throws(
    () => inspectIpaFile(missingBundleZip.toBuffer(), 'Broken.ipa', 500),
    (err: unknown) => err instanceof CertificateParseError && err.code === 'INVALID_IPA',
  );
});

test('encryptVaultBundle and persistent credential binding support multiple certificates, UID isolation, and secure deletion', () => {
  const uid = `test_uid_${crypto.randomUUID().replace(/-/g, '')}`;
  const certA = 'cert_alpha_1';
  const certB = 'cert_beta_2';

  try {
    const p12A = createTestP12Buffer('pass-alpha-111', 'Cert Alpha');
    const p12B = createTestP12Buffer('pass-beta-222', 'Cert Beta');
    const prov = createTestMobileProvisionBuffer();

    saveEncryptedCertificate(uid, certA, p12A, prov, 'pass-alpha-111');
    saveEncryptedCertificate(uid, certB, p12B, undefined, 'pass-beta-222');

    const loadedA = loadEncryptedCertificateDetailed(uid, certA);
    assert.equal(loadedA.status, 'ok');
    if (loadedA.status === 'ok') {
      assert.equal(loadedA.hasPassword, true);
      assert.equal(loadedA.password, 'pass-alpha-111');
      assert.equal(parseP12Buffer(loadedA.p12Buffer, loadedA.password!).commonName, 'Cert Alpha');
    }

    const loadedB = loadEncryptedCertificateDetailed(uid, certB);
    assert.equal(loadedB.status, 'ok');
    if (loadedB.status === 'ok') {
      assert.equal(loadedB.password, 'pass-beta-222');
      assert.equal(parseP12Buffer(loadedB.p12Buffer, loadedB.password!).commonName, 'Cert Beta');
    }

    // AAD binding rejects decrypting under a different UID
    const env = encryptVaultBundle(
      {
        ownerUid: uid,
        certificateId: certA,
        p12Base64: p12A.toString('base64'),
        p12Password: 'pass-alpha-111',
        storedAt: new Date().toISOString(),
      },
      { uid, certificateId: certA },
    );
    assert.throws(() => decryptVaultBundle(env, { uid: 'other_uid', certificateId: certA }));

    // Deleting certificate securely deletes credentials
    assert.equal(deleteEncryptedCertificate(uid, certA), true);
    assert.equal(getVaultCertificateStatus(uid, certA).vaultStored, false);
    assert.equal(getVaultCertificateStatus(uid, certB).passwordStored, true);
  } finally {
    wipeUserServerStorage(uid);
  }
});

test('chunked streaming upload handles 50 MB files without HTTP 413, enforces limits, and cleans up incomplete uploads', () => {
  const uid = `upload_uid_${crypto.randomUUID().replace(/-/g, '')}`;
  const fiftyMb = 50 * 1024 * 1024;
  const maxAllowed = 100 * 1024 * 1024;

  try {
    // Reject file exceeding limit immediately
    assert.throws(
      () =>
        initChunkedUpload({
          uid,
          fileName: 'giant.ipa',
          totalSizeBytes: 600 * 1024 * 1024,
          maxAllowedBytes: maxAllowed,
        }),
      (err: unknown) => err instanceof UploadStreamError && err.status === 413,
    );

    // Stream 50 MB in 4 MB raw chunks
    const meta = initChunkedUpload({
      uid,
      fileName: 'LargeApp.ipa',
      totalSizeBytes: fiftyMb,
      maxAllowedBytes: maxAllowed,
    });
    const chunkBuf = Buffer.alloc(4 * 1024 * 1024, 0x41);
    let offset = 0;
    while (offset < fiftyMb) {
      const sliceLen = Math.min(chunkBuf.length, fiftyMb - offset);
      writeChunkedUploadPart({
        uid,
        uploadId: meta.uploadId,
        offset,
        chunkBuffer: chunkBuf.subarray(0, sliceLen),
        maxAllowedBytes: maxAllowed,
      });
      offset += sliceLen;
    }

    const finalized = finalizeChunkedUpload(uid, meta.uploadId);
    assert.equal(finalized.fileSizeBytes, fiftyMb);
    assert.equal(fs.existsSync(finalized.filePath), true);
    assert.equal(cleanupChunkedUpload(uid, meta.uploadId), true);
    assert.equal(fs.existsSync(finalized.filePath), false);

    // Incomplete upload must fail finalization and clean up partial file
    const partial = initChunkedUpload({
      uid,
      fileName: 'Aborted.ipa',
      totalSizeBytes: 1024 * 1024,
      maxAllowedBytes: maxAllowed,
    });
    writeChunkedUploadPart({
      uid,
      uploadId: partial.uploadId,
      offset: 0,
      chunkBuffer: Buffer.alloc(1024, 0x01),
      maxAllowedBytes: maxAllowed,
    });
    assert.throws(
      () => finalizeChunkedUpload(uid, partial.uploadId),
      (err: unknown) => err instanceof UploadStreamError && err.code === 'INCOMPLETE_UPLOAD',
    );
  } finally {
    wipeUserServerStorage(uid);
  }
});

function createCaSignedP12Buffer(password: string): Buffer {
  const caKeys = forge.pki.rsa.generateKeyPair(2048);
  const caCert = forge.pki.createCertificate();
  caCert.publicKey = caKeys.publicKey;
  caCert.serialNumber = '01';
  caCert.validity.notBefore = new Date(Date.now() - 24 * 60 * 60 * 1000);
  caCert.validity.notAfter = new Date(Date.now() + 3650 * 24 * 60 * 60 * 1000);
  const caAttrs = [
    { shortName: 'CN', value: 'Orbis Test WWDR CA' },
    { shortName: 'O', value: 'Orbis Studio' },
  ];
  caCert.setSubject(caAttrs);
  caCert.setIssuer(caAttrs);
  caCert.setExtensions([{ name: 'basicConstraints', cA: true }]);
  caCert.sign(caKeys.privateKey, forge.md.sha256.create());

  const leafKeys = forge.pki.rsa.generateKeyPair(2048);
  const leafCert = forge.pki.createCertificate();
  leafCert.publicKey = leafKeys.publicKey;
  leafCert.serialNumber = '02';
  leafCert.validity.notBefore = new Date(Date.now() - 24 * 60 * 60 * 1000);
  leafCert.validity.notAfter = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  leafCert.setSubject([
    { shortName: 'CN', value: 'Apple Development: Orbis Tester (TEAM999888)' },
    { shortName: 'OU', value: 'TEAM999888' },
    { shortName: 'O', value: 'Orbis Studio' },
  ]);
  leafCert.setIssuer(caAttrs);
  leafCert.sign(caKeys.privateKey, forge.md.sha256.create());

  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(leafKeys.privateKey, [leafCert, caCert], password, {
    algorithm: '3des',
  });
  const der = forge.asn1.toDer(p12Asn1).getBytes();
  return Buffer.from(der, 'binary');
}

function createMinimalArm64MachO(): Buffer {
  // Minimal 64-bit arm64 Mach-O with __TEXT (1 __text section at offset 4096, leaving load command room) + __LINKEDIT
  const totalSize = 16384;
  const buf = Buffer.alloc(totalSize, 0);
  const cmdSizeText = 72 + 80; // segment_command_64 + 1 section_64
  const cmdSizeLink = 72;
  const sizeofcmds = cmdSizeText + cmdSizeLink;

  // mach_header_64 (32 bytes)
  buf.writeUInt32LE(0xfeedfacf, 0); // MH_MAGIC_64
  buf.writeUInt32LE(0x0100000c, 4); // CPU_TYPE_ARM64
  buf.writeUInt32LE(0, 8); // CPU_SUBTYPE_ARM64_ALL
  buf.writeUInt32LE(2, 12); // MH_EXECUTE
  buf.writeUInt32LE(2, 16); // ncmds = 2
  buf.writeUInt32LE(sizeofcmds, 20);
  buf.writeUInt32LE(0x00200001, 24); // flags
  buf.writeUInt32LE(0, 28); // reserved

  // LC_SEGMENT_64 __TEXT (72 bytes at offset 32)
  let off = 32;
  buf.writeUInt32LE(0x19, off); // LC_SEGMENT_64
  buf.writeUInt32LE(cmdSizeText, off + 4);
  buf.write('__TEXT', off + 8, 'ascii');
  buf.writeBigUInt64LE(0x100000000n, off + 24); // vmaddr
  buf.writeBigUInt64LE(8192n, off + 32); // vmsize
  buf.writeBigUInt64LE(0n, off + 40); // fileoff
  buf.writeBigUInt64LE(8192n, off + 48); // filesize
  buf.writeUInt32LE(5, off + 56); // maxprot r-x
  buf.writeUInt32LE(5, off + 60); // initprot r-x
  buf.writeUInt32LE(1, off + 64); // nsects = 1

  // section_64 __text (80 bytes at offset 104) -> starts at file offset 4096 so bytes 256..4096 are free for LC_CODE_SIGNATURE
  const secOff = off + 72;
  buf.write('__text', secOff, 'ascii');
  buf.write('__TEXT', secOff + 16, 'ascii');
  buf.writeBigUInt64LE(0x100001000n, secOff + 32); // addr
  buf.writeBigUInt64LE(64n, secOff + 40); // size
  buf.writeUInt32LE(4096, secOff + 48); // offset
  buf.writeUInt32LE(2, secOff + 52); // align

  // LC_SEGMENT_64 __LINKEDIT (72 bytes at offset 32 + cmdSizeText)
  off = 32 + cmdSizeText;
  buf.writeUInt32LE(0x19, off); // LC_SEGMENT_64
  buf.writeUInt32LE(cmdSizeLink, off + 4);
  buf.write('__LINKEDIT', off + 8, 'ascii');
  buf.writeBigUInt64LE(0x100002000n, off + 24); // vmaddr
  buf.writeBigUInt64LE(8192n, off + 32); // vmsize
  buf.writeBigUInt64LE(8192n, off + 40); // fileoff
  buf.writeBigUInt64LE(8192n, off + 48); // filesize
  buf.writeUInt32LE(1, off + 56); // maxprot r--
  buf.writeUInt32LE(1, off + 60); // initprot r--

  return buf;
}

function createSignedMobileProvisionBuffer(): Buffer {
  const caKeys = forge.pki.rsa.generateKeyPair(1024);
  const caCert = forge.pki.createCertificate();
  caCert.publicKey = caKeys.publicKey;
  caCert.serialNumber = '11';
  caCert.validity.notBefore = new Date(Date.now() - 86400e3);
  caCert.validity.notAfter = new Date(Date.now() + 86400e3 * 365);
  const attrs = [{ shortName: 'CN', value: 'Orbis Profile Signer' }];
  caCert.setSubject(attrs);
  caCert.setIssuer(attrs);
  caCert.sign(caKeys.privateKey, forge.md.sha256.create());

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>AppIDName</key><string>Orbis Wildcard Dev</string>
  <key>Entitlements</key>
  <dict>
    <key>application-identifier</key><string>TEAM999888.com.orbis.*</string>
    <key>com.apple.developer.team-identifier</key><string>TEAM999888</string>
  </dict>
  <key>ExpirationDate</key><date>2027-06-01T00:00:00Z</date>
  <key>Name</key><string>Orbis Dev Profile</string>
  <key>TeamIdentifier</key><array><string>TEAM999888</string></array>
  <key>UUID</key><string>11112222-3333-4444-5555-666677778888</string>
</dict>
</plist>`;

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(xml, 'utf8');
  p7.addCertificate(caCert);
  p7.addSigner({
    key: caKeys.privateKey,
    certificate: caCert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
    ],
  });
  p7.sign();
  return Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary');
}

test('saveSignedArtifactFromFile issues timing-safe OTA tokens and zsign signs synthetic arm64 IPA cleanly', () => {
  const uid = `ota_uid_${crypto.randomUUID().replace(/-/g, '')}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbis-zsign-test-'));

  try {
    const zsignBin = path.resolve(process.cwd(), 'server', 'bin', 'zsign');
    assert.equal(fs.existsSync(zsignBin), true, 'server/bin/zsign must exist');

    const p12Path = path.join(tmpDir, 'cert.p12');
    const provPath = path.join(tmpDir, 'profile.mobileprovision');
    const inputIpaPath = path.join(tmpDir, 'input.ipa');
    const outputIpaPath = path.join(tmpDir, 'signed.ipa');
    const zsignTmpPath = path.join(tmpDir, 'ztmp');
    fs.mkdirSync(zsignTmpPath, { recursive: true });

    fs.writeFileSync(p12Path, createCaSignedP12Buffer('orbis-sign-pw'));
    fs.writeFileSync(provPath, createSignedMobileProvisionBuffer());

    const zip = new AdmZip();
    zip.addFile(
      'Payload/OrbisSample.app/Info.plist',
      Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.orbis.original</string>
  <key>CFBundleDisplayName</key><string>Original App</string>
  <key>CFBundleExecutable</key><string>OrbisSample</string>
  <key>CFBundleShortVersionString</key><string>1.0.0</string>
  <key>CFBundleVersion</key><string>1</string>
</dict></plist>`,
        'utf8',
      ),
    );
    zip.addFile('Payload/OrbisSample.app/OrbisSample', createMinimalArm64MachO());
    zip.writeZip(inputIpaPath);

    execFileSync(
      zsignBin,
      [
        '-f',
        '-k',
        p12Path,
        '-p',
        'orbis-sign-pw',
        '-m',
        provPath,
        '-b',
        'com.orbis.signed',
        '-n',
        'Signed Orbis App',
        '-r',
        '2.1.0',
        '-t',
        zsignTmpPath,
        '-z',
        '5',
        '-o',
        outputIpaPath,
        inputIpaPath,
      ],
      { encoding: 'utf8', timeout: 15000 },
    );

    assert.equal(fs.existsSync(outputIpaPath), true);
    const signedZip = new AdmZip(outputIpaPath);
    const entryNames = signedZip.getEntries().map((e) => e.entryName);
    assert.equal(
      entryNames.some((n) => n.endsWith('_CodeSignature/CodeResources')),
      true,
      'Signed IPA must contain _CodeSignature/CodeResources',
    );
    const inspectedSigned = inspectIpaFile(fs.readFileSync(outputIpaPath), 'signed.ipa', fs.statSync(outputIpaPath).size);
    assert.equal(inspectedSigned.bundleId, 'com.orbis.signed');
    assert.equal(inspectedSigned.displayName, 'Signed Orbis App');
    assert.equal(inspectedSigned.version, '2.1.0');

    const saved = saveSignedArtifactFromFile({
      uid,
      artifactId: 'art_zsign_1',
      fileName: 'Signed_Orbis_App.ipa',
      sourcePath: outputIpaPath,
      bundleId: inspectedSigned.bundleId,
      displayName: inspectedSigned.displayName,
      version: inspectedSigned.version,
    });
    assert.ok(saved.otaToken.length >= 24);
    assert.ok(verifySignedArtifactOtaAccess(uid, 'art_zsign_1', saved.otaToken));
    assert.equal(verifySignedArtifactOtaAccess(uid, 'art_zsign_1', 'invalid-token-value-0000'), null);
    assert.equal(verifySignedArtifactOtaAccess('wrong_uid', 'art_zsign_1', saved.otaToken), null);

    const reloaded = loadSignedArtifact(uid, 'art_zsign_1');
    assert.equal(reloaded?.bundleId, 'com.orbis.signed');
    assert.equal(reloaded?.version, '2.1.0');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    wipeUserServerStorage(uid);
  }
});
