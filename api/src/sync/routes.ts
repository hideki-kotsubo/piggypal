import { Router } from 'express';
import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { requireAccessToken, type AuthedRequest } from '../auth/middleware.js';

export const syncRouter = Router();

// docs/03's write path, the counterpart to app/src/lib/connector.ts's
// uploadData. Wire shape (`{ ops: SyncOp[] }`, one entry per PowerSync
// CrudEntry) is this endpoint's own choice — docs/03 only specifies the
// route exists and what the handler must do with it, same kind of
// interpretation call docs/41 flagged for its own routes.
interface SyncOp {
  table: string;
  op: 'PUT' | 'PATCH' | 'DELETE';
  id: string;
  data?: Record<string, unknown>;
}

// Client-writable columns per table, matching db/schema.sql exactly (id
// and user_id are handled separately below — id is always the op's own
// id, user_id is always forced from the verified JWT, never trusted from
// the payload, per docs/03 point 1). category_keywords is included even
// though sync-config.yaml deliberately excludes it from the *download*
// side (docs/16 D91's still-unbuilt learning loop) — accepting uploads
// for it now means nothing needs backfilling once that loop exists.
const TABLE_COLUMNS: Record<string, readonly string[]> = {
  accounts: ['institution', 'name', 'kind', 'archived', 'owner_user_id'],
  categories: ['name', 'kind', 'parent_id', 'icon', 'sort_order', 'archived'],
  transactions: [
    'account_id',
    'category_id',
    'amount_cents',
    'currency',
    'occurred_at',
    'note',
    'merchant',
    'source',
    'ai_raw',
    'deleted_at',
    'paid_by_user_id',
    'created_by_user_id',
    // docs/57 D207 — set only on a posted scheduled-payment occurrence.
    'schedule_id',
    'occurrence_date',
    // docs/77 — "Only me"; checked by privateGuard() below.
    'private_to_profile_id',
    // docs/86 INS-D18/INS-D19 — who was treated; a premium for this plan.
    'patient_profile_id',
    'premium_source_id',
    // docs/90 R-D1 — the purchase this refund gives money back for.
    'refund_of_transaction_id',
  ],
  // docs/57 — a recurring/installment rule. Bare-id table like
  // transactions (real crypto.randomUUID() ids).
  scheduled_payments: [
    'name',
    'account_id',
    'category_id',
    'amount_cents',
    'amount_mode',
    'currency',
    'merchant',
    'note',
    'paid_by_user_id',
    'kind',
    'freq',
    'interval_count',
    'anchor_date',
    'occurrence_count',
    'end_date',
    'start_index',
    'auto_post',
    'paused',
    'archived',
    'deleted_at', // docs/57 D217
    'to_account_id', // docs/82 phase 4 — set = a scheduled transfer
    'premium_source_id', // docs/86 INS-D19 — posts tagged with its plan
  ],
  // docs/50 — the per-account amount breakdown when a transaction is split
  // across 2+ accounts (that transaction's own account_id is then NULL).
  // Bare-id table like every other transaction-domain table here, not
  // composite — its id is a real crypto.randomUUID(), not a cross-device
  // fixed slug (see COMPOSITE_KEY_TABLES's own comment for why that
  // distinction matters).
  transaction_splits: ['transaction_id', 'account_id', 'amount_cents'],
  // docs/82 D337 — transfers between own accounts, one row, two sides.
  // Bare-id table like transactions. "Only me" checked by privateGuard().
  transfers: [
    'from_account_id',
    'from_amount_cents',
    'from_currency',
    'to_account_id',
    'to_amount_cents',
    'to_currency',
    'occurred_at',
    'note',
    'source',
    'import_source_id',
    'created_by_user_id',
    'private_to_profile_id',
    'deleted_at',
    // docs/82 phase 4 — a posted scheduled transfer, like transactions'.
    'schedule_id',
    'occurrence_date',
  ],
  // docs/86 INS-D12 — insurance plans, shared with the household; their
  // type and covered categories are INS-D22/INS-D23.
  coverage_sources: ['name', 'kind', 'holder_profile_id', 'plan_type', 'category_ids', 'archived', 'deleted_at'],
  // docs/86 INS-D26 — children and pets, patients only; shared like plans.
  dependents: ['name', 'kind', 'archived', 'deleted_at'],
  // docs/86 INS-D13 — what a plan covered on one expense. Its "Only me"
  // copy is kept here, never taken from the client (see below).
  transaction_coverages: [
    'transaction_id',
    'source_id',
    'kind',
    'amount_cents',
    'status',
    'claimed_on',
    'deductible_cents',
    'reimbursement_transaction_id',
    'note',
    'deleted_at',
  ],
  budgets: ['category_id', 'month', 'currency', 'amount_cents'],
  category_keywords: ['category_id', 'keyword', 'hits'],
  // docs/48 D175/D176 — profiles.id/devices.id are client-generated
  // (getLocalUserId()/getDeviceId()), same upsert-by-id shape as every
  // other table here.
  profiles: ['display_name', 'deleted_at'], // docs/71 D252
  devices: ['profile_id', 'label', 'last_seen_at'],
};

