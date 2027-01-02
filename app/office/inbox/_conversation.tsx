"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import {
  startTransition, useEffect, useOptimistic, useRef, useState, useSyncExternalStore,
  type FormEvent, type KeyboardEvent, type ReactNode,
} from "react";
import { Icon } from "@/app/_ui/icon";
import type { Segments } from "@/lib/phone/segments";
import {
  clockLabel, groupByDay, MAX_TEXT_LENGTH, ONE_SEGMENT_LENGTH, previewText, sentence, statusLabel,
  type ThreadMessage,
} from "@/lib/phone/thread";

type SendResult = { ok: true } | { ok: false; error: string };

/** The connection dropped mid-send: the text may or may not have been queued. */
const UNCONFIRMED = "We couldn't confirm that text went out: the connection dropped. Check the conversation before sending it again.";

const noSubscription = () => () => {};

/**
 * One conversation (Figma V2 59 and 60): the texts with a number, newest at the
 * bottom, and a reply box that stays put while the history scrolls.
 *
 * - The history is a reversed flex column, so the browser itself opens it at the
 *   newest text and keeps it there as texts arrive, with no script and no jump
 *   after load. Scroll up and it stays where you are; a "New text" button
 *   appears if something comes in meanwhile.
 * - A reply shows at once as "Sending…" while the server queues it. If the
 *   server refuses it (they replied STOP, no consent, too long), the reason
 *   shows above the reply box and the words go back into it.
 * - `sendAction` is run inside a transition (the `Action` suffix is React's
 *   convention for that). The office page passes the server action; the
 *   synthetic preview at /dev/inbox passes a stand-in.
 */
