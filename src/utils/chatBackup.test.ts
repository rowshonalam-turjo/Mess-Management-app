import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChatBackupPayload,
  buildMessageDedupeKey,
  canDisablePhoneAutoBackup,
  formatBackupByteSize,
  formatChatBackupTranscript,
  getChatBackupFileName,
  getDriveBackupFileName,
  parseChatBackupJson,
  resolveEffectiveAutoLocalBackup,
} from './chatBackup';

test('buildChatBackupPayload sorts messages chronologically and captures metadata', () => {
  const payload = buildChatBackupPayload({
    messId: '42',
    houseName: 'Greenview Mess',
    inviteCode: 'MESS-1234',
    accountEmail: 'ratutorial535@gmail.com',
    members: [
      { id: '1', name: 'Rowshon', room: '1A', role: 'super_admin', active: true },
      { id: '2', name: 'Rajib', room: '1B', role: 'member', active: true },
    ],
    messages: [
      {
        id: '11',
        messId: '42',
        senderMemberId: '2',
        body: 'Second message',
        createdAt: '2026-11-23T10:05:00.000Z',
      },
      {
        id: '10',
        messId: '42',
        senderMemberId: '1',
        body: 'First message',
        createdAt: '2026-11-23T10:00:00.000Z',
      },
    ],
    exportedAt: '2026-11-23T12:00:00.000Z',
  });

  assert.equal(payload.version, 1);
  assert.equal(payload.app, 'MessLedger');
  assert.equal(payload.messageCount, 2);
  assert.equal(payload.messages[0].id, '10');
  assert.equal(payload.messages[1].id, '11');
  assert.equal(payload.accountEmail, 'ratutorial535@gmail.com');
});

test('parseChatBackupJson validates valid MessLedger backup and rejects invalid payloads', () => {
  const payload = buildChatBackupPayload({
    messId: '7',
    houseName: 'North Wing',
    members: [{ id: '1', name: 'Amina', room: '2A', role: 'member', active: true }],
    messages: [
      {
        id: '99',
        messId: '7',
        senderMemberId: '1',
        body: 'Bazar done!',
        createdAt: '2026-11-23T09:15:00.000Z',
      },
    ],
  });

  const ok = parseChatBackupJson(JSON.stringify(payload));
  assert.equal(ok.valid, true);
  assert.equal(ok.payload?.messages.length, 1);
  assert.equal(ok.payload?.messages[0].body, 'Bazar done!');

  assert.equal(parseChatBackupJson('not json').valid, false);
  assert.equal(parseChatBackupJson(JSON.stringify({ hello: 'world' })).valid, false);
});

test('formatChatBackupTranscript and filename helpers produce safe output', () => {
  const payload = buildChatBackupPayload({
    messId: '15',
    houseName: 'Emerald House 4B!',
    accountEmail: 'user@gmail.com',
    members: [{ id: '3', name: 'Nabil', room: '4B', role: 'member', active: true }],
    messages: [
      {
        id: '1',
        messId: '15',
        senderMemberId: '3',
        body: 'Bringing fish today',
        createdAt: '2026-11-23T08:30:00.000Z',
      },
    ],
    exportedAt: '2026-11-23T11:00:00.000Z',
  });

  const transcript = formatChatBackupTranscript(payload);
  assert.match(transcript, /Emerald House 4B!/);
  assert.match(transcript, /Nabil: Bringing fish today/);
  assert.equal(
    getChatBackupFileName('Emerald House 4B!', '15', '2026-11-23T11:00:00.000Z'),
    'messledger-chat-emerald-house-4b-15-2026-11-23.json',
  );
  assert.equal(getDriveBackupFileName('15'), 'messledger-chat-backup-15.json');
  assert.equal(formatBackupByteSize(2048), '2.0 KB');
});

test('buildMessageDedupeKey matches identical timestamps and bodies within the same second', () => {
  const k1 = buildMessageDedupeKey({
    senderMemberId: '5',
    createdAt: '2026-11-23T10:00:00.120Z',
    body: 'Hello  ',
    hasImage: false,
  });
  const k2 = buildMessageDedupeKey({
    senderMemberId: '5',
    createdAt: '2026-11-23T10:00:00.900Z',
    body: 'Hello',
    hasImage: false,
  });
  assert.equal(k1, k2);
});

test('phone auto-backup stays forced ON until Google sign-in or Google backup exists', () => {
  assert.equal(
    canDisablePhoneAutoBackup({ isGoogleSignedIn: false, hasGoogleBackup: false }),
    false,
  );
  assert.equal(
    resolveEffectiveAutoLocalBackup({
      storedPreference: null,
      isGoogleSignedIn: false,
      hasGoogleBackup: false,
    }),
    true,
  );
  assert.equal(
    resolveEffectiveAutoLocalBackup({
      storedPreference: 'false',
      isGoogleSignedIn: false,
      hasGoogleBackup: false,
    }),
    true,
  );

  assert.equal(
    canDisablePhoneAutoBackup({ isGoogleSignedIn: true, hasGoogleBackup: false }),
    true,
  );
  assert.equal(
    canDisablePhoneAutoBackup({ isGoogleSignedIn: false, hasGoogleBackup: true }),
    true,
  );
  assert.equal(
    resolveEffectiveAutoLocalBackup({
      storedPreference: null,
      isGoogleSignedIn: true,
      hasGoogleBackup: false,
    }),
    true,
  );
  assert.equal(
    resolveEffectiveAutoLocalBackup({
      storedPreference: 'false',
      isGoogleSignedIn: true,
      hasGoogleBackup: false,
    }),
    false,
  );
  assert.equal(
    resolveEffectiveAutoLocalBackup({
      storedPreference: 'false',
      isGoogleSignedIn: false,
      hasGoogleBackup: true,
    }),
    false,
  );
});
