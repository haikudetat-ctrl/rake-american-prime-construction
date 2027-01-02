import { addDays, COMPANY_TIMEZONE } from "@/lib/dates";

// What the conversation screen says about a set of texts: which day they
// fall on, what time, what happened to each one, and whether this number can
// be texted at all. Pure, so it is tested, and so the server and the browser
// work out exactly the same words.
//
// Dates are put together by hand from numeric parts instead of
// toLocaleString: Node and browsers ship different ICU data (a narrow
// no-break space before "AM" in one, a plain space in another), and this
// module renders on both sides of hydration.

/** Twilio's ceiling for one message body, and the database's (send_text). */
export const MAX_TEXT_LENGTH = 1600;

/**
 * A text this short is always one segment, whatever is in it: 70 UTF-16 units
 * fill one UCS-2 segment, and 70 GSM-7 characters are at most 140 septets.
 * Below this the composer has no need to load the segment counter.
 */
export const ONE_SEGMENT_LENGTH = 70;

/** How many texts the screen loads at once, and how many more each "earlier" step adds. */
export const THREAD_PAGE = 200;
const THREAD_MAX = 2000;

/** One text as the screen shows it. `media` is a count: the Twilio URLs stay on the server. */
export type ThreadMessage = {
  id: string;
  direction: "in" | "out";
  body: string;
  media: number;
  status: string;
  error: string | null;
  at: string;
  /** Shown the moment Send is pressed, before the server has answered. */
  pending?: boolean;
};

export type ThreadDay = { key: string; label: string; messages: ThreadMessage[] };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type Zoned = { key: string; year: number; month: number; day: number; hour: number; minute: number };

/** A timestamp as calendar and clock numbers in the company's zone. */
function zoned(iso: string, timeZone: string): Zoned {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  );
  return {
    key: `${parts.year}-${parts.month}-${parts.day}`,
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute),
  };
}

/** The company-zone calendar day (YYYY-MM-DD) a timestamp falls on. */
export function dayKey(iso: string, timeZone = COMPANY_TIMEZONE): string {
  return zoned(iso, timeZone).key;
}

