import { Minus, Plus } from 'lucide-react';

interface MealStepperProps {
  label: string;
  value: number;
  max?: number;
  disabled?: boolean;
  onChange: (nextValue: number) => void;
  compact?: boolean;
}

export function MealStepper({
  label,
  value,
  max = 5,
  disabled = false,
  onChange,
  compact = false,
}: MealStepperProps) {
  const isActive = value > 0;

  return (
    <div
      className={`inline-flex items-center rounded-full border transition-all duration-150 ${
        compact ? 'p-1 gap-1' : 'p-1 gap-2'
      } ${
        isActive
          ? 'bg-emerald-500/10 border-emerald-500/60 glow-emerald-soft'
          : 'bg-[#0D131F]/80 border-white/[0.08]'
      } ${disabled ? 'opacity-60' : ''}`}
    >
      <button
        type="button"
        disabled={disabled || value <= 0}
        onClick={() => onChange(Math.max(0, value - 1))}
        aria-label={`Decrease ${label}`}
        className={`${
          compact ? 'w-8 h-8' : 'w-9 h-9'
        } rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.08] text-slate-200 hover:bg-white/[0.14] active:scale-95 disabled:opacity-35 disabled:pointer-events-none transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400`}
      >
        <Minus className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      <span
        data-testid={`stepper-val-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
        className={`${
          compact ? 'w-6 text-sm' : 'w-7 text-base'
        } text-center font-semibold tabular-nums-strict select-none ${
          isActive ? 'text-[#34D399]' : 'text-[#64748B]'
        }`}
      >
        {value}
      </span>

      <button
        type="button"
        disabled={disabled || value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        aria-label={`Increase ${label}`}
        className={`${
          compact ? 'w-8 h-8' : 'w-9 h-9'
        } rounded-full flex items-center justify-center border transition-all cursor-pointer active:scale-95 disabled:opacity-35 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
          isActive
            ? 'bg-emerald-500/25 border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/35'
            : 'bg-white/[0.06] border-white/[0.08] text-slate-200 hover:bg-white/[0.14]'
        }`}
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
