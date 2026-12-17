# Data-quality fixes after the outside review (17 December 2026)

Branch `fix/data-quality`, from master `17cf3ab`. Not merged.

## Go-live order

1. Paste `supabase/migrations/0033_screener_starting_figures.sql` in the Supabase SQL editor. It only adds three nullable columns and a publish function that also works with the current job, so it is safe on master as it is.
2. Merge to master.
3. Run the screener job once (or wait for 09:00 UTC). Until it runs, the four screens with a starting base show no companies, because the new columns are still empty.
4. Move `try.dispatchresearch.com` onto this Vercel project, or redirect it to `www.dispatchresearch.com` in that project's Domains settings. `next.config.ts` already sends any request with that host to the same path on www.

## What was wrong, and the fix

| Report | Root cause | Fix |
|---|---|---|
| Bakkt +3,585 pts, Teladoc +556.9 pts in Margins widening | Real figures: 2022 margins of -3,591% (Bakkt, $55M of revenue) and -566% (Teladoc, a goodwill impairment). A change in points from a deep loss measures the loss. | Margins widening needs a starting margin of 0% or more and $100M of revenue three years earlier. |
| QXO +11,925% in Fast growth | Real: $57M of revenue before its first acquisition. | 1-year growth screens need $100M of revenue the year before. |
| Hyperscale Data +9,945% shares | Real: 903,000 to 90.7M diluted shares in one 10-K. | Flagged past +100%, shown with both counts. |
| Shift4 twice in Buying back shares | Page markup: every row was in a desktop table and a hidden phone list. Data had one row per CIK (primary key). Also its share count is another class's (1.3M against 81M on the cover). | One table for every screen size; `onePerCompany` guard by CIK; a falling count must match the cover page within 4×. |
| (found) Essential Utilities 75.9% margin | An 8-K under its CIK carried American Water's financials; frames keep the last-filed value. | Operating income gets the 10-K fix; net and operating income are also checked against revenue's filing; a filing that misstates a checked figure by over 10% has its other figures dropped as inconsistent (7 companies lose a value). |
| (found) Oil producers' free cash flow (Permian Resources 71%) | Capex was the "other equipment" line; drilling and development tags weren't listed. | Two oil and gas capex tags; "other" PP&E ranks last. Research pages too: `NORMALIZER_VERSION` 12. |
| Prices dated Nov 18, screener Nov 22 | Vercel paused the account from 24 November to 16 December; crons don't run on a paused account, and Vercel restored the pre-pause deployment with its old cache on 16 December. The watcher (merged 14 December) opened issue #3 for the screener and alerts jobs. | Header shows the price's time and source, and the filing date separately; screener pages show the update date at the top, and call it out after 36 hours; the watcher now checks a research page's prices daily. |
| Old /research with Portfolio, Pricing, Sign In | Google's copy is from before 27 July 2026 (Pricing removed). No old deployment serves it; old paths already redirect. try.dispatchresearch.com still serves the retired social site. | Redirects for the social site's paths and host. |

Thresholds (flagged, kept in the ranking, start and end shown): revenue more than doubling in a year; more than 40% a year over ten years; margin up more than 30 points; share count more than doubling, or down more than a fifth; cash flow negative by more than the profit.

About page: one sentence added on the starting base and the flags.

Checks: `tsc`, 771 tests, lint at baseline, build route table unchanged, `next start` checked with curl. Dry run of the job on 17 December 2026 data, read-only behind the guard: 4,551 companies.
