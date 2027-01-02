import { describe, expect, it } from "vitest";
import { contactName, isPlaceholderName } from "@/lib/phone";
import { groupThreads } from "@/lib/phone/inbox";
import { listPulse, loadPulse, pollDelay, threadPulse } from "@/lib/phone/pulse";
import { countSegments } from "@/lib/phone/segments";
import {
  clockLabel, dayKey, dayLabel, groupByDay, listTime, MAX_TEXT_LENGTH, nextThreadWindow, ONE_SEGMENT_LENGTH,
  previewText, sentence, statusLabel, textingState, THREAD_PAGE, threadWindow, whenLabel, type ThreadMessage,
} from "@/lib/phone/thread";

// Synthetic texts only. The company is in New York: UTC-5 in November, UTC-4 in July.
const text = (id: string, at: string, more: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id, direction: "in", body: `text ${id}`, media: 0, status: "received", error: null, at, ...more,
});

describe("conversation days and times", () => {
  it("uses the company's calendar day, not UTC's", () => {
    expect(dayKey("2026-11-08T03:30:00Z")).toBe("2026-11-07"); // 10:30 PM the evening before
    expect(dayKey("2026-11-08T05:00:00Z")).toBe("2026-11-08"); // midnight exactly
    expect(dayKey("2026-07-04T03:59:00Z")).toBe("2026-07-03"); // daylight time
  });

  it("writes clock times the same way everywhere", () => {
    expect(clockLabel("2026-11-08T14:12:00Z")).toBe("9:12 AM");
    expect(clockLabel("2026-11-08T05:00:00Z")).toBe("12:00 AM");
    expect(clockLabel("2026-11-08T17:05:00Z")).toBe("12:05 PM");
    expect(clockLabel("2026-11-09T04:59:00Z")).toBe("11:59 PM");
    // Plain ASCII space before AM/PM: no narrow no-break space to differ between Node and a browser.
    expect(clockLabel("2026-11-08T14:12:00Z")).toMatch(/^[\x20-\x7e]+$/);
  });

  it("labels days as the design does", () => {
    expect(dayLabel("2026-11-08", "2026-11-08")).toBe("Today · Nov 8");
    expect(dayLabel("2026-11-07", "2026-11-08")).toBe("Yesterday · Nov 7");
    expect(dayLabel("2026-11-02", "2026-11-08")).toBe("Mon · Nov 2");
    expect(dayLabel("2025-12-31", "2026-11-08")).toBe("Dec 31, 2025");
    // Yesterday across a month and a year boundary.
    expect(dayLabel("2026-12-31", "2027-01-01")).toBe("Yesterday · Dec 31");
  });

  it("doesn't spell out last year in the weeks after New Year", () => {
    // On Saturday Jan 2, last Thursday is "Thu · Dec 31", not "Dec 31, 2026".
    expect(dayLabel("2026-12-31", "2027-01-02")).toBe("Thu · Dec 31");
    expect(dayLabel("2026-12-28", "2027-01-02")).toBe("Mon · Dec 28");
    expect(whenLabel("2026-12-31T14:22:00Z", "2027-01-02")).toBe("on Dec 31 at 9:22 AM");
    expect(listTime("2026-12-31T14:12:00Z", "2027-01-02")).toBe("Thu");
    expect(listTime("2026-12-20T14:12:00Z", "2027-01-02")).toBe("Dec 20");
    // Half a year back and in another year, the year is what tells two Junes apart.
    expect(dayLabel("2026-06-01", "2027-01-02")).toBe("Jun 1, 2026");
    expect(whenLabel("2026-06-01T14:22:00Z", "2027-01-02")).toBe("on Jun 1, 2026");
    expect(listTime("2026-06-01T14:12:00Z", "2027-01-02")).toBe("Jun 1, 2026");
    // The same calendar year never needs it, however long ago.
    expect(dayLabel("2026-01-05", "2026-12-30")).toBe("Mon · Jan 5");
  });

  it("splits a conversation where the day changes, keeping the order it was given", () => {
    const days = groupByDay(
      [text("a", "2026-11-07T15:00:00Z"), text("b", "2026-11-08T03:30:00Z"), text("c", "2026-11-08T14:12:00Z"), text("d", "2026-11-08T14:16:00Z")],
      "2026-11-08",
    );
    expect(days.map((d) => [d.label, d.messages.map((m) => m.id)])).toEqual([
      ["Yesterday · Nov 7", ["a", "b"]],
      ["Today · Nov 8", ["c", "d"]],
    ]);
    expect(groupByDay([], "2026-11-08")).toEqual([]);
  });

  it("says when something happened in a sentence", () => {
    expect(whenLabel("2026-11-08T14:22:00Z", "2026-11-08")).toBe("today at 9:22 AM");
    expect(whenLabel("2026-11-07T14:22:00Z", "2026-11-08")).toBe("yesterday at 9:22 AM");
    expect(whenLabel("2026-11-02T14:22:00Z", "2026-11-08")).toBe("on Nov 2 at 9:22 AM");
    expect(whenLabel("2025-11-02T14:22:00Z", "2026-11-08")).toBe("on Nov 2, 2025");
  });

  it("gives the inbox list a time that doesn't go stale", () => {
    expect(listTime("2026-11-08T14:12:00Z", "2026-11-08")).toBe("9:12 AM");
    expect(listTime("2026-11-07T14:12:00Z", "2026-11-08")).toBe("Yesterday");
    expect(listTime("2026-11-04T14:12:00Z", "2026-11-08")).toBe("Wed");
    expect(listTime("2026-11-01T14:12:00Z", "2026-11-08")).toBe("Nov 1"); // a week ago: the weekday would be ambiguous
    expect(listTime("2025-11-01T14:12:00Z", "2026-11-08")).toBe("Nov 1, 2025");
  });
});

