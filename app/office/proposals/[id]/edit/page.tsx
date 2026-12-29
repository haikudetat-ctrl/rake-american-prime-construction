import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Builder } from "@/app/office/proposals/_builder";
import { toWork } from "@/app/office/proposals/_model";
import { requireStaff } from "@/lib/auth";
import { formatPhone } from "@/lib/phone";
import { loadFullProposal, loadProposalSettings } from "@/lib/proposals/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Proposal builder" };

/** The builder for a hand-built draft. Anything else goes to its record page. */
export default async function EditProposalPage({ params }: PageProps<"/office/proposals/[id]/edit">) {
  const member = await requireStaff();
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  // RLS decides whether this member may see it; the full load then uses the service role.
  const { data: visible } = await supabase.from("proposals").select("id, kind, status").eq("id", id).maybeSingle();
  if (!visible) notFound();
  if (visible.kind !== "custom" || visible.status !== "draft") redirect(`/office/proposals/${id}`);
  const [p, settings, { data: items }, { data: subItems }, { data: dumpsterItems }] = await Promise.all([
    loadFullProposal({ id }),
    loadProposalSettings(member.companyId),
    supabase.from("proposal_items").select("id, name, description, unit, unit_cents").is("archived_at", null).order("updated_at", { ascending: false }).limit(300),
    // The same price lists the quick invoice picks from: each contractor's rates and the dumpster list.
    supabase.from("sub_price_items").select("id, description, unit, bill_unit_cents, sub_contractors(name, is_active)").eq("is_active", true).order("description"),
    supabase.from("dumpster_price_items").select("id, description, unit, unit_cents").eq("is_active", true).order("description"),
  ]);
  type Contractor = { name: string; is_active: boolean };
  const contractorOf = (c: Contractor | Contractor[] | null) => (Array.isArray(c) ? c[0] : c);
  const priceLists = [
    ...(subItems ?? [])
      .filter((i) => contractorOf(i.sub_contractors as Contractor | Contractor[] | null)?.is_active !== false)
      .map((i) => ({
        id: `sub:${i.id}`, group: `${contractorOf(i.sub_contractors as Contractor | Contractor[] | null)?.name ?? "Contractor"} rates`,
        name: i.description as string, unit: i.unit as string, unitCents: i.bill_unit_cents as number,
      })),
    ...(dumpsterItems ?? []).map((i) => ({ id: `dumpster:${i.id}`, group: "Dumpster price list", name: i.description as string, unit: i.unit as string, unitCents: i.unit_cents as number })),
  ].sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  if (!p?.content.custom) notFound();
  const custom = p.content.custom;
  // Text only to a homeowner who ticked the texting box (send_proposal checks again).
  const { data: canText } = p.lead.phone ? await supabase.rpc("can_text", { p_phone: p.lead.phone }) : { data: false };

  return (
    <Builder
      proposalId={p.id}
      number={p.content.number}
      lead={{ id: p.leadId, name: p.lead.name, phone: p.lead.phone, phoneLabel: p.lead.phone ? formatPhone(p.lead.phone) : null, canText: canText === true, email: p.lead.email, address: p.lead.address }}
      brand={{ name: p.brand.name, phone: p.brand.phone ? formatPhone(p.brand.phone) : null, email: p.brand.email, rep: member.name || null, license: settings.hicNumber }}
      preparedOn={new Date().toLocaleDateString("en-US", { timeZone: "America/New_York", dateStyle: "long" })}
      initial={toWork(custom.title, custom.choose, custom.showLinePrices, p.doc.cosigner, custom.sections)}
      initialAttachments={p.doc.attachments.map(({ id: attachmentId, name, pages, bytes }) => ({ id: attachmentId, name, pages, bytes }))}
      priceLists={priceLists}
      initialLibrary={(items ?? []).map((i) => ({ id: i.id, name: i.name, description: i.description, unit: i.unit, unitCents: i.unit_cents }))}
    />
  );
}
