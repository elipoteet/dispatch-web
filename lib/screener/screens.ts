// The starting screens: each a named set of filters, worded as a plain
// description of what it finds, never as a pick, with one line on why
// investors look at that, written as a fact about the measure. All their
// definitions live here. Pure.
//
// From the addendum of 7 November 2026 (docs/phase-eleven/phase-eleven-screens.md),
// grouped under the question each answers. Its thresholds were starting
// points, tuned to round numbers so each screen finds roughly 15 to 150
// companies, against the addendum's first thresholds where they differ.
// Counts from the published run of 9 November 2026, after Eli's review
// (buybacks gained a $500M revenue floor; New England's fell to $100M):
//   High return on capital          ROIC 25%+ (20%), revenue $500M+          96
//   Revenue up ten years in a row   10 years, revenue $2B+ (no floor)        130
//   Strong free cash flow           FCF margin 25%+, revenue $1B+            116
//   Fast growth, already profitable growth 20%+, op. margin 10%+, $200M+    136
//   Rule of 40                      40%+, technology, revenue $200M+         113
//   Margins widening                10+ points (5), revenue $2B+ ($200M)     125
//   Fast growth, still losing money growth 30%+, net loss, $100M+           128
//   Buying back shares              shares down 6%+ (3%), positive FCF, $500M+  88
//   Dividends covered by cash flow  40% of FCF or less (60%), $10B+ ($500M) 130
//   More cash than debt             more cash than debt, positive FCF, $1B+  141
//   Profits without the cash        net profit, conversion 0.5× or less, $200M+  77
//   Issuing shares fast             shares up 30%+ (10%), revenue $100M+     130
//   Based in New England            six states, revenue $100M+ (no floor)   178
//
// On 17 December 2026, after an outside review (Outlier, below), the growth
// and margin screens gained a starting base of $100 million and "Margins
// widening" a starting margin of 0% or more. Counts from a dry run on that
// day's filings: Fast growth, already profitable 143; Rule of 40 118;
// Margins widening 44; Fast growth, still losing money 93; Buying back
// shares 88 (Shift4's share count, another class's, is n/a). The others
// moved only with the night's filings.
//
// Bounds are inclusive, as the filter boxes are ("25% or more"). Where a
// title says "more than", "losing" or "positive", the strict reading and the
// inclusive one pick the same companies: no company's net margin, free cash
// flow margin or net cash is exactly zero (checked 6 and 7 November 2026).
//
// Each has its own page, /screener/{slug}, indexable, with a title and
// description from its name and why line, sorted by its own measure. Stage C's
// six addresses that no longer exist redirect to /screener (next.config.ts).

import { NEW_ENGLAND, SECTOR_OPTIONS, formatFigure, sameFilters, type Filters, type Order, type RangeFilter, type SortKey } from "@/lib/screener/filters";
import { formatMoney } from "@/lib/research/format";

export const SCREEN_GROUPS = [
  { key: "quality", label: "Quality", question: "Is this a strong business?" },
  { key: "growth", label: "Growth", question: "Is it getting bigger, and does it pay off?" },
  { key: "returns", label: "Shareholder returns", question: "Where does the cash go?" },
  { key: "balance", label: "Balance sheet", question: "Could it ride out a bad year?" },
  { key: "scrutiny", label: "Read closely", question: "Things investors check before trusting the numbers." },
  { key: "home", label: "Close to home", question: "Companies based in one region." },
] as const;

export type ScreenGroup = (typeof SCREEN_GROUPS)[number]["key"];

export type StartingScreen = {
  slug: string;
  // "favorite" is Eli's own screen, shown alone at the top of the opening
  // page, apart from the grouped screens.
  group: ScreenGroup | "favorite";
  // Shown above the title where it isn't the group's.
  kicker?: string;
  title: string;
  // One line under the title on the opening page, about eight words.
  description: string;
  // Why investors look at this: a fact about the measure, never advice.
  // Shown under the title on the screen's own page.
  why: string | null;
  filters: Filters;
  sort: SortKey;
  order: Order;
  // Past this point a figure is shown with where it started (outliers below).
  outlier?: Outlier;
};

