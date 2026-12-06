import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'fs';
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
  saveEncryptedCertificate,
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
