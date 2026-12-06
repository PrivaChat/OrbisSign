import test from 'node:test';
import assert from 'node:assert/strict';
import { formatFriendlyError } from './errorFormat';

test('formatFriendlyError converts raw FirestoreErrorInfo JSON permission errors into clean messages without JSON or UIDs', () => {
  const rawDump = JSON.stringify({
    error: 'Missing or insufficient permissions.',
    operationType: 'list',
    path: 'users/abc123UID/certificates',
    authInfo: {
      userId: 'abc123UID',
      email: 'developer@example.com',
      emailVerified: true,
    },
  });

  const profileErr = formatFriendlyError(new Error(rawDump), 'profile');
  assert.equal(profileErr.title, 'Profile Sync Error');
  assert.equal(profileErr.code, 'permission-denied');
  assert.doesNotMatch(profileErr.message, /authInfo|operationType|abc123UID|developer@example\.com|\{/);

  const dbErr = formatFriendlyError(new Error(rawDump), 'database');
  assert.equal(dbErr.title, 'Database Sync Error');
  assert.equal(dbErr.code, 'permission-denied');
  assert.doesNotMatch(dbErr.message, /authInfo|operationType|abc123UID|\{/);
});

test('formatFriendlyError maps Firebase Auth codes cleanly', () => {
  const err = Object.assign(new Error('Firebase: Error (auth/requires-recent-login).'), {
    code: 'auth/requires-recent-login',
  });
  const formatted = formatFriendlyError(err, 'deleteAccount');
  assert.equal(formatted.title, 'Verification Required');
  assert.equal(formatted.code, 'auth/requires-recent-login');
  assert.match(formatted.message, /confirm your Google account/i);

  const popupErr = Object.assign(new Error('Popup closed'), {
    code: 'auth/popup-closed-by-user',
  });
  assert.equal(formatFriendlyError(popupErr, 'auth').title, 'Sign-In Cancelled');
});

test('formatFriendlyError redacts Bearer tokens, email addresses, and PEM keys', () => {
  const leaked = new Error(
    'Failed with Authorization Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.xyz for alice@orbis.app -----BEGIN PRIVATE KEY-----SECRET-----END PRIVATE KEY-----',
  );
  const formatted = formatFriendlyError(leaked, 'api');
  assert.doesNotMatch(formatted.message, /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9/);
  assert.doesNotMatch(formatted.message, /alice@orbis\.app/);
  assert.doesNotMatch(formatted.message, /BEGIN PRIVATE KEY|SECRET/);
});

test('formatFriendlyError hides stack traces and preserves clean short server messages', () => {
  const stackErr = new Error('TypeError: bad\n    at Server.<anonymous> (/app/server.ts:42:10)');
  const formattedStack = formatFriendlyError(stackErr, 'deleteAccount');
  assert.equal(formattedStack.title, 'Deletion Failed');
  assert.doesNotMatch(formattedStack.message, /server\.ts|at Server/);

  const cleanErr = new Error('Signed IPA file is no longer retained on the server.');
  const formattedClean = formatFriendlyError(cleanErr, 'api');
  assert.equal(formattedClean.message, 'Signed IPA file is no longer retained on the server.');
});