// —— Changes too large to read on their own (17 December 2026) ——
// An outside review found the screens topped by figures that looked broken:
// QXO's revenue up 11,925%, Bakkt's margin up 3,585 points, Hyperscale
// Data's share count up 9,945%. Most were real, and all described a start
// rather than a business: QXO's $57 million of sales before its first
// acquisition, Bakkt's 2022 margin of -3,591% on $55 million of sales (an
// impairment), a share count of 903,000 after reverse splits. Two rules:
// - The growth and margin screens ask for a starting base of $100 million
//   (STARTING_BASE): below it a launch, one contract or one acquisition
//   multiplies sales. It's also the screener's own default floor ("Build
//   your own"), and it moved only 3 of 145 companies out of "Fast growth,
//   already profitable" (31 of 124 from "still losing money").
//   "Margins widening" also asks for a margin of 0% or more at the start:
//   from a loss, a change in points measures the loss, not a widening.
// - Past a screen's threshold a figure stays in the ranking, flagged, with
//   its start and end beside it, and the screen says what usually causes a
//   change that size. Thresholds sit past the ordinary range of each
//   measure: revenue more than doubling (or growing over 40% a year for ten
//   years, about 29 times over), a margin up more than 30 points
//   (the 90th percentile of the screen, 28 points), a share count more
//   than doubling or down more than a fifth in a year, cash flow negative
//   and larger than the profit.
// After Eli's review the same day: the ten-year screen asks for the same
// $100 million base ten years back (QXO's $27.6 million topped it; 7 of 128
// companies leave), "Dividends covered" asks for a payout of at least a
// tenth of free cash flow (Lumen's 0.3% and NVIDIA's 1% topped it: a token
// dividend is covered by definition; 24 of 135 leave), and "Profits without
// the cash" leaves out financials and real estate, where loans made or
// bought count as operating cash flow (PennyMac, Rithm, Safehold, and
// Katapult, moved to Financials in sectorCorrections.ts).
export const STARTING_BASE = 1e8;

export type Outlier = {
  // The measure tested, as stored (fractions; cash conversion as a ratio).
  param: "growth1y" | "growth10y" | "marginchange" | "shares" | "cashconv";
  above?: number;
  below?: number;
  // What the flag says causes a change this size. Shown under the table.
  note: string;
};

const GROWTH_OUTLIER: Outlier = {
  param: "growth1y",
  above: 1,
  note: "Revenue more than doubled in a year. That usually means an acquisition or a new product’s first full year, so it’s shown with the year before.",
};

export function isOutlier(o: Outlier | undefined, value: number | null): boolean {
  if (!o || value == null) return false;
  return (o.above != null && value > o.above) || (o.below != null && value < o.below);
}

// What a flagged figure started from and ended at, for the line under it:
// "$56.9M to $6.8B", "-3,591% to -6.3%", "903K to 90.7M shares", "profit
// $12.0M, cash flow -$677M". Null when a figure behind it is missing.
export type StartFigures = {
  values: Record<string, number | null>;
  netIncome: number | null;
  sharesNow: number | null;
  sharesPrior: number | null;
};

