import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { prerender } from "react-dom/static";

type Query = { table: string; head: boolean; filters: Record<string, unknown>; order?: { column: string; ascending: boolean }; limit?: number; single: boolean };
type Answer = { data?: unknown; count?: number | null; error?: unknown };

const fx = vi.hoisted(() => ({
  member: { role: "office", userId: "user-1", companyId: "company-1", name: "Office Example" } as { role: string } | null,
  answer: (() => ({})) as (q: Query) => Answer,
  rpcAnswer: (() => ({})) as (name: string, args: unknown) => Answer,
  queries: [] as Query[],
  rpcs: [] as [string, unknown][],
  drained: 0,
  revalidated: [] as string[],
}));

vi.mock("@/lib/auth", () => ({
  requireStaff: async () => { if (!fx.member || !["owner", "office"].includes(fx.member.role)) throw new Error("redirect:/login"); return fx.member; },
  getMember: async () => fx.member,
  isStaff: (role: string) => role === "owner" || role === "office",
}));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => { fx.revalidated.push(path); }, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`redirect:${url}`); },
  notFound: () => { throw new Error("notFound"); },
  unstable_rethrow: () => {},
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/outbox/drain", () => ({ drainOutbox: async () => { fx.drained++; return {}; } }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    rpc: (name: string, args: unknown) => { fx.rpcs.push([name, args]); return Promise.resolve({ data: null, error: null, ...fx.rpcAnswer(name, args) }); },
    from: (table: string) => {
      const q: Query = { table, head: false, filters: {}, single: false };
      const chain: Record<string, unknown> = {
        select: (_columns: string, options?: { head?: boolean }) => { q.head = Boolean(options?.head); return chain; },
        eq: (column: string, value: unknown) => { q.filters[column] = value; return chain; },
        is: (column: string, value: unknown) => { q.filters[column] = value; return chain; },
        order: (column: string, options?: { ascending?: boolean }) => { q.order = { column, ascending: options?.ascending ?? true }; return chain; },
        limit: (n: number) => { q.limit = n; return chain; },
        maybeSingle: () => { q.single = true; return chain; },
        then: (resolve: (value: unknown) => unknown) => {
          fx.queries.push(q);
          const fallback: Answer = q.single ? { data: null } : q.head ? { count: 0 } : { data: [] };
          return Promise.resolve({ data: null, count: null, error: null, ...fallback, ...fx.answer(q) }).then(resolve);
        },
      };
      return chain;
    },
  }),
}));

import { POST as pulseRoute } from "@/app/api/inbox/pulse/route";
import ThreadPage from "@/app/office/inbox/[phone]/page";
import InboxPage from "@/app/office/inbox/page";
import { openThread, sendTextInline } from "@/app/office/inbox/actions";

// Synthetic records only. "Now" is pinned to the morning of Nov 8, 2026 in New York.
const PHONE = "+18565550142";
const row = (id: string, at: string, more: Record<string, unknown> = {}) => ({
  id, direction: "in", body: `text ${id}`, media_urls: [], status: "received", error: null, read_at: at, created_at: at, ...more,
});
/** Newest first, as the page asks for them. */
const ROWS = [
  row("m3", "2026-11-08T14:16:00Z", { direction: "out", status: "sent", body: "Thanks, Jordan.", read_at: null }),
  row("m2", "2026-11-08T14:12:00Z", { body: "Here is a photo.", media_urls: ["https://api.twilio.com/2010-04-01/Accounts/ACx/Messages/MMx/Media/MEx"] }),
  row("m1", "2026-11-07T15:00:00Z", { body: "Is this American Prime?" }),
];

/** The thread page's reads, by table; `rows` is what `messages` returns for the conversation itself. */
function thread(rows: unknown[], more: Partial<Record<string, Answer>> = {}) {
  fx.answer = (q) => {
    if (q.table === "messages") {
      if (q.head) return { count: 0 };
      // The pulse asks for the latest twenty; the page asks for a page plus one.
      return q.limit === 20 ? { data: (rows as { id: string; status: string }[]).slice(0, 20) } : (more.messages ?? { data: rows });
    }
    return more[q.table] ?? {};
  };
  fx.rpcAnswer = (name) => (name === "can_text" ? (more.can_text ?? { data: true }) : {});
}
const threadPage = async (query: Record<string, string> = {}, phone = PHONE) =>
  renderToStaticMarkup(await ThreadPage({ params: Promise.resolve({ phone: encodeURIComponent(phone) }), searchParams: Promise.resolve(query) }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-08T15:00:00Z"));
  fx.member = { role: "office" };
  fx.answer = () => ({});
  fx.rpcAnswer = () => ({});
  fx.queries = []; fx.rpcs = []; fx.drained = 0; fx.revalidated = [];
  return () => vi.useRealTimers();
});

