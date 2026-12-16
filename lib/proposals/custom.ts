import { z } from "zod";

// Proposals written by hand: sections of line items the office types, for
// work the roofing price list can't price. Pure, shared by the builder, the
// homeowner page, the PDF and the tests.

export type CustomItem = {
  id: string;
  /** A heading groups the items under it; it has no price. */
  kind: "item" | "heading";
  name: string;
  /** Light markup: blank lines between paragraphs, "- " bullets, "1. " steps, **bold**. */
  description: string;
  qty: number;
  unit: string;
  unitCents: number;
  totalCents: number;
};

/** One section of the estimate. Shaped like a roofing option so lists and totals read both. */
export type CustomSection = {
  systemId: string;
  name: string;
  brand: string;
  tierLabel: string;
  /** What the homeowner reads under the section's lines: workmanship and material warranty. */
  warranty: string;
  summary: string;
  priceCents: number;
  items: CustomItem[];
};

export type Attachment = { id: string; name: string; path: string; bytes: number; pages: number | null; sha256: string };
export type Cosigner = { name: string; email: string | null };
export type CustomDoc = {
  /** "all": every section is part of the job. "one": the homeowner picks one. */
  choose: "all" | "one";
  /** Show each line's price to the homeowner, or only each section's subtotal. */
  showLinePrices: boolean;
  cosigner: Cosigner | null;
  attachments: Attachment[];
};

export const LIMITS = { sections: 12, items: 60, name: 120, title: 100, description: 2000, summary: 600, warranty: 1200, attachments: 6, attachmentBytes: 20 * 1024 * 1024 } as const;

const id = z.string().regex(/^[A-Za-z0-9_-]{4,40}$/);
const text = (max: number) => z.string().max(max).transform((s) => s.replace(/\r\n?/g, "\n").trim());

const itemSchema = z.object({
  id,
  kind: z.enum(["item", "heading"]),
  name: text(LIMITS.name),
  description: text(LIMITS.description).default(""),
  qty: z.number().min(0).max(100_000).default(1),
  unit: text(20).default("each"),
  unitCents: z.number().int().min(0).max(100_000_000).default(0),
});

const sectionSchema = z.object({
  systemId: id,
  name: text(LIMITS.title),
  summary: text(LIMITS.summary).default(""),
  warranty: text(LIMITS.warranty).default(""),
  items: z.array(itemSchema).max(LIMITS.items),
});

/** What the builder posts. Totals and attachments are never taken from the browser. */
export const draftSchema = z.object({
  title: text(LIMITS.title),
  choose: z.enum(["all", "one"]),
  showLinePrices: z.boolean().default(false),
  cosigner: z.object({ name: text(120), email: z.union([z.email().max(200), z.literal("")]).nullable().default(null) }).nullable(),
  sections: z.array(sectionSchema).min(1).max(LIMITS.sections),
});
export type Draft = z.input<typeof draftSchema>;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A line's total: quantity (to two places) times the unit price, to the cent. */
export function lineTotal(qty: number, unitCents: number): number {
  return Math.round(round2(qty) * unitCents);
}

/** The sections as stored: every line and section total worked out here, on the server. */
export function priceSections(sections: z.output<typeof draftSchema>["sections"]): CustomSection[] {
  return sections.map((s, index) => {
    const items: CustomItem[] = s.items
      .filter((i) => i.name !== "" || i.description !== "")
      .map((i) =>
        i.kind === "heading"
          ? { id: i.id, kind: "heading", name: i.name, description: "", qty: 0, unit: "", unitCents: 0, totalCents: 0 }
          : { id: i.id, kind: "item", name: i.name, description: i.description, qty: round2(i.qty), unit: i.unit || "each", unitCents: i.unitCents, totalCents: lineTotal(i.qty, i.unitCents) },
      );
    return {
      systemId: s.systemId,
      name: s.name || `Option ${index + 1}`,
      brand: "",
      tierLabel: "",
      warranty: s.warranty,
      summary: s.summary,
      priceCents: items.reduce((sum, i) => sum + i.totalCents, 0),
      items,
    };
  });
}

/** What the homeowner owes when every section is part of the job; null when they pick one. */
export function customTotal(sections: Pick<CustomSection, "priceCents">[], choose: "all" | "one"): number | null {
  if (choose === "one" && sections.length > 1) return null;
  return sections.reduce((sum, s) => sum + s.priceCents, 0);
}

/** Why a draft can't go to a homeowner yet, in plain words. Empty when it can. */
export function sendProblems(sections: CustomSection[]): string[] {
  const problems: string[] = [];
  if (sections.length === 0) problems.push("Add at least one option.");
  for (const s of sections) {
    const lines = s.items.filter((i) => i.kind === "item");
    if (lines.length === 0) problems.push(`"${s.name}" has no line items.`);
    else if (s.priceCents <= 0) problems.push(`"${s.name}" has no price.`);
    if (lines.some((i) => i.name === "")) problems.push(`"${s.name}" has a line with no name.`);
  }
  return problems;
}

export function readDoc(raw: unknown): CustomDoc {
  const d = (raw ?? {}) as Partial<CustomDoc>;
  return {
    choose: d.choose === "one" ? "one" : "all",
    showLinePrices: d.showLinePrices === true,
    cosigner: d.cosigner && typeof d.cosigner.name === "string" && d.cosigner.name.trim() ? { name: d.cosigner.name, email: d.cosigner.email || null } : null,
    attachments: Array.isArray(d.attachments) ? d.attachments : [],
  };
}

export const newId = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;

// Descriptions ---------------------------------------------------------------------------

export type Span = { text: string; bold: boolean };
export type Block =
  | { type: "p"; spans: Span[] }
  | { type: "ul"; items: Span[][] }
  | { type: "ol"; items: { n: string; spans: Span[] }[] };

function spans(line: string): Span[] {
  const out: Span[] = [];
  const parts = line.split(/(\*\*[^*\n]+\*\*)/g);
  for (const part of parts) {
    if (!part) continue;
    const bold = part.length > 4 && part.startsWith("**") && part.endsWith("**");
    out.push({ text: bold ? part.slice(2, -2) : part, bold });
  }
  return out;
}

/**
 * Reads a description into paragraphs and lists. The markup is deliberately
 * small (no HTML is ever stored or rendered): "- " or "• " starts a bullet,
 * "1. " a numbered step, **text** is bold, a blank line ends a paragraph.
 */
export function richBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "p", spans: spans(paragraph.join("\n")) });
    paragraph = [];
  };
  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    const bullet = /^[-•*]\s+(.*)$/.exec(line);
    const step = /^(\d{1,2})[.)]\s+(.*)$/.exec(line);
    if (line === "") {
      flush();
    } else if (bullet) {
      flush();
      const last = blocks.at(-1);
      if (last?.type === "ul") last.items.push(spans(bullet[1]));
      else blocks.push({ type: "ul", items: [spans(bullet[1])] });
    } else if (step) {
      flush();
      const last = blocks.at(-1);
      const item = { n: step[1], spans: spans(step[2]) };
      if (last?.type === "ol") last.items.push(item);
      else blocks.push({ type: "ol", items: [item] });
    } else {
      // Consecutive lines stay one paragraph and keep their line breaks.
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}

/** A description as one line, for tables and the first look at a row. */
export function plainText(source: string): string {
  return source.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/^\s*[-•*]\s+/gm, "").replace(/\s+/g, " ").trim();
}
