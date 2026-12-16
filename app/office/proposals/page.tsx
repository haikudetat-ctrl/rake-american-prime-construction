import type { Metadata } from "next";
import Link from "next/link";
import { Notice } from "@/app/office/_notice";
import { archiveTemplate } from "@/app/office/proposals/actions";
import { StartFlow, type StartLead, type StartTemplate } from "@/app/office/proposals/_start";
import { requireStaff } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { searchTerm } from "@/lib/office/search";
import type { CustomSection } from "@/lib/proposals/custom";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Proposals" };

type Row = {
  id: string; number: number; kind: "roofing" | "custom"; title: string | null; status: "draft" | "sent" | "signed" | "void";
  options: { name: string; priceCents: number; overrideCents?: number }[]; doc: { choose?: string } | null;
  updated_at: string; viewed_at: string | null;
  leads: { id: string; name: string; address: string | null } | { id: string; name: string; address: string | null }[] | null;
};

const STATUS: Record<Row["status"], { label: string; className: string }> = {
  draft: { label: "Draft", className: "border-warn/40 bg-warn-soft text-warn" },
  sent: { label: "Sent", className: "border-border bg-sunken text-foreground" },
  signed: { label: "Won", className: "border-ok/40 bg-ok-soft text-ok" },
  void: { label: "Replaced", className: "border-border text-muted" },
};

/** What a proposal comes to: one number when every option counts, a range when the homeowner picks. */
function amount(p: Row): string {
  const prices = p.options.map((o) => o.overrideCents ?? o.priceCents);
  if (prices.length === 0) return formatCents(0);
  if (p.kind === "custom" && p.doc?.choose !== "one") return formatCents(prices.reduce((a, b) => a + b, 0));
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return low === high ? formatCents(low) : `${formatCents(low)} to ${formatCents(high)}`;
}

export default async function ProposalsPage({ searchParams }: PageProps<"/office/proposals">) {
  await requireStaff();
  const params = await searchParams;
  const q = searchTerm(params.q);
  const tab = params.tab === "templates" ? "templates" : "proposals";
  const starting = params.new === "1";
  const supabase = await createSupabaseServerClient();

  let list = supabase
    .from("proposals")
    .select("id, number, kind, title, status, options, doc, updated_at, viewed_at, leads!inner(id, name, address)")
    .order("updated_at", { ascending: false })
    .limit(60);
  if (q) list = list.or(`name.ilike.%${q}%,address.ilike.%${q}%`, { referencedTable: "leads" });
  const [{ data: rows }, { data: templateRows }, { data: leadRows }] = await Promise.all([
    list,
    supabase.from("proposal_templates").select("id, name, sections, created_at").is("archived_at", null).order("created_at", { ascending: false }),
    starting
      ? supabase.from("leads").select("id, name, address, measurements(id, created_at)").order("created_at", { ascending: false }).limit(300)
      : Promise.resolve({ data: [] as never[] }),
  ]);
  const proposals = (rows ?? []) as unknown as Row[];
  const templates: (StartTemplate & { createdAt: string })[] = (templateRows ?? []).map((t) => {
    const sections = (t.sections ?? []) as CustomSection[];
    return {
      id: t.id, name: t.name, createdAt: t.created_at,
      lines: sections.reduce((n, s) => n + s.items.filter((i) => i.kind === "item").length, 0),
      totalLabel: formatCents(sections.reduce((n, s) => n + s.priceCents, 0)),
    };
  });
  const leads: StartLead[] = (leadRows ?? []).map((l: { id: string; name: string; address: string | null; measurements: { id: string; created_at: string }[] | null }) => ({
    id: l.id, name: l.name, address: l.address,
    measurementId: (l.measurements ?? []).slice().sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.id ?? null,
  }));

  return (
    <>
      <Notice searchParams={params} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Roofing and exteriors</p>
          <h1 className="page-title">Proposals</h1>
        </div>
        <Link className="btn" href="/office/proposals?new=1">+ Proposal</Link>
      </div>

      <div className="flex gap-1 border-b border-border text-sm font-semibold">
        {([["proposals", "Proposals"], ["templates", `Templates${templates.length ? ` (${templates.length})` : ""}`]] as const).map(([id, label]) => (
          <Link key={id} href={id === "proposals" ? "/office/proposals" : "/office/proposals?tab=templates"} aria-current={tab === id ? "page" : undefined}
            className={`-mb-px min-h-11 border-b-2 px-3 py-2.5 ${tab === id ? "border-accent text-accent" : "border-transparent text-muted hover:text-foreground"}`}>{label}</Link>
        ))}
      </div>

      {tab === "proposals" ? (
        <>
          <form className="flex max-w-md gap-2" action="/office/proposals">
            <input name="q" defaultValue={q} placeholder="Search for a customer or address…" aria-label="Search proposals" className="input" />
            <button className="btn-secondary">Search</button>
          </form>
          <ul className="space-y-2.5">
            {proposals.map((p) => {
              const lead = Array.isArray(p.leads) ? p.leads[0] : p.leads;
              const href = p.kind === "custom" && p.status === "draft" ? `/office/proposals/${p.id}/edit` : `/office/proposals/${p.id}`;
              const names = p.options.map((o) => o.name).filter(Boolean);
              return (
                <li key={p.id}>
                  <Link href={href} className="flex min-h-18 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-card border border-border/60 bg-surface px-4 py-3 hover:border-accent/50 hover:shadow-sm">
                    <span className="min-w-0 flex-1 basis-64">
                      <span className="block truncate font-semibold">{lead?.address ?? lead?.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {lead?.name} · #{p.number} · {p.title ?? names.slice(0, 2).join(", ")}{!p.title && names.length > 2 ? ` +${names.length - 2} more` : ""}
                      </span>
                      <span className="block text-xs text-muted">
                        {p.status === "sent" && p.viewed_at ? `Viewed ${formatDateTime(p.viewed_at)}` : `Updated ${formatDateTime(p.updated_at)}`}
                      </span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="font-semibold tabular-nums">{amount(p)}</span>
                      <span className={`pill ${STATUS[p.status].className}`}>{p.status === "sent" && p.viewed_at ? "Viewed" : STATUS[p.status].label}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
            {proposals.length === 0 && (
              <li className="card text-sm text-muted">{q ? `Nothing matches "${q}".` : "No proposals yet. Start one with + Proposal."}</li>
            )}
          </ul>
        </>
      ) : (
        <ul className="space-y-2.5">
          {templates.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border/60 bg-surface px-4 py-3">
              <span>
                <span className="block font-semibold">{t.name}</span>
                <span className="block text-xs text-muted">{t.lines} line{t.lines === 1 ? "" : "s"} · {t.totalLabel} · saved {formatDateTime(t.createdAt)}</span>
              </span>
              <form action={archiveTemplate}>
                <input type="hidden" name="templateId" value={t.id} />
                <button className="btn-secondary">Remove</button>
              </form>
            </li>
          ))}
          {templates.length === 0 && (
            <li className="card text-sm text-muted">No templates yet. Open a proposal you built and choose Save as template from its menu.</li>
          )}
        </ul>
      )}

      {starting && (
        <StartFlow leads={leads} templates={templates} leadId={typeof params.lead === "string" ? params.lead : null}
          closeHref={typeof params.lead === "string" ? `/office/leads/${params.lead}` : "/office/proposals"} />
      )}
    </>
  );
}
