// Preloaded into `next start` (or any Node script) with
// NODE_OPTIONS=--import=file:///<absolute path to this file>. Used to run the
// site locally against the live database without changing it, and to measure
// CPU per page (scripts/cpu/measure.mjs; docs/cpu-budget/cpu-budget-recap.md).
// 1. Write guard: any non-GET request to Supabase's data API (insert, upsert,
//    update, delete, RPC) is refused locally with a 403 and logged, so a local
//    server can read the live database but never change it. Sign-in calls to
//    /auth/v1 pass through.
// 2. CPU meter: each Node process that loads this file serves its own
//    process.cpuUsage() on a random local port, registered in CPU_REG_DIR, so
//    a measuring script can read the server's CPU time between requests.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import http from "node:http";

const LOG = process.env.GUARD_LOG;
const orig = globalThis.fetch;

// The database's address is read on every request, not once at load: `next
// start` reads .env.local only after this file is preloaded, so a copy taken
// here was empty and the guard let everything through (found 25 November
// 2026; the local runs of 18 to 21 November were unguarded). Any Supabase host
// counts as well, in case the address isn't set at all.
function supabaseBase(url) {
  const configured = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
  if (configured && url.startsWith(configured)) return configured;
  const m = /^https:\/\/[a-z0-9-]+\.supabase\.co/i.exec(url);
  return m ? m[0] : null;
}

function log(line) {
  if (LOG) appendFileSync(LOG, `${new Date().toISOString()} pid ${process.pid} ${line}\n`);
}

// 3. Tape and accounting, for the crawl test (scripts/crawl/crawl.mjs):
//    CRAWL_ACCOUNT=<file>  one JSON line per outside request: host, path,
//                          bytes, a gzip estimate, where the answer came from.
//                          Query parameters that carry keys are left out.
//    CRAWL_TAPE=<dir>      GET answers are saved here the first time and
//                          replayed after, so two versions of the code get
//                          the same data and the live services aren't asked
//                          again. A request not on the tape is asked live
//                          (GET only) and added; the account says so.
//    CRAWL_EMPTY=<file>    CIKs whose sec_financials reads answer with no
//                          rows: the database as it would be after the
//                          proposed cleanup, simulated without touching it.
const ACCOUNT = process.env.CRAWL_ACCOUNT;
const TAPE = process.env.CRAWL_TAPE;
const EMPTY = process.env.CRAWL_EMPTY ? new Set(readFileSync(process.env.CRAWL_EMPTY, "utf8").split(/\s+/).filter(Boolean)) : null;
const SECRET_PARAMS = /^(apikey|api_key|token|key|access_key)$/i;

function cleanUrl(url) {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (SECRET_PARAMS.test(k)) u.searchParams.delete(k);
    return { host: u.host, path: u.pathname + (u.search ? decodeURIComponent(u.search) : "") };
  } catch {
    return { host: "?", path: "?" };
  }
}

function account(entry) {
  if (ACCOUNT) appendFileSync(ACCOUNT, JSON.stringify({ t: Date.now(), pid: process.pid, ...entry }) + "\n");
}

function headersOf(input, init) {
  try {
    return new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  } catch {
    return new Headers();
  }
}

const KEEP_HEADERS = /^(content-type|content-range|etag|last-modified|date|cache-control|x-ratelimit-[a-z-]+|retry-after)$/i;

