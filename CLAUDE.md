# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## What this is

The Dispatch (dispatchresearch.com): a free research file on every U.S.-listed company, built from SEC EDGAR plus the free tiers of Twelve Data, Finnhub and Tiingo. Next.js 16 (App Router, Turbopack), React 19, TypeScript, Supabase (Postgres + Auth), hosted on Vercel. Solo project run by Eli Poteet.

`ARCHITECTURE.md`, `README.md` and the product section of `docs/claude-project-context.md` still describe the retired memo product (ratings, Time Machine, paper trading). For the current product, read `docs/strategy/direction-2026-10-30.md`, then `docs/phase-nine/phase-nine.md` (the research-file plan) and `docs/phase-ten/phase-ten.md`. Each stage has a recap in its phase folder (`docs/phase-*/phase-*-recap.md`). `docs/claude-project-context.md` is still the reference for brand rules and the numbered gotchas.

## Commands

```bash
npm run dev                       # next dev on :3000 (theme colours don't render here, see Gotchas)
npm run build && npm run start    # production build: use this for any visual check
npx tsc --noEmit                  # type-check; run it and the build before calling work done
npm run lint                      # baseline is 4 react-hooks/set-state-in-effect errors + 1 font warning, all pre-existing; add none
npm test                          # vitest run: all co-located *.test.ts
npx vitest run lib/sec/normalize.test.ts            # one file
npx vitest run lib/sec/normalize.test.ts -t "name"  # one test by name
```

- Vitest loads `.env.local` itself (`vitest.config.ts`), so tests that need keys don't silently skip.
- `lib/sec/twentyCompanies.test.ts` hits the live SEC API (~20 s). If the SEC is unreachable it skips rather than fails.
- `TWELVE_DATA_FORCE_BUSY=1` simulates a used-up Twelve Data allowance, for testing the fallbacks.
- `SCREENER_FORCE_FAILURE=unavailable` (or `not-built`) makes the screener page show its inline failure message, for checking it on `next start`.
- On Windows, Git Bash rewrites arguments that start with `/` (e.g. `/research/nvda`) into file paths. Use PowerShell for scripts that take URL paths.
- `node scripts/cpu/measure.mjs <repo> <port> <out.json>` measures server CPU per page on a production build. It runs `next start` behind `scripts/cpu/local-guard.mjs`, which reads the live database but refuses every write (it reads the database address on each request; before 25 November it read it once at load, before `next start` had loaded .env.local, and blocked nothing). Preload the guard (`NODE_OPTIONS=--import=file:///…/local-guard.mjs`) to run the site locally against production data safely.

## Architecture

