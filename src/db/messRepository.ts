import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne, or } from 'drizzle-orm';
import type {
  ChatMessage,
  CurrencyCode,
  DailyMealEntry,
  DayMealInputItem,
  Deposit,
  DepositMethod,
  Expense,
  ExpenseCategory,
  Member,
  MessState,
  MessSummaryItem,
  PaymentSource,
  Role,
  UserAccount,
} from '../types/mess.ts';
import {
  canChangeMemberRole,
  canDeleteChatMessage,
  canManageMess,
  generateMessInviteCode,
  getBazarPhotoCutoffDate,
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
} from '../utils/messCalculations.ts';
import { buildMessageDedupeKey } from '../utils/chatBackup.ts';
import { db } from './index.ts';
import {
  chatMessages,
  dailyMeals,
  deposits,
  expenses,
  mealDayCompletions,
  members,
  messes,
  users,
} from './schema.ts';

export class AppError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function mapUserRow(row: typeof users.$inferSelect): UserAccount {
  return {
    uid: row.uid,
    name: row.name,
    email: row.email ?? undefined,
    phone: row.phone ?? undefined,
    avatarUrl: row.avatarUrl ?? undefined,
  };
}

function mapMemberRow(row: typeof members.$inferSelect): Member {
  return {
    id: String(row.id),
    uid: row.uid ?? undefined,
    email: row.email ?? undefined,
    phone: row.phone ?? undefined,
    name: row.name,
    room: row.room,
    role: (row.role === 'super_admin' || row.role === 'manager' ? row.role : 'member') as Role,
    avatarUrl: row.avatarUrl ?? undefined,
    active: row.active,
  };
}

function mapExpenseRow(row: typeof expenses.$inferSelect): Expense {
  return {
    id: String(row.id),
    date: row.date,
    description: row.description,
    amount: Number(row.amount),
    category: row.category as ExpenseCategory,
    paidByMemberId: String(row.paidByMemberId),
    source: (row.source === 'personal' ? 'personal' : 'pool') as PaymentSource,
    status: row.status === 'approved' ? 'approved' : 'pending',
    receiptUrl: row.receiptUrl ?? undefined,
    deleteRequested: row.deleteRequested,
  };
}

function mapDepositRow(row: typeof deposits.$inferSelect): Deposit {
  return {
    id: String(row.id),
    date: row.date,
    memberId: String(row.memberId),
    amount: Number(row.amount),
    method: (row.method === 'bank' || row.method === 'wallet' ? row.method : 'cash') as DepositMethod,
    note: row.note ?? undefined,
  };
}

function mapMealRow(row: typeof dailyMeals.$inferSelect): DailyMealEntry {
  return {
    date: row.date,
    memberId: String(row.memberId),
    breakfast: row.breakfast,
    lunch: row.lunch,
    dinner: row.dinner,
    guests: row.guests,
  };
}

function mapChatMessageRow(row: typeof chatMessages.$inferSelect): ChatMessage {
  return {
    id: String(row.id),
    messId: String(row.messId),
    senderMemberId: String(row.senderMemberId),
    body: row.body,
    imageUrl: row.imageUrl ?? undefined,
    replyToMessageId: row.replyToMessageId ? String(row.replyToMessageId) : undefined,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface AuthUserProfile {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  phone?: string;
  name?: string;
  picture?: string;
}

async function migrateLegacyUidReferences(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  oldUid: string,
  newUid: string,
): Promise<void> {
  if (!oldUid || !newUid || oldUid === newUid) return;

  const oldMemberRows = await tx
    .select()
    .from(members)
    .where(eq(members.uid, oldUid));

  for (const oldRow of oldMemberRows) {
    const existingNewRow = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.messId, oldRow.messId), eq(members.uid, newUid)))
      .limit(1);

    if (existingNewRow.length === 0) {
      await tx
        .update(members)
        .set({ uid: newUid })
        .where(eq(members.id, oldRow.id));
    }
  }

  await tx
    .update(messes)
    .set({ createdByUid: newUid, updatedAt: new Date() })
    .where(eq(messes.createdByUid, oldUid));
}

