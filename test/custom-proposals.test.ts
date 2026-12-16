import { describe, expect, it } from "vitest";
import { proposalLinkEmail, proposalLinkSms } from "@/lib/outbox/messages";
import { renderCustomProposalPdf } from "@/lib/pdf/render";
import { contentHash, PLACEHOLDER_TERMS, type ProposalContent } from "@/lib/proposals/content";
import { customTotal, draftSchema, lineTotal, plainText, priceSections, readDoc, richBlocks, sendProblems, type Draft } from "@/lib/proposals/custom";

const draft: Draft = {
  title: "  Windows capping and fascia metal replacement ",
  choose: "all",
  showLinePrices: false,
  cosigner: null,
  sections: [
    {
      systemId: "s_capping", name: "Windows capping", summary: "", warranty: "2 years on labor.",
      items: [
        { id: "i_head", kind: "heading", name: "Front of house", description: "", qty: 5, unit: "each", unitCents: 99999 },
        { id: "i_cap", kind: "item", name: "Windows metal capping", description: "Install new aluminum capping.\n- Seal all edges\n- **Color:** Flagstone", qty: 1, unit: "each", unitCents: 200000 },
        { id: "i_wash", kind: "item", name: "Power washing service", description: "", qty: 2.5, unit: "hour", unitCents: 15025 },
        { id: "i_blank", kind: "item", name: "", description: "", qty: 1, unit: "each", unitCents: 0 },
      ],
    },
    { systemId: "s_siding", name: "", summary: "", warranty: "", items: [] },
  ],
};

const priced = () => priceSections(draftSchema.parse(draft).sections);

describe("custom proposal pricing", () => {
  it("works out every line and section on the server", () => {
    const [capping, siding] = priced();
    expect(lineTotal(2.5, 15025)).toBe(37563);
    expect(capping.items.map((i) => i.totalCents)).toEqual([0, 200000, 37563]);
    expect(capping.priceCents).toBe(237563);
    expect(siding.priceCents).toBe(0);
  });

  it("gives a heading no price and drops empty lines", () => {
    const [capping] = priced();
    expect(capping.items[0]).toMatchObject({ kind: "heading", qty: 0, unitCents: 0, totalCents: 0 });
    expect(capping.items).toHaveLength(3);
  });

  it("names an untitled option by its position", () => {
    expect(priced()[1].name).toBe("Option 2");
  });

  it("refuses totals, attachments and oversized text from the browser", () => {
    const parsed = draftSchema.parse({ ...draft, sections: [{ ...draft.sections[0], priceCents: 1, items: [{ ...draft.sections[0].items[1], totalCents: 1 }] }] });
    expect(JSON.stringify(parsed)).not.toContain("totalCents");
    expect(JSON.stringify(parsed)).not.toContain("priceCents");
    expect(draftSchema.safeParse({ ...draft, sections: [{ ...draft.sections[0], items: [{ ...draft.sections[0].items[1], description: "x".repeat(2001) }] }] }).success).toBe(false);
    expect(draftSchema.safeParse({ ...draft, sections: [] }).success).toBe(false);
  });

  it("adds every option up, or leaves the total to the homeowner's choice", () => {
    const sections = priced();
    expect(customTotal(sections, "all")).toBe(237563);
    expect(customTotal(sections, "one")).toBeNull();
    expect(customTotal([sections[0]], "one")).toBe(237563);
  });

  it("says what is missing before a draft can be sent", () => {
    expect(sendProblems(priced())).toEqual(['"Option 2" has no line items.']);
    expect(sendProblems([priced()[0]])).toEqual([]);
    expect(sendProblems([])).toEqual(["Add at least one option."]);
  });

  it("reads a stored doc defensively", () => {
    expect(readDoc(null)).toEqual({ choose: "all", showLinePrices: false, cosigner: null, attachments: [] });
    expect(readDoc({ choose: "one", cosigner: { name: " ", email: "" } }).cosigner).toBeNull();
  });
});

