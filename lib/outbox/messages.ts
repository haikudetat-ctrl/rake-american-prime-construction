import type { QuickInvoiceView } from "@/lib/billing/quick-invoice";
import type { StatementView } from "@/lib/billing/statement";
import type { SubInvoiceView } from "@/lib/subcontract/invoice";
import type { SubStatementView } from "@/lib/subcontract/statement";
import { periodText } from "@/lib/subcontract/view";
import { formatDate } from "@/lib/dates";
import type { Locale } from "@/lib/i18n";
import { formatCents } from "@/lib/money";
import { formatPhone } from "@/lib/phone";

// Message wording lives here, as pure functions, so it can be read and
// tested in one place. The outbox payload carries only ids and the few facts
// known when the message was queued.

export type Brand = { name: string; phone: string | null };

export function requestReceivedSms(
  p: { name: string; date: string; address: string; locale?: Locale },
  appUrl: string,
): string {
  const link = `${appUrl}/office/requests`;
  return p.locale === "es"
    ? `Nueva solicitud de contenedor: ${p.name}, ${formatDate(p.date, "es-US")}, ${p.address}. Aprobar: ${link}`
    : `New dumpster request: ${p.name}, ${formatDate(p.date)}, ${p.address}. Approve: ${link}`;
}

const NEED_TEXT: Record<string, { en: string; es: string }> = {
  replacement: { en: "replacement", es: "reemplazo" },
  repair: { en: "repair", es: "reparación" },
  inspection: { en: "inspection", es: "inspección" },
  gutters: { en: "gutters", es: "canaletas" },
  storm: { en: "storm damage", es: "daño por tormenta" },
  other: { en: "roofing", es: "techo" },
};

export function leadReceivedSms(
  p: { leadId: string; name: string; need: string; address: string | null; locale?: Locale },
  appUrl: string,
): string {
  const link = `${appUrl}/office/leads/${p.leadId}`;
  const need = NEED_TEXT[p.need] ?? NEED_TEXT.other;
  const where = p.address ? `, ${p.address}` : "";
  return p.locale === "es"
    ? `Nuevo cliente de techo: ${p.name} (${need.es})${where}. Ver: ${link}`
    : `New roofing lead: ${p.name} (${need.en})${where}. Open: ${link}`;
}

export function textReceivedSms(
  p: { from: string; name: string | null; body: string; locale?: Locale },
  appUrl: string,
): string {
  const who = p.name ? `${p.name} (${formatPhone(p.from)})` : formatPhone(p.from);
  const link = `${appUrl}/office/inbox/${encodeURIComponent(p.from)}`;
  const body = p.body.length > 100 ? `${p.body.slice(0, 100)}…` : p.body;
  return p.locale === "es"
    ? `Texto de ${who}: "${body}" Responder: ${link}`
    : `Text from ${who}: "${body}" Reply: ${link}`;
}

export function voicemailReceivedSms(
  p: { from: string; name: string | null; seconds: number; leadId: string | null; locale?: Locale },
  appUrl: string,
): string {
  const who = p.name ? `${p.name} (${formatPhone(p.from)})` : formatPhone(p.from);
  const link = p.leadId ? `${appUrl}/office/leads/${p.leadId}` : `${appUrl}/office/inbox?tab=calls`;
  return p.locale === "es"
    ? `Buzón de voz de ${who}, ${p.seconds} s. Escuchar: ${link}`
    : `Voicemail from ${who}, ${p.seconds}s. Listen: ${link}`;
}

/** `custom` marks a proposal built by hand, which may not be a roof at all. */
export function proposalLinkSms(p: { name: string; link: string; custom?: boolean }, brand: Brand): string {
  const first = p.name.split(/\s+/)[0];
  return p.custom
    ? `${brand.name}: hi ${first}, your proposal is ready. Review it and sign here: ${p.link} Reply STOP to opt out.`
    : `${brand.name}: hi ${first}, your roofing proposal is ready. Review the options and sign here: ${p.link} Reply STOP to opt out.`;
}