// SQLite stores booleans as 0/1 (schema.ts's own convention); Postgres
// columns are real `boolean`.
const BOOLEAN_COLUMNS = new Set(['archived', 'auto_post', 'paused']);

// docs/46 D162 — categories/category_keywords use a composite
// `(user_id, id)` primary key (db/migrations/2026-08-24-categories-
// composite-key.sql), so a different user's row is never even a conflict
// target for them — no ownership WHERE needed, and a collision there can
// only ever be this same user's own repeat upload. Every other table
// still uses the bare `id` primary key (real crypto.randomUUID()s, cross-
// user collision is astronomically unlikely but not impossible) and
// keeps the WHERE guard as defense-in-depth.
const COMPOSITE_KEY_TABLES = new Set(['categories', 'category_keywords']);

// A real bug, found testing this endpoint against a real signed-in
// device: categories.sort_order is `not null default 0` in db/schema.sql,
// but nothing in app/ ever populates it (categories don't support manual
// reordering — docs/12/13's "no manual reordering" applies here too) —
// schema.ts's own column has no local NOT NULL enforcement, so it's just
// SQLite-NULL on every real row, and explicitly writing NULL for a column
// always overrides its Postgres DEFAULT, unlike omitting the column
// entirely. Substituting the column's own intended default here (rather
// than omitting null columns generally) keeps PUT's full-row-replace
// semantics correct for every genuinely nullable column (institution,
// merchant, note, ...) — clearing one of those must still write a real
// NULL, not silently leave a stale value in place.
const COLUMN_DEFAULTS: Record<string, unknown> = { sort_order: 0, plan_type: 'health', category_ids: '[]' };

// Columns whose Postgres type can reject an otherwise well-formed op (e.g.
// `timestamp` columns fed a malformed string by a client-side bug) —
// checked before the query runs so a bad value resolves to a per-op
// `skipped` (docs/46 D163) instead of throwing mid-transaction and 500ing
// the whole batch, which left a stuck device retrying the same bad op
// forever (found from a real report: `occurred_at` written as bare
// "THH:MM:00" by a native date-input quirk in TransactionEditForm.tsx).
const isCents = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isCurrency = (v: unknown) => typeof v === 'string' && /^[A-Z]{3}$/.test(v);
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const COLUMN_VALIDATORS: Record<string, (value: unknown) => boolean> = {
  occurred_at: (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(v),
  // docs/57 — plain local dates; the nullable ones accept null.
  anchor_date: isDate,
  end_date: (v) => v === null || v === undefined || isDate(v),
  occurrence_date: (v) => v === null || v === undefined || isDate(v),
  // docs/82 — a transfer's sides: whole cents, zero or more (zero while a
  // blank record is being typed), ISO currency codes.
  from_amount_cents: isCents,
  to_amount_cents: isCents,
  from_currency: isCurrency,
  to_currency: isCurrency,
  // docs/86 — a claim's date. (A coverage's amount, kind and status are
  // checked by the table's own constraints, which refGuarded turns into a
  // per-op skip.)
  claimed_on: (v) => v === null || v === undefined || isDate(v),
  deductible_cents: (v) => v === null || v === undefined || isCents(v),
  // INS-D23 — the device stores the list as JSON text: an array of
  // category ids, nothing else.
  category_ids: (v) => {
    if (v === null || v === undefined) return true;
    if (typeof v !== 'string' || v.length > 20000) return false;
    try {
      const list = JSON.parse(v);
      return Array.isArray(list) && list.length <= 500 && list.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 200);
    } catch {
      return false;
    }
  },
};

