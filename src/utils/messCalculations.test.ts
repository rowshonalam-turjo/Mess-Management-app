import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDraftDayTotalsToMeals,
  applyWholeDayMealCount,
  buildCalendarMonthGrid,
  buildDateStrip,
  buildFixedBillBatchEntries,
  buildFixedBillBatchFromThreeBoxes,
  buildMergedDayMealEntries,
  buildMessMonthlyBillBatch,
  calculateAllMemberSummaries,
  calculateDailyTotals,
  calculateFixedBillBreakdown,
  calculateMemberBazarStats,
  calculateMessDueTotals,
  calculatePoolSummary,
  calculateSettlementTransfers,
  calculateTotalBazarAmount,
  canApproveExpenseDelete,
  canChangeMemberRole,
  canDeleteChatMessage,
  canEditMemberMeals,
  canManageMess,
  canRequestOrDeleteExpense,
  formatChatDateDivider,
  formatCurrency,
  formatMonthYearLabel,
  generateMessInviteCode,
  getBazarPhotoCutoffDate,
  getCurrentMonthStatementTitle,
  getTodayIsoDate,
  isBazarPhotoWithinRetention,
  mergeChatMessageIdempotent,
  normalizeMessInviteCode,
  normalizePhoneNumber,
  shiftYearMonth,
  summarizeMemberFixedBills,
  validateAvatarUrl,
  validateChatMessageInput,
  validateCreateMessInput,
  validateDayMealsInput,
  validateDepositInput,
  validateExpenseInput,
  validateJoinMessInput,
  validateMemberInput,
  validateReceiptImageUrl,
} from './messCalculations';
import type { MessState } from '../types/mess';

function buildFixtureState(): MessState {
  return {
    houseName: 'House 4B',
    monthLabel: 'Nov 2026',
    currency: 'USD',
    activeMemberId: 'm1',
    selectedDate: '2026-11-19',
    completedDates: [],
    members: [
      { id: 'm1', name: 'Rafi', room: 'Room 1A', role: 'super_admin', active: true },
      { id: 'm2', name: 'Maya', room: 'Room 1B', role: 'manager', active: true },
      { id: 'm3', name: 'Arjun', room: 'Room 2A', role: 'member', active: true },
    ],
    meals: [
      { date: '2026-11-19', memberId: 'm1', breakfast: 1, lunch: 1, dinner: 1, guests: 0 }, // 3
      { date: '2026-11-19', memberId: 'm2', breakfast: 0, lunch: 1, dinner: 1, guests: 0 }, // 2
      { date: '2026-11-19', memberId: 'm3', breakfast: 1, lunch: 2, dinner: 1, guests: 1 }, // 5
    ],
    expenses: [
      {
        id: 'e1',
        date: '2026-11-19',
        description: 'Fresh market produce & rice',
        amount: 60,
        category: 'produce',
        paidByMemberId: 'm2',
        source: 'pool',
        status: 'approved',
      },
      {
        id: 'e2',
        date: '2026-11-19',
        description: 'Chicken & spices',
        amount: 40,
        category: 'protein',
        paidByMemberId: 'm1',
        source: 'personal',
        status: 'approved',
      },
      {
        id: 'e3',
        date: '2026-11-19',
        description: 'Pending olive oil',
        amount: 25,
        category: 'pantry',
        paidByMemberId: 'm3',
        source: 'personal',
        status: 'pending',
      },
    ],
    deposits: [
      { id: 'd1', date: '2026-11-01', memberId: 'm1', amount: 10, method: 'cash' },
      { id: 'd2', date: '2026-11-01', memberId: 'm2', amount: 40, method: 'bank' },
      { id: 'd3', date: '2026-11-01', memberId: 'm3', amount: 20, method: 'wallet' },
    ],
  };
}

test('calculatePoolSummary computes meal rate, approved vs pending expenses, and cash in hand', () => {
  const state = buildFixtureState();
  const pool = calculatePoolSummary(state);

  assert.equal(pool.totalMeals, 10);
  assert.equal(pool.totalApprovedExpenses, 100);
  assert.equal(pool.totalPendingExpenses, 25);
  assert.equal(pool.mealRate, 10);
  assert.equal(pool.totalPoolDeposits, 70);
  assert.equal(pool.poolPaidApprovedExpenses, 60);
  assert.equal(pool.cashInHand, 10);
  assert.equal(pool.personalReimbursements, 40);
});

test('calculatePoolSummary handles zero meals without division by zero', () => {
  const pool = calculatePoolSummary({ meals: [], expenses: [], deposits: [] });
  assert.equal(pool.totalMeals, 0);
  assert.equal(pool.mealRate, 0);
  assert.equal(pool.cashInHand, 0);
});

