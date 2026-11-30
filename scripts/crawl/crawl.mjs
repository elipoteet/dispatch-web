// A crawler walking research files, on a local production build, measured
// page by page (feat/light-crawlers; docs/crawlers/light-crawlers.md).
// Never writes to the database: next start runs behind scripts/cpu/local-guard.mjs,
// which refuses every write, and its tape replays recorded answers.
//
// Run from PowerShell (Git Bash rewrites /paths):
//   node --env-file=.env.local scripts/crawl/crawl.mjs prepare <dir> [companies=34] [seed=7]
//     Reads (GET only) the screener's companies and the traces of people, and
//     writes <dir>/sample.json and <dir>/empty.txt (the companies the proposed
//     cleanup would empty).
//   node scripts/crawl/crawl.mjs run <repo> <port> <out.json> <dir> <ua: googlebot|person> <state: today|cleaned> [limit] [settle ms]
//     Starts `next start` in <repo> (built beforehand) with an empty data
//     cache, walks the six tabs of each sampled company and records, per page:
//     server CPU, database requests, bytes and refused writes, and the other
//     services' requests. The tape is <dir>/tape: anything not on it is asked
//     live (GET only) and added, so run each configuration twice and use the
//     second run.
//   node scripts/crawl/crawl.mjs report <out.json>...
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [cmd, ...args] = process.argv.slice(2);

const TABS = ["", "/financials", "/valuation", "/earnings", "/insiders", "/filings"];
const TAB_NAMES = ["Overview", "Financials", "Valuation", "Earnings", "Insiders", "Filings"];
const UA = {
  googlebot: { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" },
  person: {
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
    "accept-language": "en-US,en;q=0.9",
  },
};

// —— prepare ——
async function prepare(dir, n = 34, seed = 7) {
  const U = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const A = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const S = process.env.SUPABASE_SERVICE_ROLE_KEY;
  async function all(table, select, key = A) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const r = await fetch(`${U}/rest/v1/${table}?select=${select}&order=${select.split(",")[0]}.asc`, {
        headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${from}-${from + 999}` },
      });
      if (!r.ok) throw new Error(`${table}: ${r.status}`);
      const page = await r.json();
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }
  const companies = await all("sec_company", "cik,symbol,created_at");
  const insider = new Set((await all("insider_companies", "cik")).map((r) => r.cik));
  const compared = new Set((await all("filing_changes", "cik")).map((r) => r.cik));
  const watched = new Set((await all("watchlist", "ticker", S)).map((r) => r.ticker.toUpperCase()));
  const screener = await all("screener_metrics", "cik,ticker");
  const person = new Set(
    companies
      .filter((c) => c.created_at < "2026-11-14" || insider.has(c.cik) || compared.has(c.cik) || watched.has(c.symbol.toUpperCase()))
      .map((c) => c.cik),
  );
  const stored = new Set(companies.map((c) => c.cik));
  const empty = companies.filter((c) => !person.has(c.cik)).map((c) => c.cik);

  // A fixed-seed draw: about the share of person-opened companies the
  // screener links to, the rest companies only crawlers opened.
  let x = seed;
  const rand = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (list, k) => {
    const copy = [...list];
    const out = [];
    while (out.length < k && copy.length) out.push(copy.splice(Math.floor(rand() * copy.length), 1)[0]);
    return out;
  };
  const inScreener = screener.filter((s) => stored.has(s.cik));
  const people = pick(inScreener.filter((s) => person.has(s.cik)), Math.max(2, Math.round(n * 0.12)));
  const crawled = pick(inScreener.filter((s) => !person.has(s.cik)), n - people.length);
  const sample = [...people.map((s) => ({ ...s, opened: "person" })), ...crawled.map((s) => ({ ...s, opened: "crawler only" }))];
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/sample.json`, JSON.stringify(sample, null, 1));
  writeFileSync(`${dir}/empty.txt`, empty.join("\n"));
  console.log(`stored ${companies.length}; with a person's trace ${person.size}; emptied by the cleanup ${empty.length}`);
  console.log(`sample: ${sample.length} companies (${people.length} opened by people): ${sample.map((s) => s.ticker).join(" ")}`);
}

// —— run ——
function textOf(html) {
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
  return body.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
}
function headingsOf(html) {
  return [...html.replace(/<script[\s\S]*?<\/script>/gi, "").matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi)].map((m) => textOf(m[1])).filter(Boolean);
}
const MARKERS = { chart: /class="[^"]*\brf-chart\b/, peerTable: /\brf-peers\b/, insiderTable: /\brf-insiders\b/, tryAgain: /Try again/ };