export function proposalLinkEmail(p: { name: string; link: string; number: number; custom?: boolean }, brand: Brand): { subject: string; text: string } {
  return {
    subject: `Your ${p.custom ? "" : "roofing "}proposal #${p.number} from ${brand.name}`,
    text: [
      `Hi ${p.name.split(/\s+/)[0]},`,
      "",
      p.custom
        ? "Thanks for having us out. Your proposal is ready: it shows the work we talked about, what's included and the price."
        : "Thanks for having us out. Your proposal is ready: it shows the options we talked about, with prices and warranties.",
      p.custom ? "You can review it and sign right on your phone:" : "You can pick an option and sign right on your phone:",
      "",
      p.link,
      "",
      "Questions? Just reply to this email" + (brand.phone ? ` or call ${formatPhone(brand.phone)}.` : "."),
      "",
      brand.name,
    ].join("\n"),
  };
}

export function proposalSignedEmail(p: { name: string; number: number; option: string; totalCents: number; custom?: boolean }, brand: Brand): { subject: string; text: string } {
  return {
    subject: `Signed: ${p.custom ? "" : "roofing "}agreement #${p.number} with ${brand.name}`,
    text: [
      `Hi ${p.name.split(/\s+/)[0]},`,
      "",
      `Thank you! You signed for ${p.option}, total ${formatCents(p.totalCents)}. Your signed copy is attached.`,
      "We'll be in touch to schedule the work.",
      "",
      brand.name,
      brand.phone ? formatPhone(brand.phone) : "",
    ].join("\n").trimEnd(),
  };
}

export function proposalSignedSms(p: { name: string; option: string; totalCents: number; leadId: string; locale?: Locale }, appUrl: string): string {
  const link = `${appUrl}/office/leads/${p.leadId}`;
  return p.locale === "es"
    ? `¡Firmado! ${p.name}: ${p.option}, ${formatCents(p.totalCents)}. ${link}`
    : `Signed! ${p.name}: ${p.option}, ${formatCents(p.totalCents)}. ${link}`;
}

const firstName = (name: string) => name.split(/\s+/)[0];

export function aftercareWarrantySms(p: { name: string; system: string; link: string | null }, brand: Brand): string {
  const docs = p.link ? ` Your warranty and signed agreement: ${p.link}` : "";
  return `${brand.name}: thank you, ${firstName(p.name)}! Your new ${p.system} roof is done.${docs} Reply STOP to opt out.`;
}

export function aftercareWarrantyEmail(p: { name: string; system: string; warranty: string }, brand: Brand): { subject: string; text: string } {
  return {
    subject: `Your new roof: warranty and signed agreement from ${brand.name}`,
    text: [
      `Hi ${firstName(p.name)},`,
      "",
      `Thank you for choosing ${brand.name}. Your new ${p.system} roof is done.`,
      "",
      p.warranty ? `Warranty:\n${p.warranty}` : "",
      "",
      "Your signed agreement is attached. Keep it with your house records.",
      "Questions about the roof, now or years from now? Reply to this email" + (brand.phone ? ` or call ${formatPhone(brand.phone)}.` : "."),
      "",
      brand.name,
    ].filter((line, i, all) => !(line === "" && all[i - 1] === "")).join("\n").trimEnd(),
  };
}

export function feedbackRequestSms(p: { name: string; link: string }, brand: Brand): string {
  return `${brand.name}: hi ${firstName(p.name)}, how did we do on your roof? One tap to tell us: ${p.link}`;
}

export function feedbackRequestEmail(p: { name: string; link: string }, brand: Brand): { subject: string; text: string } {
  return {
    subject: `How did we do on your roof? From ${brand.name}`,
    text: [
      `Hi ${firstName(p.name)},`,
      "",
      `Thank you again for choosing ${brand.name}. How did we do on your roof? One tap tells us:`,
      p.link,
      "",
      brand.name,
    ].join("\n"),
  };
}

/**
 * The referral program goes by email, never by text (Dec 28): it is an offer,
 * and texting consent covers only the request and the job. As a commercial
 * email it carries the business's postal address and an unsubscribe link.
 */
export function referralInviteEmail(
  p: { name: string; link: string; rewardCents: number; unsubscribe: string },
  brand: Brand & { address: string | null },
): { subject: string; text: string } {
  const contact = "Questions? Reply to this email" + (brand.phone ? ` or call ${formatPhone(brand.phone)}.` : ".");
  return {
    subject: `Know someone who needs a roof? ${formatCents(p.rewardCents)} from ${brand.name}`,
    text: [
      `Hi ${firstName(p.name)},`,
      "",
      `Thanks again for choosing ${brand.name}. If you know someone who needs a roof, send them your personal link. When their roof is done and paid in full, we'll send you ${formatCents(p.rewardCents)} as a thank-you.`,
      "",
      `Your link: ${p.link}`,
      "",
      contact,
      "",
      brand.name,
      brand.address ?? "",
      "",
      `You're getting this because we did your roof. To stop referral emails: ${p.unsubscribe}`,
    ].filter((line, i, all) => !(line === "" && all[i - 1] === "")).join("\n"),
  };
}

