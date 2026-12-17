import { describe, expect, it } from "vitest";
import {
  FIX_RULE,
  applyAnnualReportFix,
  applyNetIncomeFix,
  dropUntrusted,
  untrustedFiling,
  isCommodityOrCryptoFund,
  medians,
  needsAnnualReportFix,
  type AnnualFix,
  profileRow,
  reusableFix,
  screenerRow,
  minPublishRows,
  publishDecision,
  type NetIncomeFix,
  applyInterestFix,
  needsInterestFix,
  needsStatementRead,
  reusableInterestFix,
  reusableStatementRead,
  statementContext,
  statementFiling,
  STATEMENT_RULE,
  type StatementRead,
} from "@/lib/screener/rows";
import { annualReportFact, type Assembled, type CompanyYear, type Picked } from "@/lib/screener/assemble";
import { computeMetrics, METRICS } from "@/lib/screener/metrics";

const p = (val: number, accn: string, tag = "Tag", end = "2025-12-31"): Picked => ({ val, end, tag, accn });

function year(values: CompanyYear["values"], inconsistent: CompanyYear["inconsistent"] = [], end = "2025-12-31"): CompanyYear {
  return { periodStart: "2025-01-01", periodEnd: end, values, inconsistent };
}

// Tesla's 2025, as the frames give it: revenue and cash flow from the 10-K,
// net income from the proxy statement filed in October 2026.
const TESLA = year({
  revenue: p(94_827_000_000, "10K-2026"),
  operating_cash_flow: p(15_000_000_000, "10K-2026"),
  net_income: p(3_855_000_000, "DEF14A-2026", "NetIncomeLoss"),
});

describe("needsAnnualReportFix", () => {
  it("is needed when net income came from another filing than cash flow", () => {
    expect(needsAnnualReportFix(TESLA)).toBe(true);
  });

  it("isn't needed when it all came from the 10-K", () => {
    expect(needsAnnualReportFix(year({ revenue: p(1, "K"), operating_cash_flow: p(1, "K"), net_income: p(1, "K") }))).toBe(false);
  });

  it("is needed when the units rules left net income n/a", () => {
    expect(needsAnnualReportFix(year({ revenue: p(1, "K") }, ["net_income"]))).toBe(true);
    expect(needsAnnualReportFix(null)).toBe(false);
  });
});

describe("applyNetIncomeFix", () => {
  const company: Assembled = {
    cik: 1318605,
    name: "Tesla, Inc.",
    latest: TESLA,
    prior: null,
    balance: {},
    revenueHistory: [],
    revenueHistoryInconsistent: [],
    threeYearsBack: null,
  };
  const fix: NetIncomeFix = { frames: "DEF14A-2026", end: "2025-12-31", val: 3_794_000_000, accn: "10K-2026" };

  it("puts the 10-K's figure in place of the proxy's", () => {
    const fixed = applyNetIncomeFix(company, "NetIncomeLoss", fix);
    expect(fixed.latest.values.net_income).toEqual({ val: 3_794_000_000, end: "2025-12-31", tag: "NetIncomeLoss", accn: "10K-2026" });
    expect(company.latest.values.net_income?.val).toBe(3_855_000_000); // the original is untouched
  });

  it("clears an n/a the units rules left, now the 10-K has spoken", () => {
    const fixed = applyNetIncomeFix({ ...company, latest: year({ revenue: p(1, "K") }, ["net_income"]) }, "NetIncomeLoss", fix);
    expect(fixed.latest.inconsistent).toEqual([]);
    expect(fixed.latest.values.net_income?.val).toBe(3_794_000_000);
  });

  it("keeps the frames figure when the 10-K has none under that tag, and remembers that", () => {
    const none: NetIncomeFix = { frames: "DEF14A-2026", end: "2025-12-31", val: null, accn: null };
    expect(applyNetIncomeFix(company, "NetIncomeLoss", none).latest.values.net_income?.val).toBe(3_855_000_000);
    expect(reusableFix(none, TESLA)).toBe(none);
  });

  it("ignores a fix for another year", () => {
    expect(applyNetIncomeFix(company, "NetIncomeLoss", { ...fix, end: "2024-12-31" }).latest.values.net_income?.val).toBe(3_855_000_000);
  });
});