test('calculateAllMemberSummaries credits approved personal expenses and flags DUE vs AHEAD', () => {
  const state = buildFixtureState();
  const pool = calculatePoolSummary(state);
  const summaries = calculateAllMemberSummaries(state, pool);

  // m1: 3 meals * $10 = $30 cost. Deposits: $10 + $40 personal approved = $50 -> +$20 AHEAD
  const m1 = summaries.find((s) => s.member.id === 'm1')!;
  assert.equal(m1.totalMeals, 3);
  assert.equal(m1.totalContributed, 50);
  assert.equal(m1.mealCost, 30);
  assert.equal(m1.netBalance, 20);
  assert.equal(m1.status, 'AHEAD');

  // m2: 2 meals * $10 = $20 cost. Deposits: $40 -> +$20 AHEAD
  const m2 = summaries.find((s) => s.member.id === 'm2')!;
  assert.equal(m2.netBalance, 20);
  assert.equal(m2.status, 'AHEAD');

  // m3: 5 meals * $10 = $50 cost. Deposits: $20 (pending personal $25 not counted yet) -> -$30 DUE
  const m3 = summaries.find((s) => s.member.id === 'm3')!;
  assert.equal(m3.netBalance, -30);
  assert.equal(m3.status, 'DUE');
});

test('calculateDailyTotals counts active member meal slots accurately', () => {
  const state = buildFixtureState();
  const daily = calculateDailyTotals('2026-11-19', state.meals, state.members);
  assert.equal(daily.breakfast, 2);
  assert.equal(daily.lunch, 4);
  assert.equal(daily.dinner, 3);
  assert.equal(daily.guests, 1);
  assert.equal(daily.total, 10);
  assert.equal(daily.eatingMembers, 3);
});

test('calculateSettlementTransfers computes balanced pool collections and refunds', () => {
  const state = buildFixtureState();
  const pool = calculatePoolSummary(state);
  const summaries = calculateAllMemberSummaries(state, pool);
  const transfers = calculateSettlementTransfers(summaries);

  // m3 pays $30 to Mess Pool; Mess Pool refunds $20 to m1 and $20 to m2 (using $10 cash in hand + $30 collected)
  const collected = transfers
    .filter((t) => t.toName === 'Mess Pool')
    .reduce((acc, t) => acc + t.amount, 0);
  const refunded = transfers
    .filter((t) => t.fromName === 'Mess Pool')
    .reduce((acc, t) => acc + t.amount, 0);

  assert.equal(collected, 30);
  assert.equal(refunded, 40);
  assert.equal(refunded - collected, pool.cashInHand);
});

test('validators reject empty descriptions, invalid amounts, missing members, and bad emails', () => {
  assert.equal(validateExpenseInput({ description: 'a', amount: '15', paidByMemberId: 'm1' }).valid, false);
  assert.equal(validateExpenseInput({ description: 'Rice', amount: '-5', paidByMemberId: 'm1' }).valid, false);
  assert.equal(validateExpenseInput({ description: 'Rice', amount: '24.5', paidByMemberId: 'm1' }).valid, true);

  assert.equal(validateDepositInput({ memberId: '', amount: '50' }).valid, false);
  assert.equal(validateDepositInput({ memberId: 'm1', amount: '0' }).valid, false);
  assert.equal(validateDepositInput({ memberId: 'm1', amount: '50' }).valid, true);

  assert.equal(validateMemberInput({ name: 'J', room: '1A' }).valid, false);
  assert.equal(validateMemberInput({ name: 'Jules', room: '' }).valid, false);
  assert.equal(validateMemberInput({ name: 'Jules', room: '3B', email: 'not-an-email' }).valid, false);
  assert.equal(validateMemberInput({ name: 'Jules', room: '3B', email: 'jules@example.com' }).valid, true);
  assert.equal(validateMemberInput({ name: 'Jules', room: '3B', phone: '01712345' }).valid, false);
  assert.equal(validateMemberInput({ name: 'Jules', room: '3B', phone: '+880 1712-345678' }).valid, true);
});

test('normalizePhoneNumber strips formatting and enforces E.164 country code', () => {
  assert.equal(normalizePhoneNumber('+880 1712-345 678'), '+8801712345678');
  assert.equal(normalizePhoneNumber('+1 (415) 555-0199'), '+14155550199');
  assert.equal(normalizePhoneNumber('01712345678'), null);
  assert.equal(normalizePhoneNumber(''), null);
});

