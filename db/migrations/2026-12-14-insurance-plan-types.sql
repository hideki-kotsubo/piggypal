-- docs/86 INS-D22–INS-D24 — insurance beyond health (car, home, travel,
-- pet, other). Ships in the same release as 2026-12-14-health-insurance.sql,
-- which only dev had applied when this was written.
--
-- INS-D22: a plan has a type; INS-D23: a plan lists the categories it
-- covers (a group's id covers its subcategories too), replacing
-- categories.is_health; INS-D24: a claim or counter coverage can record
-- the deductible paid, information only.
begin;

alter table coverage_sources
  add column plan_type    text  not null default 'health'
    check (plan_type in ('health', 'car', 'home', 'travel', 'pet', 'other')),
  add column category_ids jsonb not null default '[]'::jsonb
    check (jsonb_typeof(category_ids) = 'array');

-- Plans made before this: health plans covering that account's health
-- categories.
update coverage_sources cs
   set category_ids = coalesce(
         (select jsonb_agg(c.id order by c.id)
            from categories c
           where c.user_id = cs.user_id and c.is_health),
         '[]'::jsonb);

alter table categories drop column is_health;

alter table transaction_coverages
  add column deductible_cents bigint check (deductible_cents >= 0);

commit;
