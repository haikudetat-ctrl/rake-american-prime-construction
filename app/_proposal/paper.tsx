import type { ReactNode } from "react";
import { BrandLogo } from "@/app/_components/brand";
import { formatCents } from "@/lib/money";
import { customTotal, richBlocks, type CustomSection } from "@/lib/proposals/custom";

// The sheets of a hand-built proposal, as the homeowner reads them. The same
// components draw the office preview and the public page, so what is sent is
// what was looked at. No hooks: these render on the server and in the builder.

/** A description with its paragraphs, bullets, numbered steps and bold. Never HTML from the text itself. */
export function RichText({ source, className = "" }: { source: string; className?: string }) {
  const blocks = richBlocks(source);
  if (blocks.length === 0) return null;
  const line = (spans: { text: string; bold: boolean }[]) =>
    spans.map((s, i) => (s.bold ? <strong key={i} className="font-semibold text-foreground">{s.text}</strong> : <span key={i}>{s.text}</span>));
  return (
    <div className={`space-y-2 text-[13px] leading-relaxed text-foreground/80 ${className}`}>
      {blocks.map((b, i) =>
        b.type === "p" ? (
          <p key={i} className="whitespace-pre-line">{line(b.spans)}</p>
        ) : b.type === "ul" ? (
          <ul key={i} className="list-disc space-y-0.5 pl-5 marker:text-muted">{b.items.map((item, j) => <li key={j}>{line(item)}</li>)}</ul>
        ) : (
          <div key={i} className="space-y-0.5">
            {b.items.map((item, j) => (
              <p key={j} className="flex gap-2 font-medium text-foreground"><span className="tabular-nums">{item.n}.</span><span>{line(item.spans)}</span></p>
            ))}
          </div>
        ),
      )}
    </div>
  );
}

/** One letter-shaped sheet. `id` lets the outline scroll to it. */
export function Sheet({ id, children, className = "" }: { id?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={`relative scroll-mt-24 overflow-hidden rounded-[6px] bg-white text-[#182623] shadow-[0_1px_2px_rgba(24,38,35,0.06),0_12px_32px_-12px_rgba(24,38,35,0.18)] ring-1 ring-black/5 [color-scheme:light] [--foreground:#182623] [--muted:#64706c] [--border:#dddfd9] ${className}`}>
      {children}
    </section>
  );
}

export function SheetFooter({ brand }: { brand: PaperBrand }) {
  return (
    <footer className="mt-10 flex items-end justify-between gap-4 border-t border-border pt-4 text-[11px] leading-relaxed text-muted">
      <p>
        {brand.rep && <>{brand.rep}<br /></>}
        {brand.name}
        {brand.phone && <><br />{brand.phone}</>}
        {brand.email && <><br />{brand.email}</>}
      </p>
      <BrandLogo plate={false} className="w-24 shrink-0" />
    </footer>
  );
}

export type PaperBrand = { name: string; phone: string | null; email: string | null; rep?: string | null; license?: string | null };

