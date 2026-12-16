import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Transaction as SqliteTransaction } from '@powersync/web';
import { connectSync, db } from './db';
import { clearAuthAccount, getAuthAccount, setKeptData } from './auth';
import { clearLocalUserId, getDeviceId, getLocalUserId, setLocalUserId } from './identity';
import { clearPairedPeers } from './peers';
import { normalizeOccurredAt, nowLocal, nowUtc, setDollarCurrenciesInUse } from './format';
import { ADJUSTMENT_CATEGORY_ID, ADJUSTMENT_CATEGORY_NAME, adjustmentCents } from './balanceAdjustment';
import { computeBalances } from './balances';
import type { AccountRewrite, CategoryRewrite } from './mergeMatch';
import type { ImportBatch } from './importPlan';
import { effectiveDeviceLabel } from './settings';
import type { Account, AccountKind, ApiProfileField, Budget, Category, CategoryKeyword, CoverageSource, Dependent, Device, MergeSummary, PeerDataset, Profile, ScheduledPayment, Transaction, TransactionCoverage, TransactionSplit, Transfer } from './types';
import { parseCategoryIds, parsePlanType } from './insurance';
import {
  addDays,
  dueOccurrences,
  occurrenceNote,
  occurrenceOccurredAt,
  occurrenceTransactionId,
  postedKeys,
  splitStartIndex,
  todayLocal,
} from './schedules';
import type { Occurrence } from './schedules';
import { AppSkeleton } from '../components/AppSkeleton';
import { isUntouchedSeedAccount, referencedAccountIds, seedAccounts, seedCategories, seedCategoryKeywords } from './seed';
import { starterKeywordsFor, type StarterOffer } from './starterCategories';
import { centsFromRow } from './cents';

// Real local data layer — docs/01 D1 (on-device SQLite via wa-sqlite/
// PowerSync web SDK), running in local-only mode (no connector passed to
// PowerSyncDatabase in db.ts, so nothing here ever touches a network).
// Sync/auth are a distinct, later phase. Replaces the earlier localStorage
// scaffolding, but keeps the exact same StoreApi shape below so no
// component needed to change.

// ---- row <-> domain mapping (SQLite is snake_case, our types are camelCase) ----

// docs/46 D170 — same "column added after some rows already existed"
// situation occurred_at/owner_user_id's own fallbacks below already
// document: genuinely null for any row written before updated_at existed.
// Epoch, not "now" — an untouched old row should read as maximally stale
// in the merge-redesign's recency display, never accidentally look more
// recent than a row that's actually just been edited.
const NEVER_UPDATED = '1970-01-01T00:00:00.000Z';