export async function syncAuthAccount(profile: AuthUserProfile): Promise<UserAccount> {
  const normalizedEmail = profile.email ? profile.email.trim().toLowerCase() : null;
  const normalizedPhone = profile.phone ? normalizePhoneNumber(profile.phone) : null;
  const displayName =
    profile.name?.trim() || (normalizedEmail ? normalizedEmail.split('@')[0] : 'Housemate');

  try {
    const existingUsers = await db
      .select()
      .from(users)
      .where(eq(users.uid, profile.uid))
      .limit(1);

    let accountRow: typeof users.$inferSelect;

    if (existingUsers.length > 0) {
      const current = existingUsers[0];

      // If this account was freshly created on a new Firebase project and has no messes yet,
      // re-link any verified legacy account with the same email so existing messes are preserved.
      if (normalizedEmail && profile.emailVerified) {
        const legacyMatches = await db
          .select()
          .from(users)
          .where(and(eq(users.email, normalizedEmail), ne(users.uid, profile.uid)));

        if (legacyMatches.length > 0) {
          const currentMemberships = await db
            .select({ id: members.id })
            .from(members)
            .where(eq(members.uid, profile.uid))
            .limit(1);

          if (currentMemberships.length === 0) {
            await db.transaction(async (tx) => {
              let mergedPhone = current.phone;
              let mergedAvatar = current.avatarUrl;
              let mergedName = current.name;

              for (const legacy of legacyMatches) {
                await migrateLegacyUidReferences(tx, legacy.uid, profile.uid);
                if (!mergedPhone && legacy.phone) mergedPhone = legacy.phone;
                if (!mergedAvatar && legacy.avatarUrl) mergedAvatar = legacy.avatarUrl;
                if ((!mergedName || mergedName === 'Housemate') && legacy.name) {
                  mergedName = legacy.name;
                }
                await tx.delete(users).where(eq(users.id, legacy.id));
              }

              await tx
                .update(users)
                .set({
                  phone: mergedPhone,
                  avatarUrl: mergedAvatar,
                  name: mergedName,
                  updatedAt: new Date(),
                })
                .where(eq(users.id, current.id));
            });

            const [refreshed] = await db
              .select()
              .from(users)
              .where(eq(users.id, current.id))
              .limit(1);
            if (refreshed) {
              existingUsers[0] = refreshed;
            }
          }
        }
      }

      const activeCurrent = existingUsers[0];
      let nextPhone = activeCurrent.phone;
      if (normalizedPhone && !activeCurrent.phone) {
        const phoneOwner = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.phone, normalizedPhone), ne(users.id, activeCurrent.id)))
          .limit(1);
        if (phoneOwner.length === 0) {
          nextPhone = normalizedPhone;
        }
      }

      const nextName =
        profile.name?.trim() && (!activeCurrent.name || activeCurrent.name === 'Housemate')
          ? profile.name.trim()
          : activeCurrent.name;

      if (
        (normalizedEmail && activeCurrent.email !== normalizedEmail) ||
        (profile.picture && !activeCurrent.avatarUrl) ||
        nextPhone !== activeCurrent.phone ||
        nextName !== activeCurrent.name
      ) {
        const [updated] = await db
          .update(users)
          .set({
            email: normalizedEmail ?? activeCurrent.email,
            phone: nextPhone,
            name: nextName,
            avatarUrl: activeCurrent.avatarUrl || profile.picture || null,
            updatedAt: new Date(),
          })
          .where(eq(users.id, activeCurrent.id))
          .returning();
        accountRow = updated ?? activeCurrent;
      } else {
        accountRow = activeCurrent;
      }
    } else if (normalizedEmail && profile.emailVerified) {
      const legacyUsers = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      if (legacyUsers.length > 0) {
        const legacy = legacyUsers[0];
        let nextPhone = legacy.phone;
        if (normalizedPhone && !legacy.phone) {
          const phoneOwner = await db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.phone, normalizedPhone), ne(users.id, legacy.id)))
            .limit(1);
          if (phoneOwner.length === 0) {
            nextPhone = normalizedPhone;
          }
        }

        const nextName =
          profile.name?.trim() && (!legacy.name || legacy.name === 'Housemate')
            ? profile.name.trim()
            : legacy.name;

        accountRow = await db.transaction(async (tx) => {
          await migrateLegacyUidReferences(tx, legacy.uid, profile.uid);
          const [migrated] = await tx
            .update(users)
            .set({
              uid: profile.uid,
              phone: nextPhone,
              name: nextName,
              avatarUrl: legacy.avatarUrl || profile.picture || null,
              updatedAt: new Date(),
            })
            .where(eq(users.id, legacy.id))
            .returning();
          return migrated;
        });
      } else {
        let safePhone: string | null = null;
        if (normalizedPhone) {
          const phoneOwner = await db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.phone, normalizedPhone))
            .limit(1);
          if (phoneOwner.length === 0) {
            safePhone = normalizedPhone;
          }
        }

        const [created] = await db
          .insert(users)
          .values({
            uid: profile.uid,
            email: normalizedEmail,
            phone: safePhone,
            name: displayName,
            avatarUrl: profile.picture ?? null,
          })
          .onConflictDoUpdate({
            target: users.uid,
            set: {
              email: normalizedEmail,
              avatarUrl: profile.picture ?? undefined,
              updatedAt: new Date(),
            },
          })
          .returning();
        accountRow = created;
      }
    } else {
      let safePhone: string | null = null;
      if (normalizedPhone) {
        const phoneOwner = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.phone, normalizedPhone))
          .limit(1);
        if (phoneOwner.length === 0) {
          safePhone = normalizedPhone;
        }
      }

      const [created] = await db
        .insert(users)
        .values({
          uid: profile.uid,
          email: normalizedEmail,
          phone: safePhone,
          name: displayName,
          avatarUrl: profile.picture ?? null,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: normalizedEmail,
            avatarUrl: profile.picture ?? undefined,
            updatedAt: new Date(),
          },
        })
        .returning();
      accountRow = created;
    }

    // Claim any pre-added member invitations across all messes matching email or phone
    const claimConditions = [];
    if (accountRow.email) claimConditions.push(eq(members.email, accountRow.email));
    if (accountRow.phone) claimConditions.push(eq(members.phone, accountRow.phone));

    if (claimConditions.length > 0) {
      const pendingInvites = await db
        .select()
        .from(members)
        .where(
          and(
            isNull(members.uid),
            claimConditions.length === 1 ? claimConditions[0] : or(...claimConditions),
          ),
        );

      for (const invite of pendingInvites) {
        const alreadyInMess = await db
          .select({ id: members.id })
          .from(members)
          .where(and(eq(members.messId, invite.messId), eq(members.uid, accountRow.uid)))
          .limit(1);

        if (alreadyInMess.length === 0) {
          let invitePhone = invite.phone;
          if (!invitePhone && accountRow.phone) {
            const phoneClash = await db
              .select({ id: members.id })
              .from(members)
              .where(
                and(
                  eq(members.messId, invite.messId),
                  eq(members.phone, accountRow.phone),
                  ne(members.id, invite.id),
                ),
              )
              .limit(1);
            if (phoneClash.length === 0) {
              invitePhone = accountRow.phone;
            }
          }

          let inviteEmail = invite.email;
          if (!inviteEmail && accountRow.email) {
            const emailClash = await db
              .select({ id: members.id })
              .from(members)
              .where(
                and(
                  eq(members.messId, invite.messId),
                  eq(members.email, accountRow.email),
                  ne(members.id, invite.id),
                ),
              )
              .limit(1);
            if (emailClash.length === 0) {
              inviteEmail = accountRow.email;
            }
          }

          await db
            .update(members)
            .set({
              uid: accountRow.uid,
              email: inviteEmail,
              phone: invitePhone,
              avatarUrl: invite.avatarUrl || accountRow.avatarUrl || null,
            })
            .where(eq(members.id, invite.id));
        }
      }
    }

    // Sync missing phone/avatar on already-linked memberships
    if (accountRow.phone || accountRow.avatarUrl) {
      const linkedRows = await db
        .select()
        .from(members)
        .where(eq(members.uid, accountRow.uid));

      for (const row of linkedRows) {
        let nextPhone = row.phone;
        if (!row.phone && accountRow.phone) {
          const clash = await db
            .select({ id: members.id })
            .from(members)
            .where(
              and(
                eq(members.messId, row.messId),
                eq(members.phone, accountRow.phone),
                ne(members.id, row.id),
              ),
            )
            .limit(1);
          if (clash.length === 0) {
            nextPhone = accountRow.phone;
          }
        }
        const nextAvatar = row.avatarUrl || accountRow.avatarUrl || null;
        if (nextPhone !== row.phone || nextAvatar !== row.avatarUrl) {
          await db
            .update(members)
            .set({ phone: nextPhone, avatarUrl: nextAvatar })
            .where(eq(members.id, row.id));
        }
      }
    }

    return mapUserRow(accountRow);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to sync authenticated account:', error);
    throw new Error('Failed to authenticate account.', { cause: error });
  }
}