describe("what happened to a text", () => {
  it("uses the legend's words", () => {
    expect(statusLabel({ direction: "in", status: "received" })).toEqual({ label: "Received", tone: "neutral" });
    expect(statusLabel({ direction: "out", status: "queued" })).toEqual({ label: "Sending…", tone: "neutral" });
    expect(statusLabel({ direction: "out", status: "sent" })).toEqual({ label: "Sent", tone: "neutral" });
    expect(statusLabel({ direction: "out", status: "failed" })).toEqual({ label: "Not delivered", tone: "danger" });
  });

  it("is ready for delivery receipts and doesn't choke on a status it hasn't met", () => {
    expect(statusLabel({ direction: "out", status: "delivered" }).label).toBe("Delivered");
    expect(statusLabel({ direction: "out", status: "undelivered" })).toEqual({ label: "Not delivered", tone: "danger" });
    expect(statusLabel({ direction: "out", status: "accepted" })).toEqual({ label: "Accepted", tone: "neutral" });
  });

  it("turns a database refusal into a sentence", () => {
    expect(sentence("this number hasn't agreed to texts: call or email them, or wait for them to text us"))
      .toBe("This number hasn't agreed to texts: call or email them, or wait for them to text us.");
    expect(sentence("They replied STOP.")).toBe("They replied STOP.");
    expect(sentence("  ")).toBe("");
  });
});

describe("whether a number can be texted", () => {
  const optOut = { opted_out_at: "2026-11-08T14:22:00Z" };
  it("is open only when every check came back clean", () => {
    expect(textingState({ optOut: null, optOutFailed: false, canText: true })).toEqual({ kind: "open" });
  });
  it("is paused after STOP, whatever else is true", () => {
    expect(textingState({ optOut, optOutFailed: false, canText: true })).toEqual({ kind: "paused", since: optOut.opted_out_at });
    expect(textingState({ optOut, optOutFailed: true, canText: null })).toEqual({ kind: "paused", since: optOut.opted_out_at });
  });
  it("names missing consent", () => {
    expect(textingState({ optOut: null, optOutFailed: false, canText: false })).toEqual({ kind: "no_consent" });
  });
  it("stays closed when a check failed", () => {
    expect(textingState({ optOut: null, optOutFailed: true, canText: true })).toEqual({ kind: "unknown" });
    expect(textingState({ optOut: null, optOutFailed: false, canText: null })).toEqual({ kind: "unknown" });
  });
});

