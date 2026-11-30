import { type User } from 'firebase/auth';
import {
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  ChatMessage,
  CurrencyCode,
  DailyMealEntry,
  DayMealInputItem,
  Deposit,
  DepositMethod,
  Expense,
  ExpenseCategory,
  FixedBill,
  FixedBillInputItem,
  FixedBillPaymentMethod,
  FixedBillType,
  Member,
  MessState,
  MessSummaryItem,
  PaymentSource,
  Role,
  UserAccount,
} from '../types/mess';
import { buildMessageDedupeKey } from '../utils/chatBackup';
import type { FullAppBackupPayload } from '../utils/fullAppBackup';
import {
  canChangeMemberRole,
  canDeleteChatMessage,
  canManageMess,
  generateMessInviteCode,
  getCurrentMonthLabel,
  getTodayIsoDate,
  isBazarPhotoWithinRetention,
  normalizeMessInviteCode,
  normalizePhoneNumber,
  validateAvatarUrl,
  validateChatMessageInput,
  validateCreateMessInput,
  validateDayMealsInput,
  validateDepositInput,
  validateExpenseInput,
  validateJoinMessInput,
  validateMemberInput,
} from '../utils/messCalculations';
import { db, handleFirestoreError, OperationType } from './firebase';

export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomainError';
  }
}

function clampString(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

function normalizeRole(raw: unknown): Role {
  return raw === 'super_admin' || raw === 'manager' ? raw : 'member';
}

function generateMessId(): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `mess_${raw}`;
}