describe("conversation page", () => {
  it("asks for the newest texts and shows them oldest first", async () => {
    thread(ROWS, { leads: { data: { id: "lead-1", name: "Jordan Reyes", stage: "new" } } });
    const out = await threadPage();
    const read = fx.queries.find((q) => q.table === "messages" && !q.head && q.limit !== 20);
    // Newest first with a limit: a long conversation must never lose its latest texts.
    expect(read).toMatchObject({ filters: { phone: PHONE }, order: { column: "created_at", ascending: false }, limit: 201 });
    expect(out.indexOf("Is this American Prime?")).toBeLessThan(out.indexOf("Here is a photo."));
    expect(out.indexOf("Here is a photo.")).toBeLessThan(out.indexOf("Thanks, Jordan."));
    expect(out).toContain("Yesterday · Nov 7");
    expect(out).toContain("Today · Nov 8");
    expect(out).toContain(">Jordan Reyes</h1>");
    expect(out).toContain("<textarea");
  });

  it("keeps Twilio's media addresses on the server", async () => {
    thread(ROWS);
    const out = await threadPage();
    expect(out).toContain('href="/api/twilio/media/m2/0"');
    expect(out).not.toContain("api.twilio.com");
    expect(out).not.toContain("ACx");
  });

  it("marks the thread read only when something in it is unread", async () => {
    thread(ROWS);
    await threadPage();
    expect(fx.rpcs.some(([name]) => name === "mark_thread_read")).toBe(false);

    fx.rpcs = [];
    thread([row("m4", "2026-11-08T14:30:00Z", { read_at: null }), ...ROWS]);
    await threadPage();
    expect(fx.rpcs).toContainEqual(["mark_thread_read", { p_phone: PHONE }]);
  });

  it("offers earlier texts when there are more than a page, anchored to the oldest one showing", async () => {
    const many = Array.from({ length: 201 }, (_, i) => row(`x${i}`, new Date(Date.UTC(2026, 10, 8, 14, 0, 0) - i * 60_000).toISOString()));
    thread(many);
    const out = await threadPage();
    expect(out).toContain(`href="/office/inbox/%2B18565550142?n=400#m-x199"`);
    expect(out).not.toContain('id="m-x200"'); // the extra row only proves there are more
    expect(out).toContain('id="m-x199"');

    fx.queries = [];
    await threadPage({ n: "400" });
    expect(fx.queries.find((q) => q.table === "messages" && !q.head && q.limit !== 20)?.limit).toBe(401);
  });

  it("closes the reply box after STOP and says since when", async () => {
    thread(ROWS, { sms_opt_outs: { data: { opted_out_at: "2026-11-08T14:22:00Z" } } });
    const out = await threadPage();
    expect(out).toContain("Texting is paused");
    expect(out).toContain("replied STOP today at 9:22 AM");
    expect(out).toContain("No override or resend is available");
    expect(out).not.toContain("<textarea");
  });

  it("closes the reply box for a number that never agreed and never texted", async () => {
    thread([], { can_text: { data: false } });
    const out = await threadPage();
    expect(fx.rpcs).toContainEqual(["can_text", { p_phone: PHONE, p_reply: true }]);
    expect(out).toContain("hasn&#x27;t agreed to texts");
    expect(out).toContain("No texts with this number yet.");
    expect(out).not.toContain("<textarea");
  });

  it("keeps sending off when a check fails, rather than guessing", async () => {
    thread(ROWS, { can_text: { error: { message: "down" } } });
    expect(await threadPage()).toContain("couldn&#x27;t check");
    thread(ROWS, { sms_opt_outs: { error: { message: "down" } } });
    const out = await threadPage();
    expect(out).toContain("couldn&#x27;t check");
    expect(out).not.toContain("<textarea");
  });

  it("titles a stranger's conversation with the number, not the placeholder lead name", async () => {
    thread(ROWS, { leads: { data: { id: "lead-9", name: "New texter +18565550142", stage: "new" } } });
    const out = await threadPage();
    expect(out).toContain(">(856) 555-0142</h1>");
    expect(out).toContain('href="/office/leads/lead-9"');
  });

  it("says the conversation is unavailable instead of showing it as empty", async () => {
    thread([], { messages: { data: null, error: { message: "down" } } });
    const out = await threadPage();
    expect(out).toContain("This conversation is unavailable");
    expect(out).not.toContain("No texts with this number yet.");
    expect(out).not.toContain("<textarea");
  });

  it("is not found for something that isn't a phone number", async () => {
    await expect(threadPage({}, "not-a-number")).rejects.toThrow("notFound");
  });

  it("is for office staff only", async () => {
    fx.member = { role: "driver" };
    await expect(threadPage()).rejects.toThrow("redirect:/login");
  });
});

