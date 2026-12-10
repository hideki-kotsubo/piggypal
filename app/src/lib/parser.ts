import type { Account, Category } from './types';
import { mergedMap, mergedWords, orderedPacks, type LanguagePack } from './parserVocab';

// docs/16 — Tier 1 (docs/04): a pure, on-device, closed-vocabulary rule
// parser. No React/store imports, no network. Never guesses between two
// plausible options — ambiguous fields come back null so the caller can
// degrade to the uncategorized inbox rather than write a wrong value.
//
// Merchant matching (docs/16 D150) is closed-vocabulary too: it only
// recognizes merchants the user has already used at least once (`ctx.
// merchants`), the same never-invent-an-unseen-value principle as
// category/account matching below. `guessNewMerchant` (docs/16 D151) is
// the one deliberate exception to "never guess": a narrow, pattern-based
// heuristic for a brand-new merchant never seen before ("at <Capitalized
// or domain-like token>"), surfaced with `merchantGuessed: true` so the
// caller can mark it as a guess rather than silently writing it — the
// same preview-then-confirm gate every other field already goes through
// (docs/22) is what makes this safe to attempt at all. True open-
// vocabulary extraction beyond this narrow shape is still Tier 2/AI
// territory, per docs/15 D77.
//
// Deliberately out of scope: the docs/04 learning loop (this module only
// reads category_keywords, never writes corrections back to it).
//
// Every recognized field also records the text span it matched (see
// `Span` below), so the entry point can compute `unrecognized`: whatever
// of the original utterance wasn't claimed by any structured field
// (docs/16 D150) — e.g. "coffee with Sarah 5" recognizes the amount and
// category, and leaves "with Sarah" as unrecognized leftover for the
// caller to keep as a note instead of silently discarding it.
//
// docs/73 D270: vocabulary lives in per-language packs (parserVocab.ts),
// all active for every utterance; `ctx.language` (the voice language for
// speech, the UI language for typed text) decides which pack wins when
// two languages read the same word differently.

export interface ParserContext {
  categories: Category[];
  keywords: { categoryId: string; keyword: string }[];
  accounts: Account[];
  merchants: string[];
  now: Date;
  // BCP 47 tag of the language the utterance is most likely in.
  language?: string;
  // True when the text came from speech-to-text rather than the keyboard.
  fromSpeech?: boolean;
  // Extra names for a category or account — the caller passes starter
  // names in every language (starterLabels.ts, docs/73 D266/D267), so
  // "épicerie" finds the starter Groceries category even though its
  // stored name is English.
  categoryAliases?: { categoryId: string; alias: string }[];
  accountAliases?: { accountId: string; alias: string }[];
}

export interface ParseResult {
  // docs/82 phase 3 — 'transfer' when the utterance moves money between
  // two of the user's own accounts. Then fromAccountId/toAccountId carry
  // the sides (null = not said, the caller defaults it) and accountId,
  // categoryId, direction and merchant are unused.
  kind: 'transaction' | 'transfer';
  fromAccountId: string | null;
  toAccountId: string | null;
  // A side named by a word several accounts start with ("from Scotia" with
  // Scotiabank - Savings and Scotiabank - Visa): the id is null and these
  // are the accounts it could be, for the caller to offer. Empty otherwise.
  fromCandidates: string[];
  toCandidates: string[];
  amountCents: number | null; // null = no amount found at all
  direction: 'expense' | 'income';
  currency: string | null; // null = caller applies its own default
  occurredAt: string | null; // null = caller uses now
  categoryId: string | null; // null = ambiguous/no match -> inbox
  accountId: string | null; // null = caller falls back to last-used
  merchant: string | null; // a confirmed match, or a guess — see merchantGuessed
  merchantGuessed: boolean; // true = guessNewMerchant's heuristic, not a confirmed ctx.merchants match
  // docs/73 D272: "dollars" or a bare "$" with no country — some dollar
  // currency, which one is the caller's to resolve. Only true when
  // `currency` is null.
  dollarFamily: boolean;
  unrecognized: string | null; // null = the whole utterance was recognized
}

// [start, end) character offsets into the original utterance (and,
// equally, into its lowercased form — toLowerCase() doesn't change string
// length for the Latin/Portuguese text this parser targets, so offsets
// computed against either string line up with both).
type Span = [number, number];

const WORD = '[a-zà-ÿ]+';

// Whole-word search, accent-aware (JS's \b treats "é" as a non-word
// character, so "café\b" never matches). Returns the match index or -1.
// A phrase in a CJK script is a plain substring search (docs/76):
// Japanese and Chinese have no spaces to bound a word.
const CJK_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function findWord(textLower: string, phrase: string): number {
  if (CJK_SCRIPT.test(phrase)) return textLower.indexOf(phrase);
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').exec(textLower);
  return match ? match.index : -1;
}

// ---- amount ----

// A bare currency symbol right before the digits ("$10.61") is cosmetic
// noise once the amount's extracted — stripped from the leftover too, but
// never used to set `currency`: a bare "$" stays genuinely ambiguous
// between USD/CAD (docs/10) — only an explicit marker like "R$"/"US$"
// does that, via extractCurrency.
const BARE_CURRENCY_SYMBOLS = ['$', '¥', '€', '£', '₩'];

// Bare integer "45" -> 4500 cents, matching docs/04's tool-schema
// description verbatim ("'45' means 4500. '12,50' means 1250.").
//
// Runs after date/time resolution (docs/16 D151) and skips any digit
// sequence already claimed by one of their spans — otherwise a day-first
// absolute date ("16 de agosto de 2026, 45 no mercado") or a clock time
// ("at 5:25pm I spent 45") would have its own digits mistaken for the
// amount, since both are digit sequences too and, in these phrasings,
// come before the real amount in the text.
//
// Thousands separators (docs/76): "1,500" and "1.500" are 1500, not 1.50
// — groups of exactly three digits after a separator are thousands, and
// only a final one- or two-digit group is cents ("1.500,50", "1,500.50").
function extractDigitAmount(text: string, spans: Span[]): number | null {
  const regex = /\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (spans.some(([s, e]) => start < e && end > s)) continue;
    const symbolStart = start > 0 && BARE_CURRENCY_SYMBOLS.includes(text[start - 1]) ? start - 1 : start;
    spans.push([symbolStart, end]);
    let raw = match[0];
    const grouped = /^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?$/.exec(raw);
    if (grouped) {
      const cents = /[.,](\d{1,2})$/.exec(raw);
      const whole = (cents ? raw.slice(0, -cents[0].length) : raw).replace(/[.,]/g, '');
      raw = cents ? `${whole}.${cents[1]}` : whole;
    }
    const sepIndex = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','));
    if (sepIndex === -1) return Number(raw) * 100;
    const intPart = raw.slice(0, sepIndex) || '0';
    const decPart = raw.slice(sepIndex + 1).padEnd(2, '0');
    return Number(intPart) * 100 + Number(decPart);
  }
  return null;
}

// ---- CJK amounts (docs/76): 3万円, 1万5千円, 千五百円, 1.5万円, 1,500円.
// A run of digits/numerals counts as an amount when a counter like 円
// follows it, or when it mixes digits with a unit (3万), so words that
// merely contain a numeral (一緒, 十分) are left alone.

