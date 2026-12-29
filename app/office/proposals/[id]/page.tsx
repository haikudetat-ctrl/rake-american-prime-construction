import Link from "next/link";
import { notFound } from "next/navigation";
import { overrideOptionPrice, reviseProposal, sendProposal } from "@/app/office/actions";
import { Notice } from "@/app/office/_notice";
import { MoneyForm } from "@/app/_ui/money-form";
import { AttachmentList, SectionSheet, Sheet, SummaryRows } from "@/app/_proposal/paper";
import { Submit } from "@/app/_ui/submit";
import { requireStaff } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import type { CostLine } from "@/lib/estimate/price";
import { formatCents } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { readDoc, sendProblems, type CustomSection } from "@/lib/proposals/custom";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Option = {
  systemId: string;
  name: string;
  brand: string;
  tierLabel: string;
  warranty: string;
  priceCents: number;
  overrideCents?: number;
  overrideReason?: string;
};
type Addon = { addonId: string; name: string; qty: number; unitLabel: string; priceCents: number };
type Costs = {
  catalogVersion: number;
  options: { systemId: string; costCents: number; marginPct: number; lines: CostLine[] }[];
  addons: { addonId: string; costCents: number }[];
};

const marginOf = (price: number, cost: number) => (price > 0 ? Math.round(((price - cost) / price) * 1000) / 10 : 0);

