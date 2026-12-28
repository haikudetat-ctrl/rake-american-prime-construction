"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { sendProposal } from "@/app/office/actions";
import { runMoneyAction } from "@/app/_ui/money-form";
import { AttachmentList, CoverSheet, RichText, SectionLines, SectionSheet, Sheet, SheetFooter, SummaryRows, type PaperBrand } from "@/app/_proposal/paper";
import { formatCents } from "@/lib/money";
import { LIMITS, sendProblems } from "@/lib/proposals/custom";
import { beginAttachment, finishAttachment, removeAttachment, saveAsTemplate, saveCustomDraft, type PriceListItem, type SavedItem } from "./actions";
import { Ico, type BuilderIcon } from "./_icons";
import { Describe, LineEditor } from "./_line-editor";
import { blankSection, moved, secTotal, toDraft, toSection, type Sec, type Work } from "./_model";

type Shown = { id: string; name: string; pages: number | null; bytes: number };
type Lead = { id: string; name: string; phone: string | null; phoneLabel: string | null; canText: boolean; email: string | null; address: string | null };

const ZOOMS = [0.75, 0.9, 1, 1.1, 1.25];

/**
 * The proposal builder: an outline on the left, the proposal's sheets in the
 * middle as the homeowner will read them, and everything on a sheet editable
 * in place. Changes save themselves; Preview shows the finished proposal and
 * Send hands it to the same sending step every proposal goes through.
 */
