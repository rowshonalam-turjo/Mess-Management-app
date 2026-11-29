export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);

    let jsonString: string;
    if (typeof Buffer !== 'undefined') {
      jsonString = Buffer.from(padded, 'base64').toString('utf8');
    } else if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      jsonString = new TextDecoder().decode(bytes);
    } else {
      return null;
    }

    const parsed = JSON.parse(jsonString);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function getTokenAudience(token: string): string | null {
  const payload = decodeJwtPayload(token);
  if (!payload) return null;
  const aud = payload.aud;
  if (typeof aud === 'string' && aud.trim().length > 0) {
    return aud.trim();
  }
  return null;
}

export function isTokenProjectMismatch(token: string, expectedProjectId: string): boolean {
  const expected = expectedProjectId.trim();
  if (!expected) return false;
  const aud = getTokenAudience(token);
  if (!aud) return false;
  return aud !== expected;
}

export interface ClassifiedAuthError {
  statusCode: 401;
  code: 'auth/project-mismatch' | 'auth/id-token-expired' | 'auth/invalid-token';
  message: string;
  isProjectMismatch: boolean;
}

export function classifyAuthMiddlewareError(err: unknown): ClassifiedAuthError {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message?: unknown }).message ?? '')
        : '';

  const isAudMismatch =
    (code === 'auth/argument-error' || rawMessage.includes('incorrect "aud"')) &&
    (rawMessage.includes('incorrect "aud"') || rawMessage.toLowerCase().includes('audience'));

  if (isAudMismatch) {
    return {
      statusCode: 401,
      code: 'auth/project-mismatch',
      message: 'Your sign-in session belongs to an older project configuration. Please sign in again.',
      isProjectMismatch: true,
    };
  }

  if (code === 'auth/id-token-expired') {
    return {
      statusCode: 401,
      code: 'auth/id-token-expired',
      message: 'Session expired. Please sign in again.',
      isProjectMismatch: false,
    };
  }

  return {
    statusCode: 401,
    code: 'auth/invalid-token',
    message: 'Unauthorized: Invalid token',
    isProjectMismatch: false,
  };
}

export type AuthOperationContext =
  | 'email_signin'
  | 'email_signup'
  | 'password_reset'
  | 'phone_otp'
  | 'google';

export function getFirebaseOperationNotAllowedMessage(context: AuthOperationContext): string {
  switch (context) {
    case 'phone_otp':
      return 'Phone OTP sign-in is not enabled in Firebase Console for this project. Use Email Link or "Continue with Google" instead.';
    case 'google':
      return 'Google sign-in is not enabled in Firebase Console for this project yet.';
    case 'password_reset':
      return 'Email/Password sign-in is not enabled in Firebase Console for this project yet. Use "Continue with Google" below to access your account.';
    case 'email_signin':
    case 'email_signup':
    default:
      return 'Email/Password sign-in is not enabled in Firebase Console for this project yet. Tap "Continue with Google" below to sign in right now, or enable Email/Password in Firebase Console → Authentication → Sign-in method.';
  }
}
