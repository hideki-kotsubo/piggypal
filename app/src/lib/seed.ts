import type { Account, Category, CategoryKeyword, Transaction, TransactionSplit } from './types';

// A real starter taxonomy + parser vocabulary + two starter accounts,
// shipped to every fresh install (signed-in or not) — not demo/placeholder
// data. Accounts, transactions, and budgets used to be seeded here too as
// fake UI-dev fixtures (Visa/Costco/Uber/...), but that meant every real
// new user's first launch silently mixed fictional financial data into
// their own store with no way to tell it apart. Those stay removed — no
// transactions, no budgets, no guessed-at institutions or cards.

// docs/14: a full starter taxonomy — 9 expense groups (Taxes & Government
// and Financial added 2026-11-25; was 7) with 2-9 children
// each. Names are stored in English and shown in the UI language at display
// time (docs/73 D266, starterLabels.ts, superseding the 2026-08-12 call to
// keep them English-only); these names must equal en.json's seedCategory
// labels, which starterLabels.test.ts checks.
// Housing and Utilities are merged into one group per that same decision.
// Ids stay fixed slugs deliberately (docs/24 D112) — household merge relies
// on two installs' identical starter taxonomy sharing the same id so it
// collapses into one row instead of duplicating. Safe across unrelated
// users too: categories' primary key is composite (user_id, id) (docs/46
// D162), so the same slug for two different people is two distinct rows,
// never a collision. Don't "fix" these to generated ids.
export const seedCategories: Omit<Category, 'updatedAt'>[] = [
  { id: 'cat-food', name: 'Food & Groceries', kind: 'expense', parentId: null, archived: false },
  { id: 'cat-food-groceries', name: 'Groceries', kind: 'expense', parentId: 'cat-food', archived: false },
  { id: 'cat-food-dining', name: 'Dining Out', kind: 'expense', parentId: 'cat-food', archived: false },
  { id: 'cat-food-coffee', name: 'Coffee', kind: 'expense', parentId: 'cat-food', archived: false },
  { id: 'cat-food-snacks', name: 'Snacks', kind: 'expense', parentId: 'cat-food', archived: false },
  { id: 'cat-food-alcohol', name: 'Alcohol & Bars', kind: 'expense', parentId: 'cat-food', archived: false },

  { id: 'cat-housing', name: 'Housing & Utilities', kind: 'expense', parentId: null, archived: false },
  { id: 'cat-housing-rent', name: 'Rent/Mortgage', kind: 'expense', parentId: 'cat-housing', archived: false },
  { id: 'cat-housing-proptax', name: 'Property Tax', kind: 'expense', parentId: 'cat-housing', archived: false },
  { id: 'cat-housing-insurance', name: 'Home Insurance', kind: 'expense', parentId: 'cat-housing', archived: false },
  { id: 'cat-housing-maintenance', name: 'Maintenance & Repairs', kind: 'expense', parentId: 'cat-housing', archived: false },
  { id: 'cat-housing-electricity', name: 'Electricity', kind: 'expense', parentId: 'cat-housing', archived: false },
  { id: 'cat-housing-water', name: 'Water', kind: 'expense', parentId: 'cat-housing', archived: false },
  { id: 'cat-housing-heat', name: 'Heating/Gas', kind: 'expense', parentId: 'cat-housing', archived: false },
  { id: 'cat-housing-internet', name: 'Internet', kind: 'expense', parentId: 'cat-housing', archived: false },
  { id: 'cat-housing-phone', name: 'Phone', kind: 'expense', parentId: 'cat-housing', archived: false },
  { id: 'cat-housing-garden', name: 'Garden', kind: 'expense', parentId: 'cat-housing', archived: false },

  { id: 'cat-health', name: 'Health & Personal Care', kind: 'expense', parentId: null, archived: false },
  { id: 'cat-health-medical', name: 'Medical', kind: 'expense', parentId: 'cat-health', archived: false },
  { id: 'cat-health-dental', name: 'Dental', kind: 'expense', parentId: 'cat-health', archived: false },
  { id: 'cat-health-pharmacy', name: 'Pharmacy', kind: 'expense', parentId: 'cat-health', archived: false },
  { id: 'cat-health-vision', name: 'Vision', kind: 'expense', parentId: 'cat-health', archived: false },
  { id: 'cat-health-fitness', name: 'Fitness/Gym', kind: 'expense', parentId: 'cat-health', archived: false },

  { id: 'cat-transport', name: 'Transportation', kind: 'expense', parentId: null, archived: false },
  { id: 'cat-transport-car', name: 'Car Costs', kind: 'expense', parentId: 'cat-transport', archived: false },
  { id: 'cat-transport-fuel', name: 'Fuel', kind: 'expense', parentId: 'cat-transport', archived: false },
  { id: 'cat-transport-parking', name: 'Parking', kind: 'expense', parentId: 'cat-transport', archived: false },
  { id: 'cat-transport-transit', name: 'Transit', kind: 'expense', parentId: 'cat-transport', archived: false },
  { id: 'cat-transport-rideshare', name: 'Rideshare', kind: 'expense', parentId: 'cat-transport', archived: false },

  { id: 'cat-recreation', name: 'Recreation & Entertainment', kind: 'expense', parentId: null, archived: false },
  { id: 'cat-recreation-movies', name: 'Movies & Streaming', kind: 'expense', parentId: 'cat-recreation', archived: false },
  { id: 'cat-recreation-hobbies', name: 'Hobbies', kind: 'expense', parentId: 'cat-recreation', archived: false },
  { id: 'cat-recreation-travel', name: 'Travel', kind: 'expense', parentId: 'cat-recreation', archived: false },
  { id: 'cat-recreation-kids', name: 'Kids Activities', kind: 'expense', parentId: 'cat-recreation', archived: false },
  // Spectator/admission spend — ballgames, pool/museum/concert tickets —
  // distinct from screen entertainment (Movies & Streaming) and hands-on
  // participation (Hobbies).
  { id: 'cat-recreation-events', name: 'Events & Tickets', kind: 'expense', parentId: 'cat-recreation', archived: false },

  { id: 'cat-shopping', name: 'Shopping', kind: 'expense', parentId: null, archived: false },
  { id: 'cat-shopping-clothing', name: 'Clothing', kind: 'expense', parentId: 'cat-shopping', archived: false },
  { id: 'cat-shopping-electronics', name: 'Electronics', kind: 'expense', parentId: 'cat-shopping', archived: false },
  { id: 'cat-shopping-household', name: 'Household Items', kind: 'expense', parentId: 'cat-shopping', archived: false },
  { id: 'cat-shopping-furniture', name: 'Furniture & Appliances', kind: 'expense', parentId: 'cat-shopping', archived: false },
  { id: 'cat-shopping-office', name: 'Office & Stationery', kind: 'expense', parentId: 'cat-shopping', archived: false },

  { id: 'cat-personal', name: 'Personal & Family', kind: 'expense', parentId: null, archived: false },
  { id: 'cat-personal-subscriptions', name: 'Subscriptions', kind: 'expense', parentId: 'cat-personal', archived: false },
  // 2026-12-08: hosting, domains, cloud and paid apps, apart from streaming
  // and memberships.
  { id: 'cat-personal-software', name: 'Software & Cloud', kind: 'expense', parentId: 'cat-personal', archived: false },
  { id: 'cat-personal-gifts', name: 'Gifts & Donations', kind: 'expense', parentId: 'cat-personal', archived: false },
  { id: 'cat-personal-education', name: 'Education', kind: 'expense', parentId: 'cat-personal', archived: false },
  { id: 'cat-personal-childcare', name: 'Childcare', kind: 'expense', parentId: 'cat-personal', archived: false },
  { id: 'cat-personal-pets', name: 'Pets', kind: 'expense', parentId: 'cat-personal', archived: false },

  // 2026-11-25, from a real 3-year import: taxes, government fees
  // (immigration, embassy, notary), bank fees, insurance beyond the home
  // and accountants had nowhere to go. Property Tax and Home Insurance stay
  // under Housing.
  { id: 'cat-taxes', name: 'Taxes & Government', kind: 'expense', parentId: null, archived: false },
  { id: 'cat-taxes-income', name: 'Taxes', kind: 'expense', parentId: 'cat-taxes', archived: false },
  { id: 'cat-taxes-fees', name: 'Government Fees', kind: 'expense', parentId: 'cat-taxes', archived: false },

  { id: 'cat-financial', name: 'Financial', kind: 'expense', parentId: null, archived: false },
  { id: 'cat-financial-bankfees', name: 'Bank Fees', kind: 'expense', parentId: 'cat-financial', archived: false },
  { id: 'cat-financial-insurance', name: 'Insurance', kind: 'expense', parentId: 'cat-financial', archived: false },
  { id: 'cat-financial-professional', name: 'Professional Services', kind: 'expense', parentId: 'cat-financial', archived: false },

  { id: 'cat-salary', name: 'Salary', kind: 'income', parentId: null, archived: false },
  // Same import: Salary alone left freelancers, interest, refunds and card
  // rewards with no income category.
  { id: 'cat-freelance', name: 'Freelance', kind: 'income', parentId: null, archived: false },
  { id: 'cat-interest', name: 'Interest & Dividends', kind: 'income', parentId: null, archived: false },
  { id: 'cat-refunds', name: 'Refunds', kind: 'income', parentId: null, archived: false },
  { id: 'cat-rewards', name: 'Cashback & Rewards', kind: 'income', parentId: null, archived: false },
];

