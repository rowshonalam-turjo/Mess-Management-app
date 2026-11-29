export type Role = 'super_admin' | 'manager' | 'member';

export type CurrencyCode = 'USD' | 'BDT' | 'INR' | 'EUR';

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'guests';

export type ExpenseCategory = 'produce' | 'protein' | 'pantry' | 'utilities';

export type PaymentSource = 'pool' | 'personal';

export type ApprovalStatus = 'approved' | 'pending';

export type DepositMethod = 'cash' | 'bank' | 'wallet';

export type FixedBillType = 'seat_rent' | 'service_charge' | 'khala_bill';

export type FixedBillPaymentMethod = 'cash' | 'online';

export interface Member {
  id: string;
  uid?: string;
  email?: string;
  phone?: string;
  name: string;
  room: string;
  role: Role;
  avatarUrl?: string;
  active: boolean;
}

export interface DailyMealEntry {
  date: string; // YYYY-MM-DD
  memberId: string;
  breakfast: number;
  lunch: number;
  dinner: number;
  guests: number;
}

export interface DayMealInputItem {
  memberId: string;
  breakfast: number;
  lunch: number;
  dinner: number;
  guests: number;
}

export interface Expense {
  id: string;
  date: string; // YYYY-MM-DD
  description: string;
  amount: number;
  category: ExpenseCategory;
  paidByMemberId: string;
  source: PaymentSource;
  status: ApprovalStatus;
  receiptUrl?: string;
  deleteRequested?: boolean;
}

export interface Deposit {
  id: string;
  date: string; // YYYY-MM-DD
  memberId: string;
  amount: number;
  method: DepositMethod;
  note?: string;
}

export interface FixedBill {
  id: string;
  date: string; // YYYY-MM-DD
  memberId: string;
  billType: FixedBillType;
  amount: number;
  note?: string;
  paid?: boolean;
  paymentMethod?: FixedBillPaymentMethod;
  paidDate?: string;
}

export interface FixedBillInputItem {
  memberId: string;
  billType: FixedBillType;
  amount: number;
}

export interface UserAccount {
  uid: string;
  name: string;
  email?: string;
  phone?: string;
  avatarUrl?: string;
}

export interface MessSummaryItem {
  id: string;
  inviteCode: string;
  houseName: string;
  monthLabel: string;
  currency: CurrencyCode;
  selectedDate: string;
  role: Role;
  memberCount: number;
  myMemberId: string;
}

export interface MessLobbyResponse {
  user: UserAccount;
  messes: MessSummaryItem[];
}

export interface MessState {
  messId?: string;
  inviteCode?: string;
  houseName: string;
  monthLabel: string;
  currency: CurrencyCode;
  activeMemberId: string;
  selectedDate: string;
  completedDates: string[];
  members: Member[];
  meals: DailyMealEntry[];
  expenses: Expense[];
  deposits: Deposit[];
  fixedBills?: FixedBill[];
}

export interface PoolSummary {
  totalApprovedExpenses: number;
  totalPendingExpenses: number;
  poolPaidApprovedExpenses: number;
  personalReimbursements: number;
  totalPoolDeposits: number;
  totalFixedBills: number;
  cashInHand: number;
  totalMeals: number;
  mealRate: number;
}

export type MemberBalanceStatus = 'AHEAD' | 'SETTLED' | 'DUE';

export interface MemberSummary {
  member: Member;
  totalMeals: number;
  directDeposits: number;
  personalExpenseCredits: number;
  totalContributed: number;
  mealCost: number;
  mealBalance: number;
  seatRent: number;
  serviceCharge: number;
  khalaBill: number;
  fixedBillsTotal: number;
  fixedBillsPaidTotal: number;
  unpaidFixedBillsTotal: number;
  netBalance: number;
  status: MemberBalanceStatus;
}

export interface SettlementTransfer {
  fromMemberId: string;
  fromName: string;
  toName: string;
  amount: number;
}

export interface ChatMessage {
  id: string;
  messId: string;
  senderMemberId: string;
  body: string;
  imageUrl?: string;
  replyToMessageId?: string;
  createdAt: string; // ISO timestamp
}

export type ChatWsEvent =
  | { type: 'chat:message'; message: ChatMessage }
  | { type: 'chat:deleted'; messageId: string }
  | { type: 'chat:presence'; onlineMemberIds: string[] }
  | { type: 'chat:typing'; memberId: string; name: string; isTyping: boolean };
