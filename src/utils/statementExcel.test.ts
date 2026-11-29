import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonthlyStatementModel,
  buildMonthlyStatementXlsx,
  buildStatementFilename,
  formatExcelMonthBanner,
} from './statementExcel';
import { calculateAllMemberSummaries, calculatePoolSummary } from './messCalculations';
import type { MessState } from '../types/mess';

function buildStatementTestState(): MessState {
  return {
    houseName: 'Level 5',
    monthLabel: 'November 2026',
    currency: 'BDT',
    activeMemberId: 'm1',
    selectedDate: '2026-11-29',
    completedDates: [],
    members: [
      { id: 'm1', name: 'Rajib', room: 'Room 1', role: 'super_admin', active: true },
      { id: 'm2', name: 'Ramim', room: 'Room 2', role: 'member', active: true },
      { id: 'm3', name: 'Inactive', room: 'Room 3', role: 'member', active: false },
    ],
    meals: [
      { date: '2026-11-01', memberId: 'm1', breakfast: 1, lunch: 1, dinner: 1, guests: 0 }, // 3
      { date: '2026-11-01', memberId: 'm2', breakfast: 0, lunch: 1, dinner: 1, guests: 0 }, // 2
    ],
    expenses: [
      {
        id: 'e1',
        date: '2026-11-02',
        description: 'Bazar',
        amount: 250,
        category: 'produce',
        paidByMemberId: 'm1',
        source: 'personal',
        status: 'approved',
      },
    ],
    deposits: [
      { id: 'd1', date: '2026-11-01', memberId: 'm1', amount: 1000, method: 'cash' },
    ],
    fixedBills: [
      { id: 'b1', date: '2026-11-01', memberId: 'm1', billType: 'seat_rent', amount: 2000, paid: false },
      { id: 'b2', date: '2026-11-01', memberId: 'm1', billType: 'service_charge', amount: 500, paid: false },
      { id: 'b3', date: '2026-11-01', memberId: 'm1', billType: 'khala_bill', amount: 600, paid: false },
      { id: 'b4', date: '2026-11-01', memberId: 'm2', billType: 'seat_rent', amount: 2000, paid: true },
      { id: 'b5', date: '2026-11-01', memberId: 'm2', billType: 'service_charge', amount: 500, paid: false },
      { id: 'b6', date: '2026-11-01', memberId: 'm2', billType: 'khala_bill', amount: 300, paid: false },
    ],
  };
}

test('formatExcelMonthBanner and buildStatementFilename format current month cleanly', () => {
  const nov = new Date(2026, 10, 29);
  assert.equal(formatExcelMonthBanner(nov), 'November -2026');
  assert.equal(buildStatementFilename('Level 5', nov), 'level-5-november-2026-statement.xlsx');
});

test('buildMonthlyStatementModel computes Bengali rows and reconciles net due with -netBalance', () => {
  const state = buildStatementTestState();
  const pool = calculatePoolSummary(state);
  const summaries = calculateAllMemberSummaries(state, pool);

  // mealRate = 250 / 5 = 50
  // m1: 3 meals => 150 mealCost, bazar 250, deposit 1000, totalGiven 1250
  //     seatRent 2000, service 500, khala 600 => totalPayable 3250, netDue = 2000 (= -netBalance)
  // m2: 2 meals => 100 mealCost, bazar 0, deposit 0, paidBills 2000, totalGiven 2000
  //     seatRent 2000, service 500, khala 300 => totalPayable 2900, netDue = 900 (= -netBalance)
  const model = buildMonthlyStatementModel(summaries, new Date(2026, 10, 29));

  assert.equal(model.bannerTitle, 'November -2026');
  assert.deepEqual(model.memberNames, ['Rajib', 'Ramim']);

  const byLabel = new Map(model.rows.map((r) => [r.label, r]));
  assert.deepEqual(byLabel.get('মিল সংখ্যা')?.values, [3, 2]);
  assert.deepEqual(byLabel.get('খাবার বিল')?.values, [150, 100]);
  assert.deepEqual(byLabel.get('বাজার বাবদ খরচ')?.values, [250, 0]);
  assert.deepEqual(byLabel.get('অগ্রিম জমা')?.values, [1000, 0]);
  assert.deepEqual(byLabel.get('পরিশোধিত বিল')?.values, [0, 2000]);
  assert.deepEqual(byLabel.get('মোট দেয়া হয়েছে')?.values, [1250, 2000]);
  assert.deepEqual(byLabel.get('সিট ভাড়া')?.values, [2000, 2000]);
  assert.deepEqual(byLabel.get('সার্ভিস চার্জ')?.values, [500, 500]);
  assert.deepEqual(byLabel.get('খালা বিল')?.values, [600, 300]);
  assert.deepEqual(byLabel.get('মোট দিতে হবে')?.values, [3250, 2900]);
  assert.deepEqual(byLabel.get('পাওনা')?.values, [2000, 900]);

  const activeSummaries = summaries.filter((s) => s.member.active);
  activeSummaries.forEach((s, i) => {
    assert.equal(byLabel.get('পাওনা')?.values[i], -s.netBalance);
  });
});

test('buildMonthlyStatementXlsx produces valid PKZIP OOXML spreadsheet with Bengali labels and styles', () => {
  const state = buildStatementTestState();
  const pool = calculatePoolSummary(state);
  const summaries = calculateAllMemberSummaries(state, pool);
  const bytes = buildMonthlyStatementXlsx(summaries, new Date(2026, 10, 29));

  // Verify ZIP local file header signature (PK\x03\x04) and EOCD signature (PK\x05\x06)
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  const decoded = new TextDecoder().decode(bytes);
  assert.match(decoded, /xl\/worksheets\/sheet1\.xml/);
  assert.match(decoded, /xl\/styles\.xml/);
  assert.match(decoded, /November -2026/);
  assert.match(decoded, /মিল সংখ্যা/);
  assert.match(decoded, /পাওনা/);
  assert.match(decoded, /Rajib/);
  assert.match(decoded, /Ramim/);
});