export async function listUserMesses(uid: string): Promise<MessSummaryItem[]> {
  try {
    const memberships = await db
      .select()
      .from(members)
      .where(eq(members.uid, uid))
      .orderBy(asc(members.messId));

    if (memberships.length === 0) return [];

    const messIds = memberships.map((m) => m.messId);
    const [messRows, allMemberRows] = await Promise.all([
      db.select().from(messes).where(inArray(messes.id, messIds)).orderBy(asc(messes.id)),
      db.select({ messId: members.messId }).from(members).where(inArray(members.messId, messIds)),
    ]);

    const countByMess = new Map<number, number>();
    for (const row of allMemberRows) {
      countByMess.set(row.messId, (countByMess.get(row.messId) ?? 0) + 1);
    }

    const memberByMess = new Map(memberships.map((m) => [m.messId, m]));

    return messRows
      .map((mess): MessSummaryItem | null => {
        const myMembership = memberByMess.get(mess.id);
        if (!myMembership) return null;
        const role = (
          myMembership.role === 'super_admin' || myMembership.role === 'manager'
            ? myMembership.role
            : 'member'
        ) as Role;
        return {
          id: String(mess.id),
          inviteCode: mess.inviteCode,
          houseName: mess.houseName,
          monthLabel: mess.monthLabel,
          currency: 'BDT',
          selectedDate: mess.selectedDate,
          role,
          memberCount: countByMess.get(mess.id) ?? 1,
          myMemberId: String(myMembership.id),
        };
      })
      .filter((item): item is MessSummaryItem => item !== null);
  } catch (error) {
    console.error('Failed to list user messes:', error);
    throw new Error('Failed to load your messes.', { cause: error });
  }
}

export async function createMessWorkspace(
  account: UserAccount,
  input: { houseName: string; room?: string; monthLabel?: string },
): Promise<{ mess: MessSummaryItem; state: MessState }> {
  const check = validateCreateMessInput(input);
  if (!check.valid) {
    throw new AppError(400, check.error ?? 'Invalid mess details.');
  }

  const houseName = input.houseName.trim();
  const room = input.room?.trim() || 'Admin Suite';
  const monthLabel = input.monthLabel?.trim() || getCurrentMonthLabel();
  const selectedDate = getTodayIsoDate();

  try {
    const existingMembership = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.uid, account.uid))
      .limit(1);

    if (existingMembership.length > 0) {
      throw new AppError(409, 'You already belong to a mess and cannot open a new one.');
    }

    return await db.transaction(async (tx) => {
      let inviteCode = generateMessInviteCode();
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const collision = await tx
          .select({ id: messes.id })
          .from(messes)
          .where(eq(messes.inviteCode, inviteCode))
          .limit(1);
        if (collision.length === 0) break;
        inviteCode = generateMessInviteCode();
      }

      const [createdMess] = await tx
        .insert(messes)
        .values({
          inviteCode,
          houseName,
          monthLabel,
          currency: 'BDT',
          selectedDate,
          createdByUid: account.uid,
        })
        .returning();

      const [creatorMember] = await tx
        .insert(members)
        .values({
          messId: createdMess.id,
          uid: account.uid,
          email: account.email ?? null,
          phone: account.phone ?? null,
          name: account.name,
          room,
          role: 'super_admin',
          avatarUrl: account.avatarUrl ?? null,
          active: true,
        })
        .returning();

      const mappedMember = mapMemberRow(creatorMember);

      const messSummary: MessSummaryItem = {
        id: String(createdMess.id),
        inviteCode: createdMess.inviteCode,
        houseName: createdMess.houseName,
        monthLabel: createdMess.monthLabel,
        currency: 'BDT',
        selectedDate: createdMess.selectedDate,
        role: 'super_admin',
        memberCount: 1,
        myMemberId: mappedMember.id,
      };

      const state: MessState = {
        messId: String(createdMess.id),
        inviteCode: createdMess.inviteCode,
        houseName: createdMess.houseName,
        monthLabel: createdMess.monthLabel,
        currency: 'BDT',
        activeMemberId: mappedMember.id,
        selectedDate: createdMess.selectedDate,
        completedDates: [],
        members: [mappedMember],
        meals: [],
        expenses: [],
        deposits: [],
      };

      return { mess: messSummary, state };
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to create mess workspace:', error);
    throw new Error('Failed to create mess.', { cause: error });
  }
}

export async function joinMessByCode(
  account: UserAccount,
  input: { inviteCode: string; room?: string },
): Promise<{ mess: MessSummaryItem; state: MessState }> {
  const check = validateJoinMessInput(input);
  if (!check.valid) {
    throw new AppError(400, check.error ?? 'Invalid Mess ID.');
  }

  const normalizedCode = normalizeMessInviteCode(input.inviteCode);
  const room = input.room?.trim() || 'House Suite';

  try {
    const existingMembership = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.uid, account.uid))
      .limit(1);

    if (existingMembership.length > 0) {
      throw new AppError(409, 'You already belong to a mess and cannot join another one.');
    }

    const foundMesses = await db
      .select()
      .from(messes)
      .where(eq(messes.inviteCode, normalizedCode))
      .limit(1);

    if (foundMesses.length === 0) {
      throw new AppError(404, 'No mess found with that Mess ID. Please check and try again.');
    }

    const targetMess = foundMesses[0];

    const joinedMember = await db.transaction(async (tx) => {
      const claimConditions = [];
      if (account.email) claimConditions.push(eq(members.email, account.email));
      if (account.phone) claimConditions.push(eq(members.phone, account.phone));

      if (claimConditions.length > 0) {
        const preInvited = await tx
          .select()
          .from(members)
          .where(
            and(
              eq(members.messId, targetMess.id),
              isNull(members.uid),
              claimConditions.length === 1 ? claimConditions[0] : or(...claimConditions),
            ),
          )
          .limit(1);

        if (preInvited.length > 0) {
          const invite = preInvited[0];
          const [claimed] = await tx
            .update(members)
            .set({
              uid: account.uid,
              email: invite.email ?? account.email ?? null,
              phone: invite.phone ?? account.phone ?? null,
              avatarUrl: invite.avatarUrl || account.avatarUrl || null,
            })
            .where(eq(members.id, invite.id))
            .returning();
          return claimed;
        }
      }

      const [created] = await tx
        .insert(members)
        .values({
          messId: targetMess.id,
          uid: account.uid,
          email: account.email ?? null,
          phone: account.phone ?? null,
          name: account.name,
          room,
          role: 'member',
          avatarUrl: account.avatarUrl ?? null,
          active: true,
        })
        .returning();

      return created;
    });

    const state = await getFullMessState(targetMess.id, String(joinedMember.id));
    const role = (
      joinedMember.role === 'super_admin' || joinedMember.role === 'manager'
        ? joinedMember.role
        : 'member'
    ) as Role;

    const messSummary: MessSummaryItem = {
      id: String(targetMess.id),
      inviteCode: targetMess.inviteCode,
      houseName: targetMess.houseName,
      monthLabel: targetMess.monthLabel,
      currency: 'BDT',
      selectedDate: targetMess.selectedDate,
      role,
      memberCount: state.members.length,
      myMemberId: String(joinedMember.id),
    };

    return { mess: messSummary, state };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to join mess by Mess ID:', error);
    throw new Error('Failed to join mess.', { cause: error });
  }
}

