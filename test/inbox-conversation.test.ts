import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, useRouter: () => ({ refresh: vi.fn() }) }));
import { Conversation } from "@/app/office/inbox/_conversation";
import { LiveRefresh } from "@/app/office/inbox/_live";
import { ConversationHeader, ConversationRail, ConversationScreen, TextingBlocked, ThreadRows } from "@/app/office/inbox/_parts";
import type { Thread } from "@/lib/phone/inbox";
import type { ThreadMessage } from "@/lib/phone/thread";

// Synthetic texts only. "Today" is Nov 8, 2026 in New York.
const TODAY = "2026-11-08";
const PHONE = "+18565550142";
const html = (el: ReactElement) => renderToStaticMarkup(el);
const text = (id: string, at: string, more: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id, direction: "in", body: `text ${id}`, media: 0, status: "received", error: null, at, ...more,
});
const MESSAGES: ThreadMessage[] = [
  text("m1", "2026-11-07T15:00:00Z", { body: "Is this American Prime?" }),
  text("m2", "2026-11-08T14:12:00Z", { body: "Hi, the leak is around the vent. Here is a photo.", media: 1 }),
  text("m3", "2026-11-08T14:16:00Z", { direction: "out", status: "sent", body: "Thanks, Jordan." }),
  text("m4", "2026-11-08T14:17:00Z", { direction: "out", status: "failed", body: "Does 2 PM work?", error: "they haven't agreed to texts" }),
  text("m5", "2026-11-08T14:18:00Z", { direction: "out", status: "queued", body: "We have your request." }),
];
const send = async () => ({ ok: true as const });
const conversation = (props: Partial<Parameters<typeof Conversation>[0]> = {}) =>
  html(h(Conversation, { phone: PHONE, name: "Jordan Reyes", messages: MESSAGES, today: TODAY, sendAction: send, ...props }));

