-- PROPOSAL, NOT RUN. Shrinks sec_financials to the companies a person has
-- opened (feat/light-crawlers; docs/crawlers/light-crawlers.md).
--
-- Measured 30 November 2026 (read-only): 4,508 companies stored, 202 with a
-- trace of a person holding 158,663 rows (5.7%); the other 4,306, about 2.64
-- million rows, were stored by visits that left no trace, 4,249 of them on 15
-- and 16 November. Expected result: sec_financials from 789 MB to about 45 MB.
--
-- Why copy, empty and copy back, rather than DELETE: a DELETE leaves the
-- table's file the same size (Postgres only reuses the space for later rows
-- of the same table), so the size Supabase reports wouldn't drop until a
-- VACUUM FULL rewrote the table. Deleting 2.64 million rows would also write
-- hundreds of megabytes to the transaction log first, on a disk that may be
-- near the point where Supabase makes the project read-only. TRUNCATE frees
-- the table's space at once, and copying 159k rows back writes about 45 MB.
--
-- What it leaves alone:
--   - sec_company: every company keeps its row. Deleting one would also
--     delete its stored 10-K quote (company_description cascades from it).
--   - company_description, insider tables, filing_changes, screener tables.
-- An emptied company has a sec_company row and no figures. The code treats
-- that as "not stored": a person's next visit downloads and stores it again
-- (about a quarter of a second of work, as for any first visit); a crawler's
-- visit builds it into the server's 30-day cache and stores nothing.
--
-- Run only after the crawler change (feat/light-crawlers) is merged, and
-- redeploy as soon as Vercel unpauses: the code live now would store every
-- company a crawler opens again.
--
-- Undo: there is none after COMMIT. Everything emptied is the SEC's public
-- data and is rebuilt from the SEC the next time a person opens the company.
-- Before COMMIT, ROLLBACK undoes everything.

-- Step A, read-only: what would stay and what would go. Compare with the
-- figures above before going on.
with person as (
  select cik from public.sec_company where created_at < '2026-11-14'
  union select cik from public.insider_filings
  union select cik from public.filing_changes
  union select c.cik from public.sec_company c join public.watchlist w on upper(w.ticker) = upper(c.symbol)
)
select
  case when f.cik in (select cik from person) then 'stays' else 'emptied' end as outcome,
  count(distinct f.cik) as companies,
  count(*) as rows
from public.sec_financials f
group by 1
order by 1;

-- Step B, the change, in one transaction. It stops without changing
-- anything if what it would keep is empty or more than a fifth of the table.
begin;

create temporary table person_cik on commit drop as
  select cik from public.sec_company where created_at < '2026-11-14'
  union select cik from public.insider_filings
  union select cik from public.filing_changes
  union select c.cik from public.sec_company c join public.watchlist w on upper(w.ticker) = upper(c.symbol);

create temporary table keep_rows on commit drop as
  select f.* from public.sec_financials f where f.cik in (select cik from person_cik);

do $$
declare
  kept bigint := (select count(*) from keep_rows);
  total bigint := (select count(*) from public.sec_financials);
begin
  if kept = 0 or kept > total / 5 then
    raise exception 'keeping % of % rows is not what was expected; nothing was changed', kept, total;
  end if;
  raise notice 'keeping % of % rows', kept, total;
end $$;

truncate public.sec_financials;
insert into public.sec_financials select * from keep_rows;

commit;

-- Step C: fresh statistics for the planner, then run diagnose.sql again to
-- see the new sizes.
analyze public.sec_financials;
