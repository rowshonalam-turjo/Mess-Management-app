import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { ArrowRight, Camera, ChevronRight, Download, LogOut, Trash2 } from 'lucide-react';
import type {
  CurrencyCode,
  Member,
  MemberSummary,
  SettlementTransfer,
} from '../types/mess';
import { canManageMess, formatCurrency, getCurrentMonthStatementTitle } from '../utils/messCalculations';
import { buildMonthlyStatementXlsx, buildStatementFilename } from '../utils/statementExcel';
import { Avatar } from './Avatar';
import { RoleBadge } from './RoleBadge';

interface ManageViewProps {
  inviteCode?: string;
  houseName: string;
  monthLabel: string;
  currency: CurrencyCode;
  activeMember: Member;
  summaries: MemberSummary[];
  transfers: SettlementTransfer[];
  onUpdateMyPhone: (phone: string) => Promise<void>;
  onUpdateMyAvatar: (avatarUrl: string | null) => Promise<void>;
  onOpenLevel5: () => void;
  onSignOut: () => void;
}

async function resizeImageToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please select an image file (JPG, PNG, or WebP).');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Image file must be 10 MB or smaller.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode the selected image.'));
    image.src = rawDataUrl;
  });

  const maxDim = 256;
  const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return rawDataUrl;
  }
  ctx.drawImage(img, 0, 0, width, height);

  const webpUrl = canvas.toDataURL('image/webp', 0.85);
  if (webpUrl.startsWith('data:image/webp') && webpUrl.length <= 400_000) {
    return webpUrl;
  }
  return canvas.toDataURL('image/jpeg', 0.84);
}

