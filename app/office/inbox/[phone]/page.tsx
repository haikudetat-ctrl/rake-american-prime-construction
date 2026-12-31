import { notFound } from "next/navigation";
import { sendText } from "@/app/office/actions";
import { Notice } from "@/app/office/_notice";
import { Unavailable } from "@/app/_ui/states";
import { requireStaff } from "@/lib/auth";
import { companyToday } from "@/lib/dates";
import { contactName, toE164 } from "@/lib/phone";
import { loadPulse } from "@/lib/phone/pulse";
import { nextThreadWindow, textingState, threadWindow, type ThreadMessage } from "@/lib/phone/thread";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sendTextInline } from "../actions";
import { Conversation } from "../_conversation";
import { LiveRefresh } from "../_live";
import { ConversationHeader, ConversationRail, ConversationScreen, TextingBlocked } from "../_parts";

type Row = {
  id: string;
  direction: "in" | "out";
  body: string;
  media_urls: string[] | null;
  status: string;
  error: string | null;
  read_at: string | null;
  created_at: string;
};

/**
 * One conversation (Figma V2 59 and 60). The history scrolls inside a frame as
 * tall as the window and the reply box stays in reach, so the link in a text
 * alert lands on the newest text with the keyboard one tap away.
 */
export default async function ThreadPage({ params, searchParams }: PageProps<"/office/inbox/[phone]">) {
  await requireStaff();
  const phone = toE164(decodeURIComponent((await params).phone));
  if (!phone) notFound();
  const query = await searchParams;
  const size = threadWindow(query.n);
  const supabase = await createSupabaseServerClient();

  // Taken before the reads below, so anything that lands in between shows up as a
  // difference on the next poll instead of being missed.
  const pulse = await loadPulse(supabase, phone);
  const [{ data, error: messagesError }, { data: optOut, error: optOutError }, { data: canText, error: canTextError }, { data: lead }, { data: customer }] = await Promise.all([
    // The newest texts, one more than a page so we know whether earlier ones exist.
    supabase.from("messages").select("id, direction, body, media_urls, status, error, read_at, created_at").eq("phone", phone)
      .order("created_at", { ascending: false }).limit(size + 1),
    supabase.from("sms_opt_outs").select("opted_out_at").eq("phone", phone).is("opted_in_at", null).maybeSingle(),
    supabase.rpc("can_text", { p_phone: phone, p_reply: true }),
    supabase.from("leads").select("id, name, stage").eq("phone", phone).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("customers").select("id, name").eq("phone", phone).limit(1).maybeSingle(),
  ]);
  const rows = ((data ?? []) as Row[]).slice(0, size).reverse();
  // Opening the thread marks it read. Skipped when nothing is unread, so the
  // live reloads of an open conversation don't each write to the database.
  if (rows.some((m) => m.direction === "in" && !m.read_at)) await supabase.rpc("mark_thread_read", { p_phone: phone });

  const here = `/office/inbox/${encodeURIComponent(phone)}`;
  const name = contactName(lead?.name ?? customer?.name, phone);
  const today = companyToday();
  // If a check fails, texting stays off rather than risk texting someone who said STOP.
  const texting = textingState({
    optOut: optOut ?? null,
    optOutFailed: Boolean(optOutError),
    canText: canTextError ? null : canText === true,
  });
  const messages: ThreadMessage[] = rows.map((m) => ({
    id: m.id, direction: m.direction, body: m.body, media: m.media_urls?.length ?? 0, status: m.status, error: m.error, at: m.created_at,
  }));
  const larger = (data ?? []).length > size ? nextThreadWindow(size) : null;
  const linked = { lead: lead ?? null, customer: customer ?? null };

  return (
    <ConversationScreen
      top={
        <>
          <Notice searchParams={query} />
          <ConversationHeader phone={phone} name={name} linked={linked} />
          <LiveRefresh pulse={pulse} scope="thread" phone={phone} />
        </>
      }
      rail={<ConversationRail linked={linked} texting={texting} />}
    >
      {messagesError ? (
        <div><Unavailable area="This conversation">Reload to try again.</Unavailable></div>
      ) : (
        <Conversation
          phone={phone}
          name={name}
          messages={messages}
          today={today}
          // The anchor puts the oldest text now on screen back in view once the earlier ones load above it.
          earlierHref={larger && messages[0] ? `${here}?n=${larger}#m-${messages[0].id}` : null}
          blocked={texting.kind === "open" ? null : <TextingBlocked texting={texting} today={today} />}
          sendAction={sendTextInline}
          fallbackAction={sendText}
          returnTo={here}
        />
      )}
    </ConversationScreen>
  );
}
