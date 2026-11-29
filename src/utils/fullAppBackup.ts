import type {
  ChatMessage,
  CurrencyCode,
  DailyMealEntry,
  Deposit,
  Expense,
  FixedBill,
  FixedBillType,
  Member,
  MessState,
  Role,
} from '../types/mess';
import {
  calculateAllMemberSummaries,
  calculatePoolSummary,
  formatCurrency,
  validateChatMessageInput,
} from './messCalculations';

export interface FullAppBackupPayload {
  version: 1;
  kind: 'full_app';
  app: 'MessLedger';
  exportedAt: string;
  accountEmail?: string;
  messId: string;
  inviteCode?: string;
  houseName: string;
  monthLabel: string;
  currency: CurrencyCode;
  selectedDate: string;
  completedDates: string[];
  activeMemberId: string;
  members: Member[];
  meals: DailyMealEntry[];
  expenses: Expense[];
  deposits: Deposit[];
  fixedBills?: FixedBill[];
  chatMessages: ChatMessage[];
}

export interface ParsedFullAppBackupResult {
  valid: boolean;
  payload?: FullAppBackupPayload;
  error?: string;
}

const VALID_ROLES = new Set<Role>(['super_admin', 'manager', 'member']);
const VALID_CURRENCIES = new Set<CurrencyCode>(['USD', 'BDT', 'INR', 'EUR']);

export function getFullAppDriveBackupFileName(): string {
  return 'messledger-full-app-backup.json';
}

export function getFullAppLocalFileName(houseName: string, exportedAt?: string): string {
  const safeHouse =
    houseName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'mess';
  const datePart = (exportedAt ?? new Date().toISOString()).slice(0, 10);
  return `messledger-full-backup-${safeHouse}-${datePart}.json`;
}

export function buildFullAppBackupPayload(params: {
  state: MessState;
  chatMessages: ChatMessage[];
  accountEmail?: string;
  exportedAt?: string;
}): FullAppBackupPayload {
  const { state, chatMessages } = params;

  // Sanitize members so private PII stays minimal and avatars stay bounded
  const sanitizedMembers: Member[] = state.members.map((m) => ({
    id: m.id,
    name: m.name,
    room: m.room,
    role: m.role,
    active: m.active,
    avatarUrl: m.avatarUrl && m.avatarUrl.length <= 200_000 ? m.avatarUrl : undefined,
  }));

  const sortedMeals = [...state.meals].sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    return d !== 0 ? d : a.memberId.localeCompare(b.memberId);
  });

  // Keep recent bazar receipt photos bounded so Drive/Gmail payloads stay fast and reliable
  let remainingPhotoBytes = 1_500_000;
  const sortedExpenses = [...state.expenses]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((exp) => {
      let receiptUrl: string | undefined;
      if (exp.receiptUrl && exp.receiptUrl.length <= remainingPhotoBytes) {
        receiptUrl = exp.receiptUrl;
        remainingPhotoBytes -= exp.receiptUrl.length;
      }
      return {
        ...exp,
        receiptUrl,
      };
    });

  const sortedDeposits = [...state.deposits].sort((a, b) => b.date.localeCompare(a.date));
  const sortedFixedBills = [...(state.fixedBills ?? [])].sort((a, b) => b.date.localeCompare(a.date));

  let remainingChatImgBytes = 1_000_000;
  const sortedChat = [...chatMessages]
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .map((msg) => {
      let imageUrl: string | undefined;
      if (msg.imageUrl && msg.imageUrl.length <= remainingChatImgBytes) {
        imageUrl = msg.imageUrl;
        remainingChatImgBytes -= msg.imageUrl.length;
      }
      return {
        ...msg,
        imageUrl,
      };
    });

  return {
    version: 1,
    kind: 'full_app',
    app: 'MessLedger',
    exportedAt: params.exportedAt ?? new Date().toISOString(),
    accountEmail: params.accountEmail?.trim() || undefined,
    messId: state.messId ?? 'default',
    inviteCode: state.inviteCode,
    houseName: state.houseName,
    monthLabel: state.monthLabel,
    currency: state.currency,
    selectedDate: state.selectedDate,
    completedDates: [...(state.completedDates ?? [])].sort(),
    activeMemberId: state.activeMemberId,
    members: sanitizedMembers,
    meals: sortedMeals,
    expenses: sortedExpenses,
    deposits: sortedDeposits,
    fixedBills: sortedFixedBills,
    chatMessages: sortedChat,
  };
}