interface AccountRow {
  id: string;
  institution: string | null;
  name: string;
  kind: string;
  archived: number;
  owner_user_id: string | null; // see rowToAccount's fallback note
  updated_at: string | null;
}
function rowToAccount(r: AccountRow): Account {
  return {
    id: r.id,
    institution: r.institution,
    name: r.name,
    kind: r.kind as AccountKind,
    archived: Boolean(r.archived),
    // docs/48's profile-linked-account feature repurposes null: it used
    // to mean "genuinely missing, this row predates the column" (falling
    // back to getLocalUserId()), but now means "shared/joint, deliberately
    // no default payer" — a real, meaningful state going forward, so it's
    // passed through as-is rather than coerced to this device's identity.
    ownerUserId: r.owner_user_id,
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}

interface CategoryRow {
  id: string;
  name: string;
  kind: string;
  parent_id: string | null;
  archived: number;
  updated_at: string | null;
}
function rowToCategory(r: CategoryRow): Category {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind as Category['kind'],
    parentId: r.parent_id,
    archived: Boolean(r.archived),
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}

interface TransactionRow {
  id: string;
  account_id: string | null; // docs/50 — null exactly when split across 2+ accounts
  category_id: string | null;
  amount_cents: number | bigint; // see centsFromRow
  currency: string;
  // Genuinely nullable at runtime, whatever the column comment claims: a
  // row written before occurred_on was renamed to occurred_at has nothing
  // under the new name (PowerSync's schema is a view over JSON-stored
  // data — a renamed column doesn't retroactively appear in old rows, it's
  // just absent). Transaction.occurredAt itself stays a guaranteed string
  // for every other consumer — this mapping is the one place that has to
  // know the fallback exists.
  occurred_at: string | null;
  note: string | null;
  merchant: string | null;
  source: string;
  ai_raw: string | null;
  deleted_at: string | null;
  paid_by_user_id: string | null; // see rowToTransaction's fallback note
  created_by_user_id: string | null;
  schedule_id: string | null; // docs/57 — absent (null) on every pre-docs/57 row
  occurrence_date: string | null;
  private_to_profile_id: string | null;
  patient_profile_id: string | null; // docs/86
  premium_source_id: string | null;
  refund_of_transaction_id: string | null; // docs/90
  updated_at: string | null;
}
function rowToTransaction(r: TransactionRow): Transaction {
  return {
    id: r.id,
    accountId: r.account_id,
    categoryId: r.category_id,
    amountCents: centsFromRow(r.amount_cents),
    currency: r.currency,
    occurredAt: normalizeOccurredAt(r.occurred_at ?? '1970-01-01T00:00:00'),
    note: r.note,
    merchant: r.merchant,
    source: r.source as Transaction['source'],
    aiRaw: r.ai_raw,
    deletedAt: r.deleted_at,
    // Genuinely null for any row written before these columns existed —
    // same PowerSync-is-a-view-over-JSON situation occurred_at's own
    // fallback above documents. docs/24's real backfill rule (paid_by =
    // created_by = the pre-sharing owner) collapses to "this device" in
    // today's single-user-per-device world, so that's the fallback here.
    paidByUserId: r.paid_by_user_id ?? getLocalUserId(),
    createdByUserId: r.created_by_user_id ?? getLocalUserId(),
    scheduleId: r.schedule_id ?? null,
    // Postgres `date` columns can come down through PowerSync with a time
    // part attached — only the date is ever meaningful here.
    occurrenceDate: r.occurrence_date ? r.occurrence_date.slice(0, 10) : null,
    privateToProfileId: r.private_to_profile_id ?? null,
    patientProfileId: r.patient_profile_id ?? null,
    premiumSourceId: r.premium_source_id ?? null,
    refundOfTransactionId: r.refund_of_transaction_id ?? null,
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}

// docs/86 INS-D12/INS-D13 — insurance plans and what they covered.
interface CoverageSourceRow {
  id: string;
  name: string;
  kind: string | null;
  holder_profile_id: string | null;
  plan_type: string | null;
  category_ids: string | null;
  archived: number | null;
  deleted_at: string | null;
  updated_at: string | null;
}
function rowToCoverageSource(r: CoverageSourceRow): CoverageSource {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind === 'benefit' ? 'benefit' : 'insurance',
    holderProfileId: r.holder_profile_id ?? null,
    planType: parsePlanType(r.plan_type),
    categoryIds: parseCategoryIds(r.category_ids),
    archived: Boolean(r.archived),
    deletedAt: r.deleted_at ?? null,
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}
// docs/86 INS-D26
interface DependentRow {
  id: string;
  name: string;
  kind: string | null;
  archived: number | null;
  deleted_at: string | null;
  updated_at: string | null;
}
function rowToDependent(r: DependentRow): Dependent {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind === 'pet' ? 'pet' : 'child',
    archived: Boolean(r.archived),
    deletedAt: r.deleted_at ?? null,
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}
interface TransactionCoverageRow {
  id: string;
  transaction_id: string;
  source_id: string;
  kind: string;
  amount_cents: number | bigint;
  status: string | null;
  claimed_on: string | null;
  deductible_cents: number | bigint | null;
  reimbursement_transaction_id: string | null;
  note: string | null;
  deleted_at: string | null;
  updated_at: string | null;
}
function rowToTransactionCoverage(r: TransactionCoverageRow): TransactionCoverage {
  const status = r.status === 'claimed' || r.status === 'received' || r.status === 'denied' ? r.status : null;
  return {
    id: r.id,
    transactionId: r.transaction_id,
    sourceId: r.source_id,
    kind: r.kind === 'claim' ? 'claim' : 'counter',
    amountCents: centsFromRow(r.amount_cents),
    status,
    // A Postgres date can come down with a time part (see occurrence_date).
    claimedOn: r.claimed_on ? r.claimed_on.slice(0, 10) : null,
    deductibleCents: r.deductible_cents === null || r.deductible_cents === undefined ? null : centsFromRow(r.deductible_cents),
    reimbursementTransactionId: r.reimbursement_transaction_id ?? null,
    note: r.note ?? null,
    deletedAt: r.deleted_at ?? null,
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}

// docs/50 — the per-account amount breakdown when a transaction is split.
interface TransactionSplitRow {
  id: string;
  transaction_id: string;
  account_id: string;
  amount_cents: number | bigint; // see centsFromRow
  updated_at: string | null;
}
function rowToTransactionSplit(r: TransactionSplitRow): TransactionSplit {
  return {
    id: r.id,
    transactionId: r.transaction_id,
    accountId: r.account_id,
    amountCents: centsFromRow(r.amount_cents),
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}

// docs/82 D337 — a transfer between own accounts.
interface TransferRow {
  id: string;
  from_account_id: string;
  from_amount_cents: number | bigint;
  from_currency: string;
  to_account_id: string;
  to_amount_cents: number | bigint;
  to_currency: string;
  occurred_at: string;
  note: string | null;
  source: string | null;
  import_source_id: string | null;
  created_by_user_id: string;
  private_to_profile_id: string | null;
  schedule_id: string | null;
  occurrence_date: string | null;
  deleted_at: string | null;
  updated_at: string | null;
}
function rowToTransfer(r: TransferRow): Transfer {
  return {
    id: r.id,
    fromAccountId: r.from_account_id,
    fromAmountCents: centsFromRow(r.from_amount_cents),
    fromCurrency: r.from_currency,
    toAccountId: r.to_account_id,
    toAmountCents: centsFromRow(r.to_amount_cents),
    toCurrency: r.to_currency,
    occurredAt: normalizeOccurredAt(r.occurred_at),
    note: r.note ?? null,
    source: r.source === 'import' || r.source === 'schedule' ? r.source : 'manual',
    importSourceId: r.import_source_id ?? null,
    createdByUserId: r.created_by_user_id,
    privateToProfileId: r.private_to_profile_id ?? null,
    scheduleId: r.schedule_id ?? null,
    // Postgres `date` can come down with a time part, as on transactions.
    occurrenceDate: r.occurrence_date ? r.occurrence_date.slice(0, 10) : null,
    deletedAt: r.deleted_at ?? null,
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}

// docs/57 — a recurring/installment rule.
interface ScheduledPaymentRow {
  id: string;
  name: string;
  account_id: string | null;
  category_id: string | null;
  amount_cents: number | bigint; // see centsFromRow
  amount_mode: string;
  currency: string;
  merchant: string | null;
  note: string | null;
  paid_by_user_id: string | null;
  kind: string;
  freq: string;
  interval_count: number | null;
  anchor_date: string;
  occurrence_count: number | null;
  end_date: string | null;
  start_index: number | null;
  auto_post: number;
  paused: number;
  archived: number;
  deleted_at: string | null;
  to_account_id: string | null;
  premium_source_id: string | null; // docs/86
  updated_at: string | null;
}
function rowToScheduledPayment(r: ScheduledPaymentRow): ScheduledPayment {
  return {
    id: r.id,
    name: r.name,
    accountId: r.account_id,
    categoryId: r.category_id,
    amountCents: centsFromRow(r.amount_cents),
    amountMode: r.amount_mode as ScheduledPayment['amountMode'],
    currency: r.currency,
    merchant: r.merchant,
    note: r.note,
    paidByUserId: r.paid_by_user_id ?? getLocalUserId(),
    kind: r.kind as ScheduledPayment['kind'],
    freq: r.freq as ScheduledPayment['freq'],
    intervalCount: r.interval_count ?? 1,
    // Same date-only trim as rowToTransaction's occurrence_date.
    anchorDate: r.anchor_date.slice(0, 10),
    occurrenceCount: r.occurrence_count,
    endDate: r.end_date ? r.end_date.slice(0, 10) : null,
    startIndex: r.start_index ?? 1,
    autoPost: Boolean(r.auto_post),
    paused: Boolean(r.paused),
    archived: Boolean(r.archived),
    deletedAt: r.deleted_at ?? null,
    toAccountId: r.to_account_id ?? null,
    premiumSourceId: r.premium_source_id ?? null,
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}

interface BudgetRow {
  id: string;
  category_id: string;
  month: string;
  currency: string;
  amount_cents: number | bigint; // see centsFromRow
  updated_at: string | null;
}
function rowToBudget(r: BudgetRow): Budget {
  return {
    id: r.id,
    categoryId: r.category_id,
    month: r.month,
    currency: r.currency,
    amountCents: centsFromRow(r.amount_cents),
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}

interface CategoryKeywordRow {
  id: string;
  category_id: string;
  keyword: string;
  hits: number;
}
function rowToCategoryKeyword(r: CategoryKeywordRow): CategoryKeyword {
  return { id: r.id, categoryId: r.category_id, keyword: r.keyword, hits: r.hits };
}

interface ProfileRow {
  id: string;
  display_name: string;
  updated_at: string | null;
  deleted_at: string | null;
  has_pin: number | null; // Postgres boolean, synced as 0/1
  pin_reset_at: string | null;
  pin_reset_by: string | null;
  pin_reset_device: string | null;
  is_owner: number | null; // docs/83 D321
}
function rowToProfile(r: ProfileRow): Profile {
  return {
    id: r.id,
    displayName: r.display_name,
    updatedAt: r.updated_at ?? NEVER_UPDATED,
    deletedAt: r.deleted_at ?? null,
    hasPin: Boolean(r.has_pin),
    pinReset: r.pin_reset_at ? { at: r.pin_reset_at, byProfileId: r.pin_reset_by, deviceLabel: r.pin_reset_device } : null,
    isOwner: Boolean(r.is_owner),
  };
}

interface DeviceRow {
  id: string;
  profile_id: string;
  label: string;
  last_seen_at: string | null;
  updated_at: string | null;
}
function rowToDevice(r: DeviceRow): Device {
  return {
    id: r.id,
    profileId: r.profile_id,
    label: r.label,
    lastSeenAt: r.last_seen_at ?? NEVER_UPDATED,
    updatedAt: r.updated_at ?? NEVER_UPDATED,
  };
}

const ACCOUNT_COLUMNS: Record<keyof Account, string> = {
  id: 'id',
  institution: 'institution',
  name: 'name',
  kind: 'kind',
  archived: 'archived',
  ownerUserId: 'owner_user_id',
  updatedAt: 'updated_at',
};

// docs/90 R-D8 — what a refund (or an insurance reimbursement) always
// takes from its purchase.
const INHERITED_BY_REFUNDS = ['categoryId', 'currency', 'merchant', 'paidByUserId', 'privateToProfileId'] as const;

// The live records that follow this purchase: refunds linked to it and
// reimbursements of its insurance claims.
function refundIdsOf(state: { transactions: Transaction[]; transactionCoverages: TransactionCoverage[] }, purchaseId: string): string[] {
  const ids = new Set(state.transactions.filter((t) => !t.deletedAt && t.refundOfTransactionId === purchaseId).map((t) => t.id));
  for (const c of state.transactionCoverages) {
    if (!c.deletedAt && c.transactionId === purchaseId && c.reimbursementTransactionId) ids.add(c.reimbursementTransactionId);
  }
  return [...ids];
}

const CATEGORY_COLUMNS: Record<keyof Category, string> = {
  id: 'id',
  name: 'name',
  kind: 'kind',
  parentId: 'parent_id',
  archived: 'archived',
  updatedAt: 'updated_at',
};

const BUDGET_COLUMNS: Record<keyof Budget, string> = {
  id: 'id',
  categoryId: 'category_id',
  month: 'month',
  currency: 'currency',
  amountCents: 'amount_cents',
  updatedAt: 'updated_at',
};

const TRANSACTION_COLUMNS: Record<keyof Transaction, string> = {
  id: 'id',
  accountId: 'account_id',
  categoryId: 'category_id',
  amountCents: 'amount_cents',
  currency: 'currency',
  occurredAt: 'occurred_at',
  note: 'note',
  merchant: 'merchant',
  source: 'source',
  aiRaw: 'ai_raw',
  deletedAt: 'deleted_at',
  paidByUserId: 'paid_by_user_id',
  createdByUserId: 'created_by_user_id',
  scheduleId: 'schedule_id',
  occurrenceDate: 'occurrence_date',
  privateToProfileId: 'private_to_profile_id',
  patientProfileId: 'patient_profile_id',
  premiumSourceId: 'premium_source_id',
  refundOfTransactionId: 'refund_of_transaction_id',
  updatedAt: 'updated_at',
};

const TRANSFER_COLUMNS: Record<keyof Transfer, string> = {
  id: 'id',
  fromAccountId: 'from_account_id',
  fromAmountCents: 'from_amount_cents',
  fromCurrency: 'from_currency',
  toAccountId: 'to_account_id',
  toAmountCents: 'to_amount_cents',
  toCurrency: 'to_currency',
  occurredAt: 'occurred_at',
  note: 'note',
  source: 'source',
  importSourceId: 'import_source_id',
  createdByUserId: 'created_by_user_id',
  privateToProfileId: 'private_to_profile_id',
  scheduleId: 'schedule_id',
  occurrenceDate: 'occurrence_date',
  deletedAt: 'deleted_at',
  updatedAt: 'updated_at',
};

const SCHEDULED_PAYMENT_COLUMNS: Record<keyof ScheduledPayment, string> = {
  id: 'id',
  name: 'name',
  accountId: 'account_id',
  categoryId: 'category_id',
  amountCents: 'amount_cents',
  amountMode: 'amount_mode',
  currency: 'currency',
  merchant: 'merchant',
  note: 'note',
  paidByUserId: 'paid_by_user_id',
  kind: 'kind',
  freq: 'freq',
  intervalCount: 'interval_count',
  anchorDate: 'anchor_date',
  occurrenceCount: 'occurrence_count',
  endDate: 'end_date',
  startIndex: 'start_index',
  autoPost: 'auto_post',
  paused: 'paused',
  archived: 'archived',
  deletedAt: 'deleted_at',
  toAccountId: 'to_account_id',
  premiumSourceId: 'premium_source_id',
  updatedAt: 'updated_at',
};
const SCHEDULED_PAYMENT_BOOLEANS = new Set<keyof ScheduledPayment>(['autoPost', 'paused', 'archived']);

const TRANSACTION_SPLIT_COLUMNS: Record<keyof TransactionSplit, string> = {
  id: 'id',
  transactionId: 'transaction_id',
  accountId: 'account_id',
  amountCents: 'amount_cents',
  updatedAt: 'updated_at',
};

// docs/86
const COVERAGE_SOURCE_COLUMNS: Record<keyof CoverageSource, string> = {
  id: 'id',
  name: 'name',
  kind: 'kind',
  holderProfileId: 'holder_profile_id',
  planType: 'plan_type',
  categoryIds: 'category_ids',
  archived: 'archived',
  deletedAt: 'deleted_at',
  updatedAt: 'updated_at',
};
const TRANSACTION_COVERAGE_COLUMNS: Record<keyof TransactionCoverage, string> = {
  id: 'id',
  transactionId: 'transaction_id',
  sourceId: 'source_id',
  kind: 'kind',
  amountCents: 'amount_cents',
  status: 'status',
  claimedOn: 'claimed_on',
  deductibleCents: 'deductible_cents',
  reimbursementTransactionId: 'reimbursement_transaction_id',
  note: 'note',
  deletedAt: 'deleted_at',
  updatedAt: 'updated_at',
};

// hasPin, pinReset and isOwner aren't here: the api alone writes them (docs/77, docs/83).
const PROFILE_COLUMNS: Record<keyof Omit<Profile, ApiProfileField>, string> = {
  id: 'id',
  displayName: 'display_name',
  updatedAt: 'updated_at',
  deletedAt: 'deleted_at',
};

// Shared by applyPeerDataset's docs/25 D126 rewrite and adoptAccountId's
// docs/05 D14 rewrite — both are "every local row this device owns now
// belongs to a different identity," just triggered by two different flows
// (P2P own-device pairing vs. signing into an existing account). Only
// rewrites if the ids actually differ, so either caller can invoke this
// unconditionally without checking first.
async function rewriteOwnerIdentity(tx: SqliteTransaction, oldId: string, newId: string): Promise<void> {
  if (oldId === newId) return;
  const now = nowUtc();
  await tx.execute('UPDATE accounts SET owner_user_id = ?, updated_at = ? WHERE owner_user_id = ?', [newId, now, oldId]);
  await tx.execute('UPDATE transactions SET paid_by_user_id = ?, updated_at = ? WHERE paid_by_user_id = ?', [newId, now, oldId]);
  await tx.execute('UPDATE transactions SET created_by_user_id = ?, updated_at = ? WHERE created_by_user_id = ?', [newId, now, oldId]);
  await tx.execute('UPDATE scheduled_payments SET paid_by_user_id = ?, updated_at = ? WHERE paid_by_user_id = ?', [newId, now, oldId]);
  await tx.execute('UPDATE transfers SET created_by_user_id = ?, updated_at = ? WHERE created_by_user_id = ?', [newId, now, oldId]);
  // docs/86 — whose plan, who was treated.
  await tx.execute('UPDATE coverage_sources SET holder_profile_id = ?, updated_at = ? WHERE holder_profile_id = ?', [newId, now, oldId]);
  await tx.execute('UPDATE transactions SET patient_profile_id = ?, updated_at = ? WHERE patient_profile_id = ?', [newId, now, oldId]);
  setLocalUserId(newId);
}

// Shared by applySignInMergePlan's own cascade (below) and the manual
// merge-duplicates tool (mergeCategories/mergeAccounts) — both are "every
// reference to oldId now belongs to newId," just triggered by two
// different flows (sign-in reconciliation vs. an on-demand user pick).
async function cascadeCategoryReferences(tx: SqliteTransaction, oldId: string, newId: string): Promise<void> {
  await tx.execute('UPDATE categories SET parent_id = ? WHERE parent_id = ?', [newId, oldId]);
  await tx.execute('UPDATE transactions SET category_id = ? WHERE category_id = ?', [newId, oldId]);
  await tx.execute('UPDATE budgets SET category_id = ? WHERE category_id = ?', [newId, oldId]);
  await tx.execute('UPDATE category_keywords SET category_id = ? WHERE category_id = ?', [newId, oldId]);
  await tx.execute('UPDATE scheduled_payments SET category_id = ? WHERE category_id = ?', [newId, oldId]);
}
async function cascadeAccountReferences(tx: SqliteTransaction, oldId: string, newId: string): Promise<void> {
  await tx.execute('UPDATE transactions SET account_id = ? WHERE account_id = ?', [newId, oldId]);
  // docs/82 phase 4 — a scheduled transfer between the two merged accounts
  // would move money from an account to itself: retired first (deleted),
  // so the repoints below never leave a live rule with one account, which
  // the server refuses (scheduled_payments_transfer_accounts).
  const nowSp = nowUtc();
  await tx.execute(
    `UPDATE scheduled_payments SET deleted_at = ?, updated_at = ? WHERE deleted_at IS NULL
       AND ((account_id = ? AND to_account_id = ?) OR (account_id = ? AND to_account_id = ?))`,
    [nowSp, nowSp, oldId, newId, newId, oldId],
  );
  await tx.execute('UPDATE scheduled_payments SET account_id = ? WHERE account_id = ?', [newId, oldId]);
  await tx.execute('UPDATE scheduled_payments SET to_account_id = ?, updated_at = ? WHERE to_account_id = ?', [newId, nowSp, oldId]);

  // docs/82 — transfer sides too. A transfer between the two accounts being
  // merged moved money from an account to itself: nothing happened, and the
  // table refuses from = to, so it is removed (a real DELETE, which also
  // lets the old account's DELETE pass the server's foreign key).
  await tx.execute(
    'DELETE FROM transfers WHERE (from_account_id = ? AND to_account_id = ?) OR (from_account_id = ? AND to_account_id = ?)',
    [oldId, newId, newId, oldId],
  );
  const nowTr = nowUtc();
  await tx.execute('UPDATE transfers SET from_account_id = ?, updated_at = ? WHERE from_account_id = ?', [newId, nowTr, oldId]);
  await tx.execute('UPDATE transfers SET to_account_id = ?, updated_at = ? WHERE to_account_id = ?', [newId, nowTr, oldId]);

  // docs/50 split legs too — left out before 2026-11-25, which left legs
  // on a deleted account (the api refused the account's DELETE on
  // transaction_splits_account_id_fkey). A purchase split across both
  // accounts ends with two legs on newId: they become one leg, and a
  // purchase left on a single account stops being a split, the same shape
  // endSplit writes.
  const touched = await tx.getAll<{ transactionId: string }>(
    'SELECT DISTINCT transaction_id AS transactionId FROM transaction_splits WHERE account_id = ?',
    [oldId],
  );
  if (touched.length === 0) return;
  const now = nowUtc();
  await tx.execute('UPDATE transaction_splits SET account_id = ?, updated_at = ? WHERE account_id = ?', [newId, now, oldId]);
  for (const { transactionId } of touched) {
    const legs = await tx.getAll<{ id: string; accountId: string; amountCents: number }>(
      'SELECT id, account_id AS accountId, amount_cents AS amountCents FROM transaction_splits WHERE transaction_id = ? ORDER BY id',
      [transactionId],
    );
    const onNew = legs.filter((l) => l.accountId === newId);
    if (onNew.length > 1) {
      const sum = onNew.reduce((s, l) => s + l.amountCents, 0);
      await tx.execute('UPDATE transaction_splits SET amount_cents = ?, updated_at = ? WHERE id = ?', [sum, now, onNew[0].id]);
      for (const extra of onNew.slice(1)) await tx.execute('DELETE FROM transaction_splits WHERE id = ?', [extra.id]);
    }
    if (new Set(legs.map((l) => l.accountId)).size === 1) {
      await tx.execute('DELETE FROM transaction_splits WHERE transaction_id = ?', [transactionId]);
      await tx.execute('UPDATE transactions SET account_id = ?, updated_at = ? WHERE id = ?', [newId, now, transactionId]);
    }
  }
}

// Manual-merge-only entry points: unlike applySignInMergePlan's rewrites,
// there's never a "reinsert under a new id" case here — both rows already
// exist locally, this just collapses loserId into an existing survivorId.
async function mergeCategoryInto(tx: SqliteTransaction, loserId: string, survivorId: string): Promise<void> {
  await tx.execute('DELETE FROM categories WHERE id = ?', [loserId]);
  await cascadeCategoryReferences(tx, loserId, survivorId);
}
async function mergeAccountInto(tx: SqliteTransaction, loserId: string, survivorId: string): Promise<void> {
  await tx.execute('DELETE FROM accounts WHERE id = ?', [loserId]);
  await cascadeAccountReferences(tx, loserId, survivorId);
}

// Shared by seeding and addAccount — one place that knows the accounts
// INSERT shape.
async function insertAccountRow(a: Account): Promise<void> {
  await db.execute(
    `INSERT INTO accounts (id, institution, name, kind, archived, owner_user_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [a.id, a.institution, a.name, a.kind, a.archived ? 1 : 0, a.ownerUserId, a.updatedAt],
  );
}

// One place that knows the transactions INSERT shape — addTransaction,
// posted schedule occurrences and the P2P merge all write through it.
async function insertTransactionRow(tx: Pick<SqliteTransaction, 'execute'>, t: Transaction): Promise<void> {
  await tx.execute(
    `INSERT INTO transactions (id, account_id, category_id, amount_cents, currency, occurred_at, note, merchant, source, ai_raw, deleted_at, paid_by_user_id, created_by_user_id, schedule_id, occurrence_date, private_to_profile_id, patient_profile_id, premium_source_id, refund_of_transaction_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [t.id, t.accountId, t.categoryId, t.amountCents, t.currency, t.occurredAt, t.note, t.merchant, t.source, t.aiRaw, t.deletedAt, t.paidByUserId, t.createdByUserId, t.scheduleId, t.occurrenceDate, t.privateToProfileId ?? null, t.patientProfileId ?? null, t.premiumSourceId ?? null, t.refundOfTransactionId ?? null, t.updatedAt],
  );
}

// docs/82 — same, for transfers.
async function insertTransferRow(tx: Pick<SqliteTransaction, 'execute'>, t: Transfer): Promise<void> {
  await tx.execute(
    `INSERT INTO transfers (id, from_account_id, from_amount_cents, from_currency, to_account_id, to_amount_cents, to_currency, occurred_at, note, source, import_source_id, created_by_user_id, private_to_profile_id, schedule_id, occurrence_date, deleted_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [t.id, t.fromAccountId, t.fromAmountCents, t.fromCurrency, t.toAccountId, t.toAmountCents, t.toCurrency, t.occurredAt, t.note, t.source, t.importSourceId, t.createdByUserId, t.privateToProfileId, t.scheduleId ?? null, t.occurrenceDate ?? null, t.deletedAt, t.updatedAt],
  );
}

// docs/86 — same, for plans and coverage rows.
async function insertCoverageSourceRow(tx: Pick<SqliteTransaction, 'execute'>, c: CoverageSource): Promise<void> {
  await tx.execute(
    `INSERT INTO coverage_sources (id, name, kind, holder_profile_id, plan_type, category_ids, archived, deleted_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [c.id, c.name, c.kind, c.holderProfileId, c.planType, JSON.stringify(c.categoryIds), c.archived ? 1 : 0, c.deletedAt, c.updatedAt],
  );
}
async function insertDependentRow(tx: Pick<SqliteTransaction, 'execute'>, d: Dependent): Promise<void> {
  await tx.execute('INSERT INTO dependents (id, name, kind, archived, deleted_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [
    d.id,
    d.name,
    d.kind,
    d.archived ? 1 : 0,
    d.deletedAt,
    d.updatedAt,
  ]);
}
async function insertCoverageRow(tx: Pick<SqliteTransaction, 'execute'>, c: TransactionCoverage): Promise<void> {
  await tx.execute(
    `INSERT INTO transaction_coverages (id, transaction_id, source_id, kind, amount_cents, status, claimed_on, deductible_cents, reimbursement_transaction_id, note, deleted_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      c.id,
      c.transactionId,
      c.sourceId,
      c.kind,
      c.amountCents,
      c.status,
      c.claimedOn,
      c.deductibleCents,
      c.reimbursementTransactionId,
      c.note,
      c.deletedAt,
      c.updatedAt,
    ],
  );
}

// docs/57 — same, for scheduled_payments.
async function insertScheduledPaymentRow(tx: Pick<SqliteTransaction, 'execute'>, r: ScheduledPayment): Promise<void> {
  await tx.execute(
    `INSERT INTO scheduled_payments (id, name, account_id, category_id, amount_cents, amount_mode, currency, merchant, note, paid_by_user_id, kind, freq, interval_count, anchor_date, occurrence_count, end_date, start_index, auto_post, paused, archived, deleted_at, to_account_id, premium_source_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [r.id, r.name, r.accountId, r.categoryId, r.amountCents, r.amountMode, r.currency, r.merchant, r.note, r.paidByUserId, r.kind, r.freq, r.intervalCount, r.anchorDate, r.occurrenceCount, r.endDate, r.startIndex, r.autoPost ? 1 : 0, r.paused ? 1 : 0, r.archived ? 1 : 0, r.deletedAt ?? null, r.toAccountId ?? null, r.premiumSourceId ?? null, r.updatedAt],
  );
}

// docs/57 D208/D210/D212 — writes posted occurrences as real transactions,
// atomically. Each id is uuidv5(schedule_id + occurrence_date), computed
// before the write lock is taken; an id that already exists locally (a
// StrictMode double-run, a second tap, or a row already downloaded from
// another device) is left untouched, never overwritten. `skip` writes the
// row already soft-deleted — a skip is a posted-then-deleted occurrence,
// so it syncs like any delete and keeps suppressing the projection.
async function postOccurrenceRows(
  items: { rule: ScheduledPayment; occ: Occurrence }[],
  opts: { skip: boolean; accountFallback: string },
): Promise<string[]> {
  const ids = await Promise.all(items.map(({ rule, occ }) => occurrenceTransactionId(rule.id, occ.date)));
  await db.writeTransaction(async (tx) => {
    const now = nowUtc();
    for (let i = 0; i < items.length; i++) {
      const { rule, occ } = items[i];
      // docs/82 phase 4 — a scheduled transfer posts a transfers row, same
      // deterministic id, same "already there wins" rule.
      if (rule.toAccountId && rule.accountId) {
        const had = await tx.getAll<{ id: string }>('SELECT id FROM transfers WHERE id = ?', [ids[i]]);
        if (had.length > 0) continue;
        const cents = Math.abs(occ.amountCents);
        await insertTransferRow(tx, {
          id: ids[i],
          fromAccountId: rule.accountId,
          fromAmountCents: cents,
          fromCurrency: rule.currency,
          toAccountId: rule.toAccountId,
          toAmountCents: cents,
          toCurrency: rule.currency,
          occurredAt: occurrenceOccurredAt(occ.date),
          note: occurrenceNote(rule, occ),
          source: 'schedule',
          importSourceId: null,
          createdByUserId: getLocalUserId(),
          privateToProfileId: null,
          scheduleId: rule.id,
          occurrenceDate: occ.date,
          deletedAt: opts.skip ? now : null,
          updatedAt: now,
        });
        continue;
      }
      const existing = await tx.getAll<{ id: string }>('SELECT id FROM transactions WHERE id = ?', [ids[i]]);
      if (existing.length > 0) continue;
      await insertTransactionRow(tx, {
        id: ids[i],
        // A null accountId means "split across accounts" (docs/50) on a
        // transaction — never what a rule without an account intends.
        accountId: rule.accountId ?? opts.accountFallback,
        categoryId: rule.categoryId,
        amountCents: occ.amountCents,
        currency: rule.currency,
        occurredAt: occurrenceOccurredAt(occ.date),
        note: occurrenceNote(rule, occ),
        merchant: rule.merchant,
        source: 'schedule',
        aiRaw: null,
        deletedAt: opts.skip ? now : null,
        paidByUserId: rule.paidByUserId,
        createdByUserId: getLocalUserId(),
        scheduleId: rule.id,
        occurrenceDate: occ.date,
        privateToProfileId: null,
        premiumSourceId: rule.premiumSourceId ?? null, // docs/86 INS-D19
        updatedAt: now,
      });
    }
  });
  return ids;
}

// docs/48 D176 — upserts this device's own row (id, current profile,
// current label) whenever any of those might have changed: after
// connecting sync, after the sign-in profile picker (D177) settles which
// profile this device belongs to, and whenever the device's own label is
// edited (Settings). Genuinely an upsert (unlike every other table's
// separate addX/updateX pair, which trust the caller to know which
// applies) since none of those call sites can cheaply know in advance
// whether this device already has a row. Only meaningful once signed in
// — profiles/devices don't exist locally at all before that (docs/48
// stays entirely inside the paid/synced tier, never local-only mode).
async function touchDevice(): Promise<void> {
  if (!getAuthAccount()) return;
  const id = getDeviceId();
  const profileId = getLocalUserId();
  // Only once this device's identity is a real profile — a devices row
  // pointing at a nonexistent profile is rejected by the server
  // (devices_profile_id_fkey). The next touchDevice() after a profile
  // exists (sign-in picker, reconnect) writes the row.
  const profile = await db.getAll<{ id: string }>('SELECT id FROM profiles WHERE id = ?', [profileId]);
  if (profile.length === 0) return;
  const label = effectiveDeviceLabel();
  const now = nowUtc();
  const existing = await db.getAll<{ id: string }>('SELECT id FROM devices WHERE id = ?', [id]);
  if (existing.length > 0) {
    await db.execute('UPDATE devices SET profile_id = ?, label = ?, last_seen_at = ?, updated_at = ? WHERE id = ?', [
      profileId,
      label,
      now,
      now,
      id,
    ]);
  } else {
    await db.execute('INSERT INTO devices (id, profile_id, label, last_seen_at, updated_at) VALUES (?, ?, ?, ?, ?)', [
      id,
      profileId,
      label,
      now,
      now,
    ]);
  }
}

// ---- one-time seed on an empty database ----

async function seedIfEmpty() {
  // Categories/category_keywords plus two starter accounts (Cash,
  // Checking — seed.ts's seedAccounts) — real starter defaults every
  // install needs (the Tier 1 parser has nothing to match against without
  // the keyword vocabulary; EntryZone can't log anything without an
  // account), not demo data. Transactions/budgets used to be seeded too
  // as fake UI-dev fixtures (Visa/Costco/Uber/...), which meant every real
  // new user's first launch silently mixed fictional financial data into
  // their own store. Still removed — no transactions or balances here.
  //
  // Starter accounts ride the same one-time "categories is empty" gate
  // rather than their own "accounts is empty" check on purpose: a user
  // who deletes both must not see them reappear on the next launch.
  //
  // Still skipped entirely once signed in (docs/45's discardAndAdopt-
  // AccountId bug): a signed-in device belongs to a real account and
  // should get real data from sync, never seed defaults locally that
  // might collide with what's about to download. Checked before the
  // transaction, not inside it — this is a read of a completely separate
  // store (localStorage), not a race with the writeTransaction's own
  // emptiness check below.
  if (getAuthAccount()) return;
  try {
    await db.writeTransaction(async (tx) => {
      // The emptiness check must run inside the same transaction as the
      // inserts below, not before it — React StrictMode's dev-mode
      // mount→cleanup→mount double-invokes this function, and
      // writeTransaction calls are serialized (PowerSync queues them on a
      // mutex), so a check done *outside* the transaction can see "empty"
      // for both concurrent calls before either has committed. Checking
      // inside means the second call's check runs only after the first's
      // transaction has fully committed, so it correctly sees non-empty
      // and skips seeding instead of racing on the same hardcoded IDs.
      const existing = await tx.getAll<{ id: string }>('SELECT id FROM categories LIMIT 1');
      if (existing.length > 0) return;

      // One shared timestamp for the whole seed batch rather than a fresh
      // nowUtc() per row — these rows are all "created right now, as one
      // batch," so there's no real distinction between them worth a
      // separate call per insert.
      const seededAt = nowUtc();
      for (const c of seedCategories) {
        await tx.execute(
          `INSERT INTO categories (id, name, kind, parent_id, archived, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
          [c.id, c.name, c.kind, c.parentId, c.archived ? 1 : 0, seededAt],
        );
      }
      for (const k of seedCategoryKeywords) {
        await tx.execute(
          `INSERT INTO category_keywords (id, category_id, keyword, hits) VALUES (?, ?, ?, ?)`,
          [k.id, k.categoryId, k.keyword, k.hits],
        );
      }
      for (const a of seedAccounts) {
        await tx.execute(
          `INSERT INTO accounts (id, institution, name, kind, archived, owner_user_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [crypto.randomUUID(), a.institution, a.name, a.kind, 0, getLocalUserId(), seededAt],
        );
      }
    });
  } catch (err) {
    // Message and stack spelled out: Capacitor's native console bridge
    // prints a bare Error object as {} (docs/64).
    console.error('flowtab: seed transaction FAILED, rolled back', err instanceof Error ? `${err.message}\n${err.stack}` : err);
    throw err;
  }
}

// ---- store ----

interface StoreState {
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  transactionSplits: TransactionSplit[];
  transfers: Transfer[]; // docs/82
  coverageSources: CoverageSource[]; // docs/86
  dependents: Dependent[]; // docs/86 INS-D26
  transactionCoverages: TransactionCoverage[]; // docs/86
  scheduledPayments: ScheduledPayment[];
  budgets: Budget[];
  categoryKeywords: CategoryKeyword[];
  profiles: Profile[];
  devices: Device[];
}

interface StoreApi extends StoreState {
  addTransaction: (tx: Transaction) => void;
  updateTransaction: (transactionId: string, patch: Partial<Transaction>) => void;
  deleteTransaction: (transactionId: string) => void;
  // "Find duplicates" tool (duplicateTransactions.ts) — resolving a group
  // soft-deletes every member except the tapped keeper. Wrapped in one
  // db.writeTransaction (same atomicity convention as mergeAccounts/
  // mergeCategories) instead of N independent fire-and-forget
  // deleteTransaction() calls, so a group's rows converge together.
  deleteTransactions: (transactionIds: string[]) => Promise<void>;
  categorizeTransaction: (transactionId: string, categoryId: string) => void;
  // docs/50 — per-leg CRUD once a transaction is already split (see
  // startSplit/endSplit below for entering/leaving split mode). No
  // soft-delete on this table — same convention as budgets' own children.
  addTransactionSplit: (split: TransactionSplit) => void;
  updateTransactionSplit: (splitId: string, patch: Partial<Pick<TransactionSplit, 'accountId' | 'amountCents'>>) => void;
  removeTransactionSplit: (splitId: string) => void;
  // Converts an ordinary transaction into a split one: nulls its
  // account_id and seeds `legs` (2+) as transaction_splits rows, in one
  // db.writeTransaction. amountCents (the total) is untouched — the legs
  // are independent facts about how that same fixed total was paid.
  // Wrapped atomically because an interrupted transition (e.g. tab closed
  // between nulling account_id and inserting the first leg) would leave a
  // transaction excluded from every account's balance — worse than any
  // bug the old split_group_id design had.
  startSplit: (transactionId: string, legs: { id: string; accountId: string; amountCents: number }[]) => Promise<void>;
  // Converts a split transaction back to ordinary: deletes every split
  // row and restores a real account_id, atomically (same reasoning as
  // startSplit above).
  endSplit: (transactionId: string, accountId: string) => Promise<void>;
  // docs/57 — scheduled payments. Rules are never hard-deleted (archive
  // via updateScheduledPayment), so posted transactions' schedule_id
  // always resolves.
  // docs/82 — transfers between own accounts. Soft delete like transactions.
  addTransfer: (transfer: Transfer) => void;
  updateTransfer: (transferId: string, patch: Partial<Transfer>) => void;
  deleteTransfer: (transferId: string) => void;
  // D339 — turn a transaction into a transfer (and back). Atomic: the new
  // row is written and the old one soft-deleted in one write. Return the
  // new row's id, or null when it can't be done (a split purchase, or no
  // second account to move money to).
  transactionToTransfer: (transactionId: string) => Promise<string | null>;
  transferToTransaction: (transferId: string, direction?: 'expense' | 'income') => Promise<string | null>;
  // docs/86 — health plans (archived, never deleted, while anything
  // points at them) and what they covered on an expense.
  addCoverageSource: (source: CoverageSource) => void;
  updateCoverageSource: (sourceId: string, patch: Partial<CoverageSource>) => void;
  // docs/86 INS-D26 — children and pets (patients only).
  addDependent: (dependent: Dependent) => void;
  updateDependent: (dependentId: string, patch: Partial<Pick<Dependent, 'name' | 'kind' | 'archived'>>) => void;
  // docs/90 R-D4 — logs money back for a purchase as its own positive
  // record in the purchase's category and currency, linked to it.
  logRefund: (
    purchaseId: string,
    refund: { accountId: string; amountCents: number; occurredAt: string; note: string | null },
  ) => Promise<string | null>;
  // R-D5 — links an existing positive record to a purchase (taking the
  // purchase's category), or unlinks it with null.
  linkRefund: (refundId: string, purchaseId: string | null) => void;
  addCoverage: (coverage: TransactionCoverage) => void;
  updateCoverage: (coverageId: string, patch: Partial<TransactionCoverage>) => void;
  // Soft delete. A received claim must be un-received first.
  deleteCoverage: (coverageId: string) => void;
  // INS-D14 — logs the deposit as its own record (positive, the expense's
  // category) and links the claim to it, atomically. Returns its id.
  receiveClaim: (
    coverageId: string,
    deposit: { accountId: string; amountCents: number; occurredAt: string; note: string },
  ) => Promise<string | null>;
  // Back to "claimed": the deposit record is soft-deleted.
  unreceiveClaim: (coverageId: string) => Promise<void>;
  // "Update balance": logs the difference between the account's balance in
  // `currency` and `targetCents`; null when it already matches.
  adjustBalance: (accountId: string, currency: string, targetCents: number) => Promise<string | null>;
  addScheduledPayment: (rule: ScheduledPayment) => void;
  updateScheduledPayment: (ruleId: string, patch: Partial<ScheduledPayment>) => void;
  // D210 "change this and future" for timing changes on a rule that
  // already has posted history: ends (and archives) the old rule the day
  // before newAnchor and starts a new rule there with `patch` applied,
  // keeping installment numbering continuous. One atomic write; returns
  // the new rule's id.
  splitScheduledPayment: (ruleId: string, newAnchor: string, patch: Partial<ScheduledPayment>) => Promise<string>;
  // D212 — posts one occurrence as a real transaction (or, with skip, as
  // an already-soft-deleted one). Idempotent per occurrence. Returns the
  // transaction's deterministic id.
  postOccurrence: (rule: ScheduledPayment, occ: Occurrence, opts?: { skip?: boolean }) => Promise<string>;
  // docs/57 D217 — soft-deletes the rule and every still-live transaction
  // it posted, in one atomic write. Already-skipped rows are left as they
  // are (they're deleted already).
  deleteScheduledPayment: (ruleId: string) => Promise<void>;
  // docs/81 — writes a built import (importPlan.ts buildImportBatch) in
  // one atomic write: new accounts and categories first, then
  // transactions and their split legs. Any id already present is left
  // as it is (a second tap, or a row that arrived by sync meanwhile), so
  // importing twice can't duplicate. Returns how many transactions were
  // actually written.
  importBatch: (batch: ImportBatch) => Promise<number>;
  addAccount: (account: Account) => void;
  updateAccount: (accountId: string, patch: Partial<Account>) => void;
  addCategory: (category: Category) => void;
  updateCategory: (categoryId: string, patch: Partial<Category>) => void;
  addBudget: (budget: Budget) => void;
  updateBudget: (budgetId: string, patch: Partial<Budget>) => void;
  removeBudget: (budgetId: string) => void;
  balancesFor: (accountId: string) => { currency: string; cents: number }[];
  defaultAccountId: () => string;
  defaultCurrencyFor: (accountId: string) => string;
  // A new feature request: an account can be linked to a real profile as
  // its owner (Account.ownerUserId), so a transaction created against it
  // defaults its payer to that profile automatically instead of asking
  // every time. Falls back to this device's own identity for a "Shared"
  // account (ownerUserId: null) or an unknown accountId — the same
  // default every entry path already used before this existed.
  defaultPayerFor: (accountId: string) => string;
  rankedAccounts: () => Account[];
  rankedCurrencies: (accountId: string) => string[];
  rankedCategories: () => Category[];
  rankedMerchants: (excludeTransactionId?: string) => string[];
  // Wipes every local table and reloads so seedIfEmpty repopulates fresh —
  // a dev-stage escape hatch for exactly the situation that keeps
  // recurring while the schema is still actively changing: old rows
  // missing a column that didn't exist when they were written. Not a
  // substitute for real migrations, just the honest option available
  // before this app has any (docs/01 D1 doesn't have a migration story
  // yet, and doesn't need one until there's a real user to migrate).
  resetLocalData: () => Promise<void>;
  // docs/25 D119 / docs/24: applies a peer's full dataset (received over
  // a P2P sync) using docs/24's merge rules. adoptPeerIdentity is docs/25
  // D125-D127's own-device identity unification — true only for the
  // joining device in "my own device" pairing, false for every other
  // case (someone-else pairing, or the non-joining side of an own-device
  // pairing).
  applyPeerDataset: (peer: PeerDataset, adoptPeerIdentity: boolean) => Promise<MergeSummary>;
  // docs/05 D14/D11: rewrites every local row's owner/payer/creator to
  // newId and adopts it as this device's own identity — the auth
  // equivalent of applyPeerDataset's adoptPeerIdentity rewrite, minus the
  // peer-dataset merge (there's no other device's rows to insert here,
  // just this device's own local data reconciling with the account id
  // the server just resolved). Safe to call even when there's nothing to
  // rewrite (fresh device, D14's "skip the prompt" case) — a no-op then.
  adoptAccountId: (newId: string) => Promise<void>;
  // docs/46 D164/D167/D168/D169 — replaces adoptAccountId for the "real
  // local data to reconcile" case: applies mergeMatch.ts's resolved
  // category/account rewrites (a merge/"keep theirs" deletes the local
  // row and cascades every reference to the server's id; a split/"keep
  // mine" gives the local row a fresh id and reinserts it, still
  // cascading references) and, only when `identity` is set (D165's "my
  // own device" branch — never for "someone else"), rewrites owner/payer/
  // creator via the same rewriteOwnerIdentity() applyPeerDataset already
  // uses. One atomic transaction: a partial rewrite would leave
  // references pointing at ids that no longer exist.
  //
  // discardAccountIds: untouched starter accounts (seed.ts's
  // isUntouchedSeedAccount) dropped outright instead of matched — the
  // existing profile already has its own real accounts coming down via
  // sync. Plain deletes, no cascade needed: untouched means nothing
  // references them.
  applySignInMergePlan: (plan: {
    categoryRewrites: CategoryRewrite[];
    accountRewrites: AccountRewrite[];
    discardAccountIds: string[];
    identity: { newId: string } | null;
  }) => Promise<void>;
  // docs/05 D14's third option, added after real use surfaced the gap:
  // "merge" and "keep separate" don't cover the common case of a
  // never-touched fresh device whose only "existing data" is
  // seedIfEmpty()'s own demo placeholders — nothing worth merging, but
  // "keep separate" means never actually signing in for real either.
  // Wipes local data (db.disconnectAndClear(), same as Settings' Reset
  // local data — clears PowerSync's pending-upload queue too, so none of
  // the discarded demo rows ever get uploaded) and adopts newId as this
  // device's identity outright, no row-rewrite needed since nothing's
  // left to rewrite. docs/75 D285: seedStarter for a brand-new account,
  // which has nothing to download — an existing one never gets seeded
  // (docs/45 #7).
  discardAndAdoptAccountId: (newId: string, options?: { seedStarter?: boolean }) => Promise<void>;
  // Manual, user-triggered record-level merge (backlog 2026-08-23) —
  // distinct from applySignInMergePlan above: no matching/reconciliation
  // step, the user has already picked which rows are duplicates. Folds
  // every id in loserIds into survivorId in one atomic write; the picker
  // (AccountsScreen/CategoriesScreen) is responsible for never offering an
  // illegal combination (self-merge, cross-kind, depth-cap violation via
  // manualMerge.ts) — these methods trust their input.
  mergeCategories: (survivorId: string, loserIds: string[]) => Promise<void>;
  // "Add starter categories" (starterCategories.ts) — inserts the chosen
  // offers and their parser keywords in one write, skipping any id that
  // appeared meanwhile (another device, a double tap).
  addStarterCategories: (offers: StarterOffer[]) => Promise<void>;
  mergeAccounts: (survivorId: string, loserIds: string[]) => Promise<void>;
  // docs/48 D175/D177 — creates a brand-new household member's profile
  // ("Someone new" in the sign-in picker). Does NOT adopt it as this
  // device's own identity — the caller (AuthVerifyScreen) does that
  // itself via setLocalUserId(), same as picking an existing profile.
  addProfile: (profile: Omit<Profile, ApiProfileField>) => void;
  // Renaming a profile (e.g. the "Wife" placeholder from docs/48's
  // production backfill) — not surfaced in any UI by this pass, but the
  // same generic patch shape every other updateX method already has.
  updateProfile: (profileId: string, patch: Partial<Omit<Profile, ApiProfileField>>) => void;
  // docs/77 — mirrors a PIN the server just set or removed, so the screens
  // don't wait for it to sync down.
  notePinChanged: (profileId: string, hasPin: boolean) => void;
  // docs/77 D304 — mirrors a dismissed reset notice until the api's copy syncs.
  notePinResetSeen: (profileId: string) => void;
  // docs/48 D176 — upserts this device's own devices row. Exposed on the
  // API (rather than only the module-level touchDevice()) so components
  // can call it after whatever just changed: connecting sync, settling
  // the sign-in profile picker, or editing this device's own label.
  touchDevice: () => Promise<void>;
  // docs/71 D253 — drops another device's row after its session was
  // revoked server-side (auth.ts's revokeDevice). Synced like any delete.
  removeDevice: (deviceId: string) => void;
}

const StoreContext = createContext<StoreApi | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<StoreState>({
    accounts: [],
    categories: [],
    transactions: [],
    transactionSplits: [],
    transfers: [],
    coverageSources: [],
    dependents: [],
    transactionCoverages: [],
    scheduledPayments: [],
    budgets: [],
    categoryKeywords: [],
    profiles: [],
    devices: [],
  });

  useEffect(() => {
    const controller = new AbortController();

    seedIfEmpty()
      .catch((err) => console.error('flowtab: seed failed', err instanceof Error ? `${err.message}\n${err.stack}` : err))
      .finally(() => {
        if (controller.signal.aborted) return;

        // `ready` used to flip true as soon as these five watches were
        // registered, not once they'd actually delivered their first real
        // rows — db.watch()'s first callback (even with triggerImmediate)
        // still crosses an async round-trip to the wa-sqlite worker, so
        // real content briefly rendered with every field still at its
        // initial-state default `[]`. That's not "no data," but looked
        // exactly like RecentList's genuine empty state ("Nothing logged
        // yet"), a real bug found from a real report. `ready` now waits
        // for every table's first snapshot before showing real content —
        // AppSkeleton stays up for that whole window instead.
        const pendingFirstLoad = new Set([
          'accounts',
          'categories',
          'transactions',
          'transactionSplits',
          'transfers',
          'coverageSources',
          'dependents',
          'transactionCoverages',
          'scheduledPayments',
          'budgets',
          'categoryKeywords',
          'profiles',
          'devices',
        ]);
        function markFirstLoad(table: string) {
          if (pendingFirstLoad.delete(table) && pendingFirstLoad.size === 0) setReady(true);
        }

        db.watch(
          'SELECT * FROM accounts',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, accounts: r.rows?._array.map(rowToAccount) ?? [] }));
              markFirstLoad('accounts');
            },
            onError: (err) => {
              console.error('flowtab: accounts watch failed', err);
              markFirstLoad('accounts');
            },
          },
          // triggerImmediate: without it, watch() only fires on a FUTURE
          // table change — it does not proactively query current state on
          // setup. Since seeding already happened by this point, omitting
          // this silently starves every watch of its initial data (no
          // error, just an empty array forever, until something else
          // happens to write to the table).
          { signal: controller.signal, triggerImmediate: true },
        );
        db.watch(
          'SELECT * FROM categories',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, categories: r.rows?._array.map(rowToCategory) ?? [] }));
              markFirstLoad('categories');
            },
            onError: (err) => {
              console.error('flowtab: categories watch failed', err);
              markFirstLoad('categories');
            },
          },
          // triggerImmediate: without it, watch() only fires on a FUTURE
          // table change — it does not proactively query current state on
          // setup. Since seeding already happened by this point, omitting
          // this silently starves every watch of its initial data (no
          // error, just an empty array forever, until something else
          // happens to write to the table).
          { signal: controller.signal, triggerImmediate: true },
        );
        db.watch(
          'SELECT * FROM transactions ORDER BY occurred_at DESC',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, transactions: r.rows?._array.map(rowToTransaction) ?? [] }));
              markFirstLoad('transactions');
            },
            onError: (err) => {
              console.error('flowtab: transactions watch failed', err);
              markFirstLoad('transactions');
            },
          },
          // triggerImmediate: without it, watch() only fires on a FUTURE
          // table change — it does not proactively query current state on
          // setup. Since seeding already happened by this point, omitting
          // this silently starves every watch of its initial data (no
          // error, just an empty array forever, until something else
          // happens to write to the table).
          { signal: controller.signal, triggerImmediate: true },
        );
        db.watch(
          'SELECT * FROM transaction_splits',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, transactionSplits: r.rows?._array.map(rowToTransactionSplit) ?? [] }));
              markFirstLoad('transactionSplits');
            },
            onError: (err) => {
              console.error('flowtab: transaction_splits watch failed', err);
              markFirstLoad('transactionSplits');
            },
          },
          { signal: controller.signal, triggerImmediate: true },
        );
        db.watch(
          'SELECT * FROM transfers ORDER BY occurred_at DESC',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, transfers: r.rows?._array.map(rowToTransfer) ?? [] }));
              markFirstLoad('transfers');
            },
            onError: (err) => {
              console.error('flowtab: transfers watch failed', err);
              markFirstLoad('transfers');
            },
          },
          { signal: controller.signal, triggerImmediate: true },
        );
        // docs/86 — health plans and what they covered.
        db.watch(
          'SELECT * FROM coverage_sources ORDER BY name',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, coverageSources: r.rows?._array.map(rowToCoverageSource) ?? [] }));
              markFirstLoad('coverageSources');
            },
            onError: (err) => {
              console.error('flowtab: coverage_sources watch failed', err);
              markFirstLoad('coverageSources');
            },
          },
          { signal: controller.signal, triggerImmediate: true },
        );
        // docs/86 INS-D26 — children and pets.
        db.watch(
          'SELECT * FROM dependents ORDER BY name',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, dependents: r.rows?._array.map(rowToDependent) ?? [] }));
              markFirstLoad('dependents');
            },
            onError: (err) => {
              console.error('flowtab: dependents watch failed', err);
              markFirstLoad('dependents');
            },
          },
          { signal: controller.signal, triggerImmediate: true },
        );
        db.watch(
          'SELECT * FROM transaction_coverages',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, transactionCoverages: r.rows?._array.map(rowToTransactionCoverage) ?? [] }));
              markFirstLoad('transactionCoverages');
            },
            onError: (err) => {
              console.error('flowtab: transaction_coverages watch failed', err);
              markFirstLoad('transactionCoverages');
            },
          },
          { signal: controller.signal, triggerImmediate: true },
        );
        db.watch(
          'SELECT * FROM scheduled_payments',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, scheduledPayments: r.rows?._array.map(rowToScheduledPayment) ?? [] }));
              markFirstLoad('scheduledPayments');
            },
            onError: (err) => {
              console.error('flowtab: scheduled_payments watch failed', err);
              markFirstLoad('scheduledPayments');
            },
          },
          { signal: controller.signal, triggerImmediate: true },
        );
        db.watch(
          'SELECT * FROM budgets',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, budgets: r.rows?._array.map(rowToBudget) ?? [] }));
              markFirstLoad('budgets');
            },
            onError: (err) => {
              console.error('flowtab: budgets watch failed', err);
              markFirstLoad('budgets');
            },
          },
          // triggerImmediate: without it, watch() only fires on a FUTURE
          // table change — it does not proactively query current state on
          // setup. Since seeding already happened by this point, omitting
          // this silently starves every watch of its initial data (no
          // error, just an empty array forever, until something else
          // happens to write to the table).
          { signal: controller.signal, triggerImmediate: true },
        );
        db.watch(
          'SELECT * FROM category_keywords',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, categoryKeywords: r.rows?._array.map(rowToCategoryKeyword) ?? [] }));
              markFirstLoad('categoryKeywords');
            },
            onError: (err) => {
              console.error('flowtab: category_keywords watch failed', err);
              markFirstLoad('categoryKeywords');
            },
          },
          { signal: controller.signal, triggerImmediate: true },
        );
        db.watch(
          'SELECT * FROM profiles',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, profiles: r.rows?._array.map(rowToProfile) ?? [] }));
              markFirstLoad('profiles');
            },
            onError: (err) => {
              console.error('flowtab: profiles watch failed', err);
              markFirstLoad('profiles');
            },
          },
          { signal: controller.signal, triggerImmediate: true },
        );
        db.watch(
          'SELECT * FROM devices',
          [],
          {
            onResult: (r) => {
              setState((s) => ({ ...s, devices: r.rows?._array.map(rowToDevice) ?? [] }));
              markFirstLoad('devices');
            },
            onError: (err) => {
              console.error('flowtab: devices watch failed', err);
              markFirstLoad('devices');
            },
          },
          { signal: controller.signal, triggerImmediate: true },
        );
      });

    return () => controller.abort();
  }, []);

  // docs/05 "Reconnect after weeks offline": the access JWT is memory-only
  // (D13) and lost on every reload, but a prior sign-in on this device is
  // still remembered (auth.ts's non-secret email/userId marker) — attempt
  // a silent reconnect via the refresh cookie once on load rather than
  // requiring a fresh sign-in every time the app is opened. connectSync's
  // fetchCredentials returning null (cookie expired/revoked) just leaves
  // the SDK disconnected; nothing here needs to distinguish why.
  useEffect(() => {
    // docs/48 D176 — also refresh this device's own devices row on the
    // same reconnect, so a stale label/profile from before a rename or a
    // profile switch doesn't linger forever on other devices' view of it.
    if (getAuthAccount()) void connectSync().then(() => touchDevice());
  }, []);

  // docs/57 D212 — auto-post: every due occurrence of an auto_post rule
  // becomes a real transaction as soon as this device sees it due, on any
  // device. Concurrent auto-posting elsewhere is safe by construction
  // (D208's deterministic ids locally, the upload handler's first-post-
  // wins insert server-side). Re-checks whenever rules or transactions
  // change, and when the app comes back to the foreground — `today` may
  // have rolled over while it sat in the background overnight.
  const [today, setToday] = useState(todayLocal);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') setToday(todayLocal());
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);
  const autoPosting = useRef(false);
  useEffect(() => {
    if (!ready || autoPosting.current) return;
    const rules = state.scheduledPayments.filter((r) => r.autoPost);
    if (rules.length === 0) return;
    const due = dueOccurrences(rules, postedKeys(state.transactions, state.transfers), today);
    if (due.length === 0) return;
    const byId = new Map(rules.map((r) => [r.id, r]));
    autoPosting.current = true;
    const fallback = state.accounts.find((a) => !a.archived)?.id ?? '';
    postOccurrenceRows(
      due.map((occ) => ({ rule: byId.get(occ.scheduleId)!, occ })),
      { skip: false, accountFallback: fallback },
    )
      .catch((err) => console.error('flowtab: auto-post failed', err))
      .finally(() => {
        autoPosting.current = false;
      });
  }, [ready, today, state.scheduledPayments, state.transactions, state.transfers, state.accounts]);

  const api = useMemo<StoreApi>(() => {
    const activeTx = () =>
      [...state.transactions]
        .filter((t) => !t.deletedAt)
        .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
    const activeTransfers = () => state.transfers.filter((t) => !t.deletedAt);

    // docs/50: an account used only through split legs (never as a plain
    // transaction's own accountId) still counts here — otherwise it'd
    // never rank by frequency at all.
    const rankAccounts = () => {
      const counts = new Map<string, number>();
      for (const t of activeTx()) {
        if (t.accountId !== null) counts.set(t.accountId, (counts.get(t.accountId) ?? 0) + 1);
      }
      const activeIds = new Set(activeTx().map((t) => t.id));
      for (const s of state.transactionSplits) {
        if (!activeIds.has(s.transactionId)) continue;
        counts.set(s.accountId, (counts.get(s.accountId) ?? 0) + 1);
      }
      for (const tr of activeTransfers()) {
        counts.set(tr.fromAccountId, (counts.get(tr.fromAccountId) ?? 0) + 1);
        counts.set(tr.toAccountId, (counts.get(tr.toAccountId) ?? 0) + 1);
      }
      return [...state.accounts]
        .filter((a) => !a.archived)
        .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0));
    };

    return {
      ...state,

      addTransaction(tx) {
        void insertTransactionRow(db, tx);
      },

      // docs/46 D170 — updated_at always bumped to now, regardless of
      // what's in patch: every updateX(patch) call site would otherwise
      // need to separately remember to include it, and any real change
      // to a row is, by definition, an update "now."
      updateTransaction(transactionId, patch) {
        const entries = (Object.entries(patch) as [keyof Transaction, unknown][]).filter(([k]) => k !== 'updatedAt');
        if (entries.length === 0) return;
        const setClause = entries.map(([k]) => `${TRANSACTION_COLUMNS[k]} = ?`).join(', ');
        void db.execute(`UPDATE transactions SET ${setClause}, updated_at = ? WHERE id = ?`, [
          ...entries.map(([, v]) => v),
          nowUtc(),
          transactionId,
        ]);
        // docs/86 INS-D14 — editing a reimbursement record's amount is
        // editing what the claim received.
        if (patch.amountCents !== undefined) {
          const claim = state.transactionCoverages.find((c) => c.reimbursementTransactionId === transactionId && !c.deletedAt);
          if (claim) {
            void db.execute('UPDATE transaction_coverages SET amount_cents = ?, updated_at = ? WHERE id = ?', [
              Math.max(0, patch.amountCents),
              nowUtc(),
              claim.id,
            ]);
          }
        }
        // docs/90 R-D8 — a purchase's refunds (and insurance
        // reimbursements) follow it: same category, currency, location,
        // payer and "Only me". They're locked on the refund's own screen.
        const inherited = (Object.keys(patch) as (keyof Transaction)[]).filter((k) =>
          (INHERITED_BY_REFUNDS as readonly string[]).includes(k),
        );
        if (inherited.length > 0) {
          const followers = refundIdsOf(state, transactionId);
          if (followers.length > 0) {
            const set = inherited.map((k) => `${TRANSACTION_COLUMNS[k]} = ?`).join(', ');
            void db.execute(
              `UPDATE transactions SET ${set}, updated_at = ? WHERE id IN (${followers.map(() => '?').join(', ')})`,
              [...inherited.map((k) => patch[k]), nowUtc(), ...followers],
            );
          }
        }
      },

      // Soft delete (deleted_at), not a real DELETE — db/schema.sql's
      // design principle: a device offline during a delete converges
      // cleanly, and it's how every list already filters (activeTx()).
      deleteTransaction(transactionId) {
        const now = nowUtc();
        void db.execute('UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', [
          now,
          now,
          transactionId,
        ]);
        // docs/86 — deleting a reimbursement record puts its claim back
        // to "claimed" (the money didn't arrive after all).
        const claim = state.transactionCoverages.find((c) => c.reimbursementTransactionId === transactionId && !c.deletedAt);
        if (claim) {
          void db.execute(
            "UPDATE transaction_coverages SET status = 'claimed', reimbursement_transaction_id = NULL, updated_at = ? WHERE id = ?",
            [now, claim.id],
          );
        }
      },

      deleteTransactions(transactionIds) {
        return db.writeTransaction(async (tx) => {
          const now = nowUtc();
          for (const id of transactionIds) {
            await tx.execute('UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, id]);
          }
        });
      },

      // docs/07 D26: categorize an inbox item in place.
      categorizeTransaction(transactionId, categoryId) {
        void db.execute('UPDATE transactions SET category_id = ?, updated_at = ? WHERE id = ?', [
          categoryId,
          nowUtc(),
          transactionId,
        ]);
      },

      addCoverageSource(source) {
        void insertCoverageSourceRow(db, source);
      },

      updateCoverageSource(sourceId, patch) {
        const entries = (Object.entries(patch) as [keyof CoverageSource, unknown][]).filter(([k]) => k !== 'updatedAt' && k !== 'id');
        if (entries.length === 0) return;
        const setClause = entries.map(([k]) => `${COVERAGE_SOURCE_COLUMNS[k]} = ?`).join(', ');
        const params = entries.map(([k, v]) => (k === 'archived' ? (v ? 1 : 0) : k === 'categoryIds' ? JSON.stringify(v) : v));
        void db.execute(`UPDATE coverage_sources SET ${setClause}, updated_at = ? WHERE id = ?`, [...params, nowUtc(), sourceId]);
      },

      addDependent(dependent) {
        void insertDependentRow(db, dependent);
      },

      updateDependent(dependentId, patch) {
        const cols: Record<string, unknown> = {};
        if (patch.name !== undefined) cols.name = patch.name;
        if (patch.kind !== undefined) cols.kind = patch.kind;
        if (patch.archived !== undefined) cols.archived = patch.archived ? 1 : 0;
        const keys = Object.keys(cols);
        if (keys.length === 0) return;
        void db.execute(`UPDATE dependents SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [
          ...keys.map((k) => cols[k]),
          nowUtc(),
          dependentId,
        ]);
      },

      addCoverage(coverage) {
        void insertCoverageRow(db, coverage);
      },

      updateCoverage(coverageId, patch) {
        const entries = (Object.entries(patch) as [keyof TransactionCoverage, unknown][]).filter(
          ([k]) => k !== 'updatedAt' && k !== 'id',
        );
        if (entries.length === 0) return;
        const setClause = entries.map(([k]) => `${TRANSACTION_COVERAGE_COLUMNS[k]} = ?`).join(', ');
        void db.execute(`UPDATE transaction_coverages SET ${setClause}, updated_at = ? WHERE id = ?`, [
          ...entries.map(([, v]) => v),
          nowUtc(),
          coverageId,
        ]);
      },

      deleteCoverage(coverageId) {
        const c = state.transactionCoverages.find((x) => x.id === coverageId);
        if (!c || c.reimbursementTransactionId) return;
        const now = nowUtc();
        void db.execute('UPDATE transaction_coverages SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, coverageId]);
      },

      async logRefund(purchaseId, refund) {
        const purchase = state.transactions.find((t) => t.id === purchaseId && !t.deletedAt);
        if (!purchase || purchase.amountCents >= 0 || refund.amountCents <= 0) return null;
        const id = crypto.randomUUID();
        await insertTransactionRow(db, {
          id,
          accountId: refund.accountId,
          categoryId: purchase.categoryId,
          amountCents: refund.amountCents,
          currency: purchase.currency,
          occurredAt: refund.occurredAt,
          note: refund.note,
          merchant: purchase.merchant,
          source: 'manual',
          aiRaw: null,
          deletedAt: null,
          paidByUserId: purchase.paidByUserId,
          createdByUserId: getLocalUserId(),
          scheduleId: null,
          occurrenceDate: null,
          privateToProfileId: purchase.privateToProfileId ?? null,
          refundOfTransactionId: purchase.id,
          updatedAt: nowUtc(),
        });
        return id;
      },

      linkRefund(refundId, purchaseId) {
        const purchase = purchaseId ? state.transactions.find((t) => t.id === purchaseId && !t.deletedAt) : undefined;
        if (purchaseId && (!purchase || purchaseId === refundId)) return;
        if (!purchase) {
          void db.execute('UPDATE transactions SET refund_of_transaction_id = NULL, updated_at = ? WHERE id = ?', [nowUtc(), refundId]);
          return;
        }
        // R-D8 — linking takes everything the purchase decides.
        void db.execute(
          `UPDATE transactions SET refund_of_transaction_id = ?, ${INHERITED_BY_REFUNDS.map((k) => `${TRANSACTION_COLUMNS[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
          [purchase.id, ...INHERITED_BY_REFUNDS.map((k) => purchase[k] ?? null), nowUtc(), refundId],
        );
      },

      async receiveClaim(coverageId, deposit) {
        const c = state.transactionCoverages.find((x) => x.id === coverageId && !x.deletedAt);
        const expense = c && state.transactions.find((t) => t.id === c.transactionId);
        if (!c || c.kind !== 'claim' || c.reimbursementTransactionId || !expense) return null;
        const id = crypto.randomUUID();
        const now = nowUtc();
        const amount = Math.max(0, deposit.amountCents);
        await db.writeTransaction(async (tx) => {
          await insertTransactionRow(tx, {
            id,
            accountId: deposit.accountId,
            categoryId: expense.categoryId,
            amountCents: amount,
            currency: expense.currency,
            occurredAt: deposit.occurredAt,
            note: deposit.note,
            merchant: expense.merchant,
            source: 'manual',
            aiRaw: null,
            deletedAt: null,
            paidByUserId: expense.paidByUserId,
            createdByUserId: getLocalUserId(),
            scheduleId: null,
            occurrenceDate: null,
            // A private expense's refund is just as private (docs/77).
            privateToProfileId: expense.privateToProfileId ?? null,
            updatedAt: now,
          });
          await tx.execute(
            "UPDATE transaction_coverages SET status = 'received', amount_cents = ?, reimbursement_transaction_id = ?, updated_at = ? WHERE id = ?",
            [amount, id, now, coverageId],
          );
        });
        return id;
      },

      async unreceiveClaim(coverageId) {
        const c = state.transactionCoverages.find((x) => x.id === coverageId && !x.deletedAt);
        if (!c) return;
        const now = nowUtc();
        await db.writeTransaction(async (tx) => {
          if (c.reimbursementTransactionId) {
            await tx.execute('UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, c.reimbursementTransactionId]);
          }
          await tx.execute(
            "UPDATE transaction_coverages SET status = 'claimed', reimbursement_transaction_id = NULL, updated_at = ? WHERE id = ?",
            [now, coverageId],
          );
        });
      },

      addTransfer(transfer) {
        void insertTransferRow(db, transfer);
      },

      updateTransfer(transferId, patch) {
        const entries = (Object.entries(patch) as [keyof Transfer, unknown][]).filter(([k]) => k !== 'updatedAt' && k !== 'id');
        if (entries.length === 0) return;
        const setClause = entries.map(([k]) => `${TRANSFER_COLUMNS[k]} = ?`).join(', ');
        void db.execute(`UPDATE transfers SET ${setClause}, updated_at = ? WHERE id = ?`, [
          ...entries.map(([, v]) => v),
          nowUtc(),
          transferId,
        ]);
      },

      deleteTransfer(transferId) {
        const now = nowUtc();
        void db.execute('UPDATE transfers SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, transferId]);
      },

      async transactionToTransfer(transactionId) {
        const t = state.transactions.find((x) => x.id === transactionId);
        if (!t || t.accountId === null) return null; // split purchases stay purchases
        // docs/86 — so do expenses with insurance coverage, and refunds.
        if (state.transactionCoverages.some((c) => !c.deletedAt && (c.transactionId === t.id || c.reimbursementTransactionId === t.id))) return null;
        // docs/90 — and refunds, or purchases with refunds.
        if (t.refundOfTransactionId || state.transactions.some((x) => !x.deletedAt && x.refundOfTransactionId === t.id)) return null;
        const other = rankAccounts().find((a) => a.id !== t.accountId);
        if (!other) return null;
        const cents = Math.abs(t.amountCents);
        // Money out of this account for an expense, into it for income.
        const fromAccountId = t.amountCents > 0 ? other.id : t.accountId;
        const toAccountId = t.amountCents > 0 ? t.accountId : other.id;
        const id = crypto.randomUUID();
        const now = nowUtc();
        await db.writeTransaction(async (tx) => {
          await insertTransferRow(tx, {
            id,
            fromAccountId,
            fromAmountCents: cents,
            fromCurrency: t.currency,
            toAccountId,
            toAmountCents: cents,
            toCurrency: t.currency,
            occurredAt: t.occurredAt,
            note: t.note,
            source: 'manual',
            importSourceId: null,
            createdByUserId: t.createdByUserId,
            privateToProfileId: t.privateToProfileId,
            deletedAt: null,
            updatedAt: now,
          });
          await tx.execute('UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, transactionId]);
        });
        return id;
      },

      async adjustBalance(accountId, currency, targetCents) {
        const current = computeBalances(activeTx(), state.transactionSplits, accountId, activeTransfers()).find((b) => b.currency === currency)?.cents ?? 0;
        const cents = adjustmentCents(current, targetCents);
        if (cents === 0) return null;
        const id = crypto.randomUUID();
        const now = nowUtc();
        const owner = state.accounts.find((a) => a.id === accountId)?.ownerUserId ?? null;
        await db.writeTransaction(async (tx) => {
          const existing = await tx.getOptional('SELECT id FROM categories WHERE id = ?', [ADJUSTMENT_CATEGORY_ID]);
          if (!existing) {
            await tx.execute(
              'INSERT INTO categories (id, name, kind, parent_id, archived, updated_at) VALUES (?, ?, ?, NULL, 1, ?)',
              [ADJUSTMENT_CATEGORY_ID, ADJUSTMENT_CATEGORY_NAME, 'expense', now],
            );
          }
          await insertTransactionRow(tx, {
            id,
            accountId,
            categoryId: ADJUSTMENT_CATEGORY_ID,
            amountCents: cents,
            currency,
            occurredAt: nowLocal(),
            note: null,
            merchant: null,
            source: 'manual',
            aiRaw: null,
            deletedAt: null,
            paidByUserId: owner ?? getLocalUserId(),
            createdByUserId: getLocalUserId(),
            scheduleId: null,
            occurrenceDate: null,
            privateToProfileId: null,
            updatedAt: now,
          });
        });
        return id;
      },

      async transferToTransaction(transferId, direction = 'expense') {
        const tr = state.transfers.find((x) => x.id === transferId);
        if (!tr) return null;
        const id = crypto.randomUUID();
        const now = nowUtc();
        // An expense leaves the from account; income lands in the to account.
        const income = direction === 'income';
        const accountId = income ? tr.toAccountId : tr.fromAccountId;
        const owner = state.accounts.find((a) => a.id === accountId)?.ownerUserId ?? null;
        await db.writeTransaction(async (tx) => {
          await insertTransactionRow(tx, {
            id,
            accountId,
            categoryId: null,
            amountCents: income ? tr.toAmountCents : -tr.fromAmountCents,
            currency: income ? tr.toCurrency : tr.fromCurrency,
            occurredAt: tr.occurredAt,
            note: tr.note,
            merchant: null,
            source: 'manual',
            aiRaw: null,
            deletedAt: null,
            paidByUserId: owner ?? tr.createdByUserId,
            createdByUserId: tr.createdByUserId,
            scheduleId: null,
            occurrenceDate: null,
            privateToProfileId: tr.privateToProfileId,
            updatedAt: now,
          });
          await tx.execute('UPDATE transfers SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, transferId]);
        });
        return id;
      },

      // docs/50 — no soft-delete on this table, same convention as
      // removeBudget: a split leg has no reason to be kept around once
      // removed (unlike transactions, which need deleted_at for the P2P
      // merge's existence checks and sync's LWW).
      addTransactionSplit(split) {
        void db.execute(
          'INSERT INTO transaction_splits (id, transaction_id, account_id, amount_cents, updated_at) VALUES (?, ?, ?, ?, ?)',
          [split.id, split.transactionId, split.accountId, split.amountCents, split.updatedAt],
        );
      },

      updateTransactionSplit(splitId, patch) {
        const entries = Object.entries(patch) as [keyof TransactionSplit, unknown][];
        if (entries.length === 0) return;
        const setClause = entries.map(([k]) => `${TRANSACTION_SPLIT_COLUMNS[k]} = ?`).join(', ');
        void db.execute(`UPDATE transaction_splits SET ${setClause}, updated_at = ? WHERE id = ?`, [
          ...entries.map(([, v]) => v),
          nowUtc(),
          splitId,
        ]);
      },

      removeTransactionSplit(splitId) {
        void db.execute('DELETE FROM transaction_splits WHERE id = ?', [splitId]);
      },

      // Wrapped atomically — see StoreApi's own comment on why an
      // interrupted transition here is worse than an interrupted ordinary
      // edit (a transaction excluded from every account's balance).
      startSplit(transactionId, legs) {
        const now = nowUtc();
        return db.writeTransaction(async (tx) => {
          await tx.execute('UPDATE transactions SET account_id = NULL, updated_at = ? WHERE id = ?', [now, transactionId]);
          for (const leg of legs) {
            await tx.execute(
              'INSERT INTO transaction_splits (id, transaction_id, account_id, amount_cents, updated_at) VALUES (?, ?, ?, ?, ?)',
              [leg.id, transactionId, leg.accountId, leg.amountCents, now],
            );
          }
        });
      },

      endSplit(transactionId, accountId) {
        const now = nowUtc();
        return db.writeTransaction(async (tx) => {
          await tx.execute('DELETE FROM transaction_splits WHERE transaction_id = ?', [transactionId]);
          await tx.execute('UPDATE transactions SET account_id = ?, updated_at = ? WHERE id = ?', [
            accountId,
            now,
            transactionId,
          ]);
        });
      },

      addScheduledPayment(rule) {
        void insertScheduledPaymentRow(db, rule);
      },

      updateScheduledPayment(ruleId, patch) {
        const entries = (Object.entries(patch) as [keyof ScheduledPayment, unknown][]).filter(
          ([k]) => k !== 'updatedAt' && k !== 'id',
        );
        if (entries.length === 0) return;
        const setClause = entries.map(([k]) => `${SCHEDULED_PAYMENT_COLUMNS[k]} = ?`).join(', ');
        const params = entries.map(([k, v]) => (SCHEDULED_PAYMENT_BOOLEANS.has(k) ? (v ? 1 : 0) : v));
        void db.execute(`UPDATE scheduled_payments SET ${setClause}, updated_at = ? WHERE id = ?`, [...params, nowUtc(), ruleId]);
      },

      async splitScheduledPayment(ruleId, newAnchor, patch) {
        const old = state.scheduledPayments.find((r) => r.id === ruleId);
        if (!old) throw new Error(`splitScheduledPayment: no rule ${ruleId}`);
        const now = nowUtc();
        const next: ScheduledPayment = {
          ...old,
          ...patch,
          id: crypto.randomUUID(),
          anchorDate: newAnchor,
          startIndex: splitStartIndex(old, newAnchor),
          endDate: patch.endDate !== undefined ? patch.endDate : old.endDate,
          archived: false,
          updatedAt: now,
        };
        await db.writeTransaction(async (tx) => {
          // Archived as well as ended: from the user's point of view it's
          // the same schedule, now continuing as the new rule — the old
          // one only stays around as its posted history's schedule_id.
          await tx.execute('UPDATE scheduled_payments SET end_date = ?, archived = 1, updated_at = ? WHERE id = ?', [
            addDays(newAnchor, -1),
            now,
            ruleId,
          ]);
          await insertScheduledPaymentRow(tx, next);
        });
        return next.id;
      },

      async postOccurrence(rule, occ, opts) {
        const fallback = rankAccounts()[0]?.id ?? '';
        const [id] = await postOccurrenceRows([{ rule, occ }], { skip: opts?.skip ?? false, accountFallback: fallback });
        return id;
      },

      async deleteScheduledPayment(ruleId) {
        const now = nowUtc();
        await db.writeTransaction(async (tx) => {
          await tx.execute('UPDATE scheduled_payments SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, ruleId]);
          await tx.execute(
            'UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE schedule_id = ? AND deleted_at IS NULL',
            [now, now, ruleId],
          );
          await tx.execute('UPDATE transfers SET deleted_at = ?, updated_at = ? WHERE schedule_id = ? AND deleted_at IS NULL', [
            now,
            now,
            ruleId,
          ]);
        });
      },

      async importBatch(batch) {
        let written = 0;
        await db.writeTransaction(async (tx) => {
          const exists = async (table: string, id: string) =>
            (await tx.getAll<{ id: string }>(`SELECT id FROM ${table} WHERE id = ?`, [id])).length > 0;
          for (const a of batch.accounts) {
            if (await exists('accounts', a.id)) continue;
            await tx.execute(
              `INSERT INTO accounts (id, institution, name, kind, archived, owner_user_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [a.id, a.institution, a.name, a.kind, a.archived ? 1 : 0, a.ownerUserId, a.updatedAt],
            );
          }
          for (const c of batch.categories) {
            if (await exists('categories', c.id)) continue;
            await tx.execute(`INSERT INTO categories (id, name, kind, parent_id, archived, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, [
              c.id,
              c.name,
              c.kind,
              c.parentId,
              c.archived ? 1 : 0,
              c.updatedAt,
            ]);
          }
          const skipped = new Set<string>();
          for (const t of batch.transactions) {
            if (await exists('transactions', t.id)) {
              skipped.add(t.id);
              continue;
            }
            await insertTransactionRow(tx, t);
            written += 1;
          }
          for (const sp of batch.splits) {
            if (skipped.has(sp.transactionId)) continue;
            await tx.execute(
              'INSERT INTO transaction_splits (id, transaction_id, account_id, amount_cents, updated_at) VALUES (?, ?, ?, ?, ?)',
              [sp.id, sp.transactionId, sp.accountId, sp.amountCents, sp.updatedAt],
            );
          }
          // docs/82 T-D15 — imported transfers; an id already here (an
          // earlier import, even deleted since) is left alone.
          for (const tr of batch.transfers) {
            if (await exists('transfers', tr.id)) continue;
            await insertTransferRow(tx, tr);
            written += 1;
          }
        });
        return written;
      },

      addAccount(account) {
        void insertAccountRow(account);
      },

      // Also how archiving works (docs/12 D56) — updateAccount(id, { archived: true }).
      updateAccount(accountId, patch) {
        const entries = (Object.entries(patch) as [keyof Account, unknown][]).filter(([k]) => k !== 'updatedAt');
        if (entries.length === 0) return;
        const setClause = entries.map(([k]) => `${ACCOUNT_COLUMNS[k]} = ?`).join(', ');
        const params = entries.map(([k, v]) => (k === 'archived' ? (v ? 1 : 0) : v));
        void db.execute(`UPDATE accounts SET ${setClause}, updated_at = ? WHERE id = ?`, [...params, nowUtc(), accountId]);
      },

      addCategory(category) {
        void db.execute(
          `INSERT INTO categories (id, name, kind, parent_id, archived, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
          [category.id, category.name, category.kind, category.parentId, category.archived ? 1 : 0, category.updatedAt],
        );
      },

      updateCategory(categoryId, patch) {
        const entries = (Object.entries(patch) as [keyof Category, unknown][]).filter(([k]) => k !== 'updatedAt');
        if (entries.length === 0) return;
        const setClause = entries.map(([k]) => `${CATEGORY_COLUMNS[k]} = ?`).join(', ');
        const params = entries.map(([k, v]) => (k === 'archived' ? (v ? 1 : 0) : v));
        void db.execute(`UPDATE categories SET ${setClause}, updated_at = ? WHERE id = ?`, [...params, nowUtc(), categoryId]);
      },

      addBudget(budget) {
        void db.execute(
          `INSERT INTO budgets (id, category_id, month, currency, amount_cents, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
          [budget.id, budget.categoryId, budget.month, budget.currency, budget.amountCents, budget.updatedAt],
        );
      },

      updateBudget(budgetId, patch) {
        const entries = (Object.entries(patch) as [keyof Budget, unknown][]).filter(([k]) => k !== 'updatedAt');
        if (entries.length === 0) return;
        const setClause = entries.map(([k]) => `${BUDGET_COLUMNS[k]} = ?`).join(', ');
        void db.execute(`UPDATE budgets SET ${setClause}, updated_at = ? WHERE id = ?`, [
          ...entries.map(([, v]) => v),
          nowUtc(),
          budgetId,
        ]);
      },

      // Budgets have no archived/deleted_at column (db/schema.sql) — unlike
      // accounts/categories/transactions, there's no reason to keep a
      // removed budget target around, so this is a real delete.
      removeBudget(budgetId) {
        void db.execute('DELETE FROM budgets WHERE id = ?', [budgetId]);
      },

      // docs/12 D58: one balance line per currency actually present, never
      // merged. docs/50: a split transaction's own row contributes nothing
      // (its accountId is null) — computeBalances (lib/balances.ts, unit
      // tested) adds its legs' contribution instead.
      balancesFor(accountId) {
        return computeBalances(activeTx(), state.transactionSplits, accountId, activeTransfers());
      },

      // D45/D46: defaults are derived from transaction history, not stored.
      // docs/50: skip a split transaction (null accountId) when looking for
      // "the most recent" — it has no single account to default to; the
      // most recent *ordinary* transaction's account is still a better
      // default than falling all the way to state.accounts[0].
      //
      // Only non-archived accounts qualify, and this user's own entries win
      // over a household member's synced ones — otherwise a partner's
      // latest Cash expense becomes everyone's default. With no usable
      // history at all, fall back to the most-used account rather than
      // state.accounts[0], which is just seed order (Cash).
      defaultAccountId() {
        const usable = new Set(state.accounts.filter((a) => !a.archived).map((a) => a.id));
        const candidates = activeTx().filter((t) => t.accountId !== null && usable.has(t.accountId));
        const localUserId = getLocalUserId();
        const recent = candidates.find((t) => t.createdByUserId === localUserId) ?? candidates[0];
        return recent?.accountId ?? rankAccounts()[0]?.id ?? state.accounts[0]?.id ?? '';
      },

      // Accounts don't have a currency of their own (see Account) — the
      // default shown for a new entry is this account's own last-used
      // currency if it has history, else the most recent transaction on
      // any account, else a hardcoded fallback.
      defaultCurrencyFor(accountId) {
        const recentOnAccount = activeTx().find((t) => t.accountId === accountId);
        if (recentOnAccount) return recentOnAccount.currency;
        return activeTx()[0]?.currency ?? 'CAD';
      },

      defaultPayerFor(accountId) {
        const owner = state.accounts.find((a) => a.id === accountId)?.ownerUserId;
        // docs/71 D252 — a removed owner isn't a sensible payer for new entries.
        if (!owner || state.profiles.some((p) => p.id === owner && p.deletedAt)) return getLocalUserId();
        return owner;
      },

      rankedAccounts: rankAccounts,

      // Ranked by this account's own transaction-currency history first
      // (accounts don't carry a currency of their own to seed with), then
      // every currency in use on any account, then sensible defaults — so
      // an account whose history is (or starts) single-currency is still
      // switchable to any currency in use elsewhere.
      rankedCurrencies(accountId) {
        const counts = new Map<string, number>();
        for (const t of activeTx()) if (t.accountId === accountId) {
          counts.set(t.currency, (counts.get(t.currency) ?? 0) + 1);
        }
        const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
        const seen = new Set<string>(ranked);
        for (const t of activeTx()) seen.add(t.currency);
        for (const c of ['CAD', 'BRL', 'USD']) seen.add(c);
        return [...seen];
      },

      rankedCategories() {
        const counts = new Map<string, number>();
        for (const t of activeTx()) {
          if (t.categoryId) counts.set(t.categoryId, (counts.get(t.categoryId) ?? 0) + 1);
        }
        return [...state.categories]
          .filter((c) => !c.archived && c.kind === 'expense')
          .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0));
      },

      // docs/15 D79: recency-ranked, not frequency — same signal as the
      // account/currency defaults (D45/D46). activeTx() is already sorted
      // occurredAt DESC, so a Set's insertion order (first-seen-wins) gives
      // exactly "most recently used first" for free.
      //
      // excludeTransactionId matters because the edit form autosaves the
      // Location field per keystroke (same pattern as Note): without
      // excluding the row being edited, its own in-progress text round-
      // trips through the DB and reappears here as a "suggestion" of
      // itself mid-typing.
      rankedMerchants(excludeTransactionId) {
        const seen = new Set<string>();
        for (const t of activeTx()) {
          if (t.merchant && t.id !== excludeTransactionId) seen.add(t.merchant);
        }
        return [...seen];
      },

      async adoptAccountId(newId) {
        await db.writeTransaction(async (tx) => {
          await rewriteOwnerIdentity(tx, getLocalUserId(), newId);
        });
      },

      async applySignInMergePlan(plan) {
        await db.writeTransaction(async (tx) => {
          for (const r of plan.categoryRewrites) {
            // DELETE + INSERT, not an UPDATE of the id column itself —
            // PowerSync's CRUD tracking (and the server's PATCH handler,
            // which never touches id) has no concept of "rename this row's
            // id," only insert/update/delete of a row at a given id. A
            // merge's `reinsert: null` means exactly that: delete the
            // local duplicate, nothing to re-add since the server already
            // has it at newId.
            await tx.execute('DELETE FROM categories WHERE id = ?', [r.oldId]);
            if (r.reinsert) {
              await tx.execute(
                `INSERT INTO categories (id, name, kind, parent_id, archived, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
                [r.newId, r.reinsert.name, r.reinsert.kind, r.reinsert.parentId, r.reinsert.archived ? 1 : 0, r.reinsert.updatedAt],
              );
            }
            // Cascade every reference — a child's parent_id, and every
            // table that points at a category by id. Categories are only
            // 2 levels deep (docs/14 D70) and mergeMatch.ts resolves
            // parents before children, so by the time a child's own
            // rewrite (if any) runs here, this has already moved it onto
            // the parent's real final id. Shared with the manual
            // merge-duplicates tool below (mergeCategories).
            await cascadeCategoryReferences(tx, r.oldId, r.newId);
          }

          for (const r of plan.accountRewrites) {
            await tx.execute('DELETE FROM accounts WHERE id = ?', [r.oldId]);
            if (r.reinsert) {
              await tx.execute(
                `INSERT INTO accounts (id, institution, name, kind, archived, owner_user_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [r.newId, r.reinsert.institution, r.reinsert.name, r.reinsert.kind, r.reinsert.archived ? 1 : 0, r.reinsert.ownerUserId, r.reinsert.updatedAt],
              );
            }
            await cascadeAccountReferences(tx, r.oldId, r.newId);
          }

          for (const id of plan.discardAccountIds) {
            await tx.execute('DELETE FROM accounts WHERE id = ?', [id]);
          }

          // D165: identity is only ever rewritten for "my own device" —
          // never for "someone else," where this device's own local
          // identity staying distinct is the entire point.
          if (plan.identity) {
            await rewriteOwnerIdentity(tx, getLocalUserId(), plan.identity.newId);
          }
        });
      },

      async addStarterCategories(offers) {
        const now = nowUtc();
        await db.writeTransaction(async (tx) => {
          for (const o of offers) {
            const there = await tx.getAll<{ id: string }>('SELECT id FROM categories WHERE id = ?', [o.id]);
            if (there.length > 0) continue;
            await tx.execute(
              `INSERT INTO categories (id, name, kind, parent_id, archived, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
              [o.id, o.name, o.kind, o.parentId, 0, now],
            );
          }
          for (const k of starterKeywordsFor(offers.map((o) => o.id))) {
            const there = await tx.getAll<{ id: string }>('SELECT id FROM category_keywords WHERE id = ?', [k.id]);
            if (there.length > 0) continue;
            await tx.execute(`INSERT INTO category_keywords (id, category_id, keyword, hits) VALUES (?, ?, ?, ?)`, [
              k.id,
              k.categoryId,
              k.keyword,
              k.hits,
            ]);
          }
        });
      },

      async mergeCategories(survivorId, loserIds) {
        await db.writeTransaction(async (tx) => {
          for (const loserId of loserIds) {
            if (loserId === survivorId) continue;
            await mergeCategoryInto(tx, loserId, survivorId);
          }
        });
      },

      async mergeAccounts(survivorId, loserIds) {
        await db.writeTransaction(async (tx) => {
          for (const loserId of loserIds) {
            if (loserId === survivorId) continue;
            await mergeAccountInto(tx, loserId, survivorId);
          }
        });
      },

      async discardAndAdoptAccountId(newId, options) {
        await db.disconnectAndClear();
        // Same as resetLocalData below: nothing left that a paired peer
        // or a kept account (docs/75) could refer to.
        clearPairedPeers();
        setKeptData(null);
        setLocalUserId(newId);
        if (options?.seedStarter) await seedIfEmpty();
        // docs/48 D177 — discarding directly unifies this device's
        // identity with the account (setLocalUserId above) regardless of
        // who's physically using it — there's no pre-existing personal
        // data left to misattribute. A repeat sign-in on this same device
        // won't re-ask the profile picker either, for free: getLocalUserId()
        // now matches the account owner's own existing profile row.
      },

      async resetLocalData() {
        // db.disconnectAndClear() — PowerSync's own "use this when logging
        // out" API — not a hand-rolled DELETE FROM loop (what this used to
        // be). A real bug, found testing a real signed-in device: manual
        // DELETEs only clear the app's own visible table rows, not
        // PowerSync's separate internal pending-upload queue/oplog — a
        // failed upload (docs/45's categories/accounts uuid mismatches)
        // stayed queued forever, surviving every reset, permanently
        // blocking every upload attempted after it since the SDK always
        // retries the oldest pending operation first. disconnectAndClear
        // clears both together, and disconnects the sync stream too.
        await db.disconnectAndClear();
        // The wipe above doesn't touch peers.ts' localStorage list —
        // left alone, Settings would still show paired devices pointing at
        // data that no longer exists, and a "repeat sync" (docs/25 D138)
        // would skip straight past the merge prompt for a peer this device
        // no longer actually shares any history with.
        clearPairedPeers();
        // Same reasoning, found testing this for real (docs/45-adjacent):
        // leaving auth.ts's "signed in as ___" marker behind made a reset
        // device look still signed in, so it auto-attempted a reconnect
        // using a refresh cookie reset can't touch (server-side, httpOnly)
        // — a confusing 401 for what's actually a correct "fresh device"
        // state. A reset device is signed out, full stop; signing back in
        // mints a real new session same as any other fresh device would.
        clearAuthAccount();
        setKeptData(null);
        // docs/46 — a real bug found testing this for real: a device that
        // had ever adopted a real account's id (any earlier "Merge into my
        // account") kept that id across every subsequent reset, so its
        // next sign-in saw "already the same identity" and skipped straight
        // past the household fork *and* the whole merge cascade, even
        // though the fresh post-reset local data was never reconciled with
        // anything. See identity.ts's clearLocalUserId() for the full
        // trace — this is what makes "reset" actually mean reset.
        clearLocalUserId();
        window.location.reload();
      },

      // docs/24's merge algorithm, implemented against local SQLite
      // directly rather than a household_id-partitioned bucket — there's
      // no household_id column locally (schema.ts's own principle: no
      // sync-partition columns until there's something to partition), so
      // "merge" here just means "apply the same per-table rules docs/24
      // specifies, against the one local dataset this device has."
      async applyPeerDataset(peer, adoptPeerIdentity) {
        const summary: MergeSummary = {
          categoriesAdded: 0,
          accountsAdded: 0,
          transactionsAdded: 0,
          transactionSplitsAdded: 0,
          scheduledPaymentsAdded: 0,
          transfersAdded: 0,
          coverageSourcesAdded: 0,
          transactionCoveragesAdded: 0,
          dependentsAdded: 0,
          budgetsAdded: 0,
          budgetsUpdated: 0,
        };

        await db.writeTransaction(async (tx) => {
          // docs/25 D126: rewrite this device's own existing rows to the
          // peer's identity BEFORE inserting the peer's rows — the peer's
          // own rows already carry that same id by construction (it's
          // their getLocalUserId()), so once this rewrite lands, every
          // row this device ends up with (old-and-relabeled, plus
          // newly-merged-in) agrees on one identity. Only rewrites if the
          // ids actually differ, so calling this twice (or against a peer
          // that's already the same person) is a safe no-op.
          if (adoptPeerIdentity) {
            await rewriteOwnerIdentity(tx, getLocalUserId(), peer.localUserId);
          }

          // Categories — merge by id (docs/24): seed categories share
          // deterministic ids across installs, so an id that already
          // exists locally is the same category, not a new one.
          for (const c of peer.categories) {
            const existing = await tx.getAll<{ id: string }>('SELECT id FROM categories WHERE id = ?', [c.id]);
            if (existing.length > 0) continue;
            await tx.execute(
              `INSERT INTO categories (id, name, kind, parent_id, archived, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
              [c.id, c.name, c.kind, c.parentId, c.archived ? 1 : 0, c.updatedAt],
            );
            summary.categoriesAdded += 1;
          }

          // The one exception to D112's "always moved" below: joining my
          // own other device, this device's untouched starter accounts
          // (seed.ts's isUntouchedSeedAccount) would just duplicate the
          // canonical device's own Cash/Checking — drop them. Only when
          // the peer actually brings accounts, so this device is never
          // left with none. Never in "someone else" mode, where the
          // other person's Cash is genuinely a different account.
          if (adoptPeerIdentity && peer.accounts.length > 0) {
            const localAccounts = await tx.getAll<{ id: string; institution: string | null; name: string; kind: AccountKind }>(
              'SELECT id, institution, name, kind FROM accounts',
            );
            // docs/57 — a starter account a schedule points at counts as used.
            const txRefs = await tx.getAll<{ accountId: string | null }>(
              'SELECT account_id AS accountId FROM transactions UNION ALL SELECT account_id AS accountId FROM scheduled_payments UNION ALL SELECT to_account_id AS accountId FROM scheduled_payments WHERE to_account_id IS NOT NULL',
            );
            // docs/82 — an account used only in transfers counts as used too.
            const splitRefs = await tx.getAll<{ accountId: string }>(
              'SELECT account_id AS accountId FROM transaction_splits UNION ALL SELECT from_account_id AS accountId FROM transfers UNION ALL SELECT to_account_id AS accountId FROM transfers',
            );
            const referenced = referencedAccountIds(txRefs, splitRefs);
            for (const a of localAccounts) {
              if (isUntouchedSeedAccount(a, referenced)) {
                await tx.execute('DELETE FROM accounts WHERE id = ?', [a.id]);
              }
            }
          }

          // Accounts — never merged, always moved (docs/24 D112): each is
          // a real, distinct payment instrument. The existence check is
          // defensive only (D113 already makes id collisions practically
          // impossible), not a merge rule.
          for (const a of peer.accounts) {
            const existing = await tx.getAll<{ id: string }>('SELECT id FROM accounts WHERE id = ?', [a.id]);
            if (existing.length > 0) continue;
            await tx.execute(
              `INSERT INTO accounts (id, institution, name, kind, archived, owner_user_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [a.id, a.institution, a.name, a.kind, a.archived ? 1 : 0, a.ownerUserId, a.updatedAt],
            );
            summary.accountsAdded += 1;
          }

          // docs/57 — scheduled-payment rules, same defensive-only
          // existence check. Before the transactions loop so a posted
          // occurrence's schedule_id already exists locally — and, once
          // uploaded, reaches the server ahead of the row referencing it.
          for (const r of peer.scheduledPayments ?? []) {
            const existing = await tx.getAll<{ id: string }>('SELECT id FROM scheduled_payments WHERE id = ?', [r.id]);
            if (existing.length > 0) continue;
            await insertScheduledPaymentRow(tx, r);
            summary.scheduledPaymentsAdded += 1;
          }

          // Transactions — always inserted as distinct events, same
          // defensive-only existence check as accounts. A posted
          // schedule occurrence both sides posted independently has the
          // same deterministic id (docs/57 D208), so it dedupes here too.
          for (const t of peer.transactions) {
            const existing = await tx.getAll<{ id: string }>('SELECT id FROM transactions WHERE id = ?', [t.id]);
            if (existing.length > 0) continue;
            // Older peers' rows have no schedule fields at all.
            await insertTransactionRow(tx, { ...t, scheduleId: t.scheduleId ?? null, occurrenceDate: t.occurrenceDate ?? null });
            summary.transactionsAdded += 1;
          }

          // docs/50 — split legs, same defensive-only existence check.
          // Runs after the transactions loop above so a leg's own
          // transaction_id already exists locally by the time it's
          // inserted (same assumption the budgets loop below makes about
          // category_id).
          for (const s of peer.transactionSplits) {
            const existing = await tx.getAll<{ id: string }>('SELECT id FROM transaction_splits WHERE id = ?', [s.id]);
            if (existing.length > 0) continue;
            await tx.execute(
              `INSERT INTO transaction_splits (id, transaction_id, account_id, amount_cents, updated_at) VALUES (?, ?, ?, ?, ?)`,
              [s.id, s.transactionId, s.accountId, s.amountCents, s.updatedAt],
            );
            summary.transactionSplitsAdded += 1;
          }

          // docs/82 — transfers, same defensive-only existence check. After
          // accounts, so both sides' accounts exist locally.
          for (const tr of peer.transfers ?? []) {
            const existing = await tx.getAll<{ id: string }>('SELECT id FROM transfers WHERE id = ?', [tr.id]);
            if (existing.length > 0) continue;
            await insertTransferRow(tx, tr);
            summary.transfersAdded += 1;
          }

          // docs/86 — plans, then what they covered (after transactions,
          // so each coverage's expense and refund exist locally).
          for (const src of peer.coverageSources ?? []) {
            const existing = await tx.getAll<{ id: string }>('SELECT id FROM coverage_sources WHERE id = ?', [src.id]);
            if (existing.length > 0) continue;
            await insertCoverageSourceRow(tx, src);
            summary.coverageSourcesAdded += 1;
          }
          // docs/86 INS-D26 — before transactions would be fine too: an
          // expense's patient id has no foreign key.
          for (const dep of peer.dependents ?? []) {
            const existing = await tx.getAll<{ id: string }>('SELECT id FROM dependents WHERE id = ?', [dep.id]);
            if (existing.length > 0) continue;
            await insertDependentRow(tx, dep);
            summary.dependentsAdded += 1;
          }
          for (const cov of peer.transactionCoverages ?? []) {
            const existing = await tx.getAll<{ id: string }>('SELECT id FROM transaction_coverages WHERE id = ?', [cov.id]);
            if (existing.length > 0) continue;
            await insertCoverageRow(tx, cov);
            summary.transactionCoveragesAdded += 1;
          }

          // Budgets — docs/24's one real collision case: two pre-existing
          // budgets for the same (category, month, currency) resolve to
          // the greater amount, not a duplicate row.
          for (const b of peer.budgets) {
            const existing = await tx.getAll<{ id: string; amount_cents: number }>(
              'SELECT id, amount_cents FROM budgets WHERE category_id = ? AND month = ? AND currency = ?',
              [b.categoryId, b.month, b.currency],
            );
            if (existing.length === 0) {
              await tx.execute(
                `INSERT INTO budgets (id, category_id, month, currency, amount_cents, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
                [b.id, b.categoryId, b.month, b.currency, b.amountCents, b.updatedAt],
              );
              summary.budgetsAdded += 1;
            } else if (b.amountCents > existing[0].amount_cents) {
              await tx.execute('UPDATE budgets SET amount_cents = ?, updated_at = ? WHERE id = ?', [
                b.amountCents,
                b.updatedAt,
                existing[0].id,
              ]);
              summary.budgetsUpdated += 1;
            }
          }
        });

        return summary;
      },

      addProfile(profile) {
        // docs/71 D252 — the id can already exist as a removed profile (a
        // removed person's device signing in again as "Someone new" keeps
        // its old id), so that row is brought back instead of a duplicate
        // insert. Select-then-write like touchDevice: PowerSync's tables are
        // views, which don't take ON CONFLICT.
        void (async () => {
          const existing = await db.getAll<{ id: string }>('SELECT id FROM profiles WHERE id = ?', [profile.id]);
          if (existing.length > 0) {
            await db.execute('UPDATE profiles SET display_name = ?, deleted_at = NULL, updated_at = ? WHERE id = ?', [
              profile.displayName,
              profile.updatedAt,
              profile.id,
            ]);
          } else {
            await db.execute('INSERT INTO profiles (id, display_name, updated_at) VALUES (?, ?, ?)', [
              profile.id,
              profile.displayName,
              profile.updatedAt,
            ]);
          }
        })();
      },

      notePinChanged(profileId, hasPin) {
        void db.execute('UPDATE profiles SET has_pin = ? WHERE id = ?', [hasPin ? 1 : 0, profileId]);
      },

      notePinResetSeen(profileId) {
        void db.execute('UPDATE profiles SET pin_reset_at = NULL, pin_reset_by = NULL, pin_reset_device = NULL WHERE id = ?', [profileId]);
      },

      updateProfile(profileId, patch) {
        const entries = (Object.entries(patch) as [keyof Omit<Profile, ApiProfileField>, unknown][]).filter(([k]) => k !== 'updatedAt');
        if (entries.length === 0) return;
        const setClause = entries.map(([k]) => `${PROFILE_COLUMNS[k]} = ?`).join(', ');
        const params = entries.map(([, v]) => v);
        void db.execute(`UPDATE profiles SET ${setClause}, updated_at = ? WHERE id = ?`, [
          ...params,
          nowUtc(),
          profileId,
        ]);
      },

      touchDevice,

      removeDevice(deviceId) {
        void db.execute('DELETE FROM devices WHERE id = ?', [deviceId]);
      },
    };
  }, [state]);

  // docs/73 D273 — formatAmount spells dollars out (CA$/US$) once more
  // than one dollar currency is in use. Set here, before children render,
  // so the first paint already matches.
  setDollarCurrenciesInUse([
    ...state.transactions.filter((tx) => !tx.deletedAt).map((tx) => tx.currency),
    ...state.budgets.map((b) => b.currency),
    ...state.scheduledPayments.filter((r) => !r.deletedAt).map((r) => r.currency),
  ]);

  if (!ready) return <AppSkeleton />;

  return <StoreContext.Provider value={api}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreApi {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}
