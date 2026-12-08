import { LogLevels, type SyncStatus } from '@powersync/web';
// @powersync/capacitor (beta) auto-detects the runtime: native SQLite via
// @capacitor-community/sqlite inside an actual Capacitor iOS/Android shell,
// falling back to the same WA-SQLite path as @powersync/web in a plain
// browser. Swapped in for docs/52 specifically to avoid a known bug where
// OPFS access handles get closed when a Capacitor WebView is backgrounded —
// the plain web SDK's storage isn't safe to use inside that shell.
import { PowerSyncDatabase } from '@powersync/capacitor';
import { useEffect, useState } from 'react';
import { AppSchema } from './schema';
import { FlowtabConnector } from './connector';
import { fetchServerSnapshot, onAccountDeleted } from './auth';
import { planCategoryRepair, type LocalCategoryRow } from './categoryRepair';
import { waitForSync, type ForceSyncResult } from './syncNow';

// Constructed without a connector — every read/write always goes straight
// to local SQLite regardless of sync state (docs/01 D1's "UI never awaits
// network"). connectSync()/disconnectSync() below layer the "sync" half
// (docs/02) on top by calling db.connect()/disconnect(), which only
// affects background upload/download — never how the app itself reads or
// writes.
export const db = new PowerSyncDatabase({
  schema: AppSchema,
  database: {
    // Bumped from piggypal.db while chasing a seeding bug — a missing `id`
    // column on budget inserts, fixed in store.tsx/seed.ts/types.ts. Seeding
    // never actually succeeded on the old file (rolled back atomically every
    // time), so this was just a clean-slate reset, not a data-recovery fix.
    // Bumped again (v2 -> v3) for the same underlying reason, docs/50: an
    // already-created local database file never gains a table added to
    // AppSchema later (transaction_splits) — confirmed for real, not just
    // suspected, since a genuinely fresh browser profile/instance built
    // the new table correctly from the same code, only an existing v2 file
    // didn't. Restarting the tab, closing every tab (killing the
    // SharedWorker PowerSync's web SDK uses), and Settings' "Reset local
    // data" were all tried first and none of them added the missing table
    // to an already-existing file — only a new filename does.
    dbFilename: 'piggypal-v3.db',
  },
  // Temporary — investigating a real report of sync not resuming on its
  // own after a phone regained connectivity, needing a manual reload
  // (Settings kept showing "Not connected" otherwise). This surfaces the
  // SDK's own connect/retry/credential-fetch logging in the browser
  // console so the next occurrence shows exactly which step stalls,
  // instead of guessing. Revert once that's diagnosed.
  sync: { logLevel: LogLevels.debug },
});

// Called once from a signed-in account exists (Settings' sign-in flow, and
// on app load if a prior sign-in is remembered — see App.tsx). A no-op
// connector.fetchCredentials() returning null (not signed in / refresh
// cookie expired) leaves the SDK simply not connected, rather than
// throwing — matches docs/05's "non-blocking sign in to sync" reconnect
// behavior without this file needing to know why credentials failed.
let connector: FlowtabConnector | null = null;
export function connectSync(): Promise<void> {
  connector ??= new FlowtabConnector();
  watchCategoryRepair();
  return db.connect(connector);
}

// categoryRepair.ts — once per app load, after sync has caught up with
// nothing waiting to upload, re-upload categories the server never got.
// Tried on every status change and every 30 s until it has run: status
// events stop once sync is idle, and the queue can still be draining at
// the last one.
let repairState: 'idle' | 'running' | 'done' = 'idle';
let repairWatched = false;
function watchCategoryRepair() {
  if (repairWatched) return;
  repairWatched = true;
  const tryRepair = () => {
    const status = db.currentStatus;
    if (repairState !== 'idle' || !status.connected || !status.hasSynced) return;
    if (status.dataFlowStatus.uploading || status.dataFlowStatus.downloading) return;
    repairState = 'running';
    void repairLocalOnlyCategories().then(
      (ok) => (repairState = ok ? 'done' : 'idle'),
      (err) => {
        console.error('flowtab: category repair failed', err instanceof Error ? err.message : err);
        repairState = 'idle';
      },
    );
  };
  db.registerListener({ statusChanged: tryRepair });
  const timer = setInterval(() => {
    if (repairState === 'done') clearInterval(timer);
    else tryRepair();
  }, 30_000);
  tryRepair();
}

async function repairLocalOnlyCategories(): Promise<boolean> {
  const waiting = (await db.getUploadQueueStats()).count;
  if (waiting > 0) {
    console.info(`flowtab: category repair waits, ${waiting} change(s) still to upload`);
    return false;
  }
  const snapshot = await fetchServerSnapshot();
  if (!snapshot) {
    console.info('flowtab: category repair waits, server list unavailable');
    return false;
  }
  const local = await db.getAll<LocalCategoryRow>(
    'SELECT id, name, kind, parent_id, icon, sort_order, archived, updated_at FROM categories',
  );
  const missing = planCategoryRepair(local, new Set(snapshot.categories.map((c) => c.id)));
  if (missing.length === 0) {
    console.info('flowtab: category repair: server has every category');
    return true;
  }
  console.info(`flowtab: re-uploading ${missing.length} categories the server never got`);
  await db.writeTransaction(async (tx) => {
    // Delete + insert queues a PUT, the only op that creates the row on
    // the server; chunkOps drops the DELETE (syncChunks.ts).
    for (const c of missing) {
      await tx.execute('DELETE FROM categories WHERE id = ?', [c.id]);
      await tx.execute(
        'INSERT INTO categories (id, name, kind, parent_id, icon, sort_order, archived, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [c.id, c.name, c.kind, c.parent_id, c.icon, c.sort_order, c.archived, c.updated_at],
      );
    }
  });
  return true;
}

export function disconnectSync(): Promise<void> {
  return db.disconnect();
}

// docs/72 D260 — the account was deleted from another device: stop
// syncing, so the SDK stops retrying with credentials that no longer exist.
onAccountDeleted(() => void disconnectSync());

// docs/69 D245 — the SDK has no public "sync now", so restart the
// connection: fresh credentials, an immediate upload-queue retry, and a
// new checkpoint. The listener goes on before connecting so no status
// change from the new connection is missed.
export async function forceSync(idleMs = 20_000): Promise<ForceSyncResult> {
  const before = db.currentStatus.lastSyncedAt?.getTime() ?? 0;
  await db.disconnect();
  const result = waitForSync(db, before, idleMs);
  await connectSync();
  return result;
}

// docs/69 D250 — local writes made while offline don't change the sync
// status, so status events alone would leave this stale; a slow poll
// covers that while Settings is open.
export function usePendingUploadCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const refresh = () =>
      void db
        .getUploadQueueStats()
        .then((stats) => alive && setCount(stats.count))
        .catch(() => {});
    refresh();
    const off = db.registerListener({ statusChanged: refresh });
    const timer = setInterval(refresh, 5_000);
    return () => {
      alive = false;
      off();
      clearInterval(timer);
    };
  }, []);
  return count;
}

// Settings' Sync section reads this to show connected/error state — the
// only place sync status is currently surfaced (docs/05 doesn't specify a
// dedicated banner and none was asked for here; a bare status line is the
// minimum needed so a broken sync isn't completely invisible).
export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>(db.currentStatus);
  useEffect(() => db.registerListener({ statusChanged: setStatus }), []);
  return status;
}
