import { beforeEach, describe, expect, it, vi } from "vitest";
import { track } from "@vercel/analytics";
import { beforeSend } from "../app/_components/site-analytics";
vi.mock("@vercel/analytics", () => ({ track: vi.fn() }));
vi.mock("@vercel/analytics/next", () => ({ Analytics: () => null }));
const query = "?utm_source=qr&utm_campaign=dropwise&utm_content=truck";

beforeEach(() => {
  vi.clearAllMocks();
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
});
describe("QR arrival analytics", () => {
  it("records a public arrival when analytics is ready and deduplicates callbacks", () => {
    const event = { type: "pageview" as const, url: `https://www.apconstructionnj.com/request/dumpster${query}` };
    expect(beforeSend(event)).toBe(event);
    beforeSend(event);
    expect(track).toHaveBeenCalledExactlyOnceWith("qr_visit", { brand: "dropwise", placement: "truck" });
  });
  it("does not recurse on custom events or send private routes", () => {
    beforeSend({ type: "event", url: `https://example.com/${query}` });
    expect(beforeSend({ type: "pageview", url: `https://example.com/office${query}` })).toBeNull();
    expect(track).not.toHaveBeenCalled();
  });
  it("ignores unknown campaign values and allows ordinary public page views", () => {
    const event = { type: "pageview" as const, url: "https://example.com/?utm_source=qr&utm_campaign=authority&utm_content=secret" };
    expect(beforeSend(event)).toBe(event);
    expect(track).not.toHaveBeenCalled();
  });
  it("preserves page views when browser storage is unavailable", () => {
    vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("blocked"); } });
    const event = { type: "pageview" as const, url: `https://example.com/${query}` };
    expect(beforeSend(event)).toBe(event);
  });
});
