import { parseDollarsToCents } from "@/lib/money";
import { lineTotal, newId, type CustomSection, type Draft } from "@/lib/proposals/custom";

// The builder's working copy. Quantities and prices stay as typed text until
// they are saved, so a half-typed "12." is never rewritten under the cursor.

export type Row = { id: string; kind: "item" | "heading"; name: string; description: string; qty: string; unit: string; price: string };
export type Sec = { systemId: string; name: string; summary: string; warranty: string; items: Row[] };
export type Work = {
  title: string;
  choose: "all" | "one";
  showLinePrices: boolean;
  cosigner: { name: string; email: string } | null;
  sections: Sec[];
};

const dollars = (cents: number) => (cents === 0 ? "" : (cents / 100).toFixed(2));

export function toWork(title: string | null, choose: "all" | "one", showLinePrices: boolean, cosigner: { name: string; email: string | null } | null, sections: CustomSection[]): Work {
  return {
    title: title ?? "",
    choose,
    showLinePrices,
    cosigner: cosigner ? { name: cosigner.name, email: cosigner.email ?? "" } : null,
    sections: sections.map((s) => ({
      systemId: s.systemId, name: s.name, summary: s.summary ?? "", warranty: s.warranty ?? "",
      items: (s.items ?? []).map((i) => ({ id: i.id, kind: i.kind, name: i.name, description: i.description, qty: String(i.qty || 1), unit: i.unit || "each", price: dollars(i.unitCents) })),
    })),
  };
}

export const rowQty = (r: Row) => {
  const n = Number(r.qty);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 100_000) : 0;
};
export const rowCents = (r: Row) => Math.min(parseDollarsToCents(r.price || "0") ?? 0, 100_000_000);
export const rowTotal = (r: Row) => (r.kind === "heading" ? 0 : lineTotal(rowQty(r), rowCents(r)));
export const secTotal = (s: Sec) => s.items.reduce((sum, r) => sum + rowTotal(r), 0);

/** The read-only shape the paper components draw, priced the way the server will. */
export function toSection(s: Sec, index: number): CustomSection {
  return {
    systemId: s.systemId, name: s.name.trim() || `Option ${index + 1}`, brand: "", tierLabel: "", warranty: s.warranty, summary: s.summary,
    priceCents: secTotal(s),
    items: s.items.filter((r) => r.name.trim() || r.description.trim()).map((r) => ({
      id: r.id, kind: r.kind, name: r.name, description: r.kind === "heading" ? "" : r.description,
      qty: rowQty(r), unit: r.unit || "each", unitCents: rowCents(r), totalCents: rowTotal(r),
    })),
  };
}

export function toDraft(w: Work): Draft {
  return {
    title: w.title,
    choose: w.choose,
    showLinePrices: w.showLinePrices,
    cosigner: w.cosigner && w.cosigner.name.trim() ? { name: w.cosigner.name, email: w.cosigner.email.trim() || null } : null,
    sections: w.sections.map((s) => ({
      systemId: s.systemId, name: s.name, summary: s.summary, warranty: s.warranty,
      items: s.items.map((r) => ({ id: r.id, kind: r.kind, name: r.name, description: r.description, qty: rowQty(r), unit: r.unit, unitCents: rowCents(r) })),
    })),
  };
}

export const blankRow = (kind: Row["kind"] = "item"): Row => ({ id: newId("i"), kind, name: "", description: "", qty: "1", unit: "each", price: "" });
export const blankSection = (n: number): Sec => ({ systemId: newId("s"), name: `Option ${n}`, summary: "", warranty: "", items: [] });

export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * Turns pasted rich text (a ChatGPT answer, a Word page) into the builder's
 * light markup: bullets become "- ", numbered steps keep their number, bold
 * and headings become **bold**. Browser only.
 */
export function htmlToMarkup(html: string): string {
  const root = new DOMParser().parseFromString(html, "text/html").body;
  const out: string[] = [];
  const inline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/\s+/g, " ");
    if (!(node instanceof HTMLElement)) return "";
    const tag = node.tagName;
    if (tag === "BR") return "\n";
    if (tag === "UL" || tag === "OL") return "";
    const inner = Array.from(node.childNodes).map(inline).join("");
    return (tag === "STRONG" || tag === "B") && inner.trim() ? `**${inner.trim()}** ` : inner;
  };
  const walk = (node: Node) => {
    if (!(node instanceof HTMLElement)) {
      const text = inline(node).trim();
      if (text) out.push(text);
      return;
    }
    const tag = node.tagName;
    if (tag === "UL" || tag === "OL") {
      let n = Number(node.getAttribute("start")) || 1;
      for (const li of Array.from(node.children)) {
        if (li.tagName !== "LI") continue;
        const text = inline(li).replace(/\s+/g, " ").trim();
        if (text) out.push(tag === "OL" ? `${n++}. ${text}` : `- ${text}`);
        for (const nested of Array.from(li.children)) if (nested.tagName === "UL" || nested.tagName === "OL") walk(nested);
      }
      out.push("");
    } else if (/^H[1-6]$/.test(tag)) {
      const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text) out.push("", /^\d{1,2}[.)]\s/.test(text) ? text : `**${text}**`);
    } else if (tag === "P" || tag === "LI") {
      const text = inline(node).trim();
      if (text) out.push(text, "");
    } else if (["DIV", "SECTION", "ARTICLE", "BODY", "BLOCKQUOTE", "TABLE", "TBODY", "TR", "TD"].includes(tag)) {
      Array.from(node.childNodes).forEach(walk);
    } else if (!["STYLE", "SCRIPT", "META", "HEAD", "TITLE"].includes(tag)) {
      const text = inline(node).trim();
      if (text) out.push(text);
    }
  };
  Array.from(root.childNodes).forEach(walk);
  return out.join("\n").replace(/\*\*\s+\n/g, "**\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