describe("the inbox list", () => {
  it("shortens a long text at a word and names photos", () => {
    expect(previewText("Short one")).toBe("Short one");
    expect(previewText("line one\n\n  line two")).toBe("line one line two");
    const long = previewText("Do you rent 20 yard dumpsters? We are clearing out a garage and a shed this weekend and need one dropped by Friday.");
    expect(long.length).toBeLessThanOrEqual(91);
    expect(long).toMatch(/[a-z]…$/);
    expect(long).not.toMatch(/\s…$/);
    expect(previewText("", 1)).toBe("Photo");
    expect(previewText("  ", 3)).toBe("3 photos");
    expect(previewText("See attached", 2)).toBe("See attached");
    expect(previewText("")).toBe("");
  });

  it("shows the number instead of the placeholder a stranger's lead is given", () => {
    expect(isPlaceholderName("New texter +16095550100")).toBe(true);
    expect(isPlaceholderName("New caller +16095550100")).toBe(true);
    expect(isPlaceholderName("Newman Roofing")).toBe(false);
    expect(contactName("New texter +16095550100", "+16095550100")).toBe("(609) 555-0100");
    expect(contactName("Pat Example", "+16095550100")).toBe("Pat Example");
    expect(contactName(null, "+16095550100")).toBe("(609) 555-0100");
    expect(contactName("  ", "+16095550100")).toBe("(609) 555-0100");
  });

  it("carries the newest text's status and attachments into the thread", () => {
    const row = (at: string, more: Record<string, unknown>) => ({
      phone: "+16095550100", body: "", direction: "out" as const, read_at: null, created_at: at,
      lead_id: null, customer_id: null, leads: null, customers: null, ...more,
    });
    const [thread] = groupThreads([
      row("2026-11-08T10:00:00Z", { status: "sent", body: "older" }),
      row("2026-11-08T11:00:00Z", { status: "failed", body: "newest" }),
    ]);
    expect(thread).toMatchObject({ lastBody: "newest", lastStatus: "failed", lastMedia: 0 });
    const [photo] = groupThreads([row("2026-11-08T12:00:00Z", { direction: "in", status: "received", media_urls: ["https://api.twilio.com/a", "https://api.twilio.com/b"] })]);
    expect(photo).toMatchObject({ lastStatus: "received", lastMedia: 2 });
  });
});

describe("how many texts load", () => {
  it("loads whole pages, from one page up to the cap", () => {
    expect(threadWindow(undefined)).toBe(THREAD_PAGE);
    expect(threadWindow("abc")).toBe(THREAD_PAGE);
    expect(threadWindow(["400"])).toBe(THREAD_PAGE);
    expect(threadWindow("-5")).toBe(THREAD_PAGE);
    expect(threadWindow("400")).toBe(400);
    expect(threadWindow("401")).toBe(600);
    expect(threadWindow("999999")).toBe(2000);
  });
  it("offers a larger page until the cap", () => {
    expect(nextThreadWindow(200)).toBe(400);
    expect(nextThreadWindow(1900)).toBe(2000);
    expect(nextThreadWindow(2000)).toBeNull();
  });
});

describe("text length and segments", () => {
  it("counts the way Twilio bills", () => {
    expect(countSegments("Hello")).toEqual({ count: 1, unicode: false });
    expect(countSegments("a".repeat(160)).count).toBe(1);
    expect(countSegments("a".repeat(161)).count).toBe(2); // 153 per part once a text is split
    expect(countSegments("a".repeat(306)).count).toBe(2);
    expect(countSegments("a".repeat(307)).count).toBe(3);
  });
  it("knows an emoji shortens every part", () => {
    expect(countSegments("a".repeat(70) + "👍")).toEqual({ count: 2, unicode: true });
  });
  it("doesn't charge extra for curly quotes and long dashes (Smart Encoding)", () => {
    expect(countSegments(`“${"a".repeat(150)}” — ok`)).toEqual({ count: 1, unicode: false });
  });
  it("never needs the counter for a text at or under the one-segment length", () => {
    // The composer skips loading the counter below this; the worst cases must still be one segment.
    expect(countSegments("😀".repeat(ONE_SEGMENT_LENGTH / 2)).count).toBe(1);
    expect(countSegments("€".repeat(ONE_SEGMENT_LENGTH)).count).toBe(1);
    expect(MAX_TEXT_LENGTH).toBe(1600);
  });
});

