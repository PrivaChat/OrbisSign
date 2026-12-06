import test from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { extractIpaManifestEntriesFromBlob } from './ipaZipClient';

test('extractIpaManifestEntriesFromBlob slices Info.plist out of large >40 MB IPA archives cleanly', async () => {
  const zip = new AdmZip();
  const plistXml = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.orbis.largeapp</string>
  <key>CFBundleDisplayName</key><string>Large Orbis App</string>
  <key>CFBundleShortVersionString</key><string>4.2.0</string>
</dict></plist>`;

  // Add a 42 MB incompressible/stored payload file plus the Info.plist
  zip.addFile('Payload/LargeApp.app/Info.plist', Buffer.from(plistXml, 'utf8'));
  zip.addFile('Payload/LargeApp.app/embedded.mobileprovision', Buffer.from('prov-data'));

  const bigAsset = Buffer.alloc(42 * 1024 * 1024, 0x55);
  zip.addFile('Payload/LargeApp.app/Assets.car', bigAsset);
  const entry = zip.getEntry('Payload/LargeApp.app/Assets.car');
  if (entry) {
    entry.header.method = 0; // Store uncompressed so total archive is >42 MB
  }

  const archiveBuffer = zip.toBuffer();
  assert.ok(archiveBuffer.length > 40 * 1024 * 1024);

  const blob = new Blob([new Uint8Array(archiveBuffer)]);
  const extracted = await extractIpaManifestEntriesFromBlob(blob);

  assert.equal(extracted.supported, true);
  assert.equal(extracted.hasProvisioningProfileInside, true);
  assert.equal(extracted.bundles.length, 1);
  assert.equal(extracted.bundles[0].appBundlePath, 'Payload/LargeApp.app');
  const decodedText = new TextDecoder().decode(extracted.bundles[0].plistBytes);
  assert.match(decodedText, /com\.orbis\.largeapp/);
  assert.match(decodedText, /Large Orbis App/);
});

test('extractIpaManifestEntriesFromBlob handles multiple bundles and invalid non-ZIP files', async () => {
  const multiZip = new AdmZip();
  multiZip.addFile('Payload/First.app/Info.plist', Buffer.from('<plist><dict/></plist>', 'utf8'));
  multiZip.addFile('Payload/Second.app/Info.plist', Buffer.from('<plist><dict/></plist>', 'utf8'));

  const res = await extractIpaManifestEntriesFromBlob(new Blob([new Uint8Array(multiZip.toBuffer())]));
  assert.equal(res.supported, true);
  assert.equal(res.bundles.length, 2);

  const invalid = await extractIpaManifestEntriesFromBlob(new Blob([Buffer.from('not-a-zip-payload')]));
  assert.equal(invalid.supported, true);
  assert.equal(invalid.bundles.length, 0);
});
