import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  CalendarDays,
  Camera,
  Check,
  Image as ImageIcon,
  Plus,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CurrencyCode,
  Expense,
  Member,
  PoolSummary,
} from '../types/mess';
import {
  calculateTotalBazarAmount,
  canApproveExpenseDelete,
  canManageMess,
  canRequestOrDeleteExpense,
  formatCurrency,
  formatShortDate,
  getTodayIsoDate,
  isBazarPhotoWithinRetention,
  validateExpenseInput,
} from '../utils/messCalculations';
import { resizeImageFileToDataUrl } from '../utils/imageResize';
import { Avatar } from './Avatar';
import { ApprovalBadge } from './RoleBadge';

interface ExpensesViewProps {
  expenses: Expense[];
  members: Member[];
  activeMember: Member;
  poolSummary: PoolSummary;
  currency: CurrencyCode;
  defaultDate: string;
  onOpenAddExpense: () => void;
  onAddDailyBazar: (expense: Omit<Expense, 'id' | 'status'>) => Promise<void>;
  onApproveExpense: (expenseId: string) => void;
  onDeleteExpense: (expenseId: string) => void;
  onResolveDeleteRequest: (expenseId: string, approve: boolean) => void;
}

export function ExpensesView({
  expenses,
  members,
  activeMember,
  poolSummary,
  currency,
  defaultDate,
  onAddDailyBazar,
  onApproveExpense,
  onDeleteExpense,
  onResolveDeleteRequest,
}: ExpensesViewProps) {
  const isManager = canManageMess(activeMember.role);
  const memberMap = new Map(members.map((m) => [m.id, m]));

  const [showInlineForm, setShowInlineForm] = useState(false);
  const [date, setDate] = useState(defaultDate || getTodayIsoDate());
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [receiptUrl, setReceiptUrl] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (defaultDate) setDate(defaultDate);
  }, [defaultDate]);

  const sortedExpenses = [...expenses].sort((a, b) => {
    const dateDiff = b.date.localeCompare(a.date);
    if (dateDiff !== 0) return dateDiff;
    return Number(b.id) - Number(a.id);
  });

  // Group expenses by date ("date onujayi")
  const groupedByDate: Array<{ date: string; total: number; items: Expense[] }> = [];
  for (const exp of sortedExpenses) {
    const last = groupedByDate[groupedByDate.length - 1];
    if (last && last.date === exp.date) {
      last.items.push(exp);
      last.total += exp.amount;
    } else {
      groupedByDate.push({ date: exp.date, total: exp.amount, items: [exp] });
    }
  }

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);
    try {
      const compressed = await resizeImageFileToDataUrl(file, {
        maxDimension: 900,
        maxDataUrlLength: 600_000,
        quality: 0.82,
      });
      setReceiptUrl(compressed);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to load bazar list image.');
    }
  };

  const handleInlineSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const targetShopperId = activeMember.id;
    const check = validateExpenseInput({
      description,
      amount,
      paidByMemberId: targetShopperId,
      receiptUrl,
    });
    if (!check.valid) {
      setFormError(check.error ?? 'Invalid daily bazar details.');
      return;
    }
    setSaving(true);
    try {
      await onAddDailyBazar({
        date,
        description: description.trim() || `Daily Bazar (${formatShortDate(date)})`,
        amount: Math.round(Number(amount) * 100) / 100,
        category: 'produce',
        paidByMemberId: targetShopperId,
        source: 'personal',
        receiptUrl,
      });
      setAmount('');
      setDescription('');
      setReceiptUrl(undefined);
      setShowInlineForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save daily bazar.');
    } finally {
      setSaving(false);
    }
  };

  const activeShopperName = activeMember.name;
  const totalBazar = calculateTotalBazarAmount(poolSummary);
  const photoWithinRetention = isBazarPhotoWithinRetention(date);

  return (
    <div className="space-y-6">
      {/* Monthly Bazar Summary Card */}
      <section aria-label="Total bazar summary" className="glass-level-1 rounded-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Total Bazar
            </p>
            <p
              data-testid="expenses-total-bazar"
              className="font-display text-3xl font-bold text-white tabular-nums-strict tracking-tight mt-1"
            >
              {formatCurrency(totalBazar, currency)}
            </p>
          </div>
        </div>

        <div className="glass-divider" />

        <div className="grid grid-cols-3 gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Meal Rate
            </p>
            <p className="text-base font-semibold text-[#34D399] tabular-nums-strict mt-0.5">
              {formatCurrency(poolSummary.mealRate, currency)}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Total Meals
            </p>
            <p className="text-base font-semibold text-white tabular-nums-strict mt-0.5">
              {poolSummary.totalMeals}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Pending Review
            </p>
            <p className="text-base font-semibold text-[#FBBF24] tabular-nums-strict mt-0.5">
              {formatCurrency(poolSummary.totalPendingExpenses, currency)}
            </p>
          </div>
        </div>
      </section>

      {/* Daily Bazar Feed & Inline Entry Section */}
      <section aria-label="Bazar expense feed" className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="font-display text-base font-semibold text-white">
              Bazar Feed
            </h3>
            <span className="text-xs text-slate-400 tabular-nums-strict">
              {sortedExpenses.length} {sortedExpenses.length === 1 ? 'entry' : 'entries'}
            </span>
          </div>

          <button
            type="button"
            data-testid="toggle-daily-bazar-form"
            onClick={() => setShowInlineForm((prev) => !prev)}
            className={`min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              showInlineForm
                ? 'bg-white/[0.08] border border-white/[0.15] text-slate-200 hover:bg-white/[0.14]'
                : 'btn-primary-emerald'
            }`}
          >
            {showInlineForm ? (
              <>
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                Close
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add Daily Bazar
              </>
            )}
          </button>
        </div>

        {/* Inline Daily Bazar Composer (marked section) */}
        {showInlineForm && (
          <form
            onSubmit={(e) => void handleInlineSubmit(e)}
            data-testid="daily-bazar-inline-form"
            className="glass-level-2 rounded-2xl p-4 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[#34D399]">
                New Daily Bazar
              </p>
              <span className="text-[11px] text-slate-400">
                Adds to {activeShopperName}&apos;s balance
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="daily-bazar-date" className="block text-xs font-medium text-slate-300 mb-1">
                  Date
                </label>
                <input
                  id="daily-bazar-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl px-3 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label htmlFor="daily-bazar-amount" className="block text-xs font-medium text-slate-300 mb-1">
                  Amount (৳) <span className="text-[#FB7185]" aria-hidden="true">*</span>{' '}
                  <span className="text-[11px] text-slate-400 font-normal">(Required)</span>
                </label>
                <input
                  id="daily-bazar-amount"
                  type="number"
                  inputMode="decimal"
                  enterKeyHint="next"
                  step="0.01"
                  min="0.01"
                  required
                  aria-required="true"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setFormError(null);
                  }}
                  className="w-full min-h-[42px] rounded-xl px-3 py-2 text-base sm:text-sm tabular-nums-strict bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>

            <div>
              <label htmlFor="daily-bazar-desc" className="block text-xs font-medium text-slate-300 mb-1">
                Bazar Items / Note {receiptUrl ? '(optional with photo)' : ''}
              </label>
              <input
                id="daily-bazar-desc"
                type="text"
                enterKeyHint="done"
                placeholder="e.g. Rice, fish, potatoes & oil"
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setFormError(null);
                }}
                className="w-full min-h-[42px] rounded-xl px-3 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-300 mb-1">
                Bazar List Photo
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handlePhotoChange(e)}
                data-testid="daily-bazar-photo-input"
                aria-label="Upload bazar list photo"
                className="sr-only"
              />

              {receiptUrl ? (
                <div className="relative rounded-xl overflow-hidden border border-white/[0.12] bg-[#0D131F]/80">
                  <img
                    src={receiptUrl}
                    alt="Bazar list preview"
                    className="w-full max-h-44 object-contain bg-[#090D16]"
                  />
                  <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs font-semibold text-[#34D399] hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      Change Photo
                    </button>
                    <button
                      type="button"
                      onClick={() => setReceiptUrl(undefined)}
                      className="text-xs font-medium text-slate-400 hover:text-[#FB7185] cursor-pointer"
                    >
                      Remove Photo
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  data-testid="daily-bazar-photo-btn"
                  className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-dashed border-white/[0.18] bg-[#0D131F]/65 hover:bg-[#19233B]/70 text-xs font-medium text-slate-300 hover:text-white flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Camera className="w-4 h-4 text-[#34D399]" aria-hidden="true" />
                  <span>Upload Bazar List Photo</span>
                </button>
              )}

              <p className="text-[11px] text-slate-400 mt-1.5">
                {photoWithinRetention
                  ? 'Photos from the last 2 months are saved; older months keep amounts only.'
                  : 'This date is older than 2 months — only the amount will be saved (photo will not be stored).'}
              </p>
            </div>

            {formError && (
              <p
                role="alert"
                className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2"
              >
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={saving}
              data-testid="daily-bazar-submit-btn"
              className="w-full min-h-[44px] px-4 py-2.5 rounded-full text-sm font-semibold btn-primary-emerald cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving Daily Bazar...' : 'Save Daily Bazar'}
            </button>
          </form>
        )}

        {sortedExpenses.length === 0 ? (
          <div className="glass-level-1 rounded-2xl p-8 text-center space-y-3">
            <div className="w-11 h-11 rounded-full bg-white/[0.05] border border-white/[0.08] flex items-center justify-center mx-auto text-slate-400">
              <ShoppingBag className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-white">
                No bazar expenses yet
              </p>
              <p className="text-xs text-slate-400 mt-1">
                Tap Add Daily Bazar above to record today&apos;s bazar list photo and amount.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {groupedByDate.map((group) => (
              <div key={group.date} className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                    <CalendarDays className="w-3.5 h-3.5 text-[#34D399]" aria-hidden="true" />
                    <span>{formatShortDate(group.date)}</span>
                  </div>
                  <span className="text-xs font-semibold text-slate-400 tabular-nums-strict">
                    Day Total {formatCurrency(group.total, currency)}
                  </span>
                </div>

                {group.items.map((exp) => {
                  const payer = memberMap.get(exp.paidByMemberId);
                  const isOwner = canRequestOrDeleteExpense(activeMember, exp);
                  const canResolveDelete = canApproveExpenseDelete(activeMember, exp);

                  return (
                    <article
                      key={exp.id}
                      data-testid={`expense-row-${exp.id}`}
                      className="glass-level-1 rounded-2xl p-4 space-y-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <Avatar
                              name={payer?.name ?? 'Member'}
                              src={payer?.avatarUrl}
                              size="sm"
                              highlight={exp.status === 'pending' ? 'amber' : 'none'}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold text-white leading-snug break-words">
                                {exp.description}
                              </p>
                              <p className="text-xs text-slate-400 mt-1">
                                {payer?.name ?? 'Unknown'}
                                <span aria-hidden="true"> · </span>
                                {exp.source === 'pool' ? 'Mess Pool' : 'Added to Balance'}
                              </p>
                            </div>
                          </div>

                          <p className="text-base font-bold text-white tabular-nums-strict shrink-0">
                            {formatCurrency(exp.amount, currency)}
                          </p>
                        </div>

                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          <ApprovalBadge status={exp.status} />
                          {exp.deleteRequested && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-[0.06em] bg-amber-500/15 text-[#FBBF24] border border-amber-400/30">
                              Delete Pending
                            </span>
                          )}
                        </div>
                      </div>

                      {exp.receiptUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              src: exp.receiptUrl!,
                              title: `${payer?.name ?? 'Bazar'} · ${formatShortDate(exp.date)}`,
                            })
                          }
                          aria-label={`View bazar list photo for ${exp.description}`}
                          className="w-full rounded-xl overflow-hidden border border-white/[0.08] bg-[#090D16]/70 group cursor-pointer text-left"
                        >
                          <img
                            src={exp.receiptUrl}
                            alt={`Bazar list for ${exp.description}`}
                            className="w-full max-h-44 object-cover group-hover:opacity-90 transition-opacity"
                          />
                          <div className="px-3 py-1.5 flex items-center justify-between text-[11px] text-slate-400 border-t border-white/[0.06]">
                            <span className="inline-flex items-center gap-1.5">
                              <ImageIcon className="w-3.5 h-3.5 text-[#34D399]" aria-hidden="true" />
                              Bazar List Photo
                            </span>
                            <span className="text-[#34D399] font-medium">Tap to view</span>
                          </div>
                        </button>
                      )}

                      {(exp.status === 'pending' && isManager) ||
                      (isOwner && !exp.deleteRequested) ||
                      canResolveDelete ? (
                        <div className="flex items-center justify-end gap-2 pt-1 flex-wrap">
                          {exp.status === 'pending' && isManager && (
                            <button
                              type="button"
                              onClick={() => onApproveExpense(exp.id)}
                              aria-label={`Approve ${exp.description}`}
                              className="min-h-[36px] px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 border border-emerald-400/35 text-[#34D399] hover:bg-emerald-500/25 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              Approve
                            </button>
                          )}

                          {canResolveDelete && (
                            <>
                              <button
                                type="button"
                                onClick={() => onResolveDeleteRequest(exp.id, true)}
                                data-testid={`approve-delete-${exp.id}`}
                                aria-label={`Allow delete for ${exp.description}`}
                                className="min-h-[36px] px-3 py-1 rounded-full text-xs font-semibold bg-rose-500/15 border border-rose-500/35 text-[#FB7185] hover:bg-rose-500/25 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                Allow Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => onResolveDeleteRequest(exp.id, false)}
                                data-testid={`reject-delete-${exp.id}`}
                                aria-label={`Keep ${exp.description}`}
                                className="min-h-[36px] px-3 py-1 rounded-full text-xs font-medium bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
                              >
                                Keep
                              </button>
                            </>
                          )}

                          {isOwner && !exp.deleteRequested && (
                            <button
                              type="button"
                              onClick={() => onDeleteExpense(exp.id)}
                              data-testid={`delete-expense-${exp.id}`}
                              aria-label={
                                isManager
                                  ? `Delete ${exp.description}`
                                  : `Request admin permission to delete ${exp.description}`
                              }
                              className="min-h-[36px] px-3 py-1 rounded-full text-xs font-medium bg-white/[0.05] border border-white/[0.09] text-slate-300 hover:text-rose-300 hover:border-rose-500/30 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              {isManager ? 'Delete' : 'Request Delete'}
                            </button>
                          )}
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Bazar List Photo Lightbox */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.title}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="w-full max-w-lg glass-level-2 rounded-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 flex items-center justify-between border-b border-white/[0.08]">
              <p className="text-sm font-semibold text-white truncate">{lightboxImage.title}</p>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close photo preview"
                className="w-8 h-8 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <img
              src={lightboxImage.src}
              alt={lightboxImage.title}
              className="w-full max-h-[75vh] object-contain bg-[#090D16]"
            />
          </div>
        </div>
      )}
    </div>
  );
}

