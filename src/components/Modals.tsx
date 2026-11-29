import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Camera, Check, Trash2, UserPlus, X } from 'lucide-react';
import type {
  CurrencyCode,
  DailyMealEntry,
  DayMealInputItem,
  Deposit,
  DepositMethod,
  Expense,
  ExpenseCategory,
  FixedBill,
  FixedBillInputItem,
  FixedBillPaymentMethod,
  Member,
  MemberSummary,
  PaymentSource,
  Role,
} from '../types/mess';
import {
  applyWholeDayMealCount,
  buildFixedBillBatchFromThreeBoxes,
  canManageMess,
  formatCurrency,
  formatShortDate,
  getEntryMealTotal,
  getFixedBillLabel,
  getMemberTotalMealsMap,
  isBazarPhotoWithinRetention,
  summarizeMemberFixedBills,
  validateDepositInput,
  validateExpenseInput,
  validateMemberInput,
} from '../utils/messCalculations';
import { resizeImageFileToDataUrl } from '../utils/imageResize';
import { Avatar } from './Avatar';
import { MealStepper } from './MealStepper';
import { BalanceStatusBadge, RoleBadge } from './RoleBadge';

interface GlassSheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

function GlassSheet({ title, onClose, children }: GlassSheetProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const titleId = `sheet-title-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full sm:max-w-md glass-level-2 rounded-t-3xl sm:rounded-3xl p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] max-h-[88dvh] overflow-y-auto space-y-5"
      >
        {/* Drag handle affordance on mobile */}
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto -mt-1 sm:hidden" />

        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="font-display text-lg font-semibold text-white">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="w-9 h-9 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white hover:bg-white/[0.12] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {children}
      </div>
    </div>
  );
}

interface AddExpenseModalProps {
  members: Member[];
  activeMember: Member;
  defaultDate: string;
  onClose: () => void;
  onSubmit: (expense: Omit<Expense, 'id' | 'status'>) => void;
}

export function AddExpenseModal({
  members,
  activeMember,
  defaultDate,
  onClose,
  onSubmit,
}: AddExpenseModalProps) {
  const isManager = canManageMess(activeMember.role);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('produce');
  const [paidByMemberId, setPaidByMemberId] = useState(activeMember.id);
  const [source, setSource] = useState<PaymentSource>('personal');
  const [date, setDate] = useState(defaultDate);
  const [receiptUrl, setReceiptUrl] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const compressed = await resizeImageFileToDataUrl(file, {
        maxDimension: 900,
        maxDataUrlLength: 600_000,
        quality: 0.82,
      });
      setReceiptUrl(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bazar list image.');
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const shopperId = isManager ? paidByMemberId : activeMember.id;
    const check = validateExpenseInput({
      description,
      amount,
      paidByMemberId: shopperId,
      receiptUrl,
    });
    if (!check.valid) {
      setError(check.error ?? 'Invalid expense details.');
      return;
    }
    onSubmit({
      date,
      description: description.trim() || `Daily Bazar (${formatShortDate(date)})`,
      amount: Math.round(Number(amount) * 100) / 100,
      category,
      paidByMemberId: shopperId,
      source,
      receiptUrl,
    });
    onClose();
  };

  return (
    <GlassSheet title="Log Bazar / Expense" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="exp-desc" className="block text-xs font-medium text-slate-300 mb-1.5">
            Items & Description
          </label>
          <input
            id="exp-desc"
            type="text"
            enterKeyHint="next"
            placeholder="e.g. Fresh salmon, spinach & basmati rice"
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setError(null);
            }}
            className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="exp-amount" className="block text-xs font-medium text-slate-300 mb-1.5">
              Amount (৳) <span className="text-[#FB7185]" aria-hidden="true">*</span>{' '}
              <span className="text-[11px] text-slate-400 font-normal">(Required)</span>
            </label>
            <input
              id="exp-amount"
              type="number"
              inputMode="decimal"
              enterKeyHint="done"
              step="0.01"
              min="0.01"
              required
              aria-required="true"
              placeholder="0.00"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setError(null);
              }}
              className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm tabular-nums-strict bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div>
            <label htmlFor="exp-date" className="block text-xs font-medium text-slate-300 mb-1.5">
              Date
            </label>
            <input
              id="exp-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white focus:outline-none focus:border-emerald-400"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="exp-category" className="block text-xs font-medium text-slate-300 mb-1.5">
              Category
            </label>
            <select
              id="exp-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              className="w-full min-h-[44px] rounded-xl px-3 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white focus:outline-none focus:border-emerald-400"
            >
              <option value="produce" className="bg-[#0f131c]">Produce</option>
              <option value="protein" className="bg-[#0f131c]">Meat & Eggs</option>
              <option value="pantry" className="bg-[#0f131c]">Pantry</option>
              <option value="utilities" className="bg-[#0f131c]">Utilities</option>
            </select>
          </div>

          <div>
            <label htmlFor="exp-payer" className="block text-xs font-medium text-slate-300 mb-1.5">
              Shopper
            </label>
            <select
              id="exp-payer"
              value={isManager ? paidByMemberId : activeMember.id}
              disabled={!isManager}
              onChange={(e) => setPaidByMemberId(e.target.value)}
              className="w-full min-h-[44px] rounded-xl px-3 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white focus:outline-none focus:border-emerald-400 disabled:opacity-70"
            >
              {(isManager ? members : [activeMember]).map((m) => (
                <option key={m.id} value={m.id} className="bg-[#0f131c]">
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <span className="block text-xs font-medium text-slate-300 mb-1.5">
            Bazar List Photo (Optional)
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handlePhotoChange(e)}
            className="sr-only"
          />
          {receiptUrl ? (
            <div className="rounded-xl overflow-hidden border border-white/[0.12] bg-[#0D131F]/80">
              <img
                src={receiptUrl}
                alt="Bazar list preview"
                className="w-full max-h-36 object-contain bg-[#090D16]"
              />
              <div className="flex items-center justify-between px-3 py-1.5 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-xs font-semibold text-[#34D399] cursor-pointer"
                >
                  Change Photo
                </button>
                <button
                  type="button"
                  onClick={() => setReceiptUrl(undefined)}
                  className="text-xs font-medium text-slate-400 hover:text-[#FB7185] cursor-pointer"
                >
                  Remove
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-dashed border-white/[0.18] bg-[#0D131F]/65 hover:bg-[#19233B]/70 text-xs font-medium text-slate-300 hover:text-white flex items-center justify-center gap-2 cursor-pointer"
            >
              <Camera className="w-4 h-4 text-[#34D399]" aria-hidden="true" />
              <span>Upload Bazar List Photo</span>
            </button>
          )}
          <p className="text-[11px] text-slate-400 mt-1.5">
            {isBazarPhotoWithinRetention(date)
              ? 'Photos from the last 2 months are saved; older months keep amounts only.'
              : 'This date is older than 2 months — only the amount will be saved (photo will not be stored).'}
          </p>
        </div>

        <div>
          <p className="block text-xs font-medium text-slate-300 mb-1.5">Balance / Payment Source</p>
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-full bg-[#0D131F]/80 border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setSource('personal')}
              className={`min-h-[38px] rounded-full text-xs font-semibold transition-all cursor-pointer ${
                source === 'personal'
                  ? 'bg-white/[0.12] border border-white/[0.18] text-[#34D399]'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              Add to Profile Balance
            </button>
            <button
              type="button"
              onClick={() => setSource('pool')}
              className={`min-h-[38px] rounded-full text-xs font-semibold transition-all cursor-pointer ${
                source === 'pool'
                  ? 'bg-white/[0.12] border border-white/[0.18] text-[#34D399]'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              From Mess Pool
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-full text-sm font-medium bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="min-h-[44px] px-5 py-2 rounded-full text-sm font-semibold btn-primary-emerald cursor-pointer"
          >
            Save Expense
          </button>
        </div>
      </form>
    </GlassSheet>
  );
}

interface AddBillsAndDepositModalProps {
  houseName?: string;
  includeHousemates?: boolean;
  members: Member[];
  meals?: DailyMealEntry[];
  fixedBills?: FixedBill[];
  activeMemberId?: string;
  activeMemberRole?: Role;
  defaultDate: string;
  currency: CurrencyCode;
  initialTab?: 'bills' | 'deposit';
  onClose: () => void;
  onSubmitFixedBills: (input: {
    date: string;
    entries: FixedBillInputItem[];
    note?: string;
  }) => Promise<void>;
  onSetMemberFixedBillsPaid?: (input: {
    billIds: string[];
    paid: boolean;
    paymentMethod: FixedBillPaymentMethod;
    paidDate: string;
  }) => Promise<void>;
  onSubmitDeposit: (deposit: Omit<Deposit, 'id'>) => void;
  onChangeMemberRole?: (memberId: string, role: Role) => void;
  onToggleMemberActive?: (memberId: string) => void;
  onOpenAddMember?: () => void;
}

export function AddBillsAndDepositModal({
  houseName,
  includeHousemates = false,
  members,
  meals = [],
  fixedBills = [],
  activeMemberId,
  activeMemberRole = 'super_admin',
  defaultDate,
  currency,
  initialTab = 'bills',
  onClose,
  onSubmitFixedBills,
  onSetMemberFixedBillsPaid,
  onSubmitDeposit,
  onChangeMemberRole,
  onToggleMemberActive,
  onOpenAddMember,
}: AddBillsAndDepositModalProps) {
  const sheetTab = initialTab;
  const [level5Section, setLevel5Section] = useState<'bills' | 'housemates'>('bills');
  const isSuperAdmin = activeMemberRole === 'super_admin';
  const isManager = canManageMess(activeMemberRole);
  const superAdminCount = members.filter((m) => m.role === 'super_admin').length;

  // Fixed Bills 3-box state (Super Admin only)
  const [seatRent, setSeatRent] = useState('');
  const [khalaBill, setKhalaBill] = useState('');
  const [totalServiceCharge, setTotalServiceCharge] = useState('');
  const [billDate, setBillDate] = useState(defaultDate);
  const [billNote, setBillNote] = useState('');
  const [billError, setBillError] = useState<string | null>(null);
  const [savingBills, setSavingBills] = useState(false);

  // Member payment checklist state (Admin & Super Admin)
  const [draftMethods, setDraftMethods] = useState<Record<string, FixedBillPaymentMethod>>({});
  const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  // Pool Deposit state
  const [memberId, setMemberId] = useState(members[members.length - 1]?.id ?? members[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<DepositMethod>('cash');
  const [date, setDate] = useState(defaultDate);
  const [note, setNote] = useState('');
  const [depositError, setDepositError] = useState<string | null>(null);

  const mealsByMember = useMemo(() => getMemberTotalMealsMap(meals), [meals]);
  const activeMembers = useMemo(() => members.filter((m) => m.active), [members]);
  const activeUnder15Count = useMemo(
    () => activeMembers.filter((m) => (mealsByMember.get(m.id) ?? 0) < 15).length,
    [activeMembers, mealsByMember],
  );

  const previewBuild = useMemo(
    () =>
      buildFixedBillBatchFromThreeBoxes({
        members,
        meals,
        seatRent,
        totalServiceCharge,
        khalaBill,
      }),
    [members, meals, seatRent, totalServiceCharge, khalaBill],
  );

  const paymentRows = useMemo(
    () => summarizeMemberFixedBills(members, fixedBills),
    [members, fixedBills],
  );
  const paidRowCount = useMemo(
    () => paymentRows.filter((row) => row.isAllPaid).length,
    [paymentRows],
  );

  const handleBillsSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    if (!previewBuild.valid) {
      setBillError(previewBuild.error ?? 'Enter valid bill amounts.');
      return;
    }
    setSavingBills(true);
    setBillError(null);
    try {
      await onSubmitFixedBills({
        date: billDate,
        entries: previewBuild.entries,
        note: billNote.trim() || undefined,
      });
      setSeatRent('');
      setKhalaBill('');
      setTotalServiceCharge('');
      setBillNote('');
      onClose();
    } catch (err) {
      setBillError(err instanceof Error ? err.message : 'Failed to save fixed bills.');
    } finally {
      setSavingBills(false);
    }
  };

  const handleToggleMemberPaid = async (
    targetMemberId: string,
    billIds: string[],
    nextPaid: boolean,
    paymentMethod: FixedBillPaymentMethod,
  ) => {
    if (!onSetMemberFixedBillsPaid) return;
    setUpdatingMemberId(targetMemberId);
    setPaymentError(null);
    try {
      await onSetMemberFixedBillsPaid({
        billIds,
        paid: nextPaid,
        paymentMethod,
        paidDate: defaultDate,
      });
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Failed to update payment status.');
    } finally {
      setUpdatingMemberId(null);
    }
  };

  const handleMethodChange = async (
    targetMemberId: string,
    billIds: string[],
    isAllPaid: boolean,
    nextMethod: FixedBillPaymentMethod,
  ) => {
    setDraftMethods((prev) => ({ ...prev, [targetMemberId]: nextMethod }));
    if (isAllPaid && onSetMemberFixedBillsPaid) {
      setUpdatingMemberId(targetMemberId);
      setPaymentError(null);
      try {
        await onSetMemberFixedBillsPaid({
          billIds,
          paid: true,
          paymentMethod: nextMethod,
          paidDate: defaultDate,
        });
      } catch (err) {
        setPaymentError(err instanceof Error ? err.message : 'Failed to update payment method.');
      } finally {
        setUpdatingMemberId(null);
      }
    }
  };

  const handleDepositSubmit = (e: FormEvent) => {
    e.preventDefault();
    const check = validateDepositInput({ memberId, amount });
    if (!check.valid) {
      setDepositError(check.error ?? 'Invalid deposit details.');
      return;
    }
    onSubmitDeposit({
      memberId,
      amount: Math.round(Number(amount) * 100) / 100,
      method,
      date,
      note: note.trim() || undefined,
    });
    onClose();
  };

  return (
    <GlassSheet
      title={
        sheetTab === 'bills'
          ? includeHousemates && houseName
            ? houseName
            : isSuperAdmin
              ? 'Mess Bills & Payments'
              : 'Bill Payments'
          : 'Record Pool Deposit'
      }
      onClose={onClose}
    >
      {sheetTab === 'bills' ? (
        <div className="space-y-4">
          {includeHousemates && (
            <div
              role="tablist"
              aria-label={`${houseName ?? 'Mess'} sections`}
              className="grid grid-cols-2 gap-1.5 p-1 rounded-full bg-[#0D131F]/80 border border-white/[0.06]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={level5Section === 'bills'}
                data-testid="level5-tab-bills"
                onClick={() => setLevel5Section('bills')}
                className={`min-h-[38px] rounded-full text-xs font-semibold transition-all cursor-pointer ${
                  level5Section === 'bills'
                    ? 'bg-white/[0.12] border border-white/[0.18] text-[#34D399]'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Bills &amp; Payments
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={level5Section === 'housemates'}
                data-testid="level5-tab-housemates"
                onClick={() => setLevel5Section('housemates')}
                className={`min-h-[38px] rounded-full text-xs font-semibold transition-all cursor-pointer ${
                  level5Section === 'housemates'
                    ? 'bg-white/[0.12] border border-white/[0.18] text-[#34D399]'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Housemates ({members.length})
              </button>
            </div>
          )}

          {includeHousemates && level5Section === 'housemates' ? (
            <div data-testid="level5-housemates-panel" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-white">
                  Housemates &amp; Roles
                </h3>
                {isManager && onOpenAddMember && (
                  <button
                    type="button"
                    data-testid="level5-add-member-btn"
                    onClick={onOpenAddMember}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold btn-primary-emerald inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                    Add Member
                  </button>
                )}
              </div>

              <div className="space-y-2.5 max-h-[52vh] overflow-y-auto pr-0.5">
                {members.map((member) => {
                  const isSoleSuperAdmin = member.role === 'super_admin' && superAdminCount <= 1;

                  return (
                    <div
                      key={member.id}
                      className="rounded-2xl bg-[#0D131F]/65 border border-white/[0.07] p-3.5 flex flex-col gap-2.5"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar
                          name={member.name}
                          src={member.avatarUrl}
                          size="sm"
                          highlight={
                            member.role === 'super_admin'
                              ? 'emerald'
                              : member.role === 'manager'
                                ? 'amber'
                                : 'none'
                          }
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-white truncate">
                              {member.name}
                            </span>
                            <RoleBadge role={member.role} />
                          </div>
                          <p className="text-xs text-slate-400 truncate">
                            {member.room} · {member.active ? 'Active' : 'Paused'}
                            {member.email ? ` · ${member.email}` : ''}
                            {member.phone ? ` · ${member.phone}` : ''}
                          </p>
                        </div>
                      </div>

                      {(isSuperAdmin || (isManager && member.role !== 'super_admin')) && (
                        <div className="flex items-center justify-end gap-2 flex-wrap">
                          {isSuperAdmin && onChangeMemberRole && (
                            <select
                              aria-label={`Role for ${member.name}`}
                              value={member.role}
                              onChange={(e) => onChangeMemberRole(member.id, e.target.value as Role)}
                              className="min-h-[34px] rounded-full px-3 py-1 text-xs font-semibold bg-[#0B101B] border border-white/[0.12] text-white focus:outline-none focus:border-emerald-400 cursor-pointer"
                            >
                              <option value="super_admin" className="bg-[#0f131c]">
                                Super Admin
                              </option>
                              <option
                                value="manager"
                                disabled={isSoleSuperAdmin}
                                className="bg-[#0f131c]"
                              >
                                Monthly Manager
                              </option>
                              <option
                                value="member"
                                disabled={isSoleSuperAdmin}
                                className="bg-[#0f131c]"
                              >
                                Member
                              </option>
                            </select>
                          )}

                          {member.id !== activeMemberId &&
                            (isSuperAdmin || member.role !== 'super_admin') &&
                            onToggleMemberActive && (
                              <button
                                type="button"
                                onClick={() => onToggleMemberActive(member.id)}
                                className="min-h-[34px] px-3 py-1 rounded-full text-xs font-medium bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:bg-white/[0.12] cursor-pointer"
                              >
                                {member.active ? 'Pause' : 'Resume'}
                              </button>
                            )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-end pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-4 py-2 rounded-full text-sm font-medium bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
            <>
          {/* Super Admin ONLY: strictly 3 boxes (Seat Rent, Khala Bill, Service Charge) */}
          {isSuperAdmin && (
            <form
              onSubmit={(e) => void handleBillsSubmit(e)}
              data-testid="super-admin-three-bill-boxes"
              className="space-y-3.5"
            >
              <div className="rounded-2xl bg-[#0D131F]/70 border border-white/[0.1] overflow-hidden divide-y divide-white/[0.08]">
                {/* Row 1: Rent */}
                <div className="grid grid-cols-[1fr_minmax(130px,46%)] items-stretch">
                  <div className="px-3.5 py-2.5 flex flex-col justify-center border-r border-white/[0.08] min-w-0">
                    <label htmlFor="bill-seat-rent" className="text-xs sm:text-sm font-semibold text-white">
                      Rent
                    </label>
                  </div>
                  <div className="p-2 flex items-center">
                    <input
                      id="bill-seat-rent"
                      data-testid="input-seat-rent"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      placeholder="0"
                      value={seatRent}
                      onChange={(e) => {
                        setSeatRent(e.target.value);
                        setBillError(null);
                      }}
                      className="w-full min-h-[38px] rounded-xl px-3 py-1.5 text-base sm:text-sm text-right font-semibold tabular-nums-strict bg-[#0B101B] border border-white/[0.12] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </div>
                </div>

                {/* Row 2: Khala bill */}
                <div className="grid grid-cols-[1fr_minmax(130px,46%)] items-stretch">
                  <div className="px-3.5 py-2.5 flex flex-col justify-center border-r border-white/[0.08] min-w-0">
                    <label htmlFor="bill-khala" className="text-xs sm:text-sm font-semibold text-white">
                      Khala bill
                    </label>
                    <span className="text-[10px] text-amber-300 tabular-nums-strict truncate">
                      &lt;15 meals = 50% ({activeUnder15Count} half)
                    </span>
                  </div>
                  <div className="p-2 flex items-center">
                    <input
                      id="bill-khala"
                      data-testid="input-khala-bill"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      placeholder="0"
                      value={khalaBill}
                      onChange={(e) => {
                        setKhalaBill(e.target.value);
                        setBillError(null);
                      }}
                      className="w-full min-h-[38px] rounded-xl px-3 py-1.5 text-base sm:text-sm text-right font-semibold tabular-nums-strict bg-[#0B101B] border border-white/[0.12] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </div>
                </div>

                {/* Row 3: Total Service Charge */}
                <div className="grid grid-cols-[1fr_minmax(130px,46%)] items-stretch">
                  <div className="px-3.5 py-2.5 flex flex-col justify-center border-r border-white/[0.08] min-w-0">
                    <label htmlFor="bill-service-charge" className="text-xs sm:text-sm font-semibold text-white">
                      Total Service Charge
                    </label>
                  </div>
                  <div className="p-2 flex items-center">
                    <input
                      id="bill-service-charge"
                      data-testid="input-service-charge"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      placeholder="0"
                      value={totalServiceCharge}
                      onChange={(e) => {
                        setTotalServiceCharge(e.target.value);
                        setBillError(null);
                      }}
                      className="w-full min-h-[38px] rounded-xl px-3 py-1.5 text-base sm:text-sm text-right font-semibold tabular-nums-strict bg-[#0B101B] border border-white/[0.12] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </div>
                </div>
              </div>

              {billError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2"
                >
                  {billError}
                </p>
              )}

              <div className="flex items-center justify-between gap-2">
                {previewBuild.valid ? (
                  <div
                    data-testid="bills-preview-box"
                    className="min-w-0 rounded-xl bg-emerald-500/10 border border-emerald-400/25 px-3 py-2 text-xs tabular-nums-strict flex-1 flex items-center justify-between gap-2"
                  >
                    <span className="font-semibold text-emerald-200 truncate">
                      {previewBuild.memberPreviews.length}{' '}
                      {previewBuild.memberPreviews.length === 1 ? 'member' : 'members'}
                      {activeUnder15Count > 0 && Number(khalaBill) > 0
                        ? ` (${activeUnder15Count} × 50%)`
                        : ''}
                    </span>
                    <span className="font-bold text-[#34D399] shrink-0">
                      {formatCurrency(previewBuild.grandTotal, currency)}
                    </span>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-400">
                    Enter Seat Rent, Khala Bill, or Service Charge
                  </span>
                )}

                <button
                  type="submit"
                  disabled={savingBills}
                  data-testid="submit-fixed-bills-btn"
                  className="min-h-[40px] px-5 py-2 rounded-full text-sm font-semibold btn-primary-emerald shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {savingBills ? 'Saving...' : 'Save'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bill-date" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Billing Date
                  </label>
                  <input
                    id="bill-date"
                    type="date"
                    value={billDate}
                    onChange={(e) => setBillDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl px-3 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>

                <div>
                  <label htmlFor="bill-note" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Note (Optional)
                  </label>
                  <input
                    id="bill-note"
                    type="text"
                    enterKeyHint="done"
                    placeholder="e.g. Nov monthly bill"
                    value={billNote}
                    onChange={(e) => setBillNote(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl px-3 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </div>
            </form>
          )}

          {/* Member Payment Checklist: Admin & Super Admin (Only section Admin sees) */}
          <div
            data-testid="member-bill-payments-section"
            className="rounded-2xl bg-[#0D131F]/65 border border-white/[0.07] p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-white">Member Bill Payments</h3>
              <span className="text-[11px] font-semibold text-[#34D399] tabular-nums-strict">
                {paidRowCount} / {paymentRows.length} Paid
              </span>
            </div>

            {paymentRows.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">
                No bills assigned yet. Super Admin can add Seat Rent, Khala Bill, and Service Charge first.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
                {paymentRows.map((row) => {
                  const selectedMethod = draftMethods[row.member.id] ?? row.paymentMethod;
                  const isBusy = updatingMemberId === row.member.id;
                  return (
                    <div
                      key={row.member.id}
                      data-testid={`member-bill-payment-row-${row.member.id}`}
                      className={`rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 border transition-colors ${
                        row.isAllPaid
                          ? 'bg-emerald-500/10 border-emerald-400/35'
                          : 'bg-[#0B101B]/80 border-white/[0.07]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <Avatar
                          name={row.member.name}
                          src={row.member.avatarUrl}
                          size="sm"
                          highlight={row.isAllPaid ? 'emerald' : 'none'}
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            {row.member.name}
                          </p>
                          <p className="text-[11px] text-slate-400 tabular-nums-strict truncate">
                            {formatCurrency(row.totalAmount, currency)}
                            {row.isAllPaid
                              ? ` · Paid (${selectedMethod === 'online' ? 'Online' : 'Cash'})`
                              : ' · Unpaid'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <select
                          aria-label={`Payment method for ${row.member.name}`}
                          data-testid={`bill-payment-method-${row.member.id}`}
                          disabled={isBusy}
                          value={selectedMethod}
                          onChange={(e) =>
                            void handleMethodChange(
                              row.member.id,
                              row.billIds,
                              row.isAllPaid,
                              e.target.value === 'online' ? 'online' : 'cash',
                            )
                          }
                          className="min-h-[36px] rounded-lg px-2 py-1 text-xs font-semibold bg-[#0D131F] border border-white/[0.14] text-white focus:outline-none focus:border-emerald-400 cursor-pointer disabled:opacity-50"
                        >
                          <option value="cash" className="bg-[#0f131c]">
                            Cash
                          </option>
                          <option value="online" className="bg-[#0f131c]">
                            Online
                          </option>
                        </select>

                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={row.isAllPaid}
                          aria-label={`Mark ${row.member.name} bills paid`}
                          data-testid={`bill-paid-checkbox-${row.member.id}`}
                          disabled={isBusy}
                          onClick={() =>
                            void handleToggleMemberPaid(
                              row.member.id,
                              row.billIds,
                              !row.isAllPaid,
                              selectedMethod,
                            )
                          }
                          className={`min-h-[36px] px-2.5 py-1 rounded-lg border inline-flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                            row.isAllPaid
                              ? 'bg-[#34D399]/20 border-[#34D399] text-[#34D399]'
                              : 'bg-white/[0.05] border-white/[0.15] text-slate-300 hover:text-white'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-4 h-4 rounded flex items-center justify-center border ${
                              row.isAllPaid
                                ? 'bg-[#34D399] border-[#34D399] text-[#090D16]'
                                : 'border-white/30 bg-transparent'
                            }`}
                          >
                            {row.isAllPaid && <Check className="w-3 h-3 stroke-[2.75]" />}
                          </span>
                          <span>{isBusy ? '...' : 'Paid'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {paymentError && (
              <p
                role="alert"
                className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2"
              >
                {paymentError}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 py-2 rounded-full text-sm font-medium bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
            </>
          )}
        </div>
      ) : (
        <form onSubmit={handleDepositSubmit} className="space-y-4">
          <div>
            <label htmlFor="dep-member" className="block text-xs font-medium text-slate-300 mb-1.5">
              Housemate
            </label>
            <select
              id="dep-member"
              value={memberId}
              onChange={(e) => {
                setMemberId(e.target.value);
                setDepositError(null);
              }}
              className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white focus:outline-none focus:border-emerald-400"
            >
              {members.map((m) => (
                <option key={m.id} value={m.id} className="bg-[#0f131c]">
                  {m.name} ({m.room})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="dep-amount" className="block text-xs font-medium text-slate-300 mb-1.5">
                Deposit Amount (৳)
              </label>
              <input
                id="dep-amount"
                type="number"
                inputMode="decimal"
                enterKeyHint="next"
                step="0.01"
                min="0.01"
                placeholder="0.00"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setDepositError(null);
                }}
                className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm tabular-nums-strict bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <label htmlFor="dep-date" className="block text-xs font-medium text-slate-300 mb-1.5">
                Date
              </label>
              <input
                id="dep-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white focus:outline-none focus:border-emerald-400"
              />
            </div>
          </div>

          <div>
            <p className="block text-xs font-medium text-slate-300 mb-1.5">Payment Method</p>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-full bg-[#0D131F]/80 border border-white/[0.06]">
              {(['cash', 'bank', 'wallet'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`min-h-[38px] rounded-full text-xs font-semibold capitalize transition-all cursor-pointer ${
                    method === m
                      ? 'bg-white/[0.12] border border-white/[0.18] text-[#34D399]'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="dep-note" className="block text-xs font-medium text-slate-300 mb-1.5">
              Note (Optional)
            </label>
            <input
              id="dep-note"
              type="text"
              enterKeyHint="done"
              placeholder="e.g. Second installment or rent payment"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
          </div>

          {depositError && (
            <p
              role="alert"
              className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2"
            >
              {depositError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-full text-sm font-medium bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2 rounded-full text-sm font-semibold btn-primary-emerald cursor-pointer"
            >
              Confirm Deposit
            </button>
          </div>
        </form>
      )}
    </GlassSheet>
  );
}

interface AddDepositModalProps {
  members: Member[];
  defaultDate: string;
  onClose: () => void;
  onSubmit: (deposit: Omit<Deposit, 'id'>) => void;
}

export function AddDepositModal({
  members,
  defaultDate,
  onClose,
  onSubmit,
}: AddDepositModalProps) {
  return (
    <AddBillsAndDepositModal
      members={members}
      defaultDate={defaultDate}
      currency="BDT"
      initialTab="deposit"
      onClose={onClose}
      onSubmitFixedBills={async () => undefined}
      onSubmitDeposit={onSubmit}
    />
  );
}

interface AddMemberModalProps {
  canAssignRole: boolean;
  onClose: () => void;
  onSubmit: (input: {
    name: string;
    room: string;
    email?: string;
    phone?: string;
    role: 'super_admin' | 'manager' | 'member';
  }) => void;
}

export function AddMemberModal({ canAssignRole, onClose, onSubmit }: AddMemberModalProps) {
  const [name, setName] = useState('');
  const [room, setRoom] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'super_admin' | 'manager' | 'member'>('member');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const check = validateMemberInput({ name, room, email, phone });
    if (!check.valid) {
      setError(check.error ?? 'Invalid member details.');
      return;
    }
    onSubmit({
      name: name.trim(),
      room: room.trim(),
      email: email.trim() ? email.trim().toLowerCase() : undefined,
      phone: phone.trim() ? phone.trim() : undefined,
      role: canAssignRole ? role : 'member',
    });
    onClose();
  };

  return (
    <GlassSheet title="Add Housemate" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="member-name" className="block text-xs font-medium text-slate-300 mb-1.5">
            Full Name
          </label>
          <input
            id="member-name"
            type="text"
            enterKeyHint="next"
            placeholder="e.g. Tariq Hasan"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="member-room" className="block text-xs font-medium text-slate-300 mb-1.5">
              Room / Suite
            </label>
            <input
              id="member-room"
              type="text"
              enterKeyHint="next"
              placeholder="e.g. Suite 4E"
              value={room}
              onChange={(e) => {
                setRoom(e.target.value);
                setError(null);
              }}
              className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
          </div>

          {canAssignRole && (
            <div>
              <label htmlFor="member-role" className="block text-xs font-medium text-slate-300 mb-1.5">
                Initial Role
              </label>
              <select
                id="member-role"
                value={role}
                onChange={(e) => setRole(e.target.value as 'super_admin' | 'manager' | 'member')}
                className="w-full min-h-[44px] rounded-xl px-3 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white focus:outline-none focus:border-emerald-400"
              >
                <option value="member" className="bg-[#0f131c]">Member</option>
                <option value="manager" className="bg-[#0f131c]">Monthly Manager</option>
                <option value="super_admin" className="bg-[#0f131c]">Super Admin</option>
              </select>
            </div>
          )}
        </div>

        <div>
          <label htmlFor="member-email" className="block text-xs font-medium text-slate-300 mb-1.5">
            Email (Optional — auto-joins mess on sign-in)
          </label>
          <input
            id="member-email"
            type="email"
            inputMode="email"
            enterKeyHint="next"
            placeholder="e.g. tariq@gmail.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setError(null);
            }}
            className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
          />
        </div>

        <div>
          <label htmlFor="member-phone" className="block text-xs font-medium text-slate-300 mb-1.5">
            Phone Number (Optional — auto-joins mess &amp; OTP reset)
          </label>
          <input
            id="member-phone"
            type="tel"
            inputMode="tel"
            enterKeyHint="done"
            placeholder="e.g. +8801712345678"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setError(null);
            }}
            className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
          />
        </div>

        {error && (
          <p role="alert" className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-full text-sm font-medium bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="min-h-[44px] px-5 py-2 rounded-full text-sm font-semibold btn-primary-emerald cursor-pointer"
          >
            Add to Mess
          </button>
        </div>
      </form>
    </GlassSheet>
  );
}

interface MemberStatementModalProps {
  summary: MemberSummary;
  deposits: Deposit[];
  personalExpenses: Expense[];
  fixedBills: FixedBill[];
  canManage: boolean;
  currency: CurrencyCode;
  mealRate: number;
  onDeleteFixedBill?: (billId: string) => void;
  onClose: () => void;
}

export function MemberStatementModal({
  summary,
  deposits,
  personalExpenses,
  fixedBills,
  canManage,
  currency,
  mealRate,
  onDeleteFixedBill,
  onClose,
}: MemberStatementModalProps) {
  const { member, totalMeals, totalContributed, mealCost, fixedBillsTotal, netBalance, status } =
    summary;
  const memberDeposits = deposits.filter((d) => d.memberId === member.id);
  const memberBazars = personalExpenses.filter((e) => e.paidByMemberId === member.id);
  const memberFixedBills = fixedBills.filter((b) => b.memberId === member.id);
  const totalMemberBazar = memberBazars.reduce((sum, e) => sum + e.amount, 0);

  return (
    <GlassSheet title={`${member.name} Statement`} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Avatar
              name={member.name}
              src={member.avatarUrl}
              size="md"
              highlight={status === 'DUE' ? 'rose' : status === 'AHEAD' ? 'emerald' : 'none'}
            />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-white">{member.room}</span>
                <RoleBadge role={member.role} />
              </div>
              <p className="text-xs text-slate-400 tabular-nums-strict mt-0.5">
                {totalMeals} meals × {formatCurrency(mealRate, currency)}
              </p>
            </div>
          </div>

          <div className="text-right">
            <p
              className={`text-xl font-bold tabular-nums-strict ${
                status === 'DUE'
                  ? 'text-[#FB7185]'
                  : status === 'AHEAD'
                    ? 'text-[#34D399]'
                    : 'text-white'
              }`}
            >
              {formatCurrency(netBalance, currency, true)}
            </p>
            <div className="mt-1 flex justify-end">
              <BalanceStatusBadge status={status} />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#0D131F]/70 border border-white/[0.06] p-3.5">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Paid / Credited
            </p>
            <p className="text-sm sm:text-base font-bold text-[#34D399] tabular-nums-strict mt-0.5 truncate">
              {formatCurrency(totalContributed, currency)}
            </p>
          </div>
          <div className="min-w-0 text-right">
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Meal Charge
            </p>
            <p className="text-sm sm:text-base font-bold text-white tabular-nums-strict mt-0.5 truncate">
              {formatCurrency(mealCost, currency)}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Seat · Service · Khala
            </p>
            <p className="text-sm sm:text-base font-bold text-slate-100 tabular-nums-strict mt-0.5 truncate">
              {formatCurrency(fixedBillsTotal, currency)}
            </p>
          </div>
          <div className="min-w-0 text-right">
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Total Bazar
            </p>
            <p className="text-sm sm:text-base font-bold text-slate-100 tabular-nums-strict mt-0.5 truncate">
              {formatCurrency(totalMemberBazar, currency)}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-400">
            Fixed Bills ({memberFixedBills.length})
          </h3>
          {memberFixedBills.length === 0 ? (
            <p className="text-xs text-slate-400 py-1.5">
              No seat rent, service charge, or khala bill assigned yet.
            </p>
          ) : (
            <div className="space-y-2">
              {memberFixedBills.map((bill) => (
                <div
                  key={bill.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[#0D131F]/65 border border-white/[0.06] px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-white flex items-center gap-1.5 flex-wrap">
                      <span>{getFixedBillLabel(bill.billType)}</span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                          bill.paid
                            ? 'bg-emerald-500/15 text-[#34D399]'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {bill.paid
                          ? `Paid · ${bill.paymentMethod === 'online' ? 'Online' : 'Cash'}`
                          : 'Unpaid'}
                      </span>
                    </p>
                    <p className="text-slate-400 truncate">
                      {formatShortDate(bill.date)}
                      {bill.note ? ` · ${bill.note}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-semibold tabular-nums-strict ${
                        bill.paid ? 'text-[#34D399]' : 'text-[#FB7185]'
                      }`}
                    >
                      {bill.paid ? '' : '-'}
                      {formatCurrency(bill.amount, currency)}
                    </span>
                    {canManage && onDeleteFixedBill && (
                      <button
                        type="button"
                        onClick={() => onDeleteFixedBill(bill.id)}
                        aria-label={`Remove ${getFixedBillLabel(bill.billType)}`}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-[#FB7185] hover:bg-rose-500/15 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-400">
            Pool Deposits
          </h3>
          {memberDeposits.length === 0 ? (
            <p className="text-xs text-slate-400 py-1.5">No pool deposits recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {memberDeposits.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between rounded-xl bg-[#0D131F]/65 border border-white/[0.06] px-3 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-medium text-white capitalize">
                      Pool Deposit ({d.method})
                    </p>
                    <p className="text-slate-400">
                      {formatShortDate(d.date)}
                      {d.note ? ` · ${d.note}` : ''}
                    </p>
                  </div>
                  <span className="font-semibold text-[#34D399] tabular-nums-strict">
                    +{formatCurrency(d.amount, currency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-400">
            Bazar Done ({memberBazars.length})
          </h3>
          {memberBazars.length === 0 ? (
            <p className="text-xs text-slate-400 py-1.5">No bazar entries logged by this member.</p>
          ) : (
            <div className="space-y-2">
              {memberBazars.map((e) => (
                <div
                  key={e.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[#0D131F]/65 border border-white/[0.06] px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-white truncate">{e.description}</p>
                    <p className="text-slate-400">
                      {formatShortDate(e.date)} ·{' '}
                      {e.source === 'pool' ? 'Paid from Pool' : 'Personal Credit'} ·{' '}
                      {e.status === 'pending' ? 'Pending' : 'Approved'}
                    </p>
                  </div>
                  <span
                    className={`font-semibold tabular-nums-strict shrink-0 ${
                      e.source === 'personal' && e.status === 'approved'
                        ? 'text-[#34D399]'
                        : 'text-slate-200'
                    }`}
                  >
                    {e.source === 'personal' && e.status === 'approved'
                      ? `+${formatCurrency(e.amount, currency)}`
                      : formatCurrency(e.amount, currency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </GlassSheet>
  );
}

interface RecordDayMealsModalProps {
  date: string;
  members: Member[];
  meals: DailyMealEntry[];
  onClose: () => void;
  onSubmit: (input: {
    date: string;
    entries: DayMealInputItem[];
    markComplete: boolean;
  }) => Promise<void>;
}

export function RecordDayMealsModal({
  date,
  members,
  meals,
  onClose,
  onSubmit,
}: RecordDayMealsModalProps) {
  const activeMembers = members.filter((m) => m.active);
  const [drafts, setDrafts] = useState<Record<string, DayMealInputItem>>(() => {
    const initial: Record<string, DayMealInputItem> = {};
    for (const m of activeMembers) {
      const existing = meals.find((entry) => entry.date === date && entry.memberId === m.id);
      initial[m.id] = {
        memberId: m.id,
        breakfast: existing?.breakfast ?? 0,
        lunch: existing?.lunch ?? 0,
        dinner: existing?.dinner ?? 0,
        guests: existing?.guests ?? 0,
      };
    }
    return initial;
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateSlot = (
    memberId: string,
    slot: 'breakfast' | 'lunch' | 'dinner' | 'guests',
    value: number,
  ) => {
    setError(null);
    setDrafts((prev) => ({
      ...prev,
      [memberId]: {
        ...(prev[memberId] ?? { memberId, breakfast: 0, lunch: 0, dinner: 0, guests: 0 }),
        [slot]: value,
      },
    }));
  };

  const applyPreset = (memberId: string, wholeDayTotal: number) => {
    setError(null);
    const mapped = applyWholeDayMealCount(wholeDayTotal);
    setDrafts((prev) => ({
      ...prev,
      [memberId]: {
        memberId,
        ...mapped,
      },
    }));
  };

  const draftList = activeMembers.map(
    (m) => drafts[m.id] ?? { memberId: m.id, breakfast: 0, lunch: 0, dinner: 0, guests: 0 },
  );
  const summaryTotals = draftList.reduce(
    (acc, item) => ({
      breakfast: acc.breakfast + item.breakfast,
      lunch: acc.lunch + item.lunch,
      dinner: acc.dinner + item.dinner,
      guests: acc.guests + item.guests,
      total: acc.total + getEntryMealTotal(item),
    }),
    { breakfast: 0, lunch: 0, dinner: 0, guests: 0, total: 0 },
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        date,
        entries: draftList,
        markComplete: true,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save daily meals.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <GlassSheet title={`Record Day Meals · ${formatShortDate(date)}`} onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid grid-cols-4 gap-2 rounded-xl bg-[#0D131F]/70 border border-white/[0.06] p-2.5 text-center">
          <div>
            <p className="text-[9px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Bfast
            </p>
            <p className="text-base font-bold text-white tabular-nums-strict">
              {summaryTotals.breakfast}
            </p>
          </div>
          <div>
            <p className="text-[9px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Lunch
            </p>
            <p className="text-base font-bold text-white tabular-nums-strict">
              {summaryTotals.lunch}
            </p>
          </div>
          <div>
            <p className="text-[9px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Dinner
            </p>
            <p className="text-base font-bold text-white tabular-nums-strict">
              {summaryTotals.dinner}
            </p>
          </div>
          <div>
            <p className="text-[9px] font-semibold uppercase tracking-[0.06em] text-emerald-300">
              Total
            </p>
            <p className="text-base font-bold text-[#34D399] tabular-nums-strict">
              {summaryTotals.total}
            </p>
          </div>
        </div>

        <div className="space-y-3 max-h-[48vh] overflow-y-auto pr-0.5">
          {activeMembers.map((member) => {
            const entry = drafts[member.id] ?? {
              memberId: member.id,
              breakfast: 0,
              lunch: 0,
              dinner: 0,
              guests: 0,
            };
            const memberTotal = getEntryMealTotal(entry);

            return (
              <div
                key={member.id}
                data-testid={`day-modal-member-${member.id}`}
                className="rounded-2xl bg-[#0D131F]/70 border border-white/[0.08] p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      name={member.name}
                      src={member.avatarUrl}
                      size="sm"
                      highlight={memberTotal > 0 ? 'emerald' : 'none'}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-semibold text-white truncate">
                          {member.name}
                        </span>
                        <RoleBadge role={member.role} />
                      </div>
                      <p className="text-[11px] text-slate-400">{member.room}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0" role="group" aria-label={`Quick whole-day meals for ${member.name}`}>
                    {[0, 1, 2, 3].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => applyPreset(member.id, preset)}
                        className={`w-7 h-7 rounded-full text-xs font-semibold tabular-nums-strict transition-colors cursor-pointer ${
                          memberTotal === preset
                            ? 'bg-emerald-500/25 border border-emerald-400/50 text-[#34D399]'
                            : 'bg-white/[0.06] border border-white/[0.08] text-slate-400 hover:text-white'
                        }`}
                        title={`${preset} meal${preset === 1 ? '' : 's'}`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-2.5 py-1.5">
                    <span className="text-[11px] font-medium text-slate-300">Bfast</span>
                    <MealStepper
                      label={`Breakfast for ${member.name}`}
                      value={entry.breakfast}
                      max={5}
                      compact
                      onChange={(val) => updateSlot(member.id, 'breakfast', val)}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-2.5 py-1.5">
                    <span className="text-[11px] font-medium text-slate-300">Lunch</span>
                    <MealStepper
                      label={`Lunch for ${member.name}`}
                      value={entry.lunch}
                      max={5}
                      compact
                      onChange={(val) => updateSlot(member.id, 'lunch', val)}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-2.5 py-1.5">
                    <span className="text-[11px] font-medium text-slate-300">Dinner</span>
                    <MealStepper
                      label={`Dinner for ${member.name}`}
                      value={entry.dinner}
                      max={5}
                      compact
                      onChange={(val) => updateSlot(member.id, 'dinner', val)}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-2.5 py-1.5">
                    <span className="text-[11px] font-medium text-slate-300">Guest</span>
                    <MealStepper
                      label={`Guests for ${member.name}`}
                      value={entry.guests}
                      max={10}
                      compact
                      onChange={(val) => updateSlot(member.id, 'guests', val)}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {error && (
          <p
            role="alert"
            className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2"
          >
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-full text-sm font-medium bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || activeMembers.length === 0}
            data-testid="save-complete-day-meals"
            className="min-h-[44px] px-5 py-2 rounded-full text-sm font-semibold btn-primary-emerald inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Check className="w-4 h-4" aria-hidden="true" />
            {submitting ? 'Saving...' : 'Save & Complete Day'}
          </button>
        </div>
      </form>
    </GlassSheet>
  );
}
