import React from "react";
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatCents } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import type { ProposalContent } from "@/lib/proposals/content";
import { customTotal, richBlocks, type CustomSection } from "@/lib/proposals/custom";
import { splitNotice } from "@/lib/proposals/disclosures";
import { LOGO_PNG_DATA_URL } from "./logo";

// A proposal built by hand, printed: cover, one block per option with its
// lines, the summary, the terms and (once signed) the signatures and record.

const C = { ink: "#182623", muted: "#64706c", rule: "#dddfd9", accent: "#b9471d", wash: "#f5f4f0" };

const s = StyleSheet.create({
  page: { paddingTop: 44, paddingBottom: 56, paddingHorizontal: 48, fontSize: 10, color: C.ink, fontFamily: "Helvetica", lineHeight: 1.35 },
  cover: { padding: 0, fontSize: 10, color: C.ink, fontFamily: "Helvetica" },
  photo: { width: "100%", height: 330, objectFit: "cover" },
  band: { width: "100%", height: 200, backgroundColor: C.ink },
  stripe: { height: 6, backgroundColor: C.accent },
  coverBody: { padding: 48, flexGrow: 1, justifyContent: "space-between" },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 24 },
  eyebrow: { fontSize: 8, fontFamily: "Helvetica-Bold", color: C.muted, letterSpacing: 0.6, textTransform: "uppercase" },
  h1: { fontSize: 30, fontFamily: "Helvetica-Bold", marginTop: 8, lineHeight: 1.15 },
  h2: { fontSize: 16, fontFamily: "Helvetica-Bold", lineHeight: 1.2 },
  bar: { width: 120, height: 3, backgroundColor: C.accent, marginBottom: 8 },
  muted: { color: C.muted },
  bold: { fontFamily: "Helvetica-Bold" },
  right: { textAlign: "right" },
  logo: { width: 150 },
  item: { borderTopWidth: 1, borderTopColor: C.rule, paddingVertical: 9 },
  heading: { fontSize: 8, fontFamily: "Helvetica-Bold", color: C.accent, letterSpacing: 1, textTransform: "uppercase", marginTop: 12, marginBottom: 4 },
  body: { fontSize: 9, color: "#3b4744", marginTop: 3 },
  bullet: { flexDirection: "row", gap: 5, marginTop: 1.5, paddingLeft: 6 },
  warranty: { backgroundColor: C.wash, padding: 10, marginTop: 6 },
  subtotal: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: 1.5, borderTopColor: C.ink, paddingTop: 7, marginTop: 12 },
  sumRow: { flexDirection: "row", justifyContent: "space-between", borderWidth: 1, borderColor: C.rule, paddingVertical: 8, paddingHorizontal: 10, marginTop: -1 },
  terms: { fontSize: 8, lineHeight: 1.4 },
  // NJ: the right to cancel in at least 10-point bold.
  notice: { fontSize: 10, fontFamily: "Helvetica-Bold", lineHeight: 1.4, borderWidth: 1.5, borderColor: C.ink, padding: 8, marginTop: 10 },
  signature: { width: 200, height: 72, objectFit: "contain" },
  signLine: { borderTopWidth: 1, borderTopColor: C.ink, paddingTop: 3, width: 220 },
  small: { fontSize: 8, color: C.muted },
  footer: { position: "absolute", left: 48, right: 48, bottom: 24, flexDirection: "row", justifyContent: "space-between", fontSize: 8, color: C.muted },
});

export type CustomProposalPdfProps = {
  content: ProposalContent;
  brand: { name: string; phone: string | null; email: string | null; address: string | null };
  license: string | null;
  sentAt: string | null;
  satellite: Buffer | null;
  signed: {
    sections: CustomSection[];
    totalCents: number;
    signerName: string;
    signatureDataUrl: string | null;
    cosignerName: string | null;
    cosignatureDataUrl: string | null;
    customerNotes: string | null;
    signedAt: string;
    ip: string | null;
    userAgent: string | null;
    contentHash: string;
  } | null;
};

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "long", timeStyle: "long" });
const day = (iso: string | null) => new Date(iso ?? Date.now()).toLocaleDateString("en-US", { timeZone: "America/New_York", dateStyle: "long" });

