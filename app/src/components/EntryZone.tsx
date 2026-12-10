import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { categoryLabel, starterAccountAliases, starterCategoryAliases } from '../lib/starterLabels';
import { formatAmount, formatRelativeDate, nowLocal, nowUtc } from '../lib/format';
import { getLocalUserId } from '../lib/identity';
import { markFreshBlank } from '../lib/freshBlankTransactions';
import { parseUtterance } from '../lib/parser';
import { SESSION_TIMEOUT_MS, isSpeechInputSupported, startSpeechInput } from '../lib/speechInput';
import i18n, { LANGUAGES } from '../lib/i18n';
import { APP_STORE_URL } from '../lib/storeLinks';
import { useVoicePreference, voiceLanguage, type VoicePreference } from '../lib/voiceLanguage';
import { readDollarPreference, resolveDollar } from '../lib/dollar';
import { AccountCurrencyPicker } from './AccountCurrencyPicker';
import type { Transaction, Transfer } from '../lib/types';

interface Props {
  onSubmitted: (message: string, onUndo?: () => void) => void;
}

// What the parser understood, resolved against the store's defaults, held
// for confirmation before anything is written. Each `*Parsed` flag records
// whether the value came out of the utterance or from a fallback, so the
// preview can show the user which is which instead of presenting a
// defaulted account as though they'd said it.
interface Preview {
  text: string;
  // docs/82 phase 3 — a transfer between two own accounts: amountCents is
  // then unsigned, and fromAccountId/toAccountId replace accountId (which
  // still holds fromAccountId, for the currency picker).
  kind: 'transaction' | 'transfer';
  fromAccountId: string;
  toAccountId: string;
  fromParsed: boolean;
  toParsed: boolean;
  // Said as a word several accounts start with ("from Scotia"): the
  // most-used of them is picked and marked as a guess.
  fromGuessed: boolean;
  toGuessed: boolean;
  amountCents: number; // already signed by direction
  currency: string;
  currencyParsed: boolean;
  // docs/73 D272 — "dollars"/"$" with no country, resolved to one dollar
  // currency; shown as a guess the user can change.
  currencyGuessed: boolean;
  accountId: string;
  accountParsed: boolean;
  categoryId: string | null;
  occurredAt: string;
  dateParsed: boolean;
  merchant: string | null; // docs/16 D150/D151 — a confirmed match or a guess, see merchantGuessed
  merchantGuessed: boolean; // docs/16 D151 — true = guessNewMerchant's heuristic, shown with a "guessed" badge like the other *Parsed-false fields
  unrecognized: string | null; // docs/16 D150 — becomes the transaction's note; null falls through to the category-name display (docs/07 D148)
}