export function parseFullAppBackupJson(rawText: string): ParsedFullAppBackupResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { valid: false, error: 'Backup file is not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, error: 'Invalid MessLedger full backup format.' };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.app !== 'MessLedger' || obj.version !== 1 || obj.kind !== 'full_app') {
    return {
      valid: false,
      error: 'This file is not a valid MessLedger full app backup.',
    };
  }

  const houseName =
    typeof obj.houseName === 'string' && obj.houseName.trim().length >= 2
      ? obj.houseName.trim().slice(0, 60)
      : '';
  if (!houseName) {
    return { valid: false, error: 'Backup is missing house name metadata.' };
  }

  const monthLabel =
    typeof obj.monthLabel === 'string' && obj.monthLabel.trim().length >= 2
      ? obj.monthLabel.trim().slice(0, 40)
      : 'Current Month';

  const currency: CurrencyCode = VALID_CURRENCIES.has(obj.currency as CurrencyCode)
    ? (obj.currency as CurrencyCode)
    : 'BDT';

  const selectedDate =
    typeof obj.selectedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.selectedDate)
      ? obj.selectedDate
      : new Date().toISOString().slice(0, 10);

  const completedDates = Array.isArray(obj.completedDates)
    ? Array.from(
        new Set(
          obj.completedDates.filter(
            (d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d),
          ),
        ),
      ).sort()
    : [];

  const membersRaw = Array.isArray(obj.members) ? obj.members : [];
  const members: Member[] = [];
  const seenMemberIds = new Set<string>();
  for (const item of membersRaw) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    const id = typeof m.id === 'string' && m.id.trim() ? m.id.trim() : '';
    const name = typeof m.name === 'string' && m.name.trim().length >= 2 ? m.name.trim().slice(0, 80) : '';
    if (!id || !name || seenMemberIds.has(id)) continue;
    seenMemberIds.add(id);
    members.push({
      id,
      name,
      room: typeof m.room === 'string' && m.room.trim() ? m.room.trim().slice(0, 40) : 'Room',
      role: VALID_ROLES.has(m.role as Role) ? (m.role as Role) : 'member',
      active: m.active !== false,
      avatarUrl: typeof m.avatarUrl === 'string' && m.avatarUrl.trim() ? m.avatarUrl.trim() : undefined,
    });
  }

  if (members.length === 0) {
    return { valid: false, error: 'Backup contains no members to restore.' };
  }

  const meals: DailyMealEntry[] = [];
  if (Array.isArray(obj.meals)) {
    for (const item of obj.meals) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      const date = typeof m.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.date) ? m.date : '';
      const memberId = typeof m.memberId === 'string' ? m.memberId : '';
      if (!date || !seenMemberIds.has(memberId)) continue;
      const clampMeal = (v: unknown) => Math.max(0, Math.min(10, Math.round(Number(v ?? 0) || 0)));
      meals.push({
        date,
        memberId,
        breakfast: clampMeal(m.breakfast),
        lunch: clampMeal(m.lunch),
        dinner: clampMeal(m.dinner),
        guests: clampMeal(m.guests),
      });
    }
  }

  const expenses: Expense[] = [];
  if (Array.isArray(obj.expenses)) {
    for (const item of obj.expenses) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const date = typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : selectedDate;
      const description =
        typeof e.description === 'string' && e.description.trim().length >= 2
          ? e.description.trim().slice(0, 300)
          : 'Daily Bazar';
      const amount = Number(e.amount ?? 0);
      const paidByMemberId = typeof e.paidByMemberId === 'string' ? e.paidByMemberId : '';
      if (!Number.isFinite(amount) || amount <= 0 || !seenMemberIds.has(paidByMemberId)) continue;
      const category =
        e.category === 'protein' || e.category === 'pantry' || e.category === 'utilities'
          ? e.category
          : 'produce';
      expenses.push({
        id: typeof e.id === 'string' && e.id ? e.id : `exp_${expenses.length + 1}`,
        date,
        description,
        amount: Math.round(amount * 100) / 100,
        category,
        paidByMemberId,
        source: e.source === 'pool' ? 'pool' : 'personal',
        status: e.status === 'pending' ? 'pending' : 'approved',
        receiptUrl: typeof e.receiptUrl === 'string' && e.receiptUrl ? e.receiptUrl : undefined,
        deleteRequested: Boolean(e.deleteRequested),
      });
    }
  }

  const deposits: Deposit[] = [];
  if (Array.isArray(obj.deposits)) {
    for (const item of obj.deposits) {
      if (!item || typeof item !== 'object') continue;
      const d = item as Record<string, unknown>;
      const date = typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : selectedDate;
      const memberId = typeof d.memberId === 'string' ? d.memberId : '';
      const amount = Number(d.amount ?? 0);
      if (!Number.isFinite(amount) || amount <= 0 || !seenMemberIds.has(memberId)) continue;
      deposits.push({
        id: typeof d.id === 'string' && d.id ? d.id : `dep_${deposits.length + 1}`,
        date,
        memberId,
        amount: Math.round(amount * 100) / 100,
        method: d.method === 'bank' || d.method === 'wallet' ? d.method : 'cash',
        note: typeof d.note === 'string' && d.note.trim() ? d.note.trim().slice(0, 200) : undefined,
      });
    }
  }

  const fixedBills: FixedBill[] = [];
  if (Array.isArray(obj.fixedBills)) {
    for (const item of obj.fixedBills) {
      if (!item || typeof item !== 'object') continue;
      const b = item as Record<string, unknown>;
      const date = typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : selectedDate;
      const memberId = typeof b.memberId === 'string' ? b.memberId : '';
      const amount = Number(b.amount ?? 0);
      const billType: FixedBillType =
        b.billType === 'seat_rent' || b.billType === 'service_charge' || b.billType === 'khala_bill'
          ? b.billType
          : 'seat_rent';
      if (!Number.isFinite(amount) || amount <= 0 || !seenMemberIds.has(memberId)) continue;
      const paid = Boolean(b.paid);
      const paymentMethod =
        paid && (b.paymentMethod === 'cash' || b.paymentMethod === 'online')
          ? b.paymentMethod
          : paid
            ? 'cash'
            : undefined;
      const paidDate =
        paid && typeof b.paidDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.paidDate)
          ? b.paidDate
          : undefined;
      fixedBills.push({
        id: typeof b.id === 'string' && b.id ? b.id : `bill_${fixedBills.length + 1}`,
        date,
        memberId,
        billType,
        amount: Math.round(amount * 100) / 100,
        note: typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 200) : undefined,
        ...(paid ? { paid: true, paymentMethod, paidDate } : {}),
      });
    }
  }

  const chatMessages: ChatMessage[] = [];
  if (Array.isArray(obj.chatMessages)) {
    for (const item of obj.chatMessages) {
      if (!item || typeof item !== 'object') continue;
      const msg = item as Record<string, unknown>;
      const body = typeof msg.body === 'string' ? msg.body : '';
      const imageUrl =
        typeof msg.imageUrl === 'string' && msg.imageUrl.trim() ? msg.imageUrl.trim() : undefined;
      if (!validateChatMessageInput({ body, imageUrl }).valid) continue;
      const senderMemberId =
        typeof msg.senderMemberId === 'string' && seenMemberIds.has(msg.senderMemberId)
          ? msg.senderMemberId
          : members[0].id;
      const parsedTime = typeof msg.createdAt === 'string' ? Date.parse(msg.createdAt) : NaN;
      const createdAt = Number.isFinite(parsedTime)
        ? new Date(parsedTime).toISOString()
        : new Date().toISOString();
      chatMessages.push({
        id: typeof msg.id === 'string' && msg.id ? msg.id : `msg_${chatMessages.length + 1}`,
        messId: typeof obj.messId === 'string' ? obj.messId : '',
        senderMemberId,
        body: body.trim(),
        imageUrl,
        replyToMessageId:
          typeof msg.replyToMessageId === 'string' && msg.replyToMessageId
            ? msg.replyToMessageId
            : undefined,
        createdAt,
      });
    }
  }

  const activeMemberId =
    typeof obj.activeMemberId === 'string' && seenMemberIds.has(obj.activeMemberId)
      ? obj.activeMemberId
      : members[0].id;

  return {
    valid: true,
    payload: {
      version: 1,
      kind: 'full_app',
      app: 'MessLedger',
      exportedAt:
        typeof obj.exportedAt === 'string' && Number.isFinite(Date.parse(obj.exportedAt))
          ? obj.exportedAt
          : new Date().toISOString(),
      accountEmail:
        typeof obj.accountEmail === 'string' && obj.accountEmail.trim()
          ? obj.accountEmail.trim()
          : undefined,
      messId: typeof obj.messId === 'string' ? obj.messId : '',
      inviteCode: typeof obj.inviteCode === 'string' ? obj.inviteCode : undefined,
      houseName,
      monthLabel,
      currency,
      selectedDate,
      completedDates,
      activeMemberId,
      members,
      meals,
      expenses,
      deposits,
      fixedBills,
      chatMessages,
    },
  };
}

