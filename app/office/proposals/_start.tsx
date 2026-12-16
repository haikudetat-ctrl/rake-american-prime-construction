"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { startCustomProposal } from "./actions";
import { Ico } from "./_icons";

export type StartLead = { id: string; name: string; address: string | null; measurementId: string | null };
export type StartTemplate = { id: string; name: string; lines: number; totalLabel: string };

type Step = "job" | "new-job" | "measurements" | "template";

/**
 * "New proposal" in three short steps: whose job it is, whether it is priced
 * from roof measurements or written by hand, and whether to start from a
 * template. Ends in the builder (or the roofing estimate, for measurements).
 */
export function StartFlow({ leads, templates, leadId, closeHref }: { leads: StartLead[]; templates: StartTemplate[]; leadId: string | null; closeHref: string }) {
  const preset = leads.find((l) => l.id === leadId) ?? null;
  const [step, setStep] = useState<Step>(preset ? "measurements" : "job");
  const [query, setQuery] = useState("");
  const [lead, setLead] = useState<StartLead | null>(preset);
  const [fresh, setFresh] = useState({ name: "", address: "", phone: "", email: "" });
  const [templateQuery, setTemplateQuery] = useState("");
  const [templateId, setTemplateId] = useState("");

  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (q ? leads.filter((l) => `${l.name} ${l.address ?? ""}`.toLowerCase().includes(q)) : leads).slice(0, 7);
  }, [leads, query]);
  const shownTemplates = useMemo(() => {
    const q = templateQuery.trim().toLowerCase();
    return q ? templates.filter((t) => t.name.toLowerCase().includes(q)) : templates;
  }, [templates, templateQuery]);
  const isNew = lead === null;
  const freshOk = fresh.name.trim().length >= 2 && (fresh.phone.trim() !== "" || fresh.email.trim() !== "");

  const title = { job: "Select a job", "new-job": "New job", measurements: "Measurements", template: "Choose a template" }[step];
  const sub = {
    job: "Search your leads by name or address, or start a new job.",
    "new-job": "Who is this proposal for? A phone number or an email is enough to start.",
    measurements: "Price a roof from its measurements, or write this proposal by hand.",
    template: "Pick one of your proposal templates to get started, or begin with a blank page.",
  }[step];

  return (
    <div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-ink/55 p-4 backdrop-blur-[2px]">
      <form action={startCustomProposal} role="dialog" aria-modal="true" aria-label={title}
        className="relative w-full max-w-lg overflow-hidden rounded-card bg-surface shadow-2xl motion-safe:animate-[pop-in_.16s_ease-out]">
        {lead && <input type="hidden" name="leadId" value={lead.id} />}
        {lead?.measurementId && <input type="hidden" name="measurementId" value={lead.measurementId} />}
        {isNew && (["name", "address", "phone", "email"] as const).map((k) => <input key={k} type="hidden" name={k} value={fresh[k]} />)}

        <header className="flex items-start justify-between gap-3 px-6 pt-5">
          <div>
            <p className="eyebrow">New proposal · step {step === "template" ? 3 : step === "measurements" ? 2 : 1} of 3</p>
            <h2 className="mt-0.5 text-xl font-bold tracking-tight">{title}</h2>
            <p className="mt-1 text-sm text-muted">{sub}</p>
          </div>
          <Link href={closeHref} aria-label="Close" className="grid size-10 shrink-0 place-items-center rounded-full text-muted hover:bg-sunken"><Ico name="x" size={18} /></Link>
        </header>
        <div className="mx-6 mt-4 flex gap-1.5" aria-hidden="true">
          {[1, 2, 3].map((n) => <span key={n} className={`h-1 flex-1 rounded-full ${n <= (step === "template" ? 3 : step === "measurements" ? 2 : 1) ? "bg-accent" : "bg-sunken"}`} />)}
        </div>

        {step === "job" && (
          <div className="space-y-3 px-6 py-5">
            <label className="relative block">
              <span className="sr-only">Search for a job</span>
              <Ico name="search" className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted" />
              <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or address" className="input pl-10" />
            </label>
            <ul className="max-h-72 divide-y divide-border/70 overflow-auto rounded-row border border-border">
              {found.map((l) => (
                <li key={l.id}>
                  <button type="button" onClick={() => { setLead(l); setStep("measurements"); }} className="flex min-h-14 w-full items-center justify-between gap-3 px-3.5 py-2 text-left hover:bg-sunken">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{l.address ?? l.name}</span>
                      <span className="block truncate text-xs text-muted">{l.address ? l.name : "No address yet"}</span>
                    </span>
                    {l.measurementId && <span className="pill shrink-0 text-muted"><Ico name="ruler" size={12} className="mr-1" /> measured</span>}
                  </button>
                </li>
              ))}
              {found.length === 0 && <li className="px-3.5 py-4 text-sm text-muted">No results found.</li>}
            </ul>
            <button type="button" onClick={() => { setLead(null); setFresh((f) => ({ ...f, address: /\d/.test(query) ? query : f.address, name: /\d/.test(query) ? f.name : query })); setStep("new-job"); }}
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
              <Ico name="plus" /> Create new job{query.trim() ? `: ${query.trim()}` : ""}
            </button>
          </div>
        )}

        {step === "new-job" && (
          <div className="space-y-3 px-6 py-5">
            <label className="label"><span>Job address</span>
              <input autoFocus value={fresh.address} maxLength={300} onChange={(e) => setFresh({ ...fresh, address: e.target.value })} placeholder="1801 Chambers Street, Hamilton Township, NJ" className="input" />
            </label>
            <label className="label"><span>Customer name</span>
              <input value={fresh.name} maxLength={120} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} className="input" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="label"><span>Phone</span>
                <input value={fresh.phone} inputMode="tel" onChange={(e) => setFresh({ ...fresh, phone: e.target.value })} className="input" />
              </label>
              <label className="label"><span>Email</span>
                <input value={fresh.email} type="email" onChange={(e) => setFresh({ ...fresh, email: e.target.value })} className="input" />
              </label>
            </div>
            <Footer back={() => setStep("job")} backLabel="Back to search">
              <button type="button" disabled={!freshOk} onClick={() => setStep("measurements")} className="btn">Continue</button>
            </Footer>
          </div>
        )}

        {step === "measurements" && (
          <div className="px-6 py-5">
            <p className="mb-3 truncate rounded-row bg-sunken px-3.5 py-2.5 text-sm">
              <span className="font-semibold">{lead ? lead.address ?? lead.name : fresh.address || fresh.name}</span>
              <span className="text-muted"> · {lead ? (lead.address ? lead.name : "no address yet") : fresh.name}</span>
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <button type="button" onClick={() => setStep("template")} className="group flex flex-col gap-2 rounded-card border-2 border-border p-4 text-left hover:border-accent hover:bg-accent/5">
                <span className="grid size-10 place-items-center rounded-full bg-accent/10 text-accent"><Ico name="pencil" size={18} /></span>
                <span className="text-sm font-semibold">Create without measurements</span>
                <span className="text-xs text-muted">Windows, capping, siding, repairs, power washing. You write the lines and set the prices.</span>
              </button>
              <button name="next" value="measure" className="group flex flex-col gap-2 rounded-card border-2 border-border p-4 text-left hover:border-accent hover:bg-accent/5">
                <span className="grid size-10 place-items-center rounded-full bg-sunken text-foreground"><Ico name="ruler" size={18} /></span>
                <span className="text-sm font-semibold">{lead?.measurementId ? "Use measurements" : "Go to measurements"}</span>
                <span className="text-xs text-muted">{lead?.measurementId ? "A roof replacement, priced by the square from your price list." : "Read a Roofr report or enter the roof by hand first, then price it by the square."}</span>
              </button>
            </div>
            <Footer back={() => setStep(lead ? "job" : "new-job")} backLabel={lead ? "Change job" : "Back"} />
          </div>
        )}

        {step === "template" && (
          <div className="space-y-3 px-6 py-5">
            {templates.length > 0 ? (
              <>
                <label className="relative block">
                  <span className="sr-only">Search templates</span>
                  <Ico name="search" className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted" />
                  <input value={templateQuery} onChange={(e) => setTemplateQuery(e.target.value)} placeholder="Search templates" className="input pl-10" />
                </label>
                <ul className="max-h-64 space-y-2 overflow-auto">
                  {shownTemplates.map((t) => (
                    <li key={t.id}>
                      <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-row border border-border px-3.5 py-2 has-[:checked]:border-2 has-[:checked]:border-accent has-[:checked]:bg-accent/5 hover:bg-sunken">
                        <input type="radio" name="templateChoice" checked={templateId === t.id} onChange={() => setTemplateId(t.id)} className="size-4" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{t.name}</span>
                          <span className="block text-xs text-muted">{t.lines} line{t.lines === 1 ? "" : "s"} · {t.totalLabel}</span>
                        </span>
                        <Ico name="layout" className="shrink-0 text-muted" />
                      </label>
                    </li>
                  ))}
                  {shownTemplates.length === 0 && <li className="py-3 text-sm text-muted">No template by that name.</li>}
                </ul>
              </>
            ) : (
              <p className="rounded-row bg-sunken p-4 text-sm text-muted">
                No templates yet. Build a proposal once, then choose <span className="font-semibold text-foreground">Save as template</span> from its menu and it shows up here.
              </p>
            )}
            <Footer back={() => setStep("measurements")} backLabel="Back">
              <Create secondary>Create without template</Create>
              {templates.length > 0 && <Create disabled={!templateId} templateId={templateId}>Use this template</Create>}
            </Footer>
          </div>
        )}
        <Creating />
      </form>
    </div>
  );
}

function Footer({ back, backLabel, children }: { back: () => void; backLabel: string; children?: React.ReactNode }) {
  return (
    <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
      <button type="button" onClick={back} className="min-h-11 rounded-button px-2 text-sm font-semibold text-accent hover:bg-accent/10">{backLabel}</button>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** A submit button. The template rides on the button itself, so "without template" posts none. */
function Create({ children, disabled = false, secondary = false, templateId }: { children: React.ReactNode; disabled?: boolean; secondary?: boolean; templateId?: string }) {
  const { pending } = useFormStatus();
  return (
    <button name={templateId ? "templateId" : undefined} value={templateId} disabled={disabled || pending} className={secondary ? "btn-secondary min-h-13" : "btn"}>{children}</button>
  );
}

/** Covers the dialog while the draft is made, like the wait before a blank proposal opens. */
function Creating() {
  const { pending } = useFormStatus();
  if (!pending) return null;
  return (
    <div role="status" className="absolute inset-0 grid place-items-center bg-surface/90">
      <div className="flex flex-col items-center gap-3">
        <span className="size-10 animate-spin rounded-full border-[3px] border-sunken border-t-accent" />
        <p className="text-sm font-semibold">Creating your proposal…</p>
      </div>
    </div>
  );
}
