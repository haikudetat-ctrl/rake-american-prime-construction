import type { SupabaseClient } from "@supabase/supabase-js";

// Keeping an open inbox current without a socket.
//
// The page that renders texts also works out a "pulse": a short fingerprint
// of what it just showed. The browser asks /api/inbox/pulse for the current
// one every few seconds and reloads the page's data only when the two differ.
// A poll that finds nothing new costs a couple of small indexed reads and a
// reply of a few bytes, instead of re-rendering the whole conversation.
//
// The page and the route must agree on the fingerprint, so both call
// loadPulse and neither builds its own.

export type PulseScope = "list" | "thread";

/** First letters are unique across received, queued, sent, failed, delivered, undelivered. */
const letter = (status: string) => status[0] ?? "?";

/**
 * One conversation: its newest text and the state of its latest twenty, so a
 * new text, a "Sending…" that became "Sent", and a failure all change it.
 * The unread total rides along so the Inbox badge keeps up while a
 * conversation is open.
 */
export function threadPulse(recent: { id: string; status: string }[], unread: number): string {
  return `t|${unread}|${recent[0]?.id ?? "none"}|${recent.map((m) => letter(m.status)).join("")}`;
}

/** The whole inbox: the newest text anywhere, how many are unread, how many are still going out. */
export function listPulse(newest: { id: string; status: string } | null, unread: number, queued: number): string {
  return `l|${unread}|${queued}|${newest?.id ?? "none"}|${newest ? letter(newest.status) : ""}`;
}

/**
 * The current pulse for the list (no phone) or one conversation. Null when a
 * read failed: the caller then has nothing to compare and simply tries again.
 */
export async function loadPulse(supabase: SupabaseClient, phone: string | null): Promise<string | null> {
  const unreadQuery = supabase.from("messages").select("id", { count: "exact", head: true }).eq("direction", "in").is("read_at", null);
  if (phone) {
    const [recent, unread] = await Promise.all([
      supabase.from("messages").select("id, status").eq("phone", phone).order("created_at", { ascending: false }).limit(20),
      unreadQuery,
    ]);
    if (recent.error || unread.error) return null;
    return threadPulse(recent.data ?? [], unread.count ?? 0);
  }
  const [newest, unread, queued] = await Promise.all([
    supabase.from("messages").select("id, status").order("created_at", { ascending: false }).limit(1),
    unreadQuery,
    supabase.from("messages").select("id", { count: "exact", head: true }).eq("status", "queued"),
  ]);
  if (newest.error || unread.error || queued.error) return null;
  return listPulse(newest.data?.[0] ?? null, unread.count ?? 0, queued.count ?? 0);
}

/**
 * How long to wait before the next check, given how long nothing has changed.
 * Quick while a conversation is moving, slower once it has gone quiet, so a
 * tab left open all day settles at two requests a minute. Polling stops
 * entirely while the tab is hidden (see LiveRefresh).
 */
export function pollDelay(scope: PulseScope, quietMs: number): number {
  if (quietMs < 2 * 60_000) return scope === "thread" ? 5_000 : 10_000;
  if (quietMs < 10 * 60_000) return scope === "thread" ? 15_000 : 20_000;
  return 30_000;
}
