-- docs/91 E-D1 — an employer that pays back work expenses is a coverage
-- source of kind 'benefit' (reserved by docs/88 BEN-D9) with plan type
-- 'employer'. Only the allowed plan types change.
begin;

alter table coverage_sources drop constraint coverage_sources_plan_type_check;
alter table coverage_sources add constraint coverage_sources_plan_type_check
  check (plan_type in ('health', 'car', 'home', 'travel', 'pet', 'other', 'employer'));

commit;
