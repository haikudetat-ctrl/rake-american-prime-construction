import { NextResponse } from "next/server";
import { attachmentBytes, loadFullProposal } from "@/lib/proposals/server";

export const runtime = "nodejs";

/** A PDF attached to a sent proposal, for whoever holds its link. */
export async function GET(_req: Request, ctx: RouteContext<"/p/[token]/file/[fileId]">) {
  const { token, fileId } = await ctx.params;
  const p = /^[A-Za-z0-9_-]{32,64}$/.test(token) ? await loadFullProposal({ token }) : null;
  if (!p || p.status === "draft") return new NextResponse("Not found", { status: 404 });
  const attachment = p.doc.attachments.find((a) => a.id === fileId);
  const bytes = attachment ? await attachmentBytes(attachment.path) : null;
  if (!attachment || !bytes) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${attachment.name.replace(/[^\w .()-]+/g, "_")}"`,
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex",
    },
  });
}
