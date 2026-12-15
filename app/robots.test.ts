import { describe, expect, it } from "vitest";
import robots from "@/app/robots";

describe("robots.txt", () => {
  it("keeps every crawler off the Insiders and Filings tabs, not the rest of a file", () => {
    const all = robots().rules;
    const star = (Array.isArray(all) ? all : [all]).find((r) => r.userAgent === "*");
    const disallow = [star?.disallow ?? []].flat();
    expect(disallow).toContain("/research/*/insiders");
    expect(disallow).toContain("/research/*/filings");
    expect(disallow).not.toContain("/research/");
    expect(star?.allow).toBe("/");
  });
});