function parseCjkNumber(
  run: string,
  digits: Record<string, number>,
  small: Record<string, number>,
  large: Record<string, number>,
): number | null {
  let total = 0;
  let section = 0;
  let current: number | null = null;
  let literal = '';
  let prevDigit = false;
  // For the spoken shortening (step 3b): one digit right after a unit of
  // a hundred or more stands for the next unit down — 一百五 = 150,
  // 一万五 = 15,000, 1万5 = 15,000. 十五 stays 15 (十 is below a hundred).
  let lastUnit = 0;
  let digitsSinceUnit = 0;
  const flush = () => {
    if (literal) {
      const n = Number(literal.replace(/,/g, ''));
      current = Number.isFinite(n) ? n : null;
      literal = '';
    }
  };
  for (const ch of run) {
    if (/[0-9.,]/.test(ch)) {
      literal += ch;
      if (/[0-9]/.test(ch)) digitsSinceUnit++;
      prevDigit = false;
      continue;
    }
    flush();
    if (ch in digits) {
      // 二〇二六-style runs read positionally.
      current = prevDigit && current !== null ? current * 10 + digits[ch] : digits[ch];
      prevDigit = true;
      digitsSinceUnit++;
    } else if (ch in small) {
      section += (current ?? 1) * small[ch];
      current = null;
      prevDigit = false;
      lastUnit = small[ch];
      digitsSinceUnit = 0;
    } else if (ch in large) {
      total += (section + (current ?? 0) || 1) * large[ch];
      section = 0;
      current = null;
      prevDigit = false;
      lastUnit = large[ch];
      digitsSinceUnit = 0;
    } else {
      return null;
    }
  }
  flush();
  if (current !== null && lastUnit >= 100 && digitsSinceUnit === 1) current *= lastUnit / 10;
  return total + section + (current ?? 0);
}

function extractCjkAmount(text: string, spans: Span[], language: string | undefined): number | null {
  const withNumerals = orderedPacks(language).filter(({ pack }) => pack.numerals);
  if (withNumerals.length === 0) return null;
  const digits: Record<string, number> = {};
  const small: Record<string, number> = {};
  const large: Record<string, number> = {};
  const minor: Record<string, number> = {};
  for (const { pack } of withNumerals) {
    for (const [k, v] of Object.entries(pack.numerals!.digits)) if (!(k in digits)) digits[k] = v;
    for (const [k, v] of Object.entries(pack.numerals!.small)) if (!(k in small)) small[k] = v;
    for (const [k, v] of Object.entries(pack.numerals!.large)) if (!(k in large)) large[k] = v;
    for (const [k, v] of Object.entries(pack.minorCounters ?? {})) if (!(k in minor)) minor[k] = v;
  }
  const counters = mergedWords(language, (p) => p.amountCounters ?? []);
  const moneyAfter = mergedWords(language, (p) => p.moneyAfterCounter ?? []);
  // Counters that take tenths after them (3块5): only those of a pack
  // with minor counters, so 円 or 원 never do.
  const tenthsCounters = new Set(
    withNumerals.filter(({ pack }) => pack.minorCounters).flatMap(({ pack }) => pack.amountCounters ?? []),
  );
  const chars = Object.keys({ ...digits, ...small, ...large }).join('');
  const units = Object.keys({ ...small, ...large }).join('');
  const digitChars = `0-9${Object.keys(digits).join('')}`;
  const minorChars = Object.keys(minor).join('');
  // Korean spaces amounts after a unit ("5万 2천 원"), so a space right
  // after a unit and before another numeral stays inside the run.
  const run = new RegExp(`[0-9${chars}](?:[0-9.,${chars}]|(?<=[${units}])\\s(?=[0-9${chars}]))*`, 'g');
  let match: RegExpExecArray | null;
  while ((match = run.exec(text)) !== null) {
    const raw = match[0].replace(/[.,]+$/, '');
    const start = match.index;
    const end = start + raw.length;
    if (spans.some(([s, e]) => start < e && end > s)) continue;
    // The counter may follow a space: "5만 원".
    const gap = /^\s?/.exec(text.slice(end))![0].length;
    const counter = counters.find((c) => text.startsWith(c, end + gap));
    const minorUnit = minorChars ? Object.keys(minor).find((m) => text.startsWith(m, end)) : undefined;
    const hasUnit = [...raw].some((ch) => ch in small || ch in large);
    const hasArabic = /[0-9]/.test(raw);
    let claimEnd = counter ? end + gap + counter.length : minorUnit ? end + minorUnit.length : end;
    let money: string | undefined;
    if (!hasUnit && !hasArabic) {
      // A run of native digits alone is too often part of a word (Korean
      // 사원 "employee", Chinese 一块蛋糕 "a piece of cake"): it counts only
      // when money is spelled out after the counter (两块钱).
      money = counter ? moneyAfter.find((m) => text.startsWith(m, claimEnd)) : undefined;
      if (!money) continue;
      claimEnd += money.length;
    } else if (!counter && !minorUnit && !(hasUnit && hasArabic)) {
      continue;
    }
    const value = parseCjkNumber(raw.replace(/\s/g, ''), digits, small, large);
    if (value === null || value <= 0) continue;
    // 5毛: tenths on their own.
    if (!counter && minorUnit) {
      spans.push([start, claimEnd]);
      return Math.round(value * minor[minorUnit] * 100);
    }
    // 3块5 / 3块5毛: one digit right after the counter is tenths.
    // Only languages with minor counters (Chinese) read it that way. A
    // native digit must end there or take 毛 (3块五), so 30元零食 and
    // 30元一杯 keep their words.
    let tenths = 0;
    if (counter && !money && minorChars && tenthsCounters.has(counter)) {
      const after = new RegExp(`^([${digitChars}])([${minorChars}])?(?![0-9${chars}])`, 'u').exec(text.slice(claimEnd));
      const nativeInWord = after && !/[0-9]/.test(after[1]) && !after[2] && /^[\p{L}\p{N}]/u.test(text.slice(claimEnd + 1));
      if (after && !nativeInWord) {
        tenths = (/[0-9]/.test(after[1]) ? Number(after[1]) : digits[after[1]]) / 10;
        claimEnd += after[0].length;
      }
    }
    spans.push([start, claimEnd]);
    return Math.round((value + tenths) * 100);
  }
  return null;
}

// Fallback for when speech-to-text or typed input spells numbers out
// ("quarenta e cinco", "forty five", "treinta y cinco", "soixante-dix")
// instead of using digits — whole amounts only, no cents from word form.
// Units, teens and tens from every language pack, "<tens> and <units>"
// compounds, plus French's dix-sept, soixante-dix and quatre-vingt(-dix).

interface WordNumber {
  value: number;
  start: number;
  end: number;
  isArticle: boolean;
}

function readWordNumber(
  tokens: RegExpMatchArray[],
  i: number,
  numbers: Record<string, number>,
  joiners: string[],
  articles: string[],
): WordNumber | null {
  const at = (k: number) => tokens[k]?.[0];
  const num = (k: number) => {
    const w = at(k);
    return w !== undefined && w in numbers ? numbers[w] : undefined;
  };
  let value = num(i);
  if (value === undefined) return null;
  const start = tokens[i].index!;
  let last = i;

  // quatre-vingt(s) = 80
  if (at(i) === 'quatre' && (at(i + 1) === 'vingt' || at(i + 1) === 'vingts')) {
    value = 80;
    last = i + 1;
  }
  // French teens past 16: dix-sept/huit/neuf
  const teen = (k: number): [number, number] | null => {
    if (num(k) === 10 && at(k) === 'dix') {
      const unit = num(k + 1);
      if (unit !== undefined && unit >= 7 && unit <= 9) return [10 + unit, k + 1];
    }
    const v = num(k);
    return v !== undefined && v < 20 ? [v, k] : null;
  };
  if (value === 10 && at(i) === 'dix') {
    const t = teen(i);
    if (t) [value, last] = t;
  }
  // Tens followed by a unit (or, after soixante/quatre-vingt, a teen).
  if (value >= 20 && value % 10 === 0 && value < 100) {
    let j = last + 1;
    if (joiners.includes(at(j) ?? '')) j++;
    const allowsTeen = value === 60 || value === 80;
    const t = teen(j);
    if (t && (t[0] < 10 || allowsTeen) && t[0] > 0) {
      value += t[0];
      last = t[1];
    }
  }
  const lastToken = tokens[last];
  return {
    value,
    start,
    end: lastToken.index! + lastToken[0].length,
    isArticle: last === i && articles.includes(at(i)!),
  };
}

