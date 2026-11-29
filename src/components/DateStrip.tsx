import { useEffect, useState } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  buildCalendarMonthGrid,
  formatMonthYearLabel,
  formatShortDate,
  getTodayIsoDate,
  shiftYearMonth,
} from '../utils/messCalculations';

interface MealCalendarButtonProps {
  selectedDate: string;
  isCompleted: boolean;
  isOpen: boolean;
  onToggle: () => void;
}

export function MealCalendarButton({
  selectedDate,
  isCompleted,
  isOpen,
  onToggle,
}: MealCalendarButtonProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isOpen}
      aria-controls="meal-calendar-panel"
      aria-label={`Open meal calendar for ${formatShortDate(selectedDate)}`}
      title="Open meal calendar"
      data-testid="calendar-toggle-btn"
      className={`relative w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
        isOpen
          ? 'bg-emerald-500/25 border border-emerald-400/60 text-[#34D399] glow-emerald-soft'
          : 'bg-emerald-500/15 border border-emerald-400/30 text-[#34D399] hover:bg-emerald-500/25'
      }`}
    >
      <CalendarDays className="w-5 h-5" aria-hidden="true" />
      {isCompleted && (
        <span
          aria-hidden="true"
          className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-emerald-500 text-[#090D16] flex items-center justify-center shadow-[0_0_6px_rgba(16,185,129,0.55)]"
        >
          <Check className="w-2.5 h-2.5 stroke-[3]" />
        </span>
      )}
    </button>
  );
}

interface MealCalendarPanelProps {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  mealCountByDate: Record<string, number>;
  completedDates: string[];
  onClose: () => void;
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function MealCalendarPanel({
  selectedDate,
  onSelectDate,
  mealCountByDate,
  completedDates,
  onClose,
}: MealCalendarPanelProps) {
  const todayIso = getTodayIsoDate();
  const [viewMonth, setViewMonth] = useState<string>(() =>
    /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate.slice(0, 7) : todayIso.slice(0, 7),
  );

  useEffect(() => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) {
      setViewMonth(selectedDate.slice(0, 7));
    }
  }, [selectedDate]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const completedSet = new Set(completedDates);
  const cells = buildCalendarMonthGrid(viewMonth);

  const handleJumpToToday = () => {
    setViewMonth(todayIso.slice(0, 7));
    onSelectDate(todayIso);
    onClose();
  };

  return (
    <div
      id="meal-calendar-panel"
      role="region"
      aria-label="Meal calendar"
      data-testid="meal-calendar"
      className="rounded-xl bg-[#0D131F]/80 border border-white/[0.08] p-3.5 space-y-3"
    >
      {/* Month Navigation Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarDays className="w-4 h-4 text-[#34D399] shrink-0" aria-hidden="true" />
          <h3 className="font-display text-sm font-semibold text-white truncate">
            {formatMonthYearLabel(viewMonth)}
          </h3>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {selectedDate !== todayIso && (
            <button
              type="button"
              onClick={handleJumpToToday}
              className="min-h-[30px] px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 border border-emerald-400/30 text-[#34D399] hover:bg-emerald-500/25 cursor-pointer transition-colors"
            >
              Today
            </button>
          )}
          <button
            type="button"
            onClick={() => setViewMonth((prev) => shiftYearMonth(prev, -1))}
            aria-label="Previous month"
            className="w-7 h-7 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.08] text-slate-300 hover:text-white hover:bg-white/[0.12] cursor-pointer transition-colors"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setViewMonth((prev) => shiftYearMonth(prev, 1))}
            aria-label="Next month"
            className="w-7 h-7 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.08] text-slate-300 hover:text-white hover:bg-white/[0.12] cursor-pointer transition-colors"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close calendar"
            className="w-7 h-7 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.08] text-slate-300 hover:text-white hover:bg-white/[0.12] cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Weekday Labels */}
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center">
        {WEEKDAY_LABELS.map((label) => (
          <span
            key={label}
            className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 py-0.5"
          >
            {label}
          </span>
        ))}
      </div>

      {/* Month Days Grid */}
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {cells.map((date, idx) => {
          if (!date) {
            return <div key={`empty-${idx}`} className="min-h-[44px]" aria-hidden="true" />;
          }

          const dayNum = Number(date.slice(8, 10));
          const isActive = date === selectedDate;
          const isToday = date === todayIso;
          const count = mealCountByDate[date] ?? 0;
          const isCompleted = completedSet.has(date);

          return (
            <button
              key={date}
              type="button"
              data-testid={`date-chip-${date}`}
              data-completed={isCompleted ? 'true' : 'false'}
              onClick={() => {
                onSelectDate(date);
                onClose();
              }}
              aria-pressed={isActive}
              aria-label={`${date}${isToday ? ' (Today)' : ''}${count > 0 ? `, ${count} meals` : ''}${isCompleted ? ' (Completed)' : ''}`}
              className={`relative min-h-[44px] px-1 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                isActive
                  ? 'glass-level-2 text-white border-emerald-400/60 glow-emerald-soft'
                  : isCompleted
                    ? 'bg-[#090D16]/90 border border-emerald-500/35 text-slate-200 hover:bg-[#19233B]/80'
                    : isToday
                      ? 'bg-[#090D16]/75 border border-white/25 text-white hover:bg-[#19233B]/75'
                      : 'bg-[#090D16]/55 border border-white/[0.06] text-slate-300 hover:text-white hover:bg-[#19233B]/70'
              }`}
            >
              {isCompleted && (
                <span
                  aria-hidden="true"
                  data-testid={`date-complete-check-${date}`}
                  className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-emerald-500 text-[#090D16] flex items-center justify-center shadow-[0_0_6px_rgba(16,185,129,0.55)]"
                >
                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                </span>
              )}

              <span
                className={`text-xs font-bold leading-none tabular-nums-strict ${
                  isActive ? 'text-white' : isToday ? 'text-[#34D399]' : 'text-slate-200'
                }`}
              >
                {dayNum}
              </span>

              <span
                className={`text-[9px] leading-none tabular-nums-strict ${
                  isActive
                    ? 'text-[#34D399] font-semibold'
                    : count > 0
                      ? 'text-[#34D399]/90 font-medium'
                      : 'text-slate-500'
                }`}
              >
                {count > 0 ? `${count}m` : '·'}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