// docs/16: a small bilingual starter vocabulary for the Tier 1 rule-based
// parser to match against, on top of each category's own bare name —
// without this the parser has nothing to work with on a fresh account.
// Not exhaustive (same "starter, not full taxonomy" spirit as
// seedCategories) — real vocabulary is meant to grow from the docs/04
// learning loop, which this pass doesn't implement yet.
let kwId = 0;
function kw(categoryId: string, keyword: string): CategoryKeyword {
  kwId += 1;
  return { id: `ckw-${kwId}`, categoryId, keyword, hits: 1 };
}
export const seedCategoryKeywords: CategoryKeyword[] = [
  ...['mercado', 'grocery', 'groceries', 'supermercado', 'supermarket'].map((k) => kw('cat-food-groceries', k)),
  ...['restaurante', 'restaurant', 'jantar', 'almoço', 'lunch', 'dinner'].map((k) => kw('cat-food-dining', k)),
  ...['café', 'cafe', 'coffee', 'cafezinho'].map((k) => kw('cat-food-coffee', k)),
  ...['uber', 'corrida', 'taxi', '99'].map((k) => kw('cat-transport-rideshare', k)),
  ...['gasolina', 'gas', 'combustível', 'combustivel'].map((k) => kw('cat-transport-fuel', k)),
  ...['salário', 'salario', 'salary', 'recebi', 'pagamento', 'paycheck'].map((k) => kw('cat-salary', k)),
  // 2026-11-25 categories. Keywords match inside words (parser.ts), so no
  // short stems: "tax" is in "taxi", "pet" in "carpet", "ração" in "geração".
  ...['veterinário', 'veterinario', 'veterinarian', 'petshop', 'pet shop'].map((k) => kw('cat-personal-pets', k)),
  ...['imposto', 'income tax'].map((k) => kw('cat-taxes-income', k)),
  ...['tarifa bancária', 'tarifa bancaria', 'bank fee', 'anuidade'].map((k) => kw('cat-financial-bankfees', k)),
  ...['reembolso', 'estorno', 'refund'].map((k) => kw('cat-refunds', k)),
  ...['dividendos', 'dividend', 'rendimento'].map((k) => kw('cat-interest', k)),
  ...['freela', 'freelance'].map((k) => kw('cat-freelance', k)),
  ...['cashback'].map((k) => kw('cat-rewards', k)),
  // 2026-12-08 categories ("garden" alone would catch Olive Garden).
  ...['gardening', 'jardinagem', 'jardinería', 'jardinage'].map((k) => kw('cat-housing-garden', k)),
  ...['papelaria', 'stationery', 'papelería', 'papeterie'].map((k) => kw('cat-shopping-office', k)),
  ...['hosting', 'software', 'cloud'].map((k) => kw('cat-personal-software', k)),
];

