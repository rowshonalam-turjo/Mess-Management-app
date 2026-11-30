import type {
  ChatMessage,
  CurrencyCode,
  DailyMealEntry,
  DayMealInputItem,
  Deposit,
  Expense,
  FixedBill,
  FixedBillInputItem,
  FixedBillPaymentMethod,
  FixedBillType,
  Member,
  MemberSummary,
  MessState,
  PoolSummary,
  Role,
  SettlementTransfer,
} from '../types/mess';

const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  USD: '$',
  BDT: '৳',
  INR: '₹',
  EUR: '€',
};

export function getCurrencySymbol(currency: CurrencyCode): string {
  return CURRENCY_SYMBOLS[currency] ?? '৳';
}

export function formatCurrency(amount: number, currency: CurrencyCode, showSign = false): string {
  const symbol = getCurrencySymbol(currency);
  const absFormatted = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (amount < -0.005) {
    return `-${symbol}${absFormatted}`;
  }
  if (showSign && amount > 0.005) {
    return `+${symbol}${absFormatted}`;
  }
  return `${symbol}${absFormatted}`;
}

export function getEntryMealTotal(entry: Pick<DailyMealEntry, 'breakfast' | 'lunch' | 'dinner' | 'guests'>): number {
  return (entry.breakfast || 0) + (entry.lunch || 0) + (entry.dinner || 0) + (entry.guests || 0);
}

export function calculatePoolSummary(
  state: Pick<MessState, 'meals' | 'expenses' | 'deposits' | 'fixedBills'>,
): PoolSummary {
  let totalApprovedExpenses = 0;
  let totalPendingExpenses = 0;
  let poolPaidApprovedExpenses = 0;
  let personalReimbursements = 0;

  for (const exp of state.expenses) {
    if (exp.status === 'approved') {
      totalApprovedExpenses += exp.amount;
      if (exp.source === 'pool') {
        poolPaidApprovedExpenses += exp.amount;
      } else {
        personalReimbursements += exp.amount;
      }
    } else {
      totalPendingExpenses += exp.amount;
    }
  }

  let totalPoolDeposits = 0;
  for (const dep of state.deposits) {
    totalPoolDeposits += dep.amount;
  }

  let totalFixedBills = 0;
  for (const bill of state.fixedBills ?? []) {
    totalFixedBills += bill.amount;
  }

  let totalMeals = 0;
  for (const m of state.meals) {
    totalMeals += getEntryMealTotal(m);
  }

  const mealRate = totalMeals > 0 ? totalApprovedExpenses / totalMeals : 0;
  const cashInHand = totalPoolDeposits - poolPaidApprovedExpenses;

  return {
    totalApprovedExpenses,
    totalPendingExpenses,
    poolPaidApprovedExpenses,
    personalReimbursements,
    totalPoolDeposits,
    totalFixedBills: Math.round(totalFixedBills * 100) / 100,
    cashInHand,
    totalMeals,
    mealRate,
  };
}

export function calculateTotalBazarAmount(
  summary: Pick<PoolSummary, 'totalApprovedExpenses' | 'totalPendingExpenses'>,
): number {
  return Math.round((summary.totalApprovedExpenses + summary.totalPendingExpenses) * 100) / 100;
}

