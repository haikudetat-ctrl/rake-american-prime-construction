"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { pollDelay, type PulseScope } from "@/lib/phone/pulse";

/**
 * Keeps an open inbox screen current. Asks the server for the inbox pulse
 * every few seconds and, only when it differs from the one this page was
 * rendered with, reloads the page's data in place (typed text, scroll
 * position and focus are untouched).
 *
 * It waits while the tab is hidden, checks at once when the tab comes back,
 * and slows down when nothing is changing. Renders nothing.
 */
export function LiveRefresh({ pulse, scope, phone = null }: { pulse: string | null; scope: PulseScope; phone?: string | null }) {
  const router = useRouter();

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let quietSince = Date.now();
    // After asking for a reload, hold off until the new render arrives (this
    // effect then restarts with its pulse) or the reload has clearly been lost.
    let reloadAskedAt = 0;
    const controller = new AbortController();

    const plan = (delay: number) => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(check, delay);
    };

    async function check() {
      if (stopped || document.visibilityState !== "visible") return;
      if (reloadAskedAt && Date.now() - reloadAskedAt < 15_000) return plan(pollDelay(scope, 0));
      try {
        const response = await fetch("/api/inbox/pulse", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ phone }),
          cache: "no-store",
          signal: controller.signal,
        });
        // Signed out in another tab: stop asking. Their next tap goes to sign-in.
        if (response.status === 401) {
          stopped = true;
          return;
        }
        if (response.ok) {
          const now: unknown = (await response.json()).pulse;
          if (typeof now === "string" && now !== pulse) {
            reloadAskedAt = Date.now();
            router.refresh();
          }
        }
      } catch {
        // Offline, or leaving the page. The next check tries again.
      }
      plan(pollDelay(scope, Date.now() - quietSince));
    }

    // Coming back to the tab (or back online) is the moment a stale screen gets noticed.
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      quietSince = Date.now();
      plan(300);
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    plan(pollDelay(scope, 0));

    return () => {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
    };
  }, [pulse, scope, phone, router]);

  return null;
}