### The research file: `/research/[ticker]`
- `proxy.ts` (Next 16's name for middleware) runs only on research, screener and member API paths (its `matcher`). It sends any uppercase `/research/...` path to its lowercase form with a 308, rewrites screener links that carry a query string to `app/screener-view`, and refreshes the Supabase session only for `/api/watchlist` and `/api/alerts`.
- `app/research/[ticker]/layout.tsx` resolves the ticker once for every tab: redirect, 404, header, tabs. There is deliberately **no `loading.tsx` at or above this level**. A loading boundary starts streaming before the layout runs, and then `notFound()` and `permanentRedirect()` answer 200 instead of a real 404 or 308.
- `loadCompanyPage` (`lib/research/company.ts`) gathers everything about one company. It is wrapped in React `cache()` so the layout and the tab page share one set of lookups per request. Funds, ETFs and other symbols without SEC reports get only the Overview with a price chart; `filesReports` gates the other five tabs (Financials, Valuation, Earnings, Insiders, Filings).
- Each tab's data shaping lives in `lib/research/*` (pure, unit-tested), and its UI in `components/company/`. The file's styles are in `app/research-file.css`, scoped under `.rf`.

### SEC data layer: `lib/sec/`
- `getCompanyFinancials()` in `lib/sec/index.ts` is the single entry point. It goes from ticker to CIK (the SEC ticker map, `client.ts`), then fetches the small submissions file. If the stored copy is current, it reads from Supabase (`store.ts`). Otherwise it downloads companyfacts once, normalises it (`normalize.ts`, tag lists in `concepts.ts`) and stores the result. If the SEC fails transiently, it falls back to the stored rows.
- "Current" means `sec_company.latest_accession` equals the newest 10-K/10-Q accession **stamped with `NORMALIZER_VERSION`**. Bump `NORMALIZER_VERSION` whenever the normaliser's output changes; that forces exactly one refresh per stored company. `COMPARISON_VERSION` in `filingChanges.ts` does the same for the 10-K risk-factor comparison.
- Every `data.sec.gov` request carries a User-Agent containing `SEC_CONTACT_EMAIL`. There is no fallback on purpose: if it's unset, the SEC layer skips every call and logs why.
- Other pieces:
  - Units errors in a filing (the same figure tagged in two units, e.g. Tigo Energy's revenue): `units.ts`, shared by the normaliser and the screener. A conflict is settled from the filing's own arithmetic or left blank, never guessed.
  - Insider trades: `form4.ts`, `insiders.ts`.
  - "What changed" in the 10-K: `tenK.ts`, `riskFactors.ts`, `filingChanges.ts`.
  - Earnings dates from 8-K Item 2.02, and rule-based guidance: `releases.ts`, `guidance.ts`.
  - Capex gaps filled from Finnhub's as-reported filings: `capexFallback.ts`.
  - Saved real filings used as test fixtures: `lib/sec/__fixtures__/`.

### Market data: `lib/providers.ts`
- Server-only fetch functions, each wrapped in `unstable_cache`.
- Twelve Data serves daily and intraday prices. Its free allowance is 8 requests a minute and 800 a day (reset at midnight UTC), shared by everything, and every call goes through `twelveDataSeries`, which counts them. Twelve Data is the only provider with intraday bars for the session in progress.
- The day's 800 (`lib/prices/budget.ts`, since 25 November 2026, when the site asked for 2,141): requests for visitors stop at 600 and the alerts job may go on to 790, counted in one shared row per day (`price_credit_day`, migration 0032; per server instance until it's pasted). A "for the day" 429 stops Twelve Data until midnight UTC; a Tiingo 429 stops Tiingo until its cap resets. Requests made inside `asPriceCaller("alerts", …)` count as the alerts job's.
- Crawlers never fetch prices: `loadCompanyPage` skips the daily history when `company.crawler` is set, so a crawler gets the page without the chart, the 52-week range, Valuation's history or (for split-checked companies) Earnings' EPS by quarter, and the chart's on-demand routes turn crawlers away.
- Daily history is cached per trading session (`lib/analysis/sessions.ts`: a session is finished at 5 pm New York time; NYSE holidays listed through 2027, extend each December), and only finished sessions are kept. When the latest can't be fetched, the newest stored copy from the ten sessions before is shown, dated ("Daily closes through …. Newer prices couldn't be loaded"), never as current. The header's price is always Finnhub's live quote.
- Tiingo is the price fallback. It is end-of-day only and not split-adjusted, which `splitAdjust` corrects.
- Finnhub has a separate, larger quota and serves quotes, profiles, estimates, the earnings calendar and the home-page markets tape (`lib/research/markets.ts`). Anything that needs only a live quote must use Finnhub, never Twelve Data.

### Screener: `lib/sec/frames.ts`, `lib/screener/` (phase eleven, live since 14 November 2026)
- Built from the SEC's frames API (one file per tag per calendar period, every company), never from Twelve Data or Finnhub. Brief: `docs/phase-eleven/phase-eleven.md`; Stage A findings: `docs/phase-eleven/phase-eleven-stage-A-report.md`.
- The pieces:
  - `framePlan` says which files to fetch.
  - `assemble.ts` turns them into each company's years, using the normaliser's tag rules.
  - `metrics.ts` computes every filter value, with a reason for every n/a.
  - New tag lists are `SCREENER_CONCEPT_TAGS`, kept out of `CONCEPT_TAGS` so research pages don't move.
  - `job.ts` (run by `/api/cron/screener`, daily) downloads every frames file, writes `screener_metrics` and `screener_medians`, and logs to `screener_runs`; `rows.ts` holds its pure rules. It works to a 280 s budget (a normal night is about 100 s): company profiles (`screener_filers`) and 10-K revenue and net income fixes it doesn't reach carry over to the next run.
  - `runScreenerJob({ dryRun: true, onRows })` builds every row without writing anything; run it with `npx tsx --env-file=.env.local` to check a change on the whole universe first.
  - `names.ts`: the job writes each company's display name (the mixed-case SEC name where one exists, plus `NAME_OVERRIDES` for names the SEC holds only in capitals); the page shows it as stored.
  - Left out: no ticker, over the counter, no annual report in 18 months, and commodity and crypto funds (`rows.ts`, `isCommodityOrCryptoFund`). `tickers.ts`, `SUCCESSIONS` lends a moved ticker to the old company while the new holding company has no annual report (ExxonMobil, 2026).
  - Hand-checked lists, each in one file: `sectorCorrections.ts` (sectors SIC gets wrong, checked against GICS for every company over $5B revenue; a move into or out of Technology moves a company into or out of the Rule of 40 screen) and `customerMoney.ts` (the rule for payments, payroll and fintech companies holding customers' money, whose free cash flow margin and net cash are n/a as at a bank, plus its two exceptions).
  - Balance sheet pages: where a company tags securities or debt due within a year with its own element, or splits them by business, the frames miss them (NVIDIA's $52.0B of marketable securities; Caterpillar's $7.1B of debt due within a year). The job reads the balance sheet page of that annual report (`lib/sec/statementPage.ts`, `rows.ts`, `needsStatementRead`), trusts it only when its cash line matches the frames' cash, and carries the read over until the filing changes; a failed read leaves net cash n/a. Interest expense for ROIC's pretax fallback is fetched the same way from the company's concept file (`needsInterestFix`).
- The page: `/screener` and `/screener/[screen]` (`app/screener/`, `components/screener/`).
  - Both are cached (ISR, six hours) and refreshed when the nightly job publishes (`lib/screener/revalidate.ts`: `revalidateTag("screener", "max")` plus `revalidatePath`; `/api/revalidate/screener` does the same after a run started elsewhere). A link with anything after `?` is rewritten by `proxy.ts` to `app/screener-view/` and rendered per request behind the same address. The shortest cache timer inside a cached page sets how often the whole page rebuilds, so the counts and medians in `query.ts` are cached for six hours too.
  - The whole screen lives in the link. `filters.ts` reads and writes it (pure, shared by the page and the browser's filter panel); nonsense in a link is ignored, never an error.
  - `query.ts` filters, sorts and pages in the database with the public key, and returns a failure reason instead of throwing, so the page answers 200 with an inline message.
  - The starting screens are defined in `screens.ts` (thirteen from `docs/phase-eleven/phase-eleven-screens.md`, plus The Compounder, Eli's own, shown alone at the top of /screener; each sorted by its own measure); each has its own indexable page, and retired ones redirect in `next.config.ts`. Any other combination in the link is `noindex` with `/screener` as canonical.
  - Every filter's plain name, one-line definition and unit live in `filters.ts` (`RANGE_FILTERS`); a new measure needs a column (a migration), a `METRICS` entry and a filter there.
  - Links to a company's research file use `prefetch={false}`: prefetching a file loads its data.
- Frames traps:
  - A frame keeps each company's *last-filed* value, so net income often comes from the proxy statement (rounded, restated, sometimes in the wrong units), and revenue can come from a later 10-Q that mis-tagged a quarter as the year (JAKKS Pacific). The job swaps in the 10-K's own figure from the company's concept file, 10-K first (`needsAnnualReportFix`, `annualReportFact`).
  - A frame's `entityName` is the 10-K cover's name, often in capitals, an old name, or a co-filer's ("BofA Finance LLC" for Bank of America); see `names.ts`.
  - 10-Qs' trailing-twelve-month spans look like annual periods (`fiscalYearsOnly` drops spans that overlap a real fiscal year).
  - Some filings tag one figure in two units (`lib/sec/units.ts`). A few tag every dollar figure in the wrong units (Universe Pharmaceuticals, 2025, a thousand times too large); the cover page's share count (dei, `EntityCommonStockSharesOutstanding`, the plan's only non-us-gaap frames) tells that apart from a share count filed in thousands, and only for figures from one filing.
  - A note's figure isn't always the balance sheet's: Chevron's DebtCurrent ($10.9B) is short-term debt before $9.9B is refinanced into long-term; its balance sheet shows $977M. Debt tagged "including current maturities" is taken at its word (`metrics.ts`, `totalDebt`).
- Live checks are opt-in (`SCREENER_LIVE=1`); see the top of `lib/screener/*.live.test.ts`.

### Background work
- Crawlers get a lightweight page (feat/light-crawlers; `docs/crawlers/light-crawlers.md`). `isCrawlerRequest` (`lib/research/crawler.ts`) decides once per request in `loadCompanyPage`, as `company.crawler`. The tests are: the User-Agent list, a web address in the User-Agent, Google's helpers, and a missing User-Agent or `Accept-Language`. For a crawler:
  - **Never stored.** `getCompanyFinancials(symbol, { crawler: true })` takes the figures from a 30-day `unstable_cache` entry keyed by company and newest-filing stamp. The entry is filled from a person's current stored copy, or else from the SEC. It never writes to the database. Crawlers stored 4,249 companies on 15–16 November 2026, which was 94% of `sec_financials`.
  - **No 10-K quote produced**, no peer table (no Finnhub peers, no database reads), and no insider tables (the Insiders tab says how many Form 4s the SEC lists, plus an EDGAR link).
  - **No `after()` work.**
  - **No earnings-release reads.** `loadEarnings` skips `readEarningsRelease` (about ten SEC requests a company), so a crawler's Earnings tab has no outlook quote and no "latest release" line.
  - `CRAWLER_FIGURES=off` gives crawlers only what a person has stored, and leaves the figures out otherwise, with no "try again".
- A person's first visit to a tab can start storage work through `after()`: the 10-K quote, loading peers' SEC files, two years of insider filings, the 10-K comparison. Headless browsers count as crawlers, so test this with a desktop User-Agent and an `Accept-Language` header.
- `scripts/crawl/crawl.mjs` walks the six tabs of a fixed sample of companies on a production build and measures each page: CPU, database requests and bytes, writes it tried (all refused by the guard), and other services' calls. The guard's tape (`CRAWL_TAPE`) replays recorded answers, and `CRAWL_EMPTY` simulates the storage cleanup. See the top of the file.
- Both cron routes go through `refuseCron` (`lib/cron.ts`): the secret is required, and a preview deployment refuses even with it. Vercel calls crons on production only; this stops a call to a preview's copy of the route.
- `/api/cron/screener` runs daily at 09:00 UTC (`vercel.json`; see Screener above).
- The alerts job is scheduled from GitHub, not Vercel: `.github/workflows/alerts.yml` runs `scripts/alerts/run.mjs` daily at 00:23 UTC (just after Twelve Data's credits reset; needs the `CRON_SECRET` repository secret). It calls `/api/cron/alerts` one step at a time: `?step=list`, then `?step=ticker&ticker=X` for each watched ticker 8 s apart, then `?step=sec` (insider filings and filing changes, 50 s deadline). `&dry=1` reports without writing; a run started by hand is a dry run by default.
- Alert rules (`lib/alerts/decide.ts`): prices must run through the latest finished session, or the ticker is skipped and not marked checked; a ticker whose last check is more than two sessions back is re-baselined without alerting, so an outage never produces a burst of old alerts.

### Supabase
- Clients:
  - `lib/supabase/server.ts`: per request, with the user's session. Only the auth callback and the member API routes use it. The root layout must not: who is signed in is read in the browser (`components/auth/AuthProvider.tsx`), so pages can be cached.
  - `client.ts`: in the browser.
  - `service.ts`: `createServiceRoleClient` bypasses row-level security, for SEC writes and the cron; `createPublicClient` does anonymous reads.
- Migrations are SQL files in `supabase/migrations/` that Eli pastes into the Supabase dashboard by hand; there is no migration runner. Everything through `0032` is applied (`0031` and `0032` pasted 14 December 2026). `0033` and `0034` (the screener's starting figures, branch `fix/data-quality`) are written and not yet pasted; both must be pasted before that branch goes live, because the screener's query selects their columns. The next new one is `0035`. One-off maintenance SQL that isn't a schema change lives in `supabase/maintenance/` (`diagnose.sql` is read-only; `keep-person-companies.sql` is a proposal and has not been run).
- The database still holds the social, leaderboard and paper-trading tables. Leave them in place, and don't alter a live table without Eli's sign-off (which is why the version stamps reuse an existing column).
- The untracked top-level `migrations/` folder is a stray copy of the older migrations.

## Active CPU budget (Vercel Hobby)

- The Hobby plan allows **4 hours of Active CPU a month** for the whole account. Going over pauses every deployment, and a paused Hobby account stays paused until Vercel support unpauses it. That happened on 17 November 2026, at 13 h 53 min: every page rendered per request, and crawlers read research files for nearly all 4,600 companies the screener links to. Read `docs/cpu-budget/cpu-budget-recap.md`.
- Rules that follow from it:
  - Nothing in the root layout may read cookies, headers or the session. One request-time read there makes every page on the site render per request.
  - A page that is the same for everyone is cached (ISR, or static) and refreshed on an event or a long timer. Check the build's route table: such pages must show ○ or ●, not ƒ.
  - Keep the proxy's `matcher` narrow: it runs, and is billed, on every request it matches, cached pages included.
  - Measure a heavy page's CPU before and after a change (`scripts/cpu/measure.mjs`). A quadratic loop over price history cost 0.5 s a visit until 18 November 2026.
  - robots.txt keeps crawlers out of query-string variants and the Insiders and Filings tabs, and turns away AI training crawlers; the Vercel Firewall's AI Crawlers rule should be on Deny.
- A Hobby team can't read its usage through Vercel's API: `POST /v2/billing/costs`, which `vercel billing usage` calls, answers "Plan not found" (HTTP 404), and per-route metrics need the paid Observability Plus (checked 20 November 2026). Watch the dashboard's Usage page.
- The daily watcher (`.github/workflows/watcher.yml`, `scripts/watcher/watch.mjs`, `docs/watcher/watcher.md`) reads, never writes. It checks the live site and the paused page, that /screener and The Compounder are served from cache, that the screener and alerts jobs ran in 26 hours and the screener published, each starting screen's count against `BASELINES`, Supabase answering, and Twelve Data's daily credits. It opens one GitHub issue when something needs action and a weekly summary on Mondays. Secrets: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (the public key; it reads through `watcher_status()`, migration 0031), `TWELVE_DATA_API_KEY`. Update `BASELINES` when a starting screen changes on purpose.

## Product rules (settled, don't reopen)

- **No ratings, scores, verdicts, target prices, fair values, leaderboards or track records** anywhere. Valuation shows "what's priced in" (a reverse DCF), as context only. Copy avoids "buy", "sell", "hold", "undervalued", "overvalued", "upside" and "downside".
- **Free data only, and no paid AI.** Never design a feature around an LLM or Claude API call. The Overview's description is a quote extracted from the company's 10-K, and guidance and "what changed" are worked out by rules.
- **Brand:**
  - Navy, cream and gold tokens. Inter and IBM Plex Mono, loaded from Google Fonts in `app/layout.tsx` (the README's mention of Geist is out of date).
  - Square corners. A calm, editorial voice, not a trading terminal.
  - Theme tokens are defined three times in `app/globals.css` (`[data-theme="light"]`, `[data-theme="dark"]`, and the `prefers-color-scheme` fallback), so a new token goes in all three.
  - Masthead, nav and footer styles are in the phase-ten block at the end of `globals.css`.

## Gotchas (full list with history in `docs/claude-project-context.md`)

- Next 16's documented behaviour has differed from what actually happens here more than once (`error.tsx` boundaries, `notFound()` noindex). Check on a real `next build && next start` with curl, not just against the docs or `next dev`.
- `next dev` doesn't apply the theme colour tokens: the page comes out white and SVG strokes disappear. That isn't a bug. Do visual checks on a production build.
- `unstable_cache` throws outside a Next request, and the public wrappers catch that and return `null`. So a Vitest test that calls a fetcher in `lib/providers.ts` or `lib/sec/*` proves nothing. Test the pure functions against fixtures, and test the wiring through a real route on a running server.
- An `unstable_cache` key covers the wrapped function's own source but not its helpers'. When a helper's output changes shape, add or bump a version in the key parts.
- Keep "this ticker doesn't exist" (404) separate from "the provider is down or rate-limited" (an inline "try again" message). In code, that's `NoTickerDataError` versus a plain `Error`.
- Per-share figures from filings on either side of a stock split are in different-sized shares. Put each on today's basis (`factorAt`, `lib/research/splits.ts`) before combining them. Quarterly cash-flow figures are unwound from year-to-date totals in `normalize.ts`.
- sec.gov refuses headless browsers. Check output drawn from a filing against a saved copy.

## Workflow

- `master` auto-deploys to production on Vercel, and every pushed branch gets a preview deploy. Work on a branch and merge to `master` only when Eli explicitly says to go live.
- **Done checklist, before any merge to master:** `npx tsc --noEmit`, `npm test`, `npm run build` and lint at baseline; the build's route table (pages that are the same for everyone still ○ or ●; see Active CPU budget); a real `next start` checked with curl; and the About page. Read `app/about/page.tsx` against what the site actually does after the change. If a feature was added, removed or renamed, update the About page in the same branch, and say in the recap what changed on it. A merge that leaves the About page describing something the site no longer does, or missing something it now does, is not done. Every future build brief carries this rule in its "before calling any stage done" list.
- Phased work follows a brief in its own `docs/phase-<name>/` folder. Each stage ends with a recap in that folder (`docs/phase-<name>/phase-<name>-stage-X-recap.md`), a push, and a stop for Eli to check the preview.
- To find a commit's preview URL without the gh CLI: `GET https://api.github.com/repos/elipoteet/dispatch-web/deployments?sha=<sha>`, then read that deployment's statuses for `environment_url`.
- Eli often has `next start -p 3000` running locally. Ask before rebuilding `.next` or restarting it.
