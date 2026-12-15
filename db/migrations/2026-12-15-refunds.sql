-- docs/90 R-D1 — a refund (store return, cancelled order, chargeback,
-- price adjustment) is an ordinary positive record linked to the purchase
-- it gives money back for. Several refunds can point at one purchase.
begin;

alter table transactions
  add column refund_of_transaction_id uuid references transactions(id);

create index on transactions (refund_of_transaction_id) where refund_of_transaction_id is not null;

commit;