export default async function ProposalPage({ params, searchParams }: PageProps<"/office/proposals/[id]">) {
  const member = await requireStaff();
  const isOwner = member.role === "owner";
  const { id } = await params;
  const query = await searchParams;
  const supabase = await createSupabaseServerClient();
  const { data: proposal } = await supabase
    .from("proposals")
    .select("*, leads(id, name, address, phone, email), proposal_signatures(signer_name, cosigner_name, customer_notes, signed_at, total_cents, option, addons, ip)")
    .eq("id", id)
    .maybeSingle();
  if (!proposal) notFound();
  const lead = Array.isArray(proposal.leads) ? proposal.leads[0] : proposal.leads;
  // Text only to a homeowner who ticked the texting box (send_proposal checks again).
  const { data: canTextRow } = lead?.phone ? await supabase.rpc("can_text", { p_phone: lead.phone }) : { data: false };
  const canText = canTextRow === true;
  const signature = Array.isArray(proposal.proposal_signatures) ? proposal.proposal_signatures[0] : proposal.proposal_signatures;
  // Owners only (RLS): the cost build-up behind each price.
  const { data: costRow } = isOwner
    ? await supabase.from("proposal_costs").select("breakdown").eq("proposal_id", id).maybeSingle()
    : { data: null };
  const costs = costRow?.breakdown as Costs | undefined;
  const options = proposal.options as Option[];
  const addons = proposal.addons as Addon[];
  const warnings = proposal.warnings as string[];
  const draft = proposal.status === "draft";
  // Built by hand: its options are sections of line items, shown as the homeowner reads them.
  const custom = proposal.kind === "custom";
  const sections = custom ? (proposal.options as CustomSection[]) : [];
  const doc = readDoc(proposal.doc);
  const problems = custom ? sendProblems(sections) : [];
  const paperBrand = { name: "American Prime Construction", phone: null, email: null };

  return (
    <>
      <Notice searchParams={query} />
      <p className="text-sm"><Link className="underline" href={`/office/leads/${lead?.id}`}>← {lead?.name}</Link></p>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page-title">{custom ? `Proposal #${proposal.number}` : `Estimate #${proposal.number}`}</h1>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="pill">{proposal.status}</span>
          <a className="btn-secondary" href={`/office/proposals/${proposal.id}/pdf`} target="_blank" rel="noreferrer">PDF</a>
          {draft && custom && <Link className="btn-secondary" href={`/office/proposals/${proposal.id}/edit`}>Edit proposal</Link>}
          {draft && !custom && (
            <Link className="btn-secondary" href={`/office/leads/${lead?.id}/estimate?p=${proposal.id}&m=${proposal.measurement_id}`}>
              Change and re-price
            </Link>
          )}
          {(proposal.status === "sent" || proposal.status === "void") && (
            <form action={reviseProposal}>
              <input type="hidden" name="proposalId" value={proposal.id} />
              <button className="btn-secondary">Make a new version</button>
            </form>
          )}
        </div>
      </div>
      <p className="text-sm text-muted">
        {lead?.address} · {custom ? proposal.title ?? "Built by hand" : `${proposal.measurement.squares} squares at ${proposal.measurement.pitch}/12`} · updated {formatDateTime(proposal.updated_at)}
        {costs && ` · price list v${costs.catalogVersion}`}
      </p>
      {proposal.needs_confirmation && (
        <p className="card border-warn/40 bg-warn/10 text-sm">
          Priced from placeholder numbers. Confirm the roofing price list before sending this to a homeowner.
        </p>
      )}
      {signature && (
        <section className="card border-ok/40 bg-ok/10 text-sm">
          <p className="font-semibold">
            Signed by {signature.signer_name}{signature.cosigner_name && ` and ${signature.cosigner_name}`} on {formatDateTime(signature.signed_at)}: {signature.option.name}
            {signature.addons.length > 0 && ` + ${signature.addons.map((a: { name: string }) => a.name).join(", ")}`}, total {formatCents(signature.total_cents)}.
          </p>
          {signature.customer_notes && <p className="whitespace-pre-line">Their note: {signature.customer_notes}</p>}
          <p className="text-xs text-muted">From IP {signature.ip ?? "unknown"}. The signed agreement is the PDF above. <Link className="underline" href="/office/jobs">Schedule the job</Link></p>
        </section>
      )}
      {proposal.status === "sent" && (
        <section className="card text-sm">
          <p>
            Sent {formatDateTime(proposal.sent_at)} · {proposal.viewed_at ? `opened ${formatDateTime(proposal.viewed_at)}` : "not opened yet"} ·
            good until {formatDateTime(proposal.expires_at)}
          </p>
          <p className="break-all text-xs text-muted">Homeowner link: {process.env.APP_URL ?? ""}/p/{proposal.public_token}</p>
          <p className="mt-2 flex flex-wrap items-center gap-3">
            <a className="btn" href={`/p/${proposal.public_token}`} target="_blank" rel="noreferrer">Sign in person</a>
            <span className="text-xs text-muted">
              Opens the homeowner&apos;s signing page on this device. Hand it over: they {custom ? "review it" : "pick an option"} and sign.
              {lead?.email ? ` Their signed copy goes to ${lead.email}.` : " No email on file, so download the signed PDF and give them a copy; the three days to cancel run from when they get it."}
            </span>
          </p>
        </section>
      )}
      {proposal.status === "void" && <p className="card text-sm text-muted">Replaced: {proposal.void_reason}.</p>}
      {draft && problems.length > 0 && (
        <ul className="card list-disc space-y-1 border-warn/40 bg-warn-soft pl-8 text-sm text-warn">
          {problems.map((problem) => <li key={problem}>{problem}</li>)}
        </ul>
      )}
      {draft && problems.length === 0 && (
        <MoneyForm action={sendProposal} recheckHref={`/office/proposals/${proposal.id}`} className="card flex flex-wrap items-center gap-4 text-sm">
          <input type="hidden" name="proposalId" value={proposal.id} />
          <span className="font-semibold">Send to {lead?.name}</span>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="byText" defaultChecked={canText} disabled={!canText} /> Text {lead?.phone ? `${formatPhone(lead.phone)}${canText ? "" : " (hasn't agreed to texts)"}` : "(no phone)"}
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="byEmail" defaultChecked={Boolean(lead?.email)} disabled={!lead?.email} /> Email {lead?.email ?? "(no email)"}
          </label>
          <Submit className="btn" disabled={proposal.needs_confirmation} pendingLabel="Sending…">Send proposal</Submit>
          <span className="basis-full text-xs text-muted">Signing in person? Send it by email first so they get their copy, then use Sign in person.</span>
          {proposal.needs_confirmation && <span className="text-warn">Confirm the price list and re-price before sending.</span>}
        </MoneyForm>
      )}
      {warnings.length > 0 && (
        <ul className="card list-disc space-y-1 pl-8 text-sm text-warn">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
      )}

      {custom && (
        <div className="mx-auto w-full max-w-[816px] space-y-5">
          {sections.map((section) => <SectionSheet key={section.systemId} section={section} showLinePrices brand={paperBrand} />)}
          <Sheet className="p-8 sm:p-12">
            <h2 className="mb-4 text-xl font-bold tracking-tight">Summary</h2>
            <SummaryRows sections={sections} choose={doc.choose} />
            <p className="mt-4 text-xs text-[#64706c]">
              {doc.showLinePrices ? "The homeowner sees each line's price." : "The homeowner sees each option's subtotal, not each line's price."}
              {doc.cosigner && ` Co-signer: ${doc.cosigner.name}.`}
            </p>
          </Sheet>
          <AttachmentList attachments={doc.attachments} hrefFor={(fileId) => `/office/proposals/${proposal.id}/file/${fileId}`} />
        </div>
      )}

      <div className={custom ? "hidden" : "grid gap-3 md:grid-cols-3"}>
        {options.map((o) => {
          const cost = costs?.options.find((c) => c.systemId === o.systemId);
          const price = o.overrideCents ?? o.priceCents;
          return (
            <section key={o.systemId} className="card space-y-2">
              <p className="text-xs uppercase tracking-wide text-muted">{o.tierLabel} · {o.brand}</p>
              <h2 className="font-semibold">{o.name}</h2>
              <p className="stat-value">{formatCents(price)}</p>
              {o.overrideCents !== undefined && (
                <p className="text-xs text-muted">Calculated {formatCents(o.priceCents)}; set by owner: {o.overrideReason}</p>
              )}
              {cost && (
                <p className="text-xs text-muted">
                  Cost {formatCents(cost.costCents)} · margin {marginOf(price, cost.costCents)}% (target {cost.marginPct}%)
                </p>
              )}
              {o.warranty && <p className="whitespace-pre-line text-xs">{o.warranty}</p>}
              {cost && (
                <details className="text-xs">
                  <summary className="cursor-pointer">Build-up</summary>
                  <table className="table mt-2 text-xs">
                    <tbody>
                      {cost.lines.map((l, i) => (
                        <tr key={i}>
                          <td>{l.name}</td>
                          <td className="text-right whitespace-nowrap">{l.qty} {l.unit} × {formatCents(l.unitCents)}</td>
                          <td className="text-right">{formatCents(l.totalCents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              )}
              {isOwner && draft && (
                <details className="text-xs">
                  <summary className="cursor-pointer">Set a different price</summary>
                  <form action={overrideOptionPrice} className="mt-2 space-y-2">
                    <input type="hidden" name="proposalId" value={proposal.id} />
                    <input type="hidden" name="systemId" value={o.systemId} />
                    <input name="price" inputMode="decimal" placeholder="Price ($)" className="input" />
                    <input name="reason" placeholder="Why (kept on the lead)" className="input" />
                    <div className="flex gap-2">
                      <button className="btn-secondary">Set price</button>
                      {o.overrideCents !== undefined && <button name="clear" value="1" className="underline">Use calculated</button>}
                    </div>
                  </form>
                </details>
              )}
            </section>
          );
        })}
      </div>

      {addons.length > 0 && (
        <section className="card">
          <h2 className="mb-2 font-semibold">Add-ons</h2>
          <table className="table text-sm">
            <tbody>
              {addons.map((a) => {
                const cost = costs?.addons.find((c) => c.addonId === a.addonId);
                return (
                  <tr key={a.addonId}>
                    <td>{a.name}</td>
                    <td>{a.qty} {a.unitLabel}</td>
                    <td className="text-right">{formatCents(a.priceCents)}</td>
                    {cost && <td className="text-right text-xs text-muted">cost {formatCents(cost.costCents)}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
