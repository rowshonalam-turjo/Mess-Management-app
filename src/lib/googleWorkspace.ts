import {
  buildChatBackupPayload,
  formatChatBackupTranscript,
  getDriveBackupFileName,
  parseChatBackupJson,
  type ChatBackupPayload,
} from '../utils/chatBackup';
import {
  buildFullAppBackupPayload,
  formatFullAppBackupEmailText,
  getFullAppDriveBackupFileName,
  parseFullAppBackupJson,
  type FullAppBackupPayload,
} from '../utils/fullAppBackup';
import type { ChatMessage, Member, MessState } from '../types/mess';
import { clearWorkspaceAccessToken } from './firebase';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1';
const BACKUP_FOLDER_NAME = 'MessLedger Chat Backups';

export interface DriveBackupSummary {
  fileId: string;
  name: string;
  modifiedTime: string;
  sizeBytes: number;
}

async function googleFetch(url: string, accessToken: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers ?? {}),
    },
  });

  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new Error('Google session expired. Please reconnect your Google account and try again.');
  }

  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null;
    const msg = errBody?.error?.message || `Google API request failed (${res.status})`;
    throw new Error(msg);
  }

  return res;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function findOrCreateBackupFolder(accessToken: string): Promise<string> {
  const q = `name='${escapeDriveQueryValue(
    BACKUP_FOLDER_NAME,
  )}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const searchRes = await googleFetch(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`,
    accessToken,
  );
  const searchJson = (await searchRes.json()) as { files?: Array<{ id: string; name: string }> };
  if (searchJson.files && searchJson.files.length > 0) {
    return searchJson.files[0].id;
  }

  const createRes = await googleFetch(`${DRIVE_API_BASE}/files?fields=id`, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: BACKUP_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function findDriveChatBackup(
  accessToken: string,
  messId: string,
): Promise<DriveBackupSummary | null> {
  const fileName = getDriveBackupFileName(messId);
  const q = `name='${escapeDriveQueryValue(fileName)}' and trashed=false`;
  const res = await googleFetch(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(
      q,
    )}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime desc&pageSize=5`,
    accessToken,
  );
  const data = (await res.json()) as {
    files?: Array<{ id: string; name: string; modifiedTime?: string; size?: string }>;
  };
  const first = data.files?.[0];
  if (!first) return null;
  return {
    fileId: first.id,
    name: first.name,
    modifiedTime: first.modifiedTime ?? new Date().toISOString(),
    sizeBytes: Number(first.size ?? 0),
  };
}

export async function saveChatBackupToDrive(params: {
  accessToken: string;
  messId: string;
  houseName: string;
  inviteCode?: string;
  accountEmail?: string;
  members: Member[];
  messages: ChatMessage[];
  existingFileId?: string;
}): Promise<DriveBackupSummary> {
  const payload = buildChatBackupPayload({
    messId: params.messId,
    houseName: params.houseName,
    inviteCode: params.inviteCode,
    accountEmail: params.accountEmail,
    members: params.members,
    messages: params.messages,
  });

  const fileName = getDriveBackupFileName(params.messId);
  const jsonContent = JSON.stringify(payload, null, 2);
  const boundary = `messledger_${Date.now()}_${Math.random().toString(16).slice(2)}`;

  let targetFileId = params.existingFileId;
  let folderId: string | undefined;
  if (!targetFileId) {
    const existing = await findDriveChatBackup(params.accessToken, params.messId);
    targetFileId = existing?.fileId;
    if (!targetFileId) {
      folderId = await findOrCreateBackupFolder(params.accessToken);
    }
  }

  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/json',
    description: `MessLedger chat backup for ${params.houseName} (${payload.messageCount} messages)`,
    appProperties: {
      app: 'MessLedger',
      messId: params.messId,
    },
  };
  if (!targetFileId && folderId) {
    metadata.parents = [folderId];
  }

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    jsonContent,
    `--${boundary}--`,
  ].join('\r\n');

  const uploadUrl = targetFileId
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(
        targetFileId,
      )}?uploadType=multipart&fields=id,name,modifiedTime,size`
    : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,modifiedTime,size`;

  const uploadRes = await googleFetch(uploadUrl, params.accessToken, {
    method: targetFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  const saved = (await uploadRes.json()) as {
    id: string;
    name: string;
    modifiedTime?: string;
    size?: string;
  };
  return {
    fileId: saved.id,
    name: saved.name,
    modifiedTime: saved.modifiedTime ?? new Date().toISOString(),
    sizeBytes: Number(saved.size ?? jsonContent.length),
  };
}

export async function loadChatBackupFromDrive(
  accessToken: string,
  fileId: string,
): Promise<ChatBackupPayload> {
  const res = await googleFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    accessToken,
  );
  const text = await res.text();
  const parsed = parseChatBackupJson(text);
  if (!parsed.valid || !parsed.payload) {
    throw new Error(parsed.error ?? 'Drive backup file could not be read.');
  }
  return parsed.payload;
}

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function toBase64UrlUtf8(str: string): string {
  return toBase64Utf8(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sendChatBackupToGmail(params: {
  accessToken: string;
  toEmail: string;
  messId: string;
  houseName: string;
  inviteCode?: string;
  members: Member[];
  messages: ChatMessage[];
}): Promise<{ id: string }> {
  const payload = buildChatBackupPayload({
    messId: params.messId,
    houseName: params.houseName,
    inviteCode: params.inviteCode,
    accountEmail: params.toEmail,
    members: params.members,
    messages: params.messages,
  });

  const transcript = formatChatBackupTranscript(payload);
  const jsonAttachment = JSON.stringify(payload, null, 2);
  const fileName = getDriveBackupFileName(params.messId);
  const boundary = `messledger_mail_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const subject = `MessLedger Chat Backup - ${params.houseName} (${payload.messageCount} messages)`;

  const mimeLines = [
    `To: ${params.toEmail}`,
    `Subject: =?UTF-8?B?${toBase64Utf8(subject)}?=`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    toBase64Utf8(transcript),
    `--${boundary}`,
    `Content-Type: application/json; name="${fileName}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${fileName}"`,
    '',
    toBase64Utf8(jsonAttachment),
    `--${boundary}--`,
  ].join('\r\n');

  const raw = toBase64UrlUtf8(mimeLines);
  const res = await googleFetch(`${GMAIL_API_BASE}/users/me/messages/send`, params.accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });

  return (await res.json()) as { id: string };
}

