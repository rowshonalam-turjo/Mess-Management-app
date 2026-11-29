import {
  buildChatBackupPayload,
  canDisablePhoneAutoBackup,
  formatChatBackupTranscript,
  getChatBackupFileName,
  parseChatBackupJson,
  resolveEffectiveAutoLocalBackup,
  type ChatBackupPayload,
} from '../utils/chatBackup';
import type { ChatMessage, Member } from '../types/mess';

const DB_NAME = 'messledger_local_storage';
const DB_VERSION = 1;
const STORE_NAME = 'chat_backups';
const AUTO_BACKUP_PREF_KEY = 'messledger_auto_local_backup_v1';
const GOOGLE_BACKUP_DONE_PREFIX = 'messledger_google_backup_done_v1';

export interface LocalDeviceBackupMeta {
  messId: string;
  houseName: string;
  savedAt: string;
  messageCount: number;
  sizeBytes: number;
  payload: ChatBackupPayload;
}

function openBackupDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Device local storage database is unavailable.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'messId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open local backup store.'));
  });
}

export async function saveBackupToPhoneVault(params: {
  messId: string;
  houseName: string;
  inviteCode?: string;
  accountEmail?: string;
  members: Member[];
  messages: ChatMessage[];
}): Promise<LocalDeviceBackupMeta> {
  const payload = buildChatBackupPayload(params);
  const serialized = JSON.stringify(payload);
  const record: LocalDeviceBackupMeta = {
    messId: params.messId,
    houseName: params.houseName,
    savedAt: payload.exportedAt,
    messageCount: payload.messageCount,
    sizeBytes: new Blob([serialized]).size,
    payload,
  };

  try {
    const db = await openBackupDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to write backup to phone storage.'));
    });
    db.close();
  } catch {
    try {
      localStorage.setItem(`messledger_chat_backup_${params.messId}`, serialized);
    } catch {
      throw new Error('Device storage is full or restricted.');
    }
  }

  return record;
}

export async function getBackupFromPhoneVault(messId: string): Promise<LocalDeviceBackupMeta | null> {
  try {
    const db = await openBackupDb();
    const record = await new Promise<LocalDeviceBackupMeta | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(messId);
      req.onsuccess = () => resolve(req.result as LocalDeviceBackupMeta | undefined);
      req.onerror = () => reject(req.error ?? new Error('Failed to read local backup.'));
    });
    db.close();
    if (record) return record;
  } catch {
    // Fall back to localStorage below
  }

  try {
    const raw = localStorage.getItem(`messledger_chat_backup_${messId}`);
    if (!raw) return null;
    const parsed = parseChatBackupJson(raw);
    if (!parsed.valid || !parsed.payload) return null;
    return {
      messId,
      houseName: parsed.payload.houseName,
      savedAt: parsed.payload.exportedAt,
      messageCount: parsed.payload.messageCount,
      sizeBytes: new Blob([raw]).size,
      payload: parsed.payload,
    };
  } catch {
    return null;
  }
}

export async function clearBackupFromPhoneVault(messId: string): Promise<void> {
  try {
    const db = await openBackupDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(messId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear local backup.'));
    });
    db.close();
  } catch {
    // Ignore IDB errors
  }

  try {
    localStorage.removeItem(`messledger_chat_backup_${messId}`);
  } catch {
    // Ignore storage errors
  }
}

export async function downloadBackupToInternalStorage(params: {
  messId: string;
  houseName: string;
  inviteCode?: string;
  accountEmail?: string;
  members: Member[];
  messages: ChatMessage[];
  format?: 'json' | 'txt';
}): Promise<{ fileName: string; sizeBytes: number; savedToVault: LocalDeviceBackupMeta }> {
  const savedToVault = await saveBackupToPhoneVault(params);
  const payload = savedToVault.payload;
  const isTxt = params.format === 'txt';
  const fileName = isTxt
    ? getChatBackupFileName(params.houseName, params.messId, payload.exportedAt).replace(/\.json$/, '.txt')
    : getChatBackupFileName(params.houseName, params.messId, payload.exportedAt);

  const content = isTxt
    ? formatChatBackupTranscript(payload)
    : JSON.stringify(payload, null, 2);
  const mimeType = isTxt ? 'text/plain;charset=utf-8' : 'application/json;charset=utf-8';
  const blob = new Blob([content], { type: mimeType });

  type SaveFilePickerFn = (options?: {
    suggestedName?: string;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<{
    createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
  }>;

  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePickerFn }).showSaveFilePicker;
  if (typeof picker === 'function') {
    try {
      const handle = await picker({
        suggestedName: fileName,
        types: [
          {
            description: isTxt ? 'Text Chat Transcript' : 'MessLedger Chat Backup (JSON)',
            accept: isTxt ? { 'text/plain': ['.txt'] } : { 'application/json': ['.json'] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { fileName, sizeBytes: blob.size, savedToVault };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('Save canceled.');
      }
      // Fall back to standard download into phone's Downloads folder
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  return { fileName, sizeBytes: blob.size, savedToVault };
}

function buildGoogleBackupDoneKey(messId: string, accountEmail?: string): string {
  const safeMess = messId.replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  const safeEmail = (accountEmail?.trim().toLowerCase() || 'default').replace(/[^a-z0-9._@-]/g, '');
  return `${GOOGLE_BACKUP_DONE_PREFIX}_${safeEmail}_${safeMess}`;
}

export function hasGoogleBackupCompleted(messId: string, accountEmail?: string): boolean {
  try {
    return localStorage.getItem(buildGoogleBackupDoneKey(messId, accountEmail)) === 'true';
  } catch {
    return false;
  }
}

export function markGoogleBackupCompleted(messId: string, accountEmail?: string): void {
  try {
    localStorage.setItem(buildGoogleBackupDoneKey(messId, accountEmail), 'true');
  } catch {
    // Ignore storage errors
  }
}

export interface AutoLocalBackupOptions {
  messId?: string;
  accountEmail?: string;
  isGoogleSignedIn?: boolean;
}

export function getAutoLocalBackupEnabled(options?: AutoLocalBackupOptions): boolean {
  try {
    const storedPreference = localStorage.getItem(AUTO_BACKUP_PREF_KEY);
    const hasGoogleBackup = options?.messId
      ? hasGoogleBackupCompleted(options.messId, options.accountEmail)
      : false;
    return resolveEffectiveAutoLocalBackup({
      storedPreference,
      isGoogleSignedIn: Boolean(options?.isGoogleSignedIn),
      hasGoogleBackup,
    });
  } catch {
    return true;
  }
}

export function setAutoLocalBackupEnabled(
  enabled: boolean,
  options?: AutoLocalBackupOptions,
): boolean {
  const hasGoogleBackup = options?.messId
    ? hasGoogleBackupCompleted(options.messId, options.accountEmail)
    : false;
  const canDisable = canDisablePhoneAutoBackup({
    isGoogleSignedIn: Boolean(options?.isGoogleSignedIn),
    hasGoogleBackup,
  });
  const effective = !enabled && !canDisable ? true : enabled;
  try {
    localStorage.setItem(AUTO_BACKUP_PREF_KEY, effective ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
  return effective;
}
