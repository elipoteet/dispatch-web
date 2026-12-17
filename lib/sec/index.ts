// The one function the rest of the site calls. Server-only.
//
// getCompanyFinancials("NVDA") -> ten years of clean, comparable figures,
// whatever it takes to get them: a cache hit, a database read, or a full fetch
// and normalise on first sight of a company.
//
// Stage 1 has no UI. This is the seam the Financials, Valuation and Earnings
// tabs will all sit on in later stages.

import { unstable_cache } from "next/cache";
import {
  fetchCompanyFacts,
  getSubmissions,
  latestFiling,
  lookupCik,
  NoSecDataError,
  type FilingRef,
  type Submissions,
} from "@/lib/sec/client";
import { normalizeCompanyFacts, type CompanyFacts, type FinancialRow } from "@/lib/sec/normalize";
import { filerKindFromSic, suppressedItems, type FilerKind, type LineItem } from "@/lib/sec/concepts";
import { getStoredCompany, getStoredFinancials, saveFinancials, upsertCompany } from "@/lib/sec/store";
import { fetchFinancialsReported } from "@/lib/providers";
import { indexAnnualFilings, mergeCapexFromFilings, yearsMissingCapex } from "@/lib/sec/capexFallback";

export type CompanyFinancials = {
  cik: string;
  symbol: string;
  name: string;
  sic: string | null;
  sicDescription: string | null;
  fiscalYearEnd: string | null;
  filerKind: FilerKind;
  // Non-null when some line items are deliberately not shown for this kind of
  // company. The page states the reason rather than leaving a silent gap.
  suppression: { items: LineItem[]; reason: string } | null;
  rows: FinancialRow[];
  // Where this answer came from, so a slow first load can be explained and the
  // refresh path can be verified without guessing.
  source: "store" | "sec";
  // Read fresh from the (cached) submissions file on every call rather than
  // stored: the listing exchange, and the newest annual report, which the
  // Overview's description is generated from and every source line links to.
  exchange: string | null;
  latestAnnual: FilingRef | null;
  // The newest 10-K or 10-Q, which the figures run through: the page dates
  // the figures by it, apart from the price (17 December 2026).
  latestFiling: FilingRef | null;
};

// —— Refreshing companies already stored when the normaliser changes ——
// A stored company is normally re-read only when it files something new. That
// alone would mean a line item added later (buybacks, stage 2) never reaches a
// company stored before it existed. So the stored accession carries the
// normaliser's version, and a mismatch triggers exactly one refresh.
//
// Kept in the existing latest_accession column rather than a new one: adding a
// column means altering a table that is already live, which this project does
// only with Eli's sign-off. Bump this whenever the normaliser's output changes.
// 2: buybacks (stage 2). 3: total_debt and cover-page shares_outstanding, and
// no more quarterly share counts derived by subtraction (stage 4). 4: a year's
// quarters taken from a second tag when its full-year total matches (stage 4).
// 5: Q2 and Q4 of cash-flow items unwound correctly from year-to-date totals
// (stage 4; wrong since stage 1). 6: debt taken per balance-sheet date, and any
// missing quarter from a second tag whose full year matches (stage 4).
// 7: diluted earnings per share (stage 5). 8: EPS stored as filed only, no
// derived Q4 (stage 5; a split made it wrong). 9: cash worked out from the
// restricted-cash total where the cash line's own tag is missing (Chevron's
// 2019 and 2024; review of 2 November 2026). 10: a year whose revenue, net
// income or operating cash flow tags disagree by a units factor is settled
// from the filing's own arithmetic, or left blank (lib/sec/units.ts; Tigo
// Energy's 2025 revenue, 5 November 2026). 11: two more total-debt tags
// (concepts.ts, total_debt; GM's debt, phase eleven Stage B). 12: an oil and
// gas producer's capex is its drilling and development, and "other" equipment
// is used only where nothing fuller is filed (concepts.ts, capex and
// PARTIAL_TAGS; Permian Resources, 17 December 2026).
export const NORMALIZER_VERSION = 12;

export function accessionStamp(accession: string): string {
  return `${accession}#n${NORMALIZER_VERSION}`;
}

const ANNUAL_FORMS = ["10-K", "10-K/A", "10-KT"];

function exchangeOf(submissions: Submissions | null, symbol: string): string | null {
  const tickers = submissions?.tickers ?? [];
  const exchanges = submissions?.exchanges ?? [];
  const i = tickers.findIndex((t) => t.toUpperCase() === symbol);
  return (i >= 0 ? exchanges[i] : exchanges[0]) ?? null;
}

// Foreign private issuers file 20-F on the IFRS taxonomy; the us-gaap tag lists
// in concepts.ts do not apply to them and would silently return almost nothing.
// Out of scope for v1, per the brief — detected and stated, never half-rendered.
//
// Detected by the taxonomy itself. Stage 1 inferred it from "facts but no
// rows", which turned out to mislabel a different case: ExxonMobil
// reorganised under a new holding company in 2026, and the new registration
// has one 10-Q and no 10-K yet, so it has us-gaap facts but no full year to
// build a history from. That is not an IFRS filer, and saying so was false.
function isIfrsFiler(facts: CompanyFacts): boolean {
  return Boolean(facts.facts["ifrs-full"]) && Object.keys(facts.facts["us-gaap"] ?? {}).length === 0;
}

