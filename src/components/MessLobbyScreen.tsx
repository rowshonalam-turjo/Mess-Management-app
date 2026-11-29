import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Cloud,
  FolderOpen,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  connectGoogleWorkspace,
  getWorkspaceAccessToken,
  subscribeWorkspaceToken,
} from '../lib/firebase';
import {
  findDriveFullAppBackup,
  loadFullAppBackupFromDrive,
  type DriveBackupSummary,
} from '../lib/googleWorkspace';
import type { UserAccount } from '../types/mess';
import { parseFullAppBackupJson, type FullAppBackupPayload } from '../utils/fullAppBackup';
import {
  normalizeMessInviteCode,
  validateCreateMessInput,
  validateJoinMessInput,
} from '../utils/messCalculations';
import { Avatar } from './Avatar';

type LobbyTab = 'join' | 'create';

interface MessLobbyScreenProps {
  user: UserAccount;
  loading: boolean;
  onJoinMess: (input: { inviteCode: string; room?: string }) => Promise<void>;
  onCreateMess: (input: { houseName: string; room?: string }) => Promise<void>;
  onRestoreFullAppBackup: (payload: FullAppBackupPayload) => Promise<void>;
  onRefresh: () => void;
  onSignOut: () => void;
}

export function MessLobbyScreen({
  user,
  loading,
  onJoinMess,
  onCreateMess,
  onRestoreFullAppBackup,
  onRefresh,
  onSignOut,
}: MessLobbyScreenProps) {
  const [tab, setTab] = useState<LobbyTab>('join');

  // Join state
  const [inviteCode, setInviteCode] = useState('');
  const [joinRoom, setJoinRoom] = useState('');

  // Create state
  const [houseName, setHouseName] = useState('');
  const [createRoom, setCreateRoom] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Full App Mail / Drive backup discovery
  const [workspaceToken, setWorkspaceToken] = useState<string | null>(() => getWorkspaceAccessToken());
  const [driveBackup, setDriveBackup] = useState<DriveBackupSummary | null>(null);
  const [checkingDrive, setCheckingDrive] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{
    sourceLabel: string;
    payload: FullAppBackupPayload;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return subscribeWorkspaceToken(() => {
      setWorkspaceToken(getWorkspaceAccessToken());
    });
  }, []);

  useEffect(() => {
    if (!workspaceToken) {
      setDriveBackup(null);
      return;
    }
    let active = true;
    setCheckingDrive(true);
    void findDriveFullAppBackup(workspaceToken)
      .then((found) => {
        if (active) setDriveBackup(found);
      })
      .catch(() => {
        if (active) setDriveBackup(null);
      })
      .finally(() => {
        if (active) setCheckingDrive(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceToken]);

  const handleCheckMailBackup = async () => {
    setError(null);
    setCheckingDrive(true);
    try {
      const tokenRes = await connectGoogleWorkspace(user.email);
      setWorkspaceToken(tokenRes.accessToken);
      const found = await findDriveFullAppBackup(tokenRes.accessToken);
      setDriveBackup(found);
      if (!found) {
        setError('No full-app Drive backup file was found in this Google account yet.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check Google Mail backup.');
    } finally {
      setCheckingDrive(false);
    }
  };

  const handlePrepareDriveRestore = async () => {
    if (!workspaceToken || !driveBackup) return;
    setError(null);
    setRestoringBackup(true);
    try {
      const payload = await loadFullAppBackupFromDrive(workspaceToken, driveBackup.fileId);
      setPendingRestore({ sourceLabel: 'Google Drive Mail Backup', payload });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read Google Drive backup.');
    } finally {
      setRestoringBackup(false);
    }
  };

  const handlePickBackupFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      const parsed = parseFullAppBackupJson(text);
      if (!parsed.valid || !parsed.payload) {
        setError(parsed.error ?? 'Selected file is not a valid MessLedger full app backup.');
        return;
      }
      setPendingRestore({ sourceLabel: file.name, payload: parsed.payload });
    } catch {
      setError('Unable to read the selected backup file.');
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    const target = pendingRestore;
    setPendingRestore(null);
    setError(null);
    setRestoringBackup(true);
    try {
      await onRestoreFullAppBackup(target.payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore backup workspace.');
    } finally {
      setRestoringBackup(false);
    }
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const check = validateJoinMessInput({ inviteCode, room: joinRoom });
    if (!check.valid) {
      setError(check.error ?? 'Enter a valid Mess ID.');
      return;
    }

    setSubmitting(true);
    try {
      await onJoinMess({
        inviteCode: normalizeMessInviteCode(inviteCode),
        room: joinRoom.trim() || undefined,
      });
      setInviteCode('');
      setJoinRoom('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join mess.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const check = validateCreateMessInput({ houseName, room: createRoom });
    if (!check.valid) {
      setError(check.error ?? 'Invalid mess details.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreateMess({
        houseName: houseName.trim(),
        room: createRoom.trim() || undefined,
      });
      setHouseName('');
      setCreateRoom('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create mess.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="obsidian-canvas min-h-screen text-[#dfe2ef] flex items-center justify-center p-4">
      <div className="w-full max-w-[460px] space-y-5">
        {/* Signed-in User Bar */}
        <div className="glass-level-1 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar name={user.name} src={user.avatarUrl} size="sm" highlight="emerald" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white truncate">{user.name}</p>
              {user.email && (
                <p className="text-xs text-slate-400 truncate">{user.email}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh messes"
              title="Refresh"
              className="w-9 h-9 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white hover:bg-white/[0.12] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              title="Sign out"
              className="w-9 h-9 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-[#FB7185] hover:border-rose-500/30 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Cross-Phone Mail / Drive Backup Restore Card */}
        {(driveBackup || checkingDrive || pendingRestore || user.email) && (
          <section
            aria-label="Mail backup restore"
            className="glass-level-1 rounded-2xl p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-[#34D399] shrink-0">
                  <Cloud className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-white">
                    {driveBackup
                      ? 'Google Mail Backup Ready'
                      : checkingDrive
                        ? 'Checking Google Backup...'
                        : 'Restore from Mail / Backup'}
                  </h2>
                  <p className="text-[11px] text-slate-400 truncate">
                    {driveBackup
                      ? `Saved ${new Date(driveBackup.modifiedTime).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}`
                      : 'Sign in with Gmail or pick a .json backup file'}
                  </p>
                </div>
              </div>
            </div>

            {pendingRestore && (
              <div
                role="alertdialog"
                aria-labelledby="lobby-restore-title"
                aria-describedby="lobby-restore-desc"
                className="rounded-xl bg-[#0B1220] border border-emerald-400/40 p-3.5 space-y-2.5"
              >
                <h3 id="lobby-restore-title" className="text-xs font-semibold text-white">
                  Restore &ldquo;{pendingRestore.payload.houseName}&rdquo;?
                </h3>
                <p id="lobby-restore-desc" className="text-[11px] text-slate-300 leading-relaxed">
                  Restore {pendingRestore.payload.members.length} members,{' '}
                  {pendingRestore.payload.meals.length} meal logs,{' '}
                  {pendingRestore.payload.expenses.length} bazar records,{' '}
                  {pendingRestore.payload.deposits.length} deposits, and{' '}
                  {pendingRestore.payload.chatMessages.length} chat messages from{' '}
                  {pendingRestore.sourceLabel}?
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingRestore(null)}
                    className="min-h-[34px] px-3 py-1 rounded-full text-xs font-medium bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmRestore()}
                    className="min-h-[34px] px-3.5 py-1 rounded-full text-xs font-semibold btn-primary-emerald cursor-pointer"
                  >
                    Restore Full App
                  </button>
                </div>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handlePickBackupFile(e)}
              className="sr-only"
            />

            <div className="flex items-center gap-2 flex-wrap">
              {driveBackup ? (
                <button
                  type="button"
                  disabled={restoringBackup}
                  onClick={() => void handlePrepareDriveRestore()}
                  className="flex-1 min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold btn-primary-emerald inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  {restoringBackup ? 'Restoring...' : 'Restore Google Backup'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={checkingDrive || restoringBackup}
                  onClick={() => void handleCheckMailBackup()}
                  className="flex-1 min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white/[0.08] border border-white/[0.14] text-white hover:bg-white/[0.14] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Cloud className="w-3.5 h-3.5 text-[#34D399]" aria-hidden="true" />
                  {checkingDrive ? 'Checking...' : 'Check Gmail Backup'}
                </button>
              )}

              <button
                type="button"
                disabled={restoringBackup}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-medium bg-white/[0.06] border border-white/[0.1] text-slate-200 hover:bg-white/[0.12] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#34D399]" aria-hidden="true" />
                File (.json)
              </button>
            </div>
          </section>
        )}

        {/* Join with Mess ID OR Open a New Mess */}
        <section aria-label="Mess onboarding" className="glass-level-2 rounded-3xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-[#34D399] shrink-0">
              {tab === 'join' ? (
                <KeyRound className="w-5 h-5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-5 h-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-white tracking-tight">
                {tab === 'join' ? 'Join a Mess' : 'Open a New Mess'}
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                {tab === 'join'
                  ? 'Enter the unique Mess ID shared by your Super Admin.'
                  : 'You become Super Admin and can share your Mess ID.'}
              </p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Mess setup option"
            className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[#0D131F]/80 border border-white/[0.06]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'join'}
              onClick={() => {
                setTab('join');
                setError(null);
              }}
              className={`min-h-[38px] rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                tab === 'join'
                  ? 'bg-white/[0.12] border border-white/[0.18] text-[#34D399]'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              Join with Mess ID
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'create'}
              onClick={() => {
                setTab('create');
                setError(null);
              }}
              className={`min-h-[38px] rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                tab === 'create'
                  ? 'bg-white/[0.12] border border-white/[0.18] text-[#34D399]'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              Open a New Mess
            </button>
          </div>

          {tab === 'join' ? (
            <form onSubmit={(e) => void handleJoinSubmit(e)} className="space-y-3" noValidate>
              <div>
                <label htmlFor="join-mess-id" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Unique Mess ID
                </label>
                <input
                  id="join-mess-id"
                  type="text"
                  autoCapitalize="characters"
                  enterKeyHint="next"
                  placeholder="e.g. MESS-91D65D"
                  value={inviteCode}
                  onChange={(e) => {
                    setInviteCode(e.target.value.toUpperCase());
                    setError(null);
                  }}
                  className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm font-mono tracking-wider bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 placeholder:font-sans placeholder:tracking-normal focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label htmlFor="join-mess-room" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Your Room / Suite (Optional)
                </label>
                <input
                  id="join-mess-room"
                  type="text"
                  enterKeyHint="go"
                  placeholder="e.g. Room 2B"
                  value={joinRoom}
                  onChange={(e) => {
                    setJoinRoom(e.target.value);
                    setError(null);
                  }}
                  className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5 text-center"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-full text-sm font-semibold btn-primary-emerald inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {submitting ? 'Joining Mess...' : 'Join Mess'}
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-3" noValidate>
              <div>
                <label htmlFor="create-mess-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Mess Name
                </label>
                <input
                  id="create-mess-name"
                  type="text"
                  enterKeyHint="next"
                  placeholder="e.g. Greenview Mess · 4B"
                  value={houseName}
                  onChange={(e) => {
                    setHouseName(e.target.value);
                    setError(null);
                  }}
                  className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label htmlFor="create-mess-room" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Your Room / Suite (Optional)
                </label>
                <input
                  id="create-mess-room"
                  type="text"
                  enterKeyHint="done"
                  placeholder="e.g. Room 1A"
                  value={createRoom}
                  onChange={(e) => {
                    setCreateRoom(e.target.value);
                    setError(null);
                  }}
                  className="w-full min-h-[44px] rounded-xl px-3.5 py-2 text-base sm:text-sm bg-[#0D131F]/80 border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-xs font-medium text-[#FB7185] bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5 text-center"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-full text-sm font-semibold btn-primary-emerald inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                {submitting ? 'Creating Mess...' : 'Create Mess as Super Admin'}
              </button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
