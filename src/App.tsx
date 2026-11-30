import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Landmark,
  MessageCircle,
  ReceiptText,
  UserRound,
  UtensilsCrossed,
} from 'lucide-react';
import type {
  DayMealInputItem,
  Deposit,
  Expense,
  FixedBillInputItem,
  FixedBillPaymentMethod,
  MessState,
  MessSummaryItem,
  Role,
  UserAccount,
} from './types/mess';
import {
  calculateAllMemberSummaries,
  calculatePoolSummary,
  calculateSettlementTransfers,
  canManageMess,
} from './utils/messCalculations';
import { auth, FIREBASE_PROJECT_ID } from './lib/firebase';
import {
  addDeposit,
  addExpense,
  addFixedBillsBatch,
  addMember,
  approveExpense,
  createMessWorkspace,
  deleteExpense,
  deleteFixedBill,
  DomainError,
  joinMessByCode,
  listUserMessRefs,
  mergeFullAppBackupIntoMess,
  resolveExpenseDeleteRequest,
  restoreFullAppBackupWorkspace,
  saveDayMeals,
  setDayMealCompletion,
  setMemberFixedBillsPaid,
  subscribeMessState,
  syncAuthAccount,
  toggleMemberActive,
  updateMemberFixedBillsNote,
  updateMemberRole,
  updateMyAvatar,
  updateMyPhone,
  updateSelectedDate,
} from './lib/firestoreMessRepository';
import type { FullAppBackupPayload } from './utils/fullAppBackup';
import { isTokenProjectMismatch } from './utils/authToken';
import { AuthScreen } from './components/AuthScreen';
import { ChatView } from './components/ChatView';
import { ExpensesView } from './components/ExpensesView';
import { LedgerView } from './components/LedgerView';
import { ManageView } from './components/ManageView';
import { MealsView } from './components/MealsView';
import { MessLobbyScreen } from './components/MessLobbyScreen';
import {
  AddBillsAndDepositModal,
  AddExpenseModal,
  AddMemberModal,
  MemberStatementModal,
  RecordDayMealsModal,
} from './components/Modals';
import { useMessChat } from './hooks/useMessChat';

type NavTab = 'meals' | 'expenses' | 'ledger' | 'chat' | 'manage';

const ACTIVE_MESS_STORAGE_KEY = 'messledger_active_mess_id';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof UtensilsCrossed }> = [
  { id: 'meals', label: 'Meals', icon: UtensilsCrossed },
  { id: 'expenses', label: 'Bazar', icon: ReceiptText },
  { id: 'ledger', label: 'Ledger', icon: Landmark },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'manage', label: 'Profile', icon: UserRound },
];

