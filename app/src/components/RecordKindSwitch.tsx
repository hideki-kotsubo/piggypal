import { useTranslation } from 'react-i18next';

export type RecordKind = 'expense' | 'income' | 'transfer';

// docs/82 D339 — Expense | Income | Transfer on a record's screen. Picking
// Transfer turns a transaction into a transfer (and Expense/Income turns a
// transfer back). The first piece of docs/87 ER-D3's switch; the keypad's
// "−" key stays until that redesign replaces it.
export function RecordKindSwitch({
  value,
  onPick,
  transferDisabled = false,
}: {
  value: RecordKind;
  onPick: (kind: RecordKind) => void;
  transferDisabled?: boolean;
}) {
  const { t } = useTranslation();
  const kinds: { id: RecordKind; label: string }[] = [
    { id: 'expense', label: t('recordKind.expense') },
    { id: 'income', label: t('recordKind.income') },
    { id: 'transfer', label: t('recordKind.transfer') },
  ];
  return (
    <div className="kind-switch" role="radiogroup" aria-label={t('recordKind.label')}>
      {kinds.map((k) => (
        <button
          key={k.id}
          type="button"
          role="radio"
          aria-checked={value === k.id}
          className={value === k.id ? 'on' : ''}
          disabled={k.id === 'transfer' && transferDisabled && value !== 'transfer'}
          onClick={() => value !== k.id && onPick(k.id)}
        >
          {k.label}
        </button>
      ))}
    </div>
  );
}
