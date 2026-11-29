import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  type UserCredential,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export const googleAuthProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  googleAuthProvider.addScope(scope);
}
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

// Strictly in-memory OAuth access token cache (never persisted to localStorage/sessionStorage)
let cachedWorkspaceToken: string | null = null;
let cachedWorkspaceEmail: string | null = null;
const workspaceListeners = new Set<() => void>();

function notifyWorkspaceListeners() {
  for (const listener of workspaceListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeWorkspaceToken(listener: () => void): () => void {
  workspaceListeners.add(listener);
  return () => {
    workspaceListeners.delete(listener);
  };
}

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedWorkspaceToken = null;
    cachedWorkspaceEmail = null;
    notifyWorkspaceListeners();
  }
});

export function captureWorkspaceCredential(result: UserCredential): string | null {
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    cachedWorkspaceToken = credential.accessToken;
    cachedWorkspaceEmail = result.user.email ?? cachedWorkspaceEmail;
    notifyWorkspaceListeners();
    return cachedWorkspaceToken;
  }
  return null;
}

export function getWorkspaceAccessToken(): string | null {
  return cachedWorkspaceToken;
}

export function getWorkspaceConnectedEmail(): string | null {
  return cachedWorkspaceEmail ?? auth.currentUser?.email ?? null;
}

export function clearWorkspaceAccessToken(): void {
  cachedWorkspaceToken = null;
  cachedWorkspaceEmail = null;
  notifyWorkspaceListeners();
}

export async function connectGoogleWorkspace(expectedEmail?: string): Promise<{
  accessToken: string;
  email: string | null;
}> {
  const provider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = { prompt: 'select_account consent' };
  const targetEmail = expectedEmail?.trim() || auth.currentUser?.email || '';
  if (targetEmail) {
    params.login_hint = targetEmail;
  }
  provider.setCustomParameters(params);

  const currentUser = auth.currentUser;
  let result: UserCredential;

  if (!currentUser) {
    result = await signInWithPopup(auth, provider);
  } else {
    const hasGoogleLinked = currentUser.providerData.some((p) => p.providerId === 'google.com');
    if (hasGoogleLinked) {
      result = await reauthenticateWithPopup(currentUser, provider);
    } else {
      try {
        result = await linkWithPopup(currentUser, provider);
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: string }).code)
            : '';
        if (code === 'auth/provider-already-linked') {
          result = await reauthenticateWithPopup(currentUser, provider);
        } else if (code === 'auth/credential-already-in-use') {
          throw new Error(
            'This Google account is already linked to another login. Sign out and use "Continue with Google" to access Drive backup.',
          );
        } else {
          throw err;
        }
      }
    }
  }

  const token = captureWorkspaceCredential(result);
  if (!token) {
    throw new Error('Google permission was not granted. Please approve Drive and Gmail access.');
  }

  return {
    accessToken: token,
    email: result.user.email ?? (targetEmail || null),
  };
}
