import { NextResponse } from "next/server";
import { getMember, isStaff } from "@/lib/auth";
import { toE164 } from "@/lib/phone";
import { loadPulse } from "@/lib/phone/pulse";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const NO_STORE = { "cache-control": "no-store" };

/**
 * What an open inbox polls (see lib/phone/pulse.ts): the current fingerprint
 * of the list, or of one conversation when a phone is given. Staff only, and
 * read through the member's own client, so row-level security applies.
 *
 * A POST with the number in the body, not a GET with it in the address: this
 * is called every few seconds, and request logs keep addresses.
 */
export async function POST(req: Request) {
  const member = await getMember();
  if (!member || !isStaff(member.role)) return NextResponse.json({ pulse: null }, { status: 401, headers: NO_STORE });

  const body: unknown = await req.json().catch(() => null);
  const given = body && typeof body === "object" && "phone" in body ? (body as { phone: unknown }).phone : null;
  const phone = typeof given === "string" && given ? toE164(given) : null;
  if (given && !phone) return NextResponse.json({ pulse: null }, { status: 400, headers: NO_STORE });

  const pulse = await loadPulse(await createSupabaseServerClient(), phone);
  return NextResponse.json({ pulse }, { headers: NO_STORE });
}
