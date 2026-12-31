"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * The outer box of one conversation: as tall as the window below wherever the
 * office shell puts it, so the history scrolls inside it and the reply box
 * stays in reach.
 *
 * The heights are the window less what is above and below the frame. Below is
 * the shell's own spacing, which CSS knows: on phones the tab bar with a 12px
 * gap above it, from lg up the 2rem under the page. The negative bottom margin
 * gives back the part of the shell's phone padding the frame already accounts
 * for, so the page itself doesn't scroll. A short window gets a minimum height
 * and scrolls instead.
 *
 * Above is normally just the shell's top padding (the fallbacks in the
 * formulas), but the shell also shows a banner there while prices are
 * unconfirmed, and CSS cannot know that or how many lines it wraps to. So
 * where the frame starts is measured. Without that the frame ran past the
 * bottom by the banner's height, and on a phone Send sat under the tab bar.
 */
export function WindowFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    let queued = 0;
    const measure = () => {
      // From the top of the page, not of the window, so it holds while scrolled.
      const top = `${Math.round(el.getBoundingClientRect().top + window.scrollY)}px`;
      if (el.style.getPropertyValue("--frame-top") !== top) el.style.setProperty("--frame-top", top);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // The page's own box changes whenever something above the frame appears, goes or
    // re-wraps. Measured a frame later: writing a size from inside the observer's own
    // callback is what browsers report as a "ResizeObserver loop".
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(queued);
      queued = requestAnimationFrame(measure);
    });
    observer.observe(document.body);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(queued);
    };
  }, []);

  return (
    <div
      ref={frame}
      className="-mb-5 flex h-[calc(100dvh-var(--frame-top,1.25rem)-4.75rem-env(safe-area-inset-bottom))] min-h-[30rem] flex-col gap-4 lg:mb-0 lg:h-[calc(100dvh-var(--frame-top,2rem)-2rem)]"
    >
      {children}
    </div>
  );
}