export function Builder({ proposalId, number, lead, brand, preparedOn, initial, initialAttachments, initialLibrary, priceLists }: {
  proposalId: string;
  number: number;
  lead: Lead;
  brand: PaperBrand;
  preparedOn: string;
  initial: Work;
  initialAttachments: Shown[];
  initialLibrary: SavedItem[];
  priceLists: PriceListItem[];
}) {
  const [work, setWork] = useState(initial);
  const [attachments, setAttachments] = useState(initialAttachments);
  const [library, setLibrary] = useState(initialLibrary);
  const [status, setStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [active, setActive] = useState("cover");
  const [editing, setEditing] = useState<{ sectionId: string; rowId: string | null } | null>(null);
  const [warrantyFor, setWarrantyFor] = useState<string | null>(null);
  const [zoom, setZoom] = useState(2);
  const [panel, setPanel] = useState<"send" | "template" | "outline" | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [dragSection, setDragSection] = useState<number | null>(null);

  const latest = useRef(work);
  const statusRef = useRef(status);
  const timer = useRef<number | null>(null);
  const seq = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    latest.current = work;
    statusRef.current = status;
  }, [work, status]);

  const say = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((current) => (current === message ? null : current)), 3200);
  };

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const mine = ++seq.current;
    setStatus("saving");
    let answer: Awaited<ReturnType<typeof saveCustomDraft>>;
    try {
      answer = await saveCustomDraft(proposalId, toDraft(latest.current));
    } catch {
      answer = { ok: false, error: "The connection dropped. Your changes are still on this screen." };
    }
    if (mine !== seq.current) return true; // a newer save has taken over
    if (answer.ok) {
      setStatus("saved");
      setSaveError(null);
      return true;
    }
    setStatus("error");
    setSaveError(answer.error);
    return false;
  }, [proposalId]);

  /** Every edit goes through here: update the page now, save shortly after the typing stops. */
  const change = (update: (w: Work) => Work) => {
    setWork(update);
    setStatus("dirty");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 800);
  };
  const patchSection = (id: string, part: Partial<Sec>) => change((w) => ({ ...w, sections: w.sections.map((s) => (s.systemId === id ? { ...s, ...part } : s)) }));

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (statusRef.current !== "saved") e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // The outline follows the sheet being read.
  useEffect(() => {
    if (mode !== "edit") return;
    const root = document.getElementById("builder-canvas");
    const sheets = Array.from(document.querySelectorAll<HTMLElement>("[data-sheet]"));
    const seen = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive((top.target as HTMLElement).dataset.sheet ?? "cover");
      },
      { root, rootMargin: "-20% 0px -60% 0px" },
    );
    sheets.forEach((s) => seen.observe(s));
    return () => seen.disconnect();
  }, [mode, work.sections.length, attachments.length]);

  const go = (anchor: string) => {
    setPanel(null);
    setActive(anchor);
    document.querySelector(`[data-sheet="${anchor}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const addSection = () => {
    const section = blankSection(work.sections.length + 1);
    change((w) => ({ ...w, sections: [...w.sections, section] }));
    requestAnimationFrame(() => go(section.systemId));
  };
  const duplicateSection = (s: Sec) => {
    const copy = blankSection(0);
    change((w) => {
      const at = w.sections.findIndex((x) => x.systemId === s.systemId);
      const next = w.sections.slice();
      next.splice(at + 1, 0, { ...s, systemId: copy.systemId, name: `${s.name} (copy)`.slice(0, LIMITS.title), items: s.items.map((r, i) => ({ ...r, id: `${copy.systemId}_${i}` })) });
      return { ...w, sections: next };
    });
  };
  const removeSection = (s: Sec) => {
    if (work.sections.length === 1) return say("A proposal needs at least one option.");
    if (s.items.length > 0 && !window.confirm(`Remove "${s.name}" and its ${s.items.length} line${s.items.length === 1 ? "" : "s"}?`)) return;
    change((w) => ({ ...w, sections: w.sections.filter((x) => x.systemId !== s.systemId) }));
  };

  const attach = async (file: File | undefined) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) return say("Attach a PDF.");
    if (file.size > LIMITS.attachmentBytes) return say("Attach a PDF of 20 MB or less.");
    setUploading(file.name);
    try {
      const begun = await beginAttachment(proposalId, file.size);
      if (!begun.ok) return say(begun.error);
      const body = new FormData();
      body.append("cacheControl", "3600");
      body.append("", file);
      const put = await fetch(begun.url, { method: "PUT", body, headers: { "x-upsert": "false" } });
      if (!put.ok) return say("The upload didn't go through. Try again.");
      const done = await finishAttachment(proposalId, begun.path, file.name);
      if (!done.ok) return say(done.error);
      setAttachments((list) => [...list, done.attachment]);
      say(`Attached ${done.attachment.name}.`);
      requestAnimationFrame(() => go("attachments"));
    } catch {
      say("The upload didn't go through. Try again.");
    } finally {
      setUploading(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  };
  const detach = async (a: Shown) => {
    if (!window.confirm(`Remove ${a.name} from this proposal?`)) return;
    const answer = await removeAttachment(proposalId, a.id);
    if (!answer.ok) return say(answer.error ?? "Couldn't remove it.");
    setAttachments((list) => list.filter((x) => x.id !== a.id));
  };

  const sections = work.sections.map(toSection);
  const problems = sendProblems(sections);
  const total = sections.reduce((sum, s) => sum + s.priceCents, 0);
  const editingSection = editing ? work.sections.find((s) => s.systemId === editing.sectionId) : null;
  const fileHref = (id: string) => `/office/proposals/${proposalId}/file/${id}`;
  const photo = `/office/proposals/${proposalId}/satellite`;
  const title = work.title.trim() || "Proposal";

  const openPreview = async () => {
    setPanel(null);
    setMode("preview");
    if (status !== "saved") await flush();
  };

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-sunken text-foreground">
      {/* Top bar ------------------------------------------------------------------ */}
      <header className={`relative z-30 flex min-h-16 items-center gap-2 border-b px-3 sm:px-5 ${mode === "preview" ? "border-white/10 bg-ink text-ink-foreground" : "border-border bg-surface"}`}>
        {mode === "edit" ? (
          <Link href={`/office/leads/${lead.id}`} onClick={(e) => { if (status !== "saved" && !window.confirm("Some changes are still saving. Leave anyway?")) e.preventDefault(); }}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-button px-2 text-sm font-semibold text-accent hover:bg-accent/10">
            <Ico name="arrow-left" /> <span className="hidden sm:inline">Back to lead</span>
          </Link>
        ) : (
          <button type="button" onClick={() => setMode("edit")} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-button px-2 text-sm font-semibold hover:bg-white/10">
            <Ico name="arrow-left" /> Back to edit
          </button>
        )}
        {mode === "edit" && <SaveStatus status={status} error={saveError} onRetry={() => void flush()} />}

        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-sm font-semibold">{lead.address ?? lead.name}</p>
          <p className={`truncate text-xs ${mode === "preview" ? "text-ink-muted" : "text-muted"}`}>Proposal #{number} · {lead.name}</p>
        </div>

        {mode === "edit" && <span className="pill hidden border-warn/40 bg-warn-soft text-warn sm:inline-flex">Draft</span>}
        {mode === "edit" && (
          <Menu label="More" icon="ellipsis">
            {(close) => (
              <>
                <MenuItem icon="layout" onClick={() => { close(); setPanel("template"); }}>Save as template</MenuItem>
                <MenuLink icon="download" href={`/office/proposals/${proposalId}/pdf`}>Open as PDF</MenuLink>
                <MenuLink icon="file" href={`/office/proposals/${proposalId}`}>Proposal record</MenuLink>
              </>
            )}
          </Menu>
        )}
        {mode === "preview" && (
          <a href={`/office/proposals/${proposalId}/pdf`} target="_blank" rel="noreferrer" title="Open as PDF" className="grid size-11 place-items-center rounded-full hover:bg-white/10"><Ico name="download" size={18} /></a>
        )}
        {mode === "edit" && (
          <button type="button" onClick={openPreview} className="inline-flex min-h-11 items-center gap-2 rounded-button border border-border bg-surface px-4 text-sm font-semibold hover:bg-sunken">
            <Ico name="eye" /> <span className="hidden sm:inline">Preview</span>
          </button>
        )}
        <div className="relative">
          <button type="button" onClick={() => setPanel(panel === "send" ? null : "send")} aria-expanded={panel === "send"}
            className="inline-flex min-h-11 items-center gap-2 rounded-button bg-accent px-4 text-sm font-semibold text-accent-foreground hover:brightness-110">
            <Ico name="send" /> Send <Ico name="chevron-down" />
          </button>
          {panel === "send" && (
            <SendPanel proposalId={proposalId} lead={lead} problems={problems} total={work.choose === "one" && sections.length > 1 ? null : total}
              beforeSend={async () => (status === "saved" ? true : flush())} onClose={() => setPanel(null)} />
          )}
        </div>
      </header>

      {mode === "preview" ? (
        <div className="flex-1 overflow-auto bg-[radial-gradient(120%_80%_at_50%_0%,#24332f_0%,#121816_70%)] px-3 py-8">
          <div className="mx-auto max-w-[816px] space-y-5">
            {problems.length > 0 && (
              <div className="rounded-row bg-warn-soft p-3 text-sm text-warn">
                <p className="font-semibold">Not ready to send yet</p>
                <ul className="list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            )}
            <CoverSheet title={title} preparedOn={preparedOn} brand={brand} customerName={lead.name} cosigner={work.cosigner?.name || null} address={lead.address} photo={photo} />
            {sections.map((s) => <SectionSheet key={s.systemId} section={s} showLinePrices={work.showLinePrices} brand={brand} />)}
            <SummarySheet work={work} sections={sections} lead={lead} brand={brand} />
            <AttachmentList attachments={attachments} hrefFor={fileHref} />
            <p className="pb-6 text-center text-xs text-ink-muted">Your contract terms and the New Jersey notices are added when this is sent.</p>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* Outline rail ------------------------------------------------------------ */}
          <aside className={`${panel === "outline" ? "absolute inset-x-0 top-16 bottom-0 z-20 flex" : "hidden"} w-full shrink-0 flex-col gap-3 overflow-y-auto border-r border-border bg-background p-3 lg:static lg:flex lg:w-72`}>
            <div className="rounded-card border border-border/70 bg-surface p-3">
              <p className="eyebrow">Customer</p>
              <p className="mt-1 truncate text-sm font-semibold">{lead.name}</p>
              <p className="truncate text-xs text-muted">{lead.email ?? lead.phoneLabel ?? "No email or phone yet"}</p>
              {work.cosigner ? (
                <div className="mt-3 space-y-1.5 border-t border-border pt-3">
                  <div className="flex items-center justify-between">
                    <p className="eyebrow">Co-signer</p>
                    <button type="button" onClick={() => change((w) => ({ ...w, cosigner: null }))} className="text-xs font-semibold text-muted underline hover:text-danger">Remove</button>
                  </div>
                  <input value={work.cosigner.name} maxLength={120} placeholder="Full name" aria-label="Co-signer name" autoFocus={!work.cosigner.name}
                    onChange={(e) => change((w) => ({ ...w, cosigner: { name: e.target.value, email: w.cosigner?.email ?? "" } }))} className="cell" />
                  <input value={work.cosigner.email} maxLength={200} type="email" placeholder="Email (optional)" aria-label="Co-signer email"
                    onChange={(e) => change((w) => ({ ...w, cosigner: { name: w.cosigner?.name ?? "", email: e.target.value } }))} className="cell" />
                  <p className="text-xs text-muted">Both people sign on the same page before the job is booked.</p>
                </div>
              ) : (
                <button type="button" onClick={() => change((w) => ({ ...w, cosigner: { name: "", email: "" } }))}
                  className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-accent/10 px-3 text-xs font-semibold text-accent hover:bg-accent/15">
                  <Ico name="user-plus" size={14} /> Add co-signer
                </button>
              )}
            </div>

            <nav aria-label="Proposal outline" className="space-y-1">
              <p className="eyebrow px-1 pt-1">Proposal</p>
              <OutlineItem active={active === "cover"} onClick={() => go("cover")}>Cover</OutlineItem>
              <div className="rounded-row bg-sunken/70 p-1">
                <div className="flex items-center justify-between px-2 py-1">
                  <span className="text-sm font-semibold">Estimate</span>
                  <button type="button" onClick={addSection} title="Add an option" aria-label="Add an option" className="grid size-8 place-items-center rounded-full text-accent hover:bg-accent/10"><Ico name="plus" /></button>
                </div>
                {work.sections.map((s, index) => (
                  <div key={s.systemId} draggable onDragStart={() => setDragSection(index)} onDragEnd={() => setDragSection(null)}
                    onDragOver={(e) => { if (dragSection !== null) e.preventDefault(); }}
                    onDrop={() => { if (dragSection !== null) change((w) => ({ ...w, sections: moved(w.sections, dragSection, index) })); setDragSection(null); }}
                    className={`group flex items-center rounded-[10px] ${active === s.systemId ? "bg-surface shadow-sm ring-1 ring-border" : "hover:bg-surface/70"} ${dragSection === index ? "opacity-40" : ""}`}>
                    <span className="grid w-6 cursor-grab place-items-center text-muted/50 group-hover:text-muted"><Ico name="grip" size={14} /></span>
                    <button type="button" onClick={() => go(s.systemId)} className="min-h-10 min-w-0 flex-1 text-left">
                      <span className="block truncate text-sm">{s.name.trim() || `Option ${index + 1}`}</span>
                      <span className="block text-[11px] text-muted tabular-nums">{formatCents(secTotal(s))}</span>
                    </button>
                    <Menu label={`Actions for ${s.name}`} icon="ellipsis" small>
                      {(close) => (
                        <>
                          <MenuItem icon="pencil" onClick={() => { close(); setEditing({ sectionId: s.systemId, rowId: null }); }}>Edit line items</MenuItem>
                          <MenuItem icon="copy" onClick={() => { close(); duplicateSection(s); }}>Duplicate</MenuItem>
                          <MenuItem icon="trash" danger onClick={() => { close(); removeSection(s); }}>Remove</MenuItem>
                        </>
                      )}
                    </Menu>
                  </div>
                ))}
                <OutlineItem active={active === "summary"} onClick={() => go("summary")} inset>Summary</OutlineItem>
              </div>
              <OutlineItem active={active === "attachments"} onClick={() => go("attachments")}>
                Attachments{attachments.length > 0 && <span className="ml-1.5 rounded-full bg-sunken px-1.5 text-[11px] font-semibold">{attachments.length}</span>}
              </OutlineItem>
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button type="button" onClick={addSection} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-row border border-dashed border-border text-xs font-semibold text-accent hover:border-accent hover:bg-accent/5"><Ico name="plus" size={14} /> Option</button>
                <button type="button" onClick={() => fileInput.current?.click()} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-row border border-dashed border-border text-xs font-semibold text-accent hover:border-accent hover:bg-accent/5"><Ico name="paperclip" size={14} /> PDF</button>
              </div>
            </nav>

            <div className="mt-auto flex items-center justify-between rounded-row border border-border/70 bg-surface px-1 py-1">
              <button type="button" disabled={zoom === 0} onClick={() => setZoom((z) => Math.max(0, z - 1))} aria-label="Zoom out" className="grid size-9 place-items-center rounded-full hover:bg-sunken disabled:opacity-30"><Ico name="minus" /></button>
              <span className="text-xs font-semibold tabular-nums">{Math.round(ZOOMS[zoom] * 100)}%</span>
              <button type="button" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))} aria-label="Zoom in" className="grid size-9 place-items-center rounded-full hover:bg-sunken disabled:opacity-30"><Ico name="plus" /></button>
            </div>
          </aside>

          {/* Sheets ------------------------------------------------------------------ */}
          <div id="builder-canvas" className="min-w-0 flex-1 overflow-auto scroll-smooth px-3 py-6 sm:px-6">
            <button type="button" onClick={() => setPanel(panel === "outline" ? null : "outline")} className="mb-3 inline-flex min-h-11 items-center gap-2 rounded-button border border-border bg-surface px-3 text-sm font-semibold lg:hidden">
              <Ico name="list" /> Outline
            </button>
            <div className="mx-auto max-w-[816px] space-y-6 pb-24" style={{ zoom: ZOOMS[zoom] }}>
              <div data-sheet="cover">
                <CoverSheet preparedOn={preparedOn} brand={brand} cosigner={work.cosigner?.name || null} address={lead.address} photo={photo} customerName={lead.name}
                  title={
                    <input value={work.title} maxLength={LIMITS.title} placeholder="Proposal" aria-label="Proposal title"
                      onChange={(e) => change((w) => ({ ...w, title: e.target.value }))}
                      className="-mx-2 w-[calc(100%+1rem)] rounded-md bg-transparent px-2 font-bold tracking-tight outline-none placeholder:text-[#182623] hover:bg-[#f5f4f0] focus:bg-[#f5f4f0] focus:placeholder:text-[#64706c]/50" />
                  } />
              </div>

              {work.sections.map((s, index) => {
                const shown = sections[index];
                return (
                  <div key={s.systemId} data-sheet={s.systemId} className="group/sheet relative">
                    <div className="mb-1.5 flex items-center justify-between px-1">
                      <p className="truncate text-xs font-semibold text-muted">{shown.name}</p>
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => duplicateSection(s)} title="Duplicate this option" className="grid size-9 place-items-center rounded-full text-muted hover:bg-surface hover:text-foreground"><Ico name="copy" /></button>
                        <button type="button" onClick={() => setEditing({ sectionId: s.systemId, rowId: null })}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-accent/40 bg-surface px-3.5 text-xs font-semibold text-accent hover:bg-accent hover:text-accent-foreground">
                          <Ico name="pencil" size={14} /> Edit option
                        </button>
                      </div>
                    </div>
                    <Sheet className="p-8 sm:p-12">
                      <div className="mb-3 h-1 w-40 bg-accent" />
                      <div className="relative">
                        <input value={s.name} maxLength={LIMITS.title} placeholder={`Option ${index + 1}`} aria-label="Option title"
                          onChange={(e) => patchSection(s.systemId, { name: e.target.value })}
                          className="peer -mx-2 w-[calc(100%+1rem)] rounded-md bg-transparent px-2 text-xl font-bold tracking-tight outline-none hover:bg-[#f5f4f0] focus:bg-[#f5f4f0]" />
                        <span className="pointer-events-none absolute top-full right-0 hidden text-[10px] text-[#64706c] tabular-nums peer-focus:block">{s.name.length} / {LIMITS.title}</span>
                      </div>
                      <textarea value={s.summary} maxLength={LIMITS.summary} rows={1} placeholder="Add summary" aria-label="Option summary"
                        onChange={(e) => patchSection(s.systemId, { summary: e.target.value })}
                        className="-mx-2 mt-1 block w-[calc(100%+1rem)] resize-none rounded-md bg-transparent px-2 py-1 text-sm text-[#182623]/80 outline-none [field-sizing:content] placeholder:font-semibold placeholder:text-accent hover:bg-[#f5f4f0] focus:bg-[#f5f4f0] focus:placeholder:font-normal focus:placeholder:text-[#64706c]/60" />

                      <div className="mt-5 border-t border-[#dddfd9]">
                        {shown.items.length === 0 ? (
                          <button type="button" onClick={() => setEditing({ sectionId: s.systemId, rowId: null })}
                            className="my-6 flex w-full flex-col items-center gap-2 rounded-card border-2 border-dashed border-[#dddfd9] px-4 py-10 text-center hover:border-accent hover:bg-accent/5">
                            <span className="grid size-11 place-items-center rounded-full bg-accent/10 text-accent"><Ico name="plus" size={20} /></span>
                            <span className="text-sm font-semibold">Add line items</span>
                            <span className="max-w-sm text-xs text-[#64706c]">Pick from your saved items or type anything: capping, siding, a repair. Each line gets its own description and price.</span>
                          </button>
                        ) : (
                          <div role="button" tabIndex={0} title="Edit line items" onClick={() => setEditing({ sectionId: s.systemId, rowId: null })}
                            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setEditing({ sectionId: s.systemId, rowId: null }); } }}
                            className="-mx-3 cursor-pointer rounded-row px-3 hover:bg-[#f5f4f0]/70">
                            <SectionLines section={shown} showLinePrices />
                          </div>
                        )}
                      </div>

                      <div className="relative mt-2">
                        {s.warranty ? (
                          <div role="button" tabIndex={0} onClick={() => setWarrantyFor(s.systemId)}
                            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setWarrantyFor(s.systemId); } }}
                            className="cursor-pointer rounded-row bg-[#f5f4f0] p-4 hover:ring-2 hover:ring-accent/30">
                            <p className="text-[11px] font-bold tracking-widest text-[#64706c] uppercase">Warranty</p>
                            <RichText source={s.warranty} className="mt-1" />
                          </div>
                        ) : (
                          <button type="button" onClick={() => setWarrantyFor(s.systemId)} className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
                            <Ico name="plus" size={14} /> Add warranty and materials
                          </button>
                        )}
                        {warrantyFor === s.systemId && (
                          <Describe value={s.warranty} title="warranty" max={LIMITS.warranty}
                            onDone={(value) => { patchSection(s.systemId, { warranty: value }); setWarrantyFor(null); }} onCancel={() => setWarrantyFor(null)} />
                        )}
                      </div>

                      <p className="mt-6 flex items-baseline justify-between border-t-2 border-[#182623] pt-3 text-sm font-semibold">
                        <span>Estimate subtotal</span>
                        <span className="text-lg tabular-nums">{formatCents(shown.priceCents)}</span>
                      </p>
                      <SheetFooter brand={brand} />
                    </Sheet>
                  </div>
                );
              })}

              <button type="button" onClick={addSection} className="flex min-h-14 w-full items-center justify-center gap-2 rounded-card border-2 border-dashed border-border text-sm font-semibold text-accent hover:border-accent hover:bg-accent/5">
                <Ico name="plus" /> Add another option
              </button>

              <div data-sheet="summary">
                <SummarySheet work={work} sections={sections} lead={lead} brand={brand}
                  controls={
                    <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-row bg-[#f5f4f0] p-3 text-sm">
                      {sections.length > 1 && (
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[#64706c]">The customer</span>
                          <div role="radiogroup" aria-label="How the options add up" className="flex rounded-full bg-white p-0.5 text-xs font-semibold ring-1 ring-[#dddfd9]">
                            {([["all", "gets every option"], ["one", "picks one option"]] as const).map(([value, label]) => (
                              <button key={value} type="button" role="radio" aria-checked={work.choose === value} onClick={() => change((w) => ({ ...w, choose: value }))}
                                className={`min-h-9 rounded-full px-3 ${work.choose === value ? "bg-accent text-accent-foreground" : "text-[#182623] hover:bg-[#f5f4f0]"}`}>{label}</button>
                            ))}
                          </div>
                        </div>
                      )}
                      <label className="flex min-h-9 cursor-pointer items-center gap-2 text-xs font-semibold text-[#182623]">
                        <input type="checkbox" checked={work.showLinePrices} onChange={(e) => change((w) => ({ ...w, showLinePrices: e.target.checked }))} className="size-4" />
                        Show each line&apos;s price to the customer
                      </label>
                    </div>
                  } />
              </div>

              <div data-sheet="attachments" className="space-y-3">
                {attachments.map((a) => (
                  <Sheet key={a.id} className="flex items-center gap-4 p-5">
                    <span className="grid size-12 shrink-0 place-items-center rounded-row bg-accent/10 text-accent"><Ico name="file" size={22} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{a.name}</p>
                      <p className="text-xs text-[#64706c]">{a.pages ? `${a.pages} page${a.pages === 1 ? "" : "s"} · ` : ""}{(a.bytes / 1024 / 1024).toFixed(a.bytes > 1048576 ? 1 : 2)} MB · goes out with the proposal</p>
                    </div>
                    <a href={fileHref(a.id)} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center rounded-button px-3 text-sm font-semibold text-accent hover:bg-accent/10">Open</a>
                    <button type="button" onClick={() => detach(a)} title="Remove this attachment" className="grid size-10 place-items-center rounded-full text-[#64706c] hover:bg-danger-soft hover:text-danger"><Ico name="trash" /></button>
                  </Sheet>
                ))}
                <label onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void attach(e.dataTransfer.files[0]); }}
                  className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-card border-2 border-dashed border-border px-4 py-6 text-center hover:border-accent hover:bg-accent/5">
                  <input ref={fileInput} type="file" accept="application/pdf" className="sr-only" onChange={(e) => void attach(e.target.files?.[0])} />
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-accent"><Ico name="paperclip" /> {uploading ? `Attaching ${uploading}…` : "Attach a PDF"}</span>
                  <span className="text-xs text-muted">The contract, a measurement report, a product sheet. Drop it here or choose a file, up to 20 MB.</span>
                </label>
              </div>
            </div>
          </div>
        </div>
      )}

      {editing && editingSection && (
        <LineEditor key={editing.sectionId} section={editingSection} address={lead.address} library={library} priceLists={priceLists} focusRowId={editing.rowId}
          onLibrary={(item) => setLibrary((list) => [item, ...list.filter((i) => i.id !== item.id && i.name.toLowerCase() !== item.name.toLowerCase())])}
          onSave={(next) => { patchSection(next.systemId, { name: next.name, items: next.items }); setEditing(null); }}
          onClose={() => setEditing(null)} />
      )}
      {panel === "template" && (
        <TemplateDialog defaultName={title === "Proposal" ? sections[0]?.name ?? "" : title} onClose={() => setPanel(null)}
          onSave={async (name) => {
            if (status !== "saved" && !(await flush())) return "Save didn't go through. Fix that first.";
            const answer = await saveAsTemplate(proposalId, name);
            if (!answer.ok) return answer.error ?? "Couldn't save the template.";
            setPanel(null);
            say(`Saved "${name}" as a template.`);
            return null;
          }} />
      )}
      {toast && (
        <p role="status" className="fixed bottom-6 left-1/2 z-[90] -translate-x-1/2 rounded-full bg-ink px-5 py-3 text-sm font-medium text-ink-foreground shadow-lg motion-safe:animate-[pop-in_.15s_ease-out]">{toast}</p>
      )}
    </div>
  );
}

function SaveStatus({ status, error, onRetry }: { status: "saved" | "dirty" | "saving" | "error"; error: string | null; onRetry: () => void }) {
  if (status === "error") {
    return (
      <button type="button" onClick={onRetry} title={error ?? undefined} className="inline-flex min-h-9 max-w-56 items-center gap-1.5 rounded-full bg-danger-soft px-3 text-xs font-semibold text-danger">
        <span className="truncate">Not saved: {error}</span> <span className="shrink-0 underline">Retry</span>
      </button>
    );
  }
  return (
    <span role="status" className="hidden items-center gap-1.5 text-xs text-muted sm:inline-flex">
      {status === "saved" ? <><Ico name="check" size={14} className="text-ok" /> Saved</> : <><span className="size-2 animate-pulse rounded-full bg-warn" /> Saving…</>}
    </span>
  );
}

function OutlineItem({ active, onClick, inset = false, children }: { active: boolean; onClick: () => void; inset?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-current={active ? "true" : undefined}
      className={`flex min-h-10 w-full items-center rounded-[10px] text-left text-sm ${inset ? "pl-8" : "px-3 font-semibold"} ${active ? "bg-surface shadow-sm ring-1 ring-border" : "hover:bg-surface/70"} ${active && !inset ? "border-l-[3px] border-accent" : ""}`}>
      {children}
    </button>
  );
}

function Menu({ label, icon, small = false, children }: { label: string; icon: BuilderIcon; small?: boolean; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={`grid place-items-center rounded-full text-muted hover:bg-sunken hover:text-foreground ${small ? "size-8" : "size-11"}`}><Ico name={icon} size={small ? 16 : 18} /></button>
      {open && (
        <div role="menu" className="absolute top-full right-0 z-40 mt-1 w-56 rounded-row border border-border bg-surface py-1 text-foreground shadow-[0_12px_32px_-8px_rgba(24,38,35,0.3)] motion-safe:animate-[pop-in_.12s_ease-out]">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function MenuItem({ icon, danger = false, onClick, children }: { icon: BuilderIcon; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={`flex min-h-11 w-full items-center gap-2.5 px-3 text-left text-sm hover:bg-sunken ${danger ? "text-danger" : ""}`}>
      <Ico name={icon} className={danger ? "" : "text-muted"} /> {children}
    </button>
  );
}

function MenuLink({ icon, href, children }: { icon: BuilderIcon; href: string; children: React.ReactNode }) {
  return (
    <a role="menuitem" href={href} target="_blank" rel="noreferrer" className="flex min-h-11 w-full items-center gap-2.5 px-3 text-sm hover:bg-sunken">
      <Ico name={icon} className="text-muted" /> {children}
    </a>
  );
}

/** The last sheet: what it adds up to, and where everyone signs. */
function SummarySheet({ work, sections, lead, brand, controls }: {
  work: Work; sections: ReturnType<typeof toSection>[]; lead: Lead; brand: PaperBrand; controls?: React.ReactNode;
}) {
  return (
    <Sheet className="p-8 sm:p-12">
      <div className="mb-3 h-1 w-20 bg-accent" />
      <h2 className="text-xl font-bold tracking-tight">Summary</h2>
      <p className="mt-1 mb-5 text-sm text-[#64706c]">Please review and sign the proposal with any notes.</p>
      {controls}
      <SummaryRows sections={sections} choose={work.choose} />
      <p className="mt-8 text-[11px] font-semibold tracking-wide text-[#64706c] uppercase">Customer notes</p>
      <div className="mt-1 h-16 rounded-row border border-[#dddfd9] bg-[#f5f4f0]/60" />
      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        {[lead.name, work.cosigner?.name.trim() || null, brand.rep ? `${brand.rep}, ${brand.name}` : brand.name].filter((n): n is string => Boolean(n)).map((who, i) => (
          <div key={`${who}-${i}`}>
            <div className="h-10 border-b border-[#182623]" />
            <p className="mt-1 text-xs text-[#64706c]">{who}</p>
          </div>
        ))}
      </div>
      <SheetFooter brand={brand} />
    </Sheet>
  );
}

function SendPanel({ proposalId, lead, problems, total, beforeSend, onClose }: {
  proposalId: string; lead: Lead; problems: string[]; total: number | null; beforeSend: () => Promise<boolean>; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noContact = !lead.phone && !lead.email;
  return (
    <div className="absolute top-full right-0 z-40 mt-2 w-[min(22rem,92vw)] rounded-card border border-border bg-surface p-4 text-left text-foreground shadow-[0_18px_48px_-12px_rgba(24,38,35,0.35)] motion-safe:animate-[pop-in_.12s_ease-out]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">Send to {lead.name}</p>
          <p className="text-xs text-muted">{total === null ? "They choose one option when they sign." : `Total ${formatCents(total)}.`} They review and sign on their phone.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-sunken"><Ico name="x" /></button>
      </div>
      {problems.length > 0 ? (
        <ul className="mt-3 list-disc space-y-1 rounded-row bg-warn-soft py-3 pr-3 pl-7 text-sm text-warn">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
      ) : noContact ? (
        <p className="mt-3 rounded-row bg-warn-soft p-3 text-sm text-warn">
          This lead has no phone or email. <Link className="font-semibold underline" href={`/office/leads/${lead.id}`}>Add one on the lead</Link>, then send.
        </p>
      ) : (
        <form className="mt-3 space-y-3"
          action={async (form) => {
            setBusy(true);
            setError(null);
            if (!(await beforeSend())) {
              setBusy(false);
              return setError("The last changes didn't save. Fix that, then send.");
            }
            const outcome = await runMoneyAction(sendProposal, form);
            setBusy(false);
            if (outcome === "uncertain") setError("We couldn't confirm it was sent. Open the proposal record to check before trying again.");
          }}>
          <input type="hidden" name="proposalId" value={proposalId} />
          <label className={`flex min-h-11 items-center gap-2.5 rounded-row border border-border px-3 text-sm ${lead.email ? "" : "opacity-50"}`}>
            <input type="checkbox" name="byEmail" defaultChecked={Boolean(lead.email)} disabled={!lead.email} className="size-4" />
            <span className="min-w-0 truncate">Email {lead.email ?? "(none on file)"}</span>
          </label>
          <label className={`flex min-h-11 items-center gap-2.5 rounded-row border border-border px-3 text-sm ${lead.canText ? "" : "opacity-50"}`}>
            <input type="checkbox" name="byText" defaultChecked={lead.canText && !lead.email} disabled={!lead.canText} className="size-4" />
            <span className="min-w-0 truncate">Text {lead.phoneLabel ? `${lead.phoneLabel}${lead.canText ? "" : " (hasn't agreed to texts)"}` : "(none on file)"}</span>
          </label>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <button disabled={busy} className="btn w-full">{busy ? "Sending…" : "Send proposal"}</button>
          <p className="text-xs text-muted">Signing in person? Send it first so they get their copy, then use Sign in person on the next screen. Once sent it is locked; changes go in a new version.</p>
        </form>
      )}
    </div>
  );
}

function TemplateDialog({ defaultName, onSave, onClose }: { defaultName: string; onSave: (name: string) => Promise<string | null>; onClose: () => void }) {
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="fixed inset-0 z-[85] grid place-items-center bg-ink/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form role="dialog" aria-modal="true" aria-label="Save as template"
        className="w-full max-w-md space-y-4 rounded-card bg-surface p-6 shadow-2xl motion-safe:animate-[pop-in_.15s_ease-out]"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return setError("Name the template.");
          setBusy(true);
          setError(await onSave(name.trim()));
          setBusy(false);
        }}>
        <div>
          <h2 className="text-lg font-semibold">Save as template</h2>
          <p className="text-sm text-muted">Keeps this proposal&apos;s options, lines, descriptions and prices as a starting point for the next job like it.</p>
        </div>
        <label className="label"><span>Template name</span>
          <input value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} placeholder="Window capping and fascia" className="input" />
        </label>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
          <button disabled={busy} className="btn">{busy ? "Saving…" : "Save template"}</button>
        </div>
      </form>
    </div>
  );
}