describe("conversation", () => {
  const out = conversation();

  it("groups texts under their day, oldest first", () => {
    const yesterday = out.indexOf("Yesterday · Nov 7");
    const today = out.indexOf("Today · Nov 8");
    expect(yesterday).toBeGreaterThan(-1);
    expect(today).toBeGreaterThan(yesterday);
    expect(out.indexOf("Is this American Prime?")).toBeLessThan(today);
    expect(out.indexOf("Thanks, Jordan.")).toBeGreaterThan(today);
    expect(out.indexOf("Thanks, Jordan.")).toBeLessThan(out.indexOf("We have your request."));
  });

  it("says what happened to each text, with the time", () => {
    expect(out).toContain("9:12 AM · Received");
    expect(out).toContain("9:16 AM · Sent");
    expect(out).toContain("9:18 AM · Sending…");
    expect(out).toContain("9:17 AM · Not delivered");
  });

  it("shows why a text didn't go out and offers to try again", () => {
    expect(out).toContain("They haven&#x27;t agreed to texts.");
    expect(out).toContain("bg-danger-soft");
    expect(out.match(/Try again/g)).toHaveLength(1);
  });

  it("links a received photo through the staff-only media route, never the Twilio address", () => {
    expect(out).toContain('href="/api/twilio/media/m2/0"');
    expect(out).toContain("Photo 1");
    expect(out).toContain("Open the received attachment");
    expect(out).not.toContain("api.twilio.com");
  });

  it("gives a photo with no words its own time", () => {
    const photoOnly = conversation({ messages: [text("p1", "2026-11-08T14:12:00Z", { body: "", media: 2 })] });
    expect(photoOnly).toContain('href="/api/twilio/media/p1/1"');
    expect(photoOnly.match(/9:12 AM · Received · Open the attachment/g)).toHaveLength(2);
  });

  it("names who said each text for screen readers and announces new ones", () => {
    expect(out).toContain('role="log"');
    expect(out).toContain('<span class="sr-only">Jordan Reyes: </span>');
    expect(out).toContain('<span class="sr-only">You: </span>');
  });

  it("has a reply box limited to one text's length", () => {
    const box = out.match(/<textarea[^>]*>/)?.[0] ?? "";
    expect(box).toContain('maxLength="1600"');
    expect(box).toContain('name="body"');
    expect(box).toContain("required");
    expect(out).toContain(`<input type="hidden" name="phone" value="${PHONE}"/>`);
    expect(out).toContain("0 / 1600");
  });

  it("leaves Send usable until the script loads, so the plain form post still works", () => {
    const fallback = conversation({ fallbackAction: async () => {}, returnTo: "/office/inbox/%2B18565550142" });
    expect(fallback).toContain('<input type="hidden" name="returnTo" value="/office/inbox/%2B18565550142"/>');
    expect(fallback.match(/<button class="btn[^>]*>Send<\/button>/)?.[0]).not.toContain("disabled");
  });

  it("puts the reason in place of the reply box when the number can't be texted", () => {
    const blocked = conversation({ blocked: h("p", { id: "why" }, "Texting is paused") });
    expect(blocked).toContain('<p id="why">Texting is paused</p>');
    expect(blocked).not.toContain("<textarea");
    expect(blocked).not.toContain("Try again");
  });

  it("offers earlier texts only when there are some", () => {
    expect(out).not.toContain("Show earlier texts");
    expect(conversation({ earlierHref: "/office/inbox/x?n=400#m-m1" })).toContain('href="/office/inbox/x?n=400#m-m1"');
  });

  it("says so when there are no texts yet", () => {
    expect(conversation({ messages: [] })).toContain("No texts with this number yet.");
  });

  it("anchors each text so a link can land on it", () => {
    expect(out).toContain('id="m-m1"');
  });
});

describe("conversation header and rail", () => {
  const linked = { lead: { id: "lead-1", name: "Jordan Reyes", stage: "proposal_sent" }, customer: { id: "cust-1", name: "Jordan Reyes" } };

  it("links back to the inbox, to a call, and to the records for this number", () => {
    const out = html(h(ConversationHeader, { phone: PHONE, name: "Jordan Reyes", linked }));
    expect(out).toContain('href="/office/inbox"');
    expect(out).toContain(`href="tel:${PHONE}"`);
    expect(out).toContain('href="/office/leads/lead-1"');
    expect(out).toContain('href="/office/customers/cust-1"');
    expect(out).toContain('href="/office/inbox?tab=calls"');
    expect(out).toContain("(856) 555-0142");
  });

  it("doesn't repeat the number under a title that is already the number", () => {
    const out = html(h(ConversationHeader, { phone: PHONE, name: "(856) 555-0142", linked: { lead: null, customer: null } }));
    expect(out.match(/\(856\) 555-0142/g)).toHaveLength(1);
    expect(out).not.toContain("/office/leads/");
  });

  it("shows the lead's stage in the rail and the no-override note only after STOP", () => {
    const open = html(h(ConversationRail, { linked, texting: { kind: "open" } }));
    expect(open).toContain("Stage · Proposal sent");
    expect(open).not.toContain("No override");
    expect(open).toContain("not proof it arrived or was read");
    const paused = html(h(ConversationRail, { linked: { lead: null, customer: null }, texting: { kind: "paused", since: "2026-11-08T14:22:00Z" } }));
    expect(paused).toContain("No lead or customer has this number yet.");
    expect(paused).toContain("No override or resend is available while this number is opted out.");
  });
});

describe("conversation frame", () => {
  const out = html(h(ConversationScreen, { top: h("p", null, "the header"), rail: h("p", null, "the rail"), children: h("p", null, "the texts") }));

  it("holds the header, then the conversation with the rail beside it", () => {
    expect(out.indexOf("the header")).toBeGreaterThan(-1);
    expect(out.indexOf("the texts")).toBeGreaterThan(out.indexOf("the header"));
    expect(out.indexOf("the rail")).toBeGreaterThan(out.indexOf("the texts"));
  });
  it("is sized by CSS alone until its position is measured, so it is right before the script loads", () => {
    expect(out).not.toContain("style=");
    expect(out).toContain("var(--frame-top,1.25rem)");
    expect(out).toContain("var(--frame-top,2rem)");
  });
  it("assumes the spacing the office shell really has", () => {
    // WindowFrame's height formulas repeat the shell's padding around a page. If the
    // shell changes, this fails and points at the numbers that have to change with it.
    const shell = readFileSync(join(__dirname, "..", "app", "office", "layout.tsx"), "utf8");
    expect(shell).toContain(" pt-5 "); // 1.25rem above the page on phones
    expect(shell).toContain("pb-[calc(6rem+env(safe-area-inset-bottom))]"); // room for the phone tab bar
    expect(shell).toContain("lg:py-8"); // 2rem above and below from lg up
  });
});

describe("why texting is closed", () => {
  it("says when they replied STOP", () => {
    const out = html(h(TextingBlocked, { texting: { kind: "paused", since: "2026-11-08T14:22:00Z" }, today: TODAY }));
    expect(out).toContain("Texting is paused");
    expect(out).toContain("replied STOP today at 9:22 AM");
    expect(out).toContain("text START");
    expect(out).toContain('role="status"');
  });
  it("says to call or email when they never agreed", () => {
    const out = html(h(TextingBlocked, { texting: { kind: "no_consent" }, today: TODAY }));
    expect(out).toContain("hasn&#x27;t agreed to texts");
    expect(out).toContain("Call or email them instead.");
    expect(out).toContain("opens as soon as they text this number");
  });
  it("doesn't guess when the check failed", () => {
    const out = html(h(TextingBlocked, { texting: { kind: "unknown" }, today: TODAY }));
    expect(out).toContain("couldn&#x27;t check");
    expect(out).toContain("Reload to try again.");
  });
});

describe("inbox list rows", () => {
  const thread = (t: Partial<Thread> & Pick<Thread, "phone">): Thread => ({
    name: null, leadId: null, customerId: null, lastBody: "Hello", lastAt: "2026-11-08T14:12:00Z", lastDirection: "in", lastStatus: "received", lastMedia: 0, unread: 0, ...t,
  });
  const out = html(h(ThreadRows, {
    today: TODAY,
    threads: [
      thread({ phone: "+16095550101", name: "Pat Example", unread: 2 }),
      thread({ phone: "+16095550102", name: "Sam Example", lastDirection: "out", lastStatus: "failed", lastBody: "Does 2 PM work?", lastAt: "2026-11-07T14:12:00Z" }),
      thread({ phone: "+16095550103", name: "New texter +16095550103", lastBody: "", lastMedia: 1, lastAt: "2026-11-04T14:12:00Z" }),
      thread({ phone: "+16095550104", name: "Lee Example", lastDirection: "out", lastStatus: "sent", lastBody: "On our way" }),
    ],
  }));

  it("links each person to their conversation", () => {
    expect(out).toContain('href="/office/inbox/%2B16095550101"');
    expect(out).toContain("Pat Example");
  });
  it("flags unread texts, and a reply of ours that didn't go out", () => {
    expect(out).toContain("2 new");
    expect(out.match(/Not delivered/g)).toHaveLength(1);
  });
  it("shows who spoke last, what they said, and when", () => {
    expect(out).toContain('Hello <span class="whitespace-nowrap">· 9:12 AM</span>');
    expect(out).toContain('You: Does 2 PM work? <span class="whitespace-nowrap">· Yesterday</span>');
    // A text that was only a photo still gets a line.
    expect(out).toContain('Photo <span class="whitespace-nowrap">· Wed</span>');
  });
  it("shows a stranger by number, not by the placeholder name", () => {
    expect(out).toContain("(609) 555-0103");
    expect(out).not.toContain("New texter");
  });
});

describe("live refresh", () => {
  it("renders nothing", () => {
    expect(html(h(LiveRefresh, { pulse: "l|0|0|none|", scope: "list" }))).toBe("");
  });
});