export function referralEarnedEmail(p: { name: string; friend: string; rewardCents: number }, brand: Brand): { subject: string; text: string } {
  return {
    subject: `You've earned your ${formatCents(p.rewardCents)} referral reward`,
    text: [
      `Hi ${firstName(p.name)},`,
      "",
      `${firstName(p.friend)}'s new roof is done, so you've earned ${formatCents(p.rewardCents)}. We'll send it shortly. Thank you for sending them our way!`,
      "",
      brand.name,
    ].join("\n"),
  };
}

const PAID_BY: Record<string, string> = { gift_card: "as a gift card", bank: "by bank transfer", check: "by check", other: "" };

export function referralPaidEmail(p: { name: string; friend: string; rewardCents: number; method: string }, brand: Brand): { subject: string; text: string } {
  const how = PAID_BY[p.method] ? ` ${PAID_BY[p.method]}` : "";
  return {
    subject: `Your ${formatCents(p.rewardCents)} referral reward was sent`,
    text: [
      `Hi ${firstName(p.name)},`,
      "",
      `Your ${formatCents(p.rewardCents)} referral reward was sent${how}. Thanks again for sending ${firstName(p.friend)} our way!`,
      "",
      brand.name,
    ].join("\n"),
  };
}

export function feedbackFollowupSms(p: { name: string; rating: string; comment: string; jobId: string }, appUrl: string): string {
  const said = p.comment ? `: "${p.comment}"` : "";
  return `${p.name} rated their roof job "${p.rating}"${said}. Call them back: ${appUrl}/office/jobs/${p.jobId}`;
}

export function rewardOwedSms(p: { referrer: string; friend: string; rewardCents: number }, appUrl: string): string {
  return `Referral reward owed: ${formatCents(p.rewardCents)} to ${p.referrer} (${p.friend} paid in full). ${appUrl}/office/referrals`;
}

export function requestApprovedSms(p: { date: string; address: string }, brand: Brand): string {
  const contact = brand.phone ? ` Changes? Call ${formatPhone(brand.phone)}.` : "";
  return `${brand.name}: your dumpster is booked for ${formatDate(p.date)} at ${p.address}.${contact} Reply STOP to opt out.`;
}

const lines = (parts: (string | null)[]) => parts.filter((x): x is string => x !== null).join("\n");

/**
 * To the owner and office, by email, when a dumpster request comes in on the
 * website (Nov 23): the text alert only reached staff with a phone on file.
 * Sent with the customer as reply-to, so answering it reaches them.
 */
export function requestReceivedEmail(
  p: {
    name: string;
    contact: string | null;
    phone: string | null;
    email: string | null;
    date: string;
    address: string;
    notes: string | null;
    locale?: Locale;
  },
  appUrl: string,
): { subject: string; text: string } {
  const link = `${appUrl}/office/requests`;
  const contact = p.contact && p.contact !== p.name ? p.contact : null;
  if (p.locale === "es") {
    return {
      subject: `Nueva solicitud de contenedor: ${p.name}, ${formatDate(p.date, "es-US")}`,
      text: lines([
        `${p.name} pidió un contenedor para el ${formatDate(p.date, "es-US")}.`,
        "",
        `Dirección: ${p.address}`,
        contact ? `Contacto: ${contact}` : null,
        p.phone ? `Teléfono: ${formatPhone(p.phone)}` : null,
        p.email ? `Correo: ${p.email}` : null,
        p.notes ? `Notas: ${p.notes}` : null,
        "",
        `Aprobar o rechazar en Rake: ${link}`,
        p.email ? "Si responde a este correo, le llega al cliente." : null,
      ]),
    };
  }
  return {
    subject: `New dumpster request: ${p.name}, ${formatDate(p.date)}`,
    text: lines([
      `${p.name} asked for a dumpster on ${formatDate(p.date)}.`,
      "",
      `Address: ${p.address}`,
      contact ? `Contact: ${contact}` : null,
      p.phone ? `Phone: ${formatPhone(p.phone)}` : null,
      p.email ? `Email: ${p.email}` : null,
      p.notes ? `Notes: ${p.notes}` : null,
      "",
      `Approve or decline it in Rake: ${link}`,
      p.email ? "Replying to this email goes to the customer." : null,
    ]),
  };
}