test('canChangeMemberRole enforces super_admin permissions and prevents removing last super_admin', () => {
  const state = buildFixtureState();
  assert.equal(canChangeMemberRole('manager', state.members, 'm3', 'manager').valid, false);
  assert.equal(canChangeMemberRole('member', state.members, 'm3', 'manager').valid, false);
  assert.equal(canChangeMemberRole('super_admin', state.members, 'm1', 'member').valid, false);
  assert.equal(canChangeMemberRole('super_admin', state.members, 'm3', 'manager').valid, true);
  assert.equal(canChangeMemberRole('super_admin', state.members, 'm2', 'super_admin').valid, true);
});

test('formatCurrency formats positive, negative, and signed values in BDT', () => {
  assert.equal(formatCurrency(125.5, 'BDT'), '৳125.50');
  assert.equal(formatCurrency(125.5, 'BDT', true), '+৳125.50');
  assert.equal(formatCurrency(-42.1, 'BDT'), '-৳42.10');
  assert.equal(formatCurrency(125.5, 'USD'), '$125.50');
});

test('buildDateStrip generates 9 consecutive dates centered near anchor date', () => {
  const strip = buildDateStrip('2026-11-19');
  assert.equal(strip.length, 9);
  assert.equal(strip[0], '2026-11-13');
  assert.equal(strip[6], '2026-11-19');
  assert.equal(strip[8], '2026-11-21');
  assert.match(getTodayIsoDate(new Date(Date.UTC(2026, 10, 19))), /^\d{4}-\d{2}-\d{2}$/);
});

test('validateCreateMessInput validates mess name and optional room label', () => {
  assert.equal(validateCreateMessInput({ houseName: 'A' }).valid, false);
  assert.equal(validateCreateMessInput({ houseName: '   ' }).valid, false);
  assert.equal(validateCreateMessInput({ houseName: 'Greenview Mess 4B', room: 'Suite 1' }).valid, true);
  assert.equal(validateCreateMessInput({ houseName: 'Greenview Mess 4B' }).valid, true);
});

test('Mess ID generation, normalization, and join validation work accurately', () => {
  const code = generateMessInviteCode();
  assert.match(code, /^MESS-[A-Z0-9]{6}$/);
  assert.equal(normalizeMessInviteCode('  mess-7k3p9q '), 'MESS-7K3P9Q');
  assert.equal(validateJoinMessInput({ inviteCode: 'ab' }).valid, false);
  assert.equal(validateJoinMessInput({ inviteCode: 'mess-7k3p9q', room: 'Room 2B' }).valid, true);
});

test('canEditMemberMeals allows only super_admin and manager, and blocks regular members', () => {
  const state = buildFixtureState();
  const superAdmin = state.members.find((m) => m.role === 'super_admin');
  const manager = state.members.find((m) => m.role === 'manager');
  const regularMember = state.members.find((m) => m.role === 'member');

  assert.equal(canEditMemberMeals(superAdmin, 'm3'), true);
  assert.equal(canEditMemberMeals(manager, 'm1'), true);
  assert.equal(canEditMemberMeals(regularMember, 'm3'), false);
  assert.equal(canEditMemberMeals(regularMember, 'm1'), false);
  assert.equal(canEditMemberMeals(undefined, 'm1'), false);
});

test('applyWholeDayMealCount maps whole-day meal counts cleanly and validateDayMealsInput checks bounds', () => {
  assert.deepEqual(applyWholeDayMealCount(0), { breakfast: 0, lunch: 0, dinner: 0, guests: 0 });
  assert.deepEqual(applyWholeDayMealCount(1), { breakfast: 0, lunch: 1, dinner: 0, guests: 0 });
  assert.deepEqual(applyWholeDayMealCount(2), { breakfast: 0, lunch: 1, dinner: 1, guests: 0 });
  assert.deepEqual(applyWholeDayMealCount(3), { breakfast: 1, lunch: 1, dinner: 1, guests: 0 });
  assert.deepEqual(applyWholeDayMealCount(5), { breakfast: 1, lunch: 1, dinner: 1, guests: 2 });

  assert.equal(
    validateDayMealsInput('2026-11-19', [
      { memberId: 'm1', breakfast: 1, lunch: 1, dinner: 1, guests: 0 },
    ]).valid,
    true,
  );
  assert.equal(
    validateDayMealsInput('bad-date', [
      { memberId: 'm1', breakfast: 1, lunch: 1, dinner: 1, guests: 0 },
    ]).valid,
    false,
  );
  assert.equal(
    validateDayMealsInput('2026-11-19', [
      { memberId: 'm1', breakfast: -1, lunch: 1, dinner: 1, guests: 0 },
    ]).valid,
    false,
  );
});

