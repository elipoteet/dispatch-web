// The starting screens' rules for changes too large to read on their own
// (screens.ts, 17 December 2026), and one row per company on the page.

import { describe, expect, it } from "vitest";
import { conditions } from "@/lib/screener/filters";
import { onePerCompany } from "@/lib/screener/query";
import { STARTING_BASE, isOutlier, outlierLine, startingScreen, type StartFigures } from "@/lib/screener/screens";

const figures = (values: Record<string, number | null>, extra: Partial<StartFigures> = {}): StartFigures => ({ values, netIncome: null, sharesNow: null, sharesPrior: null, ...extra });

describe("a starting base for the growth and margin screens", () => {
  it("asks for $100 million of revenue where the change starts", () => {
    for (const slug of ["fast-growth-already-profitable", "fast-growth-still-losing-money", "rule-of-40"]) {
      expect(conditions(startingScreen(slug)!.filters)).toContainEqual({ op: "gte", column: "revenue_prior", value: STARTING_BASE });
    }
    const margins = conditions(startingScreen("margins-widening")!.filters);
    expect(margins).toContainEqual({ op: "gte", column: "revenue_3y_back", value: STARTING_BASE });
    // From a loss, a change in points measures the loss (Teladoc, Bakkt).
    expect(margins).toContainEqual({ op: "gte", column: "operating_margin_3y_back", value: 0 });
    // Ten years back too (QXO, from $27.6 million).
    expect(conditions(startingScreen("revenue-up-ten-years-in-a-row")!.filters)).toContainEqual({ op: "gte", column: "revenue_10y_back", value: STARTING_BASE });
  });
});

describe("Eli's review, 17 December 2026", () => {
  it("asks a covered dividend to be a tenth of free cash flow or more", () => {
    // A token dividend is covered by definition (Lumen's 0.3%, NVIDIA's 1%).
    expect(conditions(startingScreen("dividends-covered-by-cash-flow")!.filters)).toContainEqual({ op: "gte", column: "dividends_to_fcf", value: 0.1 });
  });

  it("leaves financials and real estate out of Profits without the cash", () => {
    const sectors = startingScreen("profits-without-the-cash")!.filters.sectors;
    expect(sectors).not.toContain("Financials");
    expect(sectors).not.toContain("Real estate");
    expect(sectors).toContain("Industrials");
    expect(sectors).toContain("Other");
  });
});

describe("flagged changes", () => {
  it("flags each screen's own measure past its threshold, never at it", () => {
    const growth = startingScreen("fast-growth-still-losing-money")!.outlier!;
    expect(isOutlier(growth, 119.25)).toBe(true); // QXO
    expect(isOutlier(growth, 1)).toBe(false);
    expect(isOutlier(growth, null)).toBe(false);
    const issuing = startingScreen("issuing-shares-fast")!.outlier!;
    expect(isOutlier(issuing, 99.45)).toBe(true); // Hyperscale Data
    expect(isOutlier(issuing, 0.5)).toBe(false);
    const buying = startingScreen("buying-back-shares")!.outlier!;
    expect(isOutlier(buying, -0.282)).toBe(true);
    expect(isOutlier(buying, -0.1)).toBe(false);
    expect(isOutlier(startingScreen("margins-widening")!.outlier, 0.519)).toBe(true);
    expect(isOutlier(startingScreen("profits-without-the-cash")!.outlier, -56.4)).toBe(true);
    expect(startingScreen("the-compounder")!.outlier).toBeUndefined();
  });

  it("shows where a flagged change started and ended", () => {
    const growth = startingScreen("fast-growth-already-profitable")!.outlier!;
    expect(outlierLine(growth, figures({ revprior: 56.9e6, revenue: 6.8422e9 }))).toBe("$56.9M to $6.8B");
    expect(outlierLine(growth, figures({ revprior: null, revenue: 6.8422e9 }))).toBeNull();
    const decade = startingScreen("revenue-up-ten-years-in-a-row")!.outlier!;
    expect(isOutlier(decade, 0.735)).toBe(true); // QXO
    expect(outlierLine(decade, figures({ growth10y: 1, revenue: 1024e6 }))).toBe("$1.0M to $1.0B");
    const margin = startingScreen("margins-widening")!.outlier!;
    expect(outlierLine(margin, figures({ margin3y: 0.137, operating: 0.656 }))).toBe("13.7% to 65.6%");
    expect(outlierLine(margin, figures({ margin3y: -35.908, operating: -0.063 }))).toBe("-3,591% to -6.3%");
    const shares = startingScreen("issuing-shares-fast")!.outlier!;
    expect(outlierLine(shares, figures({}, { sharesPrior: 903_000, sharesNow: 90_709_000 }))).toBe("903K to 90.7M shares");
    const cash = startingScreen("profits-without-the-cash")!.outlier!;
    expect(outlierLine(cash, figures({ cashconv: -2 }, { netIncome: 10e6 }))).toBe("profit $10.0M, cash flow -$20.0M");
  });
});

describe("one row per company", () => {
  it("keeps the first row of each company's SEC number", () => {
    const rows = [
      { cik: "0001794669", ticker: "FOUR" },
      { cik: "0001794669", ticker: "FOUR-PA" },
      { cik: "0000320193", ticker: "AAPL" },
    ];
    expect(onePerCompany(rows).map((r) => r.ticker)).toEqual(["FOUR", "AAPL"]);
  });
});