export async function requireMessMembership(
  messIdRaw: string,
  uid: string,
): Promise<{ messId: number; actor: Member }> {
  const messId = Number(messIdRaw);
  if (!Number.isInteger(messId) || messId <= 0) {
    throw new AppError(400, 'Invalid mess ID.');
  }

  try {
    const rows = await db
      .select()
      .from(members)
      .where(and(eq(members.messId, messId), eq(members.uid, uid)))
      .limit(1);

    if (rows.length === 0) {
      throw new AppError(403, 'You are not a member of this mess.');
    }

    return { messId, actor: mapMemberRow(rows[0]) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to verify mess membership:', error);
    throw new Error('Failed to verify mess membership.', { cause: error });
  }
}

export async function pruneExpiredBazarPhotos(messId?: number, now = new Date()): Promise<void> {
  const cutoffDate = getBazarPhotoCutoffDate(now);
  try {
    const conditions = [isNotNull(expenses.receiptUrl), lt(expenses.date, cutoffDate)];
    if (messId !== undefined) {
      conditions.push(eq(expenses.messId, messId));
    }
    await db
      .update(expenses)
      .set({ receiptUrl: null })
      .where(and(...conditions));
  } catch (error) {
    console.error('Failed to prune expired bazar photos:', error);
  }
}

export async function getFullMessState(messId: number, activeMemberId: string): Promise<MessState> {
  try {
    await pruneExpiredBazarPhotos(messId);

    const [messRows, memberRows, mealRows, completionRows, expenseRows, depositRows] =
      await Promise.all([
        db.select().from(messes).where(eq(messes.id, messId)).limit(1),
        db.select().from(members).where(eq(members.messId, messId)).orderBy(asc(members.id)),
        db.select().from(dailyMeals).where(eq(dailyMeals.messId, messId)),
        db.select().from(mealDayCompletions).where(eq(mealDayCompletions.messId, messId)),
        db.select().from(expenses).where(eq(expenses.messId, messId)).orderBy(desc(expenses.id)),
        db.select().from(deposits).where(eq(deposits.messId, messId)).orderBy(desc(deposits.id)),
      ]);

    const mess = messRows[0];
    if (!mess) {
      throw new AppError(404, 'Mess not found.');
    }

    const mappedMembers = memberRows.map(mapMemberRow);
    const resolvedActiveId = mappedMembers.some((m) => m.id === activeMemberId)
      ? activeMemberId
      : (mappedMembers[0]?.id ?? '');

    return {
      messId: String(mess.id),
      inviteCode: mess.inviteCode,
      houseName: mess.houseName,
      monthLabel: mess.monthLabel,
      currency: 'BDT' as CurrencyCode,
      activeMemberId: resolvedActiveId,
      selectedDate: mess.selectedDate,
      completedDates: completionRows.map((c) => c.date).sort(),
      members: mappedMembers,
      meals: mealRows.map(mapMealRow),
      expenses: expenseRows.map(mapExpenseRow),
      deposits: depositRows.map(mapDepositRow),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to load mess state:', error);
    throw new Error('Failed to load mess ledger.', { cause: error });
  }
}

export async function updateSelectedDate(messId: number, selectedDate: string): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) {
    throw new AppError(400, 'Invalid date format.');
  }
  try {
    const [updated] = await db
      .update(messes)
      .set({ selectedDate, updatedAt: new Date() })
      .where(eq(messes.id, messId))
      .returning();
    if (!updated) {
      throw new AppError(404, 'Mess not found.');
    }
    return selectedDate;
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to update selected date:', error);
    throw new Error('Failed to update selected date.', { cause: error });
  }
}

export async function updateMyPhone(uid: string, rawPhone: string): Promise<{ phone?: string }> {
  const trimmed = rawPhone.trim();
  const normalized = trimmed ? normalizePhoneNumber(trimmed) : null;
  if (trimmed && !normalized) {
    throw new AppError(400, 'Enter phone with country code (e.g. +8801712345678).');
  }

  try {
    if (normalized) {
      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.phone, normalized), ne(users.uid, uid)))
        .limit(1);
      if (existing.length > 0) {
        throw new AppError(409, 'This phone number is already linked to another account.');
      }
    }

    await db
      .update(users)
      .set({ phone: normalized, updatedAt: new Date() })
      .where(eq(users.uid, uid));

    const myMemberships = await db.select().from(members).where(eq(members.uid, uid));
    for (const m of myMemberships) {
      if (normalized) {
        const clash = await db
          .select({ id: members.id })
          .from(members)
          .where(
            and(
              eq(members.messId, m.messId),
              eq(members.phone, normalized),
              ne(members.id, m.id),
            ),
          )
          .limit(1);
        if (clash.length > 0) continue;
      }
      await db.update(members).set({ phone: normalized }).where(eq(members.id, m.id));
    }

    return { phone: normalized ?? undefined };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to update user phone:', error);
    throw new Error('Failed to save phone number.', { cause: error });
  }
}

