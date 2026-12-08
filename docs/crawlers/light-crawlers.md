# Lightweight pages for crawlers (30 November 2026)

Branch `feat/light-crawlers`, built on `fix/price-credits` (the Twelve Data changes). Not merged.

## Why

- **Vercel:** the account has been paused since 24 November.
- **Supabase is over two free-plan limits:**
  - log ingestion, 1.031 GB against 1 GB;
  - database size, about 0.9 GB against 0.5 GB. `sec_financials` alone is 789 MB and 2.8 million rows.
- **The common cause:** crawlers opening research files set off expensive work and permanent storage.

What the database itself shows (read-only, 30 November):

| | |
|---|---|
| Companies stored | 4,508 |
| First stored on 15 and 16 November, just after the screener went live | 4,249 |
| With a trace of a person: stored before 14 November, insider filings read, a 10-K comparison, or on a watchlist | 202, holding 158,663 rows (5.7%) |
| With no trace of a person | 4,306, about 2.64 million rows (94%) |
| 10-K quotes produced | 4,437, of which 4,155 on 15 and 16 November. The quote was the one piece of background work still running for crawlers. |

## What changed

**How a crawler is recognised** (`lib/research/crawler.ts`, `isCrawlerRequest`), decided once per request as `company.crawler`. A visit counts as a crawler if any of these is true:
1. The User-Agent matches the list of crawler, script and preview names.
2. The User-Agent contains a web address. Crawlers sign with one; browsers never do.
3. The User-Agent names one of Google's helpers that don't say "bot": GoogleOther, Google-InspectionTool, APIs-Google, Mediapartners-Google, FeedFetcher-Google.
4. There is no User-Agent, or no `Accept-Language` header. Every browser sends Accept-Language; scripts dressed up as Chrome usually don't.

**What a crawler no longer sets off:**

| | People | Crawlers before | Crawlers now |
|---|---|---|---|
| Company figures | Stored on first visit | Stored on first visit | Kept 30 days in the server's cache, never stored. Filled from a person's stored copy, or else from the SEC. |
| The 10-K quote | Produced | Produced: a 2–13 MB download and parse | Not produced; a stored quote is shown |
| Peer table | Shown | Shown: Finnhub plus up to 16 database reads | Left out |
| Insider tables | Shown | Read from the database | Not read. The tab says how many Form 4s the SEC lists, with a link to them |
| Prices | Shown | Skipped (fix/price-credits) | Skipped |
| Anything that runs after the page is sent | Yes | Not since November 2 | No |

`CRAWLER_FIGURES=off` is a fallback, in case Vercel's cache allowance turns out to be the tighter limit. With it on, crawlers get only what a person has stored, and pages without figures say nothing in their place: no "try again".

## The crawl test

`scripts/crawl/crawl.mjs` runs on a local production build:
- **The walk:** Googlebot visits the six tabs of 34 companies, 204 pages, drawn with a fixed seed from the screener. Four of the 34 are companies people opened.
- **Recording:** a first pass reads every outside service once, GET only, and records the answers. The measured passes replay those answers, so both versions of the code get the same data and ask nothing live.
- **Writes:** every database write is refused by the guard and counted. None reached the network in any run.
- **"Cleaned":** the database as it would be after the proposed cleanup, simulated by answering the untraced companies' figure reads with nothing.

Average per page, measured on 30 November:

| | Server CPU | Database requests | Database download, compressed (raw) | Database writes tried |
|---|---|---|---|---|
| Master, a crawler, database as it is | 147 ms | 5.1 | 15.1 KB (301 KB) | 0 |
| Master, a crawler, companies not yet stored | 235 ms* | 4.9 | 3.1 KB (51 KB) | 2.7 |
| **This branch, a crawler, database as it is** | **80 ms** | **0.7** | **1.8 KB (28 KB)** | **0** |
| **This branch, a crawler, after the cleanup** | **100 ms** | **0.7** | **0.5 KB (5 KB)** | **0** |
| This branch, a person (6 companies, first visits) | 464 ms | 5.6 | 18.7 KB (308 KB) | 11.6 |

\*Overstated: with writes refused, master rebuilt the company from the SEC on every tab, where on the live site it would build once and then read.

Supabase sent its answers compressed (gzip), so the compressed column is what counts against the 5 GB.

**Per tab, this branch, a crawler, database as it is:**

| Tab | CPU | Database requests |
|---|---|---|
| Overview | 81 ms | 3.2 (the first visit fills the cache) |
| Financials | 48 ms | 0 |
| Valuation | 36 ms | 0 |
| Earnings | 219 ms | 0 |
| Insiders | 41 ms | 0 |
| Filings | 52 ms | 1 |

Earnings was the costly tab: it read about nine 8-K filings from the SEC for release dates and guidance. Since 7 December crawlers skip those reads (no outlook quote, no "latest release" line), and robots.txt asks crawlers to stay off the Insiders and Filings tabs. See "Combined test, 7 December" below.