function extractWordAmount(tokens: RegExpMatchArray[], spans: Span[], language: string | undefined): number | null {
  const numbers = mergedMap(language, (p) => p.numbers);
  const joiners = mergedWords(language, (p) => p.numberJoiners);
  const articles = mergedWords(language, (p) => p.articles);
  const found: WordNumber[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const n = readWordNumber(tokens, i, numbers, joiners, articles);
    if (!n) continue;
    found.push(n);
    while (i + 1 < tokens.length && tokens[i + 1].index! < n.end) i++;
  }
  // "um café cinco reais" — the "one" is an article, not the amount,
  // whenever some other number word is there to be the amount.
  const pick = found.find((n) => !n.isArticle) ?? found[0];
  if (!pick) return null;
  spans.push([pick.start, pick.end]);
  return pick.value;
}

// ---- currency (explicit markers only — never inferred from amount size
// or vocabulary, per docs/04) ----

// Country-qualified dollars come first, so "dólares canadenses" is CAD
// before the bare "dólares" rule (Portuguese and Latin American Spanish
// usage: plain "dólares" means US dollars) can claim it.
const CURRENCY_MARKERS: [RegExp, string][] = [
  [/\b(?:canadian dollars?|dollars? canadiens?|d[óo]lar(?:es)? canadenses?|d[óo]lar(?:es)? canadienses?)(?![\p{L}])/iu, 'CAD'],
  [/\b(?:american dollars?|u\.?s\.? dollars?|dollars? am[ée]ricains?|dollars? us|d[óo]lar(?:es)? americanos?|d[óo]lar(?:es)? estadunidenses?|d[óo]lar(?:es)? estadounidenses?)(?![\p{L}])/iu, 'USD'],
  // docs/76 — Chinese, both scripts. These contain 元 (美元, 日元, 港元),
  // so they come before the bare-元 rule in extractCurrency.
  [/(?:人民币|人民幣|rmb)/i, 'CNY'], [/(?:美元|美金)/, 'USD'], [/(?:加拿大元|加元|加币|加幣)/, 'CAD'],
  [/(?:日元|日圆|日圓|日币|日幣)/, 'JPY'], [/(?:欧元|歐元)/, 'EUR'], [/(?:港币|港幣|港元|hk\$)/i, 'HKD'],
  [/(?:新台币|新台幣|台币|台幣|nt\$)/i, 'TWD'], [/(?:韩元|韓元)/, 'KRW'],
  // docs/76 — Japanese.
  [/(?:カナダドル|加ドル)/, 'CAD'], [/(?:米ドル|アメリカドル|usドル)/i, 'USD'],
  // Korean. 원 and 엔 only right after a number: 원 also ends ordinary
  // words (병원 "hospital", 회원 "member").
  [/캐나다\s?달러/, 'CAD'], [/(?:미국\s?달러|미화)/, 'USD'], [/₩/, 'KRW'],
  [/(?<=[0-9십백천만억]\s?)원/, 'KRW'], [/(?<=[0-9십백천만억]\s?)엔/, 'JPY'], [/유로/, 'EUR'], [/헤알/, 'BRL'],
  [/円/, 'JPY'], [/ユーロ/, 'EUR'], [/レアル/, 'BRL'],
  [/r\$/i, 'BRL'], [/\breais?\b/i, 'BRL'], [/\breal\b/i, 'BRL'],
  [/¥/, 'JPY'], [/\bienes?\b/i, 'JPY'], [/\byen(?:es|s)?\b/i, 'JPY'],
  [/€/, 'EUR'], [/\beuros?\b/i, 'EUR'],
  [/us\$/i, 'USD'], [/\busd\b/i, 'USD'], [/\bdólares?\b/i, 'USD'], [/\bdolares?\b/i, 'USD'],
  [/\bcad\b/i, 'CAD'], [/c\$/i, 'CAD'],
];

// docs/73 D272: "dollars"/"bucks" with no country — a dollar, but which
// one depends on the person (CAD in Vancouver, USD on a trip), so the
// caller picks.
const DOLLAR_WORDS = /\b(?:dollars?|bucks?)\b|ドル|달러/i;

function extractCurrency(text: string, spans: Span[], ctx: ParserContext): { currency: string | null; dollarFamily: boolean } {
  const first = orderedPacks(ctx.language)[0].pack;
  for (const [re, code] of CURRENCY_MARKERS) {
    const match = re.exec(text);
    if (match) {
      spans.push([match.index, match.index + match[0].length]);
      // "¥" is yuan when Chinese is the input language (docs/76 step 3b).
      const currency = match[0] === '¥' && first.yenSign ? first.yenSign : code;
      return { currency, dollarFamily: false };
    }
  }
  // A bare 元/块 right after a number: the local yuan for the script —
  // CNY in Simplified, TWD in Traditional (Taiwan, its default region).
  const yuanPack = orderedPacks(ctx.language).find(({ pack }) => pack.localYuan)?.pack;
  if (yuanPack?.localYuan && yuanPack.numerals) {
    const numerals = Object.keys({ ...yuanPack.numerals.digits, ...yuanPack.numerals.small, ...yuanPack.numerals.large }).join('');
    const yuan = new RegExp(`(?<=[0-9${numerals}]\\s?)(?:${(yuanPack.amountCounters ?? []).join('|')})`).exec(text);
    if (yuan) {
      spans.push([yuan.index, yuan.index + yuan[0].length]);
      const traditional = /-(hant|tw|hk|mo)\b/i.test(ctx.language ?? '') && !/-hans\b/i.test(ctx.language ?? '');
      return { currency: traditional ? yuanPack.localYuan.Hant : yuanPack.localYuan.Hans, dollarFamily: false };
    }
  }
  const word = DOLLAR_WORDS.exec(text);
  if (word) {
    spans.push([word.index, word.index + word[0].length]);
    return { currency: null, dollarFamily: true };
  }
  // No explicit marker matched, so any "$" left is bare; what it means
  // depends on the input language (parserVocab.ts's dollarSign).
  const dollar = text.indexOf('$');
  if (dollar === -1) return { currency: null, dollarFamily: false };
  const sign = orderedPacks(ctx.language)[0].pack.dollarSign;
  const meaning = ctx.fromSpeech ? sign.speech : sign.typed;
  if (meaning === 'none') return { currency: null, dollarFamily: false };
  spans.push([dollar, dollar + 1]);
  return meaning === 'USD' ? { currency: 'USD', dollarFamily: false } : { currency: null, dollarFamily: true };
}

// ---- relative date (closed set only — defaults to `now` in the caller
// when this returns null) ----

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
function toOccurredAt(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function shiftDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() - days);
  return d;
}
function lastWeekday(now: Date, targetDow: number): Date {
  let daysBack = (now.getDay() - targetDow + 7) % 7;
  if (daysBack === 0) daysBack = 7; // "last <today's own weekday>" means a week ago, not today
  return shiftDays(now, daysBack);
}

