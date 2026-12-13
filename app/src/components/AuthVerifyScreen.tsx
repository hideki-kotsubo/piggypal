import { useEffect, useState, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';
import { connectSync, db } from '../lib/db';
import { formatDateTime, nowUtc } from '../lib/format';
import { getLocalUserId } from '../lib/identity';
import { isUntouchedSeedAccount, referencedAccountIds } from '../lib/seed';
import { scheduleTargetRefs, transferAccountRefs } from '../lib/transferList';
import {
  claimDeviceLink,
  ensureSessionProfile,
  fetchServerSnapshot,
  getKeptData,
  signOut,
  takePendingEmail,
  useAuthAccount,
  verifyMagicCode,
  verifyMagicLink,
} from '../lib/auth';
import { isIosDevice, isRunningInstalled } from '../lib/installPrompt';
import { PinPrompt } from './PinScreen';
import { useStore } from '../lib/store';
import { accountName, categoryLabel } from '../lib/starterLabels';
import { matchAccounts, matchCategories, resolveAccountRewrites, resolveCategoryRewrites } from '../lib/mergeMatch';
import type {
  AccountManualCandidate,
  AccountMatchResult,
  CategoryManualCandidate,
  CategoryMatchResult,
  ManualResolution,
} from '../lib/mergeMatch';
import type { AccountKind, Profile } from '../lib/types';

// docs/41's flagged followup: the app-side half of docs/05's sign-up/
// second-device flow. GET /api/auth/verify itself is real (docs/41); this
// screen is the "app's own JS" that doc's interpretation-call #1 says the
// emailed link depends on, since a raw browser navigation can't supply
// localUserId/deviceId on its own.
//
// docs/48 D177 generalizes docs/46's own-device-vs-someone-else fork
// into a single "pick your profile, or someone new" picker: connect and
// wait for a real first download (D164) → run the merge-matching cascade
// (D167/D168, now parameterized by whichever profile was picked, not
// hardcoded to "own") → only when something needs a human's judgment,
// show it for review (D169) before applying anything.

// Which profile this device is becoming/confirming. 'existing' covers
// both what used to be "my own device" (picking the account owner's own
// profile) and a returning household member's second device (picking
// their own existing profile) — both are really the same operation now,
// just targeting different existing profiles. 'new' is the one case that
// never adopts anything: this device's own pre-existing id becomes the
// new profile's id directly (docs/05 D11's same precedent the account
// owner's very first profile already uses).
type PickedIdentity = { kind: 'existing'; profile: Profile } | { kind: 'new'; displayName: string };

// docs/56 D204: two ways to prove the email — the link's token (opened
// from the email) or the 6-digit code (typed into Settings, arriving here
// via router state). docs/71 D255 adds a third that proves nothing about
// the email: a QR code scanned from a device already signed in
// (ScanDeviceLinkScreen, also via router state). Everything after
// verification is identical.
type Credential =
  | { via: 'link'; token: string }
  | { via: 'code'; email: string; code: string }
  | { via: 'device-link'; token: string };

type Step =
  | { kind: 'confirm'; credential: Credential }
  | { kind: 'verifying' }
  | { kind: 'profile-picker'; userId: string; profiles: Profile[]; existingAccounts: number; existingTransactions: number }
  // docs/77 D299 — the picked person has a PIN: entered before anything
  // on this device becomes theirs. `picker` is where Back returns to.
  | { kind: 'profile-pin'; userId: string; profile: Profile; picker: Extract<Step, { kind: 'profile-picker' }> | null }
  | { kind: 'other-account'; userId: string; isNewUser: boolean; keptEmail: string | null }
  | { kind: 'syncing' }
  | {
      kind: 'merge-review';
      userId: string;
      picked: PickedIdentity;
      categoryMatch: CategoryMatchResult;
      accountMatch: AccountMatchResult | null;
      discardAccountIds: string[];
    }
  | { kind: 'done' }
  | { kind: 'error'; message: string };

function initialStep(token: string | null, state: unknown): Step {
  const codeState = state as { email?: unknown; code?: unknown; deviceLink?: unknown } | null;
  if (typeof codeState?.email === 'string' && typeof codeState?.code === 'string') {
    return { kind: 'confirm', credential: { via: 'code', email: codeState.email, code: codeState.code } };
  }
  if (typeof codeState?.deviceLink === 'string') {
    return { kind: 'confirm', credential: { via: 'device-link', token: codeState.deviceLink } };
  }
  if (!token) return { kind: 'error', message: i18n.t('auth.missingToken') };
  return { kind: 'confirm', credential: { via: 'link', token } };
}

export function AuthVerifyScreen() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const store = useStore();
  const [, setAuthAccount] = useAuthAccount();
  const [step, setStep] = useState<Step>(() => initialStep(searchParams.get('token'), location.state));
  const [resolutions, setResolutions] = useState<Record<string, ManualResolution>>({});
  // A real bug, found testing this against a real Resend send: the token
  // was already consumed 26 seconds after sending, well before a human
  // could have clicked it — Resend/SES's own click-tracking wraps every
  // link in a redirect that gets auto-visited shortly after send (a
  // known failure mode for one-time-use links behind any click-tracking
  // or mail-security link-scanner, not specific to this provider). Fixed
  // by never calling verifyMagicLink from page load at all — only a real
  // tap on the button below does, since automated visitors load the page
  // (or don't even run its JS) but essentially never simulate a click.
  // verifiedRef is a defensive double-click guard on top of that, not the
  // primary fix — a human tapping twice fast shouldn't fire two calls
  // against a single-use token either.
  const verifiedRef = useRef(false);
  // docs/71 D255: a QR device link's response carries the account's email,
  // since this device never typed it.
  const claimedEmailRef = useRef<string | null>(null);

  // docs/56 D204: a code was typed by a real person in Settings (or, docs/71
  // D255, a device-link QR was scanned in the app), so there's
  // no link-scanner risk to guard against — verify immediately instead of
  // asking for a second tap. The router state is dropped right away so a
  // reload doesn't resubmit an already-consumed code. verifiedRef also
  // absorbs StrictMode's dev-mode double effect. Only the initial step can
  // carry a code, and confirmSignIn moves off it synchronously, so re-runs
  // on later renders fall straight through. confirmSignIn is read through
  // a ref (kept current by the effect just above) since it's a fresh
  // closure every render.
  const confirmSignInRef = useRef<(credential: Credential) => Promise<void>>(async () => {});
  useEffect(() => {
    confirmSignInRef.current = confirmSignIn;
  });
  useEffect(() => {
    if (step.kind === 'confirm' && step.credential.via !== 'link') {
      navigate('/auth/verify', { replace: true, state: null });
      void confirmSignInRef.current(step.credential);
    }
  }, [step, navigate]);

  async function confirmSignIn(credential: Credential) {
    if (verifiedRef.current) return;
    verifiedRef.current = true;
    setStep({ kind: 'verifying' });

    try {
      const result =
        credential.via === 'link'
          ? await verifyMagicLink(credential.token)
          : credential.via === 'code'
            ? await verifyMagicCode(credential.email, credential.code)
            : await claimDeviceLink(credential.token);
      claimedEmailRef.current = result.email ?? null;

      // docs/75 D285: this device's data belongs to a different account
      // that still exists — kept on sign-out (D284), or, for a device
      // signed out before that marker existed, revealed by the server
      // having to give a new account a fresh id (its localUserId was
      // taken). Merging would re-upload rows that account owns, so the
      // only way in is erasing them here first.
      const kept = getKeptData();
      if ((kept && kept.userId !== result.userId) || (result.isNewUser && result.userId !== getLocalUserId())) {
        setStep({ kind: 'other-account', userId: result.userId, isNewUser: result.isNewUser, keptEmail: kept?.email ?? null });
        return;
      }

      // docs/05 D14: only the second-device-joins-an-existing-account
      // case can possibly need the picker/merge sequence below — a
      // brand-new account (isNewUser) was created *using* this device's
      // own local id (D11), so there's nothing to reconcile.
      if (!result.isNewUser && result.userId !== getLocalUserId()) {
        // Queried directly against SQLite, not store.accounts/
        // store.transactions — a real bug, found while first testing
        // this screen: StoreProvider flips `ready` (and so mounts this
        // screen) right after *registering* its db.watch() calls, not
        // after their first result actually lands, so this handler can
        // run while React's store state is still the empty initial
        // array even though real seeded data already exists in SQLite.
        // A direct await here can't be fooled by that timing gap.
        // Untouched starter accounts (seed.ts) aren't "existing data" —
        // they're discarded for an existing profile anyway (below).
        const localAccounts = await db.getAll<{ id: string; institution: string | null; name: string; kind: AccountKind }>(
          'SELECT id, institution, name, kind FROM accounts',
        );
        // docs/57 — a schedule's account counts as used, same as a transaction's.
        const txRefs = await db.getAll<{ accountId: string | null }>(
          'SELECT account_id AS accountId FROM transactions UNION ALL SELECT account_id AS accountId FROM scheduled_payments UNION ALL SELECT to_account_id AS accountId FROM scheduled_payments WHERE to_account_id IS NOT NULL',
        );
        // docs/82 — an account used only in transfers counts as used too.
            const splitRefs = await db.getAll<{ accountId: string }>(
              'SELECT account_id AS accountId FROM transaction_splits UNION ALL SELECT from_account_id AS accountId FROM transfers UNION ALL SELECT to_account_id AS accountId FROM transfers',
            );
        const referenced = referencedAccountIds(txRefs, splitRefs);
        const existingAccounts = localAccounts.filter((a) => !isUntouchedSeedAccount(a, referenced)).length;
        const [{ count: existingTransactions }] = await db.getAll<{ count: number }>(
          'SELECT COUNT(*) as count FROM transactions WHERE deleted_at IS NULL',
        );

        // docs/48 D177: no separate "remembered, don't ask again" flag
        // needed anymore (docs/46 D166's DEVICE_ROLE_KEY is gone) — if
        // this device's own id already matches an existing profile (it
        // adopted or created one on a previous sign-in), just proceed as
        // that profile directly instead of asking again.
        const snapshot = await fetchServerSnapshot();
        const profiles = snapshot?.profiles ?? [];
        const alreadyKnown = profiles.find((p) => p.id === getLocalUserId());
        if (alreadyKnown?.hasPin) {
          setStep({ kind: 'profile-pin', userId: result.userId, profile: alreadyKnown, picker: null });
        } else if (alreadyKnown) {
          await proceedWithProfile(result.userId, { kind: 'existing', profile: alreadyKnown });
        } else {
          setStep({ kind: 'profile-picker', userId: result.userId, profiles, existingAccounts, existingTransactions });
        }
        return;
      }

      // docs/48 D177: a brand-new account — this device's own pre-existing
      // id becomes the account owner's one and only profile, same "first
      // device's id doubles as the real identity" precedent docs/05 D11
      // already established for users.id itself. Guarded to only ever
      // fire on the actual signup moment, never a repeat sign-in on an
      // already-established device — this profile's id is a primary key.
      if (result.isNewUser) {
        store.addProfile({ id: getLocalUserId(), displayName: t('auth.defaultName'), updatedAt: nowUtc(), deletedAt: null });
      }
      await finish(result.userId);
    } catch (err) {
      setStep({ kind: 'error', message: err instanceof Error ? err.message : t('auth.failed') });
    }
  }

  async function choosePickedIdentity(userId: string, picked: PickedIdentity) {
    if (picked.kind === 'existing' && picked.profile.hasPin && step.kind === 'profile-picker') {
      setStep({ kind: 'profile-pin', userId, profile: picked.profile, picker: step });
      return;
    }
    if (picked.kind === 'new') {
      // This device's own pre-existing getLocalUserId() becomes the new
      // profile's id directly — no adoption/rewrite needed, it's already
      // what every local row this device has ever written uses.
      store.addProfile({ id: getLocalUserId(), displayName: picked.displayName, updatedAt: nowUtc(), deletedAt: null });
    }
    await proceedWithProfile(userId, picked);
  }

  // docs/46 D164: connect and wait for a real first download *before*
  // touching any local row — this is the actual fix for the reported bug.
  // The old flow rewrote local ownership and started uploading before
  // this device had ever seen the account's real state; that race is
  // exactly what let a category collision silently vanish data instead of
  // surfacing as a conflict.
  async function proceedWithProfile(userId: string, picked: PickedIdentity) {
    setStep({ kind: 'syncing' });
    try {
      await connectSync();
      // fetchServerSnapshot() is a plain, independent HTTP call — it
      // doesn't depend on PowerSync's own sync stream finishing, so there
      // was no real reason to wait for waitForFirstSync() before starting
      // it. A real user noticed the sequential version feels like a
      // frozen screen for up to ~30s on a real account's data volume;
      // running them together overlaps that network round trip with the
      // (usually longer) download wait instead of adding to it.
      const [, snapshot] = await Promise.all([db.waitForFirstSync(), fetchServerSnapshot()]);

      if (!snapshot) {
        // Real network hiccup — don't block sign-in forever over it.
        // An existing profile still gets identity adopted (same as the
        // old flow's "own device" fallback); a brand-new profile needed
        // the snapshot for anything meaningful here anyway, so there's
        // genuinely nothing more to do.
        if (picked.kind === 'existing') await store.adoptAccountId(picked.profile.id);
        await finish(userId);
        return;
      }

      const categoryMatch = matchCategories(store.categories, snapshot.categories);
      // docs/48 D177 generalizes D168's hard rule: account matching only
      // ever runs when reconciling this device's own pre-existing local
      // accounts against the *picked* profile's already-known accounts —
      // true whether that profile is the account owner or any other
      // already-known household member's own second device. Never runs
      // for a brand-new profile (nothing server-side exists under that id
      // yet — this is the actual fix for two household members'
      // identically-named accounts never being conflated, generalized
      // from "own vs. someone-else" to "any specific profile").
      //
      // Untouched starter accounts (seed.ts) skip matching entirely for an
      // existing profile that already has accounts, and are discarded
      // instead — that profile's real accounts are already coming down via
      // sync, and matching would either re-add a Cash they deliberately
      // deleted or raise a pointless manual review ("Checking" vs. "TD
      // Checking"). Kept for a brand-new profile (they're that person's own
      // starters) or an existing one with no accounts yet (else this
      // device would be left with none).
      const localOwn = store.accounts.filter((a) => a.ownerUserId === getLocalUserId());
      const serverOwn = picked.kind === 'existing' ? snapshot.accounts.filter((a) => a.ownerUserId === picked.profile.id) : [];
      const referenced = referencedAccountIds([...store.transactions, ...store.scheduledPayments], [...store.transactionSplits, ...transferAccountRefs(store.transfers), ...scheduleTargetRefs(store.scheduledPayments)]);
      const discardAccountIds =
        serverOwn.length > 0 ? localOwn.filter((a) => isUntouchedSeedAccount(a, referenced)).map((a) => a.id) : [];
      const accountMatch =
        picked.kind === 'existing'
          ? matchAccounts(
              localOwn.filter((a) => !discardAccountIds.includes(a.id)),
              serverOwn,
            )
          : null;

      const needsReview = categoryMatch.manual.length > 0 || (accountMatch?.manual.length ?? 0) > 0;
      if (!needsReview) {
        await applyAndFinish(userId, picked, categoryMatch, accountMatch, discardAccountIds, {});
        return;
      }
      setResolutions({});
      setStep({ kind: 'merge-review', userId, picked, categoryMatch, accountMatch, discardAccountIds });
    } catch (err) {
      setStep({ kind: 'error', message: err instanceof Error ? err.message : t('auth.checkFailed') });
    }
  }

  async function applyAndFinish(
    userId: string,
    picked: PickedIdentity,
    categoryMatch: CategoryMatchResult,
    accountMatch: AccountMatchResult | null,
    discardAccountIds: string[],
    manualResolutions: Record<string, ManualResolution>,
  ) {
    const categoryRewrites = resolveCategoryRewrites(store.categories, categoryMatch, manualResolutions);
    const accountRewrites = accountMatch ? resolveAccountRewrites(store.accounts, accountMatch, manualResolutions) : [];
    await store.applySignInMergePlan({
      categoryRewrites,
      accountRewrites,
      discardAccountIds,
      // docs/48 D177: identity only ever rewrites onto an *existing*
      // profile — a brand-new one is already this device's own id.
      identity: picked.kind === 'existing' ? { newId: picked.profile.id } : null,
    });
    await finish(userId);
  }

  async function finish(userId: string) {
    const pendingEmail = takePendingEmail();
    setAuthAccount({ userId, email: claimedEmailRef.current || pendingEmail });
    // docs/77 D299 — tells the server which person this device is (a
    // person without a PIN is accepted as is; the PIN step above already
    // covered one with).
    void ensureSessionProfile();
    // docs/48 D176 — refresh this device's own devices row right after
    // connecting, on every sign-in path that reaches here (new signup,
    // repeat sign-in, or either profile-picker branch).
    void connectSync().then(() => store.touchDevice());
    setStep({ kind: 'done' });
  }

  async function discardAndFinish(userId: string) {
    await store.discardAndAdoptAccountId(userId);
    await finish(userId);
  }

  // docs/75 D285 — a brand-new account has nothing to download, so it
  // gets the starter data and its owner profile, like any first sign-up.
  async function eraseOtherAccountAndFinish(userId: string, isNewUser: boolean) {
    setStep({ kind: 'syncing' });
    try {
      await store.discardAndAdoptAccountId(userId, { seedStarter: isNewUser });
      if (isNewUser) store.addProfile({ id: userId, displayName: t('auth.defaultName'), updatedAt: nowUtc(), deletedAt: null });
      await finish(userId);
    } catch (err) {
      setStep({ kind: 'error', message: err instanceof Error ? err.message : t('auth.failed') });
    }
  }

  // The new session already exists server-side; backing out revokes it,
  // leaving the kept data and its account exactly as they were.
  async function cancelOtherAccount() {
    await signOut();
    navigate('/settings/sync');
  }

  const allManualResolved = (step: Extract<Step, { kind: 'merge-review' }>) => {
    const catIds = step.categoryMatch.manual.map((m) => m.local.id);
    const acctIds = step.accountMatch?.manual.map((m) => m.local.id) ?? [];
    return [...catIds, ...acctIds].every((id) => resolutions[id]);
  };

  return (
    <main className="home">
      <div className="app-bar">
        <span className="wordmark">{t('auth.title')}</span>
      </div>

      {step.kind === 'confirm' && (
        <div className="qr-stage">
          {/* docs/56: on iOS a tapped link always opens a browser, and a
              home-screen Flowtab has its own separate storage and cookies —
              signing in here would sign in this browser, not the app. The
              tap-to-confirm step (docs/45) means nothing is consumed yet, so
              the code from the same email still works in the app. */}
          {step.credential.via === 'link' && isIosDevice() && !isRunningInstalled() && (
            <p className="qr-caption">{t('auth.iosHomeScreenHint')}</p>
          )}
          <p className="qr-caption">{isIosDevice() && !isRunningInstalled() ? t('auth.tapToFinishBrowser') : t('auth.tapToFinish')}</p>
          <button className="save-btn" onClick={() => void confirmSignIn(step.credential)}>
            {t('auth.title')}
          </button>
        </div>
      )}

      {(step.kind === 'verifying' || step.kind === 'syncing') && (
        <div className="qr-stage">
          <div className="spinner" aria-hidden="true" />
          <p className="qr-caption">
            {step.kind === 'verifying'
              ? t('auth.signingIn')
              : t('auth.downloading')}
          </p>
        </div>
      )}

      {step.kind === 'profile-picker' && (
        <ProfilePicker
          step={step}
          onPickExisting={(profile) => void choosePickedIdentity(step.userId, { kind: 'existing', profile })}
          onPickNew={(displayName) => void choosePickedIdentity(step.userId, { kind: 'new', displayName })}
          onDiscard={() => void discardAndFinish(step.userId)}
        />
      )}

      {step.kind === 'profile-pin' && (
        <div className="qr-stage">
          <PinPrompt
            profileId={step.profile.id}
            name={step.profile.displayName}
            accountUserId={step.userId}
            onVerified={() => void proceedWithProfile(step.userId, { kind: 'existing', profile: step.profile })}
          />
          {step.picker && (
            <button className="chip ghost" onClick={() => setStep(step.picker!)}>
              {t('common.back')}
            </button>
          )}
        </div>
      )}

      {step.kind === 'other-account' && (
        <div className="qr-stage">
          <p className="qr-caption">
            {step.keptEmail ? t('auth.otherAccountData', { email: step.keptEmail }) : t('auth.otherAccountDataAnon')}
          </p>
          <button className="save-btn delete-account-btn" onClick={() => void eraseOtherAccountAndFinish(step.userId, step.isNewUser)}>
            {t('auth.eraseAndContinue')}
          </button>
          <button className="chip ghost" onClick={() => void cancelOtherAccount()}>
            {t('common.cancel')}
          </button>
        </div>
      )}

      {step.kind === 'merge-review' && (
        <div className="merge-review">
          <p className="section-label">{t('auth.needsCall')}</p>
          <div className="merge-conflicts">
            {step.categoryMatch.manual.map((m) => (
              <CategoryConflict
                key={m.local.id}
                conflict={m}
                resolution={resolutions[m.local.id]}
                onResolve={(r) => setResolutions((prev) => ({ ...prev, [m.local.id]: r }))}
              />
            ))}
            {step.accountMatch?.manual.map((m) => (
              <AccountConflict
                key={m.local.id}
                conflict={m}
                resolution={resolutions[m.local.id]}
                onResolve={(r) => setResolutions((prev) => ({ ...prev, [m.local.id]: r }))}
              />
            ))}
          </div>
          <button
            className="save-btn"
            disabled={!allManualResolved(step)}
            onClick={() => void applyAndFinish(step.userId, step.picked, step.categoryMatch, step.accountMatch, step.discardAccountIds, resolutions)}
          >
            {t('auth.continue')}
          </button>
        </div>
      )}

      {step.kind === 'done' && (
        <div className="qr-stage">
          <div className="confirm-check">✓</div>
          <p className="qr-caption">{t('auth.signedIn')}</p>
          {/* A plain browser tab is the case where this device might also
              have a separate home-screen icon. docs/56 corrects docs/54 on
              what that means: on Android/desktop Chrome the installed app
              shares this tab's storage, so it's signed in too; on iOS a
              home-screen app has its own isolated storage and cookies, so
              only this browser is signed in. */}
          {!isRunningInstalled() &&
            (isIosDevice() ? (
              <p className="qr-caption">{t('auth.iosBrowserOnly')}</p>
            ) : (
              <p className="qr-caption">{t('auth.closeTab')}</p>
            ))}
          <button className="save-btn" onClick={() => navigate('/settings/sync')}>
            {t('common.done')}
          </button>
        </div>
      )}

      {step.kind === 'error' && (
        <div className="qr-stage">
          <p className="qr-caption">{step.message}</p>
          <button className="save-btn" onClick={() => navigate('/settings/sync')}>
            {t('deleteAccount.backToSettings')}
          </button>
        </div>
      )}
    </main>
  );
}

