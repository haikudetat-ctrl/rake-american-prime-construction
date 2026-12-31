import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RailCard, WithRail } from "@/app/_ui/context-rail";
import { ConversationHeader, ConversationRail, ConversationScreen, TextingBlocked, ThreadRows, type Linked } from "@/app/office/inbox/_parts";
import { companyToday } from "@/lib/dates";
import { formatPhone } from "@/lib/phone";
import type { Thread } from "@/lib/phone/inbox";
import type { Texting, ThreadMessage } from "@/lib/phone/thread";
import { PreviewConversation } from "./_preview";

export const metadata: Metadata = { title: "Inbox preview", robots: { index: false, follow: false } };

const STATES = [
  { id: "open", label: "Conversation" },
  { id: "long", label: "Long" },
  { id: "paused", label: "Replied STOP" },
  { id: "no-consent", label: "No consent" },
  { id: "list", label: "Inbox list" },
] as const;
type State = (typeof STATES)[number]["id"];

const PHONE = "+18565550142";
const HOUR = 3_600_000;

/** Example texts, timed back from `now` so the day labels read "Yesterday" and "Today". */
function sample(state: State, now: number): ThreadMessage[] {
  const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR).toISOString();
  const text = (id: string, direction: "in" | "out", body: string, hoursAgo: number, more: Partial<ThreadMessage> = {}): ThreadMessage => ({
    id, direction, body, media: 0, status: direction === "in" ? "received" : "sent", error: null, at: at(hoursAgo), ...more,
  });
  if (state === "no-consent") return [];
  if (state === "long") {
    return Array.from({ length: 48 }, (_, i) =>
      text(`long-${i}`, i % 3 === 2 ? "out" : "in", i % 3 === 2 ? `Got it, thanks. (${i + 1})` : `Example text ${i + 1}: a line or two about the job, long enough to wrap on a phone.`, (48 - i) * 2.5),
    );
  }
  const start = [
    text("a", "in", "Hi, is this American Prime? I have a leak around a vent pipe.", 26),
    text("b", "out", "Yes it is. Can you send a photo of the area?", 25.8),
    text("c", "in", "Hi, the leak is around the vent. Here is a photo.", 3, { media: 1 }),
    text("d", "out", "Thanks, Jordan. We’ll review the photo and call you about a visit.", 2.9),
  ];
  if (state === "paused") return [...start, text("stop", "in", "STOP", 0.4)];
  return [
    ...start,
    text("e", "out", "Does 2 PM tomorrow work for a visit?", 1.2, { status: "failed", error: "Twilio could not be reached" }),
    text("f", "out", "We have your request.", 0.02, { status: "queued" }),
  ];
}

function threads(now: number): Thread[] {
  const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR).toISOString();
  const row = (t: Partial<Thread> & Pick<Thread, "phone" | "lastBody" | "lastAt">): Thread => ({
    name: null, leadId: null, customerId: null, lastDirection: "in", lastStatus: "received", lastMedia: 0, unread: 0, ...t,
  });
  return [
    row({ phone: PHONE, name: "Jordan Reyes", lastBody: "Can you confirm tomorrow’s arrival?", lastAt: at(0.2), unread: 2 }),
    row({ phone: "+16095550117", name: "Taylor Smith", lastBody: "Does 2 PM tomorrow work for a visit?", lastAt: at(1.2), lastDirection: "out", lastStatus: "failed" }),
    row({ phone: "+16095550163", name: "Example Builders", lastBody: "", lastMedia: 2, lastAt: at(27) }),
    row({ phone: "+18565550188", name: "New texter +18565550188", lastBody: "Do you rent 20 yard dumpsters? We are clearing out a garage and a shed this weekend and need one dropped in the driveway by Friday if possible.", lastAt: at(75) }),
    row({ phone: "+16095550121", name: "Morgan Lee", lastBody: "Thanks, the crew did a great job.", lastAt: at(24 * 40), lastDirection: "out", lastStatus: "sent" }),
  ];
}

/**
 * The inbox screens with synthetic texts, for design review on previews and
 * local builds: no sign-in, no database, nothing sent. Production deploys
 * return 404. The frame around it stands in for the office shell (same
 * paddings, a bar where the phone tab bar sits) so the heights are the real ones.
 */
export default async function InboxPreviewPage({ searchParams }: PageProps<"/dev/inbox">) {
  if (process.env.VERCEL_ENV === "production") notFound();
  const wanted = (await searchParams).state;
  const state: State = STATES.find((s) => s.id === wanted)?.id ?? "open";
  const now = new Date().getTime();
  const today = companyToday();

  const known = state !== "no-consent";
  const name = known ? "Jordan Reyes" : formatPhone(PHONE);
  const linked: Linked = known
    ? { lead: { id: "preview", name: "Jordan Reyes", stage: "new" }, customer: { id: "preview", name: "Jordan Reyes" } }
    : { lead: null, customer: null };
  const texting: Texting = state === "paused" ? { kind: "paused", since: new Date(now - 0.4 * HOUR).toISOString() }
    : state === "no-consent" ? { kind: "no_consent" }
      : { kind: "open" };

  const tabs = (className: string, item: string) => (
    <nav aria-label="Preview states" className={className}>
      {STATES.map((s) => (
        <Link key={s.id} href={`/dev/inbox?state=${s.id}`} aria-current={s.id === state ? "page" : undefined} className={`${item} ${s.id === state ? "font-semibold text-accent" : "text-muted"}`}>
          {s.label}
        </Link>
      ))}
    </nav>
  );

  return (
    <div className="flex flex-1 flex-col lg:flex-row">
      <aside className="hidden border-r border-border/60 bg-surface p-5 lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-56 lg:shrink-0 lg:flex-col lg:gap-4">
        <p className="eyebrow">Synthetic data · not linked from the app</p>
        {tabs("flex flex-col gap-1", "flex min-h-10 items-center rounded-row px-2.5 text-sm")}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="mx-auto w-full max-w-6xl flex-1 space-y-5 px-4 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:px-8 lg:py-8">
          {state === "list" ? (
            <>
              <header className="space-y-1">
                <p className="eyebrow">Office · Inbox</p>
                <h1 className="page-title">Inbox</h1>
                <p className="text-muted">Texts and calls to the business number.</p>
              </header>
              <WithRail
                rail={
                  <RailCard title="Text a number">
                    <label className="label">
                      <span>Mobile number</span>
                      <input type="tel" placeholder="(609) 555-0100" className="input" />
                    </label>
                    <button type="button" className="btn w-full">Open conversation</button>
                    <p className="text-xs text-muted">Texts go out from the business number, and only to people who agreed to texts or texted us first.</p>
                  </RailCard>
                }
              >
                <ThreadRows threads={threads(now)} today={today} />
              </WithRail>
            </>
          ) : (
            <ConversationScreen
              top={<ConversationHeader phone={PHONE} name={name} linked={linked} />}
              rail={<ConversationRail linked={linked} texting={texting} />}
            >
              <PreviewConversation
                key={state}
                phone={PHONE}
                name={name}
                initial={sample(state, now)}
                today={today}
                earlier={state === "long"}
                blocked={texting.kind === "open" ? null : <TextingBlocked texting={texting} today={today} />}
              />
            </ConversationScreen>
          )}
        </main>
      </div>
      {tabs("fixed inset-x-0 bottom-0 z-50 grid min-h-16 grid-cols-5 border-t border-border/60 bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden", "flex items-center justify-center px-1 text-center text-xs")}
    </div>
  );
}
