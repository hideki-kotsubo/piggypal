import { useTranslation } from 'react-i18next';
import { formatAmount } from '../lib/format';

interface Props {
  amountCents: number;
  currency: string;
  direction: 'expense' | 'income';
  onDigit: (digit: string) => void;
  onBackspace: () => void;
  onToggleDirection: () => void;
  // docs/82 — a transfer has no direction to flip: the last key closes the
  // keypad instead (docs/87 ER-D2's "Next" key, first used here).
  closeLabel?: string;
  onClose?: () => void;
  // docs/82 — the transfer screen shows its amounts itself (tappable).
  hidePreview?: boolean;
}

// Shared between EntryZone (create) and TransactionList's edit panel — the
// number-entry experience should be identical whether you're logging a new
// transaction or fixing an existing one.
export function AmountKeypad({ amountCents, currency, direction, onDigit, onBackspace, onToggleDirection, closeLabel, onClose, hidePreview = false }: Props) {
  const { t } = useTranslation();
  return (
    <>
      {!hidePreview && <div className="amount-preview">{formatAmount(amountCents, currency)}</div>}
      <div className="keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} className="key" onClick={() => onDigit(d)}>
            {d}
          </button>
        ))}
        <button className="key" onClick={onBackspace}>⌫</button>
        <button className="key" onClick={() => onDigit('0')}>0</button>
        {onClose ? (
          <button className="key done" onClick={onClose}>
            {closeLabel}
          </button>
        ) : (
          <button className="key done" onClick={onToggleDirection} title={t('keypad.toggleDirection')}>
            {direction === 'expense' ? '−' : '+'}
          </button>
        )}
      </div>
    </>
  );
}