export async function updateMyAvatar(
  uid: string,
  rawAvatarUrl: string | null,
): Promise<{ avatarUrl?: string }> {
  const check = validateAvatarUrl(rawAvatarUrl);
  if (!check.valid) {
    throw new AppError(400, check.error ?? 'Invalid profile picture.');
  }
  const normalized = rawAvatarUrl && rawAvatarUrl.trim() ? rawAvatarUrl.trim() : null;

  try {
    await db
      .update(users)
      .set({ avatarUrl: normalized, updatedAt: new Date() })
      .where(eq(users.uid, uid));

    await db
      .update(members)
      .set({ avatarUrl: normalized })
      .where(eq(members.uid, uid));

    return { avatarUrl: normalized ?? undefined };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to update user avatar:', error);
    throw new Error('Failed to save profile picture.', { cause: error });
  }
}

export async function findAccountForRecovery(
  rawEmail: string,
  rawPhone: string,
): Promise<{ uid?: string; email?: string; name: string; memberId?: string } | null> {
  const normalizedEmail = rawEmail.trim().toLowerCase();
  const normalizedPhone = normalizePhoneNumber(rawPhone);
  if (!normalizedEmail || !normalizedPhone) return null;

  try {
    const userRows = await db
      .select()
      .from(users)
      .where(and(eq(users.email, normalizedEmail), eq(users.phone, normalizedPhone)))
      .limit(1);

    if (userRows.length > 0) {
      return {
        uid: userRows[0].uid,
        email: userRows[0].email ?? normalizedEmail,
        name: userRows[0].name,
      };
    }

    const memberRows = await db
      .select()
      .from(members)
      .where(and(eq(members.email, normalizedEmail), eq(members.phone, normalizedPhone)))
      .limit(1);

    if (memberRows.length > 0) {
      return {
        uid: memberRows[0].uid ?? undefined,
        email: memberRows[0].email ?? normalizedEmail,
        name: memberRows[0].name,
        memberId: String(memberRows[0].id),
      };
    }

    return null;
  } catch (error) {
    console.error('Failed to verify recovery email and phone:', error);
    throw new Error('Failed to verify recovery details.', { cause: error });
  }
}

export async function verifyRecoveryMatch(rawEmail: string, rawPhone: string): Promise<boolean> {
  const account = await findAccountForRecovery(rawEmail, rawPhone);
  return account !== null;
}

export async function linkMemberUid(memberId: string, uid: string): Promise<void> {
  const numId = Number(memberId);
  if (!Number.isInteger(numId) || numId <= 0) return;
  try {
    await db.update(members).set({ uid }).where(eq(members.id, numId));
  } catch (error) {
    console.error('Failed to link member UID:', error);
    throw new Error('Failed to link member account.', { cause: error });
  }
}

export async function addMember(
  messId: number,
  actor: Member,
  input: { name: string; room: string; email?: string; phone?: string; role?: Role },
): Promise<Member> {
  if (!canManageMess(actor.role)) {
    throw new AppError(403, 'Only Managers or Super Admins can add housemates.');
  }

  const check = validateMemberInput(input);
  if (!check.valid) {
    throw new AppError(400, check.error ?? 'Invalid housemate details.');
  }

  const requestedRole: Role =
    input.role === 'super_admin' || input.role === 'manager' || input.role === 'member'
      ? input.role
      : 'member';

  if (requestedRole !== 'member' && actor.role !== 'super_admin') {
    throw new AppError(403, 'Only a Super Admin can assign elevated roles.');
  }

  const normalizedEmail = input.email?.trim() ? input.email.trim().toLowerCase() : null;
  const normalizedPhone = input.phone?.trim() ? normalizePhoneNumber(input.phone) : null;

  try {
    if (normalizedEmail) {
      const existing = await db
        .select({ id: members.id })
        .from(members)
        .where(and(eq(members.messId, messId), eq(members.email, normalizedEmail)))
        .limit(1);
      if (existing.length > 0) {
        throw new AppError(409, 'A housemate with this email already exists in this mess.');
      }
    }

    if (normalizedPhone) {
      const existingPhone = await db
        .select({ id: members.id })
        .from(members)
        .where(and(eq(members.messId, messId), eq(members.phone, normalizedPhone)))
        .limit(1);
      if (existingPhone.length > 0) {
        throw new AppError(409, 'A housemate with this phone number already exists in this mess.');
      }
    }

    // If an account already exists in `users` with matching email/phone, link immediately
    let matchedUid: string | null = null;
    let matchedAvatar: string | null = null;
    const userLookupConditions = [];
    if (normalizedEmail) userLookupConditions.push(eq(users.email, normalizedEmail));
    if (normalizedPhone) userLookupConditions.push(eq(users.phone, normalizedPhone));

    if (userLookupConditions.length > 0) {
      const existingAccount = await db
        .select()
        .from(users)
        .where(
          userLookupConditions.length === 1
            ? userLookupConditions[0]
            : or(...userLookupConditions),
        )
        .limit(1);

      if (existingAccount.length > 0) {
        const candidate = existingAccount[0];
        const uidTakenInMess = await db
          .select({ id: members.id })
          .from(members)
          .where(and(eq(members.messId, messId), eq(members.uid, candidate.uid)))
          .limit(1);
        if (uidTakenInMess.length === 0) {
          matchedUid = candidate.uid;
          matchedAvatar = candidate.avatarUrl;
        }
      }
    }

    const [created] = await db
      .insert(members)
      .values({
        messId,
        uid: matchedUid,
        name: input.name.trim(),
        room: input.room.trim(),
        email: normalizedEmail,
        phone: normalizedPhone,
        role: requestedRole,
        avatarUrl: matchedAvatar,
        active: true,
      })
      .returning();

    return mapMemberRow(created);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to add housemate:', error);
    throw new Error('Failed to add housemate.', { cause: error });
  }
}