describe("descriptions", () => {
  it("reads paragraphs, bullets, numbered steps and bold", () => {
    const blocks = richBlocks("Intro line\nsecond line\n\n1. Scope of Work\n- Wash siding\n• Clean **walkways**\n2) Completion");
    expect(blocks.map((b) => b.type)).toEqual(["p", "ol", "ul", "ol"]);
    expect(blocks[0]).toEqual({ type: "p", spans: [{ text: "Intro line\nsecond line", bold: false }] });
    expect(blocks[2]).toMatchObject({ items: [[{ text: "Wash siding", bold: false }], [{ text: "Clean ", bold: false }, { text: "walkways", bold: true }]] });
    expect(blocks[3]).toMatchObject({ items: [{ n: "2" }] });
  });

  it("never treats markup-looking text as HTML", () => {
    const [block] = richBlocks("<script>alert(1)</script> **<b>x</b>**");
    expect(block).toEqual({ type: "p", spans: [{ text: "<script>alert(1)</script> ", bold: false }, { text: "<b>x</b>", bold: true }] });
  });

  it("flattens a description for a table cell", () => {
    expect(plainText("**Scope**\n- Wash siding\n- Rinse")).toBe("Scope Wash siding Rinse");
  });
});

describe("custom proposal fingerprint and messages", () => {
  const base: ProposalContent = {
    number: 1012, brandName: "American Prime Construction", customerName: "Pat Homeowner", address: "1801 Chambers St",
    scope: [], options: [], addons: [], terms: PLACEHOLDER_TERMS,
  };
  const custom = (over: Partial<NonNullable<ProposalContent["custom"]>> = {}): ProposalContent => ({
    ...base,
    custom: { title: "Capping", choose: "all", showLinePrices: false, sections: priced(), cosigner: null, attachments: [], ...over },
  });

  it("covers everything the homeowner agrees to", () => {
    const hash = contentHash(custom());
    expect(contentHash(custom())).toBe(hash);
    expect(contentHash(base)).not.toBe(hash);
    const edited = priced();
    edited[0].items[1].description += " ";
    for (const changed of [
      custom({ sections: edited }), custom({ choose: "one" }), custom({ cosigner: "Sam Upstairs" }), custom({ showLinePrices: true }),
      custom({ attachments: [{ id: "a_1", name: "Contract.pdf", pages: 2, sha256: "ab" }] }),
    ]) expect(contentHash(changed)).not.toBe(hash);
  });

  it("does not call a siding job a roofing proposal", () => {
    const brand = { name: "American Prime Construction", phone: null, email: null };
    expect(proposalLinkSms({ name: "Pat Homeowner", link: "https://x/p/t", custom: true }, brand)).toContain("your proposal is ready");
    expect(proposalLinkSms({ name: "Pat Homeowner", link: "https://x/p/t" }, brand)).toContain("your roofing proposal is ready");
    expect(proposalLinkEmail({ name: "Pat", link: "https://x/p/t", number: 7, custom: true }, brand).subject).toBe("Your proposal #7 from American Prime Construction");
  });

  it("prints as a PDF, unsigned and signed with two signers", async () => {
    const content = custom({ cosigner: "Sam Upstairs" });
    const brand = { name: "American Prime Construction", phone: "+16098260410", email: "office@example.com", address: "1 Main St, Trenton, NJ" };
    const unsigned = await renderCustomProposalPdf({ content, brand, license: "13VH13312300", sentAt: null, satellite: null, signed: null });
    expect(unsigned.subarray(0, 5).toString()).toBe("%PDF-");
    const signed = await renderCustomProposalPdf({
      content, brand, license: null, sentAt: "2026-12-16T15:00:00Z", satellite: null,
      signed: {
        sections: [content.custom!.sections[0]], totalCents: 237563, signerName: "Pat Homeowner", signatureDataUrl: null,
        cosignerName: "Sam Upstairs", cosignatureDataUrl: null, customerNotes: "Gate code 1234", signedAt: "2026-12-16T16:00:00Z",
        ip: "1.2.3.4", userAgent: "UA", contentHash: contentHash(content),
      },
    });
    expect(signed.length).toBeGreaterThan(2000);
  });
});