/**
 * To the owner and office, by email, when a roofing lead comes in on the
 * website or a referral link (Nov 23). The text alert only reaches staff with
 * a phone on file, so the office never heard about a website lead.
 * Sent with the homeowner as reply-to, so answering it reaches them.
 */
export function leadReceivedEmail(
  p: {
    leadId: string;
    name: string;
    need: string;
    source: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    notes: string | null;
    locale?: Locale;
  },
  appUrl: string,
): { subject: string; text: string } {
  const link = `${appUrl}/office/leads/${p.leadId}`;
  const need = NEED_TEXT[p.need] ?? NEED_TEXT.other;
  const es = p.locale === "es";
  const via = LEAD_SOURCE_TEXT[p.source] ?? null;
  if (es) {
    return {
      subject: `Nuevo cliente de techo: ${p.name} (${need.es})`,
      text: lines([
        `${p.name} pidió un presupuesto de techo (${need.es})${via ? `, por ${via.es}` : ""}.`,
        "",
        p.address ? `Dirección: ${p.address}` : null,
        p.phone ? `Teléfono: ${formatPhone(p.phone)}` : null,
        p.email ? `Correo: ${p.email}` : null,
        p.notes ? `Notas: ${p.notes}` : null,
        "",
        `Ver en Rake: ${link}`,
        p.email ? "Si responde a este correo, le llega al cliente." : null,
      ]),
    };
  }
  return {
    subject: `New roofing lead: ${p.name} (${need.en})`,
    text: lines([
      `${p.name} asked for a roofing estimate (${need.en})${via ? `, through ${via.en}` : ""}.`,
      "",
      p.address ? `Address: ${p.address}` : null,
      p.phone ? `Phone: ${formatPhone(p.phone)}` : null,
      p.email ? `Email: ${p.email}` : null,
      p.notes ? `Notes: ${p.notes}` : null,
      "",
      `Open it in Rake: ${link}`,
      p.email ? "Replying to this email goes to the homeowner." : null,
    ]),
  };
}

const LEAD_SOURCE_TEXT: Record<string, { en: string; es: string }> = {
  link: { en: "the website", es: "el sitio web" },
  referral: { en: "a referral link", es: "un enlace de referido" },
};

/**
 * To the customer, by email, once the office approves their request (Nov 23).
 * The booking text can't reach customers until the business's own texting
 * registration is approved; this is how they hear in the meantime.
 */
export function requestApprovedEmail(
  p: { name: string; date: string; address: string; sizeYards: number | null },
  brand: Brand,
): { subject: string; text: string } {
  const can = p.sizeYards ? `${p.sizeYards}-yard dumpster` : "dumpster";
  return {
    subject: `Your ${can} is booked for ${formatDate(p.date)}`,
    text: lines([
      p.name.trim() ? `Hi ${firstName(p.name.trim())},` : "Hi,",
      "",
      `Your ${can} from ${brand.name} is booked for ${formatDate(p.date)} at:`,
      p.address,
      "",
      "Need a different day or spot for it? Just reply to this email" + (brand.phone ? ` or call ${formatPhone(brand.phone)}.` : "."),
      "",
      "Thanks,",
      brand.name,
      brand.phone ? formatPhone(brand.phone) : null,
    ]),
  };
}

/** The contractor's labor invoice for one subcontract job, sent when the job is closed. */
export function subInvoiceEmail(i: SubInvoiceView): { subject: string; text: string } {
  return {
    subject: `Invoice #${i.number} from ${i.brand.name}: ${i.job.address}, ${formatCents(i.balanceCents)} due ${formatDate(i.dueOn)}`,
    text: [
      `Hi ${i.contractor.name},`,
      "",
      `Here is our invoice for the labor at ${i.job.address} on ${formatDate(i.job.workDate)}. The PDF is attached.`,
      "",
      ...i.lines.map((line) => `  ${line.description}  ${formatCents(line.amountCents)}`),
      "",
      `Total due: ${formatCents(i.balanceCents)} by ${formatDate(i.dueOn)}.`,
      `Pay by check to ${i.brand.name}${i.brand.address ? ` (${i.brand.address})` : ""} or ACH; reply for bank details.`,
      "",
      `Thank you,`,
      i.brand.name,
      i.brand.phone ? formatPhone(i.brand.phone) : "",
    ]
      .join("\n")
      .trimEnd(),
  };
}