describe("reusableFix", () => {
  const fix: NetIncomeFix = { frames: "DEF14A-2026", end: "2025-12-31", val: 3_794_000_000, accn: "10K-2026", rule: FIX_RULE };
  it("reuses last night's answer while the frames still hold the same filing", () => {
    expect(reusableFix(fix, TESLA)).toBe(fix);
  });
  it("asks again once the frames hold a newer filing or year", () => {
    expect(reusableFix(fix, year({ net_income: p(1, "DEF14A-2027") }))).toBeUndefined();
    expect(reusableFix(fix, year({ net_income: p(1, "DEF14A-2026") }, [], "2026-12-31"))).toBeUndefined();
  });
  it("asks again for a fix from before the 10-K-first rule that didn't come from the year's own 10-K", () => {
    const old = { frames: "DEF14A-2026", end: "2025-12-31", val: 1, accn: "10Q-2026" };
    expect(reusableFix(old, TESLA)).toBeUndefined();
    expect(reusableFix({ ...old, accn: "10K-2026" }, TESLA)).toEqual({ ...old, accn: "10K-2026" });
  });
});

// JAKKS Pacific, 2025: revenue from its first-quarter 2026 10-Q, which tagged
// the first quarter of 2025 with the whole year's dates.
const JAKKS = year({
  revenue: p(113_253_000, "10Q-2026", "RevenueFromContractWithCustomerExcludingAssessedTax"),
  operating_cash_flow: p(50_000_000, "10K-2026"),
  net_income: p(20_000_000, "10K-2026"),
});

describe("revenue from the 10-K", () => {
  it("is needed when revenue came from another filing than cash flow, or was left n/a", () => {
    expect(needsAnnualReportFix(JAKKS, "revenue")).toBe(true);
    // Net income is also checked against revenue's filing (17 December
    // 2026), so JAKKS's costs one more look at its 10-K, which agrees.
    expect(needsAnnualReportFix(JAKKS, "net_income")).toBe(true);
    expect(needsAnnualReportFix(year({ net_income: p(1, "K") }, ["revenue"]), "revenue")).toBe(true);
    // No cash flow: net income's filing is home.
    expect(needsAnnualReportFix(year({ revenue: p(1, "K"), net_income: p(1, "K") }), "revenue")).toBe(false);
  });

  it("replaces the year's revenue and the matching entries of the revenue history", () => {
    const prior = year({ revenue: p(683_000_000, "10K-2025", "RevenueFromContractWithCustomerExcludingAssessedTax", "2024-12-31") }, [], "2024-12-31");
    const company: Assembled = {
      cik: 1009829,
      name: "JAKKS PACIFIC INC",
      latest: JAKKS,
      prior,
      balance: {},
      revenueHistory: [JAKKS.values.revenue!, prior.values.revenue!, p(711_000_000, "10K-2024", "R", "2023-12-31")],
      revenueHistoryInconsistent: [],
      threeYearsBack: null,
    };
    const fix: AnnualFix = { frames: "10Q-2026", end: "2025-12-31", val: 570_671_000, accn: "10K-2026", rule: FIX_RULE };
    const fixed = applyAnnualReportFix(company, "revenue", "RevenueFromContractWithCustomerExcludingAssessedTax", fix);
    expect(fixed.latest.values.revenue?.val).toBe(570_671_000);
    expect(fixed.revenueHistory.map((r) => r?.val)).toEqual([570_671_000, 683_000_000, 711_000_000]);
    expect(computeMetrics(fixed, "operating").values.revenue_growth_1y).toBeCloseTo(570_671_000 / 683_000_000 - 1);
    expect(company.revenueHistory[0]?.val).toBe(113_253_000); // the original is untouched
  });
});

describe("annualReportFact", () => {
  it("takes the 10-K's figure over a later 10-Q that tagged the same dates", () => {
    const facts = [
      { start: "2025-01-01", end: "2025-12-31", val: 570_671_000, accn: "10K-2026", form: "10-K", filed: "2026-03-01", fy: 2025, fp: "FY" },
      { start: "2025-01-01", end: "2025-12-31", val: 113_253_000, accn: "10Q-2026", form: "10-Q", filed: "2026-05-01", fy: 2026, fp: "Q1" },
    ];
    expect(annualReportFact(facts, "2025-01-01", "2025-12-31")?.val).toBe(570_671_000);
    expect(annualReportFact([facts[1]], "2025-01-01", "2025-12-31")?.val).toBe(113_253_000);
    expect(annualReportFact([{ ...facts[0], form: "DEF 14A" }], "2025-01-01", "2025-12-31")).toBeNull();
  });
});