test('buildCalendarMonthGrid and shiftYearMonth build accurate Sun-Sat month grids', () => {
  assert.equal(formatMonthYearLabel('2026-11'), 'November 2026');
  assert.equal(getCurrentMonthStatementTitle(new Date(2026, 10, 29)), 'November 2026 Statement');
  assert.equal(getCurrentMonthStatementTitle(new Date(2026, 11, 1)), 'December 2026 Statement');
  assert.equal(shiftYearMonth('2026-12', 1), '2027-01');
  assert.equal(shiftYearMonth('2026-01', -1), '2025-12');

  // Nov 1, 2026 is a Sunday (offset 0), 30 days -> 35 cells (5 weeks)
  const novGrid = buildCalendarMonthGrid('2026-11');
  assert.equal(novGrid.length, 35);
  assert.equal(novGrid[0], '2026-11-01');
  assert.equal(novGrid[29], '2026-11-30');
  assert.equal(novGrid[30], null);
});

test('validateAvatarUrl accepts safe data images, https URLs, and null, while rejecting unsafe or oversized payloads', () => {
  assert.equal(validateAvatarUrl(null).valid, true);
  assert.equal(validateAvatarUrl('').valid, true);
  assert.equal(validateAvatarUrl('https://example.com/avatar.jpg').valid, true);
  assert.equal(validateAvatarUrl('data:image/png;base64,iVBORw0KGgo=').valid, true);
  assert.equal(validateAvatarUrl('data:text/html;base64,PHNjcmlwdD4=').valid, false);
  assert.equal(validateAvatarUrl('javascript:alert(1)').valid, false);
  assert.equal(validateAvatarUrl(`data:image/jpeg;base64,${'A'.repeat(460_000)}`).valid, false);
});

test('daily bazar delete option belongs only to owner and requires admin/super_admin permission', () => {
  const state = buildFixtureState();
  const superAdmin = state.members.find((m) => m.role === 'super_admin')!;
  const manager = state.members.find((m) => m.role === 'manager')!;
  const regularMember = state.members.find((m) => m.role === 'member')!;

  const memberExpense = {
    paidByMemberId: regularMember.id,
    deleteRequested: false,
  };
  const requestedMemberExpense = {
    paidByMemberId: regularMember.id,
    deleteRequested: true,
  };

  // Only the bazar owner has the delete / request delete option
  assert.equal(canRequestOrDeleteExpense(regularMember, memberExpense), true);
  assert.equal(canRequestOrDeleteExpense(manager, memberExpense), false);
  assert.equal(canRequestOrDeleteExpense(superAdmin, memberExpense), false);

  // Admin and Super Admin can approve/reject delete ONLY once owner requested deletion
  assert.equal(canApproveExpenseDelete(manager, memberExpense), false);
  assert.equal(canApproveExpenseDelete(manager, requestedMemberExpense), true);
  assert.equal(canApproveExpenseDelete(superAdmin, requestedMemberExpense), true);
  assert.equal(canApproveExpenseDelete(regularMember, requestedMemberExpense), false);

  // Bazar receipt photo validation allows photo-only daily bazar and rejects bad formats
  assert.equal(validateReceiptImageUrl('data:image/webp;base64,UklGRh4=').valid, true);
  assert.equal(validateReceiptImageUrl('javascript:alert(1)').valid, false);
  assert.equal(
    validateExpenseInput({
      description: '',
      amount: '250',
      paidByMemberId: regularMember.id,
      receiptUrl: 'data:image/jpeg;base64,/9j/4AAQ',
    }).valid,
    true,
  );

  // Bazar amount is strictly mandatory even when a photo and description are provided
  assert.equal(
    validateExpenseInput({
      description: 'Fish & rice',
      amount: '',
      paidByMemberId: regularMember.id,
      receiptUrl: 'data:image/jpeg;base64,/9j/4AAQ',
    }).valid,
    false,
  );
  assert.equal(
    validateExpenseInput({
      description: 'Fish & rice',
      amount: '   ',
      paidByMemberId: regularMember.id,
    }).valid,
    false,
  );
  assert.equal(
    validateExpenseInput({
      description: 'Fish & rice',
      amount: '0',
      paidByMemberId: regularMember.id,
    }).valid,
    false,
  );
});

test('2-month bazar photo retention keeps last 2 calendar months and prunes older months', () => {
  const novRef = new Date(2026, 10, 23); // Nov 23, 2026 -> keeps 2026-10 and 2026-11
  assert.equal(getBazarPhotoCutoffDate(novRef), '2026-10-01');
  assert.equal(isBazarPhotoWithinRetention('2026-11-23', novRef), true);
  assert.equal(isBazarPhotoWithinRetention('2026-10-01', novRef), true);
  assert.equal(isBazarPhotoWithinRetention('2026-09-30', novRef), false);
  assert.equal(isBazarPhotoWithinRetention('2025-11-23', novRef), false);
  assert.equal(isBazarPhotoWithinRetention('invalid-date', novRef), false);

  // Handles year boundary: Jan 2026 keeps Dec 2025 & Jan 2026
  const janRef = new Date(2026, 0, 15);
  assert.equal(getBazarPhotoCutoffDate(janRef), '2025-12-01');
  assert.equal(isBazarPhotoWithinRetention('2025-12-31', janRef), true);
  assert.equal(isBazarPhotoWithinRetention('2025-11-30', janRef), false);
});

