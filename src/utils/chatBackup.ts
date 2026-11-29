import type { ChatMessage, Member } from '../types/mess';
import { formatChatTime, validateChatMessageInput } from './messCalculations';

export interface ChatBackupMemberSnapshot {
  id: string;
  name: string;
}

export interface ChatBackupPayload {
  version: 1;
  app: 'MessLedger';
  messId: string;
  houseName: string;
  inviteCode?: string;
  accountEmail?: string;
  exportedAt: string;
  messageCount: number;
  members: ChatBackupMemberSnapshot[];
  messages: ChatMessage[];
}

export interface ParsedBackupResult {
  valid: boolean;
  payload?: ChatBackupPayload;
  error?: string;
}

export function buildChatBackupPayload(params: {
  messId: string;
  houseName: string;
  inviteCode?: string;
  accountEmail?: string;
  members: Member[];
  messages: ChatMessage[];
  exportedAt?: string;
}): ChatBackupPayload {
  const sortedMessages = [...params.messages].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );

  return {
    version: 1,
    app: 'MessLedger',
    messId: params.messId,
    houseName: params.houseName,
    inviteCode: params.inviteCode,
    accountEmail: params.accountEmail,
    exportedAt: params.exportedAt ?? new Date().toISOString(),
    messageCount: sortedMessages.length,
    members: params.members.map((m) => ({ id: m.id, name: m.name })),
    messages: sortedMessages,
  };
}

export function getChatBackupFileName(houseName: string, messId: string, exportedAt?: string): string {
  const safeHouse = houseName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'mess';
  const datePart = (exportedAt ?? new Date().toISOString()).slice(0, 10);
  const safeMessId = messId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `messledger-chat-${safeHouse}-${safeMessId}-${datePart}.json`;
}

export function getDriveBackupFileName(messId: string): string {
  const safeMessId = messId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `messledger-chat-backup-${safeMessId}.json`;
}

export function parseChatBackupJson(rawText: string): ParsedBackupResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { valid: false, error: 'Backup file is not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, error: 'Invalid chat backup format.' };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.app !== 'MessLedger' || obj.version !== 1 || !Array.isArray(obj.messages)) {
    return { valid: false, error: 'This file is not a valid MessLedger chat backup.' };
  }

  const validMessages: ChatMessage[] = [];
  for (const item of obj.messages) {
    if (!item || typeof item !== 'object') continue;
    const msg = item as Record<string, unknown>;
    const body = typeof msg.body === 'string' ? msg.body : '';
    const imageUrl = typeof msg.imageUrl === 'string' && msg.imageUrl.trim() ? msg.imageUrl.trim() : undefined;
    const check = validateChatMessageInput({ body, imageUrl });
    if (!check.valid) continue;

    const createdAtRaw = typeof msg.createdAt === 'string' ? msg.createdAt : '';
    const parsedTime = Date.parse(createdAtRaw);
    const createdAt = Number.isFinite(parsedTime)
      ? new Date(parsedTime).toISOString()
      : new Date().toISOString();

    validMessages.push({
      id: typeof msg.id === 'string' && msg.id ? msg.id : `restored-${validMessages.length + 1}`,
      messId: typeof msg.messId === 'string' && msg.messId ? msg.messId : String(obj.messId ?? ''),
      senderMemberId:
        typeof msg.senderMemberId === 'string' && msg.senderMemberId
          ? msg.senderMemberId
          : '0',
      body: body.trim(),
      imageUrl,
      replyToMessageId:
        typeof msg.replyToMessageId === 'string' && msg.replyToMessageId
          ? msg.replyToMessageId
          : undefined,
      createdAt,
    });
  }

  if (validMessages.length === 0 && obj.messages.length > 0) {
    return { valid: false, error: 'No valid chat messages found in backup file.' };
  }

  const members: ChatBackupMemberSnapshot[] = Array.isArray(obj.members)
    ? obj.members
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .map((m) => ({
          id: String(m.id ?? ''),
          name: String(m.name ?? 'Housemate'),
        }))
        .filter((m) => m.id.length > 0)
    : [];

  return {
    valid: true,
    payload: {
      version: 1,
      app: 'MessLedger',
      messId: String(obj.messId ?? ''),
      houseName: typeof obj.houseName === 'string' && obj.houseName.trim() ? obj.houseName.trim() : 'Mess Chat',
      inviteCode: typeof obj.inviteCode === 'string' ? obj.inviteCode : undefined,
      accountEmail: typeof msgEmail(obj.accountEmail),
      exportedAt:
        typeof obj.exportedAt === 'string' && Number.isFinite(Date.parse(obj.exportedAt))
          ? obj.exportedAt
          : new Date().toISOString(),
      messageCount: validMessages.length,
      members,
      messages: validMessages,
    },
  };
}

function msgEmail(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function formatChatBackupTranscript(payload: ChatBackupPayload): string {
  const memberNames = new Map(payload.members.map((m) => [m.id, m.name]));
  const lines: string[] = [
    `MessLedger Chat Backup — ${payload.houseName}`,
    `Exported: ${new Date(payload.exportedAt).toLocaleString('en-US')}`,
    `Total Messages: ${payload.messages.length}`,
    payload.accountEmail ? `Account Email: ${payload.accountEmail}` : '',
    '----------------------------------------',
    '',
  ].filter(Boolean);

  for (const msg of payload.messages) {
    const sender = memberNames.get(msg.senderMemberId) ?? 'Housemate';
    const stamp = `${msg.createdAt.slice(0, 10)} ${formatChatTime(msg.createdAt)}`;
    const content = [msg.body, msg.imageUrl ? '[Photo attached in JSON backup]' : '']
      .filter(Boolean)
      .join(' ');
    lines.push(`[${stamp}] ${sender}: ${content}`);
  }

  return lines.join('\n');
}

export function formatBackupByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function buildMessageDedupeKey(input: {
  senderMemberId: string;
  createdAt: string;
  body: string;
  hasImage?: boolean;
}): string {
  const tsMs = Date.parse(input.createdAt);
  const roundedSec = Number.isFinite(tsMs) ? Math.floor(tsMs / 1000) : 0;
  return `${input.senderMemberId}|${roundedSec}|${input.body.trim()}|${input.hasImage ? '1' : '0'}`;
}

export interface LocalAutoBackupPolicyInput {
  storedPreference: string | null;
  isGoogleSignedIn: boolean;
  hasGoogleBackup: boolean;
}

export function canDisablePhoneAutoBackup(input: {
  isGoogleSignedIn: boolean;
  hasGoogleBackup: boolean;
}): boolean {
  return Boolean(input.isGoogleSignedIn || input.hasGoogleBackup);
}

export function resolveEffectiveAutoLocalBackup(input: LocalAutoBackupPolicyInput): boolean {
  if (!canDisablePhoneAutoBackup(input)) {
    return true;
  }
  return input.storedPreference !== 'false';
}