describe("commodity and crypto funds", () => {
  it("are left out by industry code and name; businesses with the same code stay", () => {
    expect(isCommodityOrCryptoFund("6221", "SPDR® GOLD TRUST")).toBe(true);
    expect(isCommodityOrCryptoFund("6221", "iShares Bitcoin Trust ETF")).toBe(true);
    expect(isCommodityOrCryptoFund("6221", "United States Oil Fund, LP")).toBe(true);
    expect(isCommodityOrCryptoFund("6199", "Fidelity® Ethereum Fund")).toBe(true);
    expect(isCommodityOrCryptoFund("6221", "Uranium Royalty Corp.")).toBe(false);
    expect(isCommodityOrCryptoFund("6221", "Antalpha Platform Holding Co")).toBe(false);
    expect(isCommodityOrCryptoFund("6798", "Vornado Realty Trust")).toBe(false);
    expect(isCommodityOrCryptoFund(null, "Blackstone Secured Lending Fund")).toBe(false);
  });
});

describe("medians", () => {
  it("is the middle value among companies with one, n/a left out, and the share of all companies paying a dividend", () => {
    const rows = [
      { gross_margin: 0.1, pays_dividend: true },
      { gross_margin: 0.3, pays_dividend: false },
      { gross_margin: null, pays_dividend: null },
      { gross_margin: 0.5, pays_dividend: true },
      { gross_margin: 0.7, pays_dividend: true },
    ];
    expect(medians(rows, ["gross_margin", "roic"])).toEqual([
      { metric: "gross_margin", median: 0.4, companies: 4 },
      { metric: "pays_dividend", median: 0.6, companies: 5 },
    ]);
  });
});

describe("screenerRow", () => {
  const company: Assembled = {
    cik: 1045810,
    name: "NVIDIA CORPORATION",
    latest: year(
      {
        revenue: p(215_938e6, "K", "Revenues"),
        net_income: p(120_067e6, "K", "NetIncomeLoss"),
        operating_cash_flow: p(102_718e6, "K"),
        capex: p(6_042e6, "K"),
      },
      [],
      "2026-01-25",
    ),
    prior: null,
    balance: { cash_and_equivalents: p(10_605e6, "Q", "CashAndCashEquivalentsAtCarryingValue", "2026-01-25") },
    revenueHistory: [],
    revenueHistoryInconsistent: [],
    threeYearsBack: null,
  };
  const profile = profileRow(
    { cik: "0001045810", name: "NVIDIA CORP", sic: "3674", sicDescription: "Semiconductors", state: "CA", fiscalYearEnd: "0131", entityType: "operating", tickers: ["NVDA"], exchanges: ["Nasdaq"] },
    "2026-11-05T00:00:00Z",
  );
  const metrics = computeMetrics(company, "operating");
  const row = screenerRow({ company, ticker: "NVDA", exchange: "Nasdaq", profile, kind: "operating", metrics, fixes: {}, updatedAt: "2026-11-06T09:00:00Z" });

  it("has every column of screener_metrics", () => {
    for (const key of METRICS) expect(row).toHaveProperty(key);
    for (const key of ["cik", "ticker", "exchange", "name", "sector", "sic", "filer_kind", "state", "period_start", "period_end", "fiscal_year_end", "net_income", "free_cash_flow", "pays_dividend", "na_reasons", "sources", "updated_at"]) {
      expect(row).toHaveProperty(key);
    }
  });

  it("fills them from the company, its profile and its measures", () => {
    expect(row).toMatchObject({
      cik: "0001045810",
      ticker: "NVDA",
      sector: "Technology",
      state: "CA",
      period_end: "2026-01-25",
      revenue: 215_938e6,
      free_cash_flow: 96_676e6,
    });
    expect((row.sources as Record<string, unknown>).revenue).toEqual(["Revenues", "K"]);
  });

  it("writes the name as the company writes it", () => {
    expect(row.name).toBe("NVIDIA");
  });
});

describe("publishDecision", () => {
  it("publishes a complete run that staged nearly as many rows as are showing", () => {
    expect(publishDecision({ framesComplete: true, staged: 4_600, showingNow: 4_650 })).toEqual({ publish: true, reason: null });
    expect(publishDecision({ framesComplete: true, staged: 900, showingNow: 0 }).publish).toBe(true);
  });

  it("keeps the last complete set after a failed download or a short run", () => {
    expect(publishDecision({ framesComplete: false, staged: 4_650, showingNow: 4_650 }).publish).toBe(false);
    expect(publishDecision({ framesComplete: true, staged: 1_000, showingNow: 4_650 })).toEqual({ publish: false, reason: "only 1000 rows staged against 4650 showing" });
  });

  it("asks the database to check at least nine in ten again", () => {
    expect(minPublishRows(4_650)).toBe(4_185);
    expect(minPublishRows(0)).toBe(1);
  });
});

