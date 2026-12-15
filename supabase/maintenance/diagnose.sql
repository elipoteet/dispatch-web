-- Read-only: where the database's space goes, and which stored companies a
-- person has opened. Paste into the Supabase SQL editor and run; it changes
-- nothing. (feat/light-crawlers; docs/crawlers/light-crawlers.md)
--
-- Each query below is separate; run them one at a time, or all at once and
-- read each result tab.

-- 1. The database's size, as Supabase reports it.
select pg_size_pretty(pg_database_size(current_database())) as database_size;

-- 2. The twenty largest tables: everything, the table itself, its indexes,
--    rows in use and dead rows (space a DELETE or an update left behind,
--    reusable by the same table but not returned to the disk).
select
  c.relname as table_name,
  pg_size_pretty(pg_total_relation_size(c.oid)) as total,
  pg_size_pretty(pg_relation_size(c.oid)) as table_only,
  pg_size_pretty(pg_indexes_size(c.oid)) as indexes,
  pg_size_pretty(pg_total_relation_size(c.oid) - pg_relation_size(c.oid) - pg_indexes_size(c.oid)) as toast,
  s.n_live_tup as live_rows,
  s.n_dead_tup as dead_rows,
  s.last_autovacuum
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
left join pg_stat_user_tables s on s.relid = c.oid
where n.nspname = 'public' and c.relkind = 'r'
order by pg_total_relation_size(c.oid) desc
limit 20;

-- 3. sec_financials' two indexes. Every read filters by company, which the
--    first (the unique key, cik first) covers; the second is the optional
--    saving in the proposal.
select indexrelname as index_name, pg_size_pretty(pg_relation_size(indexrelid)) as size
from pg_stat_user_indexes
where relname = 'sec_financials';

-- 4. Stored companies with a trace of a person, and the rows they hold.
--    A trace: stored before the screener went live (14 November 2026), its
--    insider filings read or its 10-K compared (both only ever on a person's
--    visit since 2 November), or on someone's watchlist. Everything else was
--    stored by a visit that left no trace: almost all on 15 and 16 November,
--    by crawlers following the screener's links.
with person as (
  select cik from public.sec_company where created_at < '2026-11-14'
  union select cik from public.insider_filings
  union select cik from public.filing_changes
  union select c.cik from public.sec_company c join public.watchlist w on upper(w.ticker) = upper(c.symbol)
)
select
  case when f.cik in (select cik from person) then 'a person opened it' else 'no trace of a person' end as companies,
  count(distinct f.cik) as company_count,
  count(*) as row_count
from public.sec_financials f
group by 1
order by 1;

-- 5. Companies first stored, by day.
select created_at::date as day, count(*) as companies_stored
from public.sec_company
group by 1
order by 1;