// docs/48 D177 — replaces the old fixed own-device/someone-else binary
// with a list of every existing profile plus "someone new." Picking an
// existing profile subsumes what used to be exactly one hardcoded choice
// ("my own device") — any known profile, not just the account owner's,
// can now be picked directly by whoever's device this is.
function ProfilePicker({
  step,
  onPickExisting,
  onPickNew,
  onDiscard,
}: {
  step: Extract<Step, { kind: 'profile-picker' }>;
  onPickExisting: (profile: Profile) => void;
  onPickNew: (displayName: string) => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslation();
  const [addingNew, setAddingNew] = useState(false);
  const [newName, setNewName] = useState('');

  if (addingNew) {
    return (
      <div className="qr-stage">
        <p className="qr-caption">{t('auth.theirName')}</p>
        <input className="text-input" placeholder={t('auth.namePlaceholder')} value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button className="save-btn" disabled={!newName.trim()} onClick={() => onPickNew(newName.trim())}>
          {t('auth.continue')}
        </button>
        <button className="chip ghost" onClick={() => setAddingNew(false)}>
          {t('common.back')}
        </button>
      </div>
    );
  }

  return (
    <div className="qr-stage">
      <p className="qr-caption">
        {t('auth.whoseDevice', {
          accounts: t('pairing.accounts', { count: step.existingAccounts }),
          transactions: t('transactions.count', { count: step.existingTransactions }),
        })}
      </p>
      {step.profiles.map((p) => (
        <button key={p.id} className="save-btn" onClick={() => onPickExisting(p)}>
          {t('auth.thisIsDeviceOf', { name: p.displayName })}
        </button>
      ))}
      <button className="chip ghost" onClick={() => setAddingNew(true)}>
        {t('auth.someoneNew')}
      </button>
      {/* docs/05 D14, unchanged from before: typing this email and
          tapping the magic link IS the explicit "this is me" signal —
          discard is for the common real case of a never-touched device
          whose only "existing data" is seedIfEmpty()'s own demo
          placeholders, nothing worth reconciling either way. */}
      <button className="text-link" onClick={onDiscard}>
        {t('auth.discard')}
      </button>
    </div>
  );
}

// docs/46 D169 — manual, always, with enough context to actually decide:
// both versions side by side, plus which was touched more recently
// (Phase 1's local `updatedAt`, now round-tripped from the server via the
// snapshot endpoint). "Keep mine"/"Keep theirs" map directly onto
// mergeMatch.ts's 'local'/'server' resolutions — a split and a "keep
// mine" are the same operation there, same for merge/"keep theirs".
function CategoryConflict({
  conflict,
  resolution,
  onResolve,
}: {
  conflict: CategoryManualCandidate;
  resolution: ManualResolution | undefined;
  onResolve: (r: ManualResolution) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="merge-conflict">
      <p className="merge-conflict-title">"{categoryLabel(conflict.local)}" vs. "{categoryLabel(conflict.server)}"</p>
      <p className="merge-conflict-detail">{t('auth.categoryConflictDetail')}</p>
      <div className="parse-fields">
        <div className="parse-field">
          <span className="k">{t('auth.yours')}</span>
          <span className="v">{categoryLabel(conflict.local)}</span>
          <span className="defaulted">{t('auth.edited', { date: formatDateTime(conflict.local.updatedAt) })}</span>
        </div>
        <div className="parse-field">
          <span className="k">{t('auth.theirs')}</span>
          <span className="v">{categoryLabel(conflict.server)}</span>
          <span className="defaulted">{t('auth.edited', { date: formatDateTime(conflict.server.updatedAt) })}</span>
        </div>
      </div>
      <div className="chip-row">
        <button className={`chip ${resolution === 'local' ? 'picked' : ''}`} onClick={() => onResolve('local')}>
          {t('auth.keepMine')}
        </button>
        <button className={`chip ${resolution === 'server' ? 'picked' : ''}`} onClick={() => onResolve('server')}>
          {t('auth.keepTheirs')}
        </button>
      </div>
    </div>
  );
}

function AccountConflict({
  conflict,
  resolution,
  onResolve,
}: {
  conflict: AccountManualCandidate;
  resolution: ManualResolution | undefined;
  onResolve: (r: ManualResolution) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="merge-conflict">
      <p className="merge-conflict-title">
        "{conflict.local.institution ?? ''} {accountName(conflict.local)}" vs. "{conflict.server.institution ?? ''} {accountName(conflict.server)}"
      </p>
      <p className="merge-conflict-detail">{t('auth.accountConflictDetail')}</p>
      <div className="parse-fields">
        <div className="parse-field">
          <span className="k">{t('auth.yours')}</span>
          <span className="v">{t(`accountKind.${conflict.local.kind}`)}</span>
          <span className="defaulted">{t('auth.edited', { date: formatDateTime(conflict.local.updatedAt) })}</span>
        </div>
        <div className="parse-field">
          <span className="k">{t('auth.theirs')}</span>
          <span className="v">{t(`accountKind.${conflict.server.kind}`)}</span>
          <span className="defaulted">{t('auth.edited', { date: formatDateTime(conflict.server.updatedAt) })}</span>
        </div>
      </div>
      <div className="chip-row">
        <button className={`chip ${resolution === 'local' ? 'picked' : ''}`} onClick={() => onResolve('local')}>
          {t('auth.keepMine')}
        </button>
        <button className={`chip ${resolution === 'server' ? 'picked' : ''}`} onClick={() => onResolve('server')}>
          {t('auth.keepTheirs')}
        </button>
      </div>
    </div>
  );
}