export type NoFinancialsReason = "ifrs" | "no-annual";

// The sentence a page shows, given the name it displays for the company.
export function noFinancialsMessage(reason: NoFinancialsReason, name: string): string {
  return reason === "ifrs"
    ? `${name} reports under IFRS on a 20-F. Filing history for foreign filers isn't available yet.`
    : `The SEC doesn't have a full year of reported figures for ${name} under its current registration yet, so there's no financial history to show.`;
}

export class NoFinancialsError extends Error {
  constructor(
    message: string,
    readonly reason: NoFinancialsReason,
  ) {
    super(message);
  }
}

// —— Filling capex gaps from the filings themselves ——
// Only runs when companyfacts actually left a hole: a fiscal year that has
// operating cash flow but no capital expenditure, which means free cash flow is
// missing too. Costs one Finnhub request for affected companies and none at all
// for the rest, and the result is persisted, so it happens once per company
// until its next filing.
async function fillCapexGaps(symbol: string, rows: FinancialRow[]): Promise<FinancialRow[]> {
  if (yearsMissingCapex(rows).length === 0) return rows;

  const filings = await fetchFinancialsReported(symbol, "annual");
  if (!filings?.length) return rows;

  const merged = mergeCapexFromFilings(rows, indexAnnualFilings(filings));
  const filled = (merged.length - rows.length) / 2;
  if (filled > 0) console.log(`[sec] ${symbol}: filled ${filled} capex gaps from the filings via Finnhub`);
  return merged;
}

// —— Building a company's rows from the SEC ——
// The one place the facts file is downloaded and normalised, for a person's
// first visit (then stored) and for a crawler's (then only cached, below).
type Built =
  | { kind: "rows"; rows: FinancialRow[]; suppression: { items: LineItem[]; reason: string } | null }
  | { kind: "none"; reason: NoFinancialsReason }
  | { kind: "missing" };

async function buildFromSec(cik: string, symbol: string, sic: string | null | undefined): Promise<Built> {
  let facts: CompanyFacts;
  try {
    facts = await fetchCompanyFacts(cik);
  } catch (err) {
    if (err instanceof NoSecDataError) return { kind: "missing" };
    throw err;
  }
  const { rows: secRows, suppression } = normalizeCompanyFacts(facts, { sic });
  // Banks and insurers have capex suppressed on purpose; do not go looking for
  // a figure we have decided not to show.
  const rows = suppression?.items.includes("capex") ? secRows : await fillCapexGaps(symbol, secRows);
  // Say why there's nothing, rather than showing an empty table.
  if (rows.length === 0) return { kind: "none", reason: isIfrsFiler(facts) ? "ifrs" : "no-annual" };
  return { kind: "rows", rows, suppression };
}

// —— Crawlers: figures from a 30-day cache, never stored ——
// A crawler's visit doesn't put a company in the database. Before 25 November
// 2026 it did: crawlers following the screener's links stored 4,249 companies
// on 15 and 16 November, about 2.6 million rows and 94% of sec_financials,
// which took the database past the free plan's 500 MB.
//
// Instead a crawler's figures are kept in the server's cache for 30 days,
// keyed by the company and its newest filing (the same stamp the database
// keeps, so a new filing or a new normaliser version is a new entry). Filled
// from the database when a person has stored the company and it's current,
// otherwise from the SEC. So Google sees the same figures as people, a company
// nobody opens drops out of the cache by itself, and a crawler reads
// sec_financials at most once a month per company. Failures throw and aren't
// cached.
async function crawlerBuildRaw(cik: string, symbol: string, stamp: string, sic: string | null): Promise<Built> {
  const stored = await getStoredCompany(cik);
  if (stored && stored.latestAccession === stamp) {
    const rows = await getStoredFinancials(cik);
    if (rows.length > 0) return { kind: "rows", rows, suppression: suppressedItems(stored.filerType) };
  }
  return buildFromSec(cik, symbol, sic);
}

const crawlerBuild = unstable_cache(crawlerBuildRaw, ["crawlerFinancials", "v1"], { revalidate: 30 * 24 * 60 * 60 });

// CRAWLER_FIGURES=off: crawlers get only what a person has stored, and no
// figures otherwise, with no use of the cache. The fallback if Vercel's cache
// allowance turns out to be the tighter limit.
function crawlerFiguresOff(): boolean {
  return process.env.CRAWLER_FIGURES === "off";
}

export type FinancialsOptions = {
  // A crawler's visit (lib/research/crawler.ts): never writes to the database.
  crawler?: boolean;
};

// Thrown for a crawler when CRAWLER_FIGURES=off and no person has stored the
// company: the page leaves the figures out without a "try again".
export class FiguresSkippedError extends Error {}

