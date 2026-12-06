import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCertificateStatus,
  evaluateSigningCompatibility,
  formatBytes,
  matchesBundlePattern,
  normalizeSideloadingResponse,
  selectBestProvisioningProfile,
  stripTeamPrefixFromAppId,
  validateCertificateUploadInput,
  validateIpaUploadInput,
} from './certLogic';

test('computeCertificateStatus accurately classifies valid, expiring_soon, expired, revoked, and unknown', () => {
  const now = Date.UTC(2026, 5, 1); // June 1, 2026
  const day = 24 * 60 * 60 * 1000;

  assert.equal(computeCertificateStatus(new Date(now + 90 * day).toISOString(), false, now), 'valid');
  assert.equal(computeCertificateStatus(new Date(now + 10 * day).toISOString(), false, now), 'expiring_soon');
  assert.equal(computeCertificateStatus(new Date(now - 1 * day).toISOString(), false, now), 'expired');
  assert.equal(computeCertificateStatus(new Date(now + 90 * day).toISOString(), true, now), 'revoked');
  assert.equal(computeCertificateStatus('invalid-date', false, now), 'unknown');
  assert.equal(computeCertificateStatus(undefined, false, now), 'unknown');
});

test('stripTeamPrefixFromAppId removes 10-char Apple Team ID prefix', () => {
  assert.equal(stripTeamPrefixFromAppId('A1B2C3D4E5.com.orbis.demo'), 'com.orbis.demo');
  assert.equal(stripTeamPrefixFromAppId('A1B2C3D4E5.*'), '*');
  assert.equal(stripTeamPrefixFromAppId('com.orbis.demo'), 'com.orbis.demo');
});

test('matchesBundlePattern validates explicit, wildcard prefix, and full wildcard patterns', () => {
  assert.equal(matchesBundlePattern('com.orbis.app', 'TEAM123456.*').compatible, true);
  assert.equal(matchesBundlePattern('com.orbis.app', 'TEAM123456.com.orbis.*').compatible, true);
  assert.equal(matchesBundlePattern('com.other.app', 'TEAM123456.com.orbis.*').compatible, false);
  assert.equal(matchesBundlePattern('com.orbis.app', 'TEAM123456.com.orbis.app').compatible, true);
  assert.equal(matchesBundlePattern('com.orbis.app2', 'TEAM123456.com.orbis.app').compatible, false);
  assert.equal(matchesBundlePattern('invalid_bundle', 'TEAM123456.*').compatible, false);
});

test('validateCertificateUploadInput rejects missing or invalid files and passwords', () => {
  assert.equal(validateCertificateUploadInput({}).valid, false);
  assert.equal(
    validateCertificateUploadInput({ p12Name: 'cert.txt', p12Size: 100, password: 'pw' }).valid,
    false,
  );
  assert.equal(
    validateCertificateUploadInput({ p12Name: 'cert.p12', p12Size: 1024, password: '' }).valid,
    false,
  );
  assert.equal(
    validateCertificateUploadInput({
      p12Name: 'cert.p12',
      p12Size: 1024,
      password: 'secret',
      provisionName: 'bad.txt',
      provisionSize: 500,
    }).valid,
    false,
  );
  assert.equal(
    validateCertificateUploadInput({
      p12Name: 'cert.p12',
      p12Size: 1024,
      password: 'secret',
      provisionName: 'dev.mobileprovision',
      provisionSize: 2048,
    }).valid,
    true,
  );
});

test('validateIpaUploadInput enforces configurable file-size limits and valid .ipa extensions', () => {
  const limit100Mb = 100 * 1024 * 1024;
  assert.equal(validateIpaUploadInput({ name: 'app.zip', size: 1024 }, limit100Mb).valid, false);
  assert.equal(validateIpaUploadInput({ name: 'app.ipa', size: 0 }, limit100Mb).valid, false);
  const tooBig = validateIpaUploadInput({ name: 'big.ipa', size: 150 * 1024 * 1024 }, limit100Mb);
  assert.equal(tooBig.valid, false);
  assert.match(tooBig.error || '', /100 MB/);
  assert.equal(validateIpaUploadInput({ name: 'ok.ipa', size: 50 * 1024 * 1024 }, limit100Mb).valid, true);
});