export function CoverSheet({ id, title, preparedOn, brand, customerName, cosigner, address, photo, children }: {
  id?: string;
  title: ReactNode;
  preparedOn: string;
  brand: PaperBrand;
  customerName: ReactNode;
  cosigner?: string | null;
  address: string | null;
  /** Image URL for the top of the cover, or null for the plain band. */
  photo: string | null;
  children?: ReactNode;
}) {
  return (
    <Sheet id={id}>
      {photo ? (
        // A background, so a house with no satellite photo shows the plain dark band instead of a broken image.
        <div role="img" aria-label={address ? `Satellite view of ${address}` : "The property"} style={{ backgroundImage: `url("${photo}")` }}
          className="aspect-[16/10] w-full bg-[#182623] bg-cover bg-center [print-color-adjust:exact]" />
      ) : (
        <div className="aspect-[16/6] w-full bg-[#182623]" />
      )}
      <div className="h-1.5 bg-accent" />
      <div className="grid gap-8 p-8 sm:grid-cols-2 sm:p-12">
        <div>
          <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">Date prepared</p>
          <p className="text-sm font-semibold">{preparedOn}</p>
          <h1 className="mt-3 text-[34px] leading-tight font-bold tracking-tight">{title}</h1>
        </div>
        <p className="text-[12px] leading-relaxed text-muted sm:text-right">
          {brand.rep && <>{brand.rep}<br /></>}
          <span className="font-semibold text-foreground">{brand.name}</span>
          {brand.phone && <><br />{brand.phone}</>}
          {brand.email && <><br />{brand.email}</>}
          {brand.license && <><br />License # NJ HIC {brand.license}</>}
        </p>
        <div className="self-end text-sm leading-relaxed">
          <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">Prepared for</p>
          <div className="font-semibold">{customerName}</div>
          {cosigner && <p className="font-semibold">{cosigner}</p>}
          {address && <p className="text-foreground/80">{address}</p>}
        </div>
        <BrandLogo plate={false} className="w-44 justify-self-start self-end sm:justify-self-end" />
      </div>
      {children}
    </Sheet>
  );
}

/** The lines of one section, read-only. The builder draws its own editable version of this. */
export function SectionLines({ section, showLinePrices }: { section: CustomSection; showLinePrices: boolean }) {
  return (
    <div className="divide-y divide-border">
      {section.items.map((item) =>
        item.kind === "heading" ? (
          <h3 key={item.id} className="pt-5 pb-2 text-[11px] font-bold tracking-widest text-accent uppercase">{item.name}</h3>
        ) : (
          <div key={item.id} className="py-4">
            <div className="flex items-baseline justify-between gap-4">
              <p className="text-sm font-semibold">{item.name}</p>
              {showLinePrices && (
                <p className="shrink-0 text-sm tabular-nums">
                  {item.qty !== 1 && <span className="mr-2 text-xs text-muted">{item.qty} {item.unit} × {formatCents(item.unitCents)}</span>}
                  {formatCents(item.totalCents)}
                </p>
              )}
            </div>
            {!showLinePrices && item.qty !== 1 && <p className="text-xs text-muted">{item.qty} {item.unit}</p>}
            <RichText source={item.description} className="mt-1.5" />
          </div>
        ),
      )}
    </div>
  );
}

export function SectionSheet({ id, section, showLinePrices, brand }: { id?: string; section: CustomSection; showLinePrices: boolean; brand: PaperBrand }) {
  return (
    <Sheet id={id} className="p-8 sm:p-12">
      <div className="mb-3 h-1 w-40 bg-accent" />
      <h2 className="text-xl font-bold tracking-tight">{section.name}</h2>
      {section.summary && <p className="mt-1 text-sm whitespace-pre-line text-foreground/80">{section.summary}</p>}
      <div className="mt-5 border-t border-border">
        <SectionLines section={section} showLinePrices={showLinePrices} />
      </div>
      {section.warranty && (
        <div className="mt-2 rounded-row bg-[#f5f4f0] p-4">
          <p className="text-[11px] font-bold tracking-widest text-muted uppercase">Warranty</p>
          <RichText source={section.warranty} className="mt-1" />
        </div>
      )}
      <p className="mt-6 flex items-baseline justify-between border-t-2 border-foreground pt-3 text-sm font-semibold">
        <span>Estimate subtotal</span>
        <span className="text-lg tabular-nums">{formatCents(section.priceCents)}</span>
      </p>
      <SheetFooter brand={brand} />
    </Sheet>
  );
}

/** The summary rows and total. With "one", the total is the homeowner's to choose, so none is shown. */
export function SummaryRows({ sections, choose, chosenId }: { sections: CustomSection[]; choose: "all" | "one"; chosenId?: string | null }) {
  const shown = chosenId ? sections.filter((s) => s.systemId === chosenId) : sections;
  const total = customTotal(shown, chosenId ? "all" : choose);
  return (
    <>
      <div className="divide-y divide-border rounded-row border border-border">
        {shown.map((s) => (
          <p key={s.systemId} className="flex items-baseline justify-between gap-4 px-4 py-3 text-sm">
            <span className="font-medium">{s.name}</span>
            <span className="font-semibold tabular-nums">{formatCents(s.priceCents)}</span>
          </p>
        ))}
      </div>
      {total !== null ? (
        <p className="mt-4 ml-auto flex max-w-64 items-baseline justify-between border-t-2 border-foreground pt-2 font-semibold">
          <span>Total</span><span className="text-xl tabular-nums">{formatCents(total)}</span>
        </p>
      ) : (
        <p className="mt-3 text-right text-xs text-muted">Choose one option when you sign. The total is that option&apos;s price.</p>
      )}
    </>
  );
}

export function AttachmentList({ attachments, hrefFor }: { attachments: { id: string; name: string; pages: number | null }[]; hrefFor: (id: string) => string }) {
  if (attachments.length === 0) return null;
  return (
    <Sheet className="p-8 sm:p-12">
      <div className="mb-3 h-1 w-20 bg-accent" />
      <h2 className="text-xl font-bold tracking-tight">Attached documents</h2>
      <p className="mt-1 text-sm text-muted">Part of this proposal. Open each one before you sign.</p>
      <ul className="mt-4 divide-y divide-border rounded-row border border-border">
        {attachments.map((a) => (
          <li key={a.id}>
            <a href={hrefFor(a.id)} target="_blank" rel="noreferrer" className="flex min-h-12 items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-[#f5f4f0]">
              <span className="font-medium underline">{a.name}</span>
              <span className="shrink-0 text-xs text-muted">{a.pages ? `${a.pages} page${a.pages === 1 ? "" : "s"} · ` : ""}PDF</span>
            </a>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