test('calculateTotalBazarAmount sums approved and pending bazar entries', () => {
  const state = buildFixtureState();
  const pool = calculatePoolSummary(state);
  assert.equal(calculateTotalBazarAmount(pool), 125);
});

test('chat validation, idempotent merge, delete permissions, and date dividers behave accurately', () => {
  assert.equal(validateChatMessageInput({ body: '   ' }).valid, false);
  assert.equal(validateChatMessageInput({ body: 'Ajke bazar ke korbe?' }).valid, true);
  assert.equal(
    validateChatMessageInput({ body: '', imageUrl: 'data:image/png;base64,iVBORw0KGgo=' }).valid,
    true,
  );
  assert.equal(validateChatMessageInput({ body: 'a'.repeat(2001) }).valid, false);

  const state = buildFixtureState();
  const superAdmin = state.members.find((m) => m.role === 'super_admin')!;
  const manager = state.members.find((m) => m.role === 'manager')!;
  const member = state.members.find((m) => m.role === 'member')!;

  assert.equal(canDeleteChatMessage(member, { senderMemberId: member.id }), true);
  assert.equal(canDeleteChatMessage(manager, { senderMemberId: member.id }), false);
  assert.equal(canDeleteChatMessage(superAdmin, { senderMemberId: member.id }), true);

  const msg1 = {
    id: '10',
    messId: '1',
    senderMemberId: member.id,
    body: 'First',
    createdAt: '2026-11-23T10:00:00.000Z',
  };
  const msg2 = {
    id: '11',
    messId: '1',
    senderMemberId: manager.id,
    body: 'Second',
    createdAt: '2026-11-23T10:05:00.000Z',
  };
  const merged = mergeChatMessageIdempotent(mergeChatMessageIdempotent([msg2], msg1), msg1);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, '10');
  assert.equal(merged[1].id, '11');

  const now = new Date(2026, 10, 23, 12, 0, 0);
  assert.equal(formatChatDateDivider(new Date(2026, 10, 23, 9, 0, 0).toISOString(), now), 'Today');
  assert.equal(
    formatChatDateDivider(new Date(2026, 10, 22, 9, 0, 0).toISOString(), now),
    'Yesterday',
  );
});

test('calculateMemberBazarStats and calculateMessDueTotals compute bazar shares and dues accurately', () => {
  const state = buildFixtureState();
  const bazarStats = calculateMemberBazarStats(state.members, state.expenses);

  // m2 did $60 pool approved, m1 did $40 personal approved, m3 did $25 personal pending -> total $125
  assert.equal(bazarStats[0].member.id, 'm2');
  assert.equal(bazarStats[0].totalBazarAmount, 60);
  assert.equal(bazarStats[0].poolPaidAmount, 60);
  assert.equal(bazarStats[0].sharePercent, 48);

  assert.equal(bazarStats[1].member.id, 'm1');
  assert.equal(bazarStats[1].totalBazarAmount, 40);
  assert.equal(bazarStats[1].personalPaidAmount, 40);
  assert.equal(bazarStats[1].sharePercent, 32);

  assert.equal(bazarStats[2].member.id, 'm3');
  assert.equal(bazarStats[2].approvedAmount, 0);
  assert.equal(bazarStats[2].pendingAmount, 25);
  assert.equal(bazarStats[2].totalBazarAmount, 25);
  assert.equal(bazarStats[2].sharePercent, 20);

  const pool = calculatePoolSummary(state);
  const summaries = calculateAllMemberSummaries(state, pool);
  const dues = calculateMessDueTotals(summaries);

  assert.equal(dues.totalDueToCollect, 30);
  assert.equal(dues.dueMemberCount, 1);
  assert.equal(dues.totalAheadPayable, 40);
  assert.equal(dues.aheadMemberCount, 2);
  assert.equal(dues.settledMemberCount, 0);
});

