// Local-only categories (2026-12-08): rows this device has that the server
// never got, and that aren't waiting to upload either. Seen on a dev
// account whose starter categories dated from before categories had a
// per-account key (docs/46 D162): the server skipped them as another
// account's ids, the device completed the upload, and they stayed only
// here. Other devices never saw them, and anything added under them was
// refused (categories_user_id_parent_id_fkey).
//
// The fix re-uploads them: once sync has caught up and nothing is waiting,
// compare with the server's own list (GET /api/sync/snapshot) and rewrite
// each missing row locally, which queues a PUT for it. Groups go before
// their subcategories so the server can check the parent.

export type LocalCategoryRow = {
  id: string;
  name: string;
  kind: string;
  parent_id: string | null;
  icon: string | null;
  sort_order: number | null;
  archived: number | null;
  updated_at: string | null;
};

export function planCategoryRepair(local: LocalCategoryRow[], serverIds: Set<string>): LocalCategoryRow[] {
  const missing = local.filter((c) => !serverIds.has(c.id));
  const missingIds = new Set(missing.map((c) => c.id));
  // A row whose parent is also being re-uploaded goes after it.
  return [
    ...missing.filter((c) => !c.parent_id || !missingIds.has(c.parent_id)),
    ...missing.filter((c) => c.parent_id && missingIds.has(c.parent_id)),
  ];
}