/** A quick invoice, emailed when it's issued (after the 15-minute hold) or sent again from its page. */
export function quickInvoiceEmail(i: QuickInvoiceView): { subject: string; text: string } {
  return {
    subject: `Invoice #${i.number} from ${i.brand.name}: ${formatCents(i.balanceCents)} due ${formatDate(i.dueOn)}`,
    text: [
      `Hi ${i.billTo.name},`,
      "",
      "Here is your invoice. The PDF is attached.",
      ...(i.memo ? ["", i.memo] : []),
      "",
      ...i.lines.map((line) => `  ${line.description}  ${formatCents(line.amountCents)}`),
      ...(i.taxCents > 0 ? [`  Sales tax  ${formatCents(i.taxCents)}`] : []),
      "",
      `${i.paidCents > 0 ? "Balance" : "Total"} due: ${formatCents(i.balanceCents)} by ${formatDate(i.dueOn)}.`,
      `Pay by check to ${i.brand.name}${i.brand.address ? ` (${i.brand.address})` : ""} or ACH; reply for bank details.`,
      "",
      "Thank you,",
      i.brand.name,
      i.brand.phone ? formatPhone(i.brand.phone) : "",
    ]
      .join("\n")
      .trimEnd(),
  };
}

export function subStatementEmail(s: SubStatementView): { subject: string; text: string } {
  const jobs = s.invoices.map((i) => `  #${i.number}  ${formatDate(i.workDate)}  ${i.address}  ${formatCents(i.totalCents)}`);
  const period = periodText(s.periodStart, s.periodEnd);
  return {
    subject: `Statement #${s.number} from ${s.brand.name}: ${s.invoices.length} ${s.invoices.length === 1 ? "job" : "jobs"}, ${formatCents(s.balanceCents)} due ${formatDate(s.dueOn)}`,
    text: [
      `Hi ${s.contractor.name},`,
      "",
      `Here is our statement for the labor we did for you ${period}. The PDF is attached, with every job's line items.`,
      "",
      ...jobs,
      "",
      `Total due: ${formatCents(s.balanceCents)} by ${formatDate(s.dueOn)}.`,
      `One check for the balance to ${s.brand.name}${s.brand.address ? ` (${s.brand.address})` : ""}, or ACH; reply for bank details. Please include statement #${s.number}.`,
      "",
      `Thank you,`,
      s.brand.name,
      s.brand.phone ? formatPhone(s.brand.phone) : "",
    ]
      .join("\n")
      .trimEnd(),
  };
}

export function statementEmail(s: StatementView): { subject: string; text: string } {
  const jobs = s.invoices.map((i) => `  #${i.number}  ${i.address}  ${formatCents(i.totalCents)}`).join("\n");
  return {
    subject: `Statement #${s.number} from ${s.brand.name}: ${formatCents(s.balanceCents)} due ${formatDate(s.dueOn)}`,
    text: [
      `Hi ${s.customer.name},`,
      "",
      `Here is this week's statement for dumpster rentals. The PDF is attached.`,
      "",
      jobs,
      "",
      `Total due: ${formatCents(s.balanceCents)} by ${formatDate(s.dueOn)}.`,
      `Pay by check to ${s.brand.name}${s.brand.address ? ` (${s.brand.address})` : ""} or ACH — reply for bank details.`,
      "",
      `Thank you,`,
      s.brand.name,
      s.brand.phone ? formatPhone(s.brand.phone) : "",
    ]
      .join("\n")
      .trimEnd(),
  };
}

export function reminderEmail(s: StatementView, daysOverdue: number): { subject: string; text: string } {
  return {
    subject: `Reminder: statement #${s.number} from ${s.brand.name} is past due`,
    text: [
      `Hi ${s.customer.name},`,
      "",
      `Statement #${s.number} was due ${formatDate(s.dueOn)} and is now ${daysOverdue} days past due.`,
      `Balance: ${formatCents(s.balanceCents)}. The statement is attached again for your records.`,
      "",
      `If you've already sent payment, thank you — please disregard this note.`,
      "",
      s.brand.name,
      s.brand.phone ? formatPhone(s.brand.phone) : "",
    ]
      .join("\n")
      .trimEnd(),
  };
}
