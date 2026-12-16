"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { back, errorText, optional, str } from "@/lib/flash";
import { officeLeadSchema } from "@/lib/leads/schema";
import {
  draftSchema, LIMITS, newId, priceSections, readDoc,
  type Attachment, type CustomDoc, type CustomSection, type Draft,
} from "@/lib/proposals/custom";
import { adminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// The proposal builder. Like every office action these re-check the caller's
// role, read the proposal through the member's own RLS first, and only then
// write with the service role. Totals are always worked out here.

async function staff() {
  const member = await requireStaff();
  return { member, supabase: await createSupabaseServerClient() };
}

type DraftRow = { id: string; lead_id: string; title: string | null; doc: unknown; options: unknown; status: string; kind: string };

/** A custom draft this member can see, or the reason there isn't one. */
async function loadDraft(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, id: string): Promise<DraftRow | string> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return "Proposal not found.";
  const { data } = await supabase.from("proposals").select("id, lead_id, title, doc, options, status, kind").eq("id", id).maybeSingle();
  if (!data || data.kind !== "custom") return "Proposal not found.";
  if (data.status !== "draft") return "This proposal was already sent. Make a new version to change it.";
  return data as DraftRow;
}

/**
 * Starts a proposal from the "New proposal" steps: for an existing lead or a
 * new one, blank or from a template. Opens the builder.
 */
export async function startCustomProposal(form: FormData) {
  const { member, supabase } = await staff();
  let leadId = optional(form, "leadId");
  if (!leadId) {
    const parsed = officeLeadSchema.safeParse({
      name: str(form, "name"), phone: str(form, "phone"), email: str(form, "email"), address: str(form, "address"),
      need: "other", notes: "", source: "office",
    });
    if (!parsed.success) back("/office/proposals?new=1", parsed.error.issues[0]?.message ?? "Check the customer details.", "error");
    const v = parsed.data;
    const { data: created, error } = await supabase.rpc("create_lead", {
      p_name: v.name, p_phone: v.phone ?? null, p_email: v.email ?? null, p_address: v.address ?? null,
      p_need: v.need, p_notes: null, p_source: v.source,
    });
    if (error) back("/office/proposals?new=1", errorText(error), "error");
    leadId = created as string;
  }
  // "Use measurements" hands over to the roofing estimate, which prices from the price list.
  if (str(form, "next") === "measure") {
    revalidatePath("/office", "layout");
    const measurementId = optional(form, "measurementId");
    redirect(measurementId ? `/office/leads/${leadId}/estimate?m=${measurementId}` : `/office/leads/${leadId}`);
  }

  let title = "";
  let choose: CustomDoc["choose"] = "all";
  let sections: CustomSection[] = [
    { systemId: newId("s"), name: "Option 1", brand: "", tierLabel: "", warranty: "", summary: "", priceCents: 0, items: [] },
  ];
  const templateId = optional(form, "templateId");
  if (templateId) {
    const { data: template } = await supabase
      .from("proposal_templates").select("title, sections, choose").eq("id", templateId).is("archived_at", null).maybeSingle();
    if (!template) back("/office/proposals?new=1", "That template is gone. Pick another or start blank.", "error");
    title = template.title ?? "";
    choose = template.choose === "one" ? "one" : "all";
    // Fresh ids, so two proposals from one template never share a section id.
    sections = (template.sections as CustomSection[]).map((s) => ({
      ...s, systemId: newId("s"), items: s.items.map((i) => ({ ...i, id: newId("i") })),
    }));
  }

  const { data: id, error } = await adminClient().rpc("save_custom_proposal", {
    p_company_id: member.companyId, p_actor: member.userId, p_lead_id: leadId, p_proposal_id: null,
    p_title: title, p_sections: sections, p_doc: { choose, showLinePrices: false, cosigner: null, attachments: [] } satisfies CustomDoc,
  });
  if (error) back("/office/proposals?new=1", errorText(error), "error");
  revalidatePath("/office", "layout");
  redirect(`/office/proposals/${id}/edit`);
}

export type SaveResult =
  | { ok: true; savedAt: string; sections: { systemId: string; priceCents: number }[] }
  | { ok: false; error: string };

/** Autosave from the builder. Returns what the server priced, so the page shows the stored totals. */
export async function saveCustomDraft(proposalId: string, input: Draft): Promise<SaveResult> {
  const { member, supabase } = await staff();
  const row = await loadDraft(supabase, proposalId);
  if (typeof row === "string") return { ok: false, error: row };
  const parsed = draftSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue ? `${String(issue.path.at(-1) ?? "Proposal")}: ${issue.message}` : "Check the proposal." };
  }
  const sections = priceSections(parsed.data.sections);
  const doc: CustomDoc = {
    choose: parsed.data.choose,
    showLinePrices: parsed.data.showLinePrices,
    cosigner: parsed.data.cosigner?.name ? { name: parsed.data.cosigner.name, email: parsed.data.cosigner.email || null } : null,
    attachments: readDoc(row.doc).attachments,
  };
  const { error } = await adminClient().rpc("save_custom_proposal", {
    p_company_id: member.companyId, p_actor: member.userId, p_lead_id: row.lead_id, p_proposal_id: row.id,
    p_title: parsed.data.title, p_sections: sections, p_doc: doc,
  });
  if (error) return { ok: false, error: errorText(error) };
  return { ok: true, savedAt: new Date().toISOString(), sections: sections.map(({ systemId, priceCents }) => ({ systemId, priceCents })) };
}

export type SavedItem = { id: string; name: string; description: string; unit: string; unitCents: number };
/** A line from a price list Rake already keeps (a contractor's rates, the dumpster list), offered in the line table. */
export type PriceListItem = { id: string; group: string; name: string; unit: string; unitCents: number };

