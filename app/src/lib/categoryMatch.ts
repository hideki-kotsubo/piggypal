// Suggesting a Flowtab category for each category name in an imported file
// (2026-12-08). Before this, only an identical name matched, so "Grocery",
// "Pet" or "Cellphone" all became new categories next to Groceries, Pets
// and Phone. On-device and rule-based, like the parser: free, offline,
// predictable. Pure — the import screen supplies the candidates.
//
// Signals, strongest first:
// - sameName: identical, ignoring case and accents, in any UI language;
// - plural: the same once plurals are folded (Grocery = Groceries);
// - sameMeaning: one of the starter's synonyms (seed.ts);
// - partOfName: one side of a combined name (Donation → Gifts & Donations,
//   Salário/Retirada → Salary);
// - sharedWord: a meaningful word in common (House Maintenance →
//   Maintenance & Repairs);
// - similar: same word root or a one-letter slip (Recreational →
//   Recreation, Stationary → Stationery);
// - fromTransactions: what the lines inside it are (cafés → Coffee);
// - sameAsOther: another name in the same file that looks like this one
//   (Foo next to Food, Gro next to Grocery).
// Strong ones (sameName … partOfName, on a category without subcategories)
// are chosen for the person; the rest are offered with their reason.

export type MatchReason =
  | 'sameName'
  | 'plural'
  | 'sameMeaning'
  | 'partOfName'
  | 'sharedWord'
  | 'similar'
  | 'fromTransactions'
  | 'sameAsOther';

export type MatchTarget = { type: 'existing'; categoryId: string } | { type: 'sameAs'; path: string };

export interface CategorySuggestion {
  target: MatchTarget;
  reason: MatchReason;
  score: number;
  auto: boolean; // chosen by default, not just offered
}

export interface MatchCandidate {
  id: string;
  kind: 'expense' | 'income';
  labels: string[]; // stored name + every language's starter label
  synonyms: string[]; // starter synonyms, empty for the person's own categories
  hasChildren: boolean;
}

export interface ImportedName {
  path: string;
  kind: 'expense' | 'income';
  count: number;
  texts: string[]; // merchant + note of its lines, for fromTransactions
}

export interface Keyword {
  categoryId: string;
  keyword: string;
}

const AUTO = 85;
const GROUP_CAP = 75; // a group with subcategories is only ever offered

// ---- normalizing ----