// —— 9 November 2026 ——
function co(latest: CompanyYear, balance: Assembled["balance"] = {}): Assembled {
  return { cik: 1045810, name: "NVIDIA CORP", latest, prior: null, balance, revenueHistory: [], revenueHistoryInconsistent: [], threeYearsBack: null };
}

describe("needsAnnualReportFix and a filing in the wrong units", () => {
  it("doesn't fetch the 10-K's figure when that figure is the one in the wrong units", () => {
    const y = { ...year({ revenue: p(1, "K") }, ["net_income"]), dollarsInOtherUnits: "K" };
    expect(needsAnnualReportFix(y)).toBe(false);
    expect(needsAnnualReportFix(y, "revenue")).toBe(false);
  });
});

describe("reading the balance sheet page for securities", () => {
  const K = "0001045810-26-000021";
  const nvda = co(year({ operating_cash_flow: p(102_718e6, K), revenue: p(215_938e6, K) }, [], "2026-01-25"), {
    cash_and_equivalents: p(10_605e6, "Q", "CashAndCashEquivalentsAtCarryingValue", "2026-01-25"),
    securities_total: p(39_520e6, "Q", "AvailableForSaleSecuritiesDebtSecurities", "2026-01-25"),
  });

  it("is needed when securities in the standard tag aren't on the cash side (NVIDIA)", () => {
    expect(needsStatementRead(nvda, "operating")).toBe(true);
    expect(statementFiling(nvda)).toBe(K);
    // Not for a bank, whose net cash is n/a anyway.
    expect(needsStatementRead(nvda, "financial")).toBe(false);
  });

  it("isn't needed when a short-term investment line was counted, or the securities are long-term", () => {
    expect(needsStatementRead({ ...nvda, balance: { ...nvda.balance, short_term_investments: p(1, "Q") } }, "operating")).toBe(false);
    expect(needsStatementRead({ ...nvda, balance: { ...nvda.balance, securities_noncurrent: p(39_520e6, "Q") } }, "operating")).toBe(false);
    // Under $100 million, or under a tenth of cash: not worth a read.
    expect(needsStatementRead({ ...nvda, balance: { ...nvda.balance, securities_total: p(90e6, "Q") } }, "operating")).toBe(false);
  });

  it("reuses a read while the year's filing is the same", () => {
    const read: StatementRead = { accn: K, file: "R5.htm", added: [], failed: null, rule: STATEMENT_RULE };
    expect(reusableStatementRead(read, K)).toBe(read);
    expect(reusableStatementRead(read, "0001045810-27-000001")).toBeUndefined();
    expect(reusableStatementRead({ ...read, rule: 0 }, K)).toBeUndefined();
  });

  it("tells the measures what to add, or that the page wasn't read", () => {
    const added = [{ element: "nvda:MarketableSecuritiesAndEquitySecuritiesFVNI", label: "Marketable securities", value: 51_951e6 }];
    const read: StatementRead = { accn: K, file: "R5.htm", added, failed: null, rule: STATEMENT_RULE };
    expect(statementContext(read, true)).toEqual({ added, shortTermDebt: null });
    expect(statementContext({ ...read, failed: "the page's cash line doesn't match the filed cash figure" }, true)).toBe("unread");
    expect(statementContext(undefined, true)).toBe("unread");
    expect(statementContext(undefined, false)).toBeUndefined();
  });
});

describe("interest expense for ROIC's pretax fallback", () => {
  const K = "0000200406-26-000016";
  const jnj = co(year({ pretax_income: p(31_000e6, K), operating_cash_flow: p(24_000e6, K) }, [], "2025-12-28"));

  it("is fetched for a company with pretax income but no operating income or interest", () => {
    expect(needsInterestFix(jnj, "operating")).toBe(true);
    expect(needsInterestFix(co(year({ pretax_income: p(1, K), interest_expense: p(1, K) })), "operating")).toBe(false);
    expect(needsInterestFix(co(year({ pretax_income: p(1, K), operating_income: p(1, K) })), "operating")).toBe(false);
  });

  it("fills interest expense for the year it was fetched for, and carries over while the filing stands", () => {
    const fix = { end: "2025-12-28", home: K, val: 971e6, accn: K };
    expect(applyInterestFix(jnj, fix).latest.values.interest_expense).toEqual({ val: 971e6, end: "2025-12-28", tag: "InterestExpenseNonoperating", accn: K });
    expect(applyInterestFix(jnj, { ...fix, val: null, accn: null })).toBe(jnj);
    expect(reusableInterestFix(fix, jnj)).toBe(fix);
    expect(reusableInterestFix({ ...fix, end: "2024-12-29" }, jnj)).toBeUndefined();
  });
});