export function calculateMemberSummary(
  member: Member,
  meals: DailyMealEntry[],
  expenses: Expense[],
  deposits: Deposit[],
  mealRate: number,
  fixedBills: FixedBill[] = [],
): MemberSummary {
  let totalMeals = 0;
  for (const m of meals) {
    if (m.memberId === member.id) {
      totalMeals += getEntryMealTotal(m);
    }
  }

  let directDeposits = 0;
  for (const d of deposits) {
    if (d.memberId === member.id) {
      directDeposits += d.amount;
    }
  }

  let personalExpenseCredits = 0;
  for (const e of expenses) {
    if (e.paidByMemberId === member.id && e.source === 'personal' && e.status === 'approved') {
      personalExpenseCredits += e.amount;
    }
  }

  let seatRent = 0;
  let serviceCharge = 0;
  let khalaBill = 0;
  let fixedBillsPaidTotal = 0;
  for (const bill of fixedBills) {
    if (bill.memberId !== member.id) continue;
    if (bill.billType === 'seat_rent') {
      seatRent += bill.amount;
    } else if (bill.billType === 'service_charge') {
      serviceCharge += bill.amount;
    } else if (bill.billType === 'khala_bill') {
      khalaBill += bill.amount;
    }
    if (bill.paid) {
      fixedBillsPaidTotal += bill.amount;
    }
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  seatRent = round2(seatRent);
  serviceCharge = round2(serviceCharge);
  khalaBill = round2(khalaBill);
  const fixedBillsTotal = round2(seatRent + serviceCharge + khalaBill);
  fixedBillsPaidTotal = round2(fixedBillsPaidTotal);
  const unpaidFixedBillsTotal = round2(Math.max(0, fixedBillsTotal - fixedBillsPaidTotal));

  const totalContributed = directDeposits + personalExpenseCredits;
  const mealCost = round2(totalMeals * mealRate);
  const mealBalance = round2(totalContributed - mealCost);
  const netBalance = round2(totalContributed - mealCost - unpaidFixedBillsTotal);

  let status: MemberSummary['status'] = 'SETTLED';
  if (netBalance >= 0.01) {
    status = 'AHEAD';
  } else if (netBalance <= -0.01) {
    status = 'DUE';
  }

  return {
    member,
    totalMeals,
    directDeposits,
    personalExpenseCredits,
    totalContributed,
    mealCost,
    mealBalance,
    seatRent,
    serviceCharge,
    khalaBill,
    fixedBillsTotal,
    fixedBillsPaidTotal,
    unpaidFixedBillsTotal,
    netBalance,
    status,
  };
}

export function calculateAllMemberSummaries(state: MessState, poolSummary: PoolSummary): MemberSummary[] {
  const fixedBills = state.fixedBills ?? [];
  return state.members.map((member) =>
    calculateMemberSummary(
      member,
      state.meals,
      state.expenses,
      state.deposits,
      poolSummary.mealRate,
      fixedBills,
    ),
  );
}

export function getFixedBillLabel(billType: FixedBillType): string {
  if (billType === 'seat_rent') return 'Seat Rent';
  if (billType === 'service_charge') return 'Service Charge';
  return 'Khala Bill';
}

export interface FixedBillBreakdown {
  seatRentTotal: number;
  serviceChargeTotal: number;
  khalaBillTotal: number;
  grandTotal: number;
}

export function calculateFixedBillBreakdown(fixedBills: FixedBill[] = []): FixedBillBreakdown {
  let seatRentTotal = 0;
  let serviceChargeTotal = 0;
  let khalaBillTotal = 0;

  for (const bill of fixedBills) {
    if (bill.billType === 'seat_rent') seatRentTotal += bill.amount;
    else if (bill.billType === 'service_charge') serviceChargeTotal += bill.amount;
    else if (bill.billType === 'khala_bill') khalaBillTotal += bill.amount;
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  seatRentTotal = round2(seatRentTotal);
  serviceChargeTotal = round2(serviceChargeTotal);
  khalaBillTotal = round2(khalaBillTotal);

  return {
    seatRentTotal,
    serviceChargeTotal,
    khalaBillTotal,
    grandTotal: round2(seatRentTotal + serviceChargeTotal + khalaBillTotal),
  };
}

export interface MemberBazarStats {
  member: Member;
  approvedAmount: number;
  pendingAmount: number;
  totalBazarAmount: number;
  poolPaidAmount: number;
  personalPaidAmount: number;
  entryCount: number;
  sharePercent: number;
}

export function calculateMemberBazarStats(
  members: Member[],
  expenses: Expense[],
): MemberBazarStats[] {
  const byMember = new Map<
    string,
    {
      approvedAmount: number;
      pendingAmount: number;
      poolPaidAmount: number;
      personalPaidAmount: number;
      entryCount: number;
    }
  >();

  for (const m of members) {
    byMember.set(m.id, {
      approvedAmount: 0,
      pendingAmount: 0,
      poolPaidAmount: 0,
      personalPaidAmount: 0,
      entryCount: 0,
    });
  }

  let grandTotal = 0;
  for (const exp of expenses) {
    const bucket = byMember.get(exp.paidByMemberId);
    if (!bucket) continue;
    bucket.entryCount += 1;
    if (exp.status === 'approved') {
      bucket.approvedAmount += exp.amount;
    } else {
      bucket.pendingAmount += exp.amount;
    }
    if (exp.source === 'pool') {
      bucket.poolPaidAmount += exp.amount;
    } else {
      bucket.personalPaidAmount += exp.amount;
    }
    grandTotal += exp.amount;
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;

  return members
    .map((member, index) => {
      const bucket = byMember.get(member.id)!;
      const totalBazarAmount = round2(bucket.approvedAmount + bucket.pendingAmount);
      const sharePercent = grandTotal > 0 ? Math.round((totalBazarAmount / grandTotal) * 1000) / 10 : 0;
      return {
        member,
        approvedAmount: round2(bucket.approvedAmount),
        pendingAmount: round2(bucket.pendingAmount),
        totalBazarAmount,
        poolPaidAmount: round2(bucket.poolPaidAmount),
        personalPaidAmount: round2(bucket.personalPaidAmount),
        entryCount: bucket.entryCount,
        sharePercent,
        _index: index,
      };
    })
    .sort((a, b) => {
      if (b.totalBazarAmount !== a.totalBazarAmount) {
        return b.totalBazarAmount - a.totalBazarAmount;
      }
      if (b.approvedAmount !== a.approvedAmount) {
        return b.approvedAmount - a.approvedAmount;
      }
      return a._index - b._index;
    })
    .map(({ _index: _unused, ...rest }) => rest);
}

export interface MessDueTotals {
  totalDueToCollect: number;
  totalAheadPayable: number;
  dueMemberCount: number;
  aheadMemberCount: number;
  settledMemberCount: number;
}

export function calculateMessDueTotals(summaries: MemberSummary[]): MessDueTotals {
  let totalDueToCollect = 0;
  let totalAheadPayable = 0;
  let dueMemberCount = 0;
  let aheadMemberCount = 0;
  let settledMemberCount = 0;

  for (const s of summaries) {
    if (s.status === 'DUE') {
      totalDueToCollect += Math.abs(s.netBalance);
      dueMemberCount += 1;
    } else if (s.status === 'AHEAD') {
      totalAheadPayable += s.netBalance;
      aheadMemberCount += 1;
    } else {
      settledMemberCount += 1;
    }
  }

  return {
    totalDueToCollect: Math.round(totalDueToCollect * 100) / 100,
    totalAheadPayable: Math.round(totalAheadPayable * 100) / 100,
    dueMemberCount,
    aheadMemberCount,
    settledMemberCount,
  };
}

export function calculateDailyTotals(
  date: string,
  meals: DailyMealEntry[],
  members: Member[],
): {
  breakfast: number;
  lunch: number;
  dinner: number;
  guests: number;
  total: number;
  eatingMembers: number;
} {
  const activeMemberIds = new Set(members.filter((m) => m.active).map((m) => m.id));
  let breakfast = 0;
  let lunch = 0;
  let dinner = 0;
  let guests = 0;
  let eatingMembers = 0;

  for (const entry of meals) {
    if (entry.date !== date) continue;
    if (!activeMemberIds.has(entry.memberId)) continue;
    const entryTotal = getEntryMealTotal(entry);
    breakfast += entry.breakfast;
    lunch += entry.lunch;
    dinner += entry.dinner;
    guests += entry.guests;
    if (entryTotal > 0) {
      eatingMembers += 1;
    }
  }

  return {
    breakfast,
    lunch,
    dinner,
    guests,
    total: breakfast + lunch + dinner + guests,
    eatingMembers,
  };
}

export function calculateSettlementTransfers(summaries: MemberSummary[]): SettlementTransfer[] {
  const transfers: SettlementTransfer[] = [];

  for (const s of summaries) {
    if (s.netBalance < -0.01) {
      transfers.push({
        fromMemberId: s.member.id,
        fromName: s.member.name,
        toName: 'Mess Pool',
        amount: Math.round(Math.abs(s.netBalance) * 100) / 100,
      });
    }
  }

  for (const s of summaries) {
    if (s.netBalance > 0.01) {
      transfers.push({
        fromMemberId: 'mess-pool',
        fromName: 'Mess Pool',
        toName: s.member.name,
        amount: Math.round(s.netBalance * 100) / 100,
      });
    }
  }

  return transfers;
}

export function canManageMess(role: Role): boolean {
  return role === 'super_admin' || role === 'manager';
}

export function canEditMemberMeals(actor: Member | undefined, _targetMemberId?: string): boolean {
  if (!actor) return false;
  return canManageMess(actor.role);
}

export function canRequestOrDeleteExpense(
  actor: Pick<Member, 'id'> | undefined,
  expense: Pick<Expense, 'paidByMemberId'>,
): boolean {
  if (!actor) return false;
  return actor.id === expense.paidByMemberId;
}

export function canApproveExpenseDelete(
  actor: Pick<Member, 'role'> | undefined,
  expense: Pick<Expense, 'deleteRequested'>,
): boolean {
  if (!actor) return false;
  return canManageMess(actor.role) && Boolean(expense.deleteRequested);
}

export function applyWholeDayMealCount(
  rawTotal: number,
): Pick<DailyMealEntry, 'breakfast' | 'lunch' | 'dinner' | 'guests'> {
  const count = Number.isFinite(rawTotal) ? Math.max(0, Math.min(10, Math.round(rawTotal))) : 0;
  if (count === 0) return { breakfast: 0, lunch: 0, dinner: 0, guests: 0 };
  if (count === 1) return { breakfast: 0, lunch: 1, dinner: 0, guests: 0 };
  if (count === 2) return { breakfast: 0, lunch: 1, dinner: 1, guests: 0 };
  if (count === 3) return { breakfast: 1, lunch: 1, dinner: 1, guests: 0 };
  return { breakfast: 1, lunch: 1, dinner: 1, guests: count - 3 };
}

export function buildMergedDayMealEntries(
  date: string,
  members: Member[],
  meals: DailyMealEntry[],
  draftTotals: Record<string, number>,
): DayMealInputItem[] {
  const activeMembers = members.filter((m) => m.active);
  const byMemberId = new Map<string, DailyMealEntry>();
  for (const entry of meals) {
    if (entry.date === date) {
      byMemberId.set(entry.memberId, entry);
    }
  }

  return activeMembers.map((member) => {
    if (Object.prototype.hasOwnProperty.call(draftTotals, member.id)) {
      return {
        memberId: member.id,
        ...applyWholeDayMealCount(draftTotals[member.id]),
      };
    }
    const existing = byMemberId.get(member.id);
    return {
      memberId: member.id,
      breakfast: existing?.breakfast ?? 0,
      lunch: existing?.lunch ?? 0,
      dinner: existing?.dinner ?? 0,
      guests: existing?.guests ?? 0,
    };
  });
}

export function applyDraftDayTotalsToMeals(
  date: string,
  members: Member[],
  meals: DailyMealEntry[],
  draftTotals: Record<string, number>,
): DailyMealEntry[] {
  const draftMemberIds = Object.keys(draftTotals);
  if (draftMemberIds.length === 0) {
    return meals;
  }

  const activeMemberIds = new Set(members.filter((m) => m.active).map((m) => m.id));
  const result = meals.filter(
    (entry) => !(entry.date === date && Object.prototype.hasOwnProperty.call(draftTotals, entry.memberId)),
  );

  for (const memberId of draftMemberIds) {
    if (!activeMemberIds.has(memberId)) continue;
    result.push({
      date,
      memberId,
      ...applyWholeDayMealCount(draftTotals[memberId]),
    });
  }

  return result;
}

export function validateDayMealsInput(
  date: string,
  entries: DayMealInputItem[],
): ValidationResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { valid: false, error: 'Select a valid date (YYYY-MM-DD).' };
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    return { valid: false, error: 'Include at least one housemate meal entry.' };
  }
  for (const item of entries) {
    if (!item.memberId) {
      return { valid: false, error: 'Missing housemate ID in meal entry.' };
    }
    const slots = [item.breakfast, item.lunch, item.dinner, item.guests];
    if (slots.some((v) => !Number.isInteger(v) || v < 0 || v > 10)) {
      return { valid: false, error: 'Meal counts must be whole numbers between 0 and 10.' };
    }
  }
  return { valid: true };
}

export function canChangeMemberRole(
  actorRole: Role,
  allMembers: Member[],
  targetMemberId: string,
  nextRole: Role,
): ValidationResult {
  if (actorRole !== 'super_admin') {
    return { valid: false, error: 'Only a Super Admin can change member roles.' };
  }
  if (nextRole !== 'super_admin' && nextRole !== 'manager' && nextRole !== 'member') {
    return { valid: false, error: 'Invalid role selected.' };
  }
  const target = allMembers.find((m) => m.id === targetMemberId);
  if (!target) {
    return { valid: false, error: 'Target housemate not found.' };
  }
  if (target.role === 'super_admin' && nextRole !== 'super_admin') {
    const remainingSuperAdmins = allMembers.filter(
      (m) => m.id !== targetMemberId && m.role === 'super_admin',
    );
    if (remainingSuperAdmins.length === 0) {
      return { valid: false, error: 'At least one Super Admin is required.' };
    }
  }
  return { valid: true };
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export function validateExpenseInput(input: {
  description: string;
  amount: string | number;
  paidByMemberId: string;
  receiptUrl?: string;
}): ValidationResult {
  if (input.receiptUrl) {
    const picCheck = validateReceiptImageUrl(input.receiptUrl);
    if (!picCheck.valid) {
      return picCheck;
    }
  }
  const trimmed = input.description.trim();
  if (!input.receiptUrl && trimmed.length < 2) {
    return {
      valid: false,
      error: 'Enter bazar items/description (min 2 chars) or upload a bazar list photo.',
    };
  }
  const rawAmount = typeof input.amount === 'string' ? input.amount.trim() : input.amount;
  if (rawAmount === '' || rawAmount === null || rawAmount === undefined) {
    return { valid: false, error: 'Bazar amount is mandatory and must be greater than zero.' };
  }
  const numericAmount = typeof rawAmount === 'number' ? rawAmount : Number(rawAmount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return { valid: false, error: 'Bazar amount is mandatory and must be greater than zero.' };
  }
  if (!input.paidByMemberId) {
    return { valid: false, error: 'Select who handled this purchase.' };
  }
  return { valid: true };
}

export function validateDepositInput(input: {
  memberId: string;
  amount: string | number;
}): ValidationResult {
  if (!input.memberId) {
    return { valid: false, error: 'Select a housemate for this deposit.' };
  }
  const numericAmount = typeof input.amount === 'number' ? input.amount : Number(input.amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return { valid: false, error: 'Deposit amount must be greater than zero.' };
  }
  return { valid: true };
}

export interface FixedBillBatchBuildResult {
  valid: boolean;
  error?: string;
  entries: FixedBillInputItem[];
  totalAmount: number;
  perMemberEstimate: number;
}

function parseOptionalBillAmount(
  raw: string | number | undefined,
  label: string,
): { valid: boolean; value: number; error?: string } {
  if (raw === undefined || raw === null) return { valid: true, value: 0 };
  const text = typeof raw === 'string' ? raw.trim() : String(raw);
  if (text === '') return { valid: true, value: 0 };
  const num = Number(text);
  if (!Number.isFinite(num) || num < 0) {
    return { valid: false, value: 0, error: `${label} cannot be negative.` };
  }
  if (num > 10_000_000) {
    return { valid: false, value: 0, error: `${label} exceeds the maximum allowed amount.` };
  }
  return { valid: true, value: Math.round(num * 100) / 100 };
}

export function buildFixedBillBatchEntries(input: {
  memberIds: string[];
  seatRent?: string | number;
  serviceCharge?: string | number;
  khalaBill?: string | number;
  splitMode: 'per_member' | 'split_equally';
}): FixedBillBatchBuildResult {
  const uniqueMemberIds = Array.from(new Set(input.memberIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueMemberIds.length === 0) {
    return {
      valid: false,
      error: 'Select at least one mess member.',
      entries: [],
      totalAmount: 0,
      perMemberEstimate: 0,
    };
  }

  const parsedBills: Array<{ billType: FixedBillType; label: string; parsed: ReturnType<typeof parseOptionalBillAmount> }> = [
    { billType: 'seat_rent', label: 'Seat Rent', parsed: parseOptionalBillAmount(input.seatRent, 'Seat Rent') },
    { billType: 'service_charge', label: 'Service Charge', parsed: parseOptionalBillAmount(input.serviceCharge, 'Service Charge') },
    { billType: 'khala_bill', label: 'Khala Bill', parsed: parseOptionalBillAmount(input.khalaBill, 'Khala Bill') },
  ];

  for (const item of parsedBills) {
    if (!item.parsed.valid) {
      return {
        valid: false,
        error: item.parsed.error,
        entries: [],
        totalAmount: 0,
        perMemberEstimate: 0,
      };
    }
  }

  const nonZeroBills = parsedBills.filter((item) => item.parsed.value > 0);
  if (nonZeroBills.length === 0) {
    return {
      valid: false,
      error: 'Enter at least one bill amount (Seat Rent, Service Charge, or Khala Bill).',
      entries: [],
      totalAmount: 0,
      perMemberEstimate: 0,
    };
  }

  const entries: FixedBillInputItem[] = [];
  const count = uniqueMemberIds.length;

  for (const bill of nonZeroBills) {
    const rawValue = bill.parsed.value;
    if (input.splitMode === 'per_member') {
      for (const memberId of uniqueMemberIds) {
        entries.push({
          memberId,
          billType: bill.billType,
          amount: rawValue,
        });
      }
    } else {
      const totalCents = Math.round(rawValue * 100);
      if (totalCents < count) {
        return {
          valid: false,
          error: `${bill.label} is too small to split across ${count} members.`,
          entries: [],
          totalAmount: 0,
          perMemberEstimate: 0,
        };
      }
      const baseCents = Math.floor(totalCents / count);
      const remainderCents = totalCents - baseCents * count;
      uniqueMemberIds.forEach((memberId, index) => {
        const shareCents = baseCents + (index < remainderCents ? 1 : 0);
        if (shareCents > 0) {
          entries.push({
            memberId,
            billType: bill.billType,
            amount: shareCents / 100,
          });
        }
      });
    }
  }

  const totalAmount = Math.round(entries.reduce((sum, e) => sum + e.amount, 0) * 100) / 100;
  const perMemberEstimate = Math.round((totalAmount / count) * 100) / 100;

  return {
    valid: true,
    entries,
    totalAmount,
    perMemberEstimate,
  };
}

export function getMemberTotalMealsMap(meals: DailyMealEntry[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const entry of meals) {
    const prev = map.get(entry.memberId) ?? 0;
    map.set(entry.memberId, prev + getEntryMealTotal(entry));
  }
  return map;
}

export interface MessMonthlyBillPreviewMember {
  member: Member;
  totalMeals: number;
  seatRent: number;
  serviceCharge: number;
  khalaBill: number;
  khalaDiscountApplied: boolean;
  total: number;
}

export interface MessMonthlyBillBuildResult {
  valid: boolean;
  error?: string;
  entries: FixedBillInputItem[];
  memberPreviews: MessMonthlyBillPreviewMember[];
  totalSeatRent: number;
  totalServiceCharge: number;
  totalKhalaBill: number;
  grandTotal: number;
  activeMemberCount: number;
}

export function buildMessMonthlyBillBatch(input: {
  members: Member[];
  meals: DailyMealEntry[];
  seatRentByMember: Record<string, string | number | undefined>;
  totalServiceCharge?: string | number;
  khalaBillPerMember?: string | number;
}): MessMonthlyBillBuildResult {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const activeMembers = input.members.filter((m) => m.active);
  const activeCount = activeMembers.length;
  const mealsByMember = getMemberTotalMealsMap(input.meals);

  const emptyFailure = (error: string): MessMonthlyBillBuildResult => ({
    valid: false,
    error,
    entries: [],
    memberPreviews: [],
    totalSeatRent: 0,
    totalServiceCharge: 0,
    totalKhalaBill: 0,
    grandTotal: 0,
    activeMemberCount: activeCount,
  });

  const parsedService = parseOptionalBillAmount(input.totalServiceCharge, 'Total Service Charge');
  if (!parsedService.valid) return emptyFailure(parsedService.error ?? 'Invalid Total Service Charge.');

  const parsedKhala = parseOptionalBillAmount(input.khalaBillPerMember, 'Khala Bill');
  if (!parsedKhala.valid) return emptyFailure(parsedKhala.error ?? 'Invalid Khala Bill.');

  const seatRentValues = new Map<string, number>();
  for (const m of input.members) {
    const parsedSeat = parseOptionalBillAmount(input.seatRentByMember[m.id], `Seat Rent for ${m.name}`);
    if (!parsedSeat.valid) return emptyFailure(parsedSeat.error ?? 'Invalid Seat Rent.');
    if (parsedSeat.value > 0) {
      seatRentValues.set(m.id, parsedSeat.value);
    }
  }

  if ((parsedService.value > 0 || parsedKhala.value > 0) && activeCount === 0) {
    return emptyFailure('At least one active member is required for Service Charge or Khala Bill.');
  }

  const serviceChargeByMember = new Map<string, number>();
  if (parsedService.value > 0) {
    const totalCents = Math.round(parsedService.value * 100);
    if (totalCents < activeCount) {
      return emptyFailure(
        `Total Service Charge is too small to divide across ${activeCount} active members.`,
      );
    }
    const baseCents = Math.floor(totalCents / activeCount);
    const remainderCents = totalCents - baseCents * activeCount;
    activeMembers.forEach((m, index) => {
      const shareCents = baseCents + (index < remainderCents ? 1 : 0);
      if (shareCents > 0) {
        serviceChargeByMember.set(m.id, shareCents / 100);
      }
    });
  }

  const khalaByMember = new Map<string, { amount: number; halfApplied: boolean }>();
  if (parsedKhala.value > 0) {
    for (const m of activeMembers) {
      const totalMeals = mealsByMember.get(m.id) ?? 0;
      const halfApplied = totalMeals < 15;
      const amount = round2(halfApplied ? parsedKhala.value * 0.5 : parsedKhala.value);
      if (amount > 0) {
        khalaByMember.set(m.id, { amount, halfApplied });
      }
    }
  }

  const entries: FixedBillInputItem[] = [];
  const memberPreviews: MessMonthlyBillPreviewMember[] = [];
  let totalSeatRent = 0;
  let totalServiceCharge = 0;
  let totalKhalaBill = 0;

  for (const m of input.members) {
    const seatRent = seatRentValues.get(m.id) ?? 0;
    const serviceCharge = serviceChargeByMember.get(m.id) ?? 0;
    const khalaInfo = khalaByMember.get(m.id);
    const khalaBill = khalaInfo?.amount ?? 0;
    const totalMeals = mealsByMember.get(m.id) ?? 0;

    if (seatRent > 0) {
      entries.push({ memberId: m.id, billType: 'seat_rent', amount: seatRent });
      totalSeatRent += seatRent;
    }
    if (serviceCharge > 0) {
      entries.push({ memberId: m.id, billType: 'service_charge', amount: serviceCharge });
      totalServiceCharge += serviceCharge;
    }
    if (khalaBill > 0) {
      entries.push({ memberId: m.id, billType: 'khala_bill', amount: khalaBill });
      totalKhalaBill += khalaBill;
    }

    if (seatRent > 0 || serviceCharge > 0 || khalaBill > 0) {
      memberPreviews.push({
        member: m,
        totalMeals,
        seatRent,
        serviceCharge,
        khalaBill,
        khalaDiscountApplied: Boolean(khalaInfo?.halfApplied),
        total: round2(seatRent + serviceCharge + khalaBill),
      });
    }
  }

  if (entries.length === 0) {
    return emptyFailure('Enter Seat Rent, Total Service Charge, or Khala Bill amount.');
  }

  totalSeatRent = round2(totalSeatRent);
  totalServiceCharge = round2(totalServiceCharge);
  totalKhalaBill = round2(totalKhalaBill);
  const grandTotal = round2(totalSeatRent + totalServiceCharge + totalKhalaBill);

  return {
    valid: true,
    entries,
    memberPreviews,
    totalSeatRent,
    totalServiceCharge,
    totalKhalaBill,
    grandTotal,
    activeMemberCount: activeCount,
  };
}

export function buildFixedBillBatchFromThreeBoxes(input: {
  members: Member[];
  meals: DailyMealEntry[];
  seatRent?: string | number;
  totalServiceCharge?: string | number;
  khalaBill?: string | number;
}): MessMonthlyBillBuildResult {
  const activeMembers = input.members.filter((m) => m.active);
  const parsedSeat = parseOptionalBillAmount(input.seatRent, 'Seat Rent');
  if (!parsedSeat.valid) {
    return {
      valid: false,
      error: parsedSeat.error ?? 'Invalid Seat Rent.',
      entries: [],
      memberPreviews: [],
      totalSeatRent: 0,
      totalServiceCharge: 0,
      totalKhalaBill: 0,
      grandTotal: 0,
      activeMemberCount: activeMembers.length,
    };
  }
  if (parsedSeat.value > 0 && activeMembers.length === 0) {
    return {
      valid: false,
      error: 'At least one active member is required for Seat Rent.',
      entries: [],
      memberPreviews: [],
      totalSeatRent: 0,
      totalServiceCharge: 0,
      totalKhalaBill: 0,
      grandTotal: 0,
      activeMemberCount: 0,
    };
  }
  const seatRentByMember: Record<string, number> = {};
  if (parsedSeat.value > 0) {
    for (const m of activeMembers) {
      seatRentByMember[m.id] = parsedSeat.value;
    }
  }
  return buildMessMonthlyBillBatch({
    members: input.members,
    meals: input.meals,
    seatRentByMember,
    totalServiceCharge: input.totalServiceCharge,
    khalaBillPerMember: input.khalaBill,
  });
}

export interface MemberFixedBillPaymentRow {
  member: Member;
  bills: FixedBill[];
  billIds: string[];
  seatRent: number;
  serviceCharge: number;
  khalaBill: number;
  totalAmount: number;
  paidAmount: number;
  unpaidAmount: number;
  isAllPaid: boolean;
  paymentMethod: FixedBillPaymentMethod;
  paidDate?: string;
  latestDate?: string;
  note?: string;
}

export function summarizeMemberFixedBills(
  members: Member[],
  fixedBills: FixedBill[] = [],
): MemberFixedBillPaymentRow[] {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const rows: MemberFixedBillPaymentRow[] = [];

  for (const member of members) {
    const bills = fixedBills.filter((b) => b.memberId === member.id);
    if (bills.length === 0) continue;

    let seatRent = 0;
    let serviceCharge = 0;
    let khalaBill = 0;
    let paidAmount = 0;
    let savedMethod: FixedBillPaymentMethod | undefined;
    let paidDate: string | undefined;
    let latestDate: string | undefined;
    let note: string | undefined;

    for (const bill of bills) {
      if (bill.billType === 'seat_rent') seatRent += bill.amount;
      else if (bill.billType === 'service_charge') serviceCharge += bill.amount;
      else if (bill.billType === 'khala_bill') khalaBill += bill.amount;

      if (bill.date && (!latestDate || bill.date > latestDate)) {
        latestDate = bill.date;
      }

      if (!note && bill.note && bill.note.trim()) {
        note = bill.note.trim();
      }

      if (bill.paid) {
        paidAmount += bill.amount;
        if (bill.paymentMethod === 'cash' || bill.paymentMethod === 'online') {
          savedMethod = bill.paymentMethod;
        }
        if (bill.paidDate) {
          paidDate = bill.paidDate;
        }
      }
    }

    const totalAmount = round2(seatRent + serviceCharge + khalaBill);
    const roundedPaidAmount = round2(paidAmount);
    rows.push({
      member,
      bills,
      billIds: bills.map((b) => b.id),
      seatRent: round2(seatRent),
      serviceCharge: round2(serviceCharge),
      khalaBill: round2(khalaBill),
      totalAmount,
      paidAmount: roundedPaidAmount,
      unpaidAmount: round2(Math.max(0, totalAmount - roundedPaidAmount)),
      isAllPaid: bills.every((b) => Boolean(b.paid)),
      paymentMethod: savedMethod ?? 'cash',
      paidDate,
      latestDate,
      note,
    });
  }

  return rows;
}

export function normalizePhoneNumber(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (!cleaned) return null;
  if (!/^\+[1-9]\d{7,14}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function validateMemberInput(input: {
  name: string;
  room: string;
  email?: string;
  phone?: string;
}): ValidationResult {
  if (input.name.trim().length < 2) {
    return { valid: false, error: 'Housemate name must be at least 2 characters.' };
  }
  if (input.room.trim().length < 1) {
    return { valid: false, error: 'Enter a room or bunk label.' };
  }
  if (input.email && input.email.trim().length > 0) {
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(input.email.trim())) {
      return { valid: false, error: 'Enter a valid Google email address.' };
    }
  }
  if (input.phone && input.phone.trim().length > 0) {
    if (!normalizePhoneNumber(input.phone)) {
      return {
        valid: false,
        error: 'Enter phone with country code (e.g. +8801712345678).',
      };
    }
  }
  return { valid: true };
}

export function validateCreateMessInput(input: {
  houseName: string;
  room?: string;
}): ValidationResult {
  const name = input.houseName.trim();
  if (name.length < 2) {
    return { valid: false, error: 'Enter a mess name (at least 2 characters).' };
  }
  if (name.length > 60) {
    return { valid: false, error: 'Mess name must be 60 characters or fewer.' };
  }
  if (input.room && input.room.trim().length > 40) {
    return { valid: false, error: 'Room label must be 40 characters or fewer.' };
  }
  return { valid: true };
}

const INVITE_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateMessInviteCode(): string {
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    const idx = Math.floor(Math.random() * INVITE_CODE_CHARS.length);
    suffix += INVITE_CODE_CHARS[idx];
  }
  return `MESS-${suffix}`;
}

export function normalizeMessInviteCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function validateJoinMessInput(input: {
  inviteCode: string;
  room?: string;
}): ValidationResult {
  const code = normalizeMessInviteCode(input.inviteCode);
  if (!/^MESS-[A-Z0-9]{4,10}$/.test(code) && !/^[A-Z0-9-]{4,16}$/.test(code)) {
    return { valid: false, error: 'Enter a valid Mess ID (e.g. MESS-7K3P9Q).' };
  }
  if (input.room && input.room.trim().length > 40) {
    return { valid: false, error: 'Room label must be 40 characters or fewer.' };
  }
  return { valid: true };
}

export function formatShortDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function getDateChipParts(dateStr: string): { weekday: string; day: string; month: string } {
  const parts = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return {
    weekday: dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    day: String(parts[2]),
    month: dt.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }),
  };
}

export function getTodayIsoDate(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getCurrentMonthLabel(now = new Date()): string {
  return now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

export function getCurrentMonthStatementTitle(now = new Date()): string {
  return `${getCurrentMonthLabel(now)} Statement`;
}

export function buildDateStrip(anchorDate?: string): string[] {
  const baseStr = anchorDate && /^\d{4}-\d{2}-\d{2}$/.test(anchorDate) ? anchorDate : getTodayIsoDate();
  const [y, m, d] = baseStr.split('-').map(Number);
  const baseUtc = Date.UTC(y, m - 1, d);
  const dates: string[] = [];
  for (let offset = -6; offset <= 2; offset += 1) {
    const dt = new Date(baseUtc + offset * 86400000);
    dates.push(dt.toISOString().slice(0, 10));
  }
  return dates;
}

export function formatMonthYearLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return yearMonth;
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function shiftYearMonth(yearMonth: string, deltaMonths: number): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
    return getTodayIsoDate().slice(0, 7);
  }
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const nextYear = dt.getUTCFullYear();
  const nextMonth = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${nextYear}-${nextMonth}`;
}

/**
 * Keeps bazar list images only for the last 2 calendar months (current month + previous month).
 * Any entry whose ISO date is earlier than the returned YYYY-MM-01 cutoff has its photo pruned
 * while its financial amount and member balance remain intact.
 */
export function getBazarPhotoCutoffDate(now = new Date()): string {
  const currentYearMonth = getTodayIsoDate(now).slice(0, 7);
  return `${shiftYearMonth(currentYearMonth, -1)}-01`;
}

export function isBazarPhotoWithinRetention(dateStr: string, now = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  return dateStr >= getBazarPhotoCutoffDate(now);
}

export function buildCalendarMonthGrid(yearMonth: string): Array<string | null> {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
    return [];
  }
  const firstDayOfWeek = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 (Sun) .. 6 (Sat)
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: Array<string | null> = [];
  for (let i = 0; i < firstDayOfWeek; i += 1) {
    cells.push(null);
  }
  const monthStr = String(m).padStart(2, '0');
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dayStr = String(day).padStart(2, '0');
    cells.push(`${y}-${monthStr}-${dayStr}`);
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

const SAFE_DATA_IMAGE_REGEX = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

export function validateAvatarUrl(raw: string | null | undefined): ValidationResult {
  if (raw === null || raw === undefined || raw.trim() === '') {
    return { valid: true };
  }
  const value = raw.trim();
  if (value.startsWith('data:')) {
    if (!SAFE_DATA_IMAGE_REGEX.test(value)) {
      return { valid: false, error: 'Unsupported image format. Please choose a PNG, JPG, or WebP photo.' };
    }
    if (value.length > 450_000) {
      return { valid: false, error: 'Profile picture is too large. Please choose a smaller photo.' };
    }
    return { valid: true };
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { valid: false, error: 'Profile picture URL must use https://.' };
    }
    if (value.length > 2048) {
      return { valid: false, error: 'Profile picture URL is too long.' };
    }
    return { valid: true };
  } catch {
    return { valid: false, error: 'Invalid profile picture image or URL.' };
  }
}

export function validateReceiptImageUrl(raw: string | null | undefined): ValidationResult {
  if (raw === null || raw === undefined || raw.trim() === '') {
    return { valid: true };
  }
  const value = raw.trim();
  if (value.startsWith('data:')) {
    if (!SAFE_DATA_IMAGE_REGEX.test(value)) {
      return {
        valid: false,
        error: 'Unsupported bazar photo format. Please choose a PNG, JPG, or WebP image.',
      };
    }
    if (value.length > 650_000) {
      return {
        valid: false,
        error: 'Bazar list photo is too large. Please choose a smaller photo.',
      };
    }
    return { valid: true };
  }
  return { valid: false, error: 'Please upload a valid bazar list photo file.' };
}

export function validateChatMessageInput(input: {
  body: string;
  imageUrl?: string;
}): ValidationResult {
  if (input.imageUrl) {
    const picCheck = validateReceiptImageUrl(input.imageUrl);
    if (!picCheck.valid) {
      return { valid: false, error: picCheck.error?.replace('bazar list photo', 'chat photo') };
    }
  }
  const trimmed = input.body.trim();
  if (!trimmed && !input.imageUrl) {
    return { valid: false, error: 'Write a message or attach a photo to send.' };
  }
  if (trimmed.length > 2000) {
    return { valid: false, error: 'Message is too long (maximum 2000 characters).' };
  }
  return { valid: true };
}

export function canDeleteChatMessage(
  actor: Pick<Member, 'id' | 'role'> | undefined,
  message: Pick<ChatMessage, 'senderMemberId'>,
): boolean {
  if (!actor) return false;
  return actor.id === message.senderMemberId || actor.role === 'super_admin';
}

export function mergeChatMessageIdempotent(
  existing: ChatMessage[],
  incoming: ChatMessage,
): ChatMessage[] {
  if (existing.some((m) => m.id === incoming.id)) {
    return existing.map((m) => (m.id === incoming.id ? incoming : m));
  }
  const next = [...existing, incoming];
  next.sort((a, b) => {
    const timeDiff = a.createdAt.localeCompare(b.createdAt);
    if (timeDiff !== 0) return timeDiff;
    return Number(a.id) - Number(b.id);
  });
  return next;
}

export function formatChatTime(isoTimestamp: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatChatDateDivider(isoTimestamp: string, now = new Date()): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return '';
  const msgLocalDate = getTodayIsoDate(dt);
  const todayLocal = getTodayIsoDate(now);
  const yesterdayDt = new Date(now.getTime() - 86400000);
  const yesterdayLocal = getTodayIsoDate(yesterdayDt);

  if (msgLocalDate === todayLocal) return 'Today';
  if (msgLocalDate === yesterdayLocal) return 'Yesterday';
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}
