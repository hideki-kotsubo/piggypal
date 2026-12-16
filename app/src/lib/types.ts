// Mirrors db/schema.sql — kept in sync by hand until codegen exists.

export type AccountKind = 'checking' | 'credit' | 'cash' | 'savings';

// No currency, no savings goal — an account is a payment-method identity
// only. Currency lives on the transaction (see below), chosen at entry
// time alongside the account, independently. Goals are tracked per
// category (see Budget), not per account — docs/11 is superseded.
export interface Account {
  id: string;
  institution: string | null; // "TD", "Itaú", "Wise" — grouping/display only, see docs/12 D60/D61
  name: string;
  kind: AccountKind;
  archived: boolean;
  // Whose payment instrument this is — docs/24 D110. Real even in
  // today's single-device local-only mode (getLocalUserId()); only shown
  // in the UI once a household has 2+ members, but every account gets a
  // value at creation by default so there's nothing to backfill later.
  // Nullable as of docs/48's profile-linked-account feature: null means
  // "shared/joint, no default payer" — a deliberate choice, not a legacy
  // gap (see db/migrations/2026-08-30-accounts-owner-nullable.sql).
  ownerUserId: string | null;
  // docs/46 D170 — real local bookkeeping timestamp (UTC), added so the
  // sign-in merge redesign's manual-review UI can show real recency
  // ("local edited at ___ vs. server's copy edited at ___") instead of
  // guessing. Postgres already had this; only the local schema was
  // missing it. Not user-facing — never the wall-clock semantics
  // occurredAt uses elsewhere in this app.
  updatedAt: string;
}

// parentId nullable, exactly 2 levels deep — enforced app-side only (a
// category that already has a parent is never itself offered as a parent)
// — see docs/14 D70.
export interface Category {
  id: string;
  name: string;
  kind: 'expense' | 'income';
  parentId: string | null;
  archived: boolean;
  updatedAt: string; // docs/46 D170 — see Account.updatedAt
}

export type TransactionSource = 'manual' | 'ai' | 'import' | 'schedule';

export interface Transaction {
  id: string;
  // docs/50 — nullable: NULL exactly when this purchase is split across
  // 2+ accounts, its per-account amounts held in TransactionSplit rows
  // instead. Populated for every ordinary transaction exactly as before.
  accountId: string | null;
  categoryId: string | null;
  amountCents: number; // negative = expense, positive = income
  currency: string;
  occurredAt: string; // local date+time, "YYYY-MM-DDTHH:MM:SS", no timezone
  note: string | null;
  merchant: string | null; // "Costco", "Uber" — display/grouping only, see docs/15
  source: TransactionSource;
  aiRaw: string | null;
  deletedAt: string | null;
  // docs/24 D110 — deliberately two different facts, not one:
  // paidByUserId is whose money this was (mutable, editable any time);
  // createdByUserId is who logged the row (set once at insert, never
  // patched after). Both real from day one, same reasoning as
  // Account.ownerUserId above.
  paidByUserId: string;
  createdByUserId: string;
  // docs/57 D207 — set only on a posted scheduled-payment occurrence
  // (source 'schedule', or one posted by hand from the schedule screen);
  // null for every ordinary transaction. occurrenceDate is the projected
  // "YYYY-MM-DD" this row fulfils — occurredAt may differ if paid late.
  scheduleId: string | null;
  occurrenceDate: string | null;
  // docs/77 — "Only me": the profile this row is private to (always its
  // creator), or null when it's shared with the household.
  privateToProfileId: string | null;
  // docs/86 INS-D18 — who was treated (a profile id); INS-D19 — set when
  // this expense is a premium for that plan. Optional: older rows lack them.
  patientProfileId?: string | null;
  premiumSourceId?: string | null;
  // docs/90 R-D1 — on a refund: the purchase it gives money back for.
  refundOfTransactionId?: string | null;
  updatedAt: string; // docs/46 D170 — see Account.updatedAt
}

export type ScheduleFreq = 'weekly' | 'monthly' | 'yearly';

