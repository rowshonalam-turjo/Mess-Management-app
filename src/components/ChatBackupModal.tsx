import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  Cloud,
  Download,
  FolderOpen,
  HardDrive,
  Lock,
  Mail,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  connectGoogleWorkspace,
  getWorkspaceAccessToken,
  getWorkspaceConnectedEmail,
  subscribeWorkspaceToken,
} from '../lib/firebase';
import {
  findDriveChatBackup,
  findDriveFullAppBackup,
  loadChatBackupFromDrive,
  loadFullAppBackupFromDrive,
  saveChatBackupToDrive,
  saveFullAppBackupToDrive,
  sendChatBackupToGmail,
  sendFullAppBackupToGmail,
  type DriveBackupSummary,
} from '../lib/googleWorkspace';
import {
  clearBackupFromPhoneVault,
  getAutoLocalBackupEnabled,
  getBackupFromPhoneVault,
  hasGoogleBackupCompleted,
  markGoogleBackupCompleted,
  saveBackupToPhoneVault,
  setAutoLocalBackupEnabled,
  type LocalDeviceBackupMeta,
} from '../lib/localChatBackup';
import type { ChatMessage, Member, MessState } from '../types/mess';
import {
  canDisablePhoneAutoBackup,
  formatBackupByteSize,
  parseChatBackupJson,
  type ChatBackupPayload,
} from '../utils/chatBackup';
import {
  buildFullAppBackupPayload,
  getFullAppLocalFileName,
  parseFullAppBackupJson,
  type FullAppBackupPayload,
} from '../utils/fullAppBackup';
import { canManageMess } from '../utils/messCalculations';

interface ChatBackupModalProps {
  messId: string;
  messState: MessState;
  houseName: string;
  inviteCode?: string;
  accountEmail?: string;
  members: Member[];
  messages: ChatMessage[];
  onClose: () => void;
  onRestoreMessages: (
    messages: ChatMessage[],
  ) => Promise<{ restoredCount: number; skippedCount: number }>;
  onMergeFullAppBackup: (payload: FullAppBackupPayload) => Promise<string>;
  onAutoBackupChange?: (enabled: boolean) => void;
}

type PendingConfirmation =
  | {
      kind: 'full_drive_save';
      existing: DriveBackupSummary | null;
      title: string;
      detail: string;
      confirmLabel: string;
      destructive?: boolean;
    }
  | {
      kind: 'full_gmail_send';
      targetEmail: string;
      title: string;
      detail: string;
      confirmLabel: string;
      destructive?: boolean;
    }
  | {
      kind: 'restore_full_payload';
      sourceLabel: string;
      payload: FullAppBackupPayload;
      title: string;
      detail: string;
      confirmLabel: string;
      destructive?: boolean;
    }
  | {
      kind: 'chat_drive_overwrite';
      existing: DriveBackupSummary;
      title: string;
      detail: string;
      confirmLabel: string;
      destructive?: boolean;
    }
  | {
      kind: 'chat_gmail_send';
      targetEmail: string;
      title: string;
      detail: string;
      confirmLabel: string;
      destructive?: boolean;
    }
  | {
      kind: 'restore_chat_payload';
      sourceLabel: string;
      payload: ChatBackupPayload;
      title: string;
      detail: string;
      confirmLabel: string;
      destructive?: boolean;
    }
  | {
      kind: 'clear_local_vault';
      title: string;
      detail: string;
      confirmLabel: string;
      destructive: true;
    };