/** Keeps a line for next time. Saving the same name again updates it. */
export async function saveLibraryItem(item: Omit<SavedItem, "id">): Promise<{ ok: true; item: SavedItem } | { ok: false; error: string }> {
  const { supabase } = await staff();
  const { data: id, error } = await supabase.rpc("save_proposal_item", {
    p_name: item.name, p_description: item.description, p_unit: item.unit, p_unit_cents: Math.round(item.unitCents),
  });
  if (error) return { ok: false, error: errorText(error) };
  return { ok: true, item: { ...item, id: id as string } };
}

export async function saveAsTemplate(proposalId: string, name: string): Promise<{ ok: boolean; error?: string }> {
  const { supabase } = await staff();
  const { error } = await supabase.rpc("save_proposal_template", { p_proposal_id: proposalId, p_name: name });
  if (error) return { ok: false, error: errorText(error) };
  revalidatePath("/office/proposals");
  return { ok: true };
}

export async function archiveTemplate(form: FormData) {
  const { supabase } = await staff();
  const { error } = await supabase.rpc("archive_proposal_template", { p_template_id: str(form, "templateId") });
  if (error) back("/office/proposals?tab=templates", errorText(error), "error");
  revalidatePath("/office/proposals");
  back("/office/proposals?tab=templates", "Template removed.");
}

// Attachments ----------------------------------------------------------------------------
// The PDF goes straight from the browser to private storage through a one-time
// signed URL (server actions cap at 4 MB). The server then reads it back,
// checks it really is a PDF and fingerprints it before it joins the proposal.

export async function beginAttachment(proposalId: string, bytes: number): Promise<{ ok: true; path: string; url: string } | { ok: false; error: string }> {
  const { member, supabase } = await staff();
  const row = await loadDraft(supabase, proposalId);
  if (typeof row === "string") return { ok: false, error: row };
  if (readDoc(row.doc).attachments.length >= LIMITS.attachments) return { ok: false, error: `A proposal holds up to ${LIMITS.attachments} attachments.` };
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > LIMITS.attachmentBytes) return { ok: false, error: "Attach a PDF of 20 MB or less." };
  const path = `${member.companyId}/${row.id}/${crypto.randomUUID()}.pdf`;
  const { data, error } = await adminClient().storage.from("proposal-files").createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: errorText(error) };
  return { ok: true, path, url: data.signedUrl };
}

export async function finishAttachment(proposalId: string, path: string, name: string): Promise<{ ok: true; attachment: Attachment } | { ok: false; error: string }> {
  const { member, supabase } = await staff();
  const row = await loadDraft(supabase, proposalId);
  if (typeof row === "string") return { ok: false, error: row };
  // Only a path this action family issued for this proposal.
  if (!new RegExp(`^${member.companyId}/${row.id}/[0-9a-f-]{36}\\.pdf$`).test(path)) return { ok: false, error: "That upload doesn't belong to this proposal." };
  const db = adminClient();
  const { data: file } = await db.storage.from("proposal-files").download(path);
  if (!file) return { ok: false, error: "The upload didn't arrive. Try again." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const refuse = async (message: string) => {
    await db.storage.from("proposal-files").remove([path]);
    return { ok: false as const, error: message };
  };
  if (bytes.length > LIMITS.attachmentBytes) return refuse("Attach a PDF of 20 MB or less.");
  if (Buffer.from(bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") return refuse("That file isn't a PDF.");
  let pages: number | null = null;
  try {
    const { PDFDocument } = await import("pdf-lib");
    pages = (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
  } catch {
    // Still attachable: it is offered as its own download instead of being merged.
  }
  const doc = readDoc(row.doc);
  if (doc.attachments.length >= LIMITS.attachments) return refuse(`A proposal holds up to ${LIMITS.attachments} attachments.`);
  const clean = name.replace(/[^\p{L}\p{N} ._()-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Attachment.pdf";
  const attachment: Attachment = {
    id: newId("a"), name: clean, path, bytes: bytes.length, pages, sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const { error } = await db.rpc("save_custom_proposal", {
    p_company_id: member.companyId, p_actor: member.userId, p_lead_id: row.lead_id, p_proposal_id: row.id,
    p_title: row.title ?? "", p_sections: row.options, p_doc: { ...doc, attachments: [...doc.attachments, attachment] },
  });
  if (error) return refuse(errorText(error));
  return { ok: true, attachment };
}

export async function removeAttachment(proposalId: string, attachmentId: string): Promise<{ ok: boolean; error?: string }> {
  const { member, supabase } = await staff();
  const row = await loadDraft(supabase, proposalId);
  if (typeof row === "string") return { ok: false, error: row };
  const doc = readDoc(row.doc);
  const gone = doc.attachments.find((a) => a.id === attachmentId);
  if (!gone) return { ok: true };
  const { error } = await adminClient().rpc("save_custom_proposal", {
    p_company_id: member.companyId, p_actor: member.userId, p_lead_id: row.lead_id, p_proposal_id: row.id,
    p_title: row.title ?? "", p_sections: row.options, p_doc: { ...doc, attachments: doc.attachments.filter((a) => a.id !== attachmentId) },
  });
  if (error) return { ok: false, error: errorText(error) };
  // A version made from a sent proposal shares its files: only delete one no other proposal points at.
  const { count } = await adminClient()
    .from("proposals").select("id", { count: "exact", head: true })
    .eq("company_id", member.companyId).neq("id", row.id).contains("doc", { attachments: [{ path: gone.path }] });
  if (!count) await adminClient().storage.from("proposal-files").remove([gone.path]);
  return { ok: true };
}