describe("the row's sector and sources", () => {
  const profile = (cik: string, sic: string) =>
    profileRow({ cik, name: "Mastercard Incorporated", sic, sicDescription: null, state: "NY", fiscalYearEnd: "1231", entityType: "operating", tickers: [], exchanges: [] }, "2026-11-09T00:00:00Z");
  const company = { ...co(year({ revenue: p(32_800e6, "K"), operating_cash_flow: p(17_000e6, "K") })), cik: 1141391 };

  it("takes the hand-checked sector over SIC's (Mastercard: Financials, not Industrials)", () => {
    const row = screenerRow({ company, ticker: "MA", exchange: "NYSE", profile: profile("0001141391", "7389"), kind: "operating", metrics: computeMetrics(company, "operating"), fixes: {}, updatedAt: "x" });
    expect(row.sector).toBe("Financials");
  });

  it("records customer money, the ROIC basis and a balance sheet read in sources", () => {
    const read: StatementRead = { accn: "K", file: "R4.htm", added: [], failed: null, rule: STATEMENT_RULE };
    const row = screenerRow({
      company,
      ticker: "MA",
      exchange: "NYSE",
      profile: profile("0001141391", "7389"),
      kind: "operating",
      metrics: computeMetrics(company, "operating"),
      fixes: {},
      customerMoney: { holds: true, how: "FundsHeldForClients: 30% of total assets" },
      statement: read,
      updatedAt: "x",
    });
    const sources = row.sources as Record<string, unknown>;
    expect(sources.customer_money).toBe("FundsHeldForClients: 30% of total assets");
    expect(sources.cash_from_statement).toEqual(read);
  });
});

// Essential Utilities, 2025, as the frames give it (17 December 2026): an
// 8-K filed under its name in March 2026 carried American Water's
// financials, and the frames took that 8-K's net income, operating income,
// cash flow and debt for Essential. Revenue, tagged differently there, came
// from Essential's 10-K.
describe("a filing that isn't the company's annual report", () => {
  const ESSENTIAL = year({
    revenue: p(2_474_615_000, "10K-2026", "Revenues"),
    operating_income: p(1_879_000_000, "8K-2026", "OperatingIncomeLoss"),
    net_income: p(1_111_000_000, "8K-2026", "NetIncomeLoss"),
    operating_cash_flow: p(2_059_000_000, "8K-2026"),
    capex: p(3_000_000_000, "8K-2026"),
    buybacks: p(5_000_000, "10K-2026"),
  });
  const fix = (val: number): AnnualFix => ({ frames: "8K-2026", end: "2025-12-31", val, accn: "10K-2026", rule: FIX_RULE });
  const company: Assembled = {
    cik: 78128,
    name: "Essential Utilities, Inc.",
    latest: ESSENTIAL,
    prior: null,
    balance: { total_debt: p(14e9, "8K-2026", "DebtAndCapitalLeaseObligations"), total_assets: p(20e9, "10Q-2026", "Assets") },
    revenueHistory: [ESSENTIAL.values.revenue!],
    revenueHistoryInconsistent: [],
    threeYearsBack: null,
  };

  it("is caught by checking net income and operating income against revenue's filing", () => {
    // Cash flow came from the same 8-K, so it can't tell.
    expect(needsAnnualReportFix(ESSENTIAL, "net_income")).toBe(true);
    expect(needsAnnualReportFix(ESSENTIAL, "operating_income")).toBe(true);
    expect(needsAnnualReportFix(ESSENTIAL, "revenue")).toBe(true);
    // An operating income line that isn't filed isn't fetched.
    expect(needsAnnualReportFix(year({ revenue: p(1, "K"), operating_cash_flow: p(1, "K") }, ["operating_income"]), "operating_income")).toBe(false);
  });

  it("is untrusted when the 10-K's own figure differs by more than a tenth", () => {
    expect(untrustedFiling(ESSENTIAL, { net_income: fix(616_369_000), operating_income: fix(920_951_000) })).toEqual(["8K-2026"]);
    // A proxy's small restatement (Tesla, 1.6%) leaves its filing trusted.
    const tesla: AnnualFix = { frames: "DEF14A-2026", end: "2025-12-31", val: 3_794_000_000, accn: "10K-2026", rule: FIX_RULE };
    expect(untrustedFiling(TESLA, { net_income: tesla })).toEqual([]);
    // No 10-K figure found: nothing to compare.
    expect(untrustedFiling(ESSENTIAL, { net_income: { ...fix(0), val: null } })).toEqual([]);
  });

  it("keeps the 10-K's figures and drops every other one from that filing, balance sheet included", () => {
    let fixed = applyAnnualReportFix(company, "net_income", "NetIncomeLoss", fix(616_369_000));
    fixed = applyAnnualReportFix(fixed, "operating_income", "OperatingIncomeLoss", fix(920_951_000));
    const clean = dropUntrusted(fixed, ["8K-2026"], []);
    expect(clean.latest.values.net_income?.val).toBe(616_369_000);
    expect(clean.latest.values.operating_income?.val).toBe(920_951_000);
    expect(clean.latest.values.revenue?.val).toBe(2_474_615_000);
    expect(clean.latest.values.buybacks?.val).toBe(5_000_000);
    expect(clean.latest.values.operating_cash_flow).toBeUndefined();
    expect(clean.latest.values.capex).toBeUndefined();
    expect(clean.latest.inconsistent).toEqual(expect.arrayContaining(["operating_cash_flow", "capex"]));
    expect(clean.balance.total_debt).toBeUndefined();
    expect(clean.balance.total_assets?.val).toBe(20e9);
    const m = computeMetrics(clean, "operating");
    expect(m.values.operating_margin).toBeCloseTo(0.3722, 4);
    expect(m.values.fcf_margin).toBeNull();
    expect(m.na.fcf_margin).toBe("inconsistent");
    expect(m.values.net_cash).toBeNull();
    // Nothing untrusted: unchanged.
    expect(dropUntrusted(company, [], [])).toBe(company);
  });
});