async function tapedGet(url, input, init, base) {
  const h = headersOf(input, init);
  const key = createHash("sha1")
    .update([url, h.get("range") ?? "", h.get("prefer") ?? "", h.get("accept") ?? ""].join("\n"))
    .digest("hex");
  const { host, path } = cleanUrl(url);
  const isDb = Boolean(base);

  const cikMatch = isDb && /\/rest\/v1\/sec_financials\?/.test(url) ? /[?&]cik=eq\.(\d+)/.exec(url) : null;
  if (EMPTY && cikMatch && EMPTY.has(cikMatch[1])) {
    account({ host, path, method: "GET", db: isDb, status: 200, bytes: 2, gz: 22, source: "empty" });
    return new Response("[]", { status: 200, headers: { "content-type": "application/json", "content-range": "*/0" } });
  }

  const file = `${TAPE}/${key}`;
  if (existsSync(`${file}.json`)) {
    const meta = JSON.parse(readFileSync(`${file}.json`, "utf8"));
    const body = readFileSync(`${file}.body`);
    account({ host, path, method: "GET", db: isDb, status: meta.status, bytes: body.length, gz: isDb ? gzipSync(body).length : undefined, source: "tape" });
    return new Response(meta.status === 204 || meta.status === 304 ? null : body, { status: meta.status, headers: meta.headers });
  }

  const live = await orig(input, init);
  const body = Buffer.from(await live.arrayBuffer());
  const headers = {};
  live.headers.forEach((v, k) => {
    if (KEEP_HEADERS.test(k)) headers[k] = v;
  });
  mkdirSync(TAPE, { recursive: true });
  writeFileSync(`${file}.body`, body);
  writeFileSync(`${file}.json`, JSON.stringify({ host, path, status: live.status, headers }));
  account({
    host,
    path,
    method: "GET",
    db: isDb,
    status: live.status,
    bytes: body.length,
    gz: isDb ? gzipSync(body).length : undefined,
    wire: Number(live.headers.get("content-length")) || undefined,
    encoding: live.headers.get("content-encoding") || undefined,
    source: "live",
  });
  return new Response(live.status === 204 || live.status === 304 ? null : body, { status: live.status, headers });
}

globalThis.fetch = async function guardedFetch(input, init) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url ?? String(input);
  const method = String(init?.method ?? (typeof input === "object" && input && "method" in input ? input.method : "GET")).toUpperCase();
  const base = supabaseBase(url);
  if (base && method !== "GET" && method !== "HEAD") {
    const path = url.slice(base.length).split("?")[0];
    if (!path.startsWith("/auth/v1/")) {
      log(`BLOCKED ${method} ${path}`);
      account({ ...cleanUrl(url), method, db: true, status: 403, bytes: 0, source: "blocked" });
      return new Response(JSON.stringify({ message: "write blocked by local guard", code: "LOCAL_GUARD" }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    }
  }
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(url);
  if (!local && TAPE && (method === "GET" || method === "HEAD")) return tapedGet(url, input, init, base);
  if (!local && ACCOUNT) {
    const res = await orig(input, init);
    account({ ...cleanUrl(url), method, db: Boolean(base), status: res.status, bytes: Number(res.headers.get("content-length")) || 0, source: "live-untaped" });
    return res;
  }
  return orig(input, init);
};

const REG = process.env.CPU_REG_DIR;
if (REG) {
  mkdirSync(REG, { recursive: true });
  let session = null;
  const server = http.createServer(async (req, res) => {
    // /prof-start and /prof-stop?file=… record a CPU profile of this process.
    if (req.url?.startsWith("/prof-start")) {
      const inspector = await import("node:inspector");
      session = new inspector.Session();
      session.connect();
      session.post("Profiler.enable", () => session.post("Profiler.start", () => res.end("started")));
      return;
    }
    if (req.url?.startsWith("/prof-stop") && session) {
      const file = new URL(req.url, "http://x").searchParams.get("file");
      session.post("Profiler.stop", (err, { profile }) => {
        writeFileSync(`${file}.${process.pid}.cpuprofile`, JSON.stringify(profile));
        session.disconnect();
        session = null;
        res.end("stopped");
      });
      return;
    }
    const u = process.cpuUsage();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ pid: process.pid, userUs: u.user, systemUs: u.system, rssMb: Math.round(process.memoryUsage().rss / 1e6) }));
  });
  server.unref();
  server.listen(0, "127.0.0.1", () => writeFileSync(`${REG}/${process.pid}.port`, String(server.address().port)));
}
log(`guard loaded (database address ${process.env.NEXT_PUBLIC_SUPABASE_URL ? "already set" : "not set yet: read on each request"})`);
