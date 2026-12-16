import { NextResponse } from "next/server";
import { getMember, isStaff } from "@/lib/auth";
import { attachmentBytes, loadFullProposal } from "@/lib/proposals/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** A PDF attached to a proposal, for staff. */
export async function GET(_req: Request, ctx: RouteContext<"/office/proposals/[id]/file/[fileId]">) {
  const member = await getMember();
  if (!member || !isStaff(member.role)) return new NextResponse("Not found", { status: 404 });
  const { id, fileId } = await ctx.params;
  // RLS decides whether this member may see the proposal.
  const { data } = await (await createSupabaseServerClient()).from("proposals").select("id").eq("id", id).maybeSingle();
  const p = data ? await loadFullProposal({ id }) : null;
  const attachment = p?.doc.attachments.find((a) => a.id === fileId);
  const bytes = attachment ? await attachmentBytes(attachment.path) : null;
  if (!attachment || !bytes) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${attachment.name.replace(/[^\w .()-]+/g, "_")}"`,
      "cache-control": "private, no-store",
    },
  });
}