async function run(repo, port, out, dir, uaName, state, limitArg, settleArg) {
  const SETTLE = Number(settleArg ?? 1500);
  const sample = JSON.parse(readFileSync(`${dir}/sample.json`, "utf8"));
  const limit = Number(limitArg ?? sample.length);
  const SCR = (process.env.CRAWL_TMP ?? tmpdir()).split("\\").join("/");
  const GUARD = new URL("../cpu/local-guard.mjs", import.meta.url).href;
  const REG = `${SCR}/crawl-reg-${port}`;
  const ACC = `${SCR}/crawl-account-${port}.jsonl`;
  rmSync(REG, { recursive: true, force: true });
  mkdirSync(REG, { recursive: true });
  writeFileSync(ACC, "");
  // An empty data cache, as on a crawler's first walk.
  rmSync(`${repo}/.next/cache/fetch-cache`, { recursive: true, force: true });

  const env = {
    ...process.env,
    NODE_OPTIONS: `--import=${GUARD}`,
    GUARD_LOG: `${SCR}/crawl-guard-${port}.log`,
    CPU_REG_DIR: REG,
    CRAWL_ACCOUNT: ACC,
    CRAWL_TAPE: `${dir}/tape`.split("\\").join("/"),
    ...(state === "cleaned" ? { CRAWL_EMPTY: `${dir}/empty.txt` } : {}),
  };
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", port], { cwd: repo, env, stdio: ["ignore", "pipe", "pipe"] });
  let serverOut = "";
  server.stdout.on("data", (d) => (serverOut += d));
  server.stderr.on("data", (d) => (serverOut += d));
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(base + "/robots.txt")).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(1000);
  }
  await sleep(1500);

  async function cpuMs() {
    let total = 0;
    for (const f of readdirSync(REG)) {
      try {
        const j = await (await fetch(`http://127.0.0.1:${readFileSync(`${REG}/${f}`, "utf8")}/`)).json();
        total += (j.userUs + j.systemUs) / 1000;
      } catch {
        /* process gone */
      }
    }
    return total;
  }
  const accountFrom = (offset) =>
    readFileSync(ACC, "utf8")
      .slice(offset)
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));

  const pages = [];
  for (const company of sample.slice(0, limit)) {
    for (let t = 0; t < TABS.length; t++) {
      const path = `/research/${company.ticker.toLowerCase()}${TABS[t]}`;
      const offset = statSync(ACC).size;
      const before = await cpuMs();
      const started = Date.now();
      const res = await fetch(base + path, { headers: UA[uaName], redirect: "manual" });
      const html = await res.text();
      const wall = Date.now() - started;
      await sleep(SETTLE); // after() work counts against the page that set it off
      const cpu = (await cpuMs()) - before;
      const reqs = accountFrom(offset);
      const db = reqs.filter((r) => r.db);
      const count = (host) => reqs.filter((r) => r.host.includes(host)).length;
      pages.push({
        company: company.ticker,
        opened: company.opened,
        tab: TAB_NAMES[t],
        path,
        status: res.status,
        wallMs: wall,
        cpuMs: Math.round(cpu),
        db: {
          reads: db.filter((r) => r.method === "GET").length,
          bytes: db.reduce((s, r) => s + (r.bytes || 0), 0),
          gz: db.reduce((s, r) => s + (r.gz || 0), 0),
          writesRefused: db.filter((r) => r.source === "blocked").length,
        },
        sec: count("sec.gov"),
        finnhub: count("finnhub"),
        twelveData: count("twelvedata"),
        tiingo: count("tiingo"),
        live: reqs.filter((r) => r.source === "live" || r.source === "live-untaped").length,
        html: { kb: Math.round(html.length / 1024), textChars: textOf(html).length, headings: headingsOf(html), ...Object.fromEntries(Object.entries(MARKERS).map(([k, re]) => [k, re.test(html)])) },
      });
      const p = pages.at(-1);
      console.log(
        `${String(p.cpuMs).padStart(5)} ms  db ${String(p.db.reads).padStart(2)} reads ${String(Math.round(p.db.bytes / 1024)).padStart(5)} KB ${String(p.db.writesRefused).padStart(2)} writes  sec ${p.sec} fh ${p.finnhub} td ${p.twelveData}  live ${p.live}  ${p.status} ${path}`,
      );
    }
  }
  // Anything still running after the last page.
  await sleep(SETTLE * 2);
  const all = accountFrom(0);
  const forwardedWrites = all.filter((r) => r.db && r.method !== "GET" && r.method !== "HEAD" && r.source !== "blocked").length;
  server.kill();
  await sleep(1000);
  rmSync(REG, { recursive: true, force: true });
  const result = { when: new Date().toISOString(), repo, ua: uaName, state, settleMs: SETTLE, accountLines: all.length, forwardedWrites, pages };
  writeFileSync(out, JSON.stringify(result, null, 1));
  if (/error/i.test(serverOut)) appendFileSync(out.replace(/\.json$/, ".server.log"), serverOut);
  console.log(`pages ${pages.length}; database writes refused ${all.filter((r) => r.source === "blocked").length}; writes that reached the network ${forwardedWrites}; asked live ${all.filter((r) => r.source.startsWith("live")).length}`);
  if (forwardedWrites > 0) {
    console.error("A WRITE REACHED THE NETWORK");
    process.exit(2);
  }
}

