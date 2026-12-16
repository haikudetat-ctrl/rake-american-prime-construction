import { Flash } from "@/app/_components/flash";
import { BrandBar } from "@/app/_components/brand";
import { AttachmentList, CoverSheet, SectionSheet, Sheet, SummaryRows } from "@/app/_proposal/paper";
import { signCustomProposal } from "@/app/p/[token]/actions";
import { CustomSignForm } from "@/app/p/[token]/custom-sign-form";
import { formatDateTime } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import type { CustomSection } from "@/lib/proposals/custom";
import { splitNotice } from "@/lib/proposals/disclosures";
import { loadProposalSettings, signatureDataUrl, type FullProposal } from "@/lib/proposals/server";

/**
 * A hand-built proposal as the homeowner reads it: cover, each option with
 * its lines, the summary, any attached PDFs, the terms, then signing.
 */
export async function CustomProposal({ p, token, expired, error }: { p: FullProposal; token: string; expired: boolean; error: string | null }) {
  const custom = p.content.custom!;
  const terms = splitNotice(p.content.terms);
  const signature = p.signature;
  const [settings, signatureImage, cosignatureImage] = await Promise.all([
    loadProposalSettings(p.companyId),
    signature ? signatureDataUrl(signature.signaturePath) : null,
    signature?.cosignerSignaturePath ? signatureDataUrl(signature.cosignerSignaturePath) : null,
  ]);
  const brand = { name: p.brand.name, phone: p.brand.phone ? formatPhone(p.brand.phone) : null, email: p.brand.email, license: settings.hicNumber };
  // Once signed, the proposal is what was agreed: the chosen option when there was a choice.
  const agreed = (signature?.option as { sections?: CustomSection[] } | undefined)?.sections;
  const sections = agreed ?? custom.sections;
  const preparedOn = new Date(p.sentAt ?? p.updatedAt).toLocaleDateString("en-US", { timeZone: "America/New_York", dateStyle: "long" });

  return (
    <>
      <BrandBar name={p.brand.name}>
        <a className="shrink-0 text-sm font-semibold whitespace-nowrap text-orange-300 hover:text-orange-200" href={`/p/${token}/pdf`}>
          <span className="sm:hidden">PDF</span>
          <span className="hidden sm:inline">Download PDF</span>
        </a>
      </BrandBar>
      <main className="mx-auto w-full max-w-[816px] flex-1 space-y-4 px-3 py-4 sm:space-y-5 sm:py-6">
        {error && <Flash tone="error">{error}</Flash>}
        {p.status === "void" && <Flash tone="error">This proposal has been replaced. Please use the newest link we sent you.</Flash>}
        {expired && <Flash tone="error">This proposal has expired. Call or text us for an updated one.</Flash>}
        {signature && (
          <Flash tone="ok">
            Signed by {signature.signerName}{signature.cosignerName && ` and ${signature.cosignerName}`} on {formatDateTime(signature.signedAt)}. Thank you, we&apos;ll be in touch to schedule.
          </Flash>
        )}

        <CoverSheet title={custom.title ?? "Proposal"} preparedOn={preparedOn} brand={brand} customerName={p.content.customerName}
          cosigner={custom.cosigner} address={p.content.address} photo={`/p/${token}/satellite`} />

        {sections.map((s) => <SectionSheet key={s.systemId} section={s} showLinePrices={custom.showLinePrices} brand={brand} />)}

        <Sheet className="p-8 sm:p-12">
          <div className="mb-3 h-1 w-20 bg-accent" />
          <h2 className="text-xl font-bold tracking-tight">Summary</h2>
          <p className="mt-1 mb-5 text-sm text-[#64706c]">Proposal #{p.content.number}{p.expiresAt && !signature && !expired ? ` · prices good until ${formatDateTime(p.expiresAt)}` : ""}</p>
          <SummaryRows sections={sections} choose={agreed ? "all" : custom.choose} />
          {signature && (
            <div className="mt-8 space-y-4">
              {signature.customerNotes && (
                <div>
                  <p className="text-[11px] font-semibold tracking-wide text-[#64706c] uppercase">Your notes</p>
                  <p className="mt-1 text-sm whitespace-pre-line">{signature.customerNotes}</p>
                </div>
              )}
              <p className="flex justify-between border-t border-[#dddfd9] pt-3 font-semibold"><span>Agreed total</span><span className="tabular-nums">{formatCents(signature.totalCents)}</span></p>
              <div className="grid gap-6 sm:grid-cols-2">
                {[{ name: signature.signerName, image: signatureImage }, ...(signature.cosignerName ? [{ name: signature.cosignerName, image: cosignatureImage }] : [])].map((s) => (
                  <div key={s.name}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- the signer's own signature */}
                    {s.image && <img src={s.image} alt={`Signature of ${s.name}`} className="h-20" />}
                    <p className="border-t border-[#182623] pt-1 text-xs text-[#64706c]">{s.name}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Sheet>

        <AttachmentList attachments={custom.attachments} hrefFor={(id) => `/p/${token}/file/${id}`} />

        <details className="card text-sm">
          <summary className="min-h-8 cursor-pointer font-semibold">Terms</summary>
          <p className="mt-2 whitespace-pre-line text-xs">{terms.body}</p>
        </details>
        {/* NJ requires the right to cancel in at least 10-point bold, so it is never folded away. */}
        {terms.notice && (
          <section aria-label="Your right to cancel" className="card border-2 border-foreground">
            <p className="whitespace-pre-line text-sm font-bold leading-relaxed">{terms.notice}</p>
          </section>
        )}

        {!signature && p.status === "sent" && !expired && (
          <CustomSignForm
            sections={custom.sections.map(({ systemId, name, priceCents }) => ({ systemId, name, priceCents }))}
            choose={custom.choose} cosigner={custom.cosigner} contentHash={p.storedHash ?? ""} action={signCustomProposal.bind(null, token)} />
        )}
      </main>
    </>
  );
}