test('fixed bills (seat rent, service charge, khala bill) deduct member balances without changing meal rate or pool cash', () => {
  const baseState = buildFixtureState();
  const withBills: MessState = {
    ...baseState,
    fixedBills: [
      { id: 'bill_1', date: '2026-11-01', memberId: 'm1', billType: 'seat_rent', amount: 30 },
      { id: 'bill_2', date: '2026-11-01', memberId: 'm1', billType: 'service_charge', amount: 5 },
      { id: 'bill_3', date: '2026-11-01', memberId: 'm3', billType: 'khala_bill', amount: 10 },
    ],
  };

  const basePool = calculatePoolSummary(baseState);
  const billsPool = calculatePoolSummary(withBills);
  assert.equal(billsPool.mealRate, basePool.mealRate);
  assert.equal(billsPool.cashInHand, basePool.cashInHand);
  assert.equal(billsPool.totalFixedBills, 45);

  const breakdown = calculateFixedBillBreakdown(withBills.fixedBills);
  assert.equal(breakdown.seatRentTotal, 30);
  assert.equal(breakdown.serviceChargeTotal, 5);
  assert.equal(breakdown.khalaBillTotal, 10);
  assert.equal(breakdown.grandTotal, 45);

  const summaries = calculateAllMemberSummaries(withBills, billsPool);
  // m1 had +20 ahead, minus 35 fixed bills -> -15 DUE
  const m1 = summaries.find((s) => s.member.id === 'm1')!;
  assert.equal(m1.seatRent, 30);
  assert.equal(m1.serviceCharge, 5);
  assert.equal(m1.khalaBill, 0);
  assert.equal(m1.fixedBillsTotal, 35);
  assert.equal(m1.netBalance, -15);
  assert.equal(m1.status, 'DUE');

  // m3 had -30 due, minus 10 khala bill -> -40 DUE
  const m3 = summaries.find((s) => s.member.id === 'm3')!;
  assert.equal(m3.khalaBill, 10);
  assert.equal(m3.fixedBillsTotal, 10);
  assert.equal(m3.netBalance, -40);
});

test('buildFixedBillBatchEntries supports per_member and exact-cent split_equally, and only managers can manage bills', () => {
  assert.equal(canManageMess('super_admin'), true);
  assert.equal(canManageMess('manager'), true);
  assert.equal(canManageMess('member'), false);

  assert.equal(
    buildFixedBillBatchEntries({
      memberIds: [],
      seatRent: '3000',
      splitMode: 'per_member',
    }).valid,
    false,
  );
  assert.equal(
    buildFixedBillBatchEntries({
      memberIds: ['m1', 'm2'],
      seatRent: '0',
      serviceCharge: '',
      khalaBill: '',
      splitMode: 'per_member',
    }).valid,
    false,
  );
  assert.equal(
    buildFixedBillBatchEntries({
      memberIds: ['m1', 'm2'],
      seatRent: '-100',
      splitMode: 'per_member',
    }).valid,
    false,
  );

  const perMember = buildFixedBillBatchEntries({
    memberIds: ['m1', 'm2'],
    seatRent: '3500',
    serviceCharge: '500',
    khalaBill: '700',
    splitMode: 'per_member',
  });
  assert.equal(perMember.valid, true);
  assert.equal(perMember.entries.length, 6);
  assert.equal(perMember.totalAmount, 9400);
  assert.equal(perMember.perMemberEstimate, 4700);

  // Split 100.00 across 3 members -> 33.34 + 33.33 + 33.33 = 100.00 exactly
  const splitEqual = buildFixedBillBatchEntries({
    memberIds: ['m1', 'm2', 'm3'],
    khalaBill: '100',
    splitMode: 'split_equally',
  });
  assert.equal(splitEqual.valid, true);
  assert.equal(splitEqual.entries.length, 3);
  assert.equal(splitEqual.entries[0].amount, 33.34);
  assert.equal(splitEqual.entries[1].amount, 33.33);
  assert.equal(splitEqual.entries[2].amount, 33.33);
  assert.equal(splitEqual.totalAmount, 100);
});