// Relative-keyword and absolute (month-name) dates both resolve to a Date
// still carrying `now`'s time-of-day (matching the pre-existing "yesterday
// means yesterday, whatever time you're entering it" behavior) — a
// separate `resolveTimeOfDay` pass then overrides hours/minutes if the
// utterance also named a clock time, so "August 16th at 5:25pm" and
// "August 16th" (no time given) both resolve sensibly from the same base.
// The given weekday in the previous calendar week, weeks starting on
// Monday: on Friday 16 Oct, 先週の月曜 is 5 Oct (not the 12th).
function previousWeekWeekday(now: Date, targetDow: number): Date {
  const sinceMonday = (now.getDay() + 6) % 7;
  return shiftDays(now, sinceMonday + 7 - ((targetDow + 6) % 7));
}

function firstWordMatch(textLower: string, words: string[]): [number, number] | null {
  let best: [number, number] | null = null;
  for (const w of words) {
    const idx = findWord(textLower, w);
    if (idx !== -1 && (!best || idx < best[0])) best = [idx, idx + w.length];
  }
  return best;
}

function resolveRelativeOrAbsoluteDate(textLower: string, now: Date, spans: Span[], language: string | undefined): Date | null {
  const today = firstWordMatch(textLower, mergedWords(language, (p) => p.today));
  if (today) {
    spans.push(today);
    return new Date(now);
  }
  // Before "yesterday": "antes de ayer" / "avant-hier" contain it.
  const dayBefore = firstWordMatch(textLower, mergedWords(language, (p) => p.dayBeforeYesterday));
  if (dayBefore) {
    spans.push(dayBefore);
    return shiftDays(now, 2);
  }
  const yesterday = firstWordMatch(textLower, mergedWords(language, (p) => p.yesterday));
  if (yesterday) {
    spans.push(yesterday);
    return shiftDays(now, 1);
  }

  const weekdays = mergedMap(language, (p) => p.weekdays);
  // "<weekday> of last week" (先週の月曜) before the plain weekday, which
  // it contains.
  for (const { pack } of orderedPacks(language)) {
    for (const source of pack.previousWeekWeekday ?? []) {
      const match = textLower.match(new RegExp(source));
      if (match && match[1] in weekdays) {
        spans.push([match.index!, match.index! + match[0].length]);
        return previousWeekWeekday(now, weekdays[match[1]]);
      }
    }
  }
  for (const { pack } of orderedPacks(language)) {
    for (const source of pack.lastWeekday) {
      const match = textLower.match(new RegExp(source));
      if (match && match[1] in weekdays) {
        spans.push([match.index!, match.index! + match[0].length]);
        return lastWeekday(now, weekdays[match[1]]);
      }
    }
  }

  return resolveAbsoluteDate(textLower, now, spans, language);
}

// ---- absolute date (docs/16 D151): "<Month> <day>[, <year>]" (English),
// "<day> de <Month>[ de <year>]" (Portuguese, Spanish) or
// "<day>[er] <Month>[ <year>]" (French). Year defaults to `now`'s — closed
// set of month names per language pack, not open-ended date parsing. The
// English and "de" shapes accept every non-French month name (as before
// docs/73, when English and Portuguese names shared one list); the French
// shape only French names, so "uber 12 jan" stays an amount.
function monthPattern(names: string[]): string {
  return [...names].sort((a, b) => b.length - a.length).join('|');
}

function resolveAbsoluteDate(textLower: string, now: Date, spans: Span[], language: string | undefined): Date | null {
  const months = mergedMap(language, (p) => p.months);
  const styled = (style: LanguagePack['dateStyle']) =>
    monthPattern(
      orderedPacks(language)
        .filter(({ pack }) => (style === 'dayMonth' ? pack.dateStyle === 'dayMonth' : pack.dateStyle !== 'dayMonth'))
        .flatMap(({ pack }) => Object.keys(pack.months))
        .filter((m) => m in months),
    );
  const at = (day: number, monthName: string, yearText: string | undefined) =>
    new Date(yearText ? Number(yearText) : now.getFullYear(), months[monthName], day, now.getHours(), now.getMinutes(), now.getSeconds());
  const nonFrench = styled('monthDay');
  const french = styled('dayMonth');

  // Each shape: regex, and which groups hold [day, month, year].
  // cjk (docs/76): 8月16日 / 2026年8月16日, the month as a number.
  const shapes: Record<LanguagePack['dateStyle'], [RegExp, [number, number, number]] | null> = {
    cjk: [/(?:(\d{4})[年년]\s?)?(\d{1,2})[月월]\s?(\d{1,2})[日일号號]/, [3, 2, 1]],
    monthDay: [new RegExp(`\\b(${nonFrench})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?(?:\\s+(\\d{4}))?\\b`), [2, 1, 3]],
    dayDeMonth: [new RegExp(`\\b(\\d{1,2})\\s+de\\s+(${nonFrench})(?:\\s+de\\s+(\\d{4}))?\\b`), [1, 2, 3]],
    dayMonth: french ? [new RegExp(`\\b(\\d{1,2})(?:er)?\\s+(${french})\\.?(?:\\s+(\\d{4}))?(?![\\p{L}])`, 'u'), [1, 2, 3]] : null,
  };
  // The input language's own shape first: "15 de marzo 30" is the 15th,
  // not English-style "marzo 30".
  const order = [...new Set([orderedPacks(language)[0].pack.dateStyle, 'monthDay', 'dayDeMonth', 'dayMonth', 'cjk'] as const)];
  for (const style of order) {
    const shape = shapes[style];
    if (!shape) continue;
    const [re, [d, m, y]] = shape;
    const match = re.exec(textLower);
    if (!match) continue;
    const dayOfMonth = Number(match[d]);
    if (dayOfMonth < 1 || dayOfMonth > 31) continue;
    spans.push([match.index, match.index + match[0].length]);
    if (style === 'cjk') {
      const month = Number(match[m]);
      if (month < 1 || month > 12) continue;
      const year = match[y] ? Number(match[y]) : now.getFullYear();
      return new Date(year, month - 1, dayOfMonth, now.getHours(), now.getMinutes(), now.getSeconds());
    }
    return at(dayOfMonth, match[m], match[y]);
  }
  return null;
}

// ---- time of day (docs/16 D151): "5:25pm", "5:25 PM", "17:25". A
// trailing parenthesized timezone abbreviation ("(PDT)") is recognized
// and removed from the leftover text but never applied — this app treats
// every date/time as the wall-clock value the user means, deliberately
// never doing UTC/timezone conversion (see `nowLocal()` in format.ts).
const TZ_ABBREVIATIONS = ['pst', 'pdt', 'mst', 'mdt', 'cst', 'cdt', 'est', 'edt', 'utc', 'gmt'];

function resolveTimeOfDay(textLower: string, spans: Span[]): { hours: number; minutes: number } | null {
  const match = /\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/.exec(textLower);
  if (!match) return resolveCjkTime(textLower, spans);
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  if (match[3] === 'pm' && hours < 12) hours += 12;
  if (match[3] === 'am' && hours === 12) hours = 0;
  spans.push([match.index, match.index + match[0].length]);

  const tz = new RegExp(`\\(?\\b(${TZ_ABBREVIATIONS.join('|')})\\b\\)?`).exec(textLower);
  if (tz) spans.push([tz.index, tz.index + tz[0].length]);

  return { hours, minutes };
}

