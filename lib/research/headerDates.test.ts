// The research header's two dates (components/company/CompanyHeader.tsx,
// 17 December 2026): the price's, to the minute, and the figures' filing.

import { describe, expect, it } from "vitest";
import { filingLabel, priceTimeLabel } from "@/components/company/CompanyHeader";

// 4:00 pm New York time on 16 December 2026 is 21:00 UTC.
const CLOSE_DEC_16 = Date.UTC(2026, 11, 16, 21, 0) / 1000;

describe("the price's date", () => {
  it("gives the time of the last trade, and the day when it isn't today", () => {
    expect(priceTimeLabel(CLOSE_DEC_16, new Date("2026-12-16T22:00:00Z"))).toBe("Price at 4:00 pm ET today");
    expect(priceTimeLabel(CLOSE_DEC_16, new Date("2026-12-17T15:00:00Z"))).toBe("Price at 4:00 pm ET, Dec 16");
  });

  it("says when a price is days old, so it can't pass for current", () => {
    const nov18 = Date.UTC(2026, 10, 18, 21, 0) / 1000;
    expect(priceTimeLabel(nov18, new Date("2026-12-16T15:00:00Z"))).toBe("Price at 4:00 pm ET, Nov 18: no newer price available");
  });
});

describe("the figures' date", () => {
  it("names the filing, its period and the day it was filed", () => {
    expect(filingLabel({ form: "10-Q", filed: "2026-10-31", reportDate: "2026-09-27" })).toBe("Figures from the 10-Q for the quarter ended Sep 27, 2026, filed Oct 31, 2026");
    expect(filingLabel({ form: "10-K", filed: "2026-10-30", reportDate: "2026-09-26" })).toBe("Figures from the 10-K for the year ended Sep 26, 2026, filed Oct 30, 2026");
  });
});
