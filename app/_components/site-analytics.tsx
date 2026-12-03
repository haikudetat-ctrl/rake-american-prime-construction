"use client";

import { useEffect } from "react";
import { track } from "@vercel/analytics";
import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";

/**
 * Page views for the public site and the request forms, so a visit can be
 * followed from landing page to "thanks". Staff screens and customer links
 * that carry a private token are never reported.
 */
const PRIVATE = /^\/(office|driver|crew|login|auth|api|p|f|r)(\/|$)/;

function beforeSend(event: BeforeSendEvent): BeforeSendEvent | null {
  try {
    return PRIVATE.test(new URL(event.url).pathname) ? null : event;
  } catch {
    return null;
  }
}

export function SiteAnalytics() {
  useEffect(() => {
    const url = new URL(window.location.href);
    const brand = url.searchParams.get("utm_campaign");
    const placement = url.searchParams.get("utm_content");
    if (
      !PRIVATE.test(url.pathname) &&
      url.searchParams.get("utm_source") === "qr" &&
      (brand === "dropwise" || brand === "authority") &&
      placement && ["business-card", "hanger", "sign", "dumpster", "truck"].includes(placement)
    ) {
      // One arrival per browser tab and QR campaign; never send customer fields.
      const key = `qr:${brand}:${placement}`;
      try {
        if (sessionStorage.getItem(key)) return;
        track("qr_visit", { brand, placement });
        sessionStorage.setItem(key, "1");
      } catch {
        // Storage restrictions must never interrupt the public page.
      }
    }
  }, []);
  return <Analytics beforeSend={beforeSend} />;
}
