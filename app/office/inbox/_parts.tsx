import Link from "next/link";
import type { ReactNode } from "react";
import { RailCard } from "@/app/_ui/context-rail";
import { Icon } from "@/app/_ui/icon";
import { StatusPill } from "@/app/_ui/status-pill";
import { WorkList, WorkRow } from "@/app/_ui/work-row";
import { STAGE_LABEL, type Stage } from "@/lib/leads/schema";
import { contactName, formatPhone } from "@/lib/phone";
import type { Thread } from "@/lib/phone/inbox";
import { listTime, previewText, statusLabel, whenLabel, type Texting } from "@/lib/phone/thread";
import { WindowFrame } from "./_frame";

// The parts of the inbox that need no script: the list of conversations, and
// around one conversation, who it is, what the number is linked to, and why
// the reply box is closed when it is. Shared with the synthetic preview at
// /dev/inbox, so what gets reviewed there is what the office sees.

/** The newest text in a conversation as one line: who said it, what, and when. */
function LastLine({ thread: t, today }: { thread: Thread; today: string }) {
  return (
    <>
      {t.lastDirection === "out" ? "You: " : ""}
      {previewText(t.lastBody, t.lastMedia) || "(no text)"}{" "}
      {/* The dot travels with the time, so a wrapped line never ends on a stray dot. */}
      <span className="whitespace-nowrap">· {listTime(t.lastAt, today)}</span>
    </>
  );
}

/**
 * Figma V2 58: one row per person, newest conversation first. The pill says
 * what needs attention: unread texts, or a reply of ours that didn't go out.
 */
export function ThreadRows({ threads, today }: { threads: Thread[]; today: string }) {
  return (
    <WorkList label="Texts" headings={["Person", "Last message"]}>
      {threads.map((t) => {
        const status = statusLabel({ direction: t.lastDirection, status: t.lastStatus });
        return (
          <WorkRow
            key={t.phone}
            href={`/office/inbox/${encodeURIComponent(t.phone)}`}
            title={contactName(t.name, t.phone)}
            detail={<LastLine thread={t} today={today} />}
            aside={
              t.unread > 0 ? <StatusPill tone="warning">{t.unread === 1 ? "1 new" : `${t.unread} new`}</StatusPill>
                : status.tone === "danger" ? <StatusPill tone="danger">{status.label}</StatusPill>
                  : undefined
            }
          />
        );
      })}
    </WorkList>
  );
}

/**
 * One conversation's screen: the header on top, then the conversation with the
 * rail beside it, all inside a frame as tall as the window (see WindowFrame),
 * so the history scrolls and the reply box doesn't.
 */
export function ConversationScreen({ top, rail, children }: { top: ReactNode; rail: ReactNode; children: ReactNode }) {
  return (
    <WindowFrame>
      {top}
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_23rem]">
        {children}
        {/* Phones have no rail (Figma V2 59 mobile): its links are in the header. */}
        <aside className="hidden space-y-4 overflow-y-auto lg:block">{rail}</aside>
      </div>
    </WindowFrame>
  );
}

/** The lead and dumpster customer that have this phone number, if any. */
export type Linked = {
  lead: { id: string; name: string; stage: string } | null;
  customer: { id: string; name: string } | null;
};

const Out = ({ size = 12 }: { size?: number }) => <Icon name="arrow-up-right" size={size} className="shrink-0" />;

/**
 * Figma V2 59, "Conversation header". The record links sit here as well as in
 * the rail because phones have no rail: without them, getting from a text to
 * its lead meant scrolling past the whole conversation.
 */
