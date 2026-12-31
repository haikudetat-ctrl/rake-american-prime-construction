"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { back, errorText, str } from "@/lib/flash";
import { toE164 } from "@/lib/phone";
import { sentence } from "@/lib/phone/thread";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// The conversation screen's own actions. Like every office action these
// re-check the caller's role, and the database decides whether the text may
// go at all (send_text: opt-outs, the Dec 28 consent rule, length).

/** Sent: the screen reloads its texts. Refused: why, and the composer keeps what was typed. */
export type SendTextState = { ok: true } | { ok: false; error: string };

/**
 * Sends a reply without leaving the conversation. The older `sendText` in
 * app/office/actions.ts does the same and then redirects with a notice; the
 * composer falls back to it only when its script hasn't loaded.
 */
export async function sendTextInline(phoneInput: string, bodyInput: string): Promise<SendTextState> {
  await requireStaff();
  // Arguments arrive over the wire like any POST; treat them as unknown.
  const phone = typeof phoneInput === "string" ? toE164(phoneInput) : null;
  const body = typeof bodyInput === "string" ? bodyInput.trim() : "";
  if (!phone) return { ok: false, error: "That isn't a 10-digit mobile number." };
  if (!body) return { ok: false, error: "Write a message first." };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("send_text", { p_phone: phone, p_body: body });
  if (error) return { ok: false, error: sentence(errorText(error)) };

  // Send now rather than on the next five-minute cron run.
  const { drainOutbox } = await import("@/lib/outbox/drain");
  await drainOutbox(5).catch(() => null);
  // Re-renders this conversation in the same round trip, and the Inbox badge with it.
  revalidatePath("/office", "layout");
  return { ok: true };
}

/**
 * "Text a number" on the inbox: opens that number's conversation, which says
 * up front whether it can be texted. Nothing is sent from here.
 */
export async function openThread(form: FormData) {
  await requireStaff();
  const phone = toE164(str(form, "phone"));
  if (!phone) back("/office/inbox", "Enter a 10-digit mobile number.", "error");
  redirect(`/office/inbox/${encodeURIComponent(phone)}`);
}
