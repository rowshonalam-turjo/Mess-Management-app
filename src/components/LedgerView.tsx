import { useMemo, useState, type FormEvent } from 'react';
import { Check, Copy, Plus, ReceiptText, ShoppingBag } from 'lucide-react';
import type {
  CurrencyCode,
  Expense,
  FixedBill,
  FixedBillPaymentMethod,
  Member,
  MemberSummary,
  PoolSummary,
  SettlementTransfer,
} from '../types/mess';
import {
  calculateFixedBillBreakdown,
  calculateMemberBazarStats,
  calculateMessDueTotals,
  canManageMess,
  formatCurrency,
  summarizeMemberFixedBills,
} from '../utils/messCalculations';
import { Avatar } from './Avatar';

interface LedgerViewProps {
  houseName: string;
  monthLabel: string;
  inviteCode?: string;
  expenses: Expense[];
  fixedBills: FixedBill[];
  summaries: MemberSummary[];
  poolSummary: PoolSummary;
  transfers: SettlementTransfer[];
  activeMember: Member;
  currency: CurrencyCode;
  defaultDate: string;
  onOpenAddBills: () => void;
  onToggleMemberBillsPaid?: (input: {
    billIds: string[];
    paid: boolean;
    paymentMethod: FixedBillPaymentMethod;
    paidDate: string;
  }) => Promise<void>;
  onSaveMemberBillNote?: (input: { billIds: string[]; note: string }) => Promise<void>;
  onSelectMemberStatement: (memberId: string) => void;
}