/** "9:12 AM" in the company's zone. */
export function clockLabel(iso: string, timeZone = COMPANY_TIMEZONE): string {
  const { hour, minute } = zoned(iso, timeZone);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

function monthDay(key: string): string {
  return `${MONTHS[Number(key.slice(5, 7)) - 1]} ${Number(key.slice(8, 10))}`;
}

function weekday(key: string): string {
  return WEEKDAYS[new Date(`${key}T12:00:00Z`).getUTCDay()];
}

/**
 * Whether a day has to name its year. Not when it is this calendar year, and
 * not in the months after New Year either: on Jan 2, "Thu · Dec 31" says more
 * than "Dec 31, 2026", and a text can't be from a December that hasn't come.
 */
function needsYear(key: string, today: string): boolean {
  return key.slice(0, 4) !== today.slice(0, 4) && key <= addDays(today, -180);
}

/**
 * The divider above a day's texts (Figma V2 59: "Today · Nov 8"). Older days
 * name the weekday; a day far enough back to need its year names that instead.
 */
export function dayLabel(key: string, today: string): string {
  if (key === today) return `Today · ${monthDay(key)}`;
  if (key === addDays(today, -1)) return `Yesterday · ${monthDay(key)}`;
  if (!needsYear(key, today)) return `${weekday(key)} · ${monthDay(key)}`;
  return `${monthDay(key)}, ${key.slice(0, 4)}`;
}

/** Texts in the order given (oldest first), split where the company's calendar day changes. */
export function groupByDay(messages: ThreadMessage[], today: string, timeZone = COMPANY_TIMEZONE): ThreadDay[] {
  const days: ThreadDay[] = [];
  for (const message of messages) {
    const key = dayKey(message.at, timeZone);
    const last = days[days.length - 1];
    if (last?.key === key) last.messages.push(message);
    else days.push({ key, label: dayLabel(key, today), messages: [message] });
  }
  return days;
}

/**
 * When something happened, for a sentence: "today at 9:22 AM", "yesterday at
 * 9:22 AM", "on Nov 2 at 9:22 AM", "on Nov 2, 2025".
 */
export function whenLabel(iso: string, today: string, timeZone = COMPANY_TIMEZONE): string {
  const key = dayKey(iso, timeZone);
  const clock = clockLabel(iso, timeZone);
  if (key === today) return `today at ${clock}`;
  if (key === addDays(today, -1)) return `yesterday at ${clock}`;
  if (!needsYear(key, today)) return `on ${monthDay(key)} at ${clock}`;
  return `on ${monthDay(key)}, ${key.slice(0, 4)}`;
}

/**
 * When a conversation last moved, for the inbox list: the time today,
 * "Yesterday", the weekday this week, then the date. A clock time rather
 * than "12m ago", because the list only reloads when something changes and
 * an age would sit there going stale.
 */
export function listTime(iso: string, today: string, timeZone = COMPANY_TIMEZONE): string {
  const key = dayKey(iso, timeZone);
  if (key === today) return clockLabel(iso, timeZone);
  if (key === addDays(today, -1)) return "Yesterday";
  if (key > addDays(today, -7) && key < today) return weekday(key);
  if (!needsYear(key, today)) return monthDay(key);
  return `${monthDay(key)}, ${key.slice(0, 4)}`;
}

export type StatusTone = "neutral" | "danger";

/**
 * What happened to a text, in the words the screen's legend uses. "Sent" means
 * Twilio took it, not that a phone received it. Delivered and undelivered are
 * named here so the screen is ready for delivery receipts; nothing writes them yet.
 */
export function statusLabel(message: Pick<ThreadMessage, "direction" | "status">): { label: string; tone: StatusTone } {
  if (message.direction === "in") return { label: "Received", tone: "neutral" };
  switch (message.status) {
    case "queued": return { label: "Sending…", tone: "neutral" };
    case "sent": return { label: "Sent", tone: "neutral" };
    case "delivered": return { label: "Delivered", tone: "neutral" };
    case "failed":
    case "undelivered": return { label: "Not delivered", tone: "danger" };
    default: return { label: sentence(message.status).replace(/\.$/, ""), tone: "neutral" };
  }
}

/** The list's one-line version of a text: whitespace collapsed, cut at a word, photos named. */
export function previewText(body: string, media = 0, max = 90): string {
  const text = body.replace(/\s+/g, " ").trim();
  if (!text) return media > 1 ? `${media} photos` : media === 1 ? "Photo" : "";
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?]+$/, "")}…`;
}

/** Database refusals arrive as lowercase RAISE text; shown inline they read as a sentence. */
export function sentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const capital = trimmed[0].toUpperCase() + trimmed.slice(1);
  return /[.!?…]$/.test(capital) ? capital : `${capital}.`;
}

/**
 * Whether a reply can go to this number, and if not, why (Figma V2 60).
 * - paused: they replied STOP.
 * - no_consent: they never ticked a texting box and never texted us (Dec 28 consent rule).
 * - unknown: a check failed. Sending stays off rather than risk texting someone who said STOP.
 */
export type Texting =
  | { kind: "open" }
  | { kind: "paused"; since: string }
  | { kind: "no_consent" }
  | { kind: "unknown" };

export function textingState(p: {
  optOut: { opted_out_at: string } | null;
  optOutFailed: boolean;
  /** public.can_text for a reply; null when the check itself failed. */
  canText: boolean | null;
}): Texting {
  if (p.optOut) return { kind: "paused", since: p.optOut.opted_out_at };
  if (p.optOutFailed || p.canText === null) return { kind: "unknown" };
  return p.canText ? { kind: "open" } : { kind: "no_consent" };
}

/** How many texts to load from a `?n=` value: whole pages, between one page and the cap. */
export function threadWindow(input: unknown): number {
  const n = typeof input === "string" ? Number.parseInt(input, 10) : NaN;
  if (!Number.isFinite(n) || n <= THREAD_PAGE) return THREAD_PAGE;
  return Math.min(THREAD_MAX, Math.ceil(n / THREAD_PAGE) * THREAD_PAGE);
}

/** The next, larger window, or null at the cap. */
export function nextThreadWindow(current: number): number | null {
  return current >= THREAD_MAX ? null : Math.min(THREAD_MAX, current + THREAD_PAGE);
}