export async function getCompanyFinancials(symbolRaw: string, options: FinancialsOptions = {}): Promise<CompanyFinancials | null> {
  const symbol = symbolRaw.trim().toUpperCase();
  const ref = await lookupCik(symbol);
  // No CIK means no SEC filer under that symbol — an ETF, an index, a crypto
  // pair, or a foreign listing. Not an error: those pages still work, just with
  // a price chart and the conversation and none of the SEC tabs.
  if (!ref) return null;

  const submissions = await getSubmissions(ref.cik);
  const filerKind = filerKindFromSic(submissions?.sic);
  const newest = submissions ? latestFiling(submissions, ["10-K", "10-Q"]) : null;
  const exchange = exchangeOf(submissions, symbol);
  const latestAnnual = submissions ? latestFiling(submissions, ANNUAL_FORMS) : null;
  const fromSubmissions = {
    cik: ref.cik,
    symbol: ref.symbol,
    name: submissions?.name ?? ref.name,
    sic: submissions?.sic ?? null,
    sicDescription: submissions?.sicDescription ?? null,
    fiscalYearEnd: submissions?.fiscalYearEnd ?? null,
    filerKind,
    exchange,
    latestAnnual,
    latestFiling: newest,
  };

  if (options.crawler) {
    const stamp = newest ? accessionStamp(newest.accession) : "none";
    if (crawlerFiguresOff()) {
      const stored = await getStoredCompany(ref.cik);
      const rows = stored && stored.latestAccession === stamp ? await getStoredFinancials(ref.cik) : [];
      if (!stored || rows.length === 0) throw new FiguresSkippedError(`${symbol}: no stored figures for a crawler`);
      return { ...fromSubmissions, filerKind: stored.filerType, suppression: suppressedItems(stored.filerType), rows, source: "store" };
    }
    const built = await crawlerBuild(ref.cik, ref.symbol, stamp, submissions?.sic ?? null);
    if (built.kind === "missing") return null;
    if (built.kind === "none") throw new NoFinancialsError(noFinancialsMessage(built.reason, fromSubmissions.name), built.reason);
    return { ...fromSubmissions, suppression: built.suppression, rows: built.rows, source: "sec" };
  }

  const stored = await getStoredCompany(ref.cik);
  const upToDate = Boolean(stored && newest && stored.latestAccession === accessionStamp(newest.accession));

  if (stored && upToDate) {
    const rows = await getStoredFinancials(ref.cik);
    if (rows.length > 0) {
      return {
        cik: ref.cik,
        symbol: stored.symbol,
        name: stored.name,
        sic: stored.sic,
        sicDescription: stored.sicDescription,
        fiscalYearEnd: stored.fiscalYearEnd,
        filerKind: stored.filerType,
        suppression: suppressedItems(stored.filerType),
        rows,
        source: "store",
        exchange,
        latestAnnual,
        latestFiling: newest,
      };
    }
  }

  // Either we have never seen this company, or it has filed since we last
  // looked. Download the facts once and normalise.
  let built: Built;
  try {
    built = await buildFromSec(ref.cik, ref.symbol, submissions?.sic);
  } catch (err) {
    // A transient SEC failure should not lose whatever is already stored.
    const fallback = await getStoredFinancials(ref.cik);
    if (fallback.length > 0 && stored) {
      return {
        cik: ref.cik,
        symbol: stored.symbol,
        name: stored.name,
        sic: stored.sic,
        sicDescription: stored.sicDescription,
        fiscalYearEnd: stored.fiscalYearEnd,
        filerKind: stored.filerType,
        suppression: suppressedItems(stored.filerType),
        rows: fallback,
        source: "store",
        exchange,
        latestAnnual,
        latestFiling: newest,
      };
    }
    throw err;
  }

  if (built.kind === "missing") return null;
  if (built.kind === "none") throw new NoFinancialsError(noFinancialsMessage(built.reason, submissions?.name ?? ref.name), built.reason);
  const { rows, suppression } = built;

  await upsertCompany({
    cik: ref.cik,
    symbol: ref.symbol,
    name: submissions?.name ?? ref.name,
    sic: submissions?.sic ?? null,
    sicDescription: submissions?.sicDescription ?? null,
    fiscalYearEnd: submissions?.fiscalYearEnd ?? null,
    filerType: filerKind,
    latestAccession: newest ? accessionStamp(newest.accession) : null,
  });
  await saveFinancials(ref.cik, rows);

  return {
    cik: ref.cik,
    symbol: ref.symbol,
    name: submissions?.name ?? ref.name,
    sic: submissions?.sic ?? null,
    sicDescription: submissions?.sicDescription ?? null,
    fiscalYearEnd: submissions?.fiscalYearEnd ?? null,
    filerKind,
    suppression,
    rows,
    source: "sec",
    exchange,
    latestAnnual,
    latestFiling: newest,
  };
}

export { normalizeCompanyFacts, pick } from "@/lib/sec/normalize";
export type { FinancialRow, FiscalPeriod } from "@/lib/sec/normalize";
export type { LineItem, FilerKind } from "@/lib/sec/concepts";
