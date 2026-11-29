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
  applyWholeDayMealCount,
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
  const activeMembers = members.filter((m) => m.active);
  const isAdmin = canManageMess(activeMember.role);
  const isCompleted = completedDates.includes(selectedDate);

  const summaryByMemberId = useMemo(
    () => new Map(summaries.map((s) => [s.member.id, s])),
    [summaries],
  );

  const activeMemberIds = new Set(activeMembers.map((m) => m.id));
  const mealCountByDate = meals.reduce<Record<string, number>>((acc, entry) => {
    if (!activeMemberIds.has(entry.memberId)) return acc;
    acc[entry.date] = (acc[entry.date] ?? 0) + getEntryMealTotal(entry);
    return acc;
  }, {});

  const dailyTotals = calculateDailyTotals(selectedDate, meals, members);

  const getEntry = (memberId: string): DailyMealEntry => {
    return (
      meals.find((m) => m.date === selectedDate && m.memberId === memberId) ?? {
        date: selectedDate,
        memberId,
        breakfast: 0,
        lunch: 0,
        dinner: 0,
        guests: 0,
      }
    );
  };

  const handleQuickMemberTotalChange = (memberId: string, nextTotal: number) => {
    if (!isAdmin) return;
    const mapped = applyWholeDayMealCount(nextTotal);
    const entries: DayMealInputItem[] = activeMembers.map((m) => {
      if (m.id === memberId) {
        return {
          memberId: m.id,
          ...mapped,
        };
      }
      const existing = getEntry(m.id);
      return {
        memberId: m.id,
        breakfast: existing.breakfast,
        lunch: existing.lunch,
        dinner: existing.dinner,
        guests: existing.guests,
      };
    });
    void onSaveDayMeals({
      date: selectedDate,
      entries,
      markComplete: isCompleted,
    });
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
                onClick={() => void onToggleDayComplete(selectedDate, !isCompleted)}
                data-testid="toggle-day-complete"
                className={`w-full min-h-[40px] px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                  isCompleted
                    ? 'bg-emerald-500/15 border border-emerald-400/35 text-[#34D399] hover:bg-emerald-500/25'
                    : 'bg-white/[0.06] border border-white/[0.12] text-slate-200 hover:bg-white/[0.12]'
                }`}
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                {isCompleted ? 'Completed' : 'Mark Complete'}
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
            const entry = getEntry(member.id);
            const total = getEntryMealTotal(entry);
            const memberSummary = summaryByMemberId.get(member.id);
            const monthMeals = memberSummary?.totalMeals ?? 0;
            const monthMealCost = memberSummary?.mealCost ?? 0;

            return (
              <div
                key={member.id}
                data-testid={`roster-row-${member.id}`}
                className="glass-level-1 rounded-2xl p-4"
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