export async function updateMemberRole(
  messId: number,
  actor: Member,
  targetMemberId: string,
  nextRole: Role,
): Promise<Member> {
  const targetNumId = Number(targetMemberId);
  if (!Number.isInteger(targetNumId) || targetNumId <= 0) {
    throw new AppError(400, 'Invalid member ID.');
  }

  try {
    const allMemberRows = await db
      .select()
      .from(members)
      .where(eq(members.messId, messId))
      .orderBy(asc(members.id));
    const allMembers = allMemberRows.map(mapMemberRow);
    const validation = canChangeMemberRole(actor.role, allMembers, targetMemberId, nextRole);
    if (!validation.valid) {
      throw new AppError(
        actor.role !== 'super_admin' ? 403 : 400,
        validation.error ?? 'Role update not permitted.',
      );
    }

    const [updated] = await db
      .update(members)
      .set({ role: nextRole })
      .where(and(eq(members.id, targetNumId), eq(members.messId, messId)))
      .returning();

    if (!updated) {
      throw new AppError(404, 'Housemate not found in this mess.');
    }

    return mapMemberRow(updated);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to update member role:', error);
    throw new Error('Failed to update member role.', { cause: error });
  }
}

export async function toggleMemberActive(
  messId: number,
  actor: Member,
  targetMemberId: string,
): Promise<Member> {
  if (!canManageMess(actor.role)) {
    throw new AppError(403, 'Only Managers or Super Admins can pause or resume housemates.');
  }
  const targetNumId = Number(targetMemberId);
  if (!Number.isInteger(targetNumId) || targetNumId <= 0) {
    throw new AppError(400, 'Invalid member ID.');
  }

  try {
    const [target] = await db
      .select()
      .from(members)
      .where(and(eq(members.id, targetNumId), eq(members.messId, messId)))
      .limit(1);
    if (!target) {
      throw new AppError(404, 'Housemate not found in this mess.');
    }
    if (target.role === 'super_admin' && actor.role !== 'super_admin') {
      throw new AppError(403, 'Cannot change active status of a Super Admin.');
    }

    const [updated] = await db
      .update(members)
      .set({ active: !target.active })
      .where(and(eq(members.id, targetNumId), eq(members.messId, messId)))
      .returning();

    return mapMemberRow(updated);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to toggle member active status:', error);
    throw new Error('Failed to update housemate status.', { cause: error });
  }
}

export async function addExpense(
  messId: number,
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
): Promise<Expense> {
  const check = validateExpenseInput(input);
  if (!check.valid) {
    throw new AppError(400, check.error ?? 'Invalid expense details.');
  }
  const payerNumId = Number(input.paidByMemberId);
  if (!Number.isInteger(payerNumId) || payerNumId <= 0) {
    throw new AppError(400, 'Invalid shopper member ID.');
  }

  if (!canManageMess(actor.role) && String(payerNumId) !== actor.id) {
    throw new AppError(403, 'Members can only add daily bazar for their own profile.');
  }

  const normalizedSource: PaymentSource = input.source === 'personal' ? 'personal' : 'pool';
  // Personal daily bazar immediately credits the shopper's profile balance; pool entries by regular members stay pending manager approval
  const autoApprove = normalizedSource === 'personal' || canManageMess(actor.role);
  const finalDescription = input.description.trim() || 'Daily Bazar';
  // Only retain bazar list photos for entries within the last 2 calendar months; older entries keep amount only
  const retainedReceiptUrl =
    input.receiptUrl?.trim() && isBazarPhotoWithinRetention(input.date)
      ? input.receiptUrl.trim()
      : null;

  try {
    await pruneExpiredBazarPhotos(messId);

    const [payer] = await db
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.id, payerNumId), eq(members.messId, messId)))
      .limit(1);
    if (!payer) {
      throw new AppError(404, 'Selected shopper does not belong to this mess.');
    }

    const [created] = await db
      .insert(expenses)
      .values({
        messId,
        date: input.date,
        description: finalDescription,
        amount: Math.round(Number(input.amount) * 100) / 100,
        category: input.category || 'produce',
        paidByMemberId: payerNumId,
        source: normalizedSource,
        status: autoApprove ? 'approved' : 'pending',
        receiptUrl: retainedReceiptUrl,
        deleteRequested: false,
      })
      .returning();

    return mapExpenseRow(created);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to add expense:', error);
    throw new Error('Failed to save bazar expense.', { cause: error });
  }
}

export async function approveExpense(
  messId: number,
  actor: Member,
  expenseId: string,
): Promise<Expense> {
  if (!canManageMess(actor.role)) {
    throw new AppError(403, 'Only Managers or Super Admins can approve expenses.');
  }
  const expNumId = Number(expenseId);
  if (!Number.isInteger(expNumId) || expNumId <= 0) {
    throw new AppError(400, 'Invalid expense ID.');
  }

  try {
    const [updated] = await db
      .update(expenses)
      .set({ status: 'approved' })
      .where(and(eq(expenses.id, expNumId), eq(expenses.messId, messId)))
      .returning();
    if (!updated) {
      throw new AppError(404, 'Expense not found.');
    }
    return mapExpenseRow(updated);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to approve expense:', error);
    throw new Error('Failed to approve expense.', { cause: error });
  }
}