// docs/76: 15時30分, 午後3時, 午後3時半. "3時間" is a duration (hours), not
// a time, so 時 followed by 間 doesn't count.
function resolveCjkTime(textLower: string, spans: Span[]): { hours: number; minutes: number } | null {
  // Korean too: 오후 3시 30분, 3시 반; 3시간 (hours) excluded the same way.
  // Chinese too (step 3b): 下午3点半, 3点20分. "3点5元" is 3.5 yuan, not
  // 3 o'clock, so 点 followed by digits and a yuan counter doesn't count.
  const match =
    /(午前|午後|오전|오후|上午|下午|早上|晚上|中午)?\s*(\d{1,2})[時시点點](?![間간])(?!\d+\s*[元块塊圆圓])(?:\s*(\d{1,2})[分분]|\s*(半|반))?/.exec(
      textLower,
    );
  if (!match) return null;
  let hours = Number(match[2]);
  const minutes = match[4] ? 30 : match[3] ? Number(match[3]) : 0;
  if (hours > 23 || minutes > 59) return null;
  if (['午後', '오후', '下午', '晚上'].includes(match[1]) && hours < 12) hours += 12;
  if (match[1] === '中午' && hours < 6) hours += 12;
  if ((match[1] === '午前' || match[1] === '오전') && hours === 12) hours = 0;
  spans.push([match.index, match.index + match[0].length]);
  return { hours, minutes };
}

function resolveDate(textLower: string, now: Date, spans: Span[], language: string | undefined): string | null {
  const base = resolveRelativeOrAbsoluteDate(textLower, now, spans, language);
  const time = resolveTimeOfDay(textLower, spans);
  if (!base && !time) return null;

  const result = base ? new Date(base) : new Date(now);
  if (time) result.setHours(time.hours, time.minutes, 0, 0);
  return toOccurredAt(result);
}

// ---- category (never-guess: exactly one distinct match, else null) ----

// Two kinds of vocabulary: the user's own (category names, saved
// keywords) keeps its original substring matching; the built-in language
// packs and starter aliases (docs/73) match whole words only, since they
// carry short words like "bus" or "resto" that must not fire inside
// longer ones.
function matchCategory(textLower: string, ctx: ParserContext, spans: Span[]): string | null {
  const vocab = new Map<string, { categoryId: string; wholeWord: boolean }>();
  for (const k of ctx.keywords) vocab.set(k.keyword.toLowerCase(), { categoryId: k.categoryId, wholeWord: false });
  for (const c of ctx.categories) {
    const key = c.name.toLowerCase();
    if (!vocab.has(key)) vocab.set(key, { categoryId: c.id, wholeWord: false });
  }
  // Same empty-string trap as matchAccount: a cleared name or keyword
  // would match every text.
  for (const key of [...vocab.keys()]) if (key.trim() === '') vocab.delete(key);
  const active = new Set(ctx.categories.filter((c) => !c.archived).map((c) => c.id));
  for (const a of ctx.categoryAliases ?? []) {
    const key = a.alias.toLowerCase();
    if (!vocab.has(key)) vocab.set(key, { categoryId: a.categoryId, wholeWord: true });
  }
  for (const { pack } of orderedPacks(ctx.language)) {
    for (const [categoryId, words] of Object.entries(pack.categoryKeywords)) {
      if (!active.has(categoryId)) continue;
      for (const w of words) if (!vocab.has(w)) vocab.set(w, { categoryId, wholeWord: true });
    }
  }
  // Text already read as the amount or date can't also be a keyword: the
  // starter keyword "99" (the ride app) used to match inside "16.99",
  // making every price ending in 99 ambiguous with Rideshare.
  const claimed = [...spans];
  const free = (idx: number, len: number) => !claimed.some(([s, e]) => idx < e && idx + len > s);
  const find = (keyword: string, wholeWord: boolean) => {
    if (wholeWord) {
      const idx = findWord(textLower, keyword);
      return idx !== -1 && free(idx, keyword.length) ? idx : -1;
    }
    for (let idx = textLower.indexOf(keyword); idx !== -1; idx = textLower.indexOf(keyword, idx + 1)) {
      if (free(idx, keyword.length)) return idx;
    }
    return -1;
  };

  const hits = new Map<string, Span[]>();
  for (const [keyword, { categoryId, wholeWord }] of vocab) {
    const idx = find(keyword, wholeWord);
    if (idx === -1) continue;
    hits.set(categoryId, [...(hits.get(categoryId) ?? []), [idx, idx + keyword.length]]);
  }
  // A keyword found only inside a longer keyword of another category
  // doesn't count (docs/76): アイス (snacks) inside アイスコーヒー (coffee).
  const inside = ([s, e]: Span, [s2, e2]: Span) => s2 <= s && e <= e2 && e2 - s2 > e - s;
  const matched = new Set<string>();
  for (const [id, own] of hits) {
    const others = [...hits].filter(([other]) => other !== id).flatMap(([, s]) => s);
    if (!own.every((span) => others.some((o) => inside(span, o)))) matched.add(id);
  }
  // A group and its own subcategory both matching ("transporte uber")
  // means the subcategory, not an ambiguity.
  for (const id of [...matched]) {
    const parentId = ctx.categories.find((c) => c.id === id)?.parentId;
    if (parentId && matched.has(parentId)) matched.delete(parentId);
  }
  if (matched.size !== 1) return null;
  const categoryId = [...matched][0];
  // Every keyword that resolved to the winning category (or its group)
  // counts as recognized text, not just the first one found — "mercado"
  // and "grocery" both appearing shouldn't leave one of them as leftover.
  const winnerParent = ctx.categories.find((c) => c.id === categoryId)?.parentId;
  for (const [keyword, { categoryId: id, wholeWord }] of vocab) {
    if (id !== categoryId && id !== winnerParent) continue;
    const idx = find(keyword, wholeWord);
    if (idx !== -1) spans.push([idx, idx + keyword.length]);
  }
  return categoryId;
}

// ---- account (exact-name match only, no fuzzy matching, per docs/04) ----

function matchAccount(textLower: string, ctx: ParserContext, spans: Span[]): string | null {
  // An empty name or institution is "contained" in every text, so an
  // account whose name was cleared in the edit form used to match every
  // entry (real report, 2026-10-16: "Cash —" picked with no "default").
  const accounts = ctx.accounts.filter((a) => a.name.trim() !== '');
  // An institution+name pair both present is an explicit disambiguation
  // ("no Visa do TD") — trust it even if the bare name alone is shared by
  // another account.
  const disambiguated = accounts.filter(
    (a) => a.institution?.trim() && textLower.includes(a.institution.toLowerCase()) && textLower.includes(a.name.toLowerCase()),
  );
  if (disambiguated.length === 1) {
    const account = disambiguated[0];
    const instIdx = textLower.indexOf(account.institution!.toLowerCase());
    if (instIdx !== -1) spans.push([instIdx, instIdx + account.institution!.length]);
    const nameIdx = textLower.indexOf(account.name.toLowerCase());
    if (nameIdx !== -1) spans.push([nameIdx, nameIdx + account.name.length]);
    return account.id;
  }
  if (disambiguated.length > 1) return null;

  // Otherwise, bare name only — ambiguous ("Visa" at two institutions,
  // doc04's own example) unless exactly one account matches. A starter
  // account's name in other languages counts too ("dinheiro" for the
  // starter Cash account, docs/73 D267), whole words only.
  const byName = accounts.filter((a) => textLower.includes(a.name.toLowerCase()));
  const byAlias = (ctx.accountAliases ?? []).filter((a) => findWord(textLower, a.alias.toLowerCase()) !== -1);
  const distinctIds = new Set([...byName.map((a) => a.id), ...byAlias.map((a) => a.accountId)]);
  if (distinctIds.size !== 1) return null;
  if (byName.length > 0) {
    const nameIdx = textLower.indexOf(byName[0].name.toLowerCase());
    if (nameIdx !== -1) spans.push([nameIdx, nameIdx + byName[0].name.length]);
    return byName[0].id;
  }
  const alias = byAlias[0].alias.toLowerCase();
  const aliasIdx = findWord(textLower, alias);
  spans.push([aliasIdx, aliasIdx + alias.length]);
  return byAlias[0].accountId;
}