test('buildMessMonthlyBillBatch divides Total Service Charge across active members and applies 50% Khala Bill under 15 meals', () => {
  const members = [
    { id: 'm1', name: 'Rowshon', room: '1A', role: 'super_admin' as const, active: true },
    { id: 'm2', name: 'Tariq', room: '1B', role: 'manager' as const, active: true },
    { id: 'm3', name: 'Arjun', room: '2A', role: 'member' as const, active: true },
    { id: 'm4', name: 'Paused User', room: '2B', role: 'member' as const, active: false },
  ];
  const meals = [
    // m1: 15 meals -> full 100% Khala
    { date: '2026-11-01', memberId: 'm1', breakfast: 5, lunch: 5, dinner: 5, guests: 0 },
    // m2: 14 meals -> < 15 meals -> 50% Khala
    { date: '2026-11-01', memberId: 'm2', breakfast: 4, lunch: 5, dinner: 5, guests: 0 },
    // m3: 20 meals -> full 100% Khala
    { date: '2026-11-01', memberId: 'm3', breakfast: 5, lunch: 8, dinner: 7, guests: 0 },
    // m4: paused -> excluded from Service Charge and Khala Bill
    { date: '2026-11-01', memberId: 'm4', breakfast: 0, lunch: 0, dinner: 0, guests: 0 },
  ];

  const res = buildMessMonthlyBillBatch({
    members,
    meals,
    seatRentByMember: {
      m1: '3500',
      m2: '3000',
      m3: '3000',
    },
    totalServiceCharge: '100',
    khalaBillPerMember: '800',
  });

  assert.equal(res.valid, true);
  assert.equal(res.activeMemberCount, 3);
  assert.equal(res.totalSeatRent, 9500);
  assert.equal(res.totalServiceCharge, 100);
  // m1: 800 (15 meals), m2: 400 (14 meals -> 50%), m3: 800 (20 meals) => 2000
  assert.equal(res.totalKhalaBill, 2000);
  assert.equal(res.grandTotal, 11600);

  const p1 = res.memberPreviews.find((p) => p.member.id === 'm1')!;
  assert.equal(p1.seatRent, 3500);
  assert.equal(p1.serviceCharge, 33.34);
  assert.equal(p1.khalaBill, 800);
  assert.equal(p1.khalaDiscountApplied, false);

  const p2 = res.memberPreviews.find((p) => p.member.id === 'm2')!;
  assert.equal(p2.seatRent, 3000);
  assert.equal(p2.serviceCharge, 33.33);
  assert.equal(p2.khalaBill, 400);
  assert.equal(p2.khalaDiscountApplied, true);

  const p3 = res.memberPreviews.find((p) => p.member.id === 'm3')!;
  assert.equal(p3.seatRent, 3000);
  assert.equal(p3.serviceCharge, 33.33);
  assert.equal(p3.khalaBill, 800);
  assert.equal(p3.khalaDiscountApplied, false);

  // Paused member is excluded from auto-split Service Charge and Khala Bill
  assert.equal(res.memberPreviews.some((p) => p.member.id === 'm4'), false);
});

test('buildFixedBillBatchFromThreeBoxes applies Seat Rent, auto-splits Service Charge, and halves Khala under 15 meals', () => {
  const members = [
    { id: 'm1', name: 'Rowshon', room: '1A', role: 'super_admin' as const, active: true },
    { id: 'm2', name: 'Tariq', room: '1B', role: 'manager' as const, active: true },
    { id: 'm3', name: 'Paused', room: '2A', role: 'member' as const, active: false },
  ];
  const meals = [
    { date: '2026-11-01', memberId: 'm1', breakfast: 5, lunch: 5, dinner: 5, guests: 0 }, // 15 meals -> full
    { date: '2026-11-01', memberId: 'm2', breakfast: 3, lunch: 3, dinner: 3, guests: 0 }, // 9 meals -> 50% khala
  ];

  const batch = buildFixedBillBatchFromThreeBoxes({
    members,
    meals,
    seatRent: '2000',
    totalServiceCharge: '1000',
    khalaBill: '800',
  });

  assert.equal(batch.valid, true);
  assert.equal(batch.activeMemberCount, 2);
  assert.equal(batch.totalSeatRent, 4000);
  assert.equal(batch.totalServiceCharge, 1000);
  assert.equal(batch.totalKhalaBill, 1200);
  assert.equal(batch.grandTotal, 6200);

  const p1 = batch.memberPreviews.find((p) => p.member.id === 'm1')!;
  assert.equal(p1.seatRent, 2000);
  assert.equal(p1.serviceCharge, 500);
  assert.equal(p1.khalaBill, 800);
  assert.equal(p1.total, 3300);

  const p2 = batch.memberPreviews.find((p) => p.member.id === 'm2')!;
  assert.equal(p2.seatRent, 2000);
  assert.equal(p2.serviceCharge, 500);
  assert.equal(p2.khalaBill, 400);
  assert.equal(p2.khalaDiscountApplied, true);
  assert.equal(p2.total, 2900);
});

