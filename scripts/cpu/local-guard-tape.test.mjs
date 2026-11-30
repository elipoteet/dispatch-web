// The guard's tape (scripts/crawl/crawl.mjs): a GET is asked live once and
// replayed after; the simulated cleanup answers sec_financials reads with no
// rows; writes are still refused; the account names no keys.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "guard-tape-"));
const real = globalThis.fetch;
const live = vi.fn(async () => new Response(JSON.stringify([{ v: 1 }]), { status: 200, headers: { "content-type": "application/json", "content-range": "0-0/1" } }));
globalThis.fetch = live;
const saved = { ...process.env };
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.example.test";
process.env.CRAWL_TAPE = join(dir, "tape");
process.env.CRAWL_ACCOUNT = join(dir, "account.jsonl");
writeFileSync(join(dir, "empty.txt"), "0000000002\n");
process.env.CRAWL_EMPTY = join(dir, "empty.txt");
await import("./local-guard.mjs?tape");

afterAll(() => {
  globalThis.fetch = real;
  process.env = saved;
  rmSync(dir, { recursive: true, force: true });
});

const lines = () =>
  readFileSync(process.env.CRAWL_ACCOUNT, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

describe("the guard's tape", () => {
  it("asks live once, then replays the same answer", async () => {
    const url = "https://db.example.test/rest/v1/sec_financials?select=value&cik=eq.0000000001";
    const a = await (await fetch(url)).json();
    const b = await fetch(url);
    expect(await b.json()).toEqual(a);
    expect(b.headers.get("content-range")).toBe("0-0/1");
    expect(live).toHaveBeenCalledTimes(1);
    expect(lines().map((l) => l.source)).toEqual(["live", "tape"]);
  });

  it("keeps pages of the same read apart by their Range header", async () => {
    const url = "https://db.example.test/rest/v1/insider_trades?select=*";
    await fetch(url, { headers: { Range: "0-999" } });
    await fetch(url, { headers: { Range: "1000-1999" } });
    expect(live).toHaveBeenCalledTimes(3);
  });

  it("answers a cleaned-up company's rows with nothing, without asking", async () => {
    const res = await fetch("https://db.example.test/rest/v1/sec_financials?select=value&cik=eq.0000000002&order=fiscal_year.desc");
    expect(await res.json()).toEqual([]);
    expect(live).toHaveBeenCalledTimes(3);
    expect(lines().at(-1).source).toBe("empty");
  });

  it("still refuses writes, and counts them", async () => {
    const res = await fetch("https://db.example.test/rest/v1/sec_financials", { method: "POST", body: "[]" });
    expect(res.status).toBe(403);
    expect(live).toHaveBeenCalledTimes(3);
    expect(lines().at(-1)).toMatchObject({ source: "blocked", method: "POST", db: true });
  });

  it("leaves keys out of the account", async () => {
    await fetch("https://api.twelvedata.com/time_series?symbol=AAPL&apikey=SECRET123");
    const last = lines().at(-1);
    expect(last.path).toBe("/time_series?symbol=AAPL");
    expect(readFileSync(process.env.CRAWL_ACCOUNT, "utf8")).not.toContain("SECRET123");
  });
});
