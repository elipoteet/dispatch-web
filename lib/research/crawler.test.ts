import { describe, expect, it } from "vitest";
import { isCrawler, isCrawlerRequest } from "./crawler";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";
const FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:144.0) Gecko/20100101 Firefox/144.0";
const EDGE = `${CHROME} Edg/141.0.0.0`;
const ANDROID =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const GOOGLEBOT_SMARTPHONE =
  "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

const headers = (h: Record<string, string>) => new Headers(h);

describe("isCrawler", () => {
  it("knows the search engines and AI crawlers", () => {
    for (const ua of [
      GOOGLEBOT,
      GOOGLEBOT_SMARTPHONE,
      "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
      "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "curl/8.4.0",
    ]) {
      expect(isCrawler(ua)).toBe(true);
    }
  });

  it("knows Google's helpers that don't say bot", () => {
    for (const ua of [
      "GoogleOther",
      "Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)",
      "APIs-Google (+https://developers.google.com/webmasters/APIs-Google.html)",
      "Mediapartners-Google",
      "FeedFetcher-Google; (+http://www.google.com/feedfetcher.html)",
    ]) {
      expect(isCrawler(ua)).toBe(true);
    }
  });

  it("knows scripts by their libraries", () => {
    for (const ua of ["python-requests/2.32.3", "Python-urllib/3.12", "python-httpx/0.27.0", "Scrapy/2.11 (+https://scrapy.org)", "node-fetch/1.0", "axios/1.7.2", "Go-http-client/2.0", "Wget/1.21.4"]) {
      expect(isCrawler(ua)).toBe(true);
    }
  });

  it("takes a web address in the User-Agent for a crawler's signature", () => {
    expect(isCrawler("Mozilla/5.0 (compatible; SomeNewIndexer/0.1; +https://example.com/about)")).toBe(true);
  });

  it("takes a request with no User-Agent at all for a script", () => {
    expect(isCrawler(null)).toBe(true);
    expect(isCrawler("")).toBe(true);
  });

  it("leaves people's browsers alone", () => {
    for (const ua of [CHROME, IPHONE, FIREFOX, EDGE, ANDROID]) {
      expect(isCrawler(ua)).toBe(false);
    }
  });
});

describe("isCrawlerRequest", () => {
  it("lets a browser that sends Accept-Language through", () => {
    for (const ua of [CHROME, IPHONE, FIREFOX, EDGE, ANDROID]) {
      expect(isCrawlerRequest(headers({ "user-agent": ua, "accept-language": "en-US,en;q=0.9" }))).toBe(false);
    }
  });

  it("takes a browser's User-Agent without Accept-Language for a script", () => {
    expect(isCrawlerRequest(headers({ "user-agent": CHROME }))).toBe(true);
    expect(isCrawlerRequest(headers({ "user-agent": CHROME, "accept-language": "  " }))).toBe(true);
  });

  it("goes by the User-Agent first, whatever else is sent", () => {
    expect(isCrawlerRequest(headers({ "user-agent": GOOGLEBOT, "accept-language": "en-US" }))).toBe(true);
    expect(isCrawlerRequest(headers({ "accept-language": "en-US" }))).toBe(true);
  });
});
