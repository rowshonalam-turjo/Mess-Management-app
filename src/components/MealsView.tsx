import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import type {
  CurrencyCode,
  DailyMealEntry,
  DayMealInputItem,
  Member,
  MemberSummary,
} from '../types/mess';
import {
  applyDraftDayTotalsToMeals,
  buildMergedDayMealEntries,
  calculateDailyTotals,
  canManageMess,
  formatCurrency,
  formatShortDate,
  getEntryMealTotal,
} from '../utils/messCalculations';
import { Avatar } from './Avatar';
import { MealCalendarButton, MealCalendarPanel } from './DateStrip';
import { MealStepper } from './MealStepper';
import { RoleBadge } from './RoleBadge';

interface MealsViewProps {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  completedDates: string[];
  members: Member[];
  activeMember: Member;
  meals: DailyMealEntry[];
  summaries: MemberSummary[];
  mealRate: number;
  currency: CurrencyCode;
  savingMeals?: boolean;
  onOpenRecordDayMeals: () => void;
  onSaveDayMeals: (input: {
    date: string;
    entries: DayMealInputItem[];
    markComplete?: boolean;
  }) => Promise<void>;
  onToggleDayComplete: (date: string, completed: boolean) => Promise<void>;
}

export function MealsView({
  selectedDate,
  onSelectDate,
  completedDates,
  members,
  activeMember,
  meals,
  summaries,
  mealRate,
  currency,
  savingMeals = false,
  onSaveDayMeals,
  onToggleDayComplete,
}: MealsViewProps) {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [draftState, setDraftState] = useState<{
    date: string;
    totals: Record<string, number>;
  }>({ date: selectedDate, totals: {} });

  const activeMembers = useMemo(() => members.filter((m) => m.active), [members]);
  const isAdmin = canManageMess(activeMember.role);
  const isCompleted = completedDates.includes(selectedDate);

  const summaryByMemberId = useMemo(
    () => new Map(summaries.map((s) => [s.member.id, s])),
    [summaries],
  );

  const draftTotals = useMemo(
    () => (draftState.date === selectedDate ? draftState.totals : {}),
    [draftState, selectedDate],
  );

  const savedEntryByMemberId = useMemo(() => {
    const map = new Map<string, DailyMealEntry>();
    for (const entry of meals) {
      if (entry.date === selectedDate) {
        map.set(entry.memberId, entry);
      }
    }
    return map;
  }, [meals, selectedDate]);

  const hasUnsavedChanges = useMemo(
    () =>
      Object.entries(draftTotals).some(([memberId, nextTotal]) => {
        const saved = savedEntryByMemberId.get(memberId);
        const savedTotal = saved ? getEntryMealTotal(saved) : 0;
        return nextTotal !== savedTotal;
      }),
    [draftTotals, savedEntryByMemberId],
  );

  const effectiveMeals = useMemo(
    () => applyDraftDayTotalsToMeals(selectedDate, members, meals, draftTotals),
    [selectedDate, members, meals, draftTotals],
  );

  const mealCountByDate = useMemo(() => {
    const activeMemberIds = new Set(activeMembers.map((m) => m.id));
    return effectiveMeals.reduce<Record<string, number>>((acc, entry) => {
      if (!activeMemberIds.has(entry.memberId)) return acc;
      acc[entry.date] = (acc[entry.date] ?? 0) + getEntryMealTotal(entry);
      return acc;
    }, {});
  }, [activeMembers, effectiveMeals]);

  const dailyTotals = useMemo(
    () => calculateDailyTotals(selectedDate, effectiveMeals, members),
    [selectedDate, effectiveMeals, members],
  );

  const handleQuickMemberTotalChange = (memberId: string, nextTotal: number) => {
    if (!isAdmin || savingMeals) return;
    const saved = savedEntryByMemberId.get(memberId);
    const savedTotal = saved ? getEntryMealTotal(saved) : 0;

    setDraftState((prev) => {
      const baseTotals = prev.date === selectedDate ? prev.totals : {};
      if (nextTotal === savedTotal) {
        if (!Object.prototype.hasOwnProperty.call(baseTotals, memberId)) {
          return prev;
        }
        const { [memberId]: _removed, ...rest } = baseTotals;
        return { date: selectedDate, totals: rest };
      }
      return {
        date: selectedDate,
        totals: {
          ...baseTotals,
          [memberId]: nextTotal,
        },
      };
    });
  };

  const handleCompleteOrSaveClick = async () => {
    if (!isAdmin || savingMeals) return;

    if (hasUnsavedChanges || (!isCompleted && activeMembers.length > 0)) {
      const entries = buildMergedDayMealEntries(selectedDate, members, meals, draftTotals);
      if (entries.length === 0) return;
      try {
        await onSaveDayMeals({
          date: selectedDate,
          entries,
          markComplete: true,
        });
        setDraftState({ date: selectedDate, totals: {} });
      } catch {
        // Error banner is handled by App.tsx; preserve local staged edits for retry.
      }
      return;
    }

    await onToggleDayComplete(selectedDate, !isCompleted);
  };

  return (
    <div className="space-y-6">
      {/* Daily Overview Hero Glass Card */}
      <section
        aria-label="Daily meal summary"
        className="glass-level-1 rounded-2xl p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                Daily Headcount
              </p>
              {isCompleted ? (
                <span
                  data-testid="daily-status-complete"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-[0.06em] bg-emerald-500/15 text-[#34D399] border border-emerald-400/30"
                >
                  <Check className="w-3 h-3 stroke-[2.5]" aria-hidden="true" />
                  Complete
                </span>
              ) : (
                <span
                  data-testid="daily-status-pending"
                  className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-[0.06em] bg-slate-800/75 text-slate-400 border border-white/[0.08]"
                >
                  Pending
                </span>
              )}
              {isAdmin && hasUnsavedChanges && (
                <span
                  data-testid="daily-status-unsaved"
                  className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-[0.06em] bg-amber-500/15 text-amber-300 border border-amber-400/30"
                >
                  Unsaved
                </span>
              )}
            </div>
            <h2 className="font-display text-2xl font-semibold text-white tracking-tight mt-0.5">
              {formatShortDate(selectedDate)}
            </h2>
          </div>

          <MealCalendarButton
            selectedDate={selectedDate}
            isCompleted={isCompleted}
            isOpen={calendarOpen}
            onToggle={() => setCalendarOpen((prev) => !prev)}
          />
        </div>

        {calendarOpen && (
          <MealCalendarPanel
            selectedDate={selectedDate}
            onSelectDate={onSelectDate}
            mealCountByDate={mealCountByDate}
            completedDates={completedDates}
            onClose={() => setCalendarOpen(false)}
          />
        )}

        <div className="glass-divider" />

        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.06em] text-emerald-300">
              Total
            </p>
            <p
              data-testid="daily-total-meals"
              className="text-2xl font-bold text-[#34D399] tabular-nums-strict"
            >
              {dailyTotals.total}
            </p>
          </div>

          <div className="rounded-xl bg-[#0D131F]/65 border border-white/[0.08] px-3.5 py-3 flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">
              Meal Rate
            </p>
            <p
              data-testid="meals-meal-rate"
              className="text-base sm:text-lg font-bold text-white tabular-nums-strict whitespace-nowrap"
            >
              {formatCurrency(mealRate, currency)}
            </p>
          </div>
        </div>

        {isAdmin && (
          <>
            <div className="glass-divider" />

            <div className="flex items-center">
              <button
                type="button"
                disabled={savingMeals}
                onClick={() => void handleCompleteOrSaveClick()}
                data-testid="toggle-day-complete"
                className={`w-full min-h-[40px] px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                  hasUnsavedChanges
                    ? 'bg-emerald-500 text-slate-950 border border-emerald-400 hover:bg-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.22)]'
                    : isCompleted
                      ? 'bg-emerald-500/15 border border-emerald-400/35 text-[#34D399] hover:bg-emerald-500/25'
                      : 'bg-white/[0.06] border border-white/[0.12] text-slate-200 hover:bg-white/[0.12]'
                }`}
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                {savingMeals
                  ? 'Saving...'
                  : !isCompleted
                    ? 'Mark Complete'
                    : hasUnsavedChanges
                      ? 'Save Meal Counts'
                      : 'Completed'}
              </button>
            </div>
          </>
        )}
      </section>

      {/* Daily House Roster */}
      <section aria-label="House meal roster" className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h3 className="font-display text-base font-semibold text-white">
            House Roster
          </h3>
          <span className="text-xs text-slate-400 tabular-nums-strict">
            {dailyTotals.eatingMembers} of {activeMembers.length} eating
          </span>
        </div>

        <div className="space-y-2.5">
          {activeMembers.map((member) => {
            const savedEntry = savedEntryByMemberId.get(member.id);
            const savedTotal = savedEntry ? getEntryMealTotal(savedEntry) : 0;
            const hasDraft = Object.prototype.hasOwnProperty.call(draftTotals, member.id);
            const total = hasDraft ? draftTotals[member.id] : savedTotal;
            const isRowDirty = hasDraft && total !== savedTotal;
            const memberSummary = summaryByMemberId.get(member.id);
            const monthMeals = memberSummary?.totalMeals ?? 0;
            const monthMealCost = memberSummary?.mealCost ?? 0;

            return (
              <div
                key={member.id}
                data-testid={`roster-row-${member.id}`}
                className={`glass-level-1 rounded-2xl p-4 transition-colors ${
                  isRowDirty ? 'ring-1 ring-amber-400/35' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      name={member.name}
                      src={member.avatarUrl}
                      size="sm"
                      highlight={total > 0 ? 'emerald' : 'none'}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-white truncate">
                          {member.name}
                        </span>
                        <RoleBadge role={member.role} />
                      </div>
                      <p className="text-[11px] text-slate-400 tabular-nums-strict truncate mt-0.5">
                        {monthMeals} {monthMeals === 1 ? 'meal' : 'meals'} ·{' '}
                        <span className="text-slate-200 font-medium">
                          {formatCurrency(monthMealCost, currency)}
                        </span>
                      </p>
                    </div>
                  </div>

                  {isAdmin ? (
                    <div className="shrink-0">
                      <MealStepper
                        label={`Day meals for ${member.name}`}
                        value={total}
                        max={10}
                        compact
                        disabled={savingMeals}
                        onChange={(nextTotal) => handleQuickMemberTotalChange(member.id, nextTotal)}
                      />
                    </div>
                  ) : total === 0 ? (
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-semibold tracking-[0.06em] uppercase bg-slate-800/70 text-slate-400 border border-white/[0.06] whitespace-nowrap shrink-0">
                      Off-Meal
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold tabular-nums-strict bg-emerald-500/15 text-[#34D399] border border-emerald-400/30 whitespace-nowrap shrink-0">
                      {total} meal{total === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