async function computeClaimHash(prefix: 'email' | 'phone', normalizedValue: string): Promise<string> {
  const text = `${prefix}:${normalizedValue.trim().toLowerCase()}`;
  const data = new TextEncoder().encode(text);
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function seqFromDocId(id: string): number {
  const match = id.match(/_(\d+)$/);
  return match ? Number(match[1]) : 0;
}

function cleanOptionalString(val: string | null | undefined, maxLen: number): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

interface MessDocData {
  inviteCode: string;
  houseName: string;
  monthLabel: string;
  currency: CurrencyCode;
  selectedDate: string;
  createdByUid: string;
  authorizedUids: string[];
  memberSeq: number;
  mealSeq: number;
  completedDateSeq: number;
  expenseSeq: number;
  depositSeq: number;
  fixedBillSeq?: number;
  chatSeq: number;
}

function mapMemberDoc(id: string, data: Record<string, unknown>): Member {
  return {
    id,
    uid: typeof data.uid === 'string' && data.uid ? data.uid : undefined,
    name: typeof data.name === 'string' ? data.name : 'Housemate',
    room: typeof data.room === 'string' ? data.room : 'Room',
    role: normalizeRole(data.role),
    avatarUrl: typeof data.avatarUrl === 'string' && data.avatarUrl ? data.avatarUrl : undefined,
    active: data.active !== false,
  };
}

function mapMealDoc(data: Record<string, unknown>): DailyMealEntry {
  return {
    date: String(data.date ?? ''),
    memberId: String(data.memberId ?? ''),
    breakfast: Number(data.breakfast ?? 0),
    lunch: Number(data.lunch ?? 0),
    dinner: Number(data.dinner ?? 0),
    guests: Number(data.guests ?? 0),
  };
}

function mapExpenseDoc(id: string, data: Record<string, unknown>): Expense {
  return {
    id,
    date: String(data.date ?? ''),
    description: String(data.description ?? ''),
    amount: Number(data.amount ?? 0),
    category: (
      data.category === 'protein' || data.category === 'pantry' || data.category === 'utilities'
        ? data.category
        : 'produce'
    ) as ExpenseCategory,
    paidByMemberId: String(data.paidByMemberId ?? ''),
    source: (data.source === 'pool' ? 'pool' : 'personal') as PaymentSource,
    status: data.status === 'approved' ? 'approved' : 'pending',
    receiptUrl:
      typeof data.receiptUrl === 'string' && data.receiptUrl ? data.receiptUrl : undefined,
    deleteRequested: Boolean(data.deleteRequested),
  };
}

function mapDepositDoc(id: string, data: Record<string, unknown>): Deposit {
  return {
    id,
    date: String(data.date ?? ''),
    memberId: String(data.memberId ?? ''),
    amount: Number(data.amount ?? 0),
    method: (
      data.method === 'bank' || data.method === 'wallet' ? data.method : 'cash'
    ) as DepositMethod,
    note: typeof data.note === 'string' && data.note ? data.note : undefined,
  };
}

function mapFixedBillDoc(id: string, data: Record<string, unknown>): FixedBill {
  const billType: FixedBillType =
    data.billType === 'service_charge' || data.billType === 'khala_bill'
      ? data.billType
      : 'seat_rent';
  const paid = Boolean(data.paid);
  const paymentMethod: FixedBillPaymentMethod | undefined =
    paid && (data.paymentMethod === 'cash' || data.paymentMethod === 'online')
      ? data.paymentMethod
      : paid
        ? 'cash'
        : undefined;
  const paidDate =
    paid && typeof data.paidDate === 'string' && data.paidDate ? data.paidDate : undefined;
  return {
    id,
    date: String(data.date ?? ''),
    memberId: String(data.memberId ?? ''),
    billType,
    amount: Number(data.amount ?? 0),
    note: typeof data.note === 'string' && data.note ? data.note : undefined,
    ...(paid ? { paid: true, paymentMethod, paidDate } : {}),
  };
}

function mapChatDoc(id: string, data: Record<string, unknown>): ChatMessage {
  return {
    id,
    messId: String(data.messId ?? ''),
    senderMemberId: String(data.senderMemberId ?? ''),
    body: String(data.body ?? ''),
    imageUrl: typeof data.imageUrl === 'string' && data.imageUrl ? data.imageUrl : undefined,
    replyToMessageId:
      typeof data.replyToMessageId === 'string' && data.replyToMessageId
        ? data.replyToMessageId
        : undefined,
    createdAt: String(data.sentAt ?? new Date().toISOString()),
  };
}

async function syncExistingDocsForMember(
  messId: string,
  uid: string,
  messData: MessDocData,
): Promise<void> {
  const targets: Array<{ subcol: string; prefix: string; maxSeq: number }> = [
    { subcol: 'members', prefix: 'mem', maxSeq: Number(messData.memberSeq ?? 0) },
    { subcol: 'meals', prefix: 'meal', maxSeq: Number(messData.mealSeq ?? 0) },
    { subcol: 'completedDates', prefix: 'comp', maxSeq: Number(messData.completedDateSeq ?? 0) },
    { subcol: 'expenses', prefix: 'exp', maxSeq: Number(messData.expenseSeq ?? 0) },
    { subcol: 'deposits', prefix: 'dep', maxSeq: Number(messData.depositSeq ?? 0) },
    { subcol: 'fixedBills', prefix: 'bill', maxSeq: Number(messData.fixedBillSeq ?? 0) },
    { subcol: 'chatMessages', prefix: 'msg', maxSeq: Number(messData.chatSeq ?? 0) },
  ];

  const batch = writeBatch(db);
  let pendingWrites = 0;

  for (const target of targets) {
    for (let i = 1; i <= target.maxSeq; i += 1) {
      const docId = `${target.prefix}_${i}`;
      const ref = doc(db, 'messes', messId, target.subcol, docId);
      try {
        const snap = await getDoc(ref);
        if (!snap.exists()) continue;
        const data = snap.data();
        const existingUids = Array.isArray(data.authorizedUids)
          ? (data.authorizedUids as string[])
          : [];
        if (!existingUids.includes(uid) && existingUids.length < 30) {
          batch.update(ref, {
            authorizedUids: arrayUnion(uid),
            updatedAt: serverTimestamp(),
          });
          pendingWrites += 1;
          if (pendingWrites >= 400) {
            await batch.commit();
            pendingWrites = 0;
          }
        }
      } catch {
        // Ignore single deleted/inaccessible doc during reconciliation
      }
    }
  }

  if (pendingWrites > 0) {
    await batch.commit();
  }
}

async function tryClaimPreAddedSeatByHash(
  account: UserAccount,
  claimHash: string,
  preferredMessId?: string,
): Promise<boolean> {
  const claimPath = `claimTokens/${claimHash}`;
  let claimSnap;
  try {
    claimSnap = await getDoc(doc(db, 'claimTokens', claimHash));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, claimPath);
  }
  if (!claimSnap.exists()) return false;

  const claimData = claimSnap.data();
  const messId = String(claimData.messId ?? '');
  const inviteCode = String(claimData.inviteCode ?? '');
  const memberId = String(claimData.memberId ?? '');
  if (!messId || !inviteCode || !memberId) return false;
  if (preferredMessId && messId !== preferredMessId) return false;

  const memberUidPath = `messes/${messId}/memberUids/${account.uid}`;
  try {
    const existingGate = await getDoc(doc(db, 'messes', messId, 'memberUids', account.uid));
    if (!existingGate.exists()) {
      await setDoc(doc(db, 'messes', messId, 'memberUids', account.uid), {
        uid: account.uid,
        messId,
        inviteCode,
        memberId: '',
        role: 'member',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, memberUidPath);
  }

  let messDataAfter: MessDocData | null = null;
  try {
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const memberRef = doc(db, 'messes', messId, 'members', memberId);
      const gateRef = doc(db, 'messes', messId, 'memberUids', account.uid);
      const refDoc = doc(db, 'users', account.uid, 'messRefs', messId);

      const [messSnap, memberSnap, gateSnap, userRefSnap] = await Promise.all([
        tx.get(messRef),
        tx.get(memberRef),
        tx.get(gateRef),
        tx.get(refDoc),
      ]);

      if (!messSnap.exists() || !memberSnap.exists()) return;
      const messData = messSnap.data() as MessDocData;
      const memberData = memberSnap.data();
      messDataAfter = messData;

      const existingMemberUid = typeof memberData.uid === 'string' ? memberData.uid : '';
      if (existingMemberUid !== '' && existingMemberUid !== account.uid) {
        return;
      }

      if (existingMemberUid === '') {
        const currentMemberAuth = Array.isArray(memberData.authorizedUids)
          ? (memberData.authorizedUids as string[])
          : [];
        if (!currentMemberAuth.includes(account.uid) && currentMemberAuth.length >= 30) {
          return;
        }
        const nextMemberAuthorized = Array.from(new Set([...currentMemberAuth, account.uid]));
        const memberPatch: Record<string, unknown> = {
          uid: account.uid,
          authorizedUids: nextMemberAuthorized,
          updatedAt: serverTimestamp(),
        };
        const resolvedAvatar =
          (typeof memberData.avatarUrl === 'string' && memberData.avatarUrl) || account.avatarUrl;
        if (resolvedAvatar) {
          memberPatch.avatarUrl = clampString(resolvedAvatar, 460000);
        }
        tx.update(memberRef, memberPatch);
      }

      if (gateSnap.exists() && !gateSnap.data().memberId) {
        tx.update(gateRef, {
          memberId,
          updatedAt: serverTimestamp(),
        });
      }

      const currentMessAuth = Array.isArray(messData.authorizedUids) ? messData.authorizedUids : [];
      if (!currentMessAuth.includes(account.uid)) {
        if (currentMessAuth.length >= 30) {
          return;
        }
        tx.update(messRef, {
          authorizedUids: Array.from(new Set([...currentMessAuth, account.uid])),
          updatedAt: serverTimestamp(),
        });
      }

      if (!userRefSnap.exists()) {
        tx.set(refDoc, {
          uid: account.uid,
          messId,
          inviteCode: messData.inviteCode,
          houseName: messData.houseName,
          monthLabel: messData.monthLabel,
          role: gateSnap.exists() ? normalizeRole(gateSnap.data().role) : 'member',
          myMemberId: memberId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messes/${messId}/members/${memberId}`);
  }

  try {
    await deleteDoc(doc(db, 'claimTokens', claimHash));
  } catch {
    // Non-fatal if already deleted
  }

  if (messDataAfter) {
    await syncExistingDocsForMember(messId, account.uid, messDataAfter);
  }
  return true;
}

export async function syncAuthAccount(
  user: User,
  pendingProfile?: { name?: string; phone?: string },
): Promise<UserAccount> {
  const uid = user.uid;
  const infoPath = `users/${uid}/private/info`;
  const infoRef = doc(db, 'users', uid, 'private', 'info');

  const normalizedEmail = cleanOptionalString(user.email?.toLowerCase(), 200);
  const rawPhone = pendingProfile?.phone || user.phoneNumber || '';
  const normalizedPhone = rawPhone ? normalizePhoneNumber(rawPhone) ?? undefined : undefined;
  const fallbackName =
    clampString(
      pendingProfile?.name ||
        user.displayName ||
        (normalizedEmail ? normalizedEmail.split('@')[0] : 'Housemate'),
      100,
    ) || 'Housemate';
  const normalizedAvatar = cleanOptionalString(user.photoURL, 460000);

  let account: UserAccount;

  try {
    const snap = await getDoc(infoRef);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid,
        name: fallbackName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (normalizedEmail) payload.email = normalizedEmail;
      if (normalizedPhone) payload.phone = normalizedPhone;
      if (normalizedAvatar) payload.avatarUrl = normalizedAvatar;

      await setDoc(infoRef, payload);
      account = {
        uid,
        name: fallbackName,
        email: normalizedEmail,
        phone: normalizedPhone,
        avatarUrl: normalizedAvatar,
      };
    } else {
      const data = snap.data();
      const currentName = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : fallbackName;
      const currentEmail = typeof data.email === 'string' && data.email ? data.email : undefined;
      const currentPhone = typeof data.phone === 'string' && data.phone ? data.phone : undefined;
      const currentAvatar = typeof data.avatarUrl === 'string' && data.avatarUrl ? data.avatarUrl : undefined;

      const nextName =
        pendingProfile?.name?.trim() && (!currentName || currentName === 'Housemate')
          ? clampString(pendingProfile.name, 100)
          : currentName;
      const nextEmail = normalizedEmail ?? currentEmail;
      const nextPhone = currentPhone ?? normalizedPhone;
      const nextAvatar = currentAvatar ?? normalizedAvatar;

      const patch: Record<string, unknown> = {};
      if (nextName !== currentName) patch.name = nextName;
      if (nextEmail && nextEmail !== currentEmail) patch.email = nextEmail;
      if (nextPhone && nextPhone !== currentPhone) patch.phone = nextPhone;
      if (nextAvatar && nextAvatar !== currentAvatar) patch.avatarUrl = nextAvatar;

      if (Object.keys(patch).length > 0) {
        patch.updatedAt = serverTimestamp();
        await updateDoc(infoRef, patch);
      }

      account = {
        uid,
        name: nextName,
        email: nextEmail,
        phone: nextPhone,
        avatarUrl: nextAvatar,
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, infoPath);
  }

  // Claim any pre-added invitations matching verified email or phone (non-fatal if stale/full)
  if (account.email && user.emailVerified) {
    try {
      const emailHash = await computeClaimHash('email', account.email);
      await tryClaimPreAddedSeatByHash(account, emailHash);
    } catch {
      // Do not block sign-in if an old or invalid claim token fails
    }
  }
  if (account.phone) {
    try {
      const phoneHash = await computeClaimHash('phone', account.phone);
      await tryClaimPreAddedSeatByHash(account, phoneHash);
    } catch {
      // Do not block sign-in if an old or invalid claim token fails
    }
  }

  return account;
}

export async function listUserMessRefs(uid: string): Promise<MessSummaryItem[]> {
  const path = `users/${uid}/messRefs`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'messRefs'));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.messId ?? d.id),
        inviteCode: String(data.inviteCode ?? ''),
        houseName: String(data.houseName ?? 'Mess'),
        monthLabel: String(data.monthLabel ?? getCurrentMonthLabel()),
        currency: 'BDT' as CurrencyCode,
        selectedDate: getTodayIsoDate(),
        role: normalizeRole(data.role),
        memberCount: 1,
        myMemberId: String(data.myMemberId ?? ''),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createMessWorkspace(
  account: UserAccount,
  input: { houseName: string; room?: string; monthLabel?: string },
): Promise<{ mess: MessSummaryItem; state: MessState }> {
  const check = validateCreateMessInput(input);
  if (!check.valid) {
    throw new DomainError(check.error ?? 'Invalid mess details.');
  }

  const existingRefs = await listUserMessRefs(account.uid);
  if (existingRefs.length > 0) {
    throw new DomainError('You already belong to a mess and cannot open a new one.');
  }

  const houseName = clampString(input.houseName, 60);
  const room = clampString(input.room?.trim() || 'Admin Suite', 40);
  const monthLabel = clampString(input.monthLabel?.trim() || getCurrentMonthLabel(), 40);
  const selectedDate = getTodayIsoDate();

  let inviteCode = generateMessInviteCode();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      const existingInvite = await getDoc(doc(db, 'messInvites', inviteCode));
      if (!existingInvite.exists()) break;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `messInvites/${inviteCode}`);
    }
    inviteCode = generateMessInviteCode();
  }

  const messId = generateMessId();
  const memberId = 'mem_1';

  const batch = writeBatch(db);

  batch.set(doc(db, 'messes', messId), {
    inviteCode,
    houseName,
    monthLabel,
    currency: 'BDT',
    selectedDate,
    createdByUid: account.uid,
    authorizedUids: [account.uid],
    memberSeq: 1,
    mealSeq: 0,
    completedDateSeq: 0,
    expenseSeq: 0,
    depositSeq: 0,
    fixedBillSeq: 0,
    chatSeq: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'messInvites', inviteCode), {
    inviteCode,
    messId,
    houseName,
    monthLabel,
    createdByUid: account.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'messes', messId, 'memberUids', account.uid), {
    uid: account.uid,
    messId,
    inviteCode,
    memberId,
    role: 'super_admin',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const memberPayload: Record<string, unknown> = {
    messId,
    uid: account.uid,
    name: clampString(account.name, 80),
    room,
    role: 'super_admin',
    active: true,
    createdByUid: account.uid,
    authorizedUids: [account.uid],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const safeAvatar = cleanOptionalString(account.avatarUrl, 460000);
  if (safeAvatar) memberPayload.avatarUrl = safeAvatar;
  batch.set(doc(db, 'messes', messId, 'members', memberId), memberPayload);

  batch.set(doc(db, 'users', account.uid, 'messRefs', messId), {
    uid: account.uid,
    messId,
    inviteCode,
    houseName,
    monthLabel,
    role: 'super_admin',
    myMemberId: memberId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messes/${messId}`);
  }

  const creatorMember: Member = {
    id: memberId,
    uid: account.uid,
    email: account.email,
    phone: account.phone,
    name: account.name,
    room,
    role: 'super_admin',
    avatarUrl: safeAvatar,
    active: true,
  };

  return {
    mess: {
      id: messId,
      inviteCode,
      houseName,
      monthLabel,
      currency: 'BDT',
      selectedDate,
      role: 'super_admin',
      memberCount: 1,
      myMemberId: memberId,
    },
    state: {
      messId,
      inviteCode,
      houseName,
      monthLabel,
      currency: 'BDT',
      activeMemberId: memberId,
      selectedDate,
      completedDates: [],
      members: [creatorMember],
      meals: [],
      expenses: [],
      deposits: [],
      fixedBills: [],
    },
  };
}

export async function joinMessByCode(
  account: UserAccount,
  input: { inviteCode: string; room?: string },
): Promise<{ mess: MessSummaryItem; state: MessState }> {
  const check = validateJoinMessInput(input);
  if (!check.valid) {
    throw new DomainError(check.error ?? 'Invalid Mess ID.');
  }

  const existingRefs = await listUserMessRefs(account.uid);
  if (existingRefs.length > 0) {
    throw new DomainError('You already belong to a mess and cannot join another one.');
  }

  const normalizedCode = normalizeMessInviteCode(input.inviteCode);
  const room = clampString(input.room?.trim() || 'House Suite', 40);

  let inviteSnap;
  try {
    inviteSnap = await getDoc(doc(db, 'messInvites', normalizedCode));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `messInvites/${normalizedCode}`);
  }

  if (!inviteSnap.exists()) {
    throw new DomainError('No mess found with that Mess ID. Please check and try again.');
  }

  const inviteData = inviteSnap.data();
  const messId = String(inviteData.messId ?? '');
  if (!messId) {
    throw new DomainError('No mess found with that Mess ID. Please check and try again.');
  }

  // First check if a pre-added invite matches this user's email/phone for this mess
  if (account.email) {
    const emailHash = await computeClaimHash('email', account.email);
    const claimed = await tryClaimPreAddedSeatByHash(account, emailHash, messId);
    if (claimed) {
      const refs = await listUserMessRefs(account.uid);
      const summary = refs[0];
      const state = await fetchMessStateOnce(messId, account);
      return {
        mess: { ...summary, memberCount: state.members.length },
        state,
      };
    }
  }
  if (account.phone) {
    const phoneHash = await computeClaimHash('phone', account.phone);
    const claimed = await tryClaimPreAddedSeatByHash(account, phoneHash, messId);
    if (claimed) {
      const refs = await listUserMessRefs(account.uid);
      const summary = refs[0];
      const state = await fetchMessStateOnce(messId, account);
      return {
        mess: { ...summary, memberCount: state.members.length },
        state,
      };
    }
  }

  // Step 1: Register authoritative memberUid gate so transaction can read /messes/{messId}
  try {
    const gateSnap = await getDoc(doc(db, 'messes', messId, 'memberUids', account.uid));
    if (!gateSnap.exists()) {
      await setDoc(doc(db, 'messes', messId, 'memberUids', account.uid), {
        uid: account.uid,
        messId,
        inviteCode: normalizedCode,
        memberId: '',
        role: 'member',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messes/${messId}/memberUids/${account.uid}`);
  }

  let joinedMemberId = '';
  let latestMessData: MessDocData | null = null;

  try {
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const gateRef = doc(db, 'messes', messId, 'memberUids', account.uid);
      const userRefDoc = doc(db, 'users', account.uid, 'messRefs', messId);

      const [messSnap, gateSnap] = await Promise.all([tx.get(messRef), tx.get(gateRef)]);
      if (!messSnap.exists()) {
        throw new DomainError('Mess workspace no longer exists.');
      }

      const messData = messSnap.data() as MessDocData;
      const currentAuthorized = Array.isArray(messData.authorizedUids) ? messData.authorizedUids : [];
      if (!currentAuthorized.includes(account.uid) && currentAuthorized.length >= 30) {
        throw new DomainError('This mess has reached the maximum of 30 members.');
      }

      const existingMemberId = gateSnap.exists() && typeof gateSnap.data().memberId === 'string'
        ? gateSnap.data().memberId
        : '';

      if (existingMemberId) {
        joinedMemberId = existingMemberId;
        latestMessData = messData;
        return;
      }

      const nextSeq = Number(messData.memberSeq ?? 1) + 1;
      joinedMemberId = `mem_${nextSeq}`;
      const nextAuthorized = Array.from(new Set([...currentAuthorized, account.uid])).slice(0, 30);

      latestMessData = {
        ...messData,
        memberSeq: nextSeq,
        authorizedUids: nextAuthorized,
      };

      const memberPayload: Record<string, unknown> = {
        messId,
        uid: account.uid,
        name: clampString(account.name, 80),
        room,
        role: 'member',
        active: true,
        createdByUid: account.uid,
        authorizedUids: nextAuthorized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const safeAvatar = cleanOptionalString(account.avatarUrl, 460000);
      if (safeAvatar) memberPayload.avatarUrl = safeAvatar;

      tx.set(doc(db, 'messes', messId, 'members', joinedMemberId), memberPayload);
      tx.update(messRef, {
        memberSeq: nextSeq,
        authorizedUids: nextAuthorized,
        updatedAt: serverTimestamp(),
      });
      tx.update(gateRef, {
        memberId: joinedMemberId,
        updatedAt: serverTimestamp(),
      });
      tx.set(userRefDoc, {
        uid: account.uid,
        messId,
        inviteCode: messData.inviteCode,
        houseName: messData.houseName,
        monthLabel: messData.monthLabel,
        role: 'member',
        myMemberId: joinedMemberId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `messes/${messId}`);
  }

  if (latestMessData) {
    await syncExistingDocsForMember(messId, account.uid, latestMessData);
  }

  const state = await fetchMessStateOnce(messId, account);
  const summary: MessSummaryItem = {
    id: messId,
    inviteCode: state.inviteCode ?? normalizedCode,
    houseName: state.houseName,
    monthLabel: state.monthLabel,
    currency: state.currency,
    selectedDate: state.selectedDate,
    role: 'member',
    memberCount: state.members.length,
    myMemberId: joinedMemberId || state.activeMemberId,
  };

  return { mess: summary, state };
}

export async function fetchMessStateOnce(messId: string, account: UserAccount): Promise<MessState> {
  const uid = account.uid;
  try {
    const [
      messSnap,
      gateSnap,
      membersSnap,
      mealsSnap,
      completedSnap,
      expensesSnap,
      depositsSnap,
      fixedBillsSnap,
    ] = await Promise.all([
      getDoc(doc(db, 'messes', messId)),
      getDoc(doc(db, 'messes', messId, 'memberUids', uid)),
      getDocs(query(collection(db, 'messes', messId, 'members'), where('authorizedUids', 'array-contains', uid))),
      getDocs(query(collection(db, 'messes', messId, 'meals'), where('authorizedUids', 'array-contains', uid))),
      getDocs(query(collection(db, 'messes', messId, 'completedDates'), where('authorizedUids', 'array-contains', uid))),
      getDocs(query(collection(db, 'messes', messId, 'expenses'), where('authorizedUids', 'array-contains', uid))),
      getDocs(query(collection(db, 'messes', messId, 'deposits'), where('authorizedUids', 'array-contains', uid))),
      getDocs(query(collection(db, 'messes', messId, 'fixedBills'), where('authorizedUids', 'array-contains', uid))),
    ]);

    if (!messSnap.exists()) {
      throw new DomainError('Mess not found.');
    }
    const messData = messSnap.data() as MessDocData;
    const myMemberId = gateSnap.exists() ? String(gateSnap.data().memberId ?? '') : '';

    const mappedMembers = membersSnap.docs
      .sort((a, b) => seqFromDocId(a.id) - seqFromDocId(b.id))
      .map((d) => {
        const mapped = mapMemberDoc(d.id, d.data());
        if (mapped.uid === uid) {
          return {
            ...mapped,
            email: account.email,
            phone: account.phone,
          };
        }
        return mapped;
      });

    const resolvedActiveId = mappedMembers.some((m) => m.id === myMemberId)
      ? myMemberId
      : (mappedMembers.find((m) => m.uid === uid)?.id ?? mappedMembers[0]?.id ?? '');

    return {
      messId,
      inviteCode: messData.inviteCode,
      houseName: messData.houseName,
      monthLabel: messData.monthLabel,
      currency: (messData.currency ?? 'BDT') as CurrencyCode,
      activeMemberId: resolvedActiveId,
      selectedDate: messData.selectedDate,
      completedDates: completedSnap.docs.map((d) => String(d.data().date ?? '')).filter(Boolean).sort(),
      members: mappedMembers,
      meals: mealsSnap.docs.map((d) => mapMealDoc(d.data())),
      expenses: expensesSnap.docs
        .sort((a, b) => seqFromDocId(b.id) - seqFromDocId(a.id))
        .map((d) => mapExpenseDoc(d.id, d.data())),
      deposits: depositsSnap.docs
        .sort((a, b) => seqFromDocId(b.id) - seqFromDocId(a.id))
        .map((d) => mapDepositDoc(d.id, d.data())),
      fixedBills: fixedBillsSnap.docs
        .sort((a, b) => seqFromDocId(b.id) - seqFromDocId(a.id))
        .map((d) => mapFixedBillDoc(d.id, d.data())),
    };
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.GET, `messes/${messId}`);
  }
}

export function subscribeMessState(
  messId: string,
  account: UserAccount,
  onState: (state: MessState) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const uid = account.uid;

  let messData: MessDocData | null = null;
  let myMemberId = '';
  let myGateRole: Role | null = null;
  let memberDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
  let mealDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
  let completedDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
  let expenseDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
  let depositDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
  let fixedBillDocs: Array<{ id: string; data: Record<string, unknown> }> = [];

  let readyFlags = {
    mess: false,
    gate: false,
    members: false,
    meals: false,
    completed: false,
    expenses: false,
    deposits: false,
    fixedBills: false,
  };

  let reconcileScheduled = false;

  const scheduleReconcile = () => {
    if (reconcileScheduled || !messData) return;
    const expectedUids = Array.isArray(messData.authorizedUids) ? messData.authorizedUids : [];
    if (expectedUids.length <= 1) return;

    const collectionsToCheck: Array<{
      subcol: string;
      docs: Array<{ id: string; data: Record<string, unknown> }>;
    }> = [
      { subcol: 'members', docs: memberDocs },
      { subcol: 'meals', docs: mealDocs },
      { subcol: 'completedDates', docs: completedDocs },
      { subcol: 'expenses', docs: expenseDocs },
      { subcol: 'deposits', docs: depositDocs },
      { subcol: 'fixedBills', docs: fixedBillDocs },
    ];

    const updates: Array<{ subcol: string; id: string }> = [];
    for (const col of collectionsToCheck) {
      for (const item of col.docs) {
        const itemUids = Array.isArray(item.data.authorizedUids)
          ? (item.data.authorizedUids as string[])
          : [];
        if (expectedUids.some((u) => !itemUids.includes(u))) {
          updates.push({ subcol: col.subcol, id: item.id });
        }
      }
    }

    if (updates.length === 0) return;
    reconcileScheduled = true;
    window.setTimeout(() => {
      reconcileScheduled = false;
      const targetUids = expectedUids.slice(0, 30);
      const batch = writeBatch(db);
      for (const item of updates.slice(0, 300)) {
        batch.update(doc(db, 'messes', messId, item.subcol, item.id), {
          authorizedUids: targetUids,
          updatedAt: serverTimestamp(),
        });
      }
      void batch.commit().catch(() => undefined);
    }, 350);
  };

  const emitIfReady = () => {
    if (
      !readyFlags.mess ||
      !readyFlags.gate ||
      !readyFlags.members ||
      !readyFlags.meals ||
      !readyFlags.completed ||
      !readyFlags.expenses ||
      !readyFlags.deposits ||
      !readyFlags.fixedBills ||
      !messData
    ) {
      return;
    }

    const mappedMembers = memberDocs
      .slice()
      .sort((a, b) => seqFromDocId(a.id) - seqFromDocId(b.id))
      .map((d) => {
        const mapped = mapMemberDoc(d.id, d.data);
        if (mapped.uid === uid) {
          return {
            ...mapped,
            role: myGateRole ?? mapped.role,
            email: account.email,
            phone: account.phone,
          };
        }
        return mapped;
      });

    const resolvedActiveId = mappedMembers.some((m) => m.id === myMemberId)
      ? myMemberId
      : (mappedMembers.find((m) => m.uid === uid)?.id ?? mappedMembers[0]?.id ?? '');

    // Auto-prune bazar receipt photos older than 2 calendar months (keeping amount intact)
    const expiredExpenseIds: string[] = [];
    const mappedExpenses = expenseDocs
      .slice()
      .sort((a, b) => seqFromDocId(b.id) - seqFromDocId(a.id))
      .map((d) => {
        const mapped = mapExpenseDoc(d.id, d.data);
        if (mapped.receiptUrl && !isBazarPhotoWithinRetention(mapped.date)) {
          expiredExpenseIds.push(d.id);
          return { ...mapped, receiptUrl: undefined };
        }
        return mapped;
      });

    if (expiredExpenseIds.length > 0) {
      const pruneBatch = writeBatch(db);
      for (const expId of expiredExpenseIds.slice(0, 100)) {
        pruneBatch.update(doc(db, 'messes', messId, 'expenses', expId), {
          receiptUrl: deleteField(),
          updatedAt: serverTimestamp(),
        });
      }
      void pruneBatch.commit().catch(() => undefined);
    }

    scheduleReconcile();

    onState({
      messId,
      inviteCode: messData.inviteCode,
      houseName: messData.houseName,
      monthLabel: messData.monthLabel,
      currency: (messData.currency ?? 'BDT') as CurrencyCode,
      activeMemberId: resolvedActiveId,
      selectedDate: messData.selectedDate,
      completedDates: completedDocs
        .map((d) => String(d.data.date ?? ''))
        .filter(Boolean)
        .sort(),
      members: mappedMembers,
      meals: mealDocs.map((d) => mapMealDoc(d.data)),
      expenses: mappedExpenses,
      deposits: depositDocs
        .slice()
        .sort((a, b) => seqFromDocId(b.id) - seqFromDocId(a.id))
        .map((d) => mapDepositDoc(d.id, d.data)),
      fixedBills: fixedBillDocs
        .slice()
        .sort((a, b) => seqFromDocId(b.id) - seqFromDocId(a.id))
        .map((d) => mapFixedBillDoc(d.id, d.data)),
    });
  };

  const handleListenerError = (op: OperationType, path: string) => (err: unknown) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
    }
  };

  const unsubs: Unsubscribe[] = [];

  unsubs.push(
    onSnapshot(
      doc(db, 'messes', messId),
      (snap) => {
        if (!snap.exists()) {
          onError(new DomainError('Mess not found.'));
          return;
        }
        messData = snap.data() as MessDocData;
        readyFlags.mess = true;
        emitIfReady();
      },
      handleListenerError(OperationType.GET, `messes/${messId}`),
    ),
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'messes', messId, 'memberUids', uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          myMemberId = String(data.memberId ?? '');
          myGateRole = normalizeRole(data.role);
        }
        readyFlags.gate = true;
        emitIfReady();
      },
      handleListenerError(OperationType.GET, `messes/${messId}/memberUids/${uid}`),
    ),
  );

  const listSub = (
    subcol: string,
    assign: (docs: Array<{ id: string; data: Record<string, unknown> }>) => void,
    markReady: () => void,
  ) => {
    const path = `messes/${messId}/${subcol}`;
    const q = query(collection(db, 'messes', messId, subcol), where('authorizedUids', 'array-contains', uid));
    unsubs.push(
      onSnapshot(
        q,
        (snap) => {
          assign(snap.docs.map((d) => ({ id: d.id, data: d.data() })));
          markReady();
          emitIfReady();
        },
        handleListenerError(OperationType.LIST, path),
      ),
    );
  };

  listSub('members', (docs) => { memberDocs = docs; }, () => { readyFlags.members = true; });
  listSub('meals', (docs) => { mealDocs = docs; }, () => { readyFlags.meals = true; });
  listSub('completedDates', (docs) => { completedDocs = docs; }, () => { readyFlags.completed = true; });
  listSub('expenses', (docs) => { expenseDocs = docs; }, () => { readyFlags.expenses = true; });
  listSub('deposits', (docs) => { depositDocs = docs; }, () => { readyFlags.deposits = true; });
  listSub('fixedBills', (docs) => { fixedBillDocs = docs; }, () => { readyFlags.fixedBills = true; });

  return () => {
    for (const unsub of unsubs) {
      unsub();
    }
  };
}

export async function updateSelectedDate(messId: string, selectedDate: string): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) {
    throw new DomainError('Invalid date format.');
  }
  const path = `messes/${messId}`;
  try {
    await updateDoc(doc(db, 'messes', messId), {
      selectedDate,
      updatedAt: serverTimestamp(),
    });
    return selectedDate;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveDayMeals(
  messId: string,
  actorUid: string,
  actor: Member,
  input: { date: string; entries: DayMealInputItem[]; markComplete?: boolean },
): Promise<void> {
  if (!canManageMess(actor.role)) {
    throw new DomainError('Only Managers or Super Admins can record daily meals.');
  }
  const check = validateDayMealsInput(input.date, input.entries);
  if (!check.valid) {
    throw new DomainError(check.error ?? 'Invalid daily meal entries.');
  }

  const uid = actorUid;
  const mealsColPath = `messes/${messId}/meals`;

  try {
    const [existingMealsSnap, existingCompletedSnap] = await Promise.all([
      getDocs(query(collection(db, 'messes', messId, 'meals'), where('authorizedUids', 'array-contains', uid))),
      getDocs(query(collection(db, 'messes', messId, 'completedDates'), where('authorizedUids', 'array-contains', uid))),
    ]);

    const mealDocIdByMember = new Map<string, string>();
    for (const d of existingMealsSnap.docs) {
      const data = d.data();
      if (data.date === input.date && typeof data.memberId === 'string') {
        mealDocIdByMember.set(data.memberId, d.id);
      }
    }

    const completedDocIds = existingCompletedSnap.docs
      .filter((d) => d.data().date === input.date)
      .map((d) => d.id);

    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) {
        throw new DomainError('Mess not found.');
      }
      const messData = messSnap.data() as MessDocData;
      const authorizedUids = Array.isArray(messData.authorizedUids) && messData.authorizedUids.length > 0
        ? messData.authorizedUids.slice(0, 30)
        : [uid];

      let nextMealSeq = Number(messData.mealSeq ?? 0);
      let nextCompletedSeq = Number(messData.completedDateSeq ?? 0);

      for (const item of input.entries) {
        const existingId = mealDocIdByMember.get(item.memberId);
        if (existingId) {
          tx.update(doc(db, 'messes', messId, 'meals', existingId), {
            breakfast: Math.round(item.breakfast),
            lunch: Math.round(item.lunch),
            dinner: Math.round(item.dinner),
            guests: Math.round(item.guests),
            updatedByUid: uid,
            authorizedUids,
            updatedAt: serverTimestamp(),
          });
        } else {
          nextMealSeq += 1;
          const newMealId = `meal_${nextMealSeq}`;
          tx.set(doc(db, 'messes', messId, 'meals', newMealId), {
            messId,
            date: input.date,
            memberId: item.memberId,
            breakfast: Math.round(item.breakfast),
            lunch: Math.round(item.lunch),
            dinner: Math.round(item.dinner),
            guests: Math.round(item.guests),
            updatedByUid: uid,
            authorizedUids,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (input.markComplete !== false && completedDocIds.length === 0) {
        nextCompletedSeq += 1;
        tx.set(doc(db, 'messes', messId, 'completedDates', `comp_${nextCompletedSeq}`), {
          messId,
          date: input.date,
          completedByUid: uid,
          authorizedUids,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(messRef, {
        mealSeq: nextMealSeq,
        completedDateSeq: nextCompletedSeq,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.WRITE, mealsColPath);
  }
}

export async function setDayMealCompletion(
  messId: string,
  actorUid: string,
  actor: Member,
  date: string,
  completed: boolean,
): Promise<void> {
  if (!canManageMess(actor.role)) {
    throw new DomainError('Only Managers or Super Admins can mark a meal day complete.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new DomainError('Select a valid date (YYYY-MM-DD).');
  }

  const path = `messes/${messId}/completedDates`;
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'messes', messId, 'completedDates'), where('authorizedUids', 'array-contains', actorUid)),
    );
    const matchingIds = existingSnap.docs
      .filter((d) => d.data().date === date)
      .map((d) => d.id);

    if (completed) {
      if (matchingIds.length > 0) return;
      await runTransaction(db, async (tx) => {
        const messRef = doc(db, 'messes', messId);
        const messSnap = await tx.get(messRef);
        if (!messSnap.exists()) throw new DomainError('Mess not found.');
        const messData = messSnap.data() as MessDocData;
        const nextCompletedSeq = Number(messData.completedDateSeq ?? 0) + 1;
        const authorizedUids = Array.isArray(messData.authorizedUids) && messData.authorizedUids.length > 0
          ? messData.authorizedUids.slice(0, 30)
          : [actorUid];

        tx.set(doc(db, 'messes', messId, 'completedDates', `comp_${nextCompletedSeq}`), {
          messId,
          date,
          completedByUid: actorUid,
          authorizedUids,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        tx.update(messRef, {
          mealSeq: Number(messData.mealSeq ?? 0),
          completedDateSeq: nextCompletedSeq,
          updatedAt: serverTimestamp(),
        });
      });
    } else if (matchingIds.length > 0) {
      const batch = writeBatch(db);
      for (const compId of matchingIds) {
        batch.delete(doc(db, 'messes', messId, 'completedDates', compId));
      }
      await batch.commit();
    }
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function addMember(
  messId: string,
  actorUid: string,
  actor: Member,
  input: { name: string; room: string; email?: string; phone?: string; role?: Role },
): Promise<Member> {
  if (!canManageMess(actor.role)) {
    throw new DomainError('Only Managers or Super Admins can add housemates.');
  }
  const check = validateMemberInput(input);
  if (!check.valid) {
    throw new DomainError(check.error ?? 'Invalid housemate details.');
  }

  const requestedRole: Role =
    input.role === 'super_admin' || input.role === 'manager' || input.role === 'member'
      ? input.role
      : 'member';

  if (requestedRole !== 'member' && actor.role !== 'super_admin') {
    throw new DomainError('Only a Super Admin can assign elevated roles.');
  }

  const cleanName = clampString(input.name, 80);
  const cleanRoom = clampString(input.room, 40);
  const normalizedEmail = input.email?.trim() ? input.email.trim().toLowerCase() : undefined;
  const normalizedPhone = input.phone?.trim()
    ? normalizePhoneNumber(input.phone) ?? undefined
    : undefined;

  let createdMemberId = '';
  let inviteCode = '';

  try {
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found.');
      const messData = messSnap.data() as MessDocData;
      inviteCode = messData.inviteCode;

      const nextSeq = Number(messData.memberSeq ?? 1) + 1;
      createdMemberId = `mem_${nextSeq}`;
      const authorizedUids = Array.isArray(messData.authorizedUids) && messData.authorizedUids.length > 0
        ? messData.authorizedUids.slice(0, 30)
        : [actorUid];

      tx.set(doc(db, 'messes', messId, 'members', createdMemberId), {
        messId,
        uid: '',
        name: cleanName,
        room: cleanRoom,
        role: requestedRole,
        active: true,
        createdByUid: actorUid,
        authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(messRef, {
        memberSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.CREATE, `messes/${messId}/members`);
  }

  // Create hashed claimTokens so the housemate auto-joins when signing in with email/phone
  if (normalizedEmail) {
    const emailHash = await computeClaimHash('email', normalizedEmail);
    try {
      await setDoc(doc(db, 'claimTokens', emailHash), {
        claimHash: emailHash,
        messId,
        inviteCode,
        memberId: createdMemberId,
        role: requestedRole,
        createdByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal if duplicate claim token
    }
  }
  if (normalizedPhone) {
    const phoneHash = await computeClaimHash('phone', normalizedPhone);
    try {
      await setDoc(doc(db, 'claimTokens', phoneHash), {
        claimHash: phoneHash,
        messId,
        inviteCode,
        memberId: createdMemberId,
        role: requestedRole,
        createdByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal
    }
  }

  return {
    id: createdMemberId,
    name: cleanName,
    room: cleanRoom,
    role: requestedRole,
    active: true,
  };
}

export async function updateMemberRole(
  messId: string,
  actorUid: string,
  actor: Member,
  allMembers: Member[],
  targetMemberId: string,
  nextRole: Role,
): Promise<void> {
  const validation = canChangeMemberRole(actor.role, allMembers, targetMemberId, nextRole);
  if (!validation.valid) {
    throw new DomainError(validation.error ?? 'Role update not permitted.');
  }

  const target = allMembers.find((m) => m.id === targetMemberId);
  if (!target) {
    throw new DomainError('Housemate not found in this mess.');
  }

  const path = `messes/${messId}/members/${targetMemberId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'messes', messId, 'members', targetMemberId), {
      role: nextRole,
      updatedAt: serverTimestamp(),
    });
    if (target.uid) {
      batch.update(doc(db, 'messes', messId, 'memberUids', target.uid), {
        role: nextRole,
        updatedAt: serverTimestamp(),
      });
      if (target.uid === actorUid) {
        batch.update(doc(db, 'users', actorUid, 'messRefs', messId), {
          role: nextRole,
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function toggleMemberActive(
  messId: string,
  actor: Member,
  allMembers: Member[],
  targetMemberId: string,
): Promise<void> {
  if (!canManageMess(actor.role)) {
    throw new DomainError('Only Managers or Super Admins can pause or resume housemates.');
  }
  const target = allMembers.find((m) => m.id === targetMemberId);
  if (!target) {
    throw new DomainError('Housemate not found in this mess.');
  }
  if (target.role === 'super_admin' && actor.role !== 'super_admin') {
    throw new DomainError('Cannot change active status of a Super Admin.');
  }

  const path = `messes/${messId}/members/${targetMemberId}`;
  try {
    await updateDoc(doc(db, 'messes', messId, 'members', targetMemberId), {
      active: !target.active,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function addExpense(
  messId: string,
  actorUid: string,
  actor: Member,
  input: {
    date: string;
    description: string;
    amount: number;
    category: ExpenseCategory;
    paidByMemberId: string;
    source: PaymentSource;
    receiptUrl?: string;
  },
): Promise<void> {
  const check = validateExpenseInput(input);
  if (!check.valid) {
    throw new DomainError(check.error ?? 'Invalid expense details.');
  }
  if (!canManageMess(actor.role) && input.paidByMemberId !== actor.id) {
    throw new DomainError('Members can only add daily bazar for their own profile.');
  }

  const normalizedSource: PaymentSource = input.source === 'pool' ? 'pool' : 'personal';
  const autoApprove = normalizedSource === 'personal' || canManageMess(actor.role);
  const finalDescription = clampString(input.description.trim() || 'Daily Bazar', 300);
  const safeReceipt =
    input.receiptUrl?.trim() && isBazarPhotoWithinRetention(input.date)
      ? cleanOptionalString(input.receiptUrl, 660000)
      : undefined;
  const roundedAmount = Math.round(Number(input.amount) * 100) / 100;
  const path = `messes/${messId}/expenses`;

  try {
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found.');
      const messData = messSnap.data() as MessDocData;

      const nextSeq = Number(messData.expenseSeq ?? 0) + 1;
      const expenseId = `exp_${nextSeq}`;
      const authorizedUids = Array.isArray(messData.authorizedUids) && messData.authorizedUids.length > 0
        ? messData.authorizedUids.slice(0, 30)
        : [actorUid];

      const payload: Record<string, unknown> = {
        messId,
        date: input.date,
        description: finalDescription,
        amount: roundedAmount,
        category: input.category || 'produce',
        paidByMemberId: input.paidByMemberId,
        source: normalizedSource,
        status: autoApprove ? 'approved' : 'pending',
        deleteRequested: false,
        createdByUid: actorUid,
        authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeReceipt) {
        payload.receiptUrl = safeReceipt;
      }

      tx.set(doc(db, 'messes', messId, 'expenses', expenseId), payload);
      tx.update(messRef, {
        expenseSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function approveExpense(
  messId: string,
  actor: Member,
  expenseId: string,
): Promise<void> {
  if (!canManageMess(actor.role)) {
    throw new DomainError('Only Managers or Super Admins can approve expenses.');
  }
  const path = `messes/${messId}/expenses/${expenseId}`;
  try {
    await updateDoc(doc(db, 'messes', messId, 'expenses', expenseId), {
      status: 'approved',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteExpense(
  messId: string,
  actor: Member,
  expense: Expense,
): Promise<void> {
  const isManager = canManageMess(actor.role);
  if (isManager) {
    const path = `messes/${messId}/expenses/${expense.id}`;
    try {
      await deleteDoc(doc(db, 'messes', messId, 'expenses', expense.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
    return;
  }

  if (expense.paidByMemberId !== actor.id) {
    throw new DomainError('You can only request deletion for your own bazar entries.');
  }
  if (expense.deleteRequested) return;

  const path = `messes/${messId}/expenses/${expense.id}`;
  try {
    await updateDoc(doc(db, 'messes', messId, 'expenses', expense.id), {
      deleteRequested: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function resolveExpenseDeleteRequest(
  messId: string,
  actor: Member,
  expense: Expense,
  approve: boolean,
): Promise<void> {
  if (!canManageMess(actor.role)) {
    throw new DomainError('Only Managers or Super Admins can approve expense deletion.');
  }
  const path = `messes/${messId}/expenses/${expense.id}`;
  try {
    if (approve) {
      await deleteDoc(doc(db, 'messes', messId, 'expenses', expense.id));
    } else {
      await updateDoc(doc(db, 'messes', messId, 'expenses', expense.id), {
        deleteRequested: false,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function addDeposit(
  messId: string,
  actorUid: string,
  actor: Member,
  input: Omit<Deposit, 'id'>,
): Promise<void> {
  if (!canManageMess(actor.role)) {
    throw new DomainError('Only Managers or Super Admins can record pool deposits.');
  }
  const check = validateDepositInput({ memberId: input.memberId, amount: input.amount });
  if (!check.valid) {
    throw new DomainError(check.error ?? 'Invalid deposit details.');
  }

  const roundedAmount = Math.round(Number(input.amount) * 100) / 100;
  const safeNote = cleanOptionalString(input.note, 200);
  const path = `messes/${messId}/deposits`;

  try {
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found.');
      const messData = messSnap.data() as MessDocData;

      const nextSeq = Number(messData.depositSeq ?? 0) + 1;
      const depositId = `dep_${nextSeq}`;
      const authorizedUids = Array.isArray(messData.authorizedUids) && messData.authorizedUids.length > 0
        ? messData.authorizedUids.slice(0, 30)
        : [actorUid];

      const payload: Record<string, unknown> = {
        messId,
        date: input.date,
        memberId: input.memberId,
        amount: roundedAmount,
        method: input.method || 'cash',
        createdByUid: actorUid,
        authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeNote) {
        payload.note = safeNote;
      }

      tx.set(doc(db, 'messes', messId, 'deposits', depositId), payload);
      tx.update(messRef, {
        depositSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function addFixedBillsBatch(
  messId: string,
  actorUid: string,
  actor: Member,
  input: {
    date: string;
    entries: FixedBillInputItem[];
    note?: string;
  },
): Promise<void> {
  if (actor.role !== 'super_admin') {
    throw new DomainError('Only Super Admin can add Seat Rent, Service Charge, or Khala Bill.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    throw new DomainError('Select a valid billing date (YYYY-MM-DD).');
  }
  if (!Array.isArray(input.entries) || input.entries.length === 0) {
    throw new DomainError('Add at least one bill amount for a selected member.');
  }
  if (input.entries.length > 90) {
    throw new DomainError('Too many bill items in a single batch (maximum 90).');
  }

  const safeNote = cleanOptionalString(input.note, 200);
  const path = `messes/${messId}/fixedBills`;

  try {
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found.');
      const messData = messSnap.data() as MessDocData;

      let nextSeq = Number(messData.fixedBillSeq ?? 0);
      const authorizedUids =
        Array.isArray(messData.authorizedUids) && messData.authorizedUids.length > 0
          ? messData.authorizedUids.slice(0, 30)
          : [actorUid];

      for (const entry of input.entries) {
        const roundedAmount = Math.round(Number(entry.amount) * 100) / 100;
        if (!entry.memberId || !Number.isFinite(roundedAmount) || roundedAmount <= 0 || roundedAmount > 10_000_000) {
          throw new DomainError('Invalid member bill amount.');
        }
        nextSeq += 1;
        const billId = `bill_${nextSeq}`;
        const payload: Record<string, unknown> = {
          messId,
          date: input.date,
          memberId: entry.memberId,
          billType: entry.billType,
          amount: roundedAmount,
          createdByUid: actorUid,
          authorizedUids,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (safeNote) {
          payload.note = safeNote;
        }
        tx.set(doc(db, 'messes', messId, 'fixedBills', billId), payload);
      }

      tx.update(messRef, {
        fixedBillSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function setMemberFixedBillsPaid(
  messId: string,
  actorUid: string,
  actor: Member,
  input: {
    billIds: string[];
    paid: boolean;
    paymentMethod: FixedBillPaymentMethod;
    paidDate: string;
  },
): Promise<void> {
  if (!canManageMess(actor.role)) {
    throw new DomainError('Only Super Admins or Admins can record bill payments.');
  }
  const uniqueIds = Array.from(new Set(input.billIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new DomainError('No bills found to update for this member.');
  }
  if (input.paymentMethod !== 'cash' && input.paymentMethod !== 'online') {
    throw new DomainError('Select Cash or Online payment method.');
  }
  const safePaidDate = /^\d{4}-\d{2}-\d{2}$/.test(input.paidDate)
    ? input.paidDate
    : getTodayIsoDate();

  const path = `messes/${messId}/fixedBills`;
  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const billId of chunk) {
        const ref = doc(db, 'messes', messId, 'fixedBills', billId);
        if (input.paid) {
          batch.update(ref, {
            paid: true,
            paymentMethod: input.paymentMethod,
            paidDate: safePaidDate,
            paidByUid: actorUid,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(ref, {
            paid: false,
            paymentMethod: deleteField(),
            paidDate: deleteField(),
            paidByUid: deleteField(),
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
    }
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMemberFixedBillsNote(
  messId: string,
  actor: Member,
  input: {
    billIds: string[];
    note: string;
  },
): Promise<void> {
  if (!canManageMess(actor.role)) {
    throw new DomainError('Only Super Admins or Admins can add bill comments.');
  }
  const uniqueIds = Array.from(new Set(input.billIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new DomainError('No bills found to comment on for this member.');
  }
  const safeNote = cleanOptionalString(input.note, 200);
  const path = `messes/${messId}/fixedBills`;
  try {
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const billId of chunk) {
        const ref = doc(db, 'messes', messId, 'fixedBills', billId);
        batch.update(ref, {
          note: safeNote ? safeNote : deleteField(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteFixedBill(
  messId: string,
  actor: Member,
  billId: string,
): Promise<void> {
  if (actor.role !== 'super_admin') {
    throw new DomainError('Only Super Admin can remove fixed bill charges.');
  }
  const path = `messes/${messId}/fixedBills/${billId}`;
  try {
    await deleteDoc(doc(db, 'messes', messId, 'fixedBills', billId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updateMyPhone(uid: string, rawPhone: string): Promise<{ phone?: string }> {
  const trimmed = rawPhone.trim();
  const normalized = trimmed ? normalizePhoneNumber(trimmed) : null;
  if (trimmed && !normalized) {
    throw new DomainError('Enter phone with country code (e.g. +8801712345678).');
  }

  const path = `users/${uid}/private/info`;
  try {
    await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
      phone: normalized ? normalized : deleteField(),
      updatedAt: serverTimestamp(),
    });
    return { phone: normalized ?? undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMyAvatar(
  uid: string,
  messId: string | undefined,
  memberId: string | undefined,
  rawAvatarUrl: string | null,
): Promise<{ avatarUrl?: string }> {
  const check = validateAvatarUrl(rawAvatarUrl);
  if (!check.valid) {
    throw new DomainError(check.error ?? 'Invalid profile picture.');
  }
  const normalized = cleanOptionalString(rawAvatarUrl, 460000);

  const path = `users/${uid}/private/info`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid, 'private', 'info'), {
      avatarUrl: normalized ? normalized : deleteField(),
      updatedAt: serverTimestamp(),
    });
    if (messId && memberId) {
      batch.update(doc(db, 'messes', messId, 'members', memberId), {
        avatarUrl: normalized ? normalized : deleteField(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return { avatarUrl: normalized };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Real-Time Firestore Group Chat
// ---------------------------------------------------------------------------

export function subscribeChatMessages(
  messId: string,
  uid: string,
  onMessages: (messages: ChatMessage[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `messes/${messId}/chatMessages`;
  const q = query(
    collection(db, 'messes', messId, 'chatMessages'),
    where('authorizedUids', 'array-contains', uid),
  );

  return onSnapshot(
    q,
    (snap) => {
      const mapped = snap.docs
        .map((d) => mapChatDoc(d.id, d.data()))
        .sort((a, b) => {
          const t = a.createdAt.localeCompare(b.createdAt);
          if (t !== 0) return t;
          return seqFromDocId(a.id) - seqFromDocId(b.id);
        });
      onMessages(mapped);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function addChatMessage(
  messId: string,
  senderUid: string,
  senderMemberId: string,
  input: { body: string; imageUrl?: string; replyToMessageId?: string },
): Promise<ChatMessage> {
  const check = validateChatMessageInput(input);
  if (!check.valid) {
    throw new DomainError(check.error ?? 'Invalid message.');
  }

  const cleanBody = clampString(input.body, 2000);
  const safeImage = cleanOptionalString(input.imageUrl, 660000);
  const safeReplyId = cleanOptionalString(input.replyToMessageId, 128);
  const sentAt = new Date().toISOString();

  let createdId = '';
  const path = `messes/${messId}/chatMessages`;

  try {
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found.');
      const messData = messSnap.data() as MessDocData;

      const nextSeq = Number(messData.chatSeq ?? 0) + 1;
      createdId = `msg_${nextSeq}`;
      const authorizedUids = Array.isArray(messData.authorizedUids) && messData.authorizedUids.length > 0
        ? messData.authorizedUids.slice(0, 30)
        : [senderUid];

      const payload: Record<string, unknown> = {
        messId,
        senderMemberId,
        senderUid,
        body: cleanBody,
        sentAt,
        authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeImage) payload.imageUrl = safeImage;
      if (safeReplyId) payload.replyToMessageId = safeReplyId;

      tx.set(doc(db, 'messes', messId, 'chatMessages', createdId), payload);
      tx.update(messRef, {
        chatSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  return {
    id: createdId,
    messId,
    senderMemberId,
    body: cleanBody,
    imageUrl: safeImage,
    replyToMessageId: safeReplyId,
    createdAt: sentAt,
  };
}

export async function deleteChatMessage(
  messId: string,
  actor: Member,
  message: ChatMessage,
): Promise<void> {
  if (!canDeleteChatMessage(actor, message)) {
    throw new DomainError('You can only delete your own messages.');
  }
  const path = `messes/${messId}/chatMessages/${message.id}`;
  try {
    await deleteDoc(doc(db, 'messes', messId, 'chatMessages', message.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function restoreChatMessages(
  messId: string,
  actorUid: string,
  actor: Member,
  existingMessages: ChatMessage[],
  validMemberIds: Set<string>,
  rawMessages: ChatMessage[],
): Promise<{ restoredCount: number; skippedCount: number }> {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    throw new DomainError('Backup contains no messages to restore.');
  }
  if (rawMessages.length > 500) {
    throw new DomainError('Backup exceeds the 500-message restore limit per batch.');
  }

  const existingKeys = new Set(
    existingMessages.map((msg) =>
      buildMessageDedupeKey({
        senderMemberId: msg.senderMemberId,
        createdAt: msg.createdAt,
        body: msg.body,
        hasImage: Boolean(msg.imageUrl),
      }),
    ),
  );

  const isManager = canManageMess(actor.role);
  const toInsert: Array<{
    senderMemberId: string;
    body: string;
    imageUrl?: string;
    sentAt: string;
  }> = [];
  let skippedCount = 0;

  for (const item of rawMessages) {
    const body = typeof item?.body === 'string' ? item.body : '';
    const imageUrl = cleanOptionalString(item?.imageUrl, 660000);
    const check = validateChatMessageInput({ body, imageUrl });
    if (!check.valid) {
      skippedCount += 1;
      continue;
    }

    const targetSenderMemberId =
      isManager && item?.senderMemberId && validMemberIds.has(item.senderMemberId)
        ? item.senderMemberId
        : actor.id;

    const parsedTs = typeof item?.createdAt === 'string' ? Date.parse(item.createdAt) : NaN;
    const sentAt = Number.isFinite(parsedTs) ? new Date(parsedTs).toISOString() : new Date().toISOString();

    const key = buildMessageDedupeKey({
      senderMemberId: targetSenderMemberId,
      createdAt: sentAt,
      body,
      hasImage: Boolean(imageUrl),
    });

    if (existingKeys.has(key)) {
      skippedCount += 1;
      continue;
    }
    existingKeys.add(key);

    toInsert.push({
      senderMemberId: targetSenderMemberId,
      body: clampString(body, 2000),
      imageUrl,
      sentAt,
    });
  }

  if (toInsert.length === 0) {
    return { restoredCount: 0, skippedCount };
  }

  const path = `messes/${messId}/chatMessages`;
  try {
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found.');
      const messData = messSnap.data() as MessDocData;
      const authorizedUids = Array.isArray(messData.authorizedUids) && messData.authorizedUids.length > 0
        ? messData.authorizedUids.slice(0, 30)
        : [actorUid];

      let nextSeq = Number(messData.chatSeq ?? 0);
      for (const entry of toInsert) {
        nextSeq += 1;
        const msgId = `msg_${nextSeq}`;
        const payload: Record<string, unknown> = {
          messId,
          senderMemberId: entry.senderMemberId,
          senderUid: actorUid,
          body: entry.body,
          sentAt: entry.sentAt,
          authorizedUids,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (entry.imageUrl) {
          payload.imageUrl = entry.imageUrl;
        }
        tx.set(doc(db, 'messes', messId, 'chatMessages', msgId), payload);
      }

      tx.update(messRef, {
        chatSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof DomainError) throw err;
    handleFirestoreError(err, OperationType.WRITE, path);
  }

  return {
    restoredCount: toInsert.length,
    skippedCount,
  };
}

// ---------------------------------------------------------------------------
// Full-App Cross-Phone Cloud Restore (Workspace + Ledger + Meals + Chat)
// ---------------------------------------------------------------------------

export async function restoreFullAppBackupWorkspace(
  account: UserAccount,
  payload: FullAppBackupPayload,
): Promise<{ mess: MessSummaryItem; state: MessState }> {
  const existingRefs = await listUserMessRefs(account.uid);
  if (existingRefs.length > 0) {
    throw new DomainError(
      'You already belong to a mess. Open your current mess Profile to merge a backup file.',
    );
  }

  const houseName = clampString(payload.houseName, 60) || 'MessLedger House';
  const monthLabel = clampString(payload.monthLabel || getCurrentMonthLabel(), 40);
  const currency: CurrencyCode =
    payload.currency === 'USD' || payload.currency === 'INR' || payload.currency === 'EUR'
      ? payload.currency
      : 'BDT';
  const selectedDate = /^\d{4}-\d{2}-\d{2}$/.test(payload.selectedDate)
    ? payload.selectedDate
    : getTodayIsoDate();

  const primaryMember =
    payload.members.find((m) => m.id === payload.activeMemberId) ??
    payload.members.find((m) => m.role === 'super_admin') ??
    payload.members[0];

  let inviteCode = generateMessInviteCode();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      const existingInvite = await getDoc(doc(db, 'messInvites', inviteCode));
      if (!existingInvite.exists()) break;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `messInvites/${inviteCode}`);
    }
    inviteCode = generateMessInviteCode();
  }

  const messId = generateMessId();
  const primaryNewId = 'mem_1';
  const primaryRoom = clampString(primaryMember?.room || 'Admin Suite', 40);
  const primaryName = clampString(primaryMember?.name || account.name, 80) || 'Super Admin';
  const primaryAvatar =
    cleanOptionalString(account.avatarUrl, 460000) ??
    cleanOptionalString(primaryMember?.avatarUrl, 460000);

  const initialBatch = writeBatch(db);
  initialBatch.set(doc(db, 'messes', messId), {
    inviteCode,
    houseName,
    monthLabel,
    currency,
    selectedDate,
    createdByUid: account.uid,
    authorizedUids: [account.uid],
    memberSeq: 1,
    mealSeq: 0,
    completedDateSeq: 0,
    expenseSeq: 0,
    depositSeq: 0,
    fixedBillSeq: 0,
    chatSeq: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  initialBatch.set(doc(db, 'messInvites', inviteCode), {
    inviteCode,
    messId,
    houseName,
    monthLabel,
    createdByUid: account.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  initialBatch.set(doc(db, 'messes', messId, 'memberUids', account.uid), {
    uid: account.uid,
    messId,
    inviteCode,
    memberId: primaryNewId,
    role: 'super_admin',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  const primaryPayload: Record<string, unknown> = {
    messId,
    uid: account.uid,
    name: primaryName,
    room: primaryRoom,
    role: 'super_admin',
    active: primaryMember ? primaryMember.active : true,
    createdByUid: account.uid,
    authorizedUids: [account.uid],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (primaryAvatar) primaryPayload.avatarUrl = primaryAvatar;
  initialBatch.set(doc(db, 'messes', messId, 'members', primaryNewId), primaryPayload);
  initialBatch.set(doc(db, 'users', account.uid, 'messRefs', messId), {
    uid: account.uid,
    messId,
    inviteCode,
    houseName,
    monthLabel,
    role: 'super_admin',
    myMemberId: primaryNewId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await initialBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messes/${messId}`);
  }

  const memberIdMap = new Map<string, string>();
  if (primaryMember) {
    memberIdMap.set(primaryMember.id, primaryNewId);
  }

  // Restore remaining members strictly matching memberSeq +1 transaction rule
  const remainingMembers = payload.members
    .filter((m) => !primaryMember || m.id !== primaryMember.id)
    .slice(0, 29);

  for (const member of remainingMembers) {
    const cleanName = clampString(member.name, 80);
    const cleanRoom = clampString(member.room || 'Room', 40);
    if (cleanName.length < 2) continue;
    const safeRole: Role = normalizeRole(member.role);
    const safeMemberAvatar = cleanOptionalString(member.avatarUrl, 460000);

    let createdId = '';
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found during restore.');
      const messData = messSnap.data() as MessDocData;
      const nextSeq = Number(messData.memberSeq ?? 1) + 1;
      createdId = `mem_${nextSeq}`;

      const docPayload: Record<string, unknown> = {
        messId,
        uid: '',
        name: cleanName,
        room: cleanRoom,
        role: safeRole,
        active: member.active !== false,
        createdByUid: account.uid,
        authorizedUids: [account.uid],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeMemberAvatar) {
        docPayload.avatarUrl = safeMemberAvatar;
      }

      tx.set(doc(db, 'messes', messId, 'members', createdId), docPayload);
      tx.update(messRef, {
        memberSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
    });

    if (createdId) {
      memberIdMap.set(member.id, createdId);
    }
  }

  // Restore meals and completed dates in safe transaction chunks
  const validCompletedDates = Array.from(
    new Set(payload.completedDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))),
  ).sort();
  const validMeals = payload.meals
    .filter((m) => /^\d{4}-\d{2}-\d{2}$/.test(m.date) && memberIdMap.has(m.memberId))
    .map((m) => ({
      ...m,
      memberId: memberIdMap.get(m.memberId)!,
    }));

  const mealOps: Array<
    | { kind: 'meal'; entry: DailyMealEntry }
    | { kind: 'completed'; date: string }
  > = [
    ...validMeals.map((entry) => ({ kind: 'meal' as const, entry })),
    ...validCompletedDates.map((date) => ({ kind: 'completed' as const, date })),
  ];

  for (let i = 0; i < mealOps.length; i += 350) {
    const chunk = mealOps.slice(i, i + 350);
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found during meal restore.');
      const messData = messSnap.data() as MessDocData;
      let nextMealSeq = Number(messData.mealSeq ?? 0);
      let nextCompSeq = Number(messData.completedDateSeq ?? 0);

      for (const op of chunk) {
        if (op.kind === 'meal') {
          nextMealSeq += 1;
          tx.set(doc(db, 'messes', messId, 'meals', `meal_${nextMealSeq}`), {
            messId,
            date: op.entry.date,
            memberId: op.entry.memberId,
            breakfast: Math.max(0, Math.min(10, Math.round(op.entry.breakfast))),
            lunch: Math.max(0, Math.min(10, Math.round(op.entry.lunch))),
            dinner: Math.max(0, Math.min(10, Math.round(op.entry.dinner))),
            guests: Math.max(0, Math.min(10, Math.round(op.entry.guests))),
            updatedByUid: account.uid,
            authorizedUids: [account.uid],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          nextCompSeq += 1;
          tx.set(doc(db, 'messes', messId, 'completedDates', `comp_${nextCompSeq}`), {
            messId,
            date: op.date,
            completedByUid: account.uid,
            authorizedUids: [account.uid],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.update(messRef, {
        mealSeq: nextMealSeq,
        completedDateSeq: nextCompSeq,
        updatedAt: serverTimestamp(),
      });
    });
  }

  // Restore expenses (oldest first so seq matches chronology; rule requires expenseSeq +1 per write)
  const orderedExpenses = [...payload.expenses].sort((a, b) => a.date.localeCompare(b.date));
  for (const exp of orderedExpenses) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exp.date)) continue;
    const roundedAmount = Math.round(Number(exp.amount) * 100) / 100;
    if (!Number.isFinite(roundedAmount) || roundedAmount <= 0 || roundedAmount > 10_000_000) continue;
    const paidBy = memberIdMap.get(exp.paidByMemberId) ?? primaryNewId;
    const cleanDesc = clampString(exp.description.trim() || 'Daily Bazar', 300);
    const finalDesc = cleanDesc.length >= 2 ? cleanDesc : 'Daily Bazar';
    const safeReceipt =
      exp.receiptUrl && isBazarPhotoWithinRetention(exp.date)
        ? cleanOptionalString(exp.receiptUrl, 660000)
        : undefined;

    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found during bazar restore.');
      const messData = messSnap.data() as MessDocData;
      const nextSeq = Number(messData.expenseSeq ?? 0) + 1;
      const docPayload: Record<string, unknown> = {
        messId,
        date: exp.date,
        description: finalDesc,
        amount: roundedAmount,
        category:
          exp.category === 'protein' || exp.category === 'pantry' || exp.category === 'utilities'
            ? exp.category
            : 'produce',
        paidByMemberId: paidBy,
        source: exp.source === 'pool' ? 'pool' : 'personal',
        status: exp.status === 'pending' ? 'pending' : 'approved',
        deleteRequested: false,
        createdByUid: account.uid,
        authorizedUids: [account.uid],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeReceipt) docPayload.receiptUrl = safeReceipt;

      tx.set(doc(db, 'messes', messId, 'expenses', `exp_${nextSeq}`), docPayload);
      tx.update(messRef, {
        expenseSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
    });
  }

  // Restore deposits (oldest first; rule requires depositSeq +1 per write)
  const orderedDeposits = [...payload.deposits].sort((a, b) => a.date.localeCompare(b.date));
  for (const dep of orderedDeposits) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dep.date)) continue;
    const roundedAmount = Math.round(Number(dep.amount) * 100) / 100;
    if (!Number.isFinite(roundedAmount) || roundedAmount <= 0 || roundedAmount > 10_000_000) continue;
    const depMemberId = memberIdMap.get(dep.memberId) ?? primaryNewId;
    const safeNote = cleanOptionalString(dep.note, 200);

    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found during deposit restore.');
      const messData = messSnap.data() as MessDocData;
      const nextSeq = Number(messData.depositSeq ?? 0) + 1;
      const docPayload: Record<string, unknown> = {
        messId,
        date: dep.date,
        memberId: depMemberId,
        amount: roundedAmount,
        method: dep.method === 'bank' || dep.method === 'wallet' ? dep.method : 'cash',
        createdByUid: account.uid,
        authorizedUids: [account.uid],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeNote) docPayload.note = safeNote;

      tx.set(doc(db, 'messes', messId, 'deposits', `dep_${nextSeq}`), docPayload);
      tx.update(messRef, {
        depositSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
    });
  }

  // Restore fixed bills (oldest first; rule requires fixedBillSeq <= +100 per write)
  const orderedFixedBills = [...(payload.fixedBills ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 0; i < orderedFixedBills.length; i += 80) {
    const chunk = orderedFixedBills.slice(i, i + 80);
    await runTransaction(db, async (tx) => {
      const messRef = doc(db, 'messes', messId);
      const messSnap = await tx.get(messRef);
      if (!messSnap.exists()) throw new DomainError('Mess not found during bill restore.');
      const messData = messSnap.data() as MessDocData;
      let nextSeq = Number(messData.fixedBillSeq ?? 0);
      let wroteAny = false;

      for (const bill of chunk) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(bill.date)) continue;
        const roundedAmount = Math.round(Number(bill.amount) * 100) / 100;
        if (!Number.isFinite(roundedAmount) || roundedAmount <= 0 || roundedAmount > 10_000_000) continue;
        const targetMemberId = memberIdMap.get(bill.memberId) ?? primaryNewId;
        const safeNote = cleanOptionalString(bill.note, 200);
        nextSeq += 1;
        wroteAny = true;
        const docPayload: Record<string, unknown> = {
          messId,
          date: bill.date,
          memberId: targetMemberId,
          billType:
            bill.billType === 'service_charge' || bill.billType === 'khala_bill'
              ? bill.billType
              : 'seat_rent',
          amount: roundedAmount,
          createdByUid: account.uid,
          authorizedUids: [account.uid],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (safeNote) docPayload.note = safeNote;
        if (bill.paid) {
          docPayload.paid = true;
          docPayload.paymentMethod = bill.paymentMethod === 'online' ? 'online' : 'cash';
          docPayload.paidDate =
            bill.paidDate && /^\d{4}-\d{2}-\d{2}$/.test(bill.paidDate) ? bill.paidDate : bill.date;
          docPayload.paidByUid = account.uid;
        }
        tx.set(doc(db, 'messes', messId, 'fixedBills', `bill_${nextSeq}`), docPayload);
      }

      if (wroteAny) {
        tx.update(messRef, {
          fixedBillSeq: nextSeq,
          updatedAt: serverTimestamp(),
        });
      }
    });
  }

  // Restore chat history in batches of 400
  const validMemberIds = new Set(memberIdMap.values());
  const actorMember: Member = {
    id: primaryNewId,
    uid: account.uid,
    name: primaryName,
    room: primaryRoom,
    role: 'super_admin',
    active: true,
  };
  const remappedMessages: ChatMessage[] = payload.chatMessages.map((msg) => ({
    ...msg,
    messId,
    senderMemberId: memberIdMap.get(msg.senderMemberId) ?? primaryNewId,
  }));

  for (let i = 0; i < remappedMessages.length; i += 400) {
    const slice = remappedMessages.slice(i, i + 400);
    await restoreChatMessages(messId, account.uid, actorMember, [], validMemberIds, slice);
  }

  const state = await fetchMessStateOnce(messId, account);
  const mess: MessSummaryItem = {
    id: messId,
    inviteCode,
    houseName: state.houseName,
    monthLabel: state.monthLabel,
    currency: state.currency,
    selectedDate: state.selectedDate,
    role: 'super_admin',
    memberCount: state.members.length,
    myMemberId: primaryNewId,
  };

  return { mess, state };
}

export async function mergeFullAppBackupIntoMess(params: {
  messId: string;
  actorUid: string;
  actor: Member;
  currentState: MessState;
  currentMessages: ChatMessage[];
  payload: FullAppBackupPayload;
}): Promise<string> {
  const { messId, actorUid, actor, currentState, currentMessages, payload } = params;
  if (!canManageMess(actor.role)) {
    throw new DomainError('Only Managers or Super Admins can merge a full app backup into this mess.');
  }

  const memberIdMap = new Map<string, string>();
  const currentMembersByName = new Map(
    currentState.members.map((m) => [m.name.trim().toLowerCase(), m.id]),
  );
  const currentMemberIds = new Set(currentState.members.map((m) => m.id));

  let addedMembers = 0;
  for (const backupMember of payload.members) {
    const matchedByName = currentMembersByName.get(backupMember.name.trim().toLowerCase());
    if (matchedByName) {
      memberIdMap.set(backupMember.id, matchedByName);
      continue;
    }
    if (currentState.members.length + addedMembers < 30) {
      const created = await addMember(messId, actorUid, actor, {
        name: backupMember.name,
        room: backupMember.room,
        role: actor.role === 'super_admin' ? backupMember.role : 'member',
      });
      memberIdMap.set(backupMember.id, created.id);
      currentMemberIds.add(created.id);
      currentMembersByName.set(created.name.trim().toLowerCase(), created.id);
      addedMembers += 1;
    } else {
      memberIdMap.set(backupMember.id, actor.id);
    }
  }

  const existingMealKeys = new Set(
    currentState.meals.map((m) => `${m.date}|${m.memberId}`),
  );
  const mealsByDate = new Map<string, DayMealInputItem[]>();
  let addedMeals = 0;
  for (const m of payload.meals) {
    const mappedMemberId = memberIdMap.get(m.memberId);
    if (!mappedMemberId || existingMealKeys.has(`${m.date}|${mappedMemberId}`)) continue;
    existingMealKeys.add(`${m.date}|${mappedMemberId}`);
    const list = mealsByDate.get(m.date) ?? [];
    list.push({
      memberId: mappedMemberId,
      breakfast: m.breakfast,
      lunch: m.lunch,
      dinner: m.dinner,
      guests: m.guests,
    });
    mealsByDate.set(m.date, list);
    addedMeals += 1;
  }

  const completedSet = new Set(payload.completedDates);
  for (const [date, entries] of mealsByDate.entries()) {
    await saveDayMeals(messId, actorUid, actor, {
      date,
      entries,
      markComplete: completedSet.has(date),
    });
  }

  const existingExpenseKeys = new Set(
    currentState.expenses.map(
      (e) => `${e.date}|${e.description.trim().toLowerCase()}|${e.amount}|${e.paidByMemberId}`,
    ),
  );
  let addedExpenses = 0;
  for (const exp of payload.expenses) {
    const mappedPayer = memberIdMap.get(exp.paidByMemberId) ?? actor.id;
    const key = `${exp.date}|${exp.description.trim().toLowerCase()}|${exp.amount}|${mappedPayer}`;
    if (existingExpenseKeys.has(key)) continue;
    existingExpenseKeys.add(key);
    await addExpense(messId, actorUid, actor, {
      date: exp.date,
      description: exp.description,
      amount: exp.amount,
      category: exp.category,
      paidByMemberId: mappedPayer,
      source: exp.source,
      receiptUrl: exp.receiptUrl,
    });
    addedExpenses += 1;
  }

  const existingDepositKeys = new Set(
    currentState.deposits.map((d) => `${d.date}|${d.memberId}|${d.amount}|${d.method}`),
  );
  let addedDeposits = 0;
  for (const dep of payload.deposits) {
    const mappedMember = memberIdMap.get(dep.memberId) ?? actor.id;
    const key = `${dep.date}|${mappedMember}|${dep.amount}|${dep.method}`;
    if (existingDepositKeys.has(key)) continue;
    existingDepositKeys.add(key);
    await addDeposit(messId, actorUid, actor, {
      date: dep.date,
      memberId: mappedMember,
      amount: dep.amount,
      method: dep.method,
      note: dep.note,
    });
    addedDeposits += 1;
  }

  const existingBillKeys = new Set(
    (currentState.fixedBills ?? []).map((b) => `${b.date}|${b.memberId}|${b.billType}|${b.amount}`),
  );
  const billsToMerge: Array<{ date: string; entry: FixedBillInputItem; note?: string }> = [];
  if (actor.role === 'super_admin') {
    for (const bill of payload.fixedBills ?? []) {
      const mappedMember = memberIdMap.get(bill.memberId) ?? actor.id;
      const key = `${bill.date}|${mappedMember}|${bill.billType}|${bill.amount}`;
      if (existingBillKeys.has(key)) continue;
      existingBillKeys.add(key);
      billsToMerge.push({
        date: bill.date,
        entry: { memberId: mappedMember, billType: bill.billType, amount: bill.amount },
        note: bill.note,
      });
    }
    for (const item of billsToMerge) {
      await addFixedBillsBatch(messId, actorUid, actor, {
        date: item.date,
        entries: [item.entry],
        note: item.note,
      });
    }
  }
  const addedBills = billsToMerge.length;

  let addedMessages = 0;
  if (payload.chatMessages.length > 0) {
    const remapped = payload.chatMessages.map((msg) => ({
      ...msg,
      messId,
      senderMemberId: memberIdMap.get(msg.senderMemberId) ?? actor.id,
    }));
    for (let i = 0; i < remapped.length; i += 400) {
      const slice = remapped.slice(i, i + 400);
      const res = await restoreChatMessages(
        messId,
        actorUid,
        actor,
        currentMessages,
        currentMemberIds,
        slice,
      );
      addedMessages += res.restoredCount;
    }
  }

  return `Restored ${addedMembers} members, ${addedMeals} meal logs, ${addedExpenses} bazar entries, ${addedDeposits} deposits, ${addedBills} fixed bills, and ${addedMessages} chat messages.`;
}