function coerce(column: string, value: unknown): unknown {
  if (BOOLEAN_COLUMNS.has(column)) return value === 1 || value === true;
  if (value === null || value === undefined) return COLUMN_DEFAULTS[column] ?? null;
  return value;
}

// A write a foreign key refuses — a row pointing at one the server doesn't
// have, or a DELETE of one others still point at — used to fail the whole
// batch, and the device retried it forever. Rolled back to a savepoint
// instead; null tells the caller to report it as skipped.
async function refGuarded<T>(client: PoolClient, run: () => Promise<T>): Promise<T | null> {
  await client.query('SAVEPOINT op');
  try {
    const r = await run();
    await client.query('RELEASE SAVEPOINT op');
    return r;
  } catch (err) {
    // 23503 = foreign key, 23514 = check constraint (docs/82: a transfer
    // whose two sides are the same account).
    const code = (err as { code?: string }).code;
    if (code !== '23503' && code !== '23514') throw err;
    await client.query('ROLLBACK TO SAVEPOINT op');
    return null;
  }
}

function invalidColumn(columns: readonly string[], data: Record<string, unknown> | undefined): string | null {
  for (const c of columns) {
    const validator = COLUMN_VALIDATORS[c];
    if (validator && data && c in data && !validator(data[c])) return c;
  }
  return null;
}

function isValidOp(op: unknown): op is SyncOp {
  if (typeof op !== 'object' || op === null) return false;
  const o = op as Record<string, unknown>;
  return (
    typeof o.table === 'string' &&
    o.table in TABLE_COLUMNS &&
    typeof o.id === 'string' &&
    o.id.length > 0 &&
    (o.op === 'PUT' || o.op === 'PATCH' || o.op === 'DELETE')
  );
}

// docs/77 D298 — "Only me" rules, checked before a transactions or
// transaction_splits op is applied. Returns a skip reason, or null.
// - A row private to someone else can't be changed or deleted from this
//   device (it shouldn't even have it; this is the server's word on it).
// - Only the person who logged a row can make it private, only to
//   themselves (the profile_id claim, never the payload), and only once
//   their profile has a PIN, so nothing is "private" behind a profile
//   anyone can pick.
// - A device not verified as anyone yet gets 'hold' instead of a skip: a
//   skipped PUT would be gone for good (the device drops rows the server
//   doesn't have), so the whole batch is refused and retried once the
//   device has picked its profile / entered its PIN.
async function privateGuard(client: PoolClient, userId: string, profileId: string | null, op: SyncOp): Promise<string | null> {
  // docs/86 — a coverage row follows its expense, exactly like a split leg.
  // The table name comes from this fixed pair, never from the payload.
  if (op.table === 'transaction_splits' || op.table === 'transaction_coverages') {
    const childTable = op.table === 'transaction_coverages' ? 'transaction_coverages' : 'transaction_splits';
    const parentId =
      op.op === 'PUT'
        ? op.data?.transaction_id
        : (await client.query<{ transaction_id: string }>(`SELECT transaction_id FROM ${childTable} WHERE id = $1 AND user_id = $2`, [op.id, userId]))
            .rows[0]?.transaction_id;
    if (typeof parentId !== 'string') return null;
    const parent = await client.query<{ private_to_profile_id: string | null }>(
      'SELECT private_to_profile_id FROM transactions WHERE id = $1 AND user_id = $2',
      [parentId, userId],
    );
    const owner = parent.rows[0]?.private_to_profile_id ?? null;
    if (owner && !profileId) return 'hold';
    return owner && owner !== profileId ? 'private-to-another-profile' : null;
  }
  // docs/82 — transfers follow the same rules as transactions. The table
  // name comes from this fixed pair, never from the payload as such.
  if (op.table !== 'transactions' && op.table !== 'transfers') return null;
  const table = op.table === 'transfers' ? 'transfers' : 'transactions';

  const existing = await client.query<{ private_to_profile_id: string | null; created_by_user_id: string }>(
    `SELECT private_to_profile_id, created_by_user_id FROM ${table} WHERE id = $1 AND user_id = $2`,
    [op.id, userId],
  );
  const current = existing.rows[0];
  if (current?.private_to_profile_id && !profileId) return 'hold';
  if (current?.private_to_profile_id && current.private_to_profile_id !== profileId) return 'private-to-another-profile';
  if (op.op === 'DELETE' || !op.data || !('private_to_profile_id' in op.data)) return null;

  const wanted = op.data.private_to_profile_id ?? null;
  if (wanted === null) return null;
  const creator = op.op === 'PUT' ? op.data.created_by_user_id : current?.created_by_user_id;
  if (!profileId) return 'hold';
  if (wanted !== profileId || creator !== profileId) return 'private-not-allowed';
  const profile = await client.query<{ has_pin: boolean }>('SELECT has_pin FROM profiles WHERE id = $1 AND user_id = $2', [profileId, userId]);
  return profile.rows[0]?.has_pin ? null : 'private-needs-pin';
}