test('summarizeMemberFixedBills and paid settlement clear unpaidFixedBillsTotal and track Cash vs Online', () => {
  const baseState = buildFixtureState();
  const stateWithMixedPayments: MessState = {
    ...baseState,
    fixedBills: [
      {
        id: 'bill_1',
        date: '2026-11-01',
        memberId: 'm1',
        billType: 'seat_rent',
        amount: 30,
        paid: true,
        paymentMethod: 'online',
        paidDate: '2026-11-05',
      },
      {
        id: 'bill_2',
        date: '2026-11-01',
        memberId: 'm1',
        billType: 'service_charge',
        amount: 5,
        paid: true,
        paymentMethod: 'online',
        paidDate: '2026-11-05',
      },
      {
        id: 'bill_3',
        date: '2026-11-01',
        memberId: 'm3',
        billType: 'khala_bill',
        amount: 10,
        paid: false,
        note: 'Will pay Friday',
      },
    ],
  };

  const rows = summarizeMemberFixedBills(stateWithMixedPayments.members, stateWithMixedPayments.fixedBills);
  assert.equal(rows.length, 2);

  const r1 = rows.find((r) => r.member.id === 'm1')!;
  assert.equal(r1.totalAmount, 35);
  assert.equal(r1.paidAmount, 35);
  assert.equal(r1.unpaidAmount, 0);
  assert.equal(r1.isAllPaid, true);
  assert.equal(r1.paymentMethod, 'online');
  assert.equal(r1.latestDate, '2026-11-01');
  assert.deepEqual(r1.billIds, ['bill_1', 'bill_2']);

  const r3 = rows.find((r) => r.member.id === 'm3')!;
  assert.equal(r3.totalAmount, 10);
  assert.equal(r3.paidAmount, 0);
  assert.equal(r3.unpaidAmount, 10);
  assert.equal(r3.isAllPaid, false);
  assert.equal(r3.paymentMethod, 'cash');
  assert.equal(r3.note, 'Will pay Friday');

  const pool = calculatePoolSummary(stateWithMixedPayments);
  const summaries = calculateAllMemberSummaries(stateWithMixedPayments, pool);
  // m1 paid their 35 fixed bills online, so netBalance stays +20 AHEAD
  const s1 = summaries.find((s) => s.member.id === 'm1')!;
  assert.equal(s1.mealCost, 30);
  assert.equal(s1.mealBalance, 20);
  assert.equal(s1.fixedBillsTotal, 35);
  assert.equal(s1.fixedBillsPaidTotal, 35);
  assert.equal(s1.unpaidFixedBillsTotal, 0);
  assert.equal(s1.netBalance, 20);
  assert.equal(s1.status, 'AHEAD');

  // m3's khala bill is unpaid, so mealBalance is -30 and netBalance is -30 - 10 = -40 DUE
  const s3 = summaries.find((s) => s.member.id === 'm3')!;
  assert.equal(s3.mealCost, 50);
  assert.equal(s3.mealBalance, -30);
  assert.equal(s3.fixedBillsPaidTotal, 0);
  assert.equal(s3.unpaidFixedBillsTotal, 10);
  assert.equal(s3.netBalance, -40);
  assert.equal(s3.status, 'DUE');
});

test('buildMergedDayMealEntries and applyDraftDayTotalsToMeals stage multi-member edits until batch save', () => {
  const members = [
    { id: 'm1', name: 'Rowshon', room: '1A', role: 'super_admin' as const, active: true },
    { id: 'm2', name: 'Rohan', room: '1B', role: 'member' as const, active: true },
    { id: 'm3', name: 'Shelim', room: '1C', role: 'member' as const, active: true },
    { id: 'm4', name: 'Paused', room: '2A', role: 'member' as const, active: false },
  ];
  const savedMeals = [
    { date: '2026-11-29', memberId: 'm1', breakfast: 0, lunch: 1, dinner: 1, guests: 0 }, // 2
    { date: '2026-11-29', memberId: 'm2', breakfast: 0, lunch: 1, dinner: 1, guests: 0 }, // 2
    { date: '2026-11-28', memberId: 'm1', breakfast: 1, lunch: 1, dinner: 1, guests: 0 }, // 3 (other day)
  ];

  // Stage edits for m1 -> 3 meals, m3 -> 4 meals (previously had no entry), leave m2 untouched at 2
  const draftTotals = { m1: 3, m3: 4 };

  const effectiveMeals = applyDraftDayTotalsToMeals('2026-11-29', members, savedMeals, draftTotals);
  const liveTotals = calculateDailyTotals('2026-11-29', effectiveMeals, members);
  assert.equal(liveTotals.total, 9); // 3 + 2 + 4
  assert.equal(liveTotals.eatingMembers, 3);

  // Saved meals from other dates remain untouched
  const prevDayTotals = calculateDailyTotals('2026-11-28', effectiveMeals, members);
  assert.equal(prevDayTotals.total, 3);

  // Batch payload generated for Mark Complete contains all active members with staged + preserved values
  const batchEntries = buildMergedDayMealEntries('2026-11-29', members, savedMeals, draftTotals);
  assert.equal(batchEntries.length, 3); // excludes inactive m4
  assert.deepEqual(batchEntries, [
    { memberId: 'm1', breakfast: 1, lunch: 1, dinner: 1, guests: 0 },
    { memberId: 'm2', breakfast: 0, lunch: 1, dinner: 1, guests: 0 },
    { memberId: 'm3', breakfast: 1, lunch: 1, dinner: 1, guests: 1 },
  ]);
  assert.equal(validateDayMealsInput('2026-11-29', batchEntries).valid, true);
});

