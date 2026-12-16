import "server-only";
import { contentHash, optionPrice, PLACEHOLDER_TERMS, scopeLines, type ProposalAddon, type ProposalContent, type ProposalOption } from "@/lib/proposals/content";
import { readDoc, type CustomDoc, type CustomSection } from "@/lib/proposals/custom";
import type { ContractorFacts } from "@/lib/proposals/disclosures";
import { formatPhone } from "@/lib/phone";
import { adminClient } from "@/lib/supabase/admin";

export type ProposalSettings = {
  terms: string;
  validDays: number;
  hicNumber: string | null;
  placeholder: boolean;
  legalName: string | null;
  insurerName: string | null;
  insurerPhone: string | null;
  startWithinDays: number | null;
  finishWithinDays: number | null;
};

export async function loadProposalSettings(companyId: string): Promise<ProposalSettings> {
  const { data } = await adminClient().from("proposal_settings").select("*").eq("company_id", companyId).maybeSingle();
  if (!data) {
    return {
      terms: PLACEHOLDER_TERMS, validDays: 30, hicNumber: null, placeholder: true,
      legalName: null, insurerName: null, insurerPhone: null, startWithinDays: null, finishWithinDays: null,
    };
  }
  return {
    terms: data.terms,
    validDays: data.valid_days,
    hicNumber: data.hic_number,
    placeholder: data.terms.includes("[PLACEHOLDER"),
    legalName: data.legal_name ?? null,
    insurerName: data.insurer_name ?? null,
    insurerPhone: data.insurer_phone ?? null,
    startWithinDays: data.start_within_days ?? null,
    finishWithinDays: data.finish_within_days ?? null,
  };
}

/** Settings and the roofing brand as the facts a NJ contract must state. */
export async function contractorFacts(companyId: string, salesRep: string | null): Promise<{ settings: ProposalSettings; facts: ContractorFacts }> {
  const [settings, brand] = await Promise.all([loadProposalSettings(companyId), roofingBrand(companyId)]);
  return {
    settings,
    facts: {
      legalName: settings.legalName,
      address: brand.address,
      phone: brand.phone ? formatPhone(brand.phone) : null,
      hicNumber: settings.hicNumber,
      insurerName: settings.insurerName,
      insurerPhone: settings.insurerPhone,
      startWithinDays: settings.startWithinDays,
      finishWithinDays: settings.finishWithinDays,
      salesRep,
    },
  };
}

export type Brand = { name: string; phone: string | null; email: string | null; address: string | null };

async function roofingBrand(companyId: string): Promise<Brand> {
  const { data } = await adminClient()
    .from("brands")
    .select("display_name, phone, email, address")
    .eq("company_id", companyId)
    .eq("kind", "roofing")
    .single();
  return { name: data?.display_name ?? "American Prime Construction", phone: data?.phone ?? null, email: data?.email ?? null, address: data?.address ?? null };
}

export type FullProposal = {
  id: string;
  companyId: string;
  leadId: string;
  status: "draft" | "sent" | "signed" | "void";
  kind: "roofing" | "custom";
  /** Custom proposals: who else signs and what is attached (with storage paths, never shown to the homeowner). */
  doc: CustomDoc;
  updatedAt: string;
  token: string | null;
  storedHash: string | null;
  sentAt: string | null;
  expiresAt: string | null;
  viewedAt: string | null;
  signedAt: string | null;
  lead: { name: string; phone: string | null; email: string | null; address: string | null; lat: number | null; lng: number | null };
  brand: Brand;
  content: ProposalContent;
  signature: {
    systemId: string; option: ProposalOption; addons: ProposalAddon[]; totalCents: number; signerName: string;
    signaturePath: string; ip: string | null; userAgent: string | null; contentHash: string; signedAt: string;
    cosignerName: string | null; cosignerSignaturePath: string | null; customerNotes: string | null;
  } | null;
};

/* eslint-disable @typescript-eslint/no-explicit-any -- rows shaped below */
/**
 * Everything to show or print a proposal, read with the service role. Callers
 * decide access: staff (checked by their own RLS read first) or the token.
 * Terms come from the proposal once sent, else from current settings.
 */
export async function loadFullProposal(by: { id: string } | { token: string }): Promise<FullProposal | null> {
  const db = adminClient();
  let query = db.from("proposals").select("*, leads(name, phone, email, address, lat, lng), proposal_signatures(*)");
  query = "id" in by ? query.eq("id", by.id) : query.eq("public_token", by.token);
  const { data: p } = await query.maybeSingle();
  if (!p) return null;
  const lead = (Array.isArray(p.leads) ? p.leads[0] : p.leads) as any;
  const sig = (Array.isArray(p.proposal_signatures) ? p.proposal_signatures[0] : p.proposal_signatures) as any;
  const brand = await roofingBrand(p.company_id);
  const terms = p.terms ?? (await loadProposalSettings(p.company_id)).terms;
  const custom = p.kind === "custom";
  const doc = readDoc(p.doc);
  const content: ProposalContent = {
    number: p.number,
    brandName: brand.name,
    customerName: lead.name,
    address: lead.address,
    scope: custom ? [] : scopeLines(p.measurement as Record<string, number>),
    options: (p.options as ProposalOption[]).map((o) => ({ ...o })),
    addons: p.addons as ProposalAddon[],
    terms,
    ...(custom && {
      custom: {
        title: p.title ?? null,
        choose: doc.choose,
        showLinePrices: doc.showLinePrices,
        sections: p.options as CustomSection[],
        cosigner: doc.cosigner?.name ?? null,
        attachments: doc.attachments.map(({ id, name, pages, sha256 }) => ({ id, name, pages, sha256 })),
      },
    }),
  };
  return {
    id: p.id,
    companyId: p.company_id,
    leadId: p.lead_id,
    status: p.status,
    kind: custom ? "custom" : "roofing",
    doc,
    updatedAt: p.updated_at,
    token: p.public_token,
    storedHash: p.content_hash,
    sentAt: p.sent_at,
    expiresAt: p.expires_at,
    viewedAt: p.viewed_at,
    signedAt: p.signed_at,
    lead: { name: lead.name, phone: lead.phone, email: lead.email, address: lead.address, lat: lead.lat, lng: lead.lng },
    brand,
    content,
    signature: sig
      ? {
          systemId: sig.system_id, option: sig.option, addons: sig.addons, totalCents: sig.total_cents,
          signerName: sig.signer_name, signaturePath: sig.signature_path, ip: sig.ip, userAgent: sig.user_agent,
          contentHash: sig.content_hash, signedAt: sig.signed_at,
          cosignerName: sig.cosigner_name ?? null, cosignerSignaturePath: sig.cosigner_signature_path ?? null,
          customerNotes: sig.customer_notes ?? null,
        }
      : null,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export { contentHash, optionPrice };

/** The drawn signature as a data URL, for the signed page and PDF. */
export async function signatureDataUrl(path: string): Promise<string | null> {
  const { data } = await adminClient().storage.from("signatures").download(path);
  if (!data) return null;
  return `data:image/png;base64,${Buffer.from(await data.arrayBuffer()).toString("base64")}`;
}

/** One attached PDF's bytes, or null when it is gone. */
export async function attachmentBytes(path: string): Promise<Uint8Array | null> {
  const { data } = await adminClient().storage.from("proposal-files").download(path);
  return data ? new Uint8Array(await data.arrayBuffer()) : null;
}