export function LedgerView({
  houseName,
  monthLabel,
  inviteCode,
  expenses,
  fixedBills,
  summaries,
  poolSummary,
  transfers: _transfers,
  activeMember,
  currency,
  defaultDate,
  onOpenAddBills,
  onToggleMemberBillsPaid,
  onSaveMemberBillNote,
  onSelectMemberStatement,
}: LedgerViewProps) {
  const isManager = canManageMess(activeMember.role);
  const isSuperAdmin = activeMember.role === 'super_admin';
  const [copiedId, setCopiedId] = useState(false);
  const [togglingMemberId, setTogglingMemberId] = useState<string | null>(null);
  const [savingCommentMemberId, setSavingCommentMemberId] = useState<string | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [billActionError, setBillActionError] = useState<string | null>(null);

  const activeMemberCount = useMemo(
    () => summaries.filter((s) => s.member.active).length,
    [summaries],
  );
  const bazarStats = useMemo(
    () => calculateMemberBazarStats(summaries.map((s) => s.member), expenses),
    [summaries, expenses],
  );
  const summaryByMemberId = useMemo(
    () => new Map(summaries.map((s) => [s.member.id, s])),
    [summaries],
  );
  const dueTotals = useMemo(() => calculateMessDueTotals(summaries), [summaries]);
  const billBreakdown = useMemo(() => calculateFixedBillBreakdown(fixedBills), [fixedBills]);
  const memberBillRows = useMemo(
    () => summarizeMemberFixedBills(summaries.map((s) => s.member), fixedBills),
    [summaries, fixedBills],
  );

  const handleCopyInviteCode = async () => {
    if (!inviteCode) return;
    try {
      await navigator.clipboard.writeText(inviteCode);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleToggleMemberPaid = async (
    targetMemberId: string,
    billIds: string[],
    nextPaid: boolean,
    paymentMethod: FixedBillPaymentMethod,
  ) => {
    if (!onToggleMemberBillsPaid) return;
    setTogglingMemberId(targetMemberId);
    setBillActionError(null);
    try {
      await onToggleMemberBillsPaid({
        billIds,
        paid: nextPaid,
        paymentMethod,
        paidDate: defaultDate,
      });
    } catch (err) {
      setBillActionError(err instanceof Error ? err.message : 'Failed to update payment status.');
    } finally {
      setTogglingMemberId(null);
    }
  };

  const handleSaveComment = async (
    e: FormEvent,
    targetMemberId: string,
    billIds: string[],
    nextNote: string,
  ) => {
    e.preventDefault();
    if (!onSaveMemberBillNote) return;
    setSavingCommentMemberId(targetMemberId);
    setBillActionError(null);
    try {
      await onSaveMemberBillNote({
        billIds,
        note: nextNote,
      });
      setCommentDrafts((prev) => {
        const next = { ...prev };
        delete next[targetMemberId];
        return next;
      });
    } catch (err) {
      setBillActionError(err instanceof Error ? err.message : 'Failed to save comment.');
    } finally {
      setSavingCommentMemberId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Mess Overview Hero & Pool Summary */}
      <section
        aria-label={`${houseName} overview`}
        className="glass-level-2 rounded-3xl p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1
              data-testid="mess-overview-title"
              className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight truncate"
            >
              {houseName}
            </h1>
            <div className="flex items-center gap-1.5 text-xs text-slate-400 flex-wrap mt-1">
              <span>{monthLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums-strict">
                {activeMemberCount} {activeMemberCount === 1 ? 'member' : 'members'}
              </span>
              {inviteCode && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyInviteCode()}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-[#34D399] hover:text-emerald-300 cursor-pointer"
                    title="Copy Mess ID"
                  >
                    <span>{inviteCode}</span>
                    {copiedId ? (
                      <Check className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3 h-3" aria-hidden="true" />
                    )}
                  </button>
                </>
              )}
            </div>
          </div>

          {isManager && (
            <button
              type="button"
              data-testid="open-add-bills-btn"
              onClick={onOpenAddBills}
              className="min-h-[42px] px-3.5 py-2 rounded-full text-xs sm:text-sm font-semibold btn-primary-emerald inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              {isSuperAdmin ? 'Add Bills' : 'Bill Payments'}
            </button>
          )}
        </div>
      </section>

      {/* Due (Baki) vs Ahead (Pabe) Summary */}
      <section aria-label="Mess dues summary" className="grid grid-cols-2 gap-3">
        <div className="glass-level-1 rounded-2xl p-4 min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">
            Total Due (Baki)
          </p>
          <p
            data-testid="mess-total-due"
            className={`font-display text-xl font-bold tabular-nums-strict mt-1 whitespace-nowrap truncate ${
              dueTotals.totalDueToCollect > 0 ? 'text-[#FB7185]' : 'text-slate-200'
            }`}
          >
            {formatCurrency(dueTotals.totalDueToCollect, currency)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums-strict">
            {dueTotals.dueMemberCount} {dueTotals.dueMemberCount === 1 ? 'member' : 'members'} to pay
          </p>
        </div>

        <div className="glass-level-1 rounded-2xl p-4 min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">
            Total Ahead (Pabe)
          </p>
          <p
            data-testid="mess-total-ahead"
            className={`font-display text-xl font-bold tabular-nums-strict mt-1 whitespace-nowrap truncate ${
              dueTotals.totalAheadPayable > 0 ? 'text-[#34D399]' : 'text-slate-200'
            }`}
          >
            {formatCurrency(dueTotals.totalAheadPayable, currency)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums-strict">
            {dueTotals.aheadMemberCount} {dueTotals.aheadMemberCount === 1 ? 'member' : 'members'} ahead
          </p>
        </div>
      </section>

      {/* Fixed Monthly Bills (Seat Rent, Service Charge, Khala Bill) */}
      {fixedBills.length > 0 && (
        <section
          aria-label="Monthly fixed bills"
          data-testid="fixed-bills-section"
          className="glass-level-1 rounded-2xl p-4 sm:p-5 space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ReceiptText className="w-4 h-4 text-[#34D399] shrink-0" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-white truncate">
                Seat · Service · Khala Bills
              </h2>
            </div>
            <span className="text-sm font-bold text-white tabular-nums-strict shrink-0">
              {formatCurrency(billBreakdown.grandTotal, currency)}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-[#0D131F]/65 border border-white/[0.06] px-2.5 py-2 min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-400 truncate">
                Seat Rent
              </p>
              <p className="text-xs sm:text-sm font-bold text-white tabular-nums-strict mt-0.5 truncate">
                {formatCurrency(billBreakdown.seatRentTotal, currency)}
              </p>
            </div>
            <div className="rounded-xl bg-[#0D131F]/65 border border-white/[0.06] px-2.5 py-2 min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-400 truncate">
                Service
              </p>
              <p className="text-xs sm:text-sm font-bold text-white tabular-nums-strict mt-0.5 truncate">
                {formatCurrency(billBreakdown.serviceChargeTotal, currency)}
              </p>
            </div>
            <div className="rounded-xl bg-[#0D131F]/65 border border-white/[0.06] px-2.5 py-2 min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-400 truncate">
                Khala Bill
              </p>
              <p className="text-xs sm:text-sm font-bold text-white tabular-nums-strict mt-0.5 truncate">
                {formatCurrency(billBreakdown.khalaBillTotal, currency)}
              </p>
            </div>
          </div>

          <div className="space-y-2 max-h-96 overflow-y-auto pr-0.5">
            {memberBillRows.map((row) => {
              const savedNote = row.note ?? '';
              const draftNote = commentDrafts[row.member.id] ?? savedNote;
              const isCommentDirty = draftNote.trim() !== savedNote.trim();
              const isBusyPaid = togglingMemberId === row.member.id;
              const isBusyComment = savingCommentMemberId === row.member.id;

              return (
                <div
                  key={row.member.id}
                  data-testid={`fixed-bill-member-row-${row.member.id}`}
                  className={`rounded-xl border px-3 py-2.5 text-xs space-y-2 transition-colors ${
                    row.isAllPaid
                      ? 'bg-emerald-500/10 border-emerald-400/30'
                      : 'bg-[#0D131F]/65 border-white/[0.06]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-white truncate flex items-center gap-1.5">
                        <span className="truncate">{row.member.name}</span>
                        <span
                          data-testid={`fixed-bill-status-${row.member.id}`}
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${
                            row.isAllPaid
                              ? 'bg-emerald-500/15 text-[#34D399]'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {row.isAllPaid ? 'Paid' : 'Unpaid'}
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-400 tabular-nums-strict truncate mt-0.5">
                        Total {formatCurrency(row.totalAmount, currency)}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="text-right">
                        <span
                          data-testid={`fixed-bill-due-${row.member.id}`}
                          className={`font-bold tabular-nums-strict whitespace-nowrap ${
                            row.isAllPaid ? 'text-[#34D399]' : 'text-amber-300'
                          }`}
                        >
                          {formatCurrency(row.unpaidAmount, currency)}
                        </span>
                      </div>

                      {isManager && onToggleMemberBillsPaid && (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={row.isAllPaid}
                          aria-label={`Mark ${row.member.name} bills as paid`}
                          data-testid={`fixed-bill-paid-checkbox-${row.member.id}`}
                          disabled={isBusyPaid}
                          onClick={() =>
                            void handleToggleMemberPaid(
                              row.member.id,
                              row.billIds,
                              !row.isAllPaid,
                              row.paymentMethod,
                            )
                          }
                          className="w-8 h-8 rounded-lg flex items-center justify-center border border-white/[0.12] bg-[#0B101B]/80 hover:border-emerald-400/60 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <span
                            aria-hidden="true"
                            className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                              row.isAllPaid
                                ? 'bg-[#34D399] border-[#34D399] text-[#090D16]'
                                : 'border-slate-400/50 bg-transparent'
                            }`}
                          >
                            {row.isAllPaid && <Check className="w-3 h-3 stroke-[2.75]" />}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {isManager && onSaveMemberBillNote ? (
                    <form
                      onSubmit={(e) => void handleSaveComment(e, row.member.id, row.billIds, draftNote)}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        maxLength={200}
                        enterKeyHint="done"
                        aria-label={`Comment for ${row.member.name}`}
                        data-testid={`fixed-bill-comment-input-${row.member.id}`}
                        placeholder="Write a comment..."
                        value={draftNote}
                        onChange={(e) =>
                          setCommentDrafts((prev) => ({
                            ...prev,
                            [row.member.id]: e.target.value,
                          }))
                        }
                        className="flex-1 min-w-0 min-h-[32px] rounded-lg px-2.5 py-1 text-xs bg-[#0B101B]/90 border border-white/[0.08] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                      />
                      {isCommentDirty && (
                        <button
                          type="submit"
                          disabled={isBusyComment}
                          data-testid={`fixed-bill-comment-save-${row.member.id}`}
                          className="min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold btn-primary-emerald shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {isBusyComment ? '...' : 'Save'}
                        </button>
                      )}
                    </form>
                  ) : (
                    savedNote && (
                      <p className="text-[11px] text-slate-300 bg-[#0B101B]/60 rounded-lg px-2.5 py-1.5 break-words">
                        {savedNote}
                      </p>
                    )
                  )}
                </div>
              );
            })}
          </div>

          {billActionError && (
            <p
              role="alert"
              className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2"
            >
              {billActionError}
            </p>
          )}
        </section>
      )}

      {/* Bazar by Member — Who spent how much */}
      <section
        aria-label="Bazar by member"
        className="glass-level-1 rounded-2xl p-4 sm:p-5 space-y-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#34D399]" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-white">
              Bazar by Member
            </h2>
          </div>
          <span className="text-xs font-medium text-slate-400 tabular-nums-strict">
            Rate {formatCurrency(poolSummary.mealRate, currency)}/meal · {expenses.length}{' '}
            {expenses.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>

        {bazarStats.length === 0 ? (
          <p className="text-xs text-slate-400 py-2">No members found in this mess yet.</p>
        ) : (
          <div className="space-y-2.5">
            {bazarStats.map((item) => {
              const { member, totalBazarAmount, pendingAmount, entryCount, sharePercent } = item;
              const memberSummary = summaryByMemberId.get(member.id);
              const totalMeals = memberSummary?.totalMeals ?? 0;
              const mealCost = memberSummary?.mealCost ?? 0;
              const mealBalance = memberSummary?.mealBalance ?? 0;
              const directDeposits = memberSummary?.directDeposits ?? 0;

              return (
                <button
                  key={member.id}
                  type="button"
                  data-testid={`bazar-member-stat-${member.id}`}
                  onClick={() => onSelectMemberStatement(member.id)}
                  className="w-full text-left rounded-2xl bg-[#0D131F]/65 hover:bg-[#19233B]/75 border border-white/[0.06] px-3.5 py-3 space-y-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar name={member.name} src={member.avatarUrl} size="sm" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {member.name}
                        </p>
                        <p className="text-[11px] text-slate-400 tabular-nums-strict truncate mt-0.5">
                          {entryCount} {entryCount === 1 ? 'bazar' : 'bazars'} · {totalMeals}{' '}
                          {totalMeals === 1 ? 'meal' : 'meals'} ({formatCurrency(mealCost, currency)})
                          {directDeposits > 0 ? ` · Dep ${formatCurrency(directDeposits, currency)}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-sm sm:text-base font-bold text-white tabular-nums-strict whitespace-nowrap">
                        {formatCurrency(totalBazarAmount, currency)}
                      </p>
                      <p className="text-[11px] tabular-nums-strict">
                        {pendingAmount > 0 ? (
                          <span className="text-amber-300">
                            {formatCurrency(pendingAmount, currency)} pending
                          </span>
                        ) : mealBalance >= 0.01 ? (
                          <span className="text-[#34D399] font-semibold">
                            Pabe {formatCurrency(mealBalance, currency, true)}
                          </span>
                        ) : mealBalance <= -0.01 ? (
                          <span className="text-[#FB7185] font-semibold">
                            Baki {formatCurrency(mealBalance, currency)}
                          </span>
                        ) : (
                          <span className="text-slate-400">{sharePercent}% of bazar</span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div
                    aria-hidden="true"
                    className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden"
                  >
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(totalBazarAmount > 0 ? 4 : 0, sharePercent))}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