**What Googlebot sees:**
- Every page answered 200.
- Each tab keeps its text: the company, the quote, What stands out, Key numbers, the Financials tables, the Earnings sections, the filing list and the 10-K comparison.
- No crawler page newly says "try again". One Valuation page (GSRF) says it, the same on master: it has no market value today.
- Text length per page, against a person's: Overview 1,339 vs 1,682 characters; Financials 2,000 vs 2,061; Valuation 2,410 vs 3,893; Earnings 2,262 vs 2,879; Insiders 784 vs 2,070; Filings 29,619 vs 29,680.
- Headings only people see: Valuation's history and peer table, Earnings' EPS by quarter, and the Insiders tables. On the Overview, Key numbers shows one figure fewer for a crawler (seven against eight), because that figure needs prices.

**Caching:** master and this branch build the same route table.

## Pages a day each limit allows (crawler pages)

**Assumptions:**
- Vercel: 4 hours a month, less about 25 minutes for the jobs and the cached pages' rebuilds, comes to 430 s of CPU a day.
- Supabase: 5 GB of downloads a month is 167 MB a day.
- Logs: 1 GB a month is 33 MB a day. At an estimated 1.5 KB per log line, that's about 22,000 database requests a day.

**Caveat:** local CPU is a proxy for Vercel's.

| | Vercel CPU | Supabase downloads | Supabase logs (estimate) |
|---|---|---|---|
| Master | about 2,900 | about 11,000 | about 4,300 |
| This branch, database as it is | about 5,400 | about 92,000 | about 32,000 |
| This branch, after the cleanup | about 4,300 | about 330,000 | about 32,000 |

**What the table means:**
- After this change, Vercel's CPU is the only limit that binds: about 4,300 to 5,400 crawler pages a day, or 700 to 900 companies' six tabs.
- Supabase's downloads and logs stop being a concern.
- On master, the logs limit bound first, at about 4,300 crawler pages a day, which fits the 1 GB ingested in November.

## What produced 1 GB of logs

- **Every request to the database is one log line.** On master a crawler page made about 5 requests: Valuation about 15, and a first visit up to 2.7 writes on top.
- **The scale:** 1 GB at about 1.5 KB a line is roughly 700,000 requests. That is about 140,000 crawler pages, consistent with the crawl after 14 November.
- **After this change:** a crawler page makes 0.7 requests, about 7 times fewer.
- **What only the dashboard can show** (the free plan keeps one hour of logs):
  - The Usage page: log ingestion by day. It should rise on 15 and 16 November and stop when the site paused.
  - `supabase/maintenance/logs-explorer.sql`: counts the current hour's lines by source, endpoint and User-Agent. Anything appearing while the site is paused isn't the site.

## Storage: proposal only

- **`supabase/maintenance/diagnose.sql`** (read-only): table, index and dead-row sizes, the person-trace split, and companies stored per day.
- **`supabase/maintenance/keep-person-companies.sql`** (proposal, not run): keeps the 202 person-opened companies' rows and empties the rest, by copying, `TRUNCATE` and copying back.
  - It stops, changing nothing, unless what it keeps is between 0 and a fifth of the table.
  - `sec_company` rows and 10-K quotes stay.
  - **Expected:** `sec_financials` from 789 MB to about 45 MB, and the database from about 0.9 GB to about 0.15 GB.
  - **Tested on a local copy of the database** built from the migrations: it kept exactly the person-opened companies, every company row and quote survived, the table shrank (3.9 MB to 0.75 MB on the test data), and the safety check refused a table where those companies were most of the rows.
- **Deleting alone doesn't shrink the reported size.** A `DELETE` leaves the table file as large as before; only a rewrite (`VACUUM FULL`) or `TRUNCATE` returns the space.
- **Order:**
  1. Merge this branch; the deploy waits while Vercel is paused.
  2. Run the cleanup before 23 December.
  3. Redeploy as soon as Vercel unpauses, so the old code never runs against the emptied table.

## Combined test, 7 December

`test/combined` = this branch (which includes `fix/price-credits`) + `feat/watcher`, plus two safeguards: crawlers skip Earnings' SEC release reads, and robots.txt asks crawlers to stay off `/research/*/insiders` and `/research/*/filings`.
- 754 tests pass, `tsc` clean, lint at its baseline, and the build's route table is identical to master's.
- Crawl, Googlebot, 204 pages, replayed, no writes reaching the network:

| | Server CPU | Database requests | Database download, compressed | SEC requests |
|---|---|---|---|---|
| Combined, database as it is | 54 ms | 0.7 | 1.8 KB | 0.2 |
| Combined, after the cleanup | 79 ms | 0.7 | 0.5 KB | 0.3 |

Earnings for a crawler went from 219 ms and 9.4 SEC requests to 46 ms and none.
- Caching, on `next start`: a company page is rendered per request (`private, no-store`, no `x-nextjs-cache`), so a person, then Googlebot, then a person each got their own version (chart for people, none for Googlebot). `/screener` is served from the cache for both.