// ---- merchant (docs/16 D150): closed-vocabulary against merchants the
// user has already used at least once — never invents an unseen name,
// same never-guess principle as category/account above. A brand-new
// merchant this function can't recognize gets one more chance, from
// `guessNewMerchant` below (docs/16 D151) — a narrow heuristic guess, not
// a confirmed match, kept clearly distinct via `merchantGuessed`.

function matchMerchant(textLower: string, ctx: ParserContext, spans: Span[]): string | null {
  const matched = new Set<string>();
  for (const m of ctx.merchants) {
    if (m.trim() && textLower.includes(m.toLowerCase())) matched.add(m);
  }
  if (matched.size !== 1) return null;
  const merchant = [...matched][0];
  const idx = textLower.indexOf(merchant.toLowerCase());
  if (idx !== -1) spans.push([idx, idx + merchant.length]);
  return merchant;
}

// ---- new-merchant guess (docs/16 D151) — the one deliberate exception to
// this file's never-guess rule, and only because the caller (docs/22's
// parse-preview) always shows it for confirmation before Save writes
// anything, the same gate every defaulted currency/account/date already
// goes through. Grabs a single token right after "at"/"no"/"na" (en/pt for
// "at") — only one token, not a greedy multi-word capture, since there's
// no reliable way to tell "amazon.CA Toronto Can" apart into merchant vs.
// location without real NLU; under-capturing is a safer failure mode than
// over-capturing filler into what gets suggested as a merchant name.
// Requires a proper-noun-ish signal (starts uppercase, or contains a "."
// like a domain) so it doesn't fire on ordinary lowercase words ("arrived
// at work" shouldn't suggest "work" as a merchant) — and skips a token
// that overlaps a span some other field already claimed.

interface MerchantGuess {
  merchant: string;
  // The exact "at amazon.CA"-style substring, trigger word included —
  // protected from computeUnrecognized's edge trim (below) so it reads in
  // the Note the same way it was said, alongside the structured Merchant
  // field rather than instead of it.
  leadIn: string;
}

function guessNewMerchant(text: string, spans: Span[], language: string | undefined): MerchantGuess | null {
  // "at" / "no", "na" / "en" / "chez", "au" — minus any the input language
  // reserves (Spanish "no" is "not", never "in the").
  const connectors = mergedWords(language, (p) => p.merchantConnectors).join('|');
  const match = new RegExp(`(?<![\\p{L}\\p{N}])(?:${connectors})\\s+([^\\s,]+)`, 'iu').exec(text);
  if (!match || match.index === undefined) return guessMerchantBeforeParticle(text, spans, language);
  const raw = match[1];
  const candidate = raw.replace(/[.,]+$/, '');
  if (!candidate || /^\d/.test(candidate)) return null;
  if (!/[A-Z]/.test(candidate[0]) && !candidate.includes('.')) return null;

  const start = match.index + match[0].length - raw.length;
  const end = start + candidate.length;
  // Deliberately not claiming this span (unlike every other match in this
  // file): the user wants "at <merchant>" to stay readable in the Note
  // alongside the structured Merchant field, not disappear from it —
  // still skips a token some other field already claimed, so it never
  // guesses out of already-recognized text.
  if (spans.some(([s, e]) => start < e && end > s)) return null;
  return { merchant: candidate, leadIn: text.slice(match.index, end) };
}

// ---- transfers (docs/82 T-D16 phase 3) ----

// Every place an account is named, longest name first so "Neo - Checking"
// isn't also read as "Checking". A name two accounts share is a mention
// with no account (null), unless exactly one of them has its institution
// named right next to it ("TD Visa", "Visa do TD").
interface AccountMention {
  start: number;
  end: number;
  accountId: string | null;
  candidates: string[]; // every account the words could be; one = accountId
  partial: boolean; // a word starting a name ("Neo" for "Neo - Checking"), only kept next to a side word
}

const NEAR = 24; // characters either side for an institution to count

function allWordIndexes(textLower: string, phrase: string): number[] {
  const out: number[] = [];
  if (!phrase) return out;
  if (CJK_SCRIPT.test(phrase)) {
    for (let i = textLower.indexOf(phrase); i !== -1; i = textLower.indexOf(phrase, i + 1)) out.push(i);
    return out;
  }
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Bounded by Latin letters and digits only: "Neo로", "Scotiaから" still
  // count, since the particle glued on is not part of the name.
  for (const m of textLower.matchAll(new RegExp(`(?<![\\p{Script=Latin}\\p{N}])${escaped}(?![\\p{Script=Latin}\\p{N}])`, 'gu'))) out.push(m.index!);
  return out;
}