// Other names people give these starters, for matching an imported
// category name (categoryMatch.ts) — whole names compared after folding
// accents/case and plurals, never matched inside words like the parser
// keywords above. Every language in one list; a starter's own labels in
// every UI language already count, so they aren't repeated here. A
// leading "~" marks a weak one (a name that often means something else:
// "Gas" is fuel or heating, "Fees" bank or government, "Visa" a card):
// offered, never chosen on its own.
export const starterCategorySynonyms: Record<string, string[]> = {
  'cat-food': ['food', 'comida', 'alimentação', 'alimentacion', 'nourriture'],
  'cat-food-groceries': ['grocery', 'supermarket', 'supermercado', 'mercado', 'épicerie', 'courses'],
  'cat-food-dining': ['restaurant', 'restaurants', 'eating out', 'takeout', 'take out', 'delivery', 'restaurante', 'restaurantes', 'comer fora'],
  'cat-food-coffee': ['cafe', 'cafes', 'coffee shop', 'cafeteria', 'cafetería'],
  'cat-food-alcohol': ['alcohol', 'bar', 'bars', 'drinks', 'bebidas'],
  'cat-housing': ['housing', 'home', 'house', 'utilities', 'moradia', 'casa', 'vivienda', 'logement', 'habitation'],
  'cat-housing-rent': ['rent', 'mortgage', 'aluguel', 'alquiler', 'loyer', 'hipoteca', 'financiamento'],
  'cat-housing-maintenance': ['maintenance', 'house maintenance', 'home maintenance', 'repairs', 'home repairs', 'manutenção', 'reparos', 'mantenimiento', 'entretien'],
  'cat-housing-electricity': ['electric', 'power', 'hydro', 'luz', 'energia', 'electricidad', 'électricité'],
  'cat-housing-heat': ['~gas', 'heating', 'aquecimento', 'calefacción', 'chauffage'],
  'cat-housing-internet': ['broadband', 'wifi', 'wi fi', 'internet service'],
  'cat-housing-phone': ['cellphone', 'cell phone', 'cell', 'mobile', 'mobile phone', 'cellular', 'telephone', 'telephone services', 'phone bill', 'celular', 'telefone', 'telefonia', 'móvil', 'teléfono', 'téléphone', 'cellulaire', 'portable', '携帯', '携帯電話', '휴대폰', '手机', '手機'],
  'cat-housing-garden': ['gardening', 'garden supplies', 'house gardening supplies', 'plants', 'yard', 'jardinagem', 'jardinería', 'jardinage'],
  'cat-health': ['health', 'healthcare', 'health care', 'saúde', 'salud', 'santé'],
  'cat-health-medical': ['doctor', 'doctors', 'medical', 'healthcare', 'médico', 'consultas', 'médecin'],
  'cat-health-pharmacy': ['drugstore', 'drug store', 'medicine', 'medicines', 'farmácia', 'remédios', 'farmacia', 'pharmacie'],
  'cat-health-fitness': ['gym', 'fitness', 'sport', 'sports', 'academia', 'gimnasio', 'gym membership'],
  'cat-transport': ['transport', 'transportation', 'transporte', 'transports'],
  'cat-transport-car': ['car', 'auto', 'vehicle', 'carro', 'coche', 'voiture'],
  'cat-transport-fuel': ['~gas', 'gasoline', 'petrol', 'gasolina', 'combustível', 'essence'],
  'cat-transport-transit': ['public transport', 'public transit', 'bus', 'metro', 'subway', 'train', 'ônibus', 'transporte público'],
  'cat-transport-rideshare': ['uber', 'taxi', 'taxis', 'lyft', 'ride share', 'ride hailing'],
  'cat-recreation': ['entertainment', 'recreation', 'recreational', 'leisure', 'fun', 'lazer', 'diversão', 'ocio', 'entretenimiento', 'loisirs', 'divertissement'],
  'cat-recreation-movies': ['movies', 'cinema', 'streaming', 'films'],
  'cat-recreation-travel': ['trip', 'trips', 'vacation', 'holiday', 'holidays', 'hotel', 'lodging', 'accommodation', 'viagem', 'viagens', 'viaje', 'vacaciones', 'voyage', 'vacances'],
  'cat-recreation-events': ['events', 'tickets', 'concerts', 'shows', 'ingressos', 'eventos', 'entradas', 'billets'],
  'cat-shopping-clothing': ['clothes', 'apparel', 'shoes', 'roupas', 'ropa', 'vêtements'],
  'cat-shopping-household': ['household', 'home goods', 'housewares', 'casa e cozinha'],
  'cat-shopping-furniture': ['furniture', 'appliances', 'móveis', 'eletrodomésticos', 'muebles', 'electrodomésticos', 'meubles', 'électroménagers'],
  'cat-shopping-office': ['stationery', 'stationary', 'office', 'office supplies', 'school supplies', 'printing', 'printing services', '~mail', '~postage', '~shipping', 'papelaria', 'material escolar', '~correios', 'papelería', 'papeterie', 'fournitures'],
  'cat-personal-subscriptions': ['membership', 'memberships', 'assinatura', 'assinaturas', 'suscripción', 'suscripciones', 'abonnement', 'abonnements'],
  'cat-personal-software': ['software', 'apps', 'app', 'hosting', 'web hosting', 'domains', 'domain', 'cloud', 'saas'],
  'cat-personal-gifts': ['gift', 'gifts', 'donation', 'donations', 'charity', 'presente', 'presentes', 'doação', 'doações', 'regalo', 'regalos', 'donación', 'cadeau', 'cadeaux', 'don', 'dons', 'koden'],
  'cat-personal-education': ['school', 'tuition', 'courses', 'classes', 'books', 'escola', 'cursos', 'escuela', 'école'],
  'cat-personal-childcare': ['daycare', 'babysitter', 'babysitting', 'creche', 'guardería', 'garderie'],
  'cat-personal-pets': ['pet', 'animals', 'vet', 'veterinary', 'animais', 'mascota', 'animal'],
  'cat-taxes': ['tax', 'taxes', 'government'],
  'cat-taxes-income': ['tax', 'income tax', 'imposto', 'imposto de renda', 'impuesto', 'impôt'],
  'cat-taxes-fees': ['government fees', '~fees', 'immigration', '~visa', 'passport', 'notary', 'cartório', 'documentos', 'trámites'],
  'cat-financial': ['finance', 'finances', 'financial services', 'banking', 'banco', 'bancos'],
  'cat-financial-bankfees': ['bank fees', 'bank fee', 'bank charges', '~fees', 'financial services', 'tarifas', 'tarifas bancárias', 'comisiones', 'frais'],
  'cat-financial-insurance': ['seguro', 'insurance policy', 'life insurance', 'health insurance', 'assurance'],
  'cat-financial-professional': ['consulting', 'consultant', 'accountant', 'accounting', 'lawyer', 'legal', 'contador', 'contabilidade', 'advogado', 'abogado', 'comptable', 'avocat'],
  'cat-salary': ['salary', 'wages', 'wage', 'payroll', 'paycheck', 'pay', 'salário', 'salario', 'pró labore', 'pro labore', 'sueldo', 'salaire'],
  'cat-freelance': ['freelancing', 'side income', 'side hustle', 'contract work', 'freela', 'autônomo', 'autonomo', 'independiente'],
  'cat-interest': ['interest', 'dividends', 'dividend', 'yield', 'investment income', 'remuneração', 'rendimento', 'rendimentos', 'juros', 'intereses', 'intérêts'],
  'cat-refunds': ['refund', 'return', 'returns', 'reimbursement', 'reimbursements', 'reembolso', 'estorno', 'devolução', 'devolución', 'remboursement'],
  'cat-rewards': ['reward', 'points', 'cashback', 'cash back', 'pontos', 'puntos', 'récompense', 'récompenses'],
};