function formatAppError(err: unknown, fallback: string): string {
  if (err instanceof DomainError) return err.message;
  if (err instanceof Error) {
    if (err.message.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(err.message) as { error?: string };
        if (parsed?.error) {
          if (
            parsed.error.includes('permission-denied') ||
            parsed.error.toLowerCase().includes('insufficient permissions')
          ) {
            return 'Permission denied for this workspace action. Please refresh or sign in again.';
          }
          return parsed.error;
        }
      } catch {
        // Ignore JSON parse fallback
      }
    }
    return err.message || fallback;
  }
  return fallback;
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);

  const [account, setAccount] = useState<UserAccount | null>(null);
  const [messList, setMessList] = useState<MessSummaryItem[]>([]);
  const [selectedMessId, setSelectedMessId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_MESS_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [state, setState] = useState<MessState | null>(null);
  const [loadingLobby, setLoadingLobby] = useState(false);
  const [loadingState, setLoadingState] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const pendingProfileRef = useRef<{ name: string; phone: string }>({ name: '', phone: '' });

  const [activeTab, setActiveTab] = useState<NavTab>('meals');
  const [showRecordDayMeals, setShowRecordDayMeals] = useState(false);
  const [savingMeals, setSavingMeals] = useState(false);
  const [showAddExpense, setShowAddExpense] = useState(false);
  const [showAddDeposit, setShowAddDeposit] = useState(false);
  const [level5ModalOpen, setLevel5ModalOpen] = useState(false);
  const [showAddMember, setShowAddMember] = useState(false);
  const [statementMemberId, setStatementMemberId] = useState<string | null>(null);
  const [isTouchKeyboardOpen, setIsTouchKeyboardOpen] = useState(false);

  const persistSelectedMessId = useCallback((messId: string | null) => {
    setSelectedMessId(messId);
    try {
      if (messId) {
        localStorage.setItem(ACTIVE_MESS_STORAGE_KEY, messId);
      } else {
        localStorage.removeItem(ACTIVE_MESS_STORAGE_KEY);
      }
    } catch {
      // Ignore storage failures
    }
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!active) return;

      if (user) {
        try {
          const token = await user.getIdToken();
          if (!active) return;
          if (isTokenProjectMismatch(token, FIREBASE_PROJECT_ID)) {
            setAuthNotice(
              'Your previous session belonged to an older project configuration. Please sign in again.',
            );
            await signOut(auth).catch(() => undefined);
            return;
          }
        } catch {
          // Proceed and handle verification downstream
        }
        setAuthNotice(null);
        setFirebaseUser(user);
        setAuthReady(true);
      } else {
        setFirebaseUser(null);
        setAuthReady(true);
        setAccount(null);
        setMessList([]);
        setState(null);
        setLoadError(null);
        setActionError(null);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const isTextEntryElement = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      if (el instanceof HTMLTextAreaElement) return true;
      if (el instanceof HTMLInputElement) {
        return !['checkbox', 'radio', 'file', 'button', 'submit', 'reset', 'range', 'color', 'hidden'].includes(
          el.type,
        );
      }
      return false;
    };

    let focusTimer: number | null = null;
    const syncKeyboardState = () => {
      const vv = window.visualViewport;
      const viewportShrunk = vv ? window.innerHeight - vv.height > 120 : false;
      const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
      const textFocused = isTextEntryElement(document.activeElement);
      setIsTouchKeyboardOpen(viewportShrunk || (isCoarsePointer && textFocused));
    };

    const handleFocusChange = () => {
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(syncKeyboardState, 60);
    };

    document.addEventListener('focusin', handleFocusChange);
    document.addEventListener('focusout', handleFocusChange);
    window.visualViewport?.addEventListener('resize', syncKeyboardState);

    return () => {
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      document.removeEventListener('focusin', handleFocusChange);
      document.removeEventListener('focusout', handleFocusChange);
      window.visualViewport?.removeEventListener('resize', syncKeyboardState);
    };
  }, []);

  const fetchLobby = useCallback(async () => {
    if (!firebaseUser) return;
    setLoadingLobby(true);
    setLoadError(null);
    try {
      const pending =
        pendingProfileRef.current.name || pendingProfileRef.current.phone
          ? { ...pendingProfileRef.current }
          : undefined;
      let syncedAccount: UserAccount;
      try {
        syncedAccount = await syncAuthAccount(firebaseUser, pending);
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message.toLowerCase() : '';
        if (msg.includes('permission-denied') || msg.includes('insufficient permissions')) {
          await firebaseUser.getIdToken(true).catch(() => undefined);
          syncedAccount = await syncAuthAccount(firebaseUser, pending);
        } else {
          throw firstErr;
        }
      }
      pendingProfileRef.current = { name: '', phone: '' };
      setAccount(syncedAccount);

      const refs = await listUserMessRefs(syncedAccount.uid);
      setMessList(refs);

      if (refs.length === 0) {
        persistSelectedMessId(null);
        setState(null);
        return;
      }

      const preferred =
        selectedMessId && refs.some((m) => m.id === selectedMessId)
          ? selectedMessId
          : refs[0].id;
      persistSelectedMessId(preferred);
    } catch (err) {
      setLoadError(formatAppError(err, 'Unable to load your messes.'));
    } finally {
      setLoadingLobby(false);
    }
  }, [firebaseUser, selectedMessId, persistSelectedMessId]);

  useEffect(() => {
    if (authReady && firebaseUser) {
      void fetchLobby();
    }
  }, [authReady, firebaseUser, fetchLobby]);

  useEffect(() => {
    if (!firebaseUser || !account || !selectedMessId) {
      return;
    }

    setLoadingState(true);
    setLoadError(null);

    const unsubscribe = subscribeMessState(
      selectedMessId,
      account,
      (nextState) => {
        setState(nextState);
        setLoadingState(false);
        setLoadError(null);
        const me = nextState.members.find((m) => m.id === nextState.activeMemberId);
        setMessList((prev) =>
          prev.map((m) =>
            m.id === selectedMessId
              ? {
                  ...m,
                  memberCount: nextState.members.length,
                  role: me?.role ?? m.role,
                  selectedDate: nextState.selectedDate,
                }
              : m,
          ),
        );
      },
      (err) => {
        setLoadError(formatAppError(err, 'Unable to load mess ledger.'));
        setLoadingState(false);
      },
    );

    return () => {
      unsubscribe();
    };
  }, [firebaseUser, account, selectedMessId]);

  const activeMember = useMemo(() => {
    if (!state || state.members.length === 0) return undefined;
    return state.members.find((m) => m.id === state.activeMemberId) ?? state.members[0];
  }, [state]);

  const poolSummary = useMemo(
    () =>
      state
        ? calculatePoolSummary(state)
        : {
            totalApprovedExpenses: 0,
            totalPendingExpenses: 0,
            poolPaidApprovedExpenses: 0,
            personalReimbursements: 0,
            totalPoolDeposits: 0,
            totalFixedBills: 0,
            cashInHand: 0,
            totalMeals: 0,
            mealRate: 0,
          },
    [state],
  );

  const memberSummaries = useMemo(
    () => (state ? calculateAllMemberSummaries(state, poolSummary) : []),
    [state, poolSummary],
  );

  const transfers = useMemo(
    () => calculateSettlementTransfers(memberSummaries),
    [memberSummaries],
  );

  const chat = useMessChat(
    state?.messId,
    firebaseUser?.uid,
    activeMember,
    state?.members,
    activeTab === 'chat',
  );

  const handleCreateMess = async (input: { houseName: string; room?: string }) => {
    if (!account) throw new Error('Sign in required.');
    try {
      const created = await createMessWorkspace(account, input);
      setMessList([created.mess]);
      persistSelectedMessId(created.mess.id);
      setState(created.state);
      setActiveTab('manage');
    } catch (err) {
      throw new Error(formatAppError(err, 'Unable to create mess.'));
    }
  };

  const handleJoinMess = async (input: { inviteCode: string; room?: string }) => {
    if (!account) throw new Error('Sign in required.');
    try {
      const joined = await joinMessByCode(account, input);
      setMessList([joined.mess]);
      persistSelectedMessId(joined.mess.id);
      setState(joined.state);
      setActiveTab('meals');
    } catch (err) {
      throw new Error(formatAppError(err, 'Unable to join mess.'));
    }
  };

  const handleRestoreFullAppBackupFromLobby = async (payload: FullAppBackupPayload) => {
    if (!account) throw new Error('Sign in required.');
    try {
      const restored = await restoreFullAppBackupWorkspace(account, payload);
      setMessList([restored.mess]);
      persistSelectedMessId(restored.mess.id);
      setState(restored.state);
      setActiveTab('ledger');
    } catch (err) {
      throw new Error(formatAppError(err, 'Unable to restore full app backup.'));
    }
  };

  const handleMergeFullAppBackup = async (payload: FullAppBackupPayload): Promise<string> => {
    if (!selectedMessId || !firebaseUser || !activeMember || !state) {
      throw new Error('Open a mess workspace first.');
    }
    try {
      return await mergeFullAppBackupIntoMess({
        messId: selectedMessId,
        actorUid: firebaseUser.uid,
        actor: activeMember,
        currentState: state,
        currentMessages: chat.messages,
        payload,
      });
    } catch (err) {
      throw new Error(formatAppError(err, 'Unable to merge backup into this mess.'));
    }
  };

  const handleSelectDate = async (date: string) => {
    if (!state || !selectedMessId) return;
    const previousDate = state.selectedDate;
    setActionError(null);
    setState((prev) => (prev ? { ...prev, selectedDate: date } : prev));
    try {
      await updateSelectedDate(selectedMessId, date);
    } catch (err) {
      setState((prev) => (prev ? { ...prev, selectedDate: previousDate } : prev));
      setActionError(formatAppError(err, 'Failed to update date.'));
    }
  };

  const handleSaveDayMeals = async (input: {
    date: string;
    entries: DayMealInputItem[];
    markComplete?: boolean;
  }) => {
    if (!selectedMessId || !firebaseUser || !activeMember) return;
    setActionError(null);
    setSavingMeals(true);
    try {
      await saveDayMeals(selectedMessId, firebaseUser.uid, activeMember, input);
    } catch (err) {
      const message = formatAppError(err, 'Failed to save daily meals.');
      setActionError(message);
      throw new Error(message);
    } finally {
      setSavingMeals(false);
    }
  };

  const handleToggleDayComplete = async (date: string, completed: boolean) => {
    if (!selectedMessId || !firebaseUser || !activeMember) return;
    setActionError(null);
    setSavingMeals(true);
    try {
      await setDayMealCompletion(selectedMessId, firebaseUser.uid, activeMember, date, completed);
    } catch (err) {
      setActionError(formatAppError(err, 'Failed to update day completion.'));
    } finally {
      setSavingMeals(false);
    }
  };

  const handleAddExpense = async (input: Omit<Expense, 'id' | 'status'>) => {
    if (!selectedMessId || !firebaseUser || !activeMember) return;
    setActionError(null);
    try {
      await addExpense(selectedMessId, firebaseUser.uid, activeMember, input);
    } catch (err) {
      const msg = formatAppError(err, 'Failed to save bazar expense.');
      setActionError(msg);
      throw new Error(msg);
    }
  };

  const handleApproveExpense = async (expenseId: string) => {
    if (!selectedMessId || !activeMember) return;
    setActionError(null);
    try {
      await approveExpense(selectedMessId, activeMember, expenseId);
    } catch (err) {
      setActionError(formatAppError(err, 'Failed to approve expense.'));
    }
  };

  const handleDeleteExpense = async (expenseId: string) => {
    if (!selectedMessId || !activeMember || !state) return;
    const target = state.expenses.find((e) => e.id === expenseId);
    if (!target) return;
    setActionError(null);
    try {
      await deleteExpense(selectedMessId, activeMember, target);
    } catch (err) {
      setActionError(formatAppError(err, 'Failed to delete expense.'));
    }
  };

  const handleResolveExpenseDelete = async (expenseId: string, approve: boolean) => {
    if (!selectedMessId || !activeMember || !state) return;
    const target = state.expenses.find((e) => e.id === expenseId);
    if (!target) return;
    setActionError(null);
    try {
      await resolveExpenseDeleteRequest(selectedMessId, activeMember, target, approve);
    } catch (err) {
      setActionError(formatAppError(err, 'Failed to process delete permission.'));
    }
  };

  const handleAddDeposit = async (input: Omit<Deposit, 'id'>) => {
    if (!selectedMessId || !firebaseUser || !activeMember) return;
    setActionError(null);
    try {
      await addDeposit(selectedMessId, firebaseUser.uid, activeMember, input);
    } catch (err) {
      setActionError(formatAppError(err, 'Failed to record deposit.'));
    }
  };

  const handleAddFixedBills = async (input: {
    date: string;
    entries: FixedBillInputItem[];
    note?: string;
  }) => {
    if (!selectedMessId || !firebaseUser || !activeMember) return;
    setActionError(null);
    try {
      await addFixedBillsBatch(selectedMessId, firebaseUser.uid, activeMember, input);
    } catch (err) {
      const msg = formatAppError(err, 'Failed to save mess bills.');
      setActionError(msg);
      throw new Error(msg);
    }
  };

  const handleSetMemberFixedBillsPaid = async (input: {
    billIds: string[];
    paid: boolean;
    paymentMethod: FixedBillPaymentMethod;
    paidDate: string;
  }) => {
    if (!selectedMessId || !firebaseUser || !activeMember) return;
    setActionError(null);
    try {
      await setMemberFixedBillsPaid(selectedMessId, firebaseUser.uid, activeMember, input);
    } catch (err) {
      const msg = formatAppError(err, 'Failed to update bill payment status.');
      setActionError(msg);
      throw new Error(msg);
    }
  };

  const handleSaveMemberFixedBillsNote = async (input: {
    billIds: string[];
    note: string;
  }) => {
    if (!selectedMessId || !activeMember) return;
    setActionError(null);
    try {
      await updateMemberFixedBillsNote(selectedMessId, activeMember, input);
    } catch (err) {
      const msg = formatAppError(err, 'Failed to save bill comment.');
      setActionError(msg);
      throw new Error(msg);
    }
  };

  const handleDeleteFixedBill = async (billId: string) => {
    if (!selectedMessId || !activeMember) return;
    setActionError(null);
    try {
      await deleteFixedBill(selectedMessId, activeMember, billId);
    } catch (err) {
      setActionError(formatAppError(err, 'Failed to remove bill charge.'));
    }
  };

  const handleAddMember = async (input: {
    name: string;
    room: string;
    email?: string;
    phone?: string;
    role: Role;
  }) => {
    if (!selectedMessId || !firebaseUser || !activeMember) return;
    setActionError(null);
    try {
      await addMember(selectedMessId, firebaseUser.uid, activeMember, input);
    } catch (err) {
      setActionError(formatAppError(err, 'Failed to add housemate.'));
    }
  };

  const handleUpdateMyPhone = async (phone: string) => {
    if (!firebaseUser) return;
    setActionError(null);
    try {
      const updated = await updateMyPhone(firebaseUser.uid, phone);
      setAccount((prev) => (prev ? { ...prev, phone: updated.phone } : prev));
      setState((prev) =>
        prev
          ? {
              ...prev,
              members: prev.members.map((m) =>
                m.id === prev.activeMemberId ? { ...m, phone: updated.phone } : m,
              ),
            }
          : prev,
      );
    } catch (err) {
      const msg = formatAppError(err, 'Failed to save phone number.');
      setActionError(msg);
      throw new Error(msg);
    }
  };

  const handleUpdateMyAvatar = async (avatarUrl: string | null) => {
    if (!firebaseUser) return;
    setActionError(null);
    try {
      const updated = await updateMyAvatar(
        firebaseUser.uid,
        selectedMessId ?? undefined,
        activeMember?.id,
        avatarUrl,
      );
      setAccount((prev) => (prev ? { ...prev, avatarUrl: updated.avatarUrl } : prev));
    } catch (err) {
      const msg = formatAppError(err, 'Failed to save profile picture.');
      setActionError(msg);
      throw new Error(msg);
    }
  };

  const handleChangeMemberRole = async (memberId: string, role: Role) => {
    if (!selectedMessId || !firebaseUser || !activeMember || !state) return;
    setActionError(null);
    try {
      await updateMemberRole(
        selectedMessId,
        firebaseUser.uid,
        activeMember,
        state.members,
        memberId,
        role,
      );
    } catch (err) {
      setActionError(formatAppError(err, 'Failed to update role.'));
    }
  };

  const handleToggleMemberActive = async (memberId: string) => {
    if (!selectedMessId || !activeMember || !state) return;
    setActionError(null);
    try {
      await toggleMemberActive(selectedMessId, activeMember, state.members, memberId);
    } catch (err) {
      setActionError(formatAppError(err, 'Failed to update status.'));
    }
  };

  const handleSignOut = async () => {
    persistSelectedMessId(null);
    await signOut(auth);
  };

  if (!authReady) {
    return (
      <div className="obsidian-canvas min-h-screen text-[#dfe2ef] flex items-center justify-center p-4">
        <div className="glass-level-1 rounded-2xl px-6 py-4 text-sm text-slate-300">
          Loading MessLedger...
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <AuthScreen
        initialNotice={authNotice}
        onClearNotice={() => setAuthNotice(null)}
        onPendingProfile={(profile) => {
          pendingProfileRef.current = profile;
        }}
      />
    );
  }

  if ((loadingLobby || loadingState) && !state && !account) {
    return (
      <div className="obsidian-canvas min-h-screen text-[#dfe2ef] flex items-center justify-center p-4">
        <div className="glass-level-1 rounded-2xl px-6 py-5 text-sm text-slate-300">
          Loading MessLedger...
        </div>
      </div>
    );
  }

  if (loadError && !state && !account) {
    return (
      <div className="obsidian-canvas min-h-screen text-[#dfe2ef] flex items-center justify-center p-4">
        <div className="w-full max-w-md glass-level-2 rounded-3xl p-6 space-y-4 text-center">
          <h1 className="font-display text-lg font-semibold text-white">
            Unable to open MessLedger
          </h1>
          <p className="text-xs text-[#FB7185]">{loadError}</p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void fetchLobby()}
              className="min-h-[40px] px-4 py-2 rounded-full text-xs font-semibold btn-primary-emerald cursor-pointer"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="min-h-[40px] px-4 py-2 rounded-full text-xs font-semibold bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (account && messList.length === 0) {
    return (
      <MessLobbyScreen
        user={account}
        loading={loadingLobby}
        onJoinMess={handleJoinMess}
        onCreateMess={handleCreateMess}
        onRestoreFullAppBackup={handleRestoreFullAppBackupFromLobby}
        onRefresh={() => void fetchLobby()}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  if (loadingState && !state) {
    return (
      <div className="obsidian-canvas min-h-screen text-[#dfe2ef] flex items-center justify-center p-4">
        <div className="glass-level-1 rounded-2xl px-6 py-5 text-sm text-slate-300">
          Loading house ledger...
        </div>
      </div>
    );
  }

  if (loadError || !state || !activeMember) {
    return (
      <div className="obsidian-canvas min-h-screen text-[#dfe2ef] flex items-center justify-center p-4">
        <div className="w-full max-w-md glass-level-2 rounded-3xl p-6 space-y-4 text-center">
          <h1 className="font-display text-lg font-semibold text-white">
            Unable to open house ledger
          </h1>
          <p className="text-xs text-[#FB7185]">{loadError ?? 'Session unavailable.'}</p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void fetchLobby()}
              className="min-h-[40px] px-4 py-2 rounded-full text-xs font-semibold btn-primary-emerald cursor-pointer"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="min-h-[40px] px-4 py-2 rounded-full text-xs font-semibold bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-white cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const statementSummary = statementMemberId
    ? memberSummaries.find((s) => s.member.id === statementMemberId) ?? null
    : null;

  const isManager = canManageMess(activeMember.role);

  return (
    <div className="obsidian-canvas min-h-dvh w-full text-[#dfe2ef] overflow-x-clip">
      <div
        className={`w-full max-w-[448px] mx-auto px-3.5 sm:px-4 pt-4 ${
          isTouchKeyboardOpen ? 'pb-4' : 'pb-[calc(5.75rem+env(safe-area-inset-bottom))]'
        }`}
      >
        {actionError && (
          <div
            role="alert"
            className="mb-4 rounded-2xl bg-rose-500/15 border border-rose-500/30 px-4 py-2.5 text-xs text-[#FB7185] flex items-center justify-between gap-3"
          >
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-xs font-semibold underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        <main>
          {activeTab === 'meals' && (
            <MealsView
              selectedDate={state.selectedDate}
              onSelectDate={(date) => void handleSelectDate(date)}
              completedDates={state.completedDates ?? []}
              members={state.members}
              activeMember={activeMember}
              meals={state.meals}
              summaries={memberSummaries}
              mealRate={poolSummary.mealRate}
              currency={state.currency}
              savingMeals={savingMeals}
              onOpenRecordDayMeals={() => setShowRecordDayMeals(true)}
              onSaveDayMeals={handleSaveDayMeals}
              onToggleDayComplete={handleToggleDayComplete}
            />
          )}

          {activeTab === 'expenses' && (
            <ExpensesView
              expenses={state.expenses}
              members={state.members}
              activeMember={activeMember}
              poolSummary={poolSummary}
              currency={state.currency}
              defaultDate={state.selectedDate}
              onOpenAddExpense={() => setShowAddExpense(true)}
              onAddDailyBazar={handleAddExpense}
              onApproveExpense={(id) => void handleApproveExpense(id)}
              onDeleteExpense={(id) => void handleDeleteExpense(id)}
              onResolveDeleteRequest={(id, approve) => void handleResolveExpenseDelete(id, approve)}
            />
          )}

          {activeTab === 'ledger' && (
            <LedgerView
              houseName={state.houseName}
              monthLabel={state.monthLabel}
              inviteCode={state.inviteCode}
              expenses={state.expenses}
              fixedBills={state.fixedBills ?? []}
              summaries={memberSummaries}
              poolSummary={poolSummary}
              transfers={transfers}
              activeMember={activeMember}
              currency={state.currency}
              defaultDate={state.selectedDate}
              onOpenAddBills={() => {
                setLevel5ModalOpen(false);
                setShowAddDeposit(true);
              }}
              onToggleMemberBillsPaid={handleSetMemberFixedBillsPaid}
              onSaveMemberBillNote={handleSaveMemberFixedBillsNote}
              onSelectMemberStatement={(id) => setStatementMemberId(id)}
            />
          )}

          {activeTab === 'chat' && (
            <ChatView
              messId={state.messId ?? selectedMessId ?? 'default'}
              messState={state}
              houseName={state.houseName}
              inviteCode={state.inviteCode}
              accountEmail={account?.email ?? firebaseUser?.email ?? undefined}
              members={state.members}
              activeMember={activeMember}
              messages={chat.messages}
              onlineMemberIds={chat.onlineMemberIds}
              typingMembers={chat.typingMembers}
              loading={chat.loadingChat}
              error={chat.chatError}
              onSendMessage={chat.sendMessage}
              onDeleteMessage={chat.deleteMessage}
              onRestoreMessages={chat.restoreBackupMessages}
              onMergeFullAppBackup={handleMergeFullAppBackup}
              onTypingChange={chat.sendTyping}
            />
          )}

          {activeTab === 'manage' && (
            <ManageView
              inviteCode={state.inviteCode}
              houseName={state.houseName}
              monthLabel={state.monthLabel}
              currency={state.currency}
              activeMember={activeMember}
              summaries={memberSummaries}
              transfers={transfers}
              onUpdateMyPhone={handleUpdateMyPhone}
              onUpdateMyAvatar={handleUpdateMyAvatar}
              onOpenLevel5={() => {
                setLevel5ModalOpen(true);
                setShowAddDeposit(true);
              }}
              onSignOut={() => void handleSignOut()}
            />
          )}
        </main>
      </div>

      <div
        className={`fixed bottom-0 left-0 right-0 z-40 pointer-events-none bg-gradient-to-t from-[#090D16] via-[#090D16]/85 to-transparent pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] px-3 sm:px-4 transition-all duration-150 ${
          isTouchKeyboardOpen ? 'translate-y-full opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        <nav
          aria-label="Bottom navigation"
          className="pointer-events-auto max-w-[420px] mx-auto glass-level-2 rounded-full px-1.5 py-1.5 grid grid-cols-5 items-center gap-0.5"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const showUnreadBadge = item.id === 'chat' && chat.unreadCount > 0;
            const tabLabel =
              item.id === 'ledger' ? state.houseName.trim() || 'Mess' : item.label;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  if (item.id === 'chat') chat.clearUnread();
                }}
                aria-current={active ? 'page' : undefined}
                aria-label={item.id === 'ledger' ? `${tabLabel} overview` : item.label}
                data-testid={`nav-tab-${item.id}`}
                className={`relative min-h-[44px] min-w-0 px-1 rounded-full flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
                  active
                    ? 'bg-emerald-500/18 text-[#34D399] border border-emerald-400/30'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <span className="relative inline-flex">
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  {showUnreadBadge && (
                    <span
                      aria-label={`${chat.unreadCount} unread messages`}
                      className="absolute -top-1.5 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-[#34D399] text-[#090D16] text-[9px] font-bold flex items-center justify-center leading-none"
                    >
                      {chat.unreadCount > 9 ? '9+' : chat.unreadCount}
                    </span>
                  )}
                </span>
                <span className="w-full text-center text-[10px] font-semibold tracking-wide leading-none truncate">
                  {tabLabel}
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      {showRecordDayMeals && isManager && (
        <RecordDayMealsModal
          date={state.selectedDate}
          members={state.members}
          meals={state.meals}
          onClose={() => setShowRecordDayMeals(false)}
          onSubmit={handleSaveDayMeals}
        />
      )}

      {showAddExpense && (
        <AddExpenseModal
          members={state.members}
          activeMember={activeMember}
          defaultDate={state.selectedDate}
          onClose={() => setShowAddExpense(false)}
          onSubmit={(input) => {
            void handleAddExpense(input).catch(() => undefined);
          }}
        />
      )}

      {showAddDeposit && isManager && (
        <AddBillsAndDepositModal
          houseName={state.houseName}
          includeHousemates={level5ModalOpen}
          members={state.members}
          meals={state.meals}
          fixedBills={state.fixedBills ?? []}
          activeMemberId={activeMember.id}
          activeMemberRole={activeMember.role}
          defaultDate={state.selectedDate}
          currency={state.currency}
          initialTab="bills"
          onClose={() => {
            setShowAddDeposit(false);
            setLevel5ModalOpen(false);
          }}
          onSubmitFixedBills={handleAddFixedBills}
          onSetMemberFixedBillsPaid={handleSetMemberFixedBillsPaid}
          onSubmitDeposit={(input) => void handleAddDeposit(input)}
          onChangeMemberRole={(id, role) => void handleChangeMemberRole(id, role)}
          onToggleMemberActive={(id) => void handleToggleMemberActive(id)}
          onOpenAddMember={() => setShowAddMember(true)}
        />
      )}

      {showAddMember && (
        <AddMemberModal
          canAssignRole={activeMember.role === 'super_admin'}
          onClose={() => setShowAddMember(false)}
          onSubmit={(input) => void handleAddMember(input)}
        />
      )}

      {statementSummary && (
        <MemberStatementModal
          summary={statementSummary}
          deposits={state.deposits}
          personalExpenses={state.expenses}
          fixedBills={state.fixedBills ?? []}
          canManage={activeMember.role === 'super_admin'}
          currency={state.currency}
          mealRate={poolSummary.mealRate}
          onDeleteFixedBill={(id) => void handleDeleteFixedBill(id)}
          onClose={() => setStatementMemberId(null)}
        />
      )}
    </div>
  );
}
