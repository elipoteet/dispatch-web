// Whether a request comes from a search engine, another crawler or a script,
// by its headers. Pure.
//
// Crawlers get every page with its text and figures, but not the work a
// person's visit sets off: prices (fix/price-credits), storing a company in
// the database, the 10-K quote, the peer table, the insider tables, peers'
// SEC files, the 10-K comparison. Those cost Vercel CPU, Twelve Data credits,
// database space, downloads and log lines, and crawlers opening every company
// the screener links to were most of all of them in November 2026 (4,249
// companies stored on 15 and 16 November; docs/crawlers/light-crawlers.md).
// People see no difference.

// By name. "bot" covers Googlebot, bingbot, GPTBot, AhrefsBot and most others;
// the rest are crawlers, link previews and scripts that don't say "bot", and
// Google's helpers that don't either (GoogleOther, Google-InspectionTool, the
// Search Console tester; APIs-Google; Mediapartners-Google; FeedFetcher-Google).
const CRAWLER =
  /bot\b|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|preview|pinterest|whatsapp|telegram|discord|yandex|baidu|semrush|ahrefs|bytespider|gptbot|claude|ccbot|perplexity|headless|python-requests|python-urllib|aiohttp|httpx|scrapy|curl\/|wget|httpclient|okhttp|go-http-client|node-fetch|undici|axios|googleother|google-inspectiontool|apis-google|mediapartners-google|feedfetcher-google/i;

// A web address in the User-Agent ("+http://www.google.com/bot.html") is how
// crawlers say who runs them. No browser puts one there.
const ADDRESS = /https?:\/\//i;

export function isCrawler(userAgent: string | null | undefined): boolean {
  if (!userAgent) return true;
  return CRAWLER.test(userAgent) || ADDRESS.test(userAgent);
}

type HeaderSource = { get(name: string): string | null };

// The User-Agent rules, plus one header rule: every browser sends
// Accept-Language with a page load, a fetch and an in-page navigation, while
// scripts dressed up as Chrome usually don't. A person whose browser somehow
// sent none would get the crawler's page: the text and figures without the
// chart.
export function isCrawlerRequest(headers: HeaderSource): boolean {
  if (isCrawler(headers.get("user-agent"))) return true;
  return !headers.get("accept-language")?.trim();
}