describe("the inbox pulse", () => {
  it("changes when a text arrives, when one finishes sending, and when the unread count moves", () => {
    const base = threadPulse([{ id: "m2", status: "queued" }, { id: "m1", status: "received" }], 1);
    expect(threadPulse([{ id: "m2", status: "queued" }, { id: "m1", status: "received" }], 1)).toBe(base);
    expect(threadPulse([{ id: "m3", status: "received" }, { id: "m2", status: "queued" }, { id: "m1", status: "received" }], 1)).not.toBe(base);
    expect(threadPulse([{ id: "m2", status: "sent" }, { id: "m1", status: "received" }], 1)).not.toBe(base);
    expect(threadPulse([{ id: "m2", status: "failed" }, { id: "m1", status: "received" }], 1)).not.toBe(base);
    expect(threadPulse([{ id: "m2", status: "queued" }, { id: "m1", status: "received" }], 0)).not.toBe(base);
    expect(threadPulse([], 0)).toBe("t|0|none|");
  });

  it("covers the whole list with three small facts", () => {
    const base = listPulse({ id: "m9", status: "received" }, 2, 0);
    expect(listPulse({ id: "m10", status: "received" }, 2, 0)).not.toBe(base);
    expect(listPulse({ id: "m9", status: "received" }, 3, 0)).not.toBe(base);
    expect(listPulse({ id: "m9", status: "received" }, 2, 1)).not.toBe(base);
    expect(listPulse(null, 0, 0)).toBe("l|0|0|none|");
    // A list pulse can never be mistaken for a conversation's.
    expect(listPulse(null, 0, 0)).not.toBe(threadPulse([], 0));
  });

  /** A stand-in for the Supabase query builder: records each query and answers from `answer`. */
  function fakeClient(answer: (q: { filters: Record<string, unknown>; head: boolean; limit?: number }) => { data?: unknown; count?: number | null; error?: unknown }) {
    const seen: { filters: Record<string, unknown>; head: boolean; limit?: number }[] = [];
    const client = {
      from: () => {
        const q: { filters: Record<string, unknown>; head: boolean; limit?: number } = { filters: {}, head: false };
        const chain: Record<string, unknown> = {
          select: (_cols: string, options?: { head?: boolean }) => { q.head = Boolean(options?.head); return chain; },
          eq: (column: string, value: unknown) => { q.filters[column] = value; return chain; },
          is: (column: string, value: unknown) => { q.filters[column] = value; return chain; },
          order: () => chain,
          limit: (n: number) => { q.limit = n; return chain; },
          then: (resolve: (value: unknown) => unknown) => { seen.push(q); return Promise.resolve({ data: null, count: null, error: null, ...answer(q) }).then(resolve); },
        };
        return chain;
      },
    };
    return { client: client as never, seen };
  }

  it("reads one conversation's latest twenty and the unread total", async () => {
    const { client, seen } = fakeClient((q) => (q.head ? { count: 3 } : { data: [{ id: "m2", status: "sent" }, { id: "m1", status: "received" }] }));
    expect(await loadPulse(client, "+16095550100")).toBe("t|3|m2|sr");
    expect(seen.find((q) => !q.head)).toMatchObject({ filters: { phone: "+16095550100" }, limit: 20 });
    expect(seen.find((q) => q.head)?.filters).toEqual({ direction: "in", read_at: null });
  });

  it("reads the newest text, the unread total and what is still going out for the list", async () => {
    const { client } = fakeClient((q) => (q.head ? { count: q.filters.status === "queued" ? 1 : 4 } : { data: [{ id: "m9", status: "queued" }] }));
    expect(await loadPulse(client, null)).toBe("l|4|1|m9|q");
  });

  it("has no pulse when a read fails, rather than a wrong one", async () => {
    const { client } = fakeClient((q) => (q.head ? { error: { message: "down" } } : { data: [] }));
    expect(await loadPulse(client, "+16095550100")).toBeNull();
    expect(await loadPulse(client, null)).toBeNull();
  });

  it("checks often while a conversation is moving and backs off when it is quiet", () => {
    expect(pollDelay("thread", 0)).toBe(5_000);
    expect(pollDelay("list", 0)).toBe(10_000);
    expect(pollDelay("thread", 3 * 60_000)).toBe(15_000);
    expect(pollDelay("list", 3 * 60_000)).toBe(20_000);
    expect(pollDelay("thread", 60 * 60_000)).toBe(30_000);
    expect(pollDelay("list", 60 * 60_000)).toBe(30_000);
  });
});