// docs/46 D163 — every op now resolves to exactly one of these two
// buckets instead of a bare `{ ok: true }`. `skipped` covers three real,
// distinct non-write outcomes: an ownership-guard WHERE that didn't match
// (an id that exists, but under a different user — see COMPOSITE_KEY_TABLES
// above for why this can now only happen on the still-bare-id tables), a
// PATCH/DELETE target that matched no row at all (not found, or not
// yours — deliberately not distinguished, same no-information-leak
// property the WHERE guard itself already had), and a budget resolved by
// docs/02's collision policy without inserting the uploaded id as a
// second row. The connector (app/src/lib/connector.ts) treats every
// `skipped` entry as something to surface, not silently drop — the
// entire point of this change is that "the server said 200" must stop
// being treated as "every row landed."
interface UploadResult {
  applied: string[];
  skipped: { table: string; id: string; reason: string }[];
}

// docs/03 handler responsibilities 1-3 (JWT → user_id, validate, apply
// with last-write-wins). Responsibility 4 (subscription gate) is
// deliberately NOT implemented here — same call docs/41 made for its own
// routes: docs/06's `subscriptions` table has nothing that ever writes to
// it yet (no Stripe integration exists), so a gate here could only ever
// reject every request, which isn't "enforcing paid tier," just breaking
// sync for everyone. Wire it in once docs/06 is real.
//
// "Last-write-wins by updated_at" (docs/02) is also a real simplification
// here, not the literal spec: the local SQLite schema (schema.ts) doesn't
// track updated_at at all, so the client has no value to compare against
// server-side. What's implemented instead is "last upload wins" —
// updated_at is stamped server-side at upload time — which approximates
// the intended policy whenever devices are online reasonably promptly,
// but doesn't hold up against a long-offline device's stale edit landing
// after a newer one. Flagged, not fixed, here.
syncRouter.post('/upload', requireAccessToken, async (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const rawOps = req.body?.ops;
  if (!Array.isArray(rawOps) || !rawOps.every(isValidOp)) {
    res.status(400).json({ error: 'Expected { ops: SyncOp[] } with a table/op/id this endpoint recognizes' });
    return;
  }
  const ops = rawOps as SyncOp[];
  // A real bug, found from a real merge upload batch: a batch can contain
  // both a DELETE of a duplicate row and a PATCH elsewhere that repoints a
  // foreign key *away* from that same row (e.g. store.tsx's merge-plan
  // cascade deleting a duplicate account while repointing its transactions
  // to the surviving account id) — see docs/46 D167/D168's merge cascade.
  // PowerSync's CRUD queue preserves local write order, but the local write
  // order isn't guaranteed to detach every reference before deleting its
  // target, and Postgres checks FK constraints immediately, not at COMMIT.
  // Applying every PUT/PATCH before any DELETE (stable within each group)
  // guarantees every reference is repointed before its old target is
  // removed, regardless of the order the client queued them in. This is
  // safe because a single merge-plan application never reuses an id across
  // both a DELETE and a PUT/PATCH — "split" resolutions delete the old id
  // and reinsert under a brand-new one, "merge" resolutions delete the
  // losing id with no reinsert at all.
  // Among the DELETEs, rows that point at others go first (docs/82: an
  // account merge deletes the old account, then a transfer between the two
  // merged accounts; the transfer must go before the account it points at).
  // Stable within each rank, so queue order still holds otherwise.
  const deletes = ops.filter((op) => op.op === 'DELETE');
  const deleteRank = (t: string) =>
    t === 'transfers' || t === 'transaction_splits' || t === 'transaction_coverages' ? 0 : t === 'transactions' ? 1 : 2;
  deletes.sort((a, b) => deleteRank(a.table) - deleteRank(b.table));
  const orderedOps = [...ops.filter((op) => op.op !== 'DELETE'), ...deletes];
  const result: UploadResult = { applied: [], skipped: [] };
  let current: SyncOp | undefined;

  const client = await pool().connect();
  try {
    await client.query('BEGIN');

    for (const op of orderedOps) {
      current = op;
      const columns = TABLE_COLUMNS[op.table];

      const badColumn = invalidColumn(columns, op.data);
      if (badColumn) {
        result.skipped.push({ table: op.table, id: op.id, reason: `invalid-${badColumn}` });
        continue;
      }

      const privateSkip = await privateGuard(client, userId, req.profileId ?? null, op);
      if (privateSkip === 'hold') {
        await client.query('ROLLBACK');
        res.status(409).json({ error: 'Verify this device first.', code: 'profile_not_verified' });
        return;
      }
      if (privateSkip) {
        result.skipped.push({ table: op.table, id: op.id, reason: privateSkip });
        continue;
      }

      // docs/83 D322 — the owner's profile can't be removed (the database
      // refuses it too, profiles_owner_flag). Skipped here rather than left
      // to that error, which would fail the whole batch and keep the device
      // retrying it forever. The device gets the row back on its next
      // download.
      if (op.table === 'profiles' && (op.op === 'DELETE' || (op.data?.deleted_at ?? null) !== null)) {
        const owner = await client.query('SELECT 1 FROM users WHERE id = $1 AND owner_profile_id = $2', [userId, op.id]);
        if ((owner.rowCount ?? 0) > 0) {
          result.skipped.push({ table: op.table, id: op.id, reason: 'owner-profile' });
          continue;
        }
      }

      // docs/48 D176 — a devices row whose profile_id isn't one of this
      // user's profiles (a device whose getLocalUserId() never became a
      // profile, e.g. adopted from a P2P peer) used to hit
      // devices_profile_id_fkey mid-transaction, 500 the whole batch, and
      // leave the device retrying it forever. Checked here instead, also
      // scoped to user_id so a device can't point at another account's
      // profile. Sees a profile PUT from earlier in this same batch.
      if (op.table === 'devices' && op.op !== 'DELETE' && op.data?.profile_id != null) {
        const profile = await client.query('SELECT 1 FROM profiles WHERE id = $1 AND user_id = $2', [
          op.data.profile_id,
          userId,
        ]);
        if (profile.rowCount === 0) {
          result.skipped.push({ table: op.table, id: op.id, reason: 'unknown-profile' });
          continue;
        }
      }

      // docs/86 INS-D20 — a coverage may only point at this account's own
      // expense, plan and reimbursement record. A foreign key alone would
      // accept another account's id. Sees rows from earlier in this batch.
      if (op.table === 'transaction_coverages' && op.op !== 'DELETE' && op.data) {
        const refs: [string, string][] = [
          ['transaction_id', 'transactions'],
          ['source_id', 'coverage_sources'],
          ['reimbursement_transaction_id', 'transactions'],
        ];
        let foreign = false;
        for (const [column, table] of refs) {
          const value = op.data[column];
          if (typeof value !== 'string') continue;
          const found = await client.query(`SELECT 1 FROM ${table} WHERE id = $1 AND user_id = $2`, [value, userId]);
          if (found.rowCount === 0) foreign = true;
        }
        if (foreign) {
          result.skipped.push({ table: op.table, id: op.id, reason: 'missing-reference' });
          continue;
        }
      }

      // docs/90 R-D1 — same for a refund's purchase: this account's own,
      // and never the record itself.
      if (op.table === 'transactions' && op.op !== 'DELETE' && typeof op.data?.refund_of_transaction_id === 'string') {
        const purchase = op.data.refund_of_transaction_id;
        const found =
          purchase === op.id
            ? { rowCount: 0 }
            : await client.query('SELECT 1 FROM transactions WHERE id = $1 AND user_id = $2', [purchase, userId]);
        if (found.rowCount === 0) {
          result.skipped.push({ table: op.table, id: op.id, reason: 'missing-reference' });
          continue;
        }
      }

      if (op.op === 'DELETE') {
        // A row other rows still point at (an account with split legs a
        // device forgot to repoint: the account merge before 2026-11-25)
        // used to 500 the whole batch on its FK, and the device retried it
        // forever. Skipped instead, like owner-profile above: the row stays.
        // Touching updated_at matters: PowerSync only sends rows that
        // changed, so without it the device that deleted the row never
        // got it back and kept rows pointing at an account it no longer
        // had (seen 2026-11-25).
        const r = await refGuarded(client, () =>
          client.query(`DELETE FROM ${op.table} WHERE id = $1 AND user_id = $2`, [op.id, userId]),
        );
        if (r === null) {
          await client.query(`UPDATE ${op.table} SET updated_at = now() WHERE id = $1 AND user_id = $2`, [op.id, userId]);
          result.skipped.push({ table: op.table, id: op.id, reason: 'still-referenced' });
        } else if (r.rowCount === 0) result.skipped.push({ table: op.table, id: op.id, reason: 'not-found' });
        else result.applied.push(op.id);
        continue;
      }

      if (op.op === 'PUT' && op.table === 'budgets') {
        // docs/02's budget-collision policy ("unique constraint + LWW on
        // amount"), matching the exact rule store.tsx's P2P merge
        // (applyPeerDataset) already implements locally — confirmed as a
        // real, not just theoretical, case by docs/45's real second-
        // device merge. seed.ts deliberately gives every install's seeded
        // budgets a random id (docs/24 D113) specifically so two devices'
        // budgets for the same (category, month, currency) collide on
        // that natural key, not silently overwrite by id — Postgres only
        // allows one ON CONFLICT arbiter per INSERT, so budgets can't use
        // the generic id-based upsert below without hitting the table's
        // own separate unique constraint.
        const categoryId = coerce('category_id', op.data?.category_id);
        const month = coerce('month', op.data?.month);
        const currency = coerce('currency', op.data?.currency);
        const amountCents = coerce('amount_cents', op.data?.amount_cents);
        const existing = await client.query<{ id: string; amount_cents: string }>(
          'SELECT id, amount_cents FROM budgets WHERE user_id = $1 AND category_id = $2 AND month = $3 AND currency = $4',
          [userId, categoryId, month, currency],
        );
        const collision = existing.rows[0];
        if (collision && collision.id !== op.id) {
          if (Number(amountCents) > Number(collision.amount_cents)) {
            await client.query('UPDATE budgets SET amount_cents = $1, updated_at = now() WHERE id = $2', [
              amountCents,
              collision.id,
            ]);
            result.applied.push(op.id);
          } else {
            // Lower or equal amount: the existing row already wins, and
            // op.id itself is never inserted as a second row for the same
            // slot — that's the whole point of this branch. Reported, not
            // silent — this device's own upload queue can still safely
            // consider op.id "handled" (there's nothing left to retry).
            result.skipped.push({ table: op.table, id: op.id, reason: 'lower-amount-superseded' });
          }
          continue;
        }
        // No collision (nothing here yet, or it's this exact row being
        // re-uploaded) — falls through to the generic upsert below.
      }

      if (op.op === 'PUT' && (op.table === 'transactions' || op.table === 'transfers') && op.data?.schedule_id) {
        // docs/57 D208 — a posted scheduled-payment occurrence has a
        // deterministic id (uuidv5 of schedule_id + occurrence_date), so a
        // PUT for an id that already exists means a second device posted
        // (or skipped) the same occurrence independently. First post wins:
        // the generic upsert below would let that late PUT overwrite the
        // first device's row — including any edit made to it since.
        // Reported as applied, not skipped: nothing is left to retry and
        // nothing needs the user's attention; the device converges to the
        // winning row on its next download.
        const values = columns.map((c) => coerce(c, op.data?.[c]));
        const placeholders = columns.map((_, i) => `$${i + 3}`).join(', ');
        // docs/82 phase 4 — scheduled transfers post the same way. The
        // table name comes from this fixed pair, never from the payload.
        const table = op.table === 'transfers' ? 'transfers' : 'transactions';
        const r = await refGuarded(client, () =>
          client.query(
            `INSERT INTO ${table} (id, user_id, ${columns.join(', ')})
             VALUES ($1, $2, ${placeholders})
             ON CONFLICT (id) DO NOTHING`,
            [op.id, userId, ...values],
          ),
        );
        if (r === null) {
          console.warn(`sync upload: skipped ${op.op} ${op.table} ${op.id}, missing reference`);
          result.skipped.push({ table: op.table, id: op.id, reason: 'missing-reference' });
        } else result.applied.push(op.id);
        continue;
      }

      if (op.op === 'PUT') {
        // Full-row upsert: every configured column, defaulting to null
        // when absent — matches CrudEntry's own PUT semantics ("all
        // non-null columns are included," so a missing one means null).
        const values = columns.map((c) => coerce(c, op.data?.[c]));
        const placeholders = columns.map((_, i) => `$${i + 3}`).join(', ');
        const updateSet = columns.map((c, i) => `${c} = $${i + 3}`).join(', ');
        const composite = COMPOSITE_KEY_TABLES.has(op.table);
        // Composite-key tables conflict only on (user_id, id) — a
        // different user's row was never a possible conflict target in
        // the first place, so there's no WHERE guard to silently fail.
        // Bare-id tables keep the WHERE guard (stops a same-id write from
        // ever touching a different user's row on the astronomically
        // unlikely event of a UUID collision) and now report it via
        // rowCount instead of staying silent.
        const query = composite
          ? `INSERT INTO ${op.table} (id, user_id, ${columns.join(', ')})
             VALUES ($1, $2, ${placeholders})
             ON CONFLICT (user_id, id) DO UPDATE SET ${updateSet}, updated_at = now()`
          : `INSERT INTO ${op.table} (id, user_id, ${columns.join(', ')})
             VALUES ($1, $2, ${placeholders})
             ON CONFLICT (id) DO UPDATE SET ${updateSet}, updated_at = now()
             WHERE ${op.table}.user_id = $2`;
        // A row pointing at one the server doesn't have (a category under a
        // group that never reached it, 2026-12-08) is skipped, not fatal.
        const r = await refGuarded(client, () => client.query(query, [op.id, userId, ...values]));
        if (r === null) {
          console.warn(`sync upload: skipped ${op.op} ${op.table} ${op.id}, missing reference`);
          result.skipped.push({ table: op.table, id: op.id, reason: 'missing-reference' });
        } else if (r.rowCount === 0) result.skipped.push({ table: op.table, id: op.id, reason: 'owned-by-another-user' });
        else result.applied.push(op.id);
        continue;
      }

      // PATCH — only the columns actually present in opData, same
      // ownership guard as PUT via the WHERE clause.
      const presentCols = columns.filter((c) => op.data && c in op.data);
      if (presentCols.length === 0) {
        result.applied.push(op.id); // nothing to do is not a failure
        continue;
      }
      const setClause = presentCols.map((c, i) => `${c} = $${i + 3}`).join(', ');
      const values = presentCols.map((c) => coerce(c, op.data![c]));
      const r = await refGuarded(client, () =>
        client.query(`UPDATE ${op.table} SET ${setClause}, updated_at = now() WHERE id = $1 AND user_id = $2`, [
          op.id,
          userId,
          ...values,
        ]),
      );
      if (r === null) {
        console.warn(`sync upload: skipped ${op.op} ${op.table} ${op.id}, missing reference`);
        result.skipped.push({ table: op.table, id: op.id, reason: 'missing-reference' });
      } else if (r.rowCount === 0) result.skipped.push({ table: op.table, id: op.id, reason: 'not-found' });
      else result.applied.push(op.id);
    }

    // docs/77 — each split leg carries its transaction's "Only me" owner so
    // the splits stream can filter on it. Recomputed here rather than
    // trusted from the client, for every leg whose copy is out of date.
    await client.query(
      `UPDATE transaction_splits s SET private_to_profile_id = t.private_to_profile_id
       FROM transactions t
       WHERE t.id = s.transaction_id AND s.user_id = $1
         AND s.private_to_profile_id IS DISTINCT FROM t.private_to_profile_id`,
      [userId],
    );
    // docs/86 — the same for coverage rows (transaction_coverages stream).
    await client.query(
      `UPDATE transaction_coverages c SET private_to_profile_id = t.private_to_profile_id
       FROM transactions t
       WHERE t.id = c.transaction_id AND c.user_id = $1
         AND c.private_to_profile_id IS DISTINCT FROM t.private_to_profile_id`,
      [userId],
    );

    await client.query('COMMIT');
    res.json(result);
  } catch (err) {
    // Which row broke the batch, and Postgres's own detail (the missing
    // key for an FK error); the default handler prints only the message.
    const detail = (err as { detail?: string }).detail;
    if (current) console.error(`sync upload failed on ${current.op} ${current.table} ${current.id}${detail ? `: ${detail}` : ''}`);
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// docs/46 D164/D167/D168 — a direct read of this account's real
// categories/accounts, bypassing PowerSync's local sync entirely. This
// exists because of a real mechanic the merge redesign ran into: locally,
// PowerSync's synced tables are keyed by bare `id` (schema.ts has no
// user_id column at all — "a single device's local DB only ever holds
// one user's data," its own comment says). If this device already has a
// pending, not-yet-uploaded local category with the same id as one the
// account already has server-side (the exact "second device with its own
// pre-existing local data" case this whole redesign is about), the local
// optimistic write overlays and *hides* the real server row for that id
// — querying local SQLite after `db.waitForFirstSync()` would show this
// device's own not-yet-reconciled value, not the account's actual state,
// making it impossible to tell the two apart for D167/D168's merge
// cascade. This endpoint sidesteps that entirely by reading the true
// server state directly, the same way applyPeerDataset gets a clean
// dataset from a P2P peer instead of trying to infer it from local state.
syncRouter.get('/snapshot', requireAccessToken, async (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const client = await pool().connect();
  try {
    const categories = await client.query(
      'SELECT id, name, kind, parent_id, archived, updated_at FROM categories WHERE user_id = $1',
      [userId],
    );
    const accounts = await client.query(
      'SELECT id, institution, name, kind, archived, owner_user_id, updated_at FROM accounts WHERE user_id = $1',
      [userId],
    );
    // docs/48 D177 — the sign-in profile picker needs every existing
    // profile *before* this device has ever connected/synced, same
    // "read the true server state directly" reasoning as categories/
    // accounts above — a brand-new device has no local PowerSync data
    // to show a profile list from yet.
    // docs/71 D252 — a removed person isn't offered to a new device.
    const profiles = await client.query(
      'SELECT id, display_name, has_pin, is_owner, updated_at FROM profiles WHERE user_id = $1 AND deleted_at IS NULL',
      [userId],
    );
    res.json({
      categories: categories.rows.map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        parentId: c.parent_id,
        archived: c.archived,
        updatedAt: c.updated_at,
      })),
      accounts: accounts.rows.map((a) => ({
        id: a.id,
        institution: a.institution,
        name: a.name,
        kind: a.kind,
        archived: a.archived,
        ownerUserId: a.owner_user_id,
        updatedAt: a.updated_at,
      })),
      profiles: profiles.rows.map((p) => ({
        id: p.id,
        displayName: p.display_name,
        hasPin: p.has_pin, // docs/77 — the picker asks for it
        isOwner: p.is_owner, // docs/83 D321
        updatedAt: p.updated_at,
      })),
    });
  } finally {
    client.release();
  }
});
