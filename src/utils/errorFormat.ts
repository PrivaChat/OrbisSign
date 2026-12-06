export interface FriendlyError {
  title: string;
  message: string;
  code: string;
  retryable: boolean;
}

function redactSensitiveText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [redacted]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[email]')
    .replace(/-----BEGIN[^-]+-----[\s\S]*?-----END[^-]+-----/g, '[redacted-key]');
}

interface ParsedFirestoreErrorShape {
  error?: string;
  operationType?: string;
  path?: string | null;
}

function tryParseFirestoreJson(rawMessage: string): ParsedFirestoreErrorShape | null {
  const trimmed = rawMessage.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as ParsedFirestoreErrorShape;
    if (parsed && typeof parsed === 'object' && typeof parsed.error === 'string') {
      return parsed;
    }
  } catch {
    // Not valid JSON
  }
  return null;
}

export function formatFriendlyError(
  err: unknown,
  context: 'profile' | 'database' | 'auth' | 'wipe' | 'deleteAccount' | 'api' = 'api',
): FriendlyError {
  const rawMessage = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const codeFromErr =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? String((err as { code: string }).code)
      : '';

  const firestoreShape = tryParseFirestoreJson(rawMessage);
  const innerMessage = firestoreShape?.error || rawMessage;
  const lower = innerMessage.toLowerCase();

  // Handle Firebase Auth specific errors
  if (codeFromErr === 'auth/requires-recent-login' || lower.includes('requires-recent-login')) {
    return {
      title: 'Verification Required',
      message: 'Please confirm your Google account sign-in to complete this sensitive action.',
      code: 'auth/requires-recent-login',
      retryable: true,
    };
  }
  if (codeFromErr === 'auth/popup-closed-by-user') {
    return {
      title: 'Sign-In Cancelled',
      message: 'The Google sign-in window was closed before completing verification.',
      code: 'auth/popup-closed-by-user',
      retryable: true,
    };
  }
  if (codeFromErr === 'auth/popup-blocked') {
    return {
      title: 'Popup Blocked',
      message: 'Your browser blocked the Google sign-in popup. Allow popups for this site and try again.',
      code: 'auth/popup-blocked',
      retryable: true,
    };
  }
  if (codeFromErr === 'auth/network-request-failed' || lower.includes('network-request-failed')) {
    return {
      title: 'Connection Error',
      message: 'Unable to reach authentication servers. Check your internet connection and retry.',
      code: 'network-error',
      retryable: true,
    };
  }

  // Handle Firestore permission / index / connectivity errors cleanly (never expose raw JSON/authInfo)
  if (
    codeFromErr === 'permission-denied' ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission_denied')
  ) {
    if (context === 'profile') {
      return {
        title: 'Profile Sync Error',
        message: 'Could not synchronize your user profile with cloud storage. Tap Retry or sign in again.',
        code: 'permission-denied',
        retryable: true,
      };
    }
    if (context === 'wipe' || context === 'deleteAccount') {
      return {
        title: context === 'deleteAccount' ? 'Deletion Failed' : 'Wipe Failed',
        message: 'Cloud database permissions blocked removing some records. Please sign in again and retry.',
        code: 'permission-denied',
        retryable: true,
      };
    }
    return {
      title: 'Database Sync Error',
      message: 'Unable to sync your workspace records right now. Tap Retry to reconnect.',
      code: 'permission-denied',
      retryable: true,
    };
  }

  if (codeFromErr === 'failed-precondition' || lower.includes('requires an index')) {
    return {
      title: 'Database Index Pending',
      message: 'A database query index is still initializing. Please try again in a moment.',
      code: 'failed-precondition',
      retryable: true,
    };
  }

  if (
    codeFromErr === 'unavailable' ||
    lower.includes('client is offline') ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror')
  ) {
    return {
      title: 'Connection Unavailable',
      message: 'Could not reach the server. Check your connection and try again.',
      code: 'unavailable',
      retryable: true,
    };
  }

  // Clean non-JSON API or runtime error message
  const cleaned = redactSensitiveText(innerMessage).trim();
  const safeMessage =
    cleaned && cleaned.length <= 240 && !cleaned.startsWith('{') && !cleaned.includes('at ')
      ? cleaned
      : context === 'deleteAccount'
        ? 'Could not complete account deletion. No partial completion was claimed; please try again.'
        : context === 'wipe'
          ? 'Could not wipe certificates and signing history. Please try again.'
          : 'An unexpected error occurred while syncing your request. Please try again.';

  const defaultTitle =
    context === 'profile'
      ? 'Profile Sync Error'
      : context === 'database'
        ? 'Database Sync Error'
        : context === 'wipe'
          ? 'Wipe Failed'
          : context === 'deleteAccount'
            ? 'Deletion Failed'
            : context === 'auth'
              ? 'Authentication Error'
              : 'Request Failed';

  return {
    title: defaultTitle,
    message: safeMessage,
    code: codeFromErr || 'unknown',
    retryable: true,
  };
}