export async function deleteExpense(
  messId: number,
  actor: Member,
  expenseId: string,
): Promise<{ deleted: boolean; expense?: Expense }> {
  const expNumId = Number(expenseId);
  if (!Number.isInteger(expNumId) || expNumId <= 0) {
    throw new AppError(400, 'Invalid expense ID.');
  }

  try {
    const [existing] = await db
      .select()
      .from(expenses)
      .where(and(eq(expenses.id, expNumId), eq(expenses.messId, messId)))
      .limit(1);
    if (!existing) {
      throw new AppError(404, 'Expense not found.');
    }

    const isOwner = String(existing.paidByMemberId) === actor.id;
    if (!isOwner) {
      throw new AppError(403, 'Only the member who added this bazar can delete it.');
    }

    if (canManageMess(actor.role)) {
      await db.delete(expenses).where(and(eq(expenses.id, expNumId), eq(expenses.messId, messId)));
      return { deleted: true };
    }

    const [updated] = await db
      .update(expenses)
      .set({ deleteRequested: true })
      .where(and(eq(expenses.id, expNumId), eq(expenses.messId, messId)))
      .returning();

    return {
      deleted: false,
      expense: updated ? mapExpenseRow(updated) : mapExpenseRow({ ...existing, deleteRequested: true }),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to delete expense:', error);
    throw new Error('Failed to delete expense.', { cause: error });
  }
}

export async function resolveExpenseDeleteRequest(
  messId: number,
  actor: Member,
  expenseId: string,
  approve: boolean,
): Promise<{ deleted: boolean; expense?: Expense }> {
  if (!canManageMess(actor.role)) {
    throw new AppError(403, 'Only Admins or Super Admin can approve bazar deletion.');
  }
  const expNumId = Number(expenseId);
  if (!Number.isInteger(expNumId) || expNumId <= 0) {
    throw new AppError(400, 'Invalid expense ID.');
  }

  try {
    const [existing] = await db
      .select()
      .from(expenses)
      .where(and(eq(expenses.id, expNumId), eq(expenses.messId, messId)))
      .limit(1);
    if (!existing) {
      throw new AppError(404, 'Expense not found.');
    }
    if (!existing.deleteRequested) {
      throw new AppError(400, 'No deletion request is pending for this bazar entry.');
    }

    if (approve) {
      await db.delete(expenses).where(and(eq(expenses.id, expNumId), eq(expenses.messId, messId)));
      return { deleted: true };
    }

    const [updated] = await db
      .update(expenses)
      .set({ deleteRequested: false })
      .where(and(eq(expenses.id, expNumId), eq(expenses.messId, messId)))
      .returning();

    return {
      deleted: false,
      expense: updated ? mapExpenseRow(updated) : mapExpenseRow({ ...existing, deleteRequested: false }),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to process bazar delete permission:', error);
    throw new Error('Failed to process delete permission.', { cause: error });
  }
}

export async function addDeposit(
  messId: number,
  actor: Member,
  input: {
    date: string;
    memberId: string;
    amount: number;
    method: DepositMethod;
    note?: string;
  },
): Promise<Deposit> {
  if (!canManageMess(actor.role)) {
    throw new AppError(403, 'Only Managers or Super Admins can record pool deposits.');
  }
  const check = validateDepositInput(input);
  if (!check.valid) {
    throw new AppError(400, check.error ?? 'Invalid deposit details.');
  }
  const memberNumId = Number(input.memberId);
  if (!Number.isInteger(memberNumId) || memberNumId <= 0) {
    throw new AppError(400, 'Invalid housemate ID.');
  }

  try {
    const [target] = await db
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.id, memberNumId), eq(members.messId, messId)))
      .limit(1);
    if (!target) {
      throw new AppError(404, 'Selected housemate does not belong to this mess.');
    }

    const [created] = await db
      .insert(deposits)
      .values({
        messId,
        date: input.date,
        memberId: memberNumId,
        amount: Math.round(Number(input.amount) * 100) / 100,
        method: input.method,
        note: input.note?.trim() || null,
      })
      .returning();

    return mapDepositRow(created);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to record deposit:', error);
    throw new Error('Failed to record deposit.', { cause: error });
  }
}

export async function saveDayMeals(
  messId: number,
  actor: Member,
  input: {
    date: string;
    entries: DayMealInputItem[];
    markComplete?: boolean;
  },
): Promise<{ meals: DailyMealEntry[]; completedDates: string[] }> {
  if (!canManageMess(actor.role)) {
    throw new AppError(403, 'Only Managers or Super Admins can record or edit daily meals.');
  }

  const check = validateDayMealsInput(input.date, input.entries);
  if (!check.valid) {
    throw new AppError(400, check.error ?? 'Invalid daily meal entries.');
  }

  const submittedMemberIds = input.entries.map((entry) => Number(entry.memberId));
  if (submittedMemberIds.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw new AppError(400, 'Invalid housemate ID in meal entry.');
  }

  try {
    const messMembers = await db
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.messId, messId), inArray(members.id, submittedMemberIds)));

    const validMemberIds = new Set(messMembers.map((m) => m.id));
    for (const id of submittedMemberIds) {
      if (!validMemberIds.has(id)) {
        throw new AppError(404, 'One or more selected housemates do not belong to this mess.');
      }
    }

    const actorMemberNumId = Number(actor.id);

    await db.transaction(async (tx) => {
      for (const item of input.entries) {
        const memberNumId = Number(item.memberId);
        await tx
          .insert(dailyMeals)
          .values({
            messId,
            date: input.date,
            memberId: memberNumId,
            breakfast: item.breakfast,
            lunch: item.lunch,
            dinner: item.dinner,
            guests: item.guests,
          })
          .onConflictDoUpdate({
            target: [dailyMeals.date, dailyMeals.memberId],
            set: {
              breakfast: item.breakfast,
              lunch: item.lunch,
              dinner: item.dinner,
              guests: item.guests,
            },
          });
      }

      if (input.markComplete !== false) {
        await tx
          .insert(mealDayCompletions)
          .values({
            messId,
            date: input.date,
            completedByMemberId:
              Number.isInteger(actorMemberNumId) && actorMemberNumId > 0 ? actorMemberNumId : null,
          })
          .onConflictDoUpdate({
            target: [mealDayCompletions.messId, mealDayCompletions.date],
            set: {
              completedByMemberId:
                Number.isInteger(actorMemberNumId) && actorMemberNumId > 0
                  ? actorMemberNumId
                  : null,
              completedAt: new Date(),
            },
          });
      }
    });

    const [allMeals, allCompletions] = await Promise.all([
      db.select().from(dailyMeals).where(eq(dailyMeals.messId, messId)),
      db.select().from(mealDayCompletions).where(eq(mealDayCompletions.messId, messId)),
    ]);

    return {
      meals: allMeals.map(mapMealRow),
      completedDates: allCompletions.map((c) => c.date).sort(),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to save daily meals:', error);
    throw new Error('Failed to save daily meals.', { cause: error });
  }
}

