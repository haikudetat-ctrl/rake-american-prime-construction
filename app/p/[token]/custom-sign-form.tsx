"use client";

import { useEffect, useImperativeHandle, useRef, useState, useTransition } from "react";
import { formatCents } from "@/lib/money";
import { ESIGN_CONSENT } from "@/lib/proposals/content";

type Section = { systemId: string; name: string; priceCents: number };

type Pad = { png: () => string };

/** A box to draw a signature in. `onInk` reports whether anything has been drawn; the ref hands back the drawing. */
function SignaturePad({ label, ref, onInk }: { label: string; ref: React.Ref<Pad>; onInk: (has: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  useImperativeHandle(ref, () => ({ png: () => canvas.current!.toDataURL("image/png") }), []);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#1c1c1a";
  }, []);
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">{label}</span>
        <button type="button" className="min-h-8 px-1 text-xs underline"
          onClick={() => { const c = canvas.current!; c.getContext("2d")!.clearRect(0, 0, c.width, c.height); onInk(false); }}>Clear</button>
      </div>
      <canvas ref={canvas} aria-label={label} className="h-36 w-full touch-none rounded-md border border-border bg-white"
        onPointerDown={(e) => {
          drawing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          const ctx = e.currentTarget.getContext("2d")!;
          const p = point(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext("2d")!;
          const p = point(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          onInk(true);
        }}
        onPointerUp={() => (drawing.current = false)} />
    </div>
  );
}

/**
 * Signing a hand-built proposal: pick the option when there is a choice, leave
 * a note if you like, type your name and sign. With a co-signer, both people
 * sign here before it goes through.
 */
export function CustomSignForm({ sections, choose, cosigner, contentHash, action }: {
  sections: Section[];
  choose: "all" | "one";
  cosigner: string | null;
  contentHash: string;
  action: (form: FormData) => Promise<void>;
}) {
  const picking = choose === "one" && sections.length > 1;
  const [choice, setChoice] = useState(picking ? "" : sections[0]?.systemId ?? "");
  const [ink, setInk] = useState(false);
  const [coInk, setCoInk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const pad = useRef<Pad>(null);
  const coPad = useRef<Pad>(null);

  const total = picking ? sections.find((s) => s.systemId === choice)?.priceCents ?? null : sections.reduce((sum, s) => sum + s.priceCents, 0);

  return (
    <form className="card space-y-5"
      action={(form) =>
        start(async () => {
          setError(null);
          if (picking && !choice) return setError("Choose an option.");
          if (!ink) return setError("Draw your signature in the box.");
          if (cosigner && !coInk) return setError(`${cosigner} needs to sign too.`);
          form.set("sectionId", choice);
          form.set("signature", pad.current!.png());
          if (cosigner) form.set("cosignature", coPad.current!.png());
          await action(form);
        })
      }>
      <input type="hidden" name="contentHash" value={contentHash} />
      <h2 className="text-lg font-semibold">Accept and sign</h2>

      {picking && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Your option</legend>
          {sections.map((s) => (
            <label key={s.systemId} className="flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-surface p-3 has-[:checked]:border-2 has-[:checked]:border-brand">
              <span className="flex items-center gap-2">
                <input type="radio" name="choice" value={s.systemId} checked={choice === s.systemId} onChange={() => setChoice(s.systemId)} />
                <span>{s.name}</span>
              </span>
              <span className="text-xl font-bold tabular-nums">{formatCents(s.priceCents)}</span>
            </label>
          ))}
        </fieldset>
      )}

      <p className="flex justify-between border-t border-border pt-3 text-lg font-semibold">
        <span>Total</span><span className="tabular-nums">{total === null ? "—" : formatCents(total)}</span>
      </p>

      <label className="label">
        <span>Notes for us (optional)</span>
        <textarea name="customerNotes" maxLength={2000} rows={3} placeholder="Gate code, colors, the best time to start…" className="input" />
      </label>

      <div className="space-y-3">
        <label className="label">
          <span>Your full name</span>
          <input name="signerName" required minLength={2} autoComplete="name" className="input" />
        </label>
        <SignaturePad label="Sign here" ref={pad} onInk={setInk} />
      </div>

      {cosigner && (
        <div className="space-y-3 border-t border-border pt-4">
          <p className="text-sm text-muted">This proposal also needs {cosigner}&apos;s signature.</p>
          <label className="label">
            <span>Co-signer&apos;s full name</span>
            <input name="cosignerName" required minLength={2} defaultValue={cosigner} className="input" />
          </label>
          <SignaturePad label={`${cosigner} signs here`} ref={coPad} onInk={setCoInk} />
        </div>
      )}

      <label className="flex items-start gap-2 text-xs text-muted">
        <input type="checkbox" name="esign" required className="mt-0.5 size-4 shrink-0" />
        <span>{cosigner ? `${ESIGN_CONSENT} Each person signing agrees to this.` : ESIGN_CONSENT}</span>
      </label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button disabled={pending} className="btn w-full py-3 text-lg">{pending ? "Signing…" : "Sign and accept"}</button>
    </form>
  );
}