describe("where each change started, in the row's sources", () => {
  it("keeps the prior year's revenue and share count, and the year three back", () => {
    const latest = year({ revenue: p(6_842e6, "K", "Revenues"), shares_diluted: p(612e6, "K", "W"), operating_cash_flow: p(1, "K") });
    const prior = year({ revenue: p(56.9e6, "K", "Revenues", "2024-12-31"), shares_diluted: p(203.8e6, "K", "W", "2024-12-31") }, [], "2024-12-31");
    const company: Assembled = {
      cik: 1236275,
      name: "QXO, Inc.",
      latest,
      prior,
      balance: {},
      revenueHistory: [latest.values.revenue!, prior.values.revenue!],
      revenueHistoryInconsistent: [],
      threeYearsBack: { periodEnd: "2022-12-31", revenue: p(50e6, "K22", "Revenues", "2022-12-31"), operating_income: p(2e6, "K22", "OperatingIncomeLoss", "2022-12-31") },
    };
    const profile = profileRow(
      { cik: "0001236275", name: "QXO, INC.", sic: "5031", sicDescription: "", state: "CT", fiscalYearEnd: "1231", entityType: "operating", tickers: ["QXO"], exchanges: ["NYSE"] },
      "2026-11-05T00:00:00Z",
    );
    const metrics = computeMetrics(company, "operating");
    const row = screenerRow({ company, ticker: "QXO", exchange: "NYSE", profile, kind: "operating", metrics, fixes: {}, updatedAt: "2026-12-17T09:00:00Z", untrusted: ["X"] });
    const s = row.sources as Record<string, unknown>;
    expect(s.prior).toEqual({ end: "2024-12-31", revenue: ["Revenues", "K", 56.9e6], shares_diluted: ["W", "K", 203.8e6] });
    expect(s.three_years_back).toEqual({ end: "2022-12-31", revenue: ["Revenues", "K22", 50e6], operating_income: ["OperatingIncomeLoss", "K22", 2e6] });
    expect(s.shares_diluted_count).toBe(612e6);
    expect(s.untrusted_filings).toEqual(["X"]);
    expect(row.revenue_prior).toBe(56.9e6);
    expect(row.revenue_3y_back).toBe(50e6);
    expect(row.operating_margin_3y_back).toBeCloseTo(0.04);
  });
});