// —— report ——
function report(files) {
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  for (const f of files) {
    const r = JSON.parse(readFileSync(f, "utf8"));
    const p = r.pages.filter((x) => x.status === 200);
    console.log(`\n## ${f.split(/[\\/]/).pop()}: ${r.ua}, database ${r.state}, ${p.length} pages (live requests ${r.pages.reduce((s, x) => s + x.live, 0)}, writes reaching the network ${r.forwardedWrites})`);
    console.log("| Tab | CPU ms | DB reads | DB KB unpacked | DB KB gzip | DB writes tried | SEC | Finnhub | Twelve Data |");
    console.log("|---|---|---|---|---|---|---|---|---|");
    for (const tab of [...TAB_NAMES, "All pages"]) {
      const rows = tab === "All pages" ? p : p.filter((x) => x.tab === tab);
      const fmt = (fn, d = 0) => avg(rows.map(fn)).toFixed(d);
      console.log(
        `| ${tab} | ${fmt((x) => x.cpuMs)} | ${fmt((x) => x.db.reads, 1)} | ${fmt((x) => x.db.bytes / 1024)} | ${fmt((x) => x.db.gz / 1024, 1)} | ${fmt((x) => x.db.writesRefused, 1)} | ${fmt((x) => x.sec, 1)} | ${fmt((x) => x.finnhub, 1)} | ${fmt((x) => x.twelveData, 2)} |`,
      );
    }
  }
}

if (cmd === "prepare") await prepare(args[0], Number(args[1] ?? 34), Number(args[2] ?? 7));
else if (cmd === "run") await run(...args);
else if (cmd === "report") report(args);
else console.log("usage: prepare | run | report (see the top of this file)");
process.exit(0);