export async function setDayMealCompletion(
  messId: number,
  actor: Member,
  date: string,
  completed: boolean,
): Promise<{ completedDates: string[] }> {
  if (!canManageMess(actor.role)) {
    throw new AppError(403, 'Only Managers or Super Admins can mark a meal day complete.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new AppError(400, 'Select a valid date (YYYY-MM-DD).');
  }

  try {
    const actorMemberNumId = Number(actor.id);
    if (completed) {
      await db
        .insert(mealDayCompletions)
        .values({
          messId,
          date,
          completedByMemberId:
            Number.isInteger(actorMemberNumId) && actorMemberNumId > 0 ? actorMemberNumId : null,
        })
        .onConflictDoUpdate({
          target: [mealDayCompletions.messId, mealDayCompletions.date],
          set: {
            completedByMemberId:
              Number.isInteger(actorMemberNumId) && actorMemberNumId > 0 ? actorMemberNumId : null,
            completedAt: new Date(),
          },
        });
    } else {
      await db
        .delete(mealDayCompletions)
        .where(and(eq(mealDayCompletions.messId, messId), eq(mealDayCompletions.date, date)));
    }

    const allCompletions = await db
      .select()
      .from(mealDayCompletions)
      .where(eq(mealDayCompletions.messId, messId));

    return {
      completedDates: allCompletions.map((c) => c.date).sort(),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to update day completion status:', error);
    throw new Error('Failed to update day completion status.', { cause: error });
  }
}

export async function listChatMessages(messId: number, limit = 150): Promise<ChatMessage[]> {
  const safeLimit = Math.max(1, Math.min(300, Math.round(limit)));
  try {
    const rows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.messId, messId))
      .orderBy(desc(chatMessages.id))
      .limit(safeLimit);

    return rows.reverse().map(mapChatMessageRow);
  } catch (error) {
    console.error('Failed to load chat messages:', error);
    throw new Error('Failed to load mess chat.', { cause: error });
  }
}

export async function addChatMessage(
  messId: number,
  actor: Member,
  input: {
    body: string;
    imageUrl?: string;
    replyToMessageId?: string;
  },
): Promise<ChatMessage> {
  const check = validateChatMessageInput(input);
  if (!check.valid) {
    throw new AppError(400, check.error ?? 'Invalid message.');
  }

  const senderNumId = Number(actor.id);
  if (!Number.isInteger(senderNumId) || senderNumId <= 0) {
    throw new AppError(400, 'Invalid sender member ID.');
  }

  let replyIdNum: number | null = null;
  if (input.replyToMessageId) {
    const parsedReplyId = Number(input.replyToMessageId);
    if (Number.isInteger(parsedReplyId) && parsedReplyId > 0) {
      const [replyRow] = await db
        .select({ id: chatMessages.id })
        .from(chatMessages)
        .where(and(eq(chatMessages.id, parsedReplyId), eq(chatMessages.messId, messId)))
        .limit(1);
      if (replyRow) {
        replyIdNum = replyRow.id;
      }
    }
  }

  try {
    const [created] = await db
      .insert(chatMessages)
      .values({
        messId,
        senderMemberId: senderNumId,
        body: input.body.trim(),
        imageUrl: input.imageUrl?.trim() || null,
        replyToMessageId: replyIdNum,
      })
      .returning();

    return mapChatMessageRow(created);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to send chat message:', error);
    throw new Error('Failed to send message.', { cause: error });
  }
}

export async function deleteChatMessage(
  messId: number,
  actor: Member,
  messageId: string,
): Promise<{ deleted: boolean }> {
  const msgNumId = Number(messageId);
  if (!Number.isInteger(msgNumId) || msgNumId <= 0) {
    throw new AppError(400, 'Invalid message ID.');
  }

  try {
    const [existing] = await db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.id, msgNumId), eq(chatMessages.messId, messId)))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'Message not found.');
    }

    if (!canDeleteChatMessage(actor, { senderMemberId: String(existing.senderMemberId) })) {
      throw new AppError(403, 'You can only delete your own messages.');
    }

    await db
      .delete(chatMessages)
      .where(and(eq(chatMessages.id, msgNumId), eq(chatMessages.messId, messId)));

    return { deleted: true };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to delete chat message:', error);
    throw new Error('Failed to delete message.', { cause: error });
  }
}

export async function restoreChatMessages(
  messId: number,
  actor: Member,
  rawMessages: Array<{
    senderMemberId?: string;
    body?: string;
    imageUrl?: string;
    createdAt?: string;
  }>,
): Promise<{
  restoredCount: number;
  skippedCount: number;
  restoredMessages: ChatMessage[];
  messages: ChatMessage[];
}> {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    throw new AppError(400, 'Backup contains no messages to restore.');
  }
  if (rawMessages.length > 500) {
    throw new AppError(400, 'Backup exceeds the 500-message restore limit per batch.');
  }

  const actorNumId = Number(actor.id);
  if (!Number.isInteger(actorNumId) || actorNumId <= 0) {
    throw new AppError(400, 'Invalid member ID.');
  }

  try {
    const messMembers = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.messId, messId));
    const validMemberIds = new Set(messMembers.map((m) => m.id));

    const existingRows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.messId, messId));

    const existingKeys = new Set(
      existingRows.map((row) =>
        buildMessageDedupeKey({
          senderMemberId: String(row.senderMemberId),
          createdAt: row.createdAt.toISOString(),
          body: row.body,
          hasImage: Boolean(row.imageUrl),
        }),
      ),
    );

    const restoredMessages: ChatMessage[] = [];
    let skippedCount = 0;

    for (const item of rawMessages) {
      const body = typeof item?.body === 'string' ? item.body : '';
      const imageUrl =
        typeof item?.imageUrl === 'string' && item.imageUrl.trim() ? item.imageUrl.trim() : undefined;
      const check = validateChatMessageInput({ body, imageUrl });
      if (!check.valid) {
        skippedCount += 1;
        continue;
      }

      const parsedSenderId = Number(item?.senderMemberId);
      const targetSenderId =
        Number.isInteger(parsedSenderId) && validMemberIds.has(parsedSenderId)
          ? parsedSenderId
          : actorNumId;

      const parsedTs = typeof item?.createdAt === 'string' ? Date.parse(item.createdAt) : NaN;
      const createdAt = Number.isFinite(parsedTs) ? new Date(parsedTs) : new Date();

      const key = buildMessageDedupeKey({
        senderMemberId: String(targetSenderId),
        createdAt: createdAt.toISOString(),
        body,
        hasImage: Boolean(imageUrl),
      });

      if (existingKeys.has(key)) {
        skippedCount += 1;
        continue;
      }
      existingKeys.add(key);

      const [inserted] = await db
        .insert(chatMessages)
        .values({
          messId,
          senderMemberId: targetSenderId,
          body: body.trim(),
          imageUrl: imageUrl ?? null,
          replyToMessageId: null,
          createdAt,
        })
        .returning();

      restoredMessages.push(mapChatMessageRow(inserted));
    }

    const messages = await listChatMessages(messId);
    return {
      restoredCount: restoredMessages.length,
      skippedCount,
      restoredMessages,
      messages,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to restore chat messages:', error);
    throw new Error('Failed to restore chat backup.', { cause: error });
  }
}
