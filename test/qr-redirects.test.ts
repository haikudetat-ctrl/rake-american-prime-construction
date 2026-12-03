import { describe, expect, it } from "vitest";
import config from "../next.config";

describe("printed QR redirects", () => {
  it("keeps ten host-specific temporary redirects with correct campaign labels", async () => {
    const rules = await config.redirects!();
    expect(rules).toHaveLength(10);
    for (const rule of rules) {
      expect(rule.permanent).toBe(false);
      const hostRule = rule.has![0];
      const host = new RegExp(`^${hostRule.value}$`);
      const url = new URL(rule.destination);
      const brand = url.searchParams.get("utm_campaign");
      const domain = brand === "dropwise" ? "dropwisedumpsters.com" : "authorityroofingnj.com";
      expect(host.test(domain)).toBe(true);
      expect(host.test(`www.${domain}`)).toBe(true);
      expect(host.test("unrelated.com")).toBe(false);
      expect(url.searchParams.get("utm_content")).toBe(rule.source.split("/").at(-1));
      expect(url.searchParams.get("utm_source")).toBe("qr");
      expect(url.origin + url.pathname).toBe(brand === "dropwise"
        ? "https://www.apconstructionnj.com/request/dumpster"
        : "https://authorityroofingnj.com/");
    }
  });
});
