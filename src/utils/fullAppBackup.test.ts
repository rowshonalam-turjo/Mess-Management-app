import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage, MessState } from '../types/mess';
import {
  buildFullAppBackupPayload,
  formatFullAppBackupEmailText,
  getFullAppDriveBackupFileName,
  getFullAppLocalFileName,
  parseFullAppBackupJson,
} from './fullAppBackup';

const sampleState: MessState = {
  messId: 'mess_abc123',
  inviteCode: 'MESS-99AA11',
  houseName: 'Emerald Villa 3B',
  monthLabel: 'November 2026',
  currency: 'BDT',
  activeMemberId: 'mem_1',
  selectedDate: '2026-11-24',
  completedDates: ['2026-11-23'],
  members: [
    { id: 'mem_1', name: 'Rowshon', room: '1A', role: 'super_admin', active: true },
    { id: 'mem_2', name: 'Tariq', room: '1B', role: 'member', active: true },
  ],
  meals: [
    { date: '2026-11-23', memberId: 'mem_1', breakfast: 1, lunch: 1, dinner: 1, guests: 0 },
    { date: '2026-11-23', memberId: 'mem_2', breakfast: 0, lunch: 1, dinner: 1, guests: 1 },
  ],
  expenses: [
    {
      id: 'exp_1',
      date: '2026-11-23',
      description: 'Fish & vegetables',
      amount: 1200,
      category: 'produce',
      paidByMemberId: 'mem_1',
      source: 'personal',
      status: 'approved',
    },
  ],
  deposits: [
    {
      id: 'dep_1',
      date: '2026-11-20',
      memberId: 'mem_2',
      amount: 1500,
      method: 'bkash' as unknown as 'wallet',
    },
  ],
  fixedBills: [
    {
      id: 'bill_1',
      date: '2026-11-01',
      memberId: 'mem_2',
      billType: 'seat_rent',
      amount: 3500,
      note: 'November seat',
      paid: true,
      paymentMethod: 'online',
      paidDate: '2026-11-05',
    },
    {
      id: 'bill_2',
      date: '2026-11-01',
      memberId: 'mem_2',
      billType: 'khala_bill',
      amount: 700,
    },
  ],
};

const sampleMessages: ChatMessage[] = [
  {
    id: 'msg_1',
    messId: 'mess_abc123',
    senderMemberId: 'mem_1',
    body: 'Bazar added for today!',
    createdAt: '2026-11-24T10:00:00.000Z',
  },
];

test('buildFullAppBackupPayload and parseFullAppBackupJson round-trip all app entities', () => {
  const payload = buildFullAppBackupPayload({
    state: sampleState,
    chatMessages: sampleMessages,
    accountEmail: 'ratutorial535@gmail.com',
    exportedAt: '2026-11-24T11:00:00.000Z',
  });

  assert.equal(payload.kind, 'full_app');
  assert.equal(payload.members.length, 2);
  assert.equal(payload.meals.length, 2);
  assert.equal(payload.expenses.length, 1);
  assert.equal(payload.deposits.length, 1);
  assert.equal(payload.fixedBills?.length, 2);
  assert.equal(payload.chatMessages.length, 1);

  const parsed = parseFullAppBackupJson(JSON.stringify(payload));
  assert.equal(parsed.valid, true);
  assert.equal(parsed.payload?.houseName, 'Emerald Villa 3B');
  assert.equal(parsed.payload?.meals.length, 2);
  assert.equal(parsed.payload?.expenses[0].amount, 1200);
  assert.equal(parsed.payload?.deposits[0].method, 'cash');
  assert.equal(parsed.payload?.fixedBills?.length, 2);
  assert.equal(parsed.payload?.fixedBills?.[0].billType, 'seat_rent');
  assert.equal(parsed.payload?.fixedBills?.[0].paid, true);
  assert.equal(parsed.payload?.fixedBills?.[0].paymentMethod, 'online');
  assert.equal(parsed.payload?.fixedBills?.[0].paidDate, '2026-11-05');
  assert.equal(parsed.payload?.fixedBills?.[1].billType, 'khala_bill');
  assert.equal(parsed.payload?.fixedBills?.[1].paid, undefined);
  assert.equal(parsed.payload?.chatMessages[0].body, 'Bazar added for today!');
});

test('parseFullAppBackupJson rejects chat-only backups and invalid JSON', () => {
  assert.equal(parseFullAppBackupJson('{bad json').valid, false);
  assert.equal(
    parseFullAppBackupJson(JSON.stringify({ app: 'MessLedger', version: 1, messages: [] })).valid,
    false,
  );
});

test('formatFullAppBackupEmailText and filename helpers produce readable summary', () => {
  const payload = buildFullAppBackupPayload({
    state: sampleState,
    chatMessages: sampleMessages,
    accountEmail: 'ratutorial535@gmail.com',
    exportedAt: '2026-11-24T11:00:00.000Z',
  });

  const text = formatFullAppBackupEmailText(payload);
  assert.match(text, /Emerald Villa 3B/);
  assert.match(text, /Total Meals: 6/);
  assert.match(text, /Rowshon/);
  assert.match(text, /Tariq/);
  assert.equal(getFullAppDriveBackupFileName(), 'messledger-full-app-backup.json');
  assert.equal(
    getFullAppLocalFileName('Emerald Villa 3B', '2026-11-24T11:00:00.000Z'),
    'messledger-full-backup-emerald-villa-3b-2026-11-24.json',
  );
});