// docs/57 — a recurring or installment rule. Occurrences are never stored:
// lib/schedules.ts projects them from this rule at read time (D206), and
// a real Transaction exists only once one is posted (D208).
export interface ScheduledPayment {
  id: string;
  name: string;
  accountId: string | null;
  categoryId: string | null;
  // Signed like Transaction.amountCents. Per occurrence for 'recurring';
  // the whole plan's TOTAL for 'installment' (D211 — split per
  // installment by installmentAmount(), remainder on the first).
  amountCents: number;
  amountMode: 'fixed' | 'estimated';
  currency: string;
  merchant: string | null;
  note: string | null;
  paidByUserId: string;
  kind: 'recurring' | 'installment';
  // docs/82 phase 4 — set = a scheduled transfer from accountId to here:
  // amountCents is then never signed, and categoryId/merchant are null.
  // Posting writes a Transfer instead of a Transaction.
  toAccountId?: string | null;
  // docs/86 INS-D19 — a premium for this plan; each posted payment is
  // tagged with it.
  premiumSourceId?: string | null;
  freq: ScheduleFreq;
  intervalCount: number; // every N freq units
  anchorDate: string; // "YYYY-MM-DD", the first occurrence in Flowtab
  occurrenceCount: number | null; // installments in the whole plan; null = open-ended
  endDate: string | null; // "YYYY-MM-DD", inclusive; null = open-ended
  // The number of the anchorDate occurrence — > 1 for a plan already
  // partly paid before Flowtab ("starting at 4/10").
  startIndex: number;
  autoPost: boolean;
  paused: boolean;
  archived: boolean;
  // docs/57 D217 — soft delete. A deleted rule projects nothing and is
  // hidden everywhere, but stays a row so its posted transactions'
  // scheduleId still resolves and P2P merges can't resurrect it.
  deletedAt: string | null;
  updatedAt: string; // docs/46 D170 — see Account.updatedAt
}

// docs/50 — one row per account a split transaction's total is divided
// across. The owning transaction's own accountId is null exactly when it
// has 2+ of these. amountCents portions sum to the parent's amountCents
// (enforced app-side, not by the DB — see db/schema.sql's comment).
export interface TransactionSplit {
  id: string;
  transactionId: string;
  accountId: string;
  amountCents: number;
  updatedAt: string; // docs/46 D170 — see Account.updatedAt
}

// docs/82 D337 — money moved between two of the user's own accounts. One
// row, two sides; amounts positive, the side gives the direction. Own
// table, never a Transaction, so spending code can't count it.
export interface Transfer {
  id: string;
  fromAccountId: string;
  fromAmountCents: number; // >= 0 (0 only while a blank record is typed)
  fromCurrency: string;
  toAccountId: string;
  toAmountCents: number; // >= 0; equal to fromAmountCents when currencies match (T-D6)
  toCurrency: string;
  occurredAt: string; // local "YYYY-MM-DDTHH:MM:SS", like Transaction.occurredAt
  note: string | null;
  // 'schedule' = posted from a scheduled transfer (docs/82 phase 4).
  source: 'manual' | 'import' | 'schedule';
  importSourceId: string | null;
  createdByUserId: string;
  privateToProfileId: string | null; // docs/77
  // docs/82 phase 4 — set only on a posted scheduled transfer, whose id is
  // then uuidv5(scheduleId + occurrenceDate), like Transaction's (D208).
  scheduleId?: string | null;
  occurrenceDate?: string | null;
  deletedAt: string | null;
  updatedAt: string;
}

// docs/86 INS-D12 — a health plan (docs/88's coverage source: an
// insurance plan now, an employer benefit later). Shared, never private.
// 'employer' (docs/91) is a workplace paying back work expenses: kind
// 'benefit', claims only.
export type PlanType = 'health' | 'car' | 'home' | 'travel' | 'pet' | 'other' | 'employer';

export interface CoverageSource {
  id: string;
  name: string;
  kind: 'insurance' | 'benefit';
  holderProfileId: string | null; // whose plan it is
  planType: PlanType; // docs/86 INS-D22
  // INS-D23 — the categories whose expenses it covers; a group's id
  // covers every subcategory of it.
  categoryIds: string[];
  archived: boolean;
  deletedAt: string | null;
  updatedAt: string;
}

// docs/86 INS-D26 — a child or pet: picked as an expense's patient, never
// a payer, logger, signer-in or owner. Archived, never deleted, while
// expenses point at it.
export type DependentKind = 'child' | 'pet';
export interface Dependent {
  id: string;
  name: string;
  kind: DependentKind;
  archived: boolean;
  deletedAt: string | null;
  updatedAt: string;
}

