import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email'),
  phone: text('phone'),
  name: text('name').notNull(),
  avatarUrl: text('avatar_url'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const messes = pgTable(
  'messes',
  {
    id: serial('id').primaryKey(),
    inviteCode: text('invite_code').notNull(),
    houseName: text('house_name').notNull(),
    monthLabel: text('month_label').notNull(),
    currency: text('currency').notNull().default('BDT'),
    selectedDate: text('selected_date').notNull(),
    createdByUid: text('created_by_uid').notNull(),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [uniqueIndex('messes_invite_code_idx').on(table.inviteCode)],
);

export const messSettings = pgTable('mess_settings', {
  id: serial('id').primaryKey(),
  houseName: text('house_name').notNull(),
  monthLabel: text('month_label').notNull(),
  currency: text('currency').notNull().default('BDT'),
  selectedDate: text('selected_date').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const members = pgTable(
  'members',
  {
    id: serial('id').primaryKey(),
    messId: integer('mess_id')
      .references(() => messes.id, { onDelete: 'cascade' })
      .notNull(),
    uid: text('uid'),
    email: text('email'),
    phone: text('phone'),
    name: text('name').notNull(),
    room: text('room').notNull(),
    role: text('role').notNull().default('member'), // 'super_admin' | 'manager' | 'member'
    avatarUrl: text('avatar_url'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    uniqueIndex('members_mess_uid_idx').on(table.messId, table.uid),
    uniqueIndex('members_mess_email_idx').on(table.messId, table.email),
    uniqueIndex('members_mess_phone_idx').on(table.messId, table.phone),
  ],
);

export const dailyMeals = pgTable(
  'daily_meals',
  {
    id: serial('id').primaryKey(),
    messId: integer('mess_id')
      .references(() => messes.id, { onDelete: 'cascade' })
      .notNull(),
    date: text('date').notNull(),
    memberId: integer('member_id')
      .references(() => members.id, { onDelete: 'cascade' })
      .notNull(),
    breakfast: integer('breakfast').notNull().default(0),
    lunch: integer('lunch').notNull().default(0),
    dinner: integer('dinner').notNull().default(0),
    guests: integer('guests').notNull().default(0),
  },
  (table) => [uniqueIndex('daily_meals_date_member_idx').on(table.date, table.memberId)],
);

export const expenses = pgTable('expenses', {
  id: serial('id').primaryKey(),
  messId: integer('mess_id')
    .references(() => messes.id, { onDelete: 'cascade' })
    .notNull(),
  date: text('date').notNull(),
  description: text('description').notNull(),
  amount: doublePrecision('amount').notNull(),
  category: text('category').notNull(),
  paidByMemberId: integer('paid_by_member_id')
    .references(() => members.id, { onDelete: 'cascade' })
    .notNull(),
  source: text('source').notNull().default('pool'),
  status: text('status').notNull().default('pending'),
  receiptUrl: text('receipt_url'),
  deleteRequested: boolean('delete_requested').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow(),
});

export const deposits = pgTable('deposits', {
  id: serial('id').primaryKey(),
  messId: integer('mess_id')
    .references(() => messes.id, { onDelete: 'cascade' })
    .notNull(),
  date: text('date').notNull(),
  memberId: integer('member_id')
    .references(() => members.id, { onDelete: 'cascade' })
    .notNull(),
  amount: doublePrecision('amount').notNull(),
  method: text('method').notNull().default('cash'),
  note: text('note'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const mealDayCompletions = pgTable(
  'meal_day_completions',
  {
    id: serial('id').primaryKey(),
    messId: integer('mess_id')
      .references(() => messes.id, { onDelete: 'cascade' })
      .notNull(),
    date: text('date').notNull(),
    completedByMemberId: integer('completed_by_member_id').references(() => members.id, {
      onDelete: 'set null',
    }),
    completedAt: timestamp('completed_at').defaultNow(),
  },
  (table) => [uniqueIndex('meal_day_completions_mess_date_idx').on(table.messId, table.date)],
);

export const chatMessages = pgTable('chat_messages', {
  id: serial('id').primaryKey(),
  messId: integer('mess_id')
    .references(() => messes.id, { onDelete: 'cascade' })
    .notNull(),
  senderMemberId: integer('sender_member_id')
    .references(() => members.id, { onDelete: 'cascade' })
    .notNull(),
  body: text('body').notNull(),
  imageUrl: text('image_url'),
  replyToMessageId: integer('reply_to_message_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