function shareCount(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${Math.round(n / 1e3).toLocaleString("en-US")}K`;
  return Math.round(n).toLocaleString("en-US");
}

const asPercent = (fraction: number) => formatFigure({ unit: "percent", signed: false } as RangeFilter, fraction);

export function outlierLine(o: Outlier, r: StartFigures): string | null {
  const v = r.values;
  if (o.param === "growth1y") {
    return v.revprior != null && v.revenue != null ? `${formatMoney(v.revprior)} to ${formatMoney(v.revenue)}` : null;
  }
  if (o.param === "growth10y") {
    const then = v.rev10y ?? (v.growth10y != null && v.revenue != null ? v.revenue / Math.pow(1 + v.growth10y, 10) : null);
    return then != null && v.revenue != null ? `${formatMoney(then)} to ${formatMoney(v.revenue)}` : null;
  }
  if (o.param === "marginchange") {
    return v.margin3y != null && v.operating != null ? `${asPercent(v.margin3y)} to ${asPercent(v.operating)}` : null;
  }
  if (o.param === "shares") {
    return r.sharesPrior != null && r.sharesNow != null ? `${shareCount(r.sharesPrior)} to ${shareCount(r.sharesNow)} shares` : null;
  }
  if (r.netIncome == null || v.cashconv == null) return null;
  return `profit ${formatMoney(r.netIncome)}, cash flow ${formatMoney(v.cashconv * r.netIncome)}`;
}

const F = (ranges: Filters["ranges"], extra: Partial<Omit<Filters, "ranges">> = {}): Filters => ({
  ranges,
  sectors: extra.sectors ?? [],
  states: extra.states ?? [],
  dividend: extra.dividend ?? false,
});

export const STARTING_SCREENS: readonly StartingScreen[] = [
  // —— Eli's favorite screen (14 November 2026) ——
  // A set of filters like every other screen, sorted by a column, with no
  // highlighting: it finds strong companies, not cheap ones, and says so.
  {
    slug: "the-compounder",
    group: "favorite",
    kicker: "Eli's favorite screen",
    title: "The Compounder",
    description: "High returns on capital, steady growth, strong cash flow and little debt.",
    why: "The one I'd start with. Businesses that earn a lot on the money tied up in them, grow every year, and pay their own way. It finds strong companies, not cheap ones, so check what the price assumes before forming a view.",
    filters: F({
      revenue: { min: 5e8, max: null },
      growth3y: { min: 8, max: null },
      fcf: { min: 15, max: null },
      roic: { min: 20, max: null },
      ndfcf: { min: null, max: 2 },
    }),
    sort: "roic",
    order: "desc",
  },
  // —— Quality ——
  {
    slug: "high-return-on-capital",
    group: "quality",
    title: "High return on capital",
    description: "Earns a lot on the money tied up in it.",
    why: "Earns a lot on the money tied up in it, so it can grow without needing much more. Many long-term investors start here.",
    filters: F({ revenue: { min: 5e8, max: null }, roic: { min: 25, max: null } }),
    sort: "roic",
    order: "desc",
  },
  {
    slug: "revenue-up-ten-years-in-a-row",
    group: "quality",
    title: "Revenue up ten years in a row",
    description: "Sales grew every year for a decade.",
    why: "Sales grew every year for a decade, through 2020 and everything since.",
    filters: F({ revenue: { min: 2e9, max: null }, years: { min: 10, max: null }, rev10y: { min: STARTING_BASE, max: null } }),
    sort: "growth10y",
    order: "desc",
    outlier: {
      param: "growth10y",
      above: 0.4,
      note: "Revenue up more than 40% a year for ten years, about 29 times over. That usually means acquisitions or a very small start, so it’s shown with revenue ten years earlier.",
    },
  },
  {
    slug: "strong-free-cash-flow",
    group: "quality",
    title: "Strong free cash flow",
    description: "Keeps a large share of every sale as cash.",
    why: "Keeps a large share of every sale as cash after running and reinvesting in the business.",
    filters: F({ revenue: { min: 1e9, max: null }, fcf: { min: 25, max: null } }),
    sort: "fcf",
    order: "desc",
  },
  // —— Growth ——
  {
    slug: "fast-growth-already-profitable",
    group: "growth",
    title: "Fast growth, already profitable",
    description: "Growing quickly without losing money to do it.",
    why: "Growing quickly without losing money to do it.",
    filters: F({ revenue: { min: 2e8, max: null }, growth1y: { min: 20, max: null }, operating: { min: 10, max: null }, revprior: { min: STARTING_BASE, max: null } }),
    sort: "growth1y",
    order: "desc",
    outlier: GROWTH_OUTLIER,
  },
  {
    slug: "rule-of-40",
    group: "growth",
    title: "Rule of 40",
    description: "Growth plus free cash flow margin of 40% or more.",
    why: "A common yardstick for software: growth plus free cash flow margin adds up to 40% or more.",
    filters: F({ revenue: { min: 2e8, max: null }, rule40: { min: 40, max: null }, revprior: { min: STARTING_BASE, max: null } }, { sectors: ["Technology"] }),
    sort: "rule40",
    order: "desc",
    outlier: GROWTH_OUTLIER,
  },
  {
    slug: "margins-widening",
    group: "growth",
    title: "Margins widening",
    description: "Each dollar of sales earns more than three years ago.",
    why: "Each new dollar of sales is earning more than it did three years ago.",
    filters: F({ revenue: { min: 2e9, max: null }, marginchange: { min: 10, max: null }, rev3y: { min: STARTING_BASE, max: null }, margin3y: { min: 0, max: null } }),
    sort: "marginchange",
    order: "desc",
    outlier: {
      param: "marginchange",
      above: 0.3,
      note: "Operating margin up more than 30 points in three years. That usually means a one-off in the earlier year, a business sold or bought, or a change in how revenue is reported, so it’s shown with the margin it started from.",
    },
  },
  {
    slug: "fast-growth-still-losing-money",
    group: "growth",
    title: "Fast growth, still losing money",
    description: "Earlier-stage companies, not yet profitable.",
    why: "Earlier-stage companies. The question is when, or whether, profit follows.",
    filters: F({ revenue: { min: 1e8, max: null }, growth1y: { min: 30, max: null }, net: { min: null, max: 0 }, revprior: { min: STARTING_BASE, max: null } }),
    sort: "growth1y",
    order: "desc",
    outlier: GROWTH_OUTLIER,
  },
  // —— Shareholder returns ——
  {
    slug: "buying-back-shares",
    group: "returns",
    title: "Buying back shares",
    description: "Fewer shares, so each one owns more.",
    why: "Fewer shares means each remaining one owns more of the company.",
    filters: F({ revenue: { min: 5e8, max: null }, fcf: { min: 0, max: null }, shares: { min: null, max: -6 } }),
    sort: "shares",
    order: "asc",
    outlier: {
      param: "shares",
      below: -0.2,
      note: "Share count down more than a fifth in a year. Buybacks rarely do that alone: it can also be shares of another class no longer counted, or a large holder bought out, so it’s shown with both counts.",
    },
  },
  {
    slug: "dividends-covered-by-cash-flow",
    group: "returns",
    title: "Dividends covered by cash flow",
    description: "Pays its dividend with room to spare.",
    why: "Pays its dividend out of free cash flow with room to spare if a year goes badly.",
    filters: F({ revenue: { min: 1e10, max: null }, divfcf: { min: 10, max: 40 } }, { dividend: true }),
    sort: "divfcf",
    order: "asc",
  },
  // —— Balance sheet ——
  {
    slug: "more-cash-than-debt",
    group: "balance",
    title: "More cash than debt",
    description: "Holds more cash than it owes.",
    why: "Holds more cash and short-term investments than it owes.",
    filters: F({ revenue: { min: 1e9, max: null }, fcf: { min: 0, max: null }, netcash: { min: 0, max: null } }),
    sort: "netcash",
    order: "desc",
  },
  // —— Read closely ——
  {
    slug: "profits-without-the-cash",
    group: "scrutiny",
    title: "Profits without the cash",
    description: "Reported profit isn't turning into cash.",
    why: "Reported profit isn't turning into cash. Sometimes it's timing, sometimes accounting. Worth knowing which.",
    filters: F({ revenue: { min: 2e8, max: null }, net: { min: 0, max: null }, cashconv: { min: null, max: 0.5 } }, { sectors: SECTOR_OPTIONS.filter((s) => s !== "Financials" && s !== "Real estate") }),
    sort: "cashconv",
    order: "asc",
    outlier: {
      param: "cashconv",
      below: -1,
      note: "Cash flowed out by more than the whole profit. At lenders and mortgage companies that’s often loans made to be sold, which count as operating cash flow, so it’s shown with both figures.",
    },
  },
  {
    slug: "issuing-shares-fast",
    group: "scrutiny",
    title: "Issuing shares fast",
    description: "New shares split ownership more ways.",
    why: "New shares split ownership more ways. Investors check what the money paid for.",
    filters: F({ revenue: { min: 1e8, max: null }, shares: { min: 30, max: null } }),
    sort: "shares",
    order: "desc",
    outlier: {
      param: "shares",
      above: 1,
      note: "Share count more than doubled in a year. That usually means a large share sale, a deal paid in shares, a first listing (IPO) or a change in share classes, so it’s shown with both counts.",
    },
  },
  // —— Close to home ——
  {
    slug: "based-in-new-england",
    group: "home",
    title: "Based in New England",
    description: "Headquartered in the six New England states.",
    why: null,
    filters: F({ revenue: { min: 1e8, max: null } }, { states: [...NEW_ENGLAND] }),
    sort: "revenue",
    order: "desc",
  },
];

// Stage C's six screens, retired 7 November 2026; their addresses redirect
// to /screener (next.config.ts). more-cash-than-debt kept its address.
export const RETIRED_SCREENS = [
  "revenue-up-20-cash-flow-positive",
  "share-count-shrinking",
  "gross-margin-above-70",
  "losing-money-revenue-up-30",
  "revenue-falling",
] as const;

export const FAVORITE_SCREEN = STARTING_SCREENS.find((s) => s.group === "favorite")!;
export const GROUPED_SCREENS: readonly StartingScreen[] = STARTING_SCREENS.filter((s) => s.group !== "favorite");

export function startingScreen(slug: string): StartingScreen | undefined {
  return STARTING_SCREENS.find((s) => s.slug === slug);
}

// A link whose filters are exactly a starting screen's gets that screen's title.
export function matchingScreen(filters: Filters): StartingScreen | undefined {
  return STARTING_SCREENS.find((s) => sameFilters(s.filters, filters));
}

// The page's meta description: what it finds, then why.
export function screenDescription(s: StartingScreen, sentence: string): string {
  return s.why ? `${sentence} ${s.why}` : sentence;
}
