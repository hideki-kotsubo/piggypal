import { spendingRows } from '../lib/spending';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { formatAmount } from '../lib/format';
import { trendCurrency } from '../lib/trendCurrency';

// docs/07: trend chart stays one currency. "Primary currency" is meant to
// be a local device preference (docs/10); until that exists it's the one
// spent in most often over the window (trendCurrency.ts).
const DAYS = 30;

export function TrendSparkline() {
  const store = useStore();
  const { t } = useTranslation();

  // Local date construction, not toISOString() — that's UTC and would
  // shift which day a purchase near midnight lands on.
  const pad = (n: number) => String(n).padStart(2, '0');
  const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const days: string[] = [];
  for (let i = DAYS - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push(localDate(d));
  }

  const currency = trendCurrency(store.transactions, days[0]);
  const spendByDay = new Map<string, number>();
  // docs/86 — net of money back; a refund lowers its expense's day.
  const kindById = new Map(store.categories.map((c) => [c.id, c.kind]));
  for (const r of spendingRows(store.transactions, (id) => kindById.get(id), store.transactionCoverages)) {
    if (r.currency !== currency) continue;
    spendByDay.set(r.date, (spendByDay.get(r.date) ?? 0) + r.cents);
  }

  const values = days.map((d) => Math.max(0, spendByDay.get(d) ?? 0));
  const total = values.reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...values);

  const w = 240;
  const h = 46;
  const points = values.map((v, i) => {
    const x = (i / (values.length - 1)) * w;
    const y = h - (v / max) * (h - 6) - 2;
    return [x, y] as const;
  });
  const line = points.map(([x, y]) => `${x},${y}`).join(' L');
  const area = `M0,${h} L${line} L${w},${h} Z`;
  const [lastX, lastY] = points[points.length - 1];

  return (
    <div className="trend-card">
      <div className="trend-head">
        <span className="t">{t('insights.lastDays', { count: DAYS, currency })}</span>
        <span className="v">{formatAmount(total, currency)}</span>
      </div>
      <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.35" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#trend-fill)" />
        <path d={`M${line}`} fill="none" stroke="var(--accent)" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={lastX} cy={lastY} r="3" fill="var(--accent)" />
      </svg>
    </div>
  );
}