export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function stem(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('oes')) return `${word.slice(0, -3)}ao`; // doações → doação
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`; // groceries → grocery
  if (/(ss|sh|ch|x|z)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us')) return word.slice(0, -1);
  return word;
}

const STOP = new Set(['and', 'e', 'y', 'et', 'de', 'da', 'do', 'das', 'dos', 'del', 'la', 'le', 'les', 'of', 'the', 'for', 'en', 'para', 'pour']);

function words(s: string): string[] {
  return fold(s)
    .split(' ')
    .filter((w) => w && !STOP.has(w))
    .map(stem);
}

const key = (s: string) => words(s).join(' ');

// "Gifts & Donations" → ["gifts", "donations"]; "Salário/Retirada" → both.
function parts(s: string): string[] {
  const p = s.split(/\s*(?:&|\/|\+|,|›|\band\b|\be\b|\by\b|\bet\b)\s*/i).filter((x) => x.trim());
  return p.length > 1 ? p.map(key).filter(Boolean) : [];
}

function similarWord(a: string, b: string): boolean {
  if (a === b) return false; // an equal word is sharedWord, not similar
  const short = a.length <= b.length ? a : b;
  const long = short === a ? b : a;
  if (short.length >= 5) {
    let i = 0;
    while (i < short.length && short[i] === long[i]) i++;
    if (i >= 5 && i >= short.length * 0.7) return true;
  }
  return short.length >= 5 && long.length - short.length <= 1 && editDistanceAtMostOne(short, long);
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// ---- matching one name against the candidates ----

function scoreName(name: string, c: MatchCandidate): { score: number; reason: MatchReason } | null {
  const f = fold(name);
  const k = key(name);
  if (!k) return null;
  const nameParts = parts(name);
  const labelKeys = c.labels.map(key);
  const synonymKeys = c.synonyms.filter((s) => !s.startsWith('~')).map(key);
  const weakKeys = c.synonyms.filter((s) => s.startsWith('~')).map((s) => key(s.slice(1)));

  if (c.labels.some((l) => fold(l) === f)) return { score: 100, reason: 'sameName' };
  if (labelKeys.includes(k)) return { score: 95, reason: 'plural' };
  if (c.labels.flatMap(parts).includes(k)) return { score: 90, reason: 'partOfName' };
  if (synonymKeys.includes(k)) return { score: 90, reason: 'sameMeaning' };
  if (nameParts.some((p) => labelKeys.includes(p) || synonymKeys.includes(p))) return { score: 85, reason: 'partOfName' };
  if (weakKeys.includes(k)) return { score: 70, reason: 'sameMeaning' };

  const mine = new Set(words(name).filter((w) => w.length >= 4));
  const theirs = new Set([...c.labels, ...c.synonyms.map((s) => s.replace(/^~/, ''))].flatMap(words).filter((w) => w.length >= 4));
  if ([...mine].some((w) => theirs.has(w))) return { score: 60, reason: 'sharedWord' };
  if ([...mine].some((w) => [...theirs].some((t) => similarWord(w, t)))) return { score: 50, reason: 'similar' };
  return null;
}

function bestByName(name: string, kind: ImportedName['kind'], candidates: MatchCandidate[]): CategorySuggestion | null {
  let best: (CategorySuggestion & { leaf: boolean; len: number }) | null = null;
  for (const c of candidates) {
    if (c.kind !== kind) continue;
    const hit = scoreName(name, c);
    if (!hit) continue;
    const score = c.hasChildren && hit.score < 100 ? Math.min(hit.score, GROUP_CAP) : hit.score;
    const s = { target: { type: 'existing' as const, categoryId: c.id }, reason: hit.reason, score, auto: score >= AUTO, leaf: !c.hasChildren, len: c.labels[0]?.length ?? 0 };
    if (!best || s.score > best.score || (s.score === best.score && (s.leaf && !best.leaf || (s.leaf === best.leaf && s.len < best.len)))) best = s;
  }
  if (!best) return null;
  const { leaf: _leaf, len: _len, ...suggestion } = best;
  return suggestion;
}

// What the lines inside a category are, by the parser's keywords: at
// least 3 lines and 40% of them pointing at the same category.
function fromTransactions(texts: string[], kind: ImportedName['kind'], keywords: Keyword[], candidates: MatchCandidate[]): string | null {
  const ofKind = new Set(candidates.filter((c) => c.kind === kind).map((c) => c.id));
  const usable = keywords
    .filter((k) => ofKind.has(k.categoryId) && fold(k.keyword).length >= 3)
    .map((k) => ({ categoryId: k.categoryId, keyword: fold(k.keyword) }))
    .sort((a, b) => b.keyword.length - a.keyword.length);
  const votes = new Map<string, number>();
  for (const text of texts) {
    const t = ` ${fold(text)} `;
    const hit = usable.find((k) => t.includes(k.keyword));
    if (hit) votes.set(hit.categoryId, (votes.get(hit.categoryId) ?? 0) + 1);
  }
  let top: [string, number] | null = null;
  for (const v of votes) if (!top || v[1] > top[1]) top = v;
  return top && top[1] >= 3 && top[1] >= texts.length * 0.4 ? top[0] : null;
}

// Names in the same file that look like each other: equal once folded and
// de-pluralized, or one a 3+ letter start of the other (Gro → Grocery).
function lookAlike(a: string, b: string): boolean {
  const ka = key(a);
  const kb = key(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const fa = fold(a);
  const fb = fold(b);
  const [short, long] = fa.length <= fb.length ? [fa, fb] : [fb, fa];
  return short.length >= 3 && !short.includes(' ') && long.startsWith(short);
}

// ---- the whole file ----

export function suggestCategories(
  names: ImportedName[],
  candidates: MatchCandidate[],
  keywords: Keyword[],
  parentOf: (categoryId: string) => string | null,
): Record<string, CategorySuggestion> {
  const out: Record<string, CategorySuggestion> = {};
  const leafName = (path: string) => path.split('›').pop()!.trim();

  for (const n of names) {
    const byName = bestByName(leafName(n.path), n.kind, candidates);
    if (byName?.auto) {
      out[n.path] = byName;
      continue;
    }
    const evidence = fromTransactions(n.texts, n.kind, keywords, candidates);
    if (evidence) {
      // Inside the group the name points at, or nothing better by name.
      const named = byName?.target.type === 'existing' ? byName.target.categoryId : null;
      if (!byName || named === evidence || parentOf(evidence) === named || byName.score < 70) {
        out[n.path] = { target: { type: 'existing', categoryId: evidence }, reason: 'fromTransactions', score: 80, auto: false };
        continue;
      }
    }
    if (byName) out[n.path] = byName;
  }

  // Look-alikes in the file follow the bigger one: its existing category
  // when it has a match, else "same as" it, so they become one category.
  for (const n of names) {
    if (out[n.path]?.auto) continue;
    const partner = names
      .filter((o) => o !== n && o.kind === n.kind && o.count >= n.count && lookAlike(o.path, n.path))
      .sort((a, b) => b.count - a.count)[0];
    if (!partner) continue;
    const theirs = out[partner.path];
    out[n.path] =
      theirs?.target.type === 'existing' && theirs.auto
        ? { target: theirs.target, reason: 'sameAsOther', score: 80, auto: false }
        : { target: { type: 'sameAs', path: partner.path }, reason: 'sameAsOther', score: 80, auto: false };
  }
  return out;
}