test('selectBestProvisioningProfile picks exact bundle match over wildcard and ignores expired profiles', () => {
  const now = Date.UTC(2026, 5, 1);
  const future = new Date(now + 90 * 24 * 60 * 60 * 1000).toISOString();
  const past = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
  const baseCert = {
    ownerId: 'u1',
    commonName: 'Dev Cert',
    status: 'valid' as const,
    validationProvider: 'local_pkcs12' as const,
    expiresAt: future,
    importedAt: null,
    updatedAt: null,
    isDefault: false,
    hasEncryptedVaultFile: true,
    teamId: 'TEAM123456',
  };

  const certs = [
    {
      ...baseCert,
      id: 'cert_wildcard',
      name: 'Wildcard Cert',
      provisioningProfileName: 'Wildcard Profile',
      bundleIdPattern: 'TEAM123456.*',
      profileExpiresAt: future,
      isDefault: true,
    },
    {
      ...baseCert,
      id: 'cert_exact_expired',
      name: 'Expired Exact',
      provisioningProfileName: 'Expired Profile',
      bundleIdPattern: 'TEAM123456.com.orbis.app',
      profileExpiresAt: past,
    },
    {
      ...baseCert,
      id: 'cert_exact_valid',
      name: 'Exact Cert',
      provisioningProfileName: 'Exact Orbis Profile',
      bundleIdPattern: 'TEAM123456.com.orbis.app',
      profileExpiresAt: future,
    },
  ];

  const picked = selectBestProvisioningProfile(certs, certs[0], 'com.orbis.app', now);
  assert.equal(picked.recommendedCertId, 'cert_exact_valid');
});

test('evaluateSigningCompatibility blocks expired certs and mismatched teams or bundle IDs', () => {
  const now = Date.UTC(2026, 5, 1);
  const future = new Date(now + 60 * 24 * 60 * 60 * 1000).toISOString();
  const past = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();

  const ok = evaluateSigningCompatibility({
    certStatus: 'valid',
    certTeamId: 'TEAM123456',
    profileTeamId: 'TEAM123456',
    profileBundlePattern: 'TEAM123456.com.orbis.*',
    profileExpiresAt: future,
    targetBundleId: 'com.orbis.reader',
    nowMs: now,
  });
  assert.equal(ok.canAttemptSign, true);

  const expiredCert = evaluateSigningCompatibility({
    certStatus: 'expired',
    certTeamId: 'TEAM123456',
    profileTeamId: 'TEAM123456',
    profileBundlePattern: 'TEAM123456.*',
    profileExpiresAt: future,
    targetBundleId: 'com.orbis.reader',
    nowMs: now,
  });
  assert.equal(expiredCert.canAttemptSign, false);

  const expiredProfile = evaluateSigningCompatibility({
    certStatus: 'valid',
    certTeamId: 'TEAM123456',
    profileTeamId: 'TEAM123456',
    profileBundlePattern: 'TEAM123456.*',
    profileExpiresAt: past,
    targetBundleId: 'com.orbis.reader',
    nowMs: now,
  });
  assert.equal(expiredProfile.canAttemptSign, false);
});

test('normalizeSideloadingResponse never invents validity on error or unrecognized payloads', () => {
  const errResult = normalizeSideloadingResponse({ success: false, error: 'Incorrect P12 password' });
  assert.equal(errResult.status, 'unknown');
  assert.match(errResult.message, /Incorrect P12 password/);

  const revokedResult = normalizeSideloadingResponse({ status: 'Revoked', revoked: true });
  assert.equal(revokedResult.status, 'revoked');

  const goodResult = normalizeSideloadingResponse({ status: 'Good', valid: true });
  assert.equal(goodResult.status, 'valid');

  const emptyResult = normalizeSideloadingResponse(null);
  assert.equal(emptyResult.status, 'unknown');

  const apiSideloadingGood = normalizeSideloadingResponse({
    p12: {
      'Common Name': 'Apple Distribution: Orbis Sign LLC (TEAM123456)',
      'Team ID': 'TEAM123456',
      'Valid To': '2028-06-01T00:00:00Z',
      'OCSP Status': 'Good',
      'Certificate Type': 'iOS Distribution',
      Revoked: false,
    },
  });
  assert.equal(apiSideloadingGood.recognized, true);
  assert.equal(apiSideloadingGood.status, 'valid');
  assert.equal(apiSideloadingGood.teamId, 'TEAM123456');
  assert.equal(apiSideloadingGood.commonName, 'Apple Distribution: Orbis Sign LLC (TEAM123456)');
  assert.equal(apiSideloadingGood.expiresAt, '2028-06-01T00:00:00.000Z');

  const apiSideloadingRevoked = normalizeSideloadingResponse({
    p12: {
      'Common Name': 'Revoked Cert',
      'Team ID': 'TEAM123456',
      'Valid To': '2028-06-01T00:00:00Z',
      'OCSP Status': 'Revoked',
      Revoked: true,
    },
  });
  assert.equal(apiSideloadingRevoked.recognized, true);
  assert.equal(apiSideloadingRevoked.status, 'revoked');
});

test('formatBytes formats byte sizes cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(25 * 1024 * 1024), '25 MB');
});
