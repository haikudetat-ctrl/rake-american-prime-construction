"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { RichText } from "@/app/_proposal/paper";
import { formatCents } from "@/lib/money";
import { LIMITS, plainText } from "@/lib/proposals/custom";
import { saveLibraryItem, type PriceListItem, type SavedItem } from "./actions";
import { Ico } from "./_icons";
import { blankRow, htmlToMarkup, moved, rowCents, rowTotal, secTotal, type Row, type Sec } from "./_model";

/**
 * The line items of one option, edited as a table: pick a saved item or type
 * a new one, write what the homeowner will read, set quantity and price.
 * Works on its own copy; Save hands it back, Cancel throws it away.
 */
export function LineEditor({ section, address, library, priceLists, onLibrary, focusRowId, onSave, onClose }: {
  section: Sec;
  address: string | null;
  library: SavedItem[];
  /** Rates from the contractor and dumpster price lists, offered under the saved items. */
  priceLists: PriceListItem[];
  onLibrary: (item: SavedItem) => void;
  /** Row to open on, when the editor was opened from a line on the page. */
  focusRowId: string | null;
  onSave: (next: Sec) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(section.name);
  const [rows, setRows] = useState<Row[]>(() => (section.items.length ? section.items : [blankRow()]));
  const [describing, setDescribing] = useState<string | null>(focusRowId);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [saved, setSaved] = useState<Record<string, "saving" | "saved" | string>>({});
  const dirty = useRef(false);
  const titleId = useId();

  const patch = (id: string, change: Partial<Row>) => {
    dirty.current = true;
    setRows((list) => list.map((r) => (r.id === id ? { ...r, ...change } : r)));
  };
  const add = (kind: Row["kind"]) => {
    dirty.current = true;
    const row = blankRow(kind);
    setRows((list) => [...list, row]);
    // Focus lands on the new row's name once it is on the page.
    requestAnimationFrame(() => document.getElementById(`name-${row.id}`)?.focus());
  };
  const remove = (id: string) => {
    dirty.current = true;
    setRows((list) => list.filter((r) => r.id !== id));
  };
  const close = () => {
    if (dirty.current && !window.confirm("Leave without saving these line items?")) return;
    onClose();
  };
  const save = () => onSave({ ...section, name, items: rows.filter((r) => r.name.trim() || r.description.trim() || r.price.trim()) });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        document.getElementById("line-editor-save")?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const keep = async (row: Row) => {
    setSaved((s) => ({ ...s, [row.id]: "saving" }));
    const answer = await saveLibraryItem({ name: row.name.trim(), description: row.description, unit: row.unit || "each", unitCents: rowCents(row) });
    if (answer.ok) onLibrary(answer.item);
    setSaved((s) => ({ ...s, [row.id]: answer.ok ? "saved" : answer.error }));
  };

  const total = secTotal({ ...section, items: rows });
  const lineCount = rows.filter((r) => r.kind === "item" && r.name.trim()).length;

  return (
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="fixed inset-0 z-[80] flex flex-col bg-surface motion-safe:animate-[sheet-in_.18s_ease-out]">
      <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-8">
        <div className="min-w-0 flex-1">
          <label className="sr-only" htmlFor={titleId}>Option title</label>
          <input id={titleId} value={name} maxLength={LIMITS.title} onChange={(e) => { dirty.current = true; setName(e.target.value); }}
            placeholder="Option title" className="w-full max-w-2xl truncate rounded-md bg-transparent text-2xl font-bold tracking-tight outline-none placeholder:text-muted/60 focus:bg-sunken/60" />
          <p className="mt-0.5 text-xs text-muted">{address ?? "No address on this lead"}</p>
        </div>
        <button type="button" onClick={close} aria-label="Close" className="grid size-11 place-items-center rounded-full text-muted hover:bg-sunken"><Ico name="x" size={20} /></button>
      </header>

      <div className="flex-1 overflow-auto bg-background px-3 py-5 sm:px-8">
        <div className="mx-auto max-w-6xl">
          <div className="rounded-card border border-border/70 bg-surface">
            <div className="hidden grid-cols-[28px_minmax(160px,1.1fr)_minmax(200px,1.6fr)_76px_84px_116px_112px_76px] gap-2 border-b border-border px-3 py-2.5 text-[11px] font-semibold tracking-wide text-muted uppercase lg:grid">
              <span />
              <span>Name</span>
              <span>Description</span>
              <span className="text-right">Qty</span>
              <span>Unit</span>
              <span className="text-right">Unit price</span>
              <span className="text-right">Subtotal</span>
              <span />
            </div>
            {rows.length === 0 && <p className="px-4 py-10 text-center text-sm text-muted">Start with &ldquo;Add item&rdquo; or &ldquo;Add section heading&rdquo;.</p>}
            <ul>
              {rows.map((row, index) => (
                <li key={row.id}
                  onDragOver={(e) => { if (dragging !== null) { e.preventDefault(); setOver(index); } }}
                  onDrop={() => { if (dragging !== null) { dirty.current = true; setRows((list) => moved(list, dragging, index)); } setDragging(null); setOver(null); }}
                  className={`relative border-b border-border/70 last:border-b-0 ${over === index && dragging !== null && dragging !== index ? "shadow-[inset_0_2px_0_var(--accent)]" : ""} ${dragging === index ? "opacity-40" : ""}`}>
                  <div className="grid grid-cols-[28px_1fr_auto] items-start gap-2 px-3 py-2.5 lg:grid-cols-[28px_minmax(160px,1.1fr)_minmax(200px,1.6fr)_76px_84px_116px_112px_76px]">
                    <span draggable onDragStart={() => setDragging(index)} onDragEnd={() => { setDragging(null); setOver(null); }}
                      title="Drag to reorder" className="mt-2.5 grid cursor-grab place-items-center text-muted/60 hover:text-foreground active:cursor-grabbing"><Ico name="grip" /></span>

                    {row.kind === "heading" ? (
                      <input id={`name-${row.id}`} value={row.name} maxLength={LIMITS.name} onChange={(e) => patch(row.id, { name: e.target.value })}
                        placeholder="Section heading, e.g. Exterior trim" aria-label="Section heading"
                        className="min-h-11 w-full rounded-row border border-transparent bg-sunken/70 px-3 text-xs font-bold tracking-widest text-accent uppercase outline-none focus:border-accent lg:col-span-6" />
                    ) : (
                      <>
                        <ItemName row={row} library={library} priceLists={priceLists}
                          onPick={(item) => patch(row.id, { name: item.name, description: item.description, unit: item.unit, price: item.unitCents ? (item.unitCents / 100).toFixed(2) : row.price })}
                          // A price list has no homeowner wording, so the description already written stays.
                          onPickPrice={(item) => patch(row.id, { name: item.name, unit: item.unit, price: (item.unitCents / 100).toFixed(2) })}
                          onChange={(value) => patch(row.id, { name: value })} />
                        <div className="relative col-span-3 lg:col-span-1">
                          <button type="button" onClick={() => setDescribing(describing === row.id ? null : row.id)}
                            className={`flex min-h-11 w-full items-center rounded-row border px-3 text-left text-sm ${describing === row.id ? "border-accent" : "border-border hover:border-muted"} ${row.description ? "" : "text-muted/70"}`}>
                            <span className="truncate">{row.description ? plainText(row.description) : "Add a description"}</span>
                          </button>
                          {describing === row.id && (
                            <Describe value={row.description} title={row.name} onDone={(value) => { patch(row.id, { description: value }); setDescribing(null); }} onCancel={() => setDescribing(null)} />
                          )}
                        </div>
                        <div className="col-span-3 grid grid-cols-3 gap-2 lg:contents">
                        <Field label="Qty">
                          <input value={row.qty} inputMode="decimal" onChange={(e) => patch(row.id, { qty: e.target.value.replace(/[^\d.]/g, "") })}
                            onFocus={(e) => e.target.select()} aria-label="Quantity" className="cell text-right tabular-nums" />
                        </Field>
                        <Field label="Unit">
                          <input value={row.unit} maxLength={20} onChange={(e) => patch(row.id, { unit: e.target.value })} list="proposal-units" aria-label="Unit" className="cell" />
                        </Field>
                        <Field label="Unit price">
                          <span className="relative block">
                            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted">$</span>
                            <input value={row.price} inputMode="decimal" placeholder="0.00" onChange={(e) => patch(row.id, { price: e.target.value.replace(/[^\d.,]/g, "") })}
                              onBlur={() => row.price && patch(row.id, { price: (rowCents(row) / 100).toFixed(2) })}
                              onFocus={(e) => e.target.select()} aria-label="Unit price" className="cell pl-6 text-right tabular-nums" />
                          </span>
                        </Field>
                        </div>
                        <p className="hidden min-h-11 items-center justify-end text-sm font-semibold tabular-nums lg:flex">{formatCents(rowTotal(row))}</p>
                      </>
                    )}

                    <div className="col-start-3 row-start-1 flex items-center justify-end gap-0.5 lg:col-start-auto lg:row-start-auto">
                      {row.kind === "item" && (
                        <button type="button" disabled={!row.name.trim() || saved[row.id] === "saving"} onClick={() => keep(row)}
                          title={saved[row.id] === "saved" ? "Saved for next time" : "Save this item for next time"}
                          className={`grid size-9 place-items-center rounded-full hover:bg-sunken disabled:opacity-30 ${saved[row.id] === "saved" ? "text-ok" : "text-muted"}`}>
                          <Ico name={saved[row.id] === "saved" ? "check" : "bookmark"} />
                        </button>
                      )}
                      <button type="button" onClick={() => remove(row.id)} title="Remove this line" className="grid size-9 place-items-center rounded-full text-muted hover:bg-danger-soft hover:text-danger"><Ico name="trash" /></button>
                    </div>
                  </div>
                  {saved[row.id] && saved[row.id] !== "saved" && saved[row.id] !== "saving" && <p className="px-12 pb-2 text-xs text-danger">{saved[row.id]}</p>}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-1 border-t border-border px-3 py-2">
              <button type="button" onClick={() => add("item")} className="inline-flex min-h-11 items-center gap-1.5 rounded-button px-3 text-sm font-semibold text-accent hover:bg-accent/10"><Ico name="plus" /> Add item</button>
              <button type="button" onClick={() => add("heading")} className="inline-flex min-h-11 items-center gap-1.5 rounded-button px-3 text-sm font-semibold text-accent hover:bg-accent/10"><Ico name="heading" /> Add section heading</button>
            </div>
          </div>
          <datalist id="proposal-units">{["each", "sq", "ft", "sq ft", "hour", "day", "window", "sheet"].map((u) => <option key={u} value={u} />)}</datalist>
          <p className="mt-3 text-xs text-muted">
            Tip: paste from ChatGPT or Word straight into a description. Bullets, numbering and bold come across.
            {priceLists.length > 0 && " Lines picked from a price list come in at that list's rate; change the price to what this customer pays."}
          </p>
        </div>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-5 py-3 sm:px-8">
        <button type="button" onClick={close} className="min-h-11 rounded-button px-3 text-sm font-semibold hover:bg-sunken">Cancel</button>
        <div className="flex items-center gap-5">
          <p className="text-right text-sm leading-tight">
            <span className="block text-xs text-muted">{lineCount} line{lineCount === 1 ? "" : "s"} · subtotal</span>
            <span className="text-lg font-bold tabular-nums">{formatCents(total)}</span>
          </p>
          <button id="line-editor-save" type="button" onClick={save} className="btn" title="Ctrl or ⌘ + Enter">Save</button>
        </div>
      </footer>
    </div>
  );
}

function Field({ label, className = "", children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-[11px] font-semibold tracking-wide text-muted uppercase lg:hidden">{label}</span>
      {children}
    </label>
  );
}

type Choice = { key: string; label: string; cents: number; unit: string; group: string | null; pick: () => void };

/**
 * The name cell: type to filter, then pick a saved item, a line from one of
 * the price lists (contractor rates, the dumpster list), or keep what was
 * typed as a new line.
 */
function ItemName({ row, library, priceLists, onPick, onPickPrice, onChange }: {
  row: Row; library: SavedItem[]; priceLists: PriceListItem[];
  onPick: (item: SavedItem) => void; onPickPrice: (item: PriceListItem) => void; onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const typed = row.name.trim().toLowerCase();
  const choices = useMemo<Choice[]>(() => {
    const has = (name: string) => !typed || name.toLowerCase().includes(typed);
    const saved = library.filter((i) => has(i.name)).slice(0, 6)
      .map((i) => ({ key: `saved:${i.id}`, label: i.name, cents: i.unitCents, unit: i.unit, group: null, pick: () => onPick(i) }));
    const listed = priceLists.filter((i) => has(i.name) || (typed !== "" && i.group.toLowerCase().includes(typed))).slice(0, typed ? 10 : 6)
      .map((i) => ({ key: i.id, label: i.name, cents: i.unitCents, unit: i.unit, group: i.group, pick: () => onPickPrice(i) }));
    return [...saved, ...listed];
    // onPick and onPickPrice are remade on every render of the row; the lists and the typed text are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library, priceLists, typed]);
  const typedIsNew = typed !== "" && !library.some((i) => i.name.toLowerCase() === typed) && !priceLists.some((i) => i.name.toLowerCase() === typed);
  const count = choices.length + (typedIsNew ? 1 : 0);
  const firstListed = choices.findIndex((c) => c.group !== null);

  return (
    <div className="relative col-span-1">
      <input id={`name-${row.id}`} value={row.name} maxLength={LIMITS.name} autoComplete="off" placeholder="Item name"
        role="combobox" aria-expanded={open && count > 0} aria-controls={listId} aria-autocomplete="list" aria-label="Item name"
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (!open || count === 0) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % count); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + count) % count); }
          else if (e.key === "Enter") { e.preventDefault(); choices[active]?.pick(); setOpen(false); }
          else if (e.key === "Escape") setOpen(false);
        }}
        className="cell font-medium" />
      {open && count > 0 && (
        <ul id={listId} role="listbox" className="absolute top-full left-0 z-20 mt-1 max-h-80 w-[min(26rem,84vw)] overflow-auto rounded-row border border-border bg-surface py-1 shadow-[0_12px_32px_-8px_rgba(24,38,35,0.25)]">
          {choices.map((choice, i) => (
            <li key={choice.key} role="option" aria-selected={active === i}
              // mousedown, not click: the input's blur would close the list first.
              onMouseDown={(e) => { e.preventDefault(); choice.pick(); setOpen(false); }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${active === i ? "bg-sunken" : ""} ${i === firstListed ? "border-t border-border/70" : ""}`}>
              {i === firstListed && <span className="mb-1 block text-[10px] font-semibold tracking-widest text-muted uppercase">From your price lists</span>}
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="block truncate">{choice.label}</span>
                  {choice.group && <span className="block truncate text-[11px] text-muted">{choice.group}</span>}
                </span>
                {choice.cents > 0 && (
                  <span className="shrink-0 text-xs text-muted tabular-nums">{formatCents(choice.cents)}{choice.group ? ` / ${choice.unit}` : ""}</span>
                )}
              </span>
            </li>
          ))}
          {typedIsNew && (
            <li role="option" aria-selected={active === choices.length} onMouseDown={(e) => { e.preventDefault(); setOpen(false); }} onMouseEnter={() => setActive(choices.length)}
              className={`cursor-pointer border-t border-border/70 px-3 py-2 text-sm ${active === choices.length ? "bg-sunken" : ""}`}>
              Add new item: <span className="font-semibold">{row.name.trim()}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** The description editor: a small toolbar, Write and Preview, a character count. */
export function Describe({ value, title, onDone, onCancel, max = LIMITS.description }: {
  value: string; title: string; onDone: (value: string) => void; onCancel: () => void; max?: number;
}) {
  const [text, setText] = useState(value);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    area.current?.focus();
  }, []);

  /** Replaces the selection (or the whole selected lines) and puts the cursor back. */
  const edit = (change: (selected: string) => string, wholeLines = false) => {
    const el = area.current;
    if (!el) return;
    let start = el.selectionStart;
    let end = el.selectionEnd;
    if (wholeLines) {
      start = text.lastIndexOf("\n", start - 1) + 1;
      const nl = text.indexOf("\n", end);
      end = nl < 0 ? text.length : nl;
    }
    const replaced = change(text.slice(start, end));
    const next = (text.slice(0, start) + replaced + text.slice(end)).slice(0, max);
    setText(next);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start, start + replaced.length); });
  };
  const bold = () => edit((s) => (/^\*\*[^]*\*\*$/.test(s) ? s.slice(2, -2) : `**${s || "bold text"}**`));
  const bullets = () => edit((s) => s.split("\n").map((l) => (/^\s*[-•]\s/.test(l) ? l.replace(/^\s*[-•]\s+/, "") : `- ${l.replace(/^\s*\d+[.)]\s+/, "")}`)).join("\n"), true);
  const numbers = () => edit((s) => s.split("\n").map((l, i) => (/^\s*\d+[.)]\s/.test(l) ? l.replace(/^\s*\d+[.)]\s+/, "") : `${i + 1}. ${l.replace(/^\s*[-•]\s+/, "")}`)).join("\n"), true);

  return (
    <div className="absolute top-full left-0 z-30 mt-1 w-[min(34rem,88vw)] rounded-card border border-border bg-surface shadow-[0_18px_48px_-12px_rgba(24,38,35,0.35)] motion-safe:animate-[pop-in_.12s_ease-out]"
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <div className="flex items-center justify-between gap-2 border-b border-border px-2 py-1.5">
        <div className="flex items-center gap-0.5">
          <Tool label="Bold" onClick={bold}><Ico name="bold" /></Tool>
          <Tool label="Bulleted list" onClick={bullets}><Ico name="list" /></Tool>
          <Tool label="Numbered steps" onClick={numbers}><Ico name="list-ordered" /></Tool>
        </div>
        <div role="tablist" className="flex rounded-full bg-sunken p-0.5 text-xs font-semibold">
          {(["write", "preview"] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={`min-h-8 rounded-full px-3 capitalize ${tab === t ? "bg-surface shadow-sm" : "text-muted"}`}>{t}</button>
          ))}
        </div>
      </div>
      {tab === "write" ? (
        <textarea ref={area} value={text} maxLength={max} rows={9} aria-label={`Description for ${title || "this item"}`}
          placeholder={"What the homeowner will read: what's included, materials and colors, what isn't included."}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const html = e.clipboardData.getData("text/html");
            if (!html) return;
            e.preventDefault();
            const pasted = htmlToMarkup(html) || e.clipboardData.getData("text/plain");
            edit(() => pasted);
          }}
          className="block w-full resize-y bg-transparent px-3.5 py-3 text-sm leading-relaxed outline-none placeholder:text-muted/60" />
      ) : (
        <div className="max-h-72 min-h-[13.5rem] overflow-auto px-3.5 py-3">
          {text.trim() ? <RichText source={text} /> : <p className="text-sm text-muted">Nothing to preview yet.</p>}
        </div>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2">
        <button type="button" onClick={onCancel} className="min-h-10 rounded-button px-3 text-sm font-semibold hover:bg-sunken">Cancel</button>
        <div className="flex items-center gap-3">
          <span className={`text-xs tabular-nums ${text.length > max - 100 ? "text-warn" : "text-muted"}`}>{text.length} / {max}</span>
          <button type="button" onClick={() => onDone(text.trim())} className="inline-flex min-h-10 items-center rounded-button bg-accent px-5 text-sm font-semibold text-accent-foreground hover:brightness-110">Done</button>
        </div>
      </div>
    </div>
  );
}

function Tool({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    // mousedown keeps the textarea's selection, which the toolbar acts on.
    <button type="button" title={label} aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={onClick}
      className="grid size-9 place-items-center rounded-md text-foreground/80 hover:bg-sunken">{children}</button>
  );
}