export function formatFullAppBackupEmailText(payload: FullAppBackupPayload): string {
  const messState: MessState = {
    messId: payload.messId,
    inviteCode: payload.inviteCode,
    houseName: payload.houseName,
    monthLabel: payload.monthLabel,
    currency: payload.currency,
    activeMemberId: payload.activeMemberId,
    selectedDate: payload.selectedDate,
    completedDates: payload.completedDates,
    members: payload.members,
    meals: payload.meals,
    expenses: payload.expenses,
    deposits: payload.deposits,
    fixedBills: payload.fixedBills ?? [],
  };
  const pool = calculatePoolSummary(messState);
  const summaries = calculateAllMemberSummaries(messState, pool);

  const lines: string[] = [
    `MessLedger Full App Backup — ${payload.houseName} (${payload.monthLabel})`,
    `Exported: ${new Date(payload.exportedAt).toLocaleString('en-US')}`,
    payload.accountEmail ? `Account Email: ${payload.accountEmail}` : '',
    '========================================',
    `Members: ${payload.members.length}`,
    `Total Meals: ${pool.totalMeals}`,
    `Meal Rate: ${formatCurrency(pool.mealRate, payload.currency)}`,
    `Approved Bazar/Expenses: ${formatCurrency(pool.totalApprovedExpenses, payload.currency)}`,
    `Total Fixed Bills (Seat/Service/Khala): ${formatCurrency(pool.totalFixedBills, payload.currency)}`,
    `Total Pool Deposits: ${formatCurrency(pool.totalPoolDeposits, payload.currency)}`,
    `Cash in Hand: ${formatCurrency(pool.cashInHand, payload.currency)}`,
    `Chat Messages: ${payload.chatMessages.length}`,
    '',
    'Member Balances:',
    ...summaries.map(
      (s) =>
        `- ${s.member.name} (${s.member.room}): ${s.totalMeals} meals | Cost ${formatCurrency(
          s.mealCost,
          payload.currency,
        )} | Balance ${formatCurrency(s.netBalance, payload.currency, true)} [${s.status}]`,
    ),
    '',
    'Attach this email\'s JSON file in MessLedger on any phone (or sign in with Google) to restore the complete mess ledger, meals, bazar records, deposits, and chat history.',
  ].filter((line) => line !== '');

  return lines.join('\n');
}