function Rich({ source }: { source: string }) {
  const line = (spans: { text: string; bold: boolean }[]) => spans.map((x, i) => <Text key={i} style={x.bold ? [s.bold, { color: C.ink }] : undefined}>{x.text}</Text>);
  return (
    <>
      {richBlocks(source).map((b, i) =>
        b.type === "p" ? (
          <Text key={i} style={s.body}>{line(b.spans)}</Text>
        ) : b.type === "ul" ? (
          <View key={i} style={{ marginTop: 2 }}>
            {b.items.map((item, j) => <View key={j} style={s.bullet}><Text style={s.body}>•</Text><Text style={[s.body, { flex: 1 }]}>{line(item)}</Text></View>)}
          </View>
        ) : (
          <View key={i} style={{ marginTop: 3 }}>
            {b.items.map((item, j) => <Text key={j} style={[s.body, s.bold, { color: C.ink }]}>{item.n}. {line(item.spans)}</Text>)}
          </View>
        ),
      )}
    </>
  );
}

function Footer({ brand, number }: { brand: CustomProposalPdfProps["brand"]; number: number }) {
  return (
    <View style={s.footer} fixed>
      <Text>{brand.name}{brand.phone ? ` · ${formatPhone(brand.phone)}` : ""}{brand.email ? ` · ${brand.email}` : ""}</Text>
      <Text render={({ pageNumber, totalPages }) => `Proposal #${number} · page ${pageNumber} of ${totalPages}`} />
    </View>
  );
}