// docs/86 INS-D13 — what a plan covered on one expense. 'counter' = paid
// by the plan at the counter (information only, no money moves); 'claim'
// = sent to the plan, then received (its own deposit record, INS-D14) or
// denied. Always in the expense's currency (INS-D5).
export interface TransactionCoverage {
  id: string;
  transactionId: string;
  sourceId: string;
  kind: 'counter' | 'claim';
  amountCents: number; // >= 0; a claim's expected amount until received
  status: 'claimed' | 'received' | 'denied' | null; // null for 'counter'
  claimedOn: string | null; // "YYYY-MM-DD"
  deductibleCents: number | null; // INS-D24 — what you paid first, info only
  reimbursementTransactionId: string | null;
  note: string | null;
  deletedAt: string | null;
  updatedAt: string;
}

export interface Budget {
  id: string;
  categoryId: string;
  month: string; // first of month, ISO date
  currency: string;
  amountCents: number;
  updatedAt: string; // docs/46 D170 — see Account.updatedAt
}

// docs/16: vocabulary the Tier 1 rule-based parser matches against, on top
// of each category's own bare name. Seeded with a small bilingual starter
// set; the docs/04 learning loop (writing new keywords from Inbox
// corrections) is explicitly deferred — this pass only seeds and reads.
export interface CategoryKeyword {
  id: string;
  categoryId: string;
  keyword: string;
  hits: number;
}

// docs/25 D119 / docs/24: what one side of a P2P sync sends the other —
// its whole local dataset, applying docs/24's merge rules on receipt
// (store.applyPeerDataset). category_keywords deliberately excluded: the
// docs/04 learning loop that would ever change them post-seed isn't built
// (docs/16 D91), so there's nothing there worth the extra merge-rule
// surface yet.
export interface PeerDataset {
  localUserId: string;
  categories: Category[];
  accounts: Account[];
  transactions: Transaction[];
  transactionSplits: TransactionSplit[];
  budgets: Budget[];
  // docs/57 — optional so a peer still running a pre-docs/57 build (no
  // such field in its payload) still merges cleanly.
  scheduledPayments?: ScheduledPayment[];
  // docs/82 — optional for the same reason.
  transfers?: Transfer[];
  // docs/86 — optional for the same reason.
  coverageSources?: CoverageSource[];
  transactionCoverages?: TransactionCoverage[];
  dependents?: Dependent[]; // docs/86 INS-D26
}

// docs/48 D175 — one row per real person sharing this account. `id` is
// the same value identity.ts's getLocalUserId() already produces — see
// that table's own comment in schema.ts/db/schema.sql.
export interface Profile {
  id: string;
  displayName: string;
  updatedAt: string;
  // docs/71 D252 — removed from the household; history keeps the name.
  deletedAt: string | null;
  // docs/77 D299 — picking this profile on a device needs its PIN. The
  // api's copy is the real one (uploads can't change it); the app only
  // mirrors a PIN change it just made (store.notePinChanged).
  hasPin: boolean;
  // docs/77 D304 — the last time this person's PIN was reset by someone
  // else's device (byProfileId) or with the owner's emailed code
  // (byProfileId = their own id), until they dismiss it. api only.
  pinReset: { at: string; byProfileId: string | null; deviceLabel: string | null } | null;
  // docs/83 D321 — the account owner (the one who can delete the account
  // and reset their PIN by email). Kept by the server; read it through
  // household.ts's ownerProfileId().
  isOwner: boolean;
}

// Profile fields only the api writes; uploads never carry them.
export type ApiProfileField = 'hasPin' | 'pinReset' | 'isOwner';

// docs/48 D176 — one row per physical device, `id` reusing identity.ts's
// getDeviceId().
export interface Device {
  id: string;
  profileId: string;
  label: string;
  lastSeenAt: string;
  updatedAt: string;
}

export interface MergeSummary {
  categoriesAdded: number;
  accountsAdded: number;
  transactionsAdded: number;
  transactionSplitsAdded: number;
  scheduledPaymentsAdded: number;
  transfersAdded: number; // docs/82
  coverageSourcesAdded: number; // docs/86
  transactionCoveragesAdded: number; // docs/86
  dependentsAdded: number; // docs/86 INS-D26
  budgetsAdded: number;
  budgetsUpdated: number;
}