export function Conversation({
  phone, name, messages, today, earlierHref = null, blocked = null, sendAction, fallbackAction, returnTo,
}: {
  /** The other party, E.164. */
  phone: string;
  name: string;
  /** Oldest first. */
  messages: ThreadMessage[];
  /** The company's calendar day when the page rendered, so day labels match on both sides of hydration. */
  today: string;
  /** The same conversation with an earlier page of texts loaded, when there are more. */
  earlierHref?: string | null;
  /** Shown in place of the reply box when this number can't be texted (Figma V2 60). */
  blocked?: ReactNode;
  sendAction: (phone: string, body: string) => Promise<SendResult>;
  /** What the form posts to if this script never loads: the redirecting `sendText`. */
  fallbackAction?: (form: FormData) => Promise<void>;
  returnTo?: string;
}) {
  const [shown, addPending] = useOptimistic(messages, (current: ThreadMessage[], pending: ThreadMessage) => [...current, pending]);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState({ length: 0, blank: true });
  const [segments, setSegments] = useState<Segments | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [newestWhenLeft, setNewestWhenLeft] = useState<string | null>(null);
  // False on the server and during hydration, true after: until then Send stays
  // enabled so the plain form post still works if the script is slow to arrive.
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);

  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const countSegments = useRef<((text: string) => Segments) | null>(null);
  const newestId = useRef<string | null>(null);

  const days = groupByDay(shown, today);
  const newest = shown[shown.length - 1];
  const hasNew = !atBottom && newest?.direction === "in" && newest.id !== newestWhenLeft;

  useEffect(() => {
    newestId.current = newest?.id ?? null;
  });

  // Whether the newest text is in view. Leaving the bottom records what was
  // newest then, so only texts that arrive afterwards raise the "New text" button.
  useEffect(() => {
    const root = scroller.current;
    const target = end.current;
    if (!root || !target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setAtBottom(entry.isIntersecting);
        if (!entry.isIntersecting) setNewestWhenLeft(newestId.current);
      },
      { root, rootMargin: "0px 0px 64px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  // Anything typed before this script loaded is still in the box: count it, so Send is live.
  useEffect(() => {
    const el = input.current;
    if (!el?.value) return;
    const frame = requestAnimationFrame(() => setDraft({ length: el.value.length, blank: el.value.trim() === "" }));
    return () => cancelAnimationFrame(frame);
  }, []);

  /** In a reversed column the bottom is where scrolling starts, so any large value lands there. */
  function toNewest() {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }

  function measure(text: string) {
    setDraft({ length: text.length, blank: text.trim() === "" });
    if (text.length <= ONE_SEGMENT_LENGTH) return setSegments(null);
    if (countSegments.current) return setSegments(countSegments.current(text));
    // Loaded on demand: most replies are short and never need it.
    import("@/lib/phone/segments")
      .then((module) => {
        countSegments.current = module.countSegments;
        if (input.current) setSegments(module.countSegments(input.current.value));
      })
      .catch(() => undefined);
  }

  /** Grows the box with its text where CSS can't yet (field-sizing: Safari before 26.2, Firefox before 152). */
  function fit(el: HTMLTextAreaElement) {
    if (typeof CSS !== "undefined" && CSS.supports("field-sizing", "content")) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }

  function send(body: string) {
    setProblem(null);
    toNewest();
    startTransition(async () => {
      addPending({
        id: `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        direction: "out", body, media: 0, status: "queued", error: null, at: new Date().toISOString(), pending: true,
      });
      let result: SendResult;
      try {
        result = await sendAction(phone, body);
      } catch (error) {
        // A redirect (signed out) is the router's to follow, not a failed send.
        unstable_rethrow(error);
        result = { ok: false, error: UNCONFIRMED };
      }
      if (result.ok) return;
      // Give the words back, unless a new reply has been started since.
      const el = input.current;
      if (el && el.value.trim() === "") {
        el.value = body;
        measure(body);
        fit(el);
        setProblem(result.error);
      } else {
        setProblem(`${result.error} It said: “${previewText(body, 0, 120)}”`);
      }
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const el = input.current;
    const body = el?.value.trim() ?? "";
    if (!el || !body) return;
    el.value = "";
    measure("");
    fit(el);
    el.focus();
    send(body);
  }

  /** Enter sends where there is a real keyboard; on a phone, Return adds a line and Send sends. */
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    const keyboard = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (!keyboard && !event.metaKey && !event.ctrlKey) return;
    event.preventDefault();
    // Nothing to send: don't trip the browser's "fill out this field" bubble.
    if (event.currentTarget.value.trim()) event.currentTarget.form?.requestSubmit();
  }

  return (
    <section aria-label={`Texts with ${name}`} className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scroller}
          role="log"
          aria-label="Messages"
          tabIndex={0}
          className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overscroll-contain rounded-row"
        >
          {/* First in a reversed column means last on screen: this spacer sits under a
              short conversation so it starts at the top instead of hugging the reply box. */}
          <div aria-hidden="true" className="flex-1" />
          <div className="space-y-3.5">
            {earlierHref ? (
              <p className="text-center">
                <Link href={earlierHref} className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline">
                  Show earlier texts
                </Link>
              </p>
            ) : null}
            {days.length === 0 ? <p className="py-6 text-center text-sm text-muted">No texts with this number yet.</p> : null}
            {days.map((day) => (
              <div key={day.key} role="group" aria-label={day.label} className="space-y-3.5">
                <p className="text-center text-[11px] font-semibold tracking-wide text-muted uppercase">{day.label}</p>
                {day.messages.map((message) => (
                  <Bubble
                    key={message.id}
                    message={message}
                    name={name}
                    onRetry={blocked ? undefined : () => send(message.body)}
                  />
                ))}
              </div>
            ))}
            <div ref={end} aria-hidden="true" className="h-px" />
          </div>
        </div>
        {hasNew ? (
          <button
            type="button"
            onClick={toNewest}
            className="absolute bottom-2 left-1/2 inline-flex min-h-11 -translate-x-1/2 items-center gap-1.5 rounded-full bg-foreground px-4 text-sm font-semibold text-background shadow-lg"
          >
            New text <Icon name="arrow-down" size={16} />
          </button>
        ) : null}
      </div>

      {blocked ?? (
        <form action={fallbackAction} onSubmit={onSubmit} className="group shrink-0 space-y-2 rounded-card border border-border/60 bg-surface p-3">
          <input type="hidden" name="phone" value={phone} />
          {returnTo ? <input type="hidden" name="returnTo" value={returnTo} /> : null}
          {problem ? <p role="alert" className="rounded-row bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
          <label className="sr-only" htmlFor="reply">Reply to {name}</label>
          {/* 16px text: anything smaller makes an iPhone zoom the page on focus. */}
          <textarea
            id="reply"
            ref={input}
            name="body"
            required
            rows={1}
            maxLength={MAX_TEXT_LENGTH}
            placeholder="Reply from the business number…"
            className="block max-h-40 min-h-12 w-full resize-none field-sizing-content rounded-row bg-background px-3 py-3 text-base placeholder:text-muted"
            onInput={(event) => {
              measure(event.currentTarget.value);
              fit(event.currentTarget);
              if (problem) setProblem(null);
            }}
            onKeyDown={onKeyDown}
          />
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-[11px] text-muted">
              <span className={draft.length > MAX_TEXT_LENGTH - 100 ? "font-semibold text-warn" : undefined}>
                {draft.length} / {MAX_TEXT_LENGTH}
              </span>
              {segments && segments.count > 1 ? (
                <span>
                  {" "}· sends as {segments.count} texts{segments.unicode ? " (an emoji or symbol makes each one shorter)" : ""}
                </span>
              ) : null}
              <span className="hidden pointer-fine:inline"> · Enter sends, Shift+Enter adds a line</span>
            </p>
            {/* Dimmed by CSS while the box is empty, so it looks the same before and after the script loads. */}
            <button className="btn shrink-0 group-has-[textarea:placeholder-shown]:opacity-50" disabled={hydrated && draft.blank}>Send</button>
          </div>
        </form>
      )}
    </section>
  );
}

/** One text. Received on the left on white; ours on the right, tinted (red when it didn't go out). */
function Bubble({ message, name, onRetry }: { message: ThreadMessage; name: string; onRetry?: () => void }) {
  const ours = message.direction === "out";
  const status = statusLabel(message);
  const failed = status.tone === "danger";
  const meta = `${clockLabel(message.at)} · ${status.label}`;
  const surface = ours ? (failed ? "bg-danger-soft" : "bg-ok-soft") : "border border-border/60 bg-surface";
  // On a tint, muted grey falls just under AA at this size; ink at 70% clears it.
  const metaTone = failed ? "font-semibold text-danger" : ours ? "text-foreground/70" : "text-muted";

  return (
    <div id={`m-${message.id}`} className={`flex scroll-mt-4 flex-col gap-2 ${ours ? "items-end" : "items-start"}`}>
      {message.body || message.media === 0 ? (
        <div className={`max-w-[83%] space-y-1.5 rounded-rail p-3.5 ${surface}`}>
          <p className="text-[15px] leading-snug break-words whitespace-pre-wrap">
            <span className="sr-only">{ours ? "You" : name}: </span>
            {message.body}
          </p>
          <p className={`text-[11px] ${metaTone}`}>{meta}</p>
          {failed && message.error ? <p className="text-xs text-danger">{sentence(message.error)}</p> : null}
          {failed && onRetry && !message.pending ? (
            <button type="button" onClick={onRetry} className="-my-1 inline-flex min-h-9 items-center text-xs font-semibold text-danger underline">
              Try again
            </button>
          ) : null}
        </div>
      ) : null}
      {Array.from({ length: message.media }, (_, index) => (
        <a
          key={index}
          href={`/api/twilio/media/${message.id}/${index}`}
          target="_blank"
          rel="noreferrer"
          className="block max-w-[83%] space-y-1.5 rounded-rail border border-border/60 bg-surface p-3.5 hover:border-border"
        >
          <span className="flex items-center gap-2 text-[15px] font-semibold text-accent">
            <Icon name="image" size={18} />
            Photo {index + 1}
            <Icon name="arrow-up-right" size={16} />
          </span>
          <span className="block text-[11px] text-muted">{message.body ? "Open the received attachment" : `${meta} · Open the attachment`}</span>
        </a>
      ))}
    </div>
  );
}
