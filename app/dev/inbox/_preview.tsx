"use client";

import { startTransition, useState, type ReactNode } from "react";
import { Conversation } from "@/app/office/inbox/_conversation";
import type { ThreadMessage } from "@/lib/phone/thread";

const REPLIES = ["Thursday morning works for me.", "Thanks! See you then.", "Can you also look at the gutter on the back side while you're here? It has been overflowing since the last storm."];

/**
 * The real conversation component with a stand-in for the server: texts live in
 * this page's memory and nothing is sent anywhere. A reply takes a moment, so
 * "Sending…" is visible, then shows as sent. A reply containing the word "fail"
 * is refused, to show what a refusal looks like.
 */
export function PreviewConversation({ phone, name, initial, today, blocked, earlier = false }: {
  phone: string; name: string; initial: ThreadMessage[]; today: string; blocked?: ReactNode; earlier?: boolean;
}) {
  const [messages, setMessages] = useState(initial);
  const [replies, setReplies] = useState(0);

  async function sendAction(_phone: string, body: string) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    if (/\bfail\b/i.test(body)) return { ok: false as const, error: "This number hasn't agreed to texts: call or email them, or wait for them to text us." };
    // After an await this is no longer part of the send's transition unless we say so.
    startTransition(() => {
      setMessages((all) => [...all, { id: `sent-${all.length}`, direction: "out", body, media: 0, status: "sent", error: null, at: new Date().toISOString() }]);
    });
    return { ok: true as const };
  }

  function receive() {
    setMessages((all) => [...all, { id: `in-${all.length}`, direction: "in", body: REPLIES[replies % REPLIES.length], media: 0, status: "received", error: null, at: new Date().toISOString() }]);
    setReplies((n) => n + 1);
  }

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <p className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <span className="font-semibold tracking-wide uppercase">Synthetic preview</span>
        <span>Nothing here is sent.</span>
        {blocked ? null : <button type="button" onClick={receive} className="font-semibold text-accent underline">Simulate a text from them</button>}
      </p>
      <Conversation
        phone={phone}
        name={name}
        messages={messages}
        today={today}
        blocked={blocked}
        earlierHref={earlier ? "#" : null}
        sendAction={sendAction}
      />
    </div>
  );
}