export function ConversationHeader({ phone, name, linked }: { phone: string; name: string; linked: Linked }) {
  // Every pixel the header takes comes out of the history, and on a phone in a
  // browser there are few to spare. So the links are set as tight as Figma draws
  // them (16px lines), and each keeps a finger-sized box that the negative margin
  // lets spill over the space around it instead of pushing the rows apart.
  const link = "-my-2.5 inline-flex min-h-9 items-center gap-1 hover:underline";
  return (
    <header className="flex shrink-0 flex-col gap-1">
      <p className="text-xs font-semibold text-accent">
        <Link href="/office/inbox" className={link}>‹ Inbox</Link>
        <span aria-hidden="true" className="px-1.5">/</span>
        Texts
      </p>
      <div className="flex items-center gap-2.5">
        <h1 className="min-w-0 flex-1 text-2xl leading-tight font-bold tracking-tight break-words sm:text-[30px]">{name}</h1>
        <a href={`tel:${phone}`} className="-my-1.5 inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-semibold text-accent hover:underline">
          Call <Out size={14} />
        </a>
      </div>
      {/* When there is no name the number is already the title. */}
      {name === formatPhone(phone) ? null : <p className="text-xs text-muted">{formatPhone(phone)}</p>}
      {/* If these ever wrap (a very narrow phone), the row gap keeps their boxes from overlapping. */}
      <nav aria-label="Linked records" className="flex flex-wrap gap-x-4 gap-y-5 text-xs font-medium text-accent">
        {linked.lead ? <Link href={`/office/leads/${linked.lead.id}`} className={link}>Lead <Out /></Link> : null}
        {linked.customer ? <Link href={`/office/customers/${linked.customer.id}`} className={link}>Customer <Out /></Link> : null}
        <Link href="/office/inbox?tab=calls" className={link}>Calls &amp; voicemail <Out /></Link>
      </nav>
    </header>
  );
}

/** Figma V2 59 and 60, "Linked records and phone tools": the desktop rail beside a conversation. */
export function ConversationRail({ linked, texting }: { linked: Linked; texting: Texting }) {
  const { lead, customer } = linked;
  return (
    <>
      <RailCard title="Connected to this number">
        {lead || customer ? (
          <ul className="space-y-1.5">
            {lead ? (
              <li>
                <Link className="font-semibold text-accent hover:underline" href={`/office/leads/${lead.id}`}>Lead · {lead.name}</Link>
                <span className="block text-xs text-muted">Stage · {STAGE_LABEL[lead.stage as Stage] ?? lead.stage}</span>
              </li>
            ) : null}
            {customer ? (
              <li><Link className="font-semibold text-accent hover:underline" href={`/office/customers/${customer.id}`}>Customer · {customer.name}</Link></li>
            ) : null}
          </ul>
        ) : (
          <p className="text-muted">No lead or customer has this number yet.</p>
        )}
        <p className="text-xs text-muted">Links open separate records. Changing a lead or customer there doesn&apos;t change these texts.</p>
      </RailCard>
      <RailCard title="Calls and voicemail">
        <Link className="text-sm font-semibold text-accent hover:underline" href="/office/inbox?tab=calls">Open the call log</Link>
        <p className="text-xs text-muted">Answered and missed calls, with any voicemail to play.</p>
      </RailCard>
      <RailCard title="What each status means">
        <dl className="space-y-1 text-xs">
          <div><dt className="inline font-semibold">Sending…</dt> <dd className="inline text-muted">queued, not sent yet</dd></div>
          <div><dt className="inline font-semibold">Sent</dt> <dd className="inline text-muted">sent, not proof it arrived or was read</dd></div>
          <div><dt className="inline font-semibold">Not delivered</dt> <dd className="inline text-muted">failed; the reason shows on the text</dd></div>
        </dl>
      </RailCard>
      {texting.kind === "paused" ? (
        <p className="rounded-row bg-warn-soft p-3 text-xs text-warn">No override or resend is available while this number is opted out.</p>
      ) : null}
    </>
  );
}

/**
 * Figma V2 60, "Texting blocked": takes the reply box's place when no text can
 * go to this number, and says which of the three reasons applies. The database
 * refuses the send in every one of them; this only says so before anyone types.
 */
export function TextingBlocked({ texting, today }: { texting: Exclude<Texting, { kind: "open" }>; today: string }) {
  const copy = {
    paused: {
      title: "Texting is paused",
      body: texting.kind === "paused"
        ? `This number replied STOP ${whenLabel(texting.since, today)}. They have to text START before anyone can text them again.`
        : "",
      note: "No text can be sent from this conversation.",
    },
    unknown: {
      title: "Texting is paused",
      body: "We couldn't check whether this number opted out or agreed to texts, so sending is off for now. Reload to try again.",
      note: "No text can be sent from this conversation.",
    },
    no_consent: {
      title: "This number hasn't agreed to texts",
      body: "They haven't ticked the texting box on a request form or texted the business number. Call or email them instead.",
      note: "The reply box opens as soon as they text this number.",
    },
  }[texting.kind];
  return (
    <div role="status" className="shrink-0 space-y-1.5 rounded-card bg-warn-soft p-3.5">
      <p className="text-[17px] leading-snug font-semibold text-warn">{copy.title}</p>
      <p className="text-[13px] leading-snug">{copy.body}</p>
      <p className="text-[11px] text-muted">{copy.note}</p>
    </div>
  );
}
