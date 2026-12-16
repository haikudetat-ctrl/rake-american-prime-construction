import "server-only";
import { satelliteImage } from "@/lib/geo/satellite";
import { renderCustomProposalPdf, renderProposalPdf } from "@/lib/pdf/render";
import type { CustomSection } from "@/lib/proposals/custom";
import { attachmentBytes, loadProposalSettings, signatureDataUrl, type FullProposal } from "@/lib/proposals/server";

/** The proposal (or signed agreement, once signed) as a PDF. */
export async function proposalPdf(p: FullProposal): Promise<Buffer> {
  const satellite = await satelliteImage(p.lead).catch(() => null);
  if (p.content.custom) return customProposalPdf(p, satellite);
  return renderProposalPdf({
    content: p.content,
    brand: p.brand,
    sentAt: p.sentAt,
    satellite,
    signed: p.signature
      ? {
          option: p.signature.option,
          addons: p.signature.addons,
          totalCents: p.signature.totalCents,
          signerName: p.signature.signerName,
          signatureDataUrl: await signatureDataUrl(p.signature.signaturePath),
          signedAt: p.signature.signedAt,
          ip: p.signature.ip,
          userAgent: p.signature.userAgent,
          contentHash: p.signature.contentHash,
        }
      : null,
  });
}

/** A hand-built proposal, with its attached PDFs added after its own pages. */
async function customProposalPdf(p: FullProposal, satellite: Buffer | null): Promise<Buffer> {
  const sig = p.signature;
  const [settings, signature, cosignature] = await Promise.all([
    loadProposalSettings(p.companyId),
    sig ? signatureDataUrl(sig.signaturePath) : null,
    sig?.cosignerSignaturePath ? signatureDataUrl(sig.cosignerSignaturePath) : null,
  ]);
  const own = await renderCustomProposalPdf({
    content: p.content,
    brand: p.brand,
    license: settings.hicNumber,
    sentAt: p.sentAt ?? p.updatedAt,
    satellite,
    signed: sig
      ? {
          sections: (sig.option as { sections?: CustomSection[] }).sections ?? p.content.custom!.sections,
          totalCents: sig.totalCents,
          signerName: sig.signerName,
          signatureDataUrl: signature,
          cosignerName: sig.cosignerName,
          cosignatureDataUrl: cosignature,
          customerNotes: sig.customerNotes,
          signedAt: sig.signedAt,
          ip: sig.ip,
          userAgent: sig.userAgent,
          contentHash: sig.contentHash,
        }
      : null,
  });
  if (p.doc.attachments.length === 0) return own;
  // An attachment that can't be merged (encrypted, damaged) is left out here;
  // it is still listed in the summary and offered on the proposal page.
  try {
    const { PDFDocument } = await import("pdf-lib");
    const merged = await PDFDocument.load(own);
    for (const attachment of p.doc.attachments) {
      const bytes = await attachmentBytes(attachment.path);
      if (!bytes) continue;
      try {
        const source = await PDFDocument.load(bytes);
        for (const page of await merged.copyPages(source, source.getPageIndices())) merged.addPage(page);
      } catch {
        continue;
      }
    }
    return Buffer.from(await merged.save());
  } catch {
    return own;
  }
}
