import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/store';
import { accountLabel, formatAmount, formatTime } from '../lib/format';
import { transferAmountFor } from '../lib/transferList';
import type { Transfer } from '../lib/types';
import { PrivateMark } from './PrivateMark';

// docs/82 T-D14 — one transfer in a list: "From → To", a ⇄ mark, the note
// (or "Transfer"). Inside one account's list the amount is that account's
// side, signed; elsewhere it's what moved, in a neutral colour, with the
// second amount when the currencies differ.
export function TransferRow({
  transfer,
  accountId = null,
  showTime = false,
  search = '',
}: {
  transfer: Transfer;
  accountId?: string | null;
  showTime?: boolean;
  search?: string;
}) {
  const store = useStore();
  const { t } = useTranslation();
  const name = (id: string) => {
    const a = store.accounts.find((x) => x.id === id);
    return a ? accountLabel(a) : '—';
  };
  const side = accountId ? transferAmountFor(transfer, accountId) : null;
  const crossCurrency = transfer.fromCurrency !== transfer.toCurrency;

  return (
    <NavLink to={{ pathname: `/transactions/transfers/${transfer.id}`, search }} className="tx-row tx-row-tappable">
      <div className="tx-left">
        <div className="tx-main">
          <span className="tx-note">
            {transfer.privateToProfileId && <PrivateMark />}
            <TransferMark />
            {name(transfer.fromAccountId)} → {name(transfer.toAccountId)}
          </span>
          <span className="tx-meta">
            {transfer.note || t('transfer.label')}
            {showTime && ` · ${formatTime(transfer.occurredAt)}`}
          </span>
        </div>
      </div>
      {side ? (
        <span className={`tx-amt ${side.cents < 0 ? 'out' : 'in'}`}>{formatAmount(side.cents, side.currency)}</span>
      ) : (
        <span className="tx-amt xfer">
          {formatAmount(transfer.fromAmountCents, transfer.fromCurrency)}
          {crossCurrency && ` → ${formatAmount(transfer.toAmountCents, transfer.toCurrency)}`}
        </span>
      )}
    </NavLink>
  );
}

export function TransferMark() {
  const { t } = useTranslation();
  return (
    <svg className="transfer-mark" width="13" height="12" viewBox="0 0 13 12" fill="none" role="img" aria-label={t('transfer.label')}>
      <title>{t('transfer.label')}</title>
      <path d="M1.5 3.5h9m0 0L8 1M10.5 3.5 8 6M11.5 8.5h-9m0 0L5 6M2.5 8.5 5 11" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
