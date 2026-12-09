// docs/85 — a believable month of spending for the store screenshots, as
// a file in the former-app JSON format (docs/81), so it goes into the app
// through the real import screen instead of a back door. Dates are
// relative to the day it runs; a seeded random keeps every run alike.
//
// No brand names anywhere (accounts, places, notes): store review can
// object to third-party marks in screenshots (App Store 5.2.1).
import type { Language } from '../social/languages.mts';

interface DemoRecord {
  id: string;
  when: string; // UTC ISO, what the importer expects
  what: string | null;
  where: null;
  currency: string;
  amount: number;
  category: string;
  subCategory: string | null;
  amounts: [];
  payments: { wallet: string; amount: number }[];
  type: 1 | 2;
}

// The home currency, and how big a "$10 thing" is in it. Each language
// also travels once, in USD, so every set shows two currencies.
const MONEY: Record<Language, { currency: string; scale: number; round: number }> = {
  en: { currency: 'CAD', scale: 1, round: 0.05 },
  fr: { currency: 'CAD', scale: 1, round: 0.05 },
  'pt-BR': { currency: 'BRL', scale: 3.5, round: 0.1 },
  es: { currency: 'MXN', scale: 13, round: 1 },
};

const WALLETS: Record<Language, { cash: string; credit: string; bank: string; travel: string; savings: string }> = {
  en: { cash: 'Cash', credit: 'Credit card', bank: 'Checking', travel: 'Travel card', savings: 'Savings' },
  'pt-BR': { cash: 'Dinheiro', credit: 'Cartão de crédito', bank: 'Conta corrente', travel: 'Cartão de viagem', savings: 'Poupança' },
  es: { cash: 'Efectivo', credit: 'Tarjeta de crédito', bank: 'Cuenta corriente', travel: 'Tarjeta de viaje', savings: 'Ahorros' },
  fr: { cash: 'Espèces', credit: 'Carte de crédito', bank: 'Compte chèques', travel: 'Carte de voyage', savings: 'Épargne' },
};

const NOTES: Record<Language, { hotel: string; trip: string; museum: string; birthday: string; shoes: string; project: string }> = {
  en: { project: 'Design project', hotel: 'Hotel, 2 nights', trip: 'Weekend in New York', museum: 'Museum tickets', birthday: "Ana's birthday dinner", shoes: 'Running shoes' },
  'pt-BR': { project: 'Projeto de design', hotel: 'Hotel, 2 noites', trip: 'Fim de semana em Nova York', museum: 'Ingressos do museu', birthday: 'Jantar de aniversário da Ana', shoes: 'Tênis de corrida' },
  es: { project: 'Proyecto de diseño', hotel: 'Hotel, 2 noches', trip: 'Fin de semana en Nueva York', museum: 'Entradas al museo', birthday: 'Cena de cumpleaños de Ana', shoes: 'Tenis para correr' },
  fr: { project: 'Projet de design', hotel: 'Hôtel, 2 nuits', trip: 'Fin de semaine à New York', museum: 'Billets de musée', birthday: "Souper de fête d'Ana", shoes: 'Souliers de course' },
};

// Starter category paths in English: the importer matches a starter in any
// language (docs/73 D267), and the app shows it in the UI language.
const C = {
  coffee: ['Food & Groceries', 'Coffee'],
  groceries: ['Food & Groceries', 'Groceries'],
  dining: ['Food & Groceries', 'Dining Out'],
  rent: ['Housing & Utilities', 'Rent/Mortgage'],
  internet: ['Housing & Utilities', 'Internet'],
  phone: ['Housing & Utilities', 'Phone'],
  fuel: ['Transportation', 'Fuel'],
  transit: ['Transportation', 'Transit'],
  rideshare: ['Transportation', 'Rideshare'],
  streaming: ['Recreation & Entertainment', 'Movies & Streaming'],
  travel: ['Recreation & Entertainment', 'Travel'],
  gym: ['Health & Personal Care', 'Fitness/Gym'],
  pharmacy: ['Health & Personal Care', 'Pharmacy'],
  clothing: ['Shopping', 'Clothing'],
  salary: ['Salary', null],
  freelance: ['Freelance', null],
  interest: ['Interest & Dividends', null],
} as const;
type Cat = keyof typeof C;

// The monthly budgets the capture sets (in the home currency, before
// scaling): the groups people actually watch.
export const BUDGETS: { id: string; base: number }[] = [
  { id: 'cat-food-groceries', base: 600 },
  { id: 'cat-food-dining', base: 250 },
  { id: 'cat-food-coffee', base: 80 },
  { id: 'cat-transport-fuel', base: 200 },
  { id: 'cat-transport-transit', base: 100 },
  { id: 'cat-recreation-movies', base: 30 },
  { id: 'cat-health-fitness', base: 60 },
];

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function scaled(lang: Language, base: number): number {
  const { scale, round } = MONEY[lang];
  const v = Math.round((base * scale) / round) * round;
  return Math.round(v * 100) / 100;
}