describe("inbox list page", () => {
  // The list and the call log are async components inside the page, so this waits for them.
  const inbox = async (query: Record<string, string> = {}) => {
    const { prelude } = await prerender(await InboxPage({ params: Promise.resolve({}), searchParams: Promise.resolve(query) }));
    // The streaming renderer separates adjacent text with empty comments.
    return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
  };

  it("lists conversations and opens a number's conversation instead of sending blind", async () => {
    fx.answer = (q) => (q.table === "messages" && !q.head && q.limit === 500
      ? { data: [{ phone: PHONE, body: "Can you confirm tomorrow?", direction: "in", status: "received", media_urls: [], read_at: null, created_at: "2026-11-08T14:12:00Z", lead_id: "lead-1", customer_id: null, leads: { name: "Jordan Reyes" }, customers: null }] }
      : {});
    const out = await inbox();
    expect(out).toContain('href="/office/inbox/%2B18565550142"');
    expect(out).toContain("Jordan Reyes");
    expect(out).toContain("1 new");
    expect(out).toContain("Text a number");
    expect(out).toContain("Open conversation");
    // The old form took a message for any number; the consent rule refuses most of those.
    expect(out).not.toContain('name="body"');
  });

  it("says texts are unavailable when they can't be read", async () => {
    fx.answer = (q) => (q.table === "messages" && q.limit === 500 ? { data: null, error: { message: "down" } } : {});
    const out = await inbox();
    expect(out).toContain("Texts is unavailable");
    expect(out).not.toContain("No texts yet");
  });

  it("doesn't read texts for the calls tab", async () => {
    await inbox({ tab: "calls" });
    expect(fx.queries.some((q) => q.table === "messages")).toBe(false);
    expect(fx.queries.some((q) => q.table === "phone_calls")).toBe(true);
  });
});

describe("pulse route", () => {
  const ask = (body: unknown) => pulseRoute(new Request("http://app.test/api/inbox/pulse", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

  it("answers staff with the conversation's pulse and is never cached", async () => {
    fx.answer = (q) => (q.head ? { count: 2 } : { data: [{ id: "m3", status: "sent" }, { id: "m2", status: "received" }] });
    const response = await ask({ phone: PHONE });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ pulse: "t|2|m3|sr" });
    expect(fx.queries.find((q) => !q.head)?.filters).toEqual({ phone: PHONE });
  });

  it("answers with the list's pulse when no number is given", async () => {
    fx.answer = (q) => (q.head ? { count: q.filters.status === "queued" ? 1 : 0 } : { data: [{ id: "m9", status: "queued" }] });
    expect(await (await ask({})).json()).toEqual({ pulse: "l|0|1|m9|q" });
    expect(await (await ask(null)).json()).toEqual({ pulse: "l|0|1|m9|q" });
  });

  it("refuses anyone who isn't office staff, without reading anything", async () => {
    for (const member of [null, { role: "driver" }, { role: "crew" }]) {
      fx.member = member;
      fx.queries = [];
      const response = await ask({ phone: PHONE });
      expect(response.status).toBe(401);
      expect(fx.queries).toHaveLength(0);
    }
  });

  it("rejects something that isn't a phone number", async () => {
    expect((await ask({ phone: "12345" })).status).toBe(400);
    expect(fx.queries).toHaveLength(0);
  });
});

describe("sending from the conversation", () => {
  it("sends through send_text, drains the outbox and reloads the office", async () => {
    expect(await sendTextInline("(856) 555-0142", "  On our way  ")).toEqual({ ok: true });
    expect(fx.rpcs).toEqual([["send_text", { p_phone: PHONE, p_body: "On our way" }]]);
    expect(fx.drained).toBe(1);
    expect(fx.revalidated).toEqual(["/office"]);
  });

  it("hands back the database's refusal as a sentence and sends nothing", async () => {
    fx.rpcAnswer = () => ({ error: { message: "this number replied STOP; they have to text START before we can text them" } });
    expect(await sendTextInline(PHONE, "Hello")).toEqual({ ok: false, error: "This number replied STOP; they have to text START before we can text them." });
    expect(fx.drained).toBe(0);
    expect(fx.revalidated).toEqual([]);
  });

  it("refuses a bad number or an empty text before reaching the database", async () => {
    expect(await sendTextInline("12345", "Hello")).toMatchObject({ ok: false });
    expect(await sendTextInline(PHONE, "   ")).toMatchObject({ ok: false });
    // Arguments come over the wire: anything can be sent in their place.
    expect(await sendTextInline({ toString: () => PHONE } as never, ["Hello"] as never)).toMatchObject({ ok: false });
    expect(fx.rpcs).toHaveLength(0);
  });

  it("is for office staff only", async () => {
    fx.member = { role: "driver" };
    await expect(sendTextInline(PHONE, "Hello")).rejects.toThrow("redirect:/login");
    expect(fx.rpcs).toHaveLength(0);
  });
});

describe("text a number", () => {
  const form = (phone: string) => { const f = new FormData(); f.set("phone", phone); return f; };
  it("opens that number's conversation", async () => {
    await expect(openThread(form("856-555-0142"))).rejects.toThrow("redirect:/office/inbox/%2B18565550142");
  });
  it("asks again for something that isn't a mobile number", async () => {
    await expect(openThread(form("555-0142"))).rejects.toThrow(/redirect:\/office\/inbox\?error=Enter\+a\+10-digit\+mobile\+number/);
  });
});