export function ChatBackupModal({
  messId,
  messState,
  houseName,
  inviteCode,
  accountEmail,
  members,
  messages,
  onClose,
  onRestoreMessages,
  onMergeFullAppBackup,
  onAutoBackupChange,
}: ChatBackupModalProps) {
  const [workspaceToken, setWorkspaceToken] = useState<string | null>(() => getWorkspaceAccessToken());
  const [connectedGoogleEmail, setConnectedGoogleEmail] = useState<string | null>(() =>
    getWorkspaceConnectedEmail(),
  );
  const [driveFullBackup, setDriveFullBackup] = useState<DriveBackupSummary | null>(null);
  const [driveChatBackup, setDriveChatBackup] = useState<DriveBackupSummary | null>(null);
  const [checkingDrive, setCheckingDrive] = useState(false);

  const [localVault, setLocalVault] = useState<LocalDeviceBackupMeta | null>(null);
  const [googleBackupDone, setGoogleBackupDone] = useState<boolean>(() =>
    hasGoogleBackupCompleted(messId, accountEmail),
  );
  const [autoLocalBackup, setAutoLocalBackup] = useState<boolean>(() =>
    getAutoLocalBackupEnabled({
      messId,
      accountEmail,
      isGoogleSignedIn: Boolean(getWorkspaceAccessToken()),
    }),
  );

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);

  const restoreFileInputRef = useRef<HTMLInputElement | null>(null);

  const activeMember =
    messState.members.find((m) => m.id === messState.activeMemberId) ?? messState.members[0];
  const isManager = activeMember ? canManageMess(activeMember.role) : false;

  const estimatedBytes = new Blob([
    JSON.stringify({
      members: messState.members.length,
      meals: messState.meals,
      expenses: messState.expenses.map(({ receiptUrl: _r, ...rest }) => rest),
      deposits: messState.deposits,
      fixedBills: messState.fixedBills ?? [],
      messages,
    }),
  ]).size;

  const targetAccountEmail = accountEmail?.trim() || connectedGoogleEmail || '';
  const canTurnOffAutoBackup = canDisablePhoneAutoBackup({
    isGoogleSignedIn: Boolean(workspaceToken),
    hasGoogleBackup: googleBackupDone || Boolean(driveFullBackup) || Boolean(driveChatBackup),
  });

  useEffect(() => {
    return subscribeWorkspaceToken(() => {
      setWorkspaceToken(getWorkspaceAccessToken());
      setConnectedGoogleEmail(getWorkspaceConnectedEmail());
    });
  }, []);

  const refreshLocalVault = async () => {
    const meta = await getBackupFromPhoneVault(messId);
    setLocalVault(meta);
  };

  const refreshDriveStatus = async (token: string) => {
    setCheckingDrive(true);
    try {
      const [fullRes, chatRes] = await Promise.all([
        findDriveFullAppBackup(token),
        findDriveChatBackup(token, messId),
      ]);
      setDriveFullBackup(fullRes);
      setDriveChatBackup(chatRes);
      if (fullRes || chatRes) {
        markGoogleBackupCompleted(messId, accountEmail);
        setGoogleBackupDone(true);
      }
    } catch (err) {
      setDriveFullBackup(null);
      setDriveChatBackup(null);
      if (err instanceof Error && err.message.includes('session expired')) {
        setWorkspaceToken(null);
      }
    } finally {
      setCheckingDrive(false);
    }
  };

  useEffect(() => {
    void refreshLocalVault();
    setGoogleBackupDone(hasGoogleBackupCompleted(messId, accountEmail));
  }, [messId, accountEmail]);

  useEffect(() => {
    if (!canTurnOffAutoBackup && !autoLocalBackup) {
      setAutoLocalBackup(true);
      setAutoLocalBackupEnabled(true, {
        messId,
        accountEmail,
        isGoogleSignedIn: Boolean(workspaceToken),
      });
      onAutoBackupChange?.(true);
    }
  }, [canTurnOffAutoBackup, autoLocalBackup, messId, accountEmail, workspaceToken, onAutoBackupChange]);

  useEffect(() => {
    if (workspaceToken) {
      void refreshDriveStatus(workspaceToken);
    }
  }, [workspaceToken, messId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyAction) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, busyAction]);

  const clearFeedback = () => {
    setStatusMessage(null);
    setErrorMessage(null);
  };

  const handleConnectGoogle = async () => {
    clearFeedback();
    setBusyAction('connect_google');
    try {
      const res = await connectGoogleWorkspace(accountEmail);
      setWorkspaceToken(res.accessToken);
      setConnectedGoogleEmail(res.email);
      setStatusMessage(
        res.email
          ? `Connected Google Account (${res.email}) for Drive & Gmail backup.`
          : 'Connected Google Account for Drive & Gmail backup.',
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to connect Google account.');
    } finally {
      setBusyAction(null);
    }
  };

  // --- Full App Drive & Gmail Backup ---
  const handleRequestFullDriveBackup = () => {
    clearFeedback();
    if (!workspaceToken) {
      void handleConnectGoogle();
      return;
    }
    setPendingConfirm({
      kind: 'full_drive_save',
      existing: driveFullBackup,
      title: driveFullBackup
        ? 'Update Full App Drive Backup?'
        : 'Back Up Full App & Chat to Google Drive?',
      detail: driveFullBackup
        ? `Update "${driveFullBackup.name}" with all ${messState.members.length} members, ${messState.meals.length} meal logs, ${messState.expenses.length} bazar records, ${messState.deposits.length} deposits, and ${messages.length} chat messages?`
        : `Save a complete backup of ${houseName} (meals, bazar, deposits, bills & chat) to Google Drive so signing in with Gmail on any phone restores everything?`,
      confirmLabel: driveFullBackup ? 'Update Drive Backup' : 'Back Up to Drive',
    });
  };

  const handleRequestFullGmailBackup = () => {
    clearFeedback();
    if (!workspaceToken) {
      void handleConnectGoogle();
      return;
    }
    if (!targetAccountEmail) {
      setErrorMessage('No email address is linked to this account.');
      return;
    }
    setPendingConfirm({
      kind: 'full_gmail_send',
      targetEmail: targetAccountEmail,
      title: 'Email Full App & Chat Backup via Gmail?',
      detail: `Send the complete ${houseName} ledger summary and portable backup file (.json) including ${messages.length} chat messages to ${targetAccountEmail}?`,
      confirmLabel: 'Send to Gmail',
    });
  };

  const handleRequestFullDriveRestore = async () => {
    clearFeedback();
    if (!workspaceToken || !driveFullBackup) return;
    if (!isManager) {
      setErrorMessage('Only Managers or Super Admins can merge full app backups into an active mess.');
      return;
    }
    setBusyAction('full_drive_preview');
    try {
      const payload = await loadFullAppBackupFromDrive(workspaceToken, driveFullBackup.fileId);
      setPendingConfirm({
        kind: 'restore_full_payload',
        sourceLabel: 'Google Drive',
        payload,
        title: `Restore "${payload.houseName}" Full Backup?`,
        detail: `Merge ${payload.members.length} members, ${payload.meals.length} meal logs, ${payload.expenses.length} bazar entries, ${payload.deposits.length} deposits, and ${payload.chatMessages.length} chat messages from ${new Date(payload.exportedAt).toLocaleString('en-US')} into ${houseName}?`,
        confirmLabel: 'Restore Full Backup',
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('session expired')) {
        setWorkspaceToken(null);
      }
      setErrorMessage(err instanceof Error ? err.message : 'Unable to read Google Drive backup.');
    } finally {
      setBusyAction(null);
    }
  };

  // --- Chat-Only Drive & Gmail Backup ---
  const executeChatDriveBackup = async (token: string, existingFileId?: string) => {
    clearFeedback();
    setBusyAction('chat_drive_save');
    try {
      const saved = await saveChatBackupToDrive({
        accessToken: token,
        messId,
        houseName,
        inviteCode,
        accountEmail: connectedGoogleEmail ?? accountEmail,
        members,
        messages,
        existingFileId,
      });
      setDriveChatBackup(saved);
      markGoogleBackupCompleted(messId, accountEmail);
      setGoogleBackupDone(true);
      setStatusMessage(
        `Backed up ${messages.length} chat message${messages.length === 1 ? '' : 's'} to Google Drive (${saved.name}).`,
      );
    } catch (err) {
      if (err instanceof Error && err.message.includes('session expired')) {
        setWorkspaceToken(null);
      }
      setErrorMessage(err instanceof Error ? err.message : 'Google Drive chat backup failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestChatDriveBackup = async () => {
    clearFeedback();
    if (!workspaceToken) {
      await handleConnectGoogle();
      return;
    }
    if (messages.length === 0) {
      setErrorMessage('There are no chat messages to back up yet.');
      return;
    }

    if (driveChatBackup) {
      setPendingConfirm({
        kind: 'chat_drive_overwrite',
        existing: driveChatBackup,
        title: 'Overwrite Chat Drive Backup?',
        detail: `Update "${driveChatBackup.name}" in Google Drive with the latest ${messages.length} chat messages?`,
        confirmLabel: 'Overwrite Chat Backup',
      });
      return;
    }

    await executeChatDriveBackup(workspaceToken);
  };

  const handleRequestChatDriveRestore = async () => {
    clearFeedback();
    if (!workspaceToken || !driveChatBackup) return;
    setBusyAction('chat_drive_preview');
    try {
      const payload = await loadChatBackupFromDrive(workspaceToken, driveChatBackup.fileId);
      setPendingConfirm({
        kind: 'restore_chat_payload',
        sourceLabel: 'Google Drive',
        payload,
        title: 'Restore Chat from Google Drive?',
        detail: `Restore up to ${payload.messageCount} message${
          payload.messageCount === 1 ? '' : 's'
        } saved on ${new Date(payload.exportedAt).toLocaleString('en-US')} into ${houseName}? Existing messages will be kept without duplicates.`,
        confirmLabel: 'Restore Messages',
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('session expired')) {
        setWorkspaceToken(null);
      }
      setErrorMessage(err instanceof Error ? err.message : 'Unable to read Google Drive chat backup.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestChatGmailBackup = () => {
    clearFeedback();
    if (!workspaceToken) return;
    if (messages.length === 0) {
      setErrorMessage('There are no chat messages to email yet.');
      return;
    }
    if (!targetAccountEmail) {
      setErrorMessage('No email address is linked to this account.');
      return;
    }

    setPendingConfirm({
      kind: 'chat_gmail_send',
      targetEmail: targetAccountEmail,
      title: 'Email Chat Transcript via Gmail?',
      detail: `Send an email with the chat transcript and JSON backup (${messages.length} messages) to ${targetAccountEmail}?`,
      confirmLabel: 'Send Chat Email',
    });
  };

  // --- Portable JSON Download & Universal File Restore ---
  const handleDownloadFullJson = () => {
    clearFeedback();
    const payload = buildFullAppBackupPayload({
      state: messState,
      chatMessages: messages,
      accountEmail: targetAccountEmail || undefined,
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = getFullAppLocalFileName(messState.houseName, payload.exportedAt);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setStatusMessage('Saved full app & chat backup file (.json) to device.');
  };

  const handlePickBackupFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    clearFeedback();
    try {
      const text = await file.text();
      const parsedFull = parseFullAppBackupJson(text);
      if (parsedFull.valid && parsedFull.payload) {
        if (!isManager) {
          setErrorMessage(
            'Only Managers or Super Admins can restore full app backup files into an active mess.',
          );
          return;
        }
        setPendingConfirm({
          kind: 'restore_full_payload',
          sourceLabel: file.name,
          payload: parsedFull.payload,
          title: `Restore "${parsedFull.payload.houseName}" Full Backup?`,
          detail: `Merge ${parsedFull.payload.members.length} members, ${parsedFull.payload.meals.length} meal logs, ${parsedFull.payload.expenses.length} bazar entries, ${parsedFull.payload.deposits.length} deposits, and ${parsedFull.payload.chatMessages.length} chat messages from "${file.name}"?`,
          confirmLabel: 'Restore File Backup',
        });
        return;
      }

      const parsedChat = parseChatBackupJson(text);
      if (parsedChat.valid && parsedChat.payload) {
        setPendingConfirm({
          kind: 'restore_chat_payload',
          sourceLabel: file.name,
          payload: parsedChat.payload,
          title: 'Restore Chat Backup File?',
          detail: `Restore ${parsedChat.payload.messageCount} message${
            parsedChat.payload.messageCount === 1 ? '' : 's'
          } from "${file.name}" into ${houseName}? Existing messages remain untouched.`,
          confirmLabel: 'Restore Messages',
        });
        return;
      }

      setErrorMessage(
        parsedFull.error ?? parsedChat.error ?? 'Selected file is not a valid MessLedger backup.',
      );
    } catch {
      setErrorMessage('Unable to read the selected backup file.');
    }
  };

  const handleToggleAutoBackup = async () => {
    clearFeedback();
    if (autoLocalBackup && !canTurnOffAutoBackup) {
      setAutoLocalBackup(true);
      setAutoLocalBackupEnabled(true, {
        messId,
        accountEmail,
        isGoogleSignedIn: Boolean(workspaceToken),
      });
      onAutoBackupChange?.(true);
      setErrorMessage(
        'Phone internal storage backup stays ON until you sign in with Google or create a Google backup.',
      );
      return;
    }

    const next = !autoLocalBackup;
    const effective = setAutoLocalBackupEnabled(next, {
      messId,
      accountEmail,
      isGoogleSignedIn: Boolean(workspaceToken),
    });
    setAutoLocalBackup(effective);
    onAutoBackupChange?.(effective);
    if (effective && messages.length > 0) {
      try {
        const saved = await saveBackupToPhoneVault({
          messId,
          houseName,
          inviteCode,
          accountEmail,
          members,
          messages,
        });
        setLocalVault(saved);
        setStatusMessage('Auto-backup enabled on this phone.');
      } catch {
        // Ignore silent seed error
      }
    }
  };

  const handleConfirmPendingAction = async () => {
    if (!pendingConfirm) return;
    const action = pendingConfirm;
    setPendingConfirm(null);
    clearFeedback();

    if (action.kind === 'full_drive_save') {
      if (!workspaceToken) {
        setErrorMessage('Google session expired. Please reconnect your Google account.');
        return;
      }
      setBusyAction('full_drive_save');
      try {
        const saved = await saveFullAppBackupToDrive({
          accessToken: workspaceToken,
          state: messState,
          chatMessages: messages,
          accountEmail: targetAccountEmail || undefined,
          existingFileId: action.existing?.fileId,
        });
        setDriveFullBackup(saved);
        markGoogleBackupCompleted(messId, accountEmail);
        setGoogleBackupDone(true);
        setStatusMessage(`Full app & chat backup saved to Google Drive (${saved.name}).`);
      } catch (err) {
        if (err instanceof Error && err.message.includes('session expired')) {
          setWorkspaceToken(null);
        }
        setErrorMessage(err instanceof Error ? err.message : 'Google Drive backup failed.');
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (action.kind === 'full_gmail_send') {
      if (!workspaceToken) {
        setErrorMessage('Google session expired. Please reconnect your Google account.');
        return;
      }
      setBusyAction('full_gmail_send');
      try {
        await sendFullAppBackupToGmail({
          accessToken: workspaceToken,
          toEmail: action.targetEmail,
          state: messState,
          chatMessages: messages,
        });
        markGoogleBackupCompleted(messId, accountEmail);
        setGoogleBackupDone(true);
        setStatusMessage(`Full app & chat backup emailed to ${action.targetEmail}.`);
      } catch (err) {
        if (err instanceof Error && err.message.includes('session expired')) {
          setWorkspaceToken(null);
        }
        setErrorMessage(err instanceof Error ? err.message : 'Unable to send Gmail backup.');
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (action.kind === 'restore_full_payload') {
      setBusyAction('restore_full_payload');
      try {
        const summary = await onMergeFullAppBackup(action.payload);
        setStatusMessage(summary);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to restore full app backup.');
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (action.kind === 'chat_drive_overwrite') {
      if (!workspaceToken) {
        setErrorMessage('Google session expired. Please reconnect your Google account.');
        return;
      }
      await executeChatDriveBackup(workspaceToken, action.existing.fileId);
      return;
    }

    if (action.kind === 'chat_gmail_send') {
      if (!workspaceToken) {
        setErrorMessage('Google session expired. Please reconnect your Google account.');
        return;
      }
      setBusyAction('chat_gmail_send');
      try {
        await sendChatBackupToGmail({
          accessToken: workspaceToken,
          toEmail: action.targetEmail,
          messId,
          houseName,
          inviteCode,
          members,
          messages,
        });
        markGoogleBackupCompleted(messId, accountEmail);
        setGoogleBackupDone(true);
        setStatusMessage(`Chat backup email sent to ${action.targetEmail}.`);
      } catch (err) {
        if (err instanceof Error && err.message.includes('session expired')) {
          setWorkspaceToken(null);
        }
        setErrorMessage(err instanceof Error ? err.message : 'Unable to send Gmail backup.');
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (action.kind === 'restore_chat_payload') {
      setBusyAction('restore_messages');
      try {
        const result = await onRestoreMessages(action.payload.messages);
        setStatusMessage(
          `Restored ${result.restoredCount} message${result.restoredCount === 1 ? '' : 's'} from ${
            action.sourceLabel
          }${result.skippedCount > 0 ? ` (${result.skippedCount} already present)` : ''}.`,
        );
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to restore chat backup.');
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (action.kind === 'clear_local_vault') {
      setBusyAction('clear_local_vault');
      try {
        await clearBackupFromPhoneVault(messId);
        setLocalVault(null);
        setStatusMessage('Cleared local device backup from this phone.');
      } finally {
        setBusyAction(null);
      }
    }
  };

  const emailMismatch =
    Boolean(accountEmail && connectedGoogleEmail) &&
    accountEmail!.trim().toLowerCase() !== connectedGoogleEmail!.trim().toLowerCase();

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyAction) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="chat-backup-modal-title"
        data-testid="chat-backup-modal"
        className="w-full sm:max-w-md glass-level-2 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] max-h-[88dvh] overflow-y-auto space-y-4"
      >
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto -mt-1 sm:hidden" />

        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 id="chat-backup-modal-title" className="font-display text-lg font-semibold text-white">
              App &amp; Chat Backup
            </h2>
            <p className="text-xs text-slate-400 tabular-nums-strict">
              {messState.members.length} members · {messState.meals.length} meals ·{' '}
              {messState.expenses.length} bazars · {messages.length}{' '}
              {messages.length === 1 ? 'msg' : 'msgs'} · ~{formatBackupByteSize(estimatedBytes)}
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={onClose}
            aria-label="Close App and Chat Backup"
            className="w-9 h-9 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Inline Explicit Confirmation Dialog for Mutating / Destructive Actions */}
        {pendingConfirm && (
          <div
            role="alertdialog"
            aria-labelledby="backup-confirm-title"
            aria-describedby="backup-confirm-desc"
            data-testid="backup-confirm-dialog"
            className="rounded-2xl bg-[#0B1220] border border-emerald-400/40 p-4 space-y-3 shadow-lg"
          >
            <h3 id="backup-confirm-title" className="text-sm font-semibold text-white">
              {pendingConfirm.title}
            </h3>
            <p id="backup-confirm-desc" className="text-xs text-slate-300 leading-relaxed">
              {pendingConfirm.detail}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-medium bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="backup-confirm-proceed-btn"
                onClick={() => void handleConfirmPendingAction()}
                className={`min-h-[38px] px-4 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                  pendingConfirm.destructive
                    ? 'bg-rose-500/20 border border-rose-500/45 text-[#FB7185] hover:bg-rose-500/30'
                    : 'btn-primary-emerald'
                }`}
              >
                {pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            className="rounded-xl bg-emerald-500/12 border border-emerald-400/30 px-3.5 py-2.5 text-xs text-[#34D399] flex items-start gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{statusMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/12 border border-rose-500/30 px-3.5 py-2.5 text-xs text-[#FB7185]"
          >
            {errorMessage}
          </div>
        )}

        {/* Section 1: Account Email Cloud Backup (Full App & Chat via Google Drive & Gmail) */}
        <section
          aria-label="Account Email Cloud Backup"
          className="rounded-2xl bg-[#0D131F]/80 border border-white/[0.08] p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-[#34D399] shrink-0">
                <Cloud className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white">Account Email Cloud Backup</h3>
                <p className="text-[11px] text-slate-400 truncate">
                  {accountEmail
                    ? `Account: ${accountEmail}`
                    : 'Full app & chat sync via Drive & Gmail'}
                </p>
              </div>
            </div>

            {workspaceToken && (
              <button
                type="button"
                disabled={checkingDrive || Boolean(busyAction)}
                onClick={() => void refreshDriveStatus(workspaceToken)}
                aria-label="Refresh Google Drive backup status"
                className="w-8 h-8 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer shrink-0 disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${checkingDrive ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>

          {!workspaceToken ? (
            <div className="space-y-2.5">
              <p className="text-xs text-slate-300 leading-relaxed">
                Connect your Google account{accountEmail ? ` (${accountEmail})` : ''} to back up
                all mess data (meals, bazar, deposits, fixed bills &amp; chat) to Google Drive or
                email a copy to your Gmail inbox across any phone.
              </p>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void handleConnectGoogle()}
                data-testid="connect-google-backup-btn"
                className="w-full min-h-[44px] px-4 py-2 rounded-full bg-white text-[#1f1f1f] hover:bg-slate-100 text-sm font-medium inline-flex items-center justify-center gap-3 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                <span>
                  {busyAction === 'connect_google' ? 'Connecting Google...' : 'Sign in with Google'}
                </span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Connected Google:</span>
                  <span className="font-medium text-[#34D399] truncate">
                    {connectedGoogleEmail ?? 'Connected'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Full App Drive:</span>
                  <span className="text-slate-200 tabular-nums-strict truncate">
                    {checkingDrive
                      ? 'Checking...'
                      : driveFullBackup
                        ? `${new Date(driveFullBackup.modifiedTime).toLocaleDateString('en-US')} · ${formatBackupByteSize(
                            driveFullBackup.sizeBytes,
                          )}`
                        : 'Not saved yet'}
                  </span>
                </div>
                {driveChatBackup && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Chat Drive:</span>
                    <span className="text-slate-200 tabular-nums-strict truncate">
                      {new Date(driveChatBackup.modifiedTime).toLocaleDateString('en-US')} ·{' '}
                      {formatBackupByteSize(driveChatBackup.sizeBytes)}
                    </span>
                  </div>
                )}
              </div>

              {emailMismatch && (
                <p className="text-[11px] text-[#FBBF24] bg-amber-500/10 border border-amber-400/25 rounded-xl px-3 py-2">
                  Connected Google ({connectedGoogleEmail}) differs from your account email (
                  {accountEmail}). You can switch accounts below if needed.
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={handleRequestFullDriveBackup}
                  data-testid="drive-backup-btn"
                  className="min-h-[42px] px-3.5 py-2 rounded-full text-xs font-semibold btn-primary-emerald inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                  {busyAction === 'full_drive_save'
                    ? 'Backing up...'
                    : driveFullBackup
                      ? 'Update App & Chat'
                      : 'Back Up App & Chat'}
                </button>

                <button
                  type="button"
                  disabled={Boolean(busyAction) || !targetAccountEmail}
                  onClick={handleRequestFullGmailBackup}
                  data-testid="gmail-backup-btn"
                  className="min-h-[42px] px-3.5 py-2 rounded-full text-xs font-semibold bg-emerald-500/12 border border-emerald-400/30 text-[#34D399] hover:bg-emerald-500/20 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="truncate">
                    {busyAction === 'full_gmail_send' ? 'Sending...' : 'Email Full Backup'}
                  </span>
                </button>
              </div>

              {driveFullBackup && isManager && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleRequestFullDriveRestore()}
                  data-testid="drive-restore-btn"
                  className="w-full min-h-[40px] px-3.5 py-2 rounded-full text-xs font-semibold bg-white/[0.08] border border-white/[0.14] text-white hover:bg-white/[0.14] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#34D399]" aria-hidden="true" />
                  {busyAction === 'full_drive_preview'
                    ? 'Loading...'
                    : 'Restore App & Chat from Drive'}
                </button>
              )}

              <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    disabled={Boolean(busyAction) || messages.length === 0}
                    onClick={() => void handleRequestChatDriveBackup()}
                    className="min-h-[34px] px-2.5 py-1 rounded-full text-[11px] font-medium bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:text-white cursor-pointer disabled:opacity-40"
                  >
                    {busyAction === 'chat_drive_save' ? 'Saving...' : 'Chat Drive'}
                  </button>
                  {driveChatBackup && (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => void handleRequestChatDriveRestore()}
                      className="min-h-[34px] px-2.5 py-1 rounded-full text-[11px] font-medium bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:text-white cursor-pointer disabled:opacity-40"
                    >
                      {busyAction === 'chat_drive_preview' ? 'Reading...' : 'Restore Chat'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={Boolean(busyAction) || messages.length === 0 || !targetAccountEmail}
                    onClick={handleRequestChatGmailBackup}
                    className="min-h-[34px] px-2.5 py-1 rounded-full text-[11px] font-medium bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:text-white cursor-pointer disabled:opacity-40"
                  >
                    {busyAction === 'chat_gmail_send' ? 'Emailing...' : 'Email Chat'}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleConnectGoogle()}
                  className="min-h-[34px] px-3 py-1 rounded-full text-[11px] font-medium bg-white/[0.05] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer shrink-0"
                >
                  Switch
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Section 2: Phone Internal Storage Backup */}
        <section
          aria-label="Phone Internal Storage Backup"
          className="rounded-2xl bg-[#0D131F]/80 border border-white/[0.08] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-white/[0.06] border border-white/[0.12] flex items-center justify-center text-slate-200 shrink-0">
                <HardDrive className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white">Phone Internal Storage</h3>
                <p className="text-[11px] text-slate-400 truncate">
                  {canTurnOffAutoBackup
                    ? 'Auto device vault & offline file restore'
                    : 'Always ON until Google sign-in or backup'}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={autoLocalBackup}
              title={
                canTurnOffAutoBackup
                  ? 'Toggle automatic phone internal storage backup'
                  : 'Locked ON until you sign in with Google or create a Google backup'
              }
              onClick={() => void handleToggleAutoBackup()}
              data-testid="toggle-auto-phone-backup"
              className={`min-h-[28px] px-2.5 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wide border transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1 ${
                autoLocalBackup
                  ? 'bg-emerald-500/20 border-emerald-400/45 text-[#34D399]'
                  : 'bg-white/[0.05] border-white/[0.1] text-slate-400'
              }`}
            >
              {!canTurnOffAutoBackup && <Lock className="w-3 h-3" aria-hidden="true" />}
              <span>Auto: {autoLocalBackup ? 'ON' : 'OFF'}</span>
            </button>
          </div>

          <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2 text-xs flex items-center justify-between gap-2">
            <span className="text-slate-400">Saved on This Phone:</span>
            <span className="text-slate-200 tabular-nums-strict truncate">
              {localVault
                ? `${localVault.messageCount} msgs · ${formatBackupByteSize(
                    localVault.sizeBytes,
                  )} · ${new Date(localVault.savedAt).toLocaleDateString('en-US')}`
                : 'No local backup yet'}
            </span>
          </div>

          <input
            ref={restoreFileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handlePickBackupFile(e)}
            aria-label="Choose MessLedger full app or chat backup JSON file"
            className="sr-only"
          />

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={handleDownloadFullJson}
              data-testid="phone-export-full-json-btn"
              className="min-h-[38px] px-3 py-1.5 rounded-full text-[11px] font-semibold bg-white/[0.05] border border-white/[0.1] text-slate-200 hover:bg-white/[0.1] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <Download className="w-3.5 h-3.5 text-[#34D399]" aria-hidden="true" />
              Save Full (.json)
            </button>

            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => restoreFileInputRef.current?.click()}
              data-testid="phone-import-json-btn"
              className="min-h-[38px] px-3 py-1.5 rounded-full text-[11px] font-semibold bg-white/[0.05] border border-white/[0.1] text-slate-200 hover:bg-white/[0.1] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#34D399]" aria-hidden="true" />
              Restore from File
            </button>

            {localVault && (
              <>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    setPendingConfirm({
                      kind: 'restore_chat_payload',
                      sourceLabel: 'Phone Vault',
                      payload: localVault.payload,
                      title: 'Restore from Phone Vault?',
                      detail: `Restore ${localVault.messageCount} messages saved on this device into ${houseName}? Existing messages remain untouched.`,
                      confirmLabel: 'Restore',
                    })
                  }
                  className="min-h-[38px] px-3 py-1.5 rounded-full text-[11px] font-semibold bg-emerald-500/12 border border-emerald-400/30 text-[#34D399] hover:bg-emerald-500/20 inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  Restore
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    setPendingConfirm({
                      kind: 'clear_local_vault',
                      title: 'Clear Device Backup?',
                      detail: `Delete the locally cached chat backup (${localVault.messageCount} messages) stored on this phone?`,
                      confirmLabel: 'Delete Backup',
                      destructive: true,
                    })
                  }
                  aria-label="Clear local phone backup"
                  className="min-h-[38px] px-3 py-1.5 rounded-full text-[11px] font-medium bg-white/[0.04] border border-white/[0.08] text-slate-400 hover:text-[#FB7185] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  Clear
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