export function EntryZone({ onSubmitted }: Props) {
  const store = useStore();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [typedText, setTypedText] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [listening, setListening] = useState(false);
  // Restarts the listening panel's countdown with each session.
  const [listenKey, setListenKey] = useState(0);
  // docs/16 D338: what's been heard so far, shown while listening.
  const [heardSoFar, setHeardSoFar] = useState('');
  // docs/16 D340: WebKit (the iPhone PWA) went deaf; a reload fixes it.
  const [voiceDeaf, setVoiceDeaf] = useState(false);
  // Picking a voice language from the listening panel: listening stops,
  // the panel stays open with its countdown frozen, and the next session
  // starts once a language is picked.
  const [voicePaused, setVoicePaused] = useState(false);
  const voicePanelOpen = listening || voicePaused;

  // docs/31 D319 — while the preview or the listening panel is open, a
  // tap outside the card only closes it. With no catcher it went through
  // to the list too (D160's "no scrim") and opened a record behind it.
  function dismissPanel() {
    if (voicePanelOpen) {
      toggleVoice();
      return;
    }
    setPreview(null);
    setTypedText('');
  }
  const recognitionRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
  // Each start gets a number; callbacks from an older session (late
  // events after an abort-and-restart) are ignored.
  const voiceSessionRef = useRef(0);
  const [voicePreference, setVoicePreference] = useVoicePreference();
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);

  // docs/19: "+" used to open an inline amount-pad + category-chip panel
  // (tap a category chip to submit) before landing on the transaction's
  // screen (docs/17). That extra step is gone — tapping "+" creates a
  // blank transaction immediately and jumps straight to its screen, where
  // amount/category/account/currency/date-time/note/location are all
  // editable in one place instead of two. Same "everything is a live row,
  // nothing is an unsaved draft" convention as the rest of this app (see
  // docs/16 D94) — the blank row is real the instant it's created, same
  // as tap-entry always was.
  function startBlank() {
    // A real, now-reachable case since accounts are no longer auto-seeded
    // (a fresh real install starts with zero) — without this guard,
    // defaultAccountId()'s '' fallback would silently create a
    // transaction with no real account, invisible in the picker and
    // rejected by Postgres's NOT NULL/FK on the next sync upload.
    //
    // Carried via router state, not onSubmitted()'s toast: the toast is
    // App's own local state, unmounted the instant this navigate() commits
    // — a real Playwright check caught it rendering for one ~50ms frame
    // and never actually being visible to a user. AccountsScreen renders
    // this reason itself instead, so it survives the route change.
    if (store.accounts.length === 0) {
      navigate('/accounts', {
        state: { openCreate: true, reason: t('entry.addAccountFirst') },
      });
      return;
    }
    const accountId = store.defaultAccountId();
    const currency = store.defaultCurrencyFor(accountId);
    const tx: Transaction = {
      id: crypto.randomUUID(),
      accountId,
      categoryId: null,
      amountCents: 0,
      currency,
      occurredAt: nowLocal(),
      note: null,
      merchant: null,
      source: 'manual',
      aiRaw: null,
      deletedAt: null,
      paidByUserId: store.defaultPayerFor(accountId),
      createdByUserId: getLocalUserId(),
      scheduleId: null,
      occurrenceDate: null,
      privateToProfileId: null,
      updatedAt: nowUtc(),
    };
    store.addTransaction(tx);
    markFreshBlank(tx.id);
    navigate(`/transactions/${tx.id}`);
  }

  // docs/16: Tier 1 (docs/04) — on-device, offline, free. No amount found
  // at all soft-blocks (doesn't insert, text stays editable) rather than
  // the spec's undefined "draft" concept, since amount_cents is NOT NULL
  // in the schema. An ambiguous/no-match category degrades into the
  // existing uncategorized inbox (docs/07) exactly like tap-entry's
  // never-guess principle elsewhere in this app.
  //
  // This no longer inserts directly — it resolves the parse into a preview
  // the user confirms (see the parse-preview panel below). Voice needed a
  // commit affordance of its own (a transcript can't reach the old
  // Enter-only submit without raising a keyboard, which defeats speaking
  // in the first place), and showing what the parser understood before
  // writing suits both paths, so both go through it.
  // `language`: what the text is most likely in — the voice language for
  // speech, the UI language for typing (docs/73 D270).
  function buildPreview(rawText: string, language: string, fromSpeech = false) {
    const text = rawText.trim();
    if (!text) return;

    // Same zero-accounts guard as startBlank() above.
    if (store.accounts.length === 0) {
      navigate('/accounts', {
        state: { openCreate: true, reason: t('entry.addAccountFirst') },
      });
      return;
    }

    const result = parseUtterance(text, {
      categories: store.categories,
      keywords: store.categoryKeywords,
      accounts: store.accounts,
      merchants: store.rankedMerchants(),
      now: new Date(),
      language,
      fromSpeech,
      categoryAliases: starterCategoryAliases(store.categories),
      accountAliases: starterAccountAliases(store.accounts),
    });

    if (result.amountCents === null) {
      onSubmitted(t('entry.noAmount'));
      return;
    }

    // docs/82 phase 3 — a side that wasn't said falls back to the default
    // account, or the most-used other one. With a single account there's
    // nothing to transfer to, so it stays an ordinary entry.
    let transferSides: { from: string; to: string; fromGuessed: boolean; toGuessed: boolean } | null = null;
    if (result.kind === 'transfer') {
      const ranked = store.rankedAccounts().map((a) => a.id);
      const preferred = [store.defaultAccountId(), ...ranked];
      const mostUsed = (candidates: string[], not: string | null | undefined) =>
        ranked.find((id) => candidates.includes(id) && id !== not) ?? candidates.find((id) => id !== not);
      const fromGuess = result.fromAccountId ? undefined : mostUsed(result.fromCandidates, result.toAccountId);
      const from = result.fromAccountId ?? fromGuess ?? preferred.find((id) => id && id !== result.toAccountId);
      const toGuess = result.toAccountId ? undefined : mostUsed(result.toCandidates, from);
      const to = result.toAccountId ?? toGuess ?? ranked.find((id) => id !== from);
      if (from && to && from !== to) transferSides = { from, to, fromGuessed: fromGuess !== undefined, toGuessed: toGuess !== undefined };
    }

    const accountId = transferSides?.from ?? result.accountId ?? store.defaultAccountId();
    const accountCurrency = store.defaultCurrencyFor(accountId);
    const recentCurrencies = store.transactions
      .filter((tx) => !tx.deletedAt)
      .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1))
      .map((tx) => tx.currency);
    setPreview({
      text,
      kind: transferSides ? 'transfer' : 'transaction',
      fromAccountId: transferSides?.from ?? accountId,
      toAccountId: transferSides?.to ?? accountId,
      fromParsed: result.fromAccountId !== null,
      toParsed: result.toAccountId !== null,
      fromGuessed: transferSides?.fromGuessed ?? false,
      toGuessed: transferSides?.toGuessed ?? false,
      amountCents: transferSides || result.direction === 'income' ? result.amountCents : -result.amountCents,
      currency:
        result.currency ??
        (result.dollarFamily ? resolveDollar(accountCurrency, recentCurrencies, readDollarPreference()) : accountCurrency),
      currencyParsed: result.currency !== null,
      currencyGuessed: result.currency === null && result.dollarFamily,
      accountId,
      accountParsed: result.accountId !== null,
      categoryId: result.categoryId,
      occurredAt: result.occurredAt ?? nowLocal(),
      dateParsed: result.occurredAt !== null,
      merchant: result.merchant,
      merchantGuessed: result.merchantGuessed,
      unrecognized: result.unrecognized,
    });
  }

  function submitTyped(e: React.FormEvent) {
    e.preventDefault();
    buildPreview(typedText, i18n.language);
  }

  function confirmPreview() {
    if (!preview) return;

    if (preview.kind === 'transfer') {
      const transfer: Transfer = {
        id: crypto.randomUUID(),
        fromAccountId: preview.fromAccountId,
        fromAmountCents: preview.amountCents,
        fromCurrency: preview.currency,
        toAccountId: preview.toAccountId,
        toAmountCents: preview.amountCents,
        toCurrency: preview.currency,
        occurredAt: preview.occurredAt,
        note: preview.unrecognized,
        source: 'manual',
        importSourceId: null,
        createdByUserId: getLocalUserId(),
        privateToProfileId: null,
        deletedAt: null,
        updatedAt: nowUtc(),
      };
      store.addTransfer(transfer);
      setPreview(null);
      setTypedText('');
      onSubmitted(t('entry.transferAdded'), () => store.deleteTransfer(transfer.id));
      return;
    }

    const tx: Transaction = {
      id: crypto.randomUUID(),
      accountId: preview.accountId,
      categoryId: preview.categoryId,
      amountCents: preview.amountCents,
      currency: preview.currency,
      occurredAt: preview.occurredAt,
      // docs/16 D150: whatever the parser couldn't claim for a structured
      // field: null falls through to the category-name display (docs/07
      // D148) instead of duplicating it here.
      note: preview.unrecognized,
      merchant: preview.merchant,
      source: 'ai',
      aiRaw: preview.text,
      deletedAt: null,
      paidByUserId: store.defaultPayerFor(preview.accountId),
      createdByUserId: getLocalUserId(),
      scheduleId: null,
      occurrenceDate: null,
      privateToProfileId: null,
      updatedAt: nowUtc(),
    };
    store.addTransaction(tx);
    setPreview(null);
    setTypedText('');
    onSubmitted(
      preview.categoryId ? t('entry.added') : t('entry.addedToInbox'),
      () => store.deleteTransaction(tx.id),
    );
  }

  // Editing the text invalidates a preview built from the old wording, so
  // it's dropped rather than left showing a stale parse.
  function editText(next: string) {
    setTypedText(next);
    setPreview(null);
  }

  // Voice only fills the text field above — no separate parse path, it's
  // parsed the same way either way (docs/16 D93). It does go straight into
  // the preview on transcription, since that's the whole point of the
  // hands-free path. Feature-detected: the mic button doesn't render at all
  // when unsupported (e.g. desktop Firefox).
  function toggleVoice() {
    setVoiceMenuOpen(false);
    if (voicePaused) {
      setVoicePaused(false);
      return;
    }
    if (listening) {
      // Give-up path: abort() cuts the mic immediately and discards
      // whatever's been captured, rather than stop()'s "deliver a final
      // result anyway" behavior — the user pressed this because they
      // don't want anything transcribed. Clearing `listening` here rather
      // than waiting on onEnd keeps the button responsive even on
      // browsers where onend fires late or not at all after an abort.
      voiceSessionRef.current++;
      recognitionRef.current?.abort();
      setListening(false);
      return;
    }
    startVoice();
  }

  // The panel's language chip. Pausing aborts rather than waits: a
  // recognizer left running behind the menu could end on its own and
  // take the panel with it (real iPhone, 2026-11-01).
  function toggleVoicePause() {
    if (voicePaused) {
      startVoice();
      return;
    }
    voiceSessionRef.current++;
    recognitionRef.current?.abort();
    setListening(false);
    setVoicePaused(true);
  }

  function startVoice() {
    // The listening panel takes the preview's place: a new attempt
    // starts clean rather than under the last one's result.
    setPreview(null);
    setTypedText('');
    setHeardSoFar('');
    setVoiceDeaf(false);
    setVoicePaused(false);
    const session = ++voiceSessionRef.current;
    setListenKey(session);
    const current = () => voiceSessionRef.current === session;
    const handle = startSpeechInput({
      onInterim: (transcript) => {
        if (current()) setHeardSoFar(transcript);
      },
      onResult: (transcript) => {
        if (!current()) return;
        setTypedText(transcript);
        buildPreview(transcript, voiceLanguage(), true);
      },
      onError: (error) => {
        if (!current()) return;
        setListening(false);
        // docs/73: always say why voice stopped, except when the user
        // cancelled — a silent stop read as a frozen app on iPhone.
        if (error === 'not-allowed' || error === 'service-not-allowed') onSubmitted(t('voice.permission'));
        else if (error === 'language-not-supported') {
          const language = LANGUAGES.find((l) => l.tag === voiceLanguage())?.label ?? voiceLanguage();
          onSubmitted(t('voice.languageUnsupported', { language }));
        } else if (error === 'network') onSubmitted(t('voice.network'));
        else if (error === 'no-speech') onSubmitted(t('voice.noSpeech'));
        else if (error === 'no-audio') setVoiceDeaf(true);
        else if (error !== 'aborted') onSubmitted(t('voice.failed'));
      },
      onEnd: () => {
        if (current()) setListening(false);
      },
    });
    if (!handle) return;
    recognitionRef.current = handle;
    setListening(true);
  }

  // docs/73 — switch the voice language from Home, before or while
  // speaking. Mid-listen, the session restarts in the new language.
  function pickVoiceLanguage(next: VoicePreference) {
    setVoicePreference(next);
    setVoiceMenuOpen(false);
    if (voicePaused) startVoice();
    else if (listening) {
      voiceSessionRef.current++;
      recognitionRef.current?.abort();
      startVoice();
    }
  }
  const voiceTag = voicePreference === 'app' ? i18n.language : voicePreference;
  // Short chip labels; Chinese by script, as Chinese apps label them.
  const voiceShort = ({ 'pt-BR': 'PT', 'zh-Hans': '简', 'zh-Hant': '繁' } as Record<string, string>)[voiceTag] ?? voiceTag.toUpperCase();
  const voiceLabel = LANGUAGES.find((l) => l.tag === voiceTag)?.label ?? voiceTag;

  const voiceMenu = (
    <div className="voice-lang-menu" role="menu">
      {LANGUAGES.map((l) => (
        <button
          type="button"
          role="menuitemradio"
          aria-checked={voiceTag === l.tag}
          key={l.tag}
          lang={l.tag}
          className={`chip ${voiceTag === l.tag ? 'picked' : ''}`}
          onClick={() => pickVoiceLanguage(l.tag)}
        >
          {l.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="entry-zone">
      {(preview || voicePanelOpen) &&
        createPortal(<div className="entry-tap-catcher" onClick={dismissPanel} aria-hidden="true" />, document.body)}
      <form onSubmit={submitTyped}>
        {/* In the card's flow rather than a floating popover: .entry-zone
            clips overflow, and the docked card grows upward anyway. No
            "Same as app" here: this menu picks a language for right now,
            and the app's language is already one of the chips (highlighted
            while voice follows it). Settings keeps "Same as app" as the
            default and the way back to it. */}
        {isSpeechInputSupported() && voiceMenuOpen && !voicePanelOpen && voiceMenu}
        <div className="entry-input-row">
          <button type="button" className="add-btn" onClick={startBlank} aria-label={t('entry.addTransaction')}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M7 1V13M1 7H13" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
          <input
            className="entry-input"
            placeholder={listening ? t('entry.listeningPlaceholder') : t('entry.placeholder')}
            value={typedText}
            onChange={(e) => editText(e.target.value)}
          />
          {isSpeechInputSupported() && (
            <button
              type="button"
              className={`voice-lang-chip ${voiceMenuOpen || voicePaused ? 'open' : ''}`}
              onClick={() => (voicePanelOpen ? toggleVoicePause() : setVoiceMenuOpen((o) => !o))}
              aria-label={t('entry.voiceLanguage', { language: voiceLabel })}
              aria-expanded={voiceMenuOpen || voicePaused}
            >
              {voiceShort}
            </button>
          )}
          {/* Shown even without Web Speech (desktop Firefox), dimmed, so
              voice entry is discoverable there and a tap says why it can't
              work. aria-disabled rather than disabled: a disabled button
              swallows the tap that shows the explanation. */}
          {isSpeechInputSupported() ? (
            <button
              type="button"
              className={`mic-btn ${listening ? 'listening' : ''}`}
              onClick={toggleVoice}
              aria-label={listening ? t('entry.stopVoice') : t('entry.startVoice')}
            >
              <MicIcon />
            </button>
          ) : (
            <button
              type="button"
              className="mic-btn unavailable"
              onClick={() => onSubmitted(t('voice.unsupportedBrowser'))}
              aria-disabled="true"
              aria-label={t('voice.unsupportedBrowser')}
              title={t('voice.unsupportedBrowser')}
            >
              <MicIcon />
            </button>
          )}
          {/* The pulsing ring and the placeholder are both purely visual —
              this is the same state for anyone using a screen reader. */}
          <span className="sr-only" role="status">{listening ? t('entry.listening') : ''}</span>
        </div>

        {/* docs/73 — while listening, a panel that can't be missed: a
            big pulsing mic, the voice language (switchable right here)
            and Stop, in the place the preview takes. */}
        {voicePanelOpen && (
          <div className={`listening-panel ${voicePaused ? 'paused' : ''}`}>
            <ListeningIndicator key={listenKey} paused={voicePaused} />
            {heardSoFar && !voicePaused && <p className="listening-heard">{heardSoFar}</p>}
            {voicePaused && voiceMenu}
            <div className="listening-actions">
              <button
                type="button"
                className={`chip ${voicePaused ? 'picked' : ''}`}
                lang={voiceTag}
                onClick={toggleVoicePause}
                aria-label={t('entry.voiceLanguage', { language: voiceLabel })}
                aria-expanded={voicePaused}
              >
                {voiceLabel} ▾
              </button>
              {/* Same as the mic toggle: cancels, nothing heard is kept. */}
              <button type="button" className="listening-cancel" onClick={toggleVoice}>
                {t('common.cancel')}
              </button>
              {/* Finish now rather than wait out the 2s pause; what was
                  heard comes through as the preview. */}
              {listening && (
                <button type="button" className="listening-done" onClick={() => recognitionRef.current?.stop()}>
                  {t('common.done')}
                </button>
              )}
            </div>
          </div>
        )}

        {voiceDeaf && !voicePanelOpen && (
          <div className="voice-deaf" role="status">
            <span>{t('voice.noAudio')}</span>
            {/* On iPhone this opens the App Store app, whose Flowtab
                uses Apple's own recognizer and isn't affected (D339). */}
            <a className="chip picked" href={APP_STORE_URL} target="_blank" rel="noopener noreferrer" onClick={() => setVoiceDeaf(false)}>
              {t('voice.getIphoneApp')}
            </a>
            <button type="button" className="chip ghost" onClick={() => setVoiceDeaf(false)}>
              {t('common.ok')}
            </button>
          </div>
        )}

        {preview && !voicePanelOpen && (
          <div className="parse-preview">
            <p className="parse-label">{t('entry.understood')}</p>
            <div className="parse-fields">
              {/* The currency and account were often only defaulted or
                  guessed, so both can be changed right here before saving. */}
              <div className="parse-field">
                <span className="k">{t('entry.amount')}</span>
                <AccountCurrencyPicker
                  accountId={preview.accountId}
                  currency={preview.currency}
                  showAccount={false}
                  onChange={(_, currency) => setPreview({ ...preview, currency, currencyParsed: true, currencyGuessed: false })}
                />
                <span className="v">{formatAmount(preview.amountCents, preview.currency)}</span>
                {preview.currencyGuessed ? (
                  <span className="defaulted">{t('entry.dollarGuess')}</span>
                ) : (
                  !preview.currencyParsed && <span className="defaulted">{t('entry.defaultCurrency')}</span>
                )}
              </div>
              {preview.kind === 'transfer' && (
                <TransferPreviewSides preview={preview} onChange={setPreview} />
              )}
              {preview.kind === 'transaction' && (
              <div className="parse-field">
                <span className="k">{t('entry.category')}</span>
                {preview.categoryId ? (
                  <span className="v">
                    {(() => {
                      const category = store.categories.find((c) => c.id === preview.categoryId);
                      return category ? categoryLabel(category) : '';
                    })()}
                  </span>
                ) : (
                  <span className="v v-warn">{t('entry.uncategorizedToInbox')}</span>
                )}
              </div>
              )}
              <div className="parse-field">
                <span className="k">{t('entry.when')}</span>
                <span className="v">{formatRelativeDate(preview.occurredAt)}</span>
                {!preview.dateParsed && <span className="defaulted">{t('entry.default')}</span>}
              </div>
              {preview.kind === 'transaction' && (
              <div className="parse-field">
                <span className="k">{t('entry.account')}</span>
                <AccountCurrencyPicker
                  accountId={preview.accountId}
                  currency={preview.currency}
                  showCurrency={false}
                  onChange={(accountId, accountCurrency) =>
                    // A currency that was said or picked stays; a defaulted
                    // one follows the new account.
                    setPreview({
                      ...preview,
                      accountId,
                      accountParsed: true,
                      currency: preview.currencyParsed || preview.currencyGuessed ? preview.currency : accountCurrency,
                    })
                  }
                />
                {!preview.accountParsed && <span className="defaulted">{t('entry.default')}</span>}
              </div>
              )}
              {preview.kind === 'transaction' && preview.merchant && (
                <div className="parse-field">
                  <span className="k">{t('entry.merchant')}</span>
                  <span className="v">{preview.merchant}</span>
                  {preview.merchantGuessed && <span className="defaulted">{t('entry.guessed')}</span>}
                </div>
              )}
            </div>
            <div className="parse-actions">
              <button type="button" className="chip ghost" onClick={() => setPreview(null)}>
                {t('common.edit')}
              </button>
              <button type="button" className="parse-confirm" onClick={confirmPreview}>
                <svg width="13" height="10" viewBox="0 0 13 10" fill="none" aria-hidden="true">
                  <path d="M1 5L4.5 8.5L12 1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {t('common.save')}
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

// The listening panel's mic, with a ring that empties over the session
// timeout (speechInput.ts) and the seconds left, so a session that hears
// nothing visibly runs out instead of just stopping.
// Paused (the language menu is open), both hold still; a picked
// language starts a new session, and a fresh countdown with it.
function ListeningIndicator({ paused }: { paused: boolean }) {
  const { t, i18n } = useTranslation();
  const total = SESSION_TIMEOUT_MS / 1000;
  const [left, setLeft] = useState(total);
  const elapsedRef = useRef(0);
  useEffect(() => {
    if (paused) return;
    const resumedAt = Date.now() - elapsedRef.current;
    const id = setInterval(() => {
      elapsedRef.current = Date.now() - resumedAt;
      setLeft(Math.max(0, Math.ceil(total - elapsedRef.current / 1000)));
    }, 250);
    return () => clearInterval(id);
  }, [paused, total]);
  const seconds = new Intl.NumberFormat(i18n.language, { style: 'unit', unit: 'second', unitDisplay: 'short' });
  return (
    <>
      <div className="listening-mic-wrap" aria-hidden="true">
        <div className="listening-mic">
          <MicIcon size={30} />
        </div>
        <svg className="listening-timer-ring" viewBox="0 0 100 100">
          <circle className="track" cx="50" cy="50" r="48" />
          <circle className="progress" cx="50" cy="50" r="48" pathLength={100} style={{ animationDuration: `${SESSION_TIMEOUT_MS}ms` }} />
        </svg>
      </div>
      <p className="listening-title">{paused ? t('entry.listeningPaused') : t('entry.listeningNow')}</p>
      <p className="listening-countdown" aria-hidden="true">{seconds.format(left)}</p>
    </>
  );
}

function MicIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none">
      <rect x="5" y="1" width="4" height="7" rx="2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M2.5 6.5C2.5 9 4.5 11 7 11C9.5 11 11.5 9 11.5 6.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M7 11V13" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

// docs/82 phase 3 — From and To in place of Category and Account. Picking
// the other side's account swaps the two, so they never end up the same
// (the transfers table refuses that). A side that wasn't said is marked
// as defaulted, like an unsaid account.
function TransferPreviewSides({ preview, onChange }: { preview: Preview; onChange: (p: Preview) => void }) {
  const { t } = useTranslation();
  const pick = (side: 'from' | 'to', accountId: string) => {
    const other = side === 'from' ? preview.toAccountId : preview.fromAccountId;
    if (accountId === other) {
      onChange({
        ...preview,
        fromAccountId: preview.toAccountId,
        toAccountId: preview.fromAccountId,
        accountId: preview.toAccountId,
        fromParsed: true,
        toParsed: true,
        fromGuessed: false,
        toGuessed: false,
      });
      return;
    }
    onChange(
      side === 'from'
        ? { ...preview, fromAccountId: accountId, accountId, fromParsed: true, fromGuessed: false }
        : { ...preview, toAccountId: accountId, toParsed: true, toGuessed: false },
    );
  };
  return (
    <>
      <div className="parse-field">
        <span className="k">{t('filter.type')}</span>
        <span className="v">
          <span className="transfer-mark" aria-hidden="true">⇄ </span>
          {t('recordKind.transfer')}
        </span>
      </div>
      <div className="parse-field">
        <span className="k">{t('transfer.from')}</span>
        <AccountCurrencyPicker accountId={preview.fromAccountId} currency={preview.currency} showCurrency={false} onChange={(id) => pick('from', id)} />
        <SideBadge parsed={preview.fromParsed} guessed={preview.fromGuessed} />
      </div>
      <div className="parse-field">
        <span className="k">{t('transfer.to')}</span>
        <AccountCurrencyPicker accountId={preview.toAccountId} currency={preview.currency} showCurrency={false} onChange={(id) => pick('to', id)} />
        <SideBadge parsed={preview.toParsed} guessed={preview.toGuessed} />
      </div>
    </>
  );
}

function SideBadge({ parsed, guessed }: { parsed: boolean; guessed: boolean }) {
  const { t } = useTranslation();
  if (guessed) return <span className="defaulted">{t('entry.guessed')}</span>;
  return parsed ? null : <span className="defaulted">{t('entry.default')}</span>;
}