export function homeCurrency(lang: Language): string {
  return MONEY[lang].currency;
}

export function demoRecords(lang: Language, now = new Date()): DemoRecord[] {
  const rand = mulberry32(85);
  const w = WALLETS[lang];
  const n = NOTES[lang];
  const out: DemoRecord[] = [];
  const DAY = 86_400_000;

  // `daysAgo` days back, at a local-ish daytime hour. Today's entries sit
  // before now, so nothing shows as in the future.
  function when(daysAgo: number, hour: number): string {
    if (daysAgo === 0) return new Date(now.getTime() - (hour % 5 + 1) * 40 * 60_000).toISOString();
    const d = new Date(now.getTime() - daysAgo * DAY);
    d.setUTCHours(hour + 7, Math.floor(rand() * 60), 0, 0); // ~ morning to evening across the Americas
    return d.toISOString();
  }

  function add(daysAgo: number, cat: Cat, base: number, wallet: string, opts: { usd?: boolean; what?: string; hour?: number; exact?: boolean } = {}) {
    const [category, sub] = C[cat];
    const income = cat === 'salary' || cat === 'freelance' || cat === 'interest';
    const currency = opts.usd ? 'USD' : MONEY[lang].currency;
    const value = opts.usd || opts.exact ? base : scaled(lang, base);
    const amount = income ? value : -value;
    out.push({
      id: crypto.randomUUID(),
      when: when(daysAgo, opts.hour ?? 8 + Math.floor(rand() * 10)),
      what: opts.what ?? null,
      where: null,
      currency,
      amount,
      category,
      subCategory: sub,
      amounts: [],
      payments: [{ wallet, amount }],
      type: income ? 2 : 1,
    });
  }

  const jitter = (base: number, spread = 0.35) => base * (1 - spread / 2 + rand() * spread);

  for (let ago = 40; ago >= 0; ago--) {
    const d = new Date(now.getTime() - ago * DAY);
    const dom = d.getDate();
    const dow = d.getDay();
    const weekday = dow > 0 && dow < 6;
    const away = ago >= 17 && ago <= 19; // the trip

    if (dom === 1) add(ago, 'rent', 2100, w.bank, { hour: 1 });
    if (dom === 1 || dom === 15) add(ago, 'salary', 2650, w.bank, { hour: 1 });
    if (dom === 3) add(ago, 'gym', 49, w.credit);
    if (dom === 28) add(ago, 'interest', 11.8, w.savings);
    if (ago === 33) add(ago, 'freelance', 1800, w.savings, { what: n.project });
    if (dom === 5) add(ago, 'streaming', 16.99, w.credit);
    if (dom === 10) add(ago, 'internet', 75, w.bank);
    if (dom === 18) add(ago, 'phone', 65, w.credit);

    if (away) {
      if (ago === 19) {
        add(ago, 'travel', 412, w.travel, { usd: true, what: n.hotel });
        add(ago, 'rideshare', 38.4, w.travel, { usd: true });
      }
      if (ago === 18) {
        add(ago, 'travel', 54, w.travel, { usd: true, what: n.museum });
        add(ago, 'dining', 86.5, w.travel, { usd: true, what: n.trip });
        add(ago, 'coffee', 6.25, w.travel, { usd: true });
      }
      if (ago === 17) add(ago, 'rideshare', 41.9, w.travel, { usd: true });
      continue;
    }

    if (weekday && rand() < 0.8) add(ago, 'coffee', jitter(4.75, 0.2), rand() < 0.5 ? w.cash : w.credit, { hour: 8 });
    if (weekday && rand() < 0.6) add(ago, 'transit', 3.35, w.credit, { hour: 9 });
    if (ago % 4 === 1) add(ago, 'groceries', jitter(92), w.credit);
    if (dow === 5 || (dow === 2 && rand() < 0.5)) add(ago, 'dining', jitter(52), w.credit, { hour: 19 });
    if (ago % 8 === 3) add(ago, 'fuel', jitter(64, 0.2), w.credit);
    if (ago === 26) add(ago, 'pharmacy', 23.4, w.credit);
    if (ago === 12) add(ago, 'clothing', 129.99, w.credit, { what: n.shoes });
    if (ago === 9) add(ago, 'dining', 118, w.credit, { what: n.birthday, hour: 20 });
  }
  return out;
}
