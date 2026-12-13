import { isAdjustment } from '../lib/balanceAdjustment';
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
  for (const tx of store.transactions) {
    if (tx.deletedAt || tx.currency !== currency || tx.amountCents >= 0 || isAdjustment(tx)) continue;
    // occurredAt now carries a time too — group by its date portion only.
    const day = tx.occurredAt.slice(0, 10);
    spendByDay.set(day, (spendByDay.get(day) ?? 0) + -tx.amountCents);
  }

  const values = days.map((d) => spendByDay.get(d) ?? 0);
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
