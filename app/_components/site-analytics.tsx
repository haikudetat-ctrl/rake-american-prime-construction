"use client";

import { track } from "@vercel/analytics";
import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";

/**
 * Page views for the public site and the request forms, so a visit can be
 * followed from landing page to "thanks". Staff screens and customer links
 * that carry a private token are never reported.
 */
const PRIVATE = /^\/(office|driver|crew|login|auth|api|p|f|r)(\/|$)/;

export function beforeSend(event: BeforeSendEvent): BeforeSendEvent | null {
  try {
    const url = new URL(event.url);
    if (PRIVATE.test(url.pathname)) return null;
    // The SDK is initialized when it calls beforeSend. A mount effect can run
    // before the Next Analytics Suspense boundary resolves and silently lose track().
    if (event.type === "pageview") recordQrVisit(url);
    return event;
  } catch {
    return null;
  }
}

function recordQrVisit(url: URL) {
  const brand = url.searchParams.get("utm_campaign");
  const placement = url.searchParams.get("utm_content");
  if (
    url.searchParams.get("utm_source") !== "qr" ||
    (brand !== "dropwise" && brand !== "authority") ||
    !placement || !["business-card", "hanger", "sign", "dumpster", "truck"].includes(placement)
  ) return;

  const key = `qr:${brand}:${placement}`;
  try {
    if (sessionStorage.getItem(key)) return;
    // Set before tracking so callback re-entry cannot record the same visit twice.
    sessionStorage.setItem(key, "1");
    track("qr_visit", { brand, placement });
  } catch {
    // Storage restrictions must never interrupt the public page.
  }
}

export function SiteAnalytics() {
  return <Analytics beforeSend={beforeSend} />;
}
