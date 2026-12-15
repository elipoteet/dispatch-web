import { beforeEach, describe, expect, it, vi } from "vitest";

// The Earnings tab for a crawler skips the SEC release reads (feat/light-crawlers).
const filings = [
  { accession: "0000000001-26-000001", filed: "2026-10-30" },
  { accession: "0000000001-26-000002", filed: "2026-07-30" },
];
vi.mock("@/lib/sec/client", () => ({
  getSubmissions: vi.fn(async () => ({})),
  earningsReleaseFilings: vi.fn(() => filings),
}));
const releases = vi.hoisted(() => ({
  readEarningsRelease: vi.fn(async () => ({ url: "https://www.sec.gov/x.htm", candidates: [] })),
}));
vi.mock("@/lib/sec/releases", () => releases);
vi.mock("@/lib/providers", () => ({ fetchEarningsSurprises: vi.fn(async () => null) }));
vi.mock("@/lib/research/splitData", () => ({
  loadSplitSteps: vi.fn(async () => ({ status: "ok", steps: [] })),
}));

import { loadEarnings } from "@/lib/research/earningsPage";
import type { CompanyPage } from "@/lib/research/company";

function company(crawler: boolean): CompanyPage {
  return {
    symbol: "TEST",
    cik: "0000000001",
    crawler,
    fiscalYearEnd: "1231",
    profile: null,
    quote: null,
    nextEarnings: null,
    financials: {
      rows: [
        { fiscalYear: 2026, fiscalPeriod: "Q3", lineItem: "revenue", periodEnd: "2026-09-30", value: 100, unit: "USD" },
      ],
    },
  } as unknown as CompanyPage;
}

describe("loadEarnings", () => {
  beforeEach(() => releases.readEarningsRelease.mockClear());

  it("reads the releases for a person", async () => {
    const data = await loadEarnings(company(false));
    expect(releases.readEarningsRelease).toHaveBeenCalledTimes(2);
    expect(data?.newestRelease).toEqual({ filed: "2026-10-30", url: "https://www.sec.gov/x.htm" });
  });

  it("reads no release for a crawler and claims nothing about one", async () => {
    const data = await loadEarnings(company(true));
    expect(releases.readEarningsRelease).not.toHaveBeenCalled();
    expect(data).not.toBeNull();
    expect(data?.newestRelease).toBeNull();
    expect(data?.upcoming).toBeNull();
  });
});