export async function findDriveFullAppBackup(
  accessToken: string,
): Promise<DriveBackupSummary | null> {
  const fileName = getFullAppDriveBackupFileName();
  const q = `name='${escapeDriveQueryValue(fileName)}' and trashed=false`;
  const res = await googleFetch(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(
      q,
    )}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime desc&pageSize=5`,
    accessToken,
  );
  const data = (await res.json()) as {
    files?: Array<{ id: string; name: string; modifiedTime?: string; size?: string }>;
  };
  const first = data.files?.[0];
  if (!first) return null;
  return {
    fileId: first.id,
    name: first.name,
    modifiedTime: first.modifiedTime ?? new Date().toISOString(),
    sizeBytes: Number(first.size ?? 0),
  };
}

export async function saveFullAppBackupToDrive(params: {
  accessToken: string;
  state: MessState;
  chatMessages: ChatMessage[];
  accountEmail?: string;
  existingFileId?: string;
}): Promise<DriveBackupSummary> {
  const payload = buildFullAppBackupPayload({
    state: params.state,
    chatMessages: params.chatMessages,
    accountEmail: params.accountEmail,
  });

  const fileName = getFullAppDriveBackupFileName();
  const jsonContent = JSON.stringify(payload, null, 2);
  const boundary = `messledger_full_${Date.now()}_${Math.random().toString(16).slice(2)}`;

  let targetFileId = params.existingFileId;
  let folderId: string | undefined;
  if (!targetFileId) {
    const existing = await findDriveFullAppBackup(params.accessToken);
    targetFileId = existing?.fileId;
    if (!targetFileId) {
      folderId = await findOrCreateBackupFolder(params.accessToken);
    }
  }

  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/json',
    description: `MessLedger full app backup for ${params.state.houseName} (${params.state.monthLabel})`,
    appProperties: {
      app: 'MessLedger',
      kind: 'full_app',
      messId: params.state.messId ?? 'default',
    },
  };
  if (!targetFileId && folderId) {
    metadata.parents = [folderId];
  }

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    jsonContent,
    `--${boundary}--`,
  ].join('\r\n');

  const uploadUrl = targetFileId
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(
        targetFileId,
      )}?uploadType=multipart&fields=id,name,modifiedTime,size`
    : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,modifiedTime,size`;

  const uploadRes = await googleFetch(uploadUrl, params.accessToken, {
    method: targetFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  const saved = (await uploadRes.json()) as {
    id: string;
    name: string;
    modifiedTime?: string;
    size?: string;
  };
  return {
    fileId: saved.id,
    name: saved.name,
    modifiedTime: saved.modifiedTime ?? new Date().toISOString(),
    sizeBytes: Number(saved.size ?? jsonContent.length),
  };
}

export async function loadFullAppBackupFromDrive(
  accessToken: string,
  fileId: string,
): Promise<FullAppBackupPayload> {
  const res = await googleFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    accessToken,
  );
  const text = await res.text();
  const parsed = parseFullAppBackupJson(text);
  if (!parsed.valid || !parsed.payload) {
    throw new Error(parsed.error ?? 'Full app Drive backup file could not be read.');
  }
  return parsed.payload;
}

export async function sendFullAppBackupToGmail(params: {
  accessToken: string;
  toEmail: string;
  state: MessState;
  chatMessages: ChatMessage[];
}): Promise<{ id: string }> {
  const payload = buildFullAppBackupPayload({
    state: params.state,
    chatMessages: params.chatMessages,
    accountEmail: params.toEmail,
  });

  const summaryText = formatFullAppBackupEmailText(payload);
  const jsonAttachment = JSON.stringify(payload, null, 2);
  const fileName = getFullAppDriveBackupFileName();
  const boundary = `messledger_full_mail_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const subject = `MessLedger Full App Backup - ${params.state.houseName} (${params.state.monthLabel})`;

  const mimeLines = [
    `To: ${params.toEmail}`,
    `Subject: =?UTF-8?B?${toBase64Utf8(subject)}?=`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    toBase64Utf8(summaryText),
    `--${boundary}`,
    `Content-Type: application/json; name="${fileName}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${fileName}"`,
    '',
    toBase64Utf8(jsonAttachment),
    `--${boundary}--`,
  ].join('\r\n');

  const raw = toBase64UrlUtf8(mimeLines);
  const res = await googleFetch(`${GMAIL_API_BASE}/users/me/messages/send`, params.accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });

  return (await res.json()) as { id: string };
}