function findAccountMentions(textLower: string, ctx: ParserContext, spans: Span[]): AccountMention[] {
  const bySpan = new Map<string, { start: number; end: number; ids: Set<string> }>();
  const add = (start: number, length: number, id: string) => {
    const key = `${start}:${length}`;
    const entry = bySpan.get(key) ?? { start, end: start + length, ids: new Set<string>() };
    entry.ids.add(id);
    bySpan.set(key, entry);
  };
  for (const a of ctx.accounts) {
    const name = a.name.trim().toLowerCase();
    if (!name) continue;
    for (const i of allWordIndexes(textLower, name)) add(i, name.length, a.id);
  }
  for (const al of ctx.accountAliases ?? []) {
    const alias = al.alias.trim().toLowerCase();
    for (const i of allWordIndexes(textLower, alias)) add(i, alias.length, al.accountId);
  }
  const taken = (start: number, end: number) => spans.some(([s, e]) => start < e && end > s);
  const accepted: AccountMention[] = [];
  const candidates = [...bySpan.values()].sort((x, y) => y.end - y.start - (x.end - x.start) || x.start - y.start);
  for (const c of candidates) {
    if (taken(c.start, c.end) || accepted.some((m) => c.start < m.end && c.end > m.start)) continue;
    let accountId: string | null = c.ids.size === 1 ? [...c.ids][0] : null;
    if (accountId === null) {
      const window = textLower.slice(Math.max(0, c.start - NEAR), c.end + NEAR);
      const hits = ctx.accounts.filter(
        (a) => c.ids.has(a.id) && a.institution?.trim() && window.includes(a.institution.trim().toLowerCase()),
      );
      if (hits.length === 1) {
        accountId = hits[0].id;
        const inst = hits[0].institution!.trim().toLowerCase();
        const offset = Math.max(0, c.start - NEAR);
        const idx = window.indexOf(inst) + offset;
        if (!taken(idx, idx + inst.length)) spans.push([idx, idx + inst.length]);
      }
    }
    accepted.push({ start: c.start, end: c.end, accountId, candidates: accountId ? [accountId] : [...c.ids], partial: false });
  }

  // Real names are longer than what people say: "Scotia" for
  // "Scotiabank - Visa", "Neo" for "Neo - Checking". A Latin word that
  // starts any word of an account's name or institution is a partial
  // mention; matchTransfer keeps it only with a side word next to it, so
  // "card" in "card payment" never reads as "Neo - Credit Card".
  const markers = new Set(
    mergedWords(ctx.language, (p) => [...p.transferFromBefore, ...p.transferToBefore, ...p.transferTriggers, ...p.transferWeakTriggers]),
  );
  const nameWords = ctx.accounts.map((a) => ({
    id: a.id,
    words: `${a.name} ${a.institution ?? ''}`.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean),
  }));
  const tokens = [...textLower.matchAll(/[\p{Script=Latin}][\p{Script=Latin}\p{N}&'’.-]*/gu)].map((m) => {
    const word = m[0].replace(/[.'’-]+$/, '');
    return { word, start: m.index!, end: m.index! + word.length };
  });
  const free = (start: number, end: number) => !taken(start, end) && !accepted.some((x) => start < x.end && end > x.start);
  const startsAWord = (ids: string[], word: string) =>
    nameWords.filter((a) => ids.includes(a.id) && a.words.some((w) => w.startsWith(word))).map((a) => a.id);
  for (let i = 0; i < tokens.length; i++) {
    const { word, start } = tokens[i];
    let end = tokens[i].end;
    if (word.length < 2 || markers.has(word) || !free(start, end)) continue;
    let ids = startsAWord(nameWords.map((a) => a.id), word);
    if (ids.length === 0) continue;
    // The next words narrow it down: "Neo Checking", "Scotia Visa".
    while (ids.length > 1 && i + 1 < tokens.length) {
      const next = tokens[i + 1];
      if (next.word.length < 2 || markers.has(next.word) || !free(next.start, next.end)) break;
      const narrowed = startsAWord(ids, next.word);
      if (narrowed.length === 0 || narrowed.length === ids.length) break;
      ids = narrowed;
      end = next.end;
      i++;
    }
    accepted.push({ start, end, accountId: ids.length === 1 ? ids[0] : null, candidates: ids, partial: true });
  }
  return accepted.sort((x, y) => x.start - y.start);
}

// The side word right before a mention ("from", "pro", 从) or the particle
// right after it (から, 에서). All candidates checked longest first, so
// Korean 에서 (from) wins over 에 (to), Portuguese "para o" over "para".
function sideOf(textLower: string, m: AccountMention, language: string | undefined): { side: 'from' | 'to'; span: Span } | null {
  const tag = (side: 'from' | 'to') => (w: string) => ({ w, side });
  const before = [
    ...mergedWords(language, (p) => p.transferFromBefore).map(tag('from')),
    ...mergedWords(language, (p) => p.transferToBefore).map(tag('to')),
  ].sort((a, b) => b.w.length - a.w.length);
  const head = textLower.slice(0, m.start);
  for (const { w, side } of before) {
    const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = CJK_SCRIPT.test(w) ? new RegExp(`${escaped}\\s*$`, 'u') : new RegExp(`(?<![\\p{L}\\p{N}])${escaped}\\s+$`, 'u');
    const hit = re.exec(head);
    if (hit) return { side, span: [hit.index, hit.index + w.length] };
  }
  const after = [
    ...mergedWords(language, (p) => p.transferFromAfter ?? []).map(tag('from')),
    ...mergedWords(language, (p) => p.transferToAfter ?? []).map(tag('to')),
  ].sort((a, b) => b.w.length - a.w.length);
  const tail = textLower.slice(m.end);
  for (const { w, side } of after) {
    const lead = /^\s*/.exec(tail)![0].length;
    if (tail.startsWith(w, lead)) return { side, span: [m.end + lead, m.end + lead + w.length] };
  }
  return null;
}

interface TransferMatch {
  fromAccountId: string | null;
  toAccountId: string | null;
  fromCandidates: string[];
  toCandidates: string[];
}

// A transfer needs one of the strong words ("transfer", 振替, 이체), or a
// weak one ("moved", "passei") backed by two accounts or one with a side
// word. Returns null for an ordinary expense or income; spans are only
// claimed when it's a transfer.
function matchTransfer(textLower: string, ctx: ParserContext, spans: Span[]): TransferMatch | null {
  const find = (words: string[]) => {
    for (const w of [...words].sort((a, b) => b.length - a.length)) {
      const idx = findWord(textLower, w);
      if (idx !== -1) return [idx, idx + w.length] as Span;
    }
    return null;
  };
  const strong = find(mergedWords(ctx.language, (p) => p.transferTriggers));
  const weak = strong ? null : find(mergedWords(ctx.language, (p) => p.transferWeakTriggers));
  const trigger = strong ?? weak;
  if (!trigger) return null;

  const claimed: Span[] = [...spans, trigger];
  const mentions = findAccountMentions(textLower, ctx, claimed);
  // Partial mentions only count next to a side word; an account named
  // twice counts once.
  const seen = new Set<string>();
  const sided = mentions
    .map((m) => ({ m, s: sideOf(textLower, m, ctx.language) }))
    .filter((x) => !x.m.partial || x.s)
    .filter((x) => x.m.accountId === null || (!seen.has(x.m.accountId) && seen.add(x.m.accountId)));
  const resolvedCount = sided.filter((x) => x.m.accountId !== null).length;
  if (!strong && resolvedCount < 2 && !sided.some((x) => x.s)) return null;

  let from = sided.find((x) => x.s?.side === 'from');
  let to = sided.find((x) => x.s?.side === 'to' && x !== from);
  const unmarked = sided.filter((x) => !x.s);
  if (from && !to) to = unmarked.find((x) => x !== from);
  else if (to && !from) from = unmarked.find((x) => x !== to);
  else if (!from && !to && sided.length >= 2) [from, to] = sided;

  spans.push(...claimed.slice(spans.length));
  for (const x of [from, to]) {
    if (!x) continue;
    spans.push([x.m.start, x.m.end]);
    if (x.s) spans.push(x.s.span);
  }
  const many = (x: typeof from) => (x && x.m.accountId === null ? x.m.candidates : []);
  return {
    fromAccountId: from?.m.accountId ?? null,
    toAccountId: to?.m.accountId ?? null,
    fromCandidates: many(from),
    toCandidates: many(to),
  };
}

// ---- direction ----

function matchDirection(textLower: string, spans: Span[], language: string | undefined): 'expense' | 'income' {
  for (const w of mergedWords(language, (p) => p.incomeTriggers)) {
    const idx = textLower.indexOf(w);
    if (idx !== -1) {
      spans.push([idx, idx + w.length]);
      return 'income';
    }
  }
  return 'expense';
}

// ---- unrecognized leftover: the original text with every recognized
// span cut out, whitespace collapsed. Spans can arrive unsorted and
// overlapping (e.g. a category keyword and a merchant name sharing a
// word) — sorting and tracking a cursor handles both without double-
// counting or going out of order. Empty/whitespace-only leftover is null,
// same "nothing to say" convention as every other optional field here.
//
// Cutting a span out of the middle of a sentence often strands a
// connector word or stray punctuation right at the new edge — "...Can on
// August 16th, 2026 at 5:25pm." with the date/time removed leaves
// "...Can on at ." Trimmed from the outside in only (never mid-string,
// where a leftover "at"/"on" might be genuinely meaningful, e.g. as part
// of the merchant guess's own lead-in).
// `protect`, when given, is a phrase ("at amazon.CA") that must never be
// eaten by the trim even where one of its own words (typically the
// leading "at"/"no"/"na") would otherwise look like edge noise — found by
// exact word-run position, not by exempting the word everywhere, so an
// unrelated "at" elsewhere in the leftover is still trimmed normally.
function trimLeftoverEdges(s: string, protect: string | null, fillers: Set<string>): string {
  const isEdgeNoise = (w: string) => fillers.has(w.toLowerCase()) || /^[.,;:!?]+$/.test(w);
  const words = s.split(' ');
  const protectWords = protect ? protect.split(' ') : [];

  let protectStart = -1;
  for (let i = 0; protectWords.length && i + protectWords.length <= words.length; i++) {
    if (protectWords.every((w, k) => words[i + k] === w)) {
      protectStart = i;
      break;
    }
  }
  const protectEnd = protectStart === -1 ? -1 : protectStart + protectWords.length; // exclusive
  const isProtected = (i: number) => protectStart !== -1 && i >= protectStart && i < protectEnd;

  let lo = 0;
  let hi = words.length;
  while (lo < hi && isEdgeNoise(words[lo]) && !isProtected(lo)) lo++;
  while (hi > lo && isEdgeNoise(words[hi - 1]) && !isProtected(hi - 1)) hi--;
  return words.slice(lo, hi).join(' ');
}

// docs/76 — Japanese puts the place before the particle: "スタバでコーヒー".
// Katakana or Latin letters right before で are guessed as a new merchant
// (shop names are mostly written that way); kanji words before で are
// usually not shops (現金で = "with cash"). Same never-claims rule as
// above, so a word another field already read (カフェ as a category)
// is never guessed.
// Korean (step 3) works the same way with Hangul names before 에서
// (스타벅스에서); each pack names its own characters.
function guessMerchantBeforeParticle(text: string, spans: Span[], language: string | undefined): MerchantGuess | null {
  for (const { pack } of orderedPacks(language)) {
    if (!pack.merchantAfter?.length || !pack.merchantNameChars) continue;
    const re = new RegExp(`([${pack.merchantNameChars}]{2,})(?:${pack.merchantAfter.join('|')})`, 'gu');
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[1].length;
      if (/^\d+$/.test(match[1]) || spans.some(([s, e]) => start < e && end > s)) continue;
      return { merchant: match[1], leadIn: match[0] };
    }
  }
  return guessMerchantAfterPrefix(text, spans, language);
}

// Chinese (step 3b) puts the place after 在 and before the verb:
// 在全家买早餐 — the name runs from 在 to the first stop character
// (买, 吃, 花…) or text another field already read. 现在/正在/存在 aren't
// "at". The lead-in 在全家 stays in the note, like "at Costco".
function guessMerchantAfterPrefix(text: string, spans: Span[], language: string | undefined): MerchantGuess | null {
  for (const { pack } of orderedPacks(language)) {
    const rule = pack.merchantAfterPrefix;
    if (!rule) continue;
    const re = new RegExp(`(?<![现正存实現實])(?:${rule.prefix.join('|')})\\s?`, 'gu');
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const start = match.index + match[0].length;
      let end = start;
      while (end < text.length && /[\p{Script=Han}A-Za-z0-9&.'’]/u.test(text[end]) && !rule.stop.includes(text[end])) {
        if (spans.some(([s, e]) => end >= s && end < e)) break;
        end++;
      }
      const name = text.slice(start, end);
      if (name.length < 2 || /^\d+$/.test(name)) continue;
      return { merchant: name, leadIn: text.slice(match.index, end) };
    }
  }
  return null;
}

// Character-wise particle trim for text without spaces (docs/76): the
// note "スタバで" or "で" after the rest was read shouldn't keep a
// dangling particle. The merchant guess's own lead-in stays.
function trimLeftoverParticles(s: string, protect: string | null, particles: string[]): string {
  if (particles.includes(s)) return '';
  const sorted = [...particles].sort((a, b) => b.length - a.length);
  let changed = true;
  while (changed && s) {
    changed = false;
    for (const p of sorted) {
      if (s.length > p.length && s.startsWith(p) && !(protect && s.startsWith(protect))) {
        s = s.slice(p.length).trim();
        changed = true;
      }
      if (s.length > p.length && s.endsWith(p) && !(protect && s.endsWith(protect))) {
        s = s.slice(0, -p.length).trim();
        changed = true;
      }
    }
  }
  return particles.includes(s) ? '' : s;
}

function computeUnrecognized(text: string, spans: Span[], protect: string | null, language: string | undefined): string | null {
  const fillers = new Set(mergedWords(language, (p) => p.edgeFillers));
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  let leftover = '';
  let cursor = 0;
  for (const [start, end] of sorted) {
    if (start > cursor) leftover += text.slice(cursor, start);
    cursor = Math.max(cursor, end);
  }
  leftover += text.slice(cursor);
  let cleaned = trimLeftoverEdges(leftover.replace(/\s+/g, ' ').trim(), protect, fillers);
  if (CJK_SCRIPT.test(cleaned)) {
    cleaned = trimLeftoverParticles(cleaned, protect, mergedWords(language, (p) => p.edgeParticles ?? []));
  }
  return cleaned || null;
}

// ---- entry point ----

// Full-width ASCII (１５００, ＄, Ａ) and the ideographic space become their
// plain forms, one character for one, so every span still lines up with
// the text (docs/76). Japanese keyboards and some dictation produce them.
function normalizeWidth(text: string): string {
  return text
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .replace(/\uFFE5/g, '\u00A5')
    .replace(/\uFFE1/g, '\u00A3')
    // Chinese says the decimal point: 3点5元 is 3.5 yuan (docs/76 step 3b).
    .replace(/(?<=\d)[点點](?=\d+\s?[元块塊圆圓])/g, '.');
}

export function parseUtterance(rawText: string, ctx: ParserContext): ParseResult {
  const text = normalizeWidth(rawText);
  const textLower = text.toLowerCase();
  const tokens = Array.from(textLower.matchAll(new RegExp(WORD, 'g')));
  const spans: Span[] = [];

  // Date/time first (see extractDigitAmount's comment): both can contain
  // digit sequences that would otherwise be mistaken for the amount.
  const occurredAt = resolveDate(textLower, ctx.now, spans, ctx.language);

  // CJK forms first (3万円 would otherwise read as 3), then plain digits.
  const digitAmount = extractCjkAmount(text, spans, ctx.language) ?? extractDigitAmount(text, spans);
  const wordAmount = digitAmount === null ? extractWordAmount(tokens, spans, ctx.language) : null;
  const amountCents = digitAmount !== null ? digitAmount : wordAmount !== null ? wordAmount * 100 : null;

  // docs/82 phase 3 — a transfer has no category, direction, single
  // account or merchant; only its two sides, currency and the leftover
  // note.
  const transfer = matchTransfer(textLower, ctx, spans);
  if (transfer) {
    const { currency, dollarFamily } = extractCurrency(text, spans, ctx);
    return {
      kind: 'transfer',
      fromAccountId: transfer.fromAccountId,
      toAccountId: transfer.toAccountId,
      fromCandidates: transfer.fromCandidates,
      toCandidates: transfer.toCandidates,
      amountCents,
      direction: 'expense',
      currency,
      occurredAt,
      categoryId: null,
      accountId: null,
      merchant: null,
      merchantGuessed: false,
      dollarFamily,
      unrecognized: computeUnrecognized(text, spans, null, ctx.language),
    };
  }

  // Category before direction: an income word that is also a keyword
  // ("salary", 給料) would otherwise be claimed by matchDirection first,
  // and matchCategory skips claimed text.
  const categoryId = matchCategory(textLower, ctx, spans);
  const direction = matchDirection(textLower, spans, ctx.language);
  const { currency, dollarFamily } = extractCurrency(text, spans, ctx);
  const accountId = matchAccount(textLower, ctx, spans);
  const confirmedMerchant = matchMerchant(textLower, ctx, spans);
  // Only try a guess once every other field (including the date/time/tz
  // spans above) has had its say — guessNewMerchant skips any token that
  // overlaps text something else already claimed.
  const guess = confirmedMerchant === null ? guessNewMerchant(text, spans, ctx.language) : null;

  return {
    kind: 'transaction',
    fromAccountId: null,
    toAccountId: null,
    fromCandidates: [],
    toCandidates: [],
    amountCents,
    direction,
    currency,
    occurredAt,
    categoryId,
    accountId,
    merchant: confirmedMerchant ?? guess?.merchant ?? null,
    merchantGuessed: confirmedMerchant === null && guess !== null,
    dollarFamily,
    unrecognized: computeUnrecognized(text, spans, guess?.leadIn ?? null, ctx.language),
  };
}