export function ManageView({
  inviteCode: _inviteCode,
  houseName,
  monthLabel: _monthLabel,
  currency,
  activeMember,
  summaries,
  transfers,
  onUpdateMyPhone,
  onUpdateMyAvatar,
  onOpenLevel5,
  onSignOut,
}: ManageViewProps) {
  const isManager = canManageMess(activeMember.role);
  const mySummary = summaries.find((s) => s.member.id === activeMember.id);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [phoneInput, setPhoneInput] = useState(activeMember.phone ?? '');
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneSaved, setPhoneSaved] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const handleAvatarFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAvatarError(null);
    setSavingAvatar(true);
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      await onUpdateMyAvatar(dataUrl);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Failed to upload profile picture.');
    } finally {
      setSavingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarError(null);
    setSavingAvatar(true);
    try {
      await onUpdateMyAvatar(null);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Failed to remove profile picture.');
    } finally {
      setSavingAvatar(false);
    }
  };

  useEffect(() => {
    setPhoneInput(activeMember.phone ?? '');
  }, [activeMember.phone]);

  const handleSavePhone = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPhone(true);
    setPhoneSaved(false);
    try {
      await onUpdateMyPhone(phoneInput);
      setPhoneSaved(true);
    } finally {
      setSavingPhone(false);
    }
  };

  const statementTitle = getCurrentMonthStatementTitle();

  const handleDownloadStatement = () => {
    const now = new Date();
    const xlsxBytes = buildMonthlyStatementXlsx(summaries, now);
    const buffer = xlsxBytes.buffer.slice(
      xlsxBytes.byteOffset,
      xlsxBytes.byteOffset + xlsxBytes.byteLength,
    ) as ArrayBuffer;
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = buildStatementFilename(houseName, now);
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-6">
      {/* Signed-In User Account Card */}
      <section aria-label="Signed-in account" className="glass-level-2 rounded-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleAvatarFileChange(e)}
                aria-label="Choose profile picture file"
                data-testid="profile-avatar-input"
                className="sr-only"
              />
              <button
                type="button"
                disabled={savingAvatar}
                onClick={() => fileInputRef.current?.click()}
                aria-label={activeMember.avatarUrl ? 'Change profile picture' : 'Add profile picture'}
                data-testid="profile-avatar-upload-btn"
                className="relative block rounded-full cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-60"
              >
                <Avatar
                  name={activeMember.name}
                  src={activeMember.avatarUrl}
                  size="md"
                  highlight="emerald"
                />
                <span
                  aria-hidden="true"
                  className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-emerald-500 text-[#090D16] border-2 border-[#0f172a] flex items-center justify-center shadow-sm group-hover:bg-emerald-400 transition-colors"
                >
                  <Camera className="w-2.5 h-2.5 stroke-[2.5]" />
                </span>
              </button>
            </div>

            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                Signed In As
              </p>
              <h2 className="font-display text-xl font-semibold text-white truncate mt-0.5">
                {activeMember.name}
              </h2>
              {activeMember.email && (
                <p className="text-xs text-slate-400 truncate mt-0.5">
                  {activeMember.email}
                </p>
              )}
              <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                <button
                  type="button"
                  disabled={savingAvatar}
                  onClick={() => fileInputRef.current?.click()}
                  className="text-[11px] font-semibold text-[#34D399] hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <Camera className="w-3 h-3" aria-hidden="true" />
                  {savingAvatar
                    ? 'Saving photo...'
                    : activeMember.avatarUrl
                      ? 'Change photo'
                      : 'Add profile photo'}
                </button>
                {activeMember.avatarUrl && !savingAvatar && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveAvatar()}
                    data-testid="profile-avatar-remove-btn"
                    className="text-[11px] font-medium text-slate-400 hover:text-[#FB7185] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-col items-end gap-2 shrink-0">
            <RoleBadge role={activeMember.role} />
            {activeMember.role === 'member' && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-[0.06em] uppercase bg-slate-500/15 text-slate-300 border border-slate-400/25">
                Member
              </span>
            )}
          </div>
        </div>

        {avatarError && (
          <p role="alert" className="text-xs text-[#FB7185]">
            {avatarError}
          </p>
        )}

        {mySummary && (
          <div
            data-testid="my-profile-meal-summary"
            className="grid grid-cols-[minmax(0,0.72fr)_minmax(0,1fr)_minmax(0,1.15fr)] gap-2 rounded-xl bg-[#0D131F]/70 border border-white/[0.06] p-3"
          >
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                My Meals
              </p>
              <p
                data-testid="my-profile-total-meals"
                className="text-sm sm:text-base font-bold text-[#34D399] tabular-nums-strict whitespace-nowrap mt-0.5"
              >
                {mySummary.totalMeals}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                Meal Cost
              </p>
              <p className="text-sm sm:text-base font-bold text-white tabular-nums-strict whitespace-nowrap truncate mt-0.5">
                {formatCurrency(mySummary.mealCost, currency)}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                Balance
              </p>
              <p
                className={`text-sm sm:text-base font-bold tabular-nums-strict whitespace-nowrap truncate mt-0.5 ${
                  mySummary.status === 'DUE'
                    ? 'text-[#FB7185]'
                    : mySummary.status === 'AHEAD'
                      ? 'text-[#34D399]'
                      : 'text-slate-200'
                }`}
              >
                {formatCurrency(mySummary.netBalance, currency, true)}
              </p>
            </div>
          </div>
        )}

        <form onSubmit={(e) => void handleSavePhone(e)} className="space-y-1.5">
          <label htmlFor="my-recovery-phone" className="block text-xs font-medium text-slate-300">
            Recovery Phone (for OTP password reset)
          </label>
          <div className="flex items-center gap-2">
            <input
              id="my-recovery-phone"
              type="tel"
              inputMode="tel"
              enterKeyHint="done"
              placeholder="+8801712345678"
              value={phoneInput}
              onChange={(e) => {
                setPhoneInput(e.target.value);
                setPhoneSaved(false);
              }}
              className="flex-1 min-w-0 min-h-[40px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
            <button
              type="submit"
              disabled={savingPhone}
              className="min-h-[40px] px-4 py-2 rounded-full text-xs font-semibold bg-white/[0.08] border border-white/[0.14] text-white hover:bg-white/[0.15] transition-colors shrink-0 cursor-pointer disabled:opacity-60"
            >
              {savingPhone ? 'Saving...' : phoneSaved ? 'Saved' : 'Save'}
            </button>
          </div>
        </form>

        <div className="glass-divider" />

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white/[0.06] border border-white/[0.1] text-slate-200 hover:bg-rose-500/15 hover:text-[#FB7185] hover:border-rose-500/30 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </section>

      {/* Monthly Statement & Settlement Plan */}
      <section aria-label={statementTitle} className="glass-level-1 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-base font-semibold text-white truncate">
            {statementTitle}
          </h3>
          <button
            type="button"
            onClick={handleDownloadStatement}
            disabled={summaries.length === 0}
            aria-label={`Download ${statementTitle}`}
            data-testid="download-statement-btn"
            className="min-h-[34px] px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-500/15 border border-emerald-400/35 text-[#34D399] hover:bg-emerald-500/25 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download
          </button>
        </div>

        {transfers.length === 0 ? (
          <p className="text-xs text-slate-400 py-2">
            All member balances are currently settled.
          </p>
        ) : (
          <div className="space-y-2">
            {transfers.map((t, idx) => {
              const isCollection = t.toName === 'Mess Pool';
              return (
                <div
                  key={`${t.fromMemberId}-${t.toName}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[#0D131F]/65 border border-white/[0.06] px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2 text-xs text-slate-200 min-w-0">
                    <span
                      className={`font-semibold truncate ${
                        isCollection ? 'text-[#FB7185]' : 'text-slate-300'
                      }`}
                    >
                      {t.fromName}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                    <span
                      className={`font-semibold truncate ${
                        isCollection ? 'text-slate-300' : 'text-[#34D399]'
                      }`}
                    >
                      {t.toName}
                    </span>
                  </div>
                  <span className="text-sm font-bold text-white tabular-nums-strict shrink-0">
                    {formatCurrency(t.amount, currency)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Mess Workspace Controls (Bills, Housemates & Roles inside Mess Name) */}
      {isManager && (
        <section aria-label={`${houseName} controls`} className="space-y-3">
          <button
            type="button"
            data-testid="manage-mess-bills-trigger"
            onClick={onOpenLevel5}
            aria-label={`Open ${houseName} bills, payments, housemates and roles`}
            className="w-full glass-level-1 rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#19233B]/80 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <span className="font-display text-base font-bold text-[#34D399] truncate">
              {houseName}
            </span>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          </button>
        </section>
      )}
    </div>
  );
}
