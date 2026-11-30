-- For Supabase's Logs Explorer (Logs, then Explorer, in the dashboard), not
-- the SQL editor. Read-only. The free plan keeps one hour of logs, so these
-- show what is producing log lines now, not in November. While the site is
-- paused, anything that shows up here isn't the site.
-- (feat/light-crawlers; docs/crawlers/light-crawlers.md, Part 4)
-- Run one at a time; the time range is the one picked above the editor.

-- 1. Log lines by source.
select 'API requests (edge_logs)' as source, count(*) as lines from edge_logs
union all select 'Postgres (postgres_logs)', count(*) from postgres_logs
union all select 'API server (postgrest_logs)', count(*) from postgrest_logs
union all select 'Sign-in (auth_logs)', count(*) from auth_logs
union all select 'Connection pooler (supavisor_logs)', count(*) from supavisor_logs;

-- 2. API requests by method and table.
select r.method, regexp_extract(r.path, '^/[a-z]+/v1/[^/?]+') as endpoint, count(*) as requests
from edge_logs
cross join unnest(metadata) as m
cross join unnest(m.request) as r
group by 1, 2
order by 3 desc
limit 20;

-- 3. API requests by User-Agent: the site's server shows as Node
--    ("node" or "undici"); a browser or a script calling the database
--    directly with the public key shows as itself.
select h.user_agent, count(*) as requests
from edge_logs
cross join unnest(metadata) as m
cross join unnest(m.request) as r
cross join unnest(r.headers) as h
group by 1
order by 2 desc
limit 10;