export function CustomProposalDocument({ content, brand, license, sentAt, satellite, signed }: CustomProposalPdfProps) {
  const custom = content.custom!;
  const terms = splitNotice(content.terms);
  const sections = signed ? signed.sections : custom.sections;
  const total = signed ? signed.totalCents : customTotal(sections, custom.choose);
  return (
    <Document title={`${signed ? "Agreement" : "Proposal"} ${content.number}`} author={brand.name}>
      <Page size="LETTER" style={s.cover}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
        {satellite ? <Image src={satellite} style={s.photo} /> : <View style={s.band} />}
        <View style={s.stripe} />
        <View style={s.coverBody}>
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              <Text style={s.eyebrow}>{signed ? "Signed agreement" : "Date prepared"}</Text>
              <Text style={s.bold}>{day(signed ? signed.signedAt : sentAt)}</Text>
              <Text style={s.h1}>{custom.title ?? "Proposal"}</Text>
              <Text style={[s.muted, { marginTop: 4 }]}>#{content.number}</Text>
            </View>
            <View style={{ width: 200 }}>
              <Text style={[s.bold, s.right]}>{brand.name}</Text>
              {brand.address && <Text style={[s.muted, s.right]}>{brand.address}</Text>}
              {brand.phone && <Text style={[s.muted, s.right]}>{formatPhone(brand.phone)}</Text>}
              {brand.email && <Text style={[s.muted, s.right]}>{brand.email}</Text>}
              {license && <Text style={[s.muted, s.right]}>License # NJ HIC {license}</Text>}
            </View>
          </View>
          <View style={[s.row, { alignItems: "flex-end" }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.eyebrow}>Prepared for</Text>
              <Text style={s.bold}>{content.customerName}</Text>
              {custom.cosigner && <Text style={s.bold}>{custom.cosigner}</Text>}
              {content.address && <Text>{content.address}</Text>}
            </View>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
            <Image src={LOGO_PNG_DATA_URL} style={s.logo} />
          </View>
        </View>
      </Page>

      <Page size="LETTER" style={s.page}>
        {sections.map((section, index) => (
          <View key={section.systemId} break={index > 0}>
            <View style={s.bar} />
            <Text style={s.h2}>{section.name}</Text>
            {section.summary ? <Text style={[s.body, { marginBottom: 6 }]}>{section.summary}</Text> : <View style={{ height: 6 }} />}
            {section.items.map((item) =>
              item.kind === "heading" ? (
                <Text key={item.id} style={s.heading}>{item.name}</Text>
              ) : (
                <View key={item.id} style={s.item}>
                  <View style={s.row} wrap={false}>
                    <Text style={[s.bold, { flex: 1 }]}>{item.name}{!custom.showLinePrices && item.qty !== 1 ? `  (${item.qty} ${item.unit})` : ""}</Text>
                    {custom.showLinePrices && (
                      <Text>{item.qty !== 1 ? `${item.qty} ${item.unit} × ${formatCents(item.unitCents)}   ` : ""}{formatCents(item.totalCents)}</Text>
                    )}
                  </View>
                  <Rich source={item.description} />
                </View>
              ),
            )}
            {section.warranty !== "" && (
              <View style={s.warranty} wrap={false}>
                <Text style={s.eyebrow}>Warranty</Text>
                <Rich source={section.warranty} />
              </View>
            )}
            <View style={s.subtotal} wrap={false}>
              <Text style={s.bold}>Estimate subtotal</Text>
              <Text style={[s.bold, { fontSize: 12 }]}>{formatCents(section.priceCents)}</Text>
            </View>
          </View>
        ))}
        <Footer brand={brand} number={content.number} />
      </Page>

      <Page size="LETTER" style={s.page}>
        <View style={[s.bar, { width: 60 }]} />
        <Text style={[s.h2, { marginBottom: 10 }]}>Summary</Text>
        {sections.map((section) => (
          <View key={section.systemId} style={s.sumRow}>
            <Text>{section.name}</Text>
            <Text style={s.bold}>{formatCents(section.priceCents)}</Text>
          </View>
        ))}
        {total !== null ? (
          <View style={[s.subtotal, { marginLeft: 280 }]}>
            <Text style={s.bold}>{signed ? "Agreed total" : "Total"}</Text>
            <Text style={[s.bold, { fontSize: 13 }]}>{formatCents(total)}</Text>
          </View>
        ) : (
          <Text style={[s.small, s.right, { marginTop: 6 }]}>One option is chosen at signing. The total is that option&apos;s price.</Text>
        )}
        {custom.attachments.length > 0 && (
          <View style={{ marginTop: 14 }}>
            <Text style={s.eyebrow}>Attached documents (part of this proposal)</Text>
            {custom.attachments.map((a) => <Text key={a.id} style={s.body}>• {a.name}{a.pages ? `, ${a.pages} page${a.pages === 1 ? "" : "s"}` : ""}</Text>)}
          </View>
        )}

        <Text style={[s.h2, { fontSize: 12, marginTop: 18, marginBottom: 6 }]}>Terms</Text>
        <Text style={s.terms}>{terms.body}</Text>
        {terms.notice && <View style={s.notice} wrap={false}><Text>{terms.notice}</Text></View>}

        {signed && (
          <View wrap={false} style={{ marginTop: 16 }}>
            <Text style={[s.h2, { fontSize: 12, marginBottom: 6 }]}>Signatures</Text>
            {signed.customerNotes && <Text style={[s.body, { marginBottom: 8 }]}>Customer notes: {signed.customerNotes}</Text>}
            <View style={[s.row, { justifyContent: "flex-start" }]}>
              {[{ name: signed.signerName, image: signed.signatureDataUrl }, ...(signed.cosignerName ? [{ name: signed.cosignerName, image: signed.cosignatureDataUrl }] : [])].map((who) => (
                <View key={who.name}>
                  {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
                  {who.image ? <Image src={who.image} style={s.signature} /> : <View style={{ height: 72 }} />}
                  <View style={s.signLine}><Text>{who.name}</Text><Text style={s.small}>{when(signed.signedAt)}</Text></View>
                </View>
              ))}
            </View>
            <Text style={[s.eyebrow, { marginTop: 12 }]}>Signing record</Text>
            <Text style={s.small}>Signed electronically by {signed.signerName}{signed.cosignerName ? ` and ${signed.cosignerName}` : ""} on {when(signed.signedAt)}.</Text>
            <Text style={s.small}>IP address: {signed.ip ?? "unknown"}</Text>
            <Text style={s.small}>Device: {signed.userAgent ?? "unknown"}</Text>
            <Text style={s.small}>Proposal fingerprint (SHA-256): {signed.contentHash}</Text>
            <Text style={s.small}>Each signer agreed to sign electronically before signing.</Text>
          </View>
        )}
        <Footer brand={brand} number={content.number} />
      </Page>
    </Document>
  );
}