// Starter accounts (2026-09-29) — the two payment methods nearly everyone
// has, so a new user can log their first transaction without first
// detouring through Accounts. Deliberately no credit cards (a guessed
// Visa/Mastercard is wrong for many users — clutter they must delete
// before trusting the list) and no institution (a placeholder "My Bank"
// would render as a fake institution group heading, docs/12, until
// renamed). Unlike seedCategories these get a fresh crypto.randomUUID()
// per install, not fixed slugs: accounts.id is a global uuid primary key
// in Postgres, and sign-in merge matches accounts by name anyway
// (mergeMatch.ts, docs/46 D168).
export const seedAccounts: Pick<Account, 'institution' | 'name' | 'kind'>[] = [
  { institution: null, name: 'Cash', kind: 'cash' },
  { institution: null, name: 'Checking', kind: 'checking' },
];

// Every account id a transaction (or a split portion, docs/50) points at —
// soft-deleted transactions included, conservatively: an account with any
// history at all is never treated as disposable below.
export function referencedAccountIds(
  transactions: Pick<Transaction, 'accountId'>[],
  splits: Pick<TransactionSplit, 'accountId'>[],
): Set<string> {
  const ids = new Set<string>();
  for (const t of transactions) if (t.accountId) ids.add(t.accountId);
  for (const s of splits) ids.add(s.accountId);
  return ids;
}

// A seedAccounts row the user never used or renamed — safe to discard when
// this device joins data that already has its own accounts (own-device
// pairing, signing in to an existing profile), where keeping it would just
// duplicate the other side's Cash/Checking. Also excluded from "this
// device already has N accounts" counts, so a fresh install still reads
// as fresh. Any edit to name/kind/institution, or any transaction (or
// docs/57 scheduled payment) against it, makes it a real account.
export function isUntouchedSeedAccount(
  a: Pick<Account, 'id' | 'institution' | 'name' | 'kind'>,
  referenced: ReadonlySet<string>,
): boolean {
  if (referenced.has(a.id)) return false;
  return seedAccounts.some((s) => s.institution === a.institution && s.name === a.name && s.kind === a.kind);
}
