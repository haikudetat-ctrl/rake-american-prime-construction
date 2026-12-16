"use server";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { loadFullProposal } from "@/lib/proposals/server";
import { adminClient } from "@/lib/supabase/admin";

const MAX_SIGNATURE_BYTES = 1_000_000;

/**
 * The homeowner signs. Reachable by anyone with the link, so everything is
 * checked here and again in sign_proposal, which also computes the total from
 * the stored proposal rather than anything the browser sent.
 */
export async function signProposal(token: string, form: FormData) {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) notFound();
  const fail = (msg: string): never => redirect(`/p/${token}?error=${encodeURIComponent(msg)}`);
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(form.get("signature") ?? ""));
  const png = m ? Buffer.from(m[1], "base64") : null;
  if (!png || png.length > MAX_SIGNATURE_BYTES || png.subarray(1, 4).toString() !== "PNG") return fail("Draw your signature again.");
  if (form.get("esign") !== "on") return fail("Tick the box agreeing to sign electronically.");

  const proposal = await loadFullProposal({ token });
  if (!proposal) notFound();
  const db = adminClient();
  const path = `${proposal.companyId}/${proposal.id}-${crypto.randomUUID()}.png`;
  const { error: uploadError } = await db.storage.from("signatures").upload(path, png, { contentType: "image/png" });
  if (uploadError) return fail("We couldn't save your signature. Please try again.");

  const h = await headers();
  const { error } = await db.rpc("sign_proposal", {
    p_token: token,
    p_system_id: String(form.get("systemId") ?? ""),
    p_addon_ids: form.getAll("addonId").map(String),
    p_signer_name: String(form.get("signerName") ?? ""),
    p_signature_path: path,
    p_ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null,
    p_user_agent: h.get("user-agent"),
    p_content_hash: String(form.get("contentHash") ?? ""),
  });
  if (error) {
    await db.storage.from("signatures").remove([path]);
    return fail(error.message);
  }
  // Deliver the signed copy and the office alert now, not on the next cron run.
  const { drainOutbox } = await import("@/lib/outbox/drain");
  await drainOutbox(5).catch(() => null);
  redirect(`/p/${token}`);
}

const pngFrom = (value: FormDataEntryValue | null) => {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(value ?? ""));
  const png = m ? Buffer.from(m[1], "base64") : null;
  return png && png.length <= MAX_SIGNATURE_BYTES && png.subarray(1, 4).toString() === "PNG" ? png : null;
};

/**
 * Signing a hand-built proposal: one signature, or two when it has a
 * co-signer. As above, sign_custom_proposal re-checks everything and takes
 * the total from the stored sections.
 */
export async function signCustomProposal(token: string, form: FormData) {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) notFound();
  const fail = (msg: string): never => redirect(`/p/${token}?error=${encodeURIComponent(msg)}`);
  const proposal = await loadFullProposal({ token });
  if (!proposal?.content.custom) notFound();
  const png = pngFrom(form.get("signature"));
  if (!png) return fail("Draw your signature again.");
  const needsCosigner = proposal.content.custom.cosigner !== null;
  const coPng = needsCosigner ? pngFrom(form.get("cosignature")) : null;
  if (needsCosigner && !coPng) return fail("The co-signer needs to sign too.");
  if (form.get("esign") !== "on") return fail("Tick the box agreeing to sign electronically.");

  const db = adminClient();
  const paths: string[] = [];
  const store = async (bytes: Buffer) => {
    const path = `${proposal.companyId}/${proposal.id}-${crypto.randomUUID()}.png`;
    const { error } = await db.storage.from("signatures").upload(path, bytes, { contentType: "image/png" });
    if (error) return null;
    paths.push(path);
    return path;
  };
  const path = await store(png);
  const coPath = coPng ? await store(coPng) : null;
  if (!path || (coPng && !coPath)) {
    if (paths.length) await db.storage.from("signatures").remove(paths);
    return fail("We couldn't save your signature. Please try again.");
  }

  const h = await headers();
  const { error } = await db.rpc("sign_custom_proposal", {
    p_token: token,
    p_section_id: String(form.get("sectionId") ?? ""),
    p_signer_name: String(form.get("signerName") ?? ""),
    p_signature_path: path,
    p_cosigner_name: needsCosigner ? String(form.get("cosignerName") ?? "") : null,
    p_cosigner_signature_path: coPath,
    p_customer_notes: String(form.get("customerNotes") ?? ""),
    p_ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null,
    p_user_agent: h.get("user-agent"),
    p_content_hash: String(form.get("contentHash") ?? ""),
  });
  if (error) {
    await db.storage.from("signatures").remove(paths);
    return fail(error.message);
  }
  const { drainOutbox } = await import("@/lib/outbox/drain");
  await drainOutbox(5).catch(() => null);
  redirect(`/p/${token}`);
}
