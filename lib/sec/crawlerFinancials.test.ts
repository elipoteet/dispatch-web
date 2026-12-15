import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// getCompanyFinancials with a crawler and with a person (feat/light-crawlers).
// The SEC, the database and Finnhub are stand-ins; Next's data cache passes
// straight through, with its settings recorded.
const cacheCalls = vi.hoisted(() => [] as { keyParts: string[]; revalidate: number | undefined }[]);
vi.mock("next/cache", () => ({
  unstable_cache: (fn: unknown, keyParts: string[], opts?: { revalidate?: number }) => {
    cacheCalls.push({ keyParts, revalidate: opts?.revalidate });
    return fn;
  },
}));

const sec = vi.hoisted(() => ({
  fetchCompanyFacts: vi.fn(),
  getSubmissions: vi.fn(),
  lookupCik: vi.fn(),
}));
vi.mock("@/lib/sec/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/sec/client")>();
  return { ...real, fetchCompanyFacts: sec.fetchCompanyFacts, getSubmissions: sec.getSubmissions, lookupCik: sec.lookupCik };
});

const store = vi.hoisted(() => ({
  getStoredCompany: vi.fn(),
  getStoredFinancials: vi.fn(),
  saveFinancials: vi.fn(async () => 0),
  upsertCompany: vi.fn(async () => true),
}));
vi.mock("@/lib/sec/store", () => store);
vi.mock("@/lib/providers", () => ({ fetchFinancialsReported: vi.fn(async () => null) }));

const normalized = vi.hoisted(() => ({
  rows: [
    {
      fiscalYear: 2025,
      fiscalPeriod: "FY",
      lineItem: "revenue",
      periodEnd: "2025-12-31",
      value: 100,
      unit: "USD",
      sourceTag: "Revenues",
      accession: "0000000001-26-000001",
      filedAt: "2026-02-01",
      restated: false,
      derived: false,
      source: "sec",
    },
  ],
}));
vi.mock("@/lib/sec/normalize", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/sec/normalize")>();
  return { ...real, normalizeCompanyFacts: vi.fn(() => ({ rows: normalized.rows, filerKind: "operating", suppression: null })) };
});

const { getCompanyFinancials, FiguresSkippedError, accessionStamp } = await import("@/lib/sec");

const NEWEST = "0000000001-26-000009";
const submissions = {
  name: "Acme Corp",
  sic: "3570",
  sicDescription: "Computers",
  fiscalYearEnd: "1231",
  tickers: ["ACME"],
  exchanges: ["Nasdaq"],
  filings: { recent: { form: ["10-Q"], accessionNumber: [NEWEST], filingDate: ["2026-11-01"], reportDate: ["2026-09-30"], primaryDocument: ["q.htm"] } },
};
const storedCompany = (latestAccession: string) => ({
  cik: "0000000001",
  symbol: "ACME",
  name: "Acme Corp",
  sic: "3570",
  sicDescription: "Computers",
  fiscalYearEnd: "1231",
  filerType: "operating",
  latestAccession,
  lastCheckedAt: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  sec.lookupCik.mockResolvedValue({ cik: "0000000001", symbol: "ACME", name: "Acme Corp" });
  sec.getSubmissions.mockResolvedValue(submissions);
  sec.fetchCompanyFacts.mockResolvedValue({ cik: 1, entityName: "Acme", facts: { "us-gaap": { Revenues: {} } } });
  store.getStoredCompany.mockResolvedValue(null);
  store.getStoredFinancials.mockResolvedValue([]);
});
afterEach(() => {
  delete process.env.CRAWLER_FIGURES;
});

describe("getCompanyFinancials for a crawler", () => {
  it("keeps its figures in a 30-day cache keyed by the company and its newest filing", () => {
    const entry = cacheCalls.find((c) => c.keyParts[0] === "crawlerFinancials");
    expect(entry?.revalidate).toBe(30 * 24 * 60 * 60);
  });

  it("builds a company nobody has stored from the SEC, and stores nothing", async () => {
    const fin = await getCompanyFinancials("ACME", { crawler: true });
    expect(fin?.rows).toEqual(normalized.rows);
    expect(sec.fetchCompanyFacts).toHaveBeenCalledTimes(1);
    expect(store.upsertCompany).not.toHaveBeenCalled();
    expect(store.saveFinancials).not.toHaveBeenCalled();
  });

  it("uses a person's stored copy when it's current, without the SEC", async () => {
    store.getStoredCompany.mockResolvedValue(storedCompany(accessionStamp(NEWEST)));
    store.getStoredFinancials.mockResolvedValue(normalized.rows);
    const fin = await getCompanyFinancials("ACME", { crawler: true });
    expect(fin?.rows).toEqual(normalized.rows);
    expect(sec.fetchCompanyFacts).not.toHaveBeenCalled();
    expect(store.saveFinancials).not.toHaveBeenCalled();
  });

  it("rebuilds from the SEC when the stored copy is out of date, still storing nothing", async () => {
    store.getStoredCompany.mockResolvedValue(storedCompany("0000000001-25-000001#n1"));
    await getCompanyFinancials("ACME", { crawler: true });
    expect(sec.fetchCompanyFacts).toHaveBeenCalledTimes(1);
    expect(store.getStoredFinancials).not.toHaveBeenCalled();
    expect(store.upsertCompany).not.toHaveBeenCalled();
    expect(store.saveFinancials).not.toHaveBeenCalled();
  });

  it("with CRAWLER_FIGURES=off, leaves out a company nobody has stored, without the SEC", async () => {
    process.env.CRAWLER_FIGURES = "off";
    await expect(getCompanyFinancials("ACME", { crawler: true })).rejects.toBeInstanceOf(FiguresSkippedError);
    expect(sec.fetchCompanyFacts).not.toHaveBeenCalled();
    expect(store.saveFinancials).not.toHaveBeenCalled();
  });
});

describe("getCompanyFinancials for a person", () => {
  it("stores a company on its first visit, as before", async () => {
    const fin = await getCompanyFinancials("ACME");
    expect(fin?.source).toBe("sec");
    expect(store.upsertCompany).toHaveBeenCalledTimes(1);
    expect(store.saveFinancials).toHaveBeenCalledWith("0000000001", normalized.rows);
  });

  it("reads a current stored copy and writes nothing", async () => {
    store.getStoredCompany.mockResolvedValue(storedCompany(accessionStamp(NEWEST)));
    store.getStoredFinancials.mockResolvedValue(normalized.rows);
    const fin = await getCompanyFinancials("ACME");
    expect(fin?.source).toBe("store");
    expect(sec.fetchCompanyFacts).not.toHaveBeenCalled();
    expect(store.saveFinancials).not.toHaveBeenCalled();
  });
});
