import "server-only";
import { loadQuickInvoice } from "@/lib/billing/quick-invoice";
import { loadStatement } from "@/lib/billing/statement";
import { companyToday } from "@/lib/dates";
import { isLocale } from "@/lib/i18n";
import { googleCalendarReady } from "@/lib/integrations/google-calendar/config";
import { syncCalendarItem } from "@/lib/integrations/google-calendar/sync";
import { sendEmail } from "@/lib/integrations/resend";
import { SmsProviderError, TwilioMessagingClient } from "@/lib/integrations/twilio";
import {
  aftercareWarrantyEmail,
  aftercareWarrantySms,
  feedbackFollowupSms,
  feedbackRequestEmail,
  feedbackRequestSms,
  leadReceivedEmail,
  leadReceivedSms,
  proposalLinkEmail,
  proposalLinkSms,
  proposalSignedEmail,
  proposalSignedSms,
  quickInvoiceEmail,
  referralEarnedEmail,
  referralInviteEmail,
  referralPaidEmail,
  reminderEmail,
  requestApprovedEmail,
  requestApprovedSms,
  rewardOwedSms,
  requestReceivedEmail,
  requestReceivedSms,
  statementEmail,
  subInvoiceEmail,
  subStatementEmail,
  textReceivedSms,
  voicemailReceivedSms,
  type Brand,
} from "@/lib/outbox/messages";
import { canSendSms, senderFor, withSenderName, type SmsSender } from "@/lib/outbox/sms-sender";
import { renderQuickInvoicePdf, renderStatementPdf, renderSubInvoicePdf, renderSubStatementPdf } from "@/lib/pdf/render";
import { loadSubInvoice } from "@/lib/subcontract/invoice";
import { loadSubStatement } from "@/lib/subcontract/statement";
import { adminClient } from "@/lib/supabase/admin";

type OutboxMessage = {
  id: string;
  company_id: string;
  channel: "sms" | "email" | "calendar";
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
};

class Skip extends Error {}

type SmsClient = { client: TwilioMessagingClient; messagingServiceSid: string };

function smsClient(sender: SmsSender): SmsClient {
  return {
    client: new TwilioMessagingClient({
      accountSid: sender.accountSid,
      apiKeySid: sender.apiKeySid,
      apiKeySecret: sender.apiKeySecret,
    }),
    messagingServiceSid: sender.messagingServiceSid,
  };
}

function emailConfig() {
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  return RESEND_API_KEY && EMAIL_FROM ? { apiKey: RESEND_API_KEY, from: EMAIL_FROM } : null;
}

async function roofingBrand(companyId: string): Promise<Brand & { email: string | null; address: string | null }> {
  const { data } = await adminClient()
    .from("brands")
    .select("display_name, phone, email, address")
    .eq("company_id", companyId)
    .eq("kind", "roofing")
    .single();
  return {
    name: data?.display_name ?? "American Prime Construction",
    phone: data?.phone ?? null,
    email: data?.email ?? null,
    address: data?.address ?? null,
  };
}

/** Proposal emails: the link to review and sign, and the signed copy with its PDF. */
async function deliverProposalEmail(message: OutboxMessage, email: { apiKey: string; from: string }, appUrl: string) {
  const p = message.payload;
  const { loadFullProposal } = await import("@/lib/proposals/server");
  const proposal = await loadFullProposal({ id: String(p.proposal_id) });
  if (!proposal) throw new Skip("proposal not found");
  const brand = await roofingBrand(message.company_id);
  if (message.kind === "proposal_link") {
    if (proposal.status !== "sent") throw new Skip(`proposal is ${proposal.status}`);
    const content = proposalLinkEmail({ name: String(p.name), number: proposal.content.number, link: `${appUrl}/p/${p.token}`, custom: proposal.kind === "custom" }, brand);
    await sendEmail({ apiKey: email.apiKey, from: `${brand.name} <${email.from}>`, to: String(p.to), replyTo: brand.email, ...content });
    return;
  }
  if (!proposal.signature) throw new Skip("not signed");
  const { proposalPdf } = await import("@/lib/proposals/pdf");
  if (message.kind === "aftercare_warranty") {
    const content = aftercareWarrantyEmail(
      { name: proposal.lead.name, system: proposal.signature.option.name, warranty: proposal.signature.option.warranty },
      brand,
    );
    await sendEmail({
      apiKey: email.apiKey, from: `${brand.name} <${email.from}>`, to: String(p.to), replyTo: brand.email, ...content,
      attachments: [{ filename: `agreement-${proposal.content.number}.pdf`, content: await proposalPdf(proposal) }],
    });
    return;
  }
  const content = proposalSignedEmail(
    { name: proposal.lead.name, number: proposal.content.number, option: proposal.signature.option.name, totalCents: proposal.signature.totalCents, custom: proposal.kind === "custom" },
    brand,
  );
  await sendEmail({
    apiKey: email.apiKey,
    from: `${brand.name} <${email.from}>`,
    to: String(p.to),
    replyTo: brand.email,
    ...content,
    attachments: [{ filename: `agreement-${proposal.content.number}.pdf`, content: await proposalPdf(proposal) }],
  });
}

/** The feedback request (when we can't text) and the referral program, which is email only. */
async function deliverAftercareEmail(message: OutboxMessage, email: { apiKey: string; from: string }, appUrl: string) {
  const p = message.payload;
  const brand = await roofingBrand(message.company_id);
  const from = `${brand.name} <${email.from}>`;
  const to = String(p.to);
  if (message.kind === "feedback_request") {
    const content = feedbackRequestEmail({ name: String(p.name), link: `${appUrl}/f/${p.token}` }, brand);
    await sendEmail({ apiKey: email.apiKey, from, to, replyTo: brand.email, ...content });
    return;
  }
  if (message.kind === "referral_invite") {
    if (await emailOptedOut(message.company_id, to)) throw new Skip("unsubscribed from referral emails");
    const unsubscribe = `${appUrl}/f/${p.token}/stop`;
    const content = referralInviteEmail(
      { name: String(p.name), link: `${appUrl}/r/${p.code}`, rewardCents: Number(p.reward_cents), unsubscribe },
      brand,
    );
    await sendEmail({ apiKey: email.apiKey, from, to, replyTo: brand.email, headers: { "List-Unsubscribe": `<${unsubscribe}>` }, ...content });
    return;
  }
  // Earned and paid are about a reward they are owed, so they go even after an unsubscribe.
  const content = message.kind === "referral_earned"
    ? referralEarnedEmail({ name: String(p.name), friend: String(p.friend), rewardCents: Number(p.reward_cents) }, brand)
    : referralPaidEmail({ name: String(p.name), friend: String(p.friend), rewardCents: Number(p.reward_cents), method: String(p.method) }, brand);
  await sendEmail({ apiKey: email.apiKey, from, to, replyTo: brand.email, ...content });
}

async function dumpsterBrand(companyId: string): Promise<Brand & { email: string | null }> {
  const { data } = await adminClient()
    .from("brands")
    .select("display_name, phone, email")
    .eq("company_id", companyId)
    .eq("kind", "dumpster")
    .single();
  return { name: data?.display_name ?? "American Prime Construction", phone: data?.phone ?? null, email: data?.email ?? null };
}

/**
 * DropWise for the customer's booking email, with American Prime's phone and
 * email wherever DropWise has none yet, so a customer who replies or calls
 * reaches someone.
 */
async function dumpsterContact(companyId: string): Promise<Brand & { email: string | null }> {
  const brand = await dumpsterBrand(companyId);
  if (brand.phone && brand.email) return brand;
  const parent = await roofingBrand(companyId);
  return { name: brand.name, phone: brand.phone ?? parent.phone, email: brand.email ?? parent.email };
}

/**
 * Texts to customers (not staff alerts): never sent to a number that replied STOP,
 * and only to one that ticked a texting box on a form (Dec 28). The referral
 * program is never texted: it goes by email.
 */
const CUSTOMER_SMS = new Set(["request_approved", "proposal_link", "aftercare_warranty", "feedback_request"]);

/** Asked again at send time, whatever queued the text: see app.may_text. */
async function mayText(companyId: string, phone: string, reply: boolean): Promise<boolean> {
  const { data, error } = await adminClient().rpc("may_text_customer", { p_company: companyId, p_phone: phone, p_reply: reply });
  if (error) throw new Error(`consent check failed: ${error.message}`);
  return data === true;
}

async function emailOptedOut(companyId: string, email: string): Promise<boolean> {
  const { data } = await adminClient()
    .from("email_opt_outs").select("email").eq("company_id", companyId).eq("email", email.trim().toLowerCase()).maybeSingle();
  return Boolean(data);
}

async function optedOut(companyId: string, phone: string): Promise<boolean> {
  const { data } = await adminClient()
    .from("sms_opt_outs").select("phone").eq("company_id", companyId).eq("phone", phone).is("opted_in_at", null).maybeSingle();
  return Boolean(data);
}

/** Twilio errors that will never succeed on retry: opted out, not a mobile number, invalid number. */
const PERMANENT_SMS_ERRORS = new Set(["21610", "21614", "21211", "21612", "21408"]);

/** An office reply from the inbox: send it and record the outcome on the message. */
async function sendReply(sms: SmsClient, message: OutboxMessage): Promise<void> {
  const p = message.payload;
  const db = adminClient();
  const { data: optedOut } = await db
    .from("sms_opt_outs")
    .select("phone")
    .eq("company_id", message.company_id)
    .eq("phone", String(p.to))
    .is("opted_in_at", null)
    .maybeSingle();
  if (optedOut) {
    await db.rpc("mark_text_sent", { p_message_id: p.message_id, p_twilio_sid: null, p_error: "They replied STOP." });
    throw new Skip("recipient opted out");
  }
  if (!(await mayText(message.company_id, String(p.to), true))) {
    await db.rpc("mark_text_sent", { p_message_id: p.message_id, p_twilio_sid: null, p_error: "They haven't agreed to texts." });
    throw new Skip("no text consent");
  }
  try {
    const sent = await sms.client.send({
      messagingServiceSid: sms.messagingServiceSid,
      to: String(p.to),
      body: String(p.body),
      statusCallback: null,
    });
    await db.rpc("mark_text_sent", { p_message_id: p.message_id, p_twilio_sid: sent.sid, p_error: null });
  } catch (err) {
    if (err instanceof SmsProviderError && err.code && PERMANENT_SMS_ERRORS.has(err.code)) {
      await db.rpc("mark_text_sent", { p_message_id: p.message_id, p_twilio_sid: null, p_error: err.message });
      throw new Skip(`twilio ${err.code}`);
    }
    throw err;
  }
}

async function deliver(message: OutboxMessage): Promise<void> {
  const p = message.payload;
  const appUrl = process.env.APP_URL ?? "";

  if (message.channel === "calendar") {
    const outcome = await syncCalendarItem(message.company_id, p, appUrl);
    if ("skipped" in outcome) throw new Skip(outcome.skipped);
    return;
  }

  if (message.channel === "sms") {
    // Staff alerts may go out on the ops sender; customer texts only ever on the
    // business's own number. With only the ops sender set, customer texts fail
    // (and go dead after their retries) rather than wait: a booking text that
    // arrives weeks later, once the business is registered, does more harm than good.
    const sender = senderFor(message.kind, process.env);
    if (!sender) throw new Error("SMS not configured for this message");
    const sms = smsClient(sender);
    if (CUSTOMER_SMS.has(message.kind) && (await optedOut(message.company_id, String(p.to)))) {
      throw new Skip("recipient replied STOP");
    }
    if (CUSTOMER_SMS.has(message.kind) && !(await mayText(message.company_id, String(p.to), false))) {
      throw new Skip("no text consent");
    }
    let body: string;
    if (message.kind === "request_received") {
      body = requestReceivedSms(
        { name: String(p.name), date: String(p.date), address: String(p.address), locale: isLocale(p.locale) ? p.locale : "en" },
        appUrl,
      );
    } else if (message.kind === "lead_received") {
      body = leadReceivedSms(
        {
          leadId: String(p.lead_id),
          name: String(p.name),
          need: String(p.need),
          address: p.address ? String(p.address) : null,
          locale: isLocale(p.locale) ? p.locale : "en",
        },
        appUrl,
      );
    } else if (message.kind === "text_received") {
      body = textReceivedSms(
        { from: String(p.from), name: p.name ? String(p.name) : null, body: String(p.body ?? ""), locale: isLocale(p.locale) ? p.locale : "en" },
        appUrl,
      );
    } else if (message.kind === "voicemail_received") {
      body = voicemailReceivedSms(
        {
          from: String(p.from),
          name: p.name ? String(p.name) : null,
          seconds: Number(p.seconds ?? 0),
          leadId: p.lead_id ? String(p.lead_id) : null,
          locale: isLocale(p.locale) ? p.locale : "en",
        },
        appUrl,
      );
    } else if (message.kind === "proposal_link") {
      const { data: sent } = await adminClient().from("proposals").select("kind").eq("id", String(p.proposal_id)).maybeSingle();
      body = proposalLinkSms({ name: String(p.name), link: `${appUrl}/p/${p.token}`, custom: sent?.kind === "custom" }, await roofingBrand(message.company_id));
    } else if (message.kind === "proposal_signed") {
      body = proposalSignedSms(
        {
          name: String(p.name), option: String(p.option), totalCents: Number(p.total_cents), leadId: String(p.lead_id),
          locale: isLocale(p.locale) ? p.locale : "en",
        },
        appUrl,
      );
    } else if (message.kind === "aftercare_warranty") {
      body = aftercareWarrantySms(
        { name: String(p.name), system: String(p.system), link: p.proposal_token ? `${appUrl}/p/${p.proposal_token}` : null },
        await roofingBrand(message.company_id),
      );
    } else if (message.kind === "feedback_request") {
      body = feedbackRequestSms({ name: String(p.name), link: `${appUrl}/f/${p.token}` }, await roofingBrand(message.company_id));
    } else if (message.kind === "feedback_followup") {
      body = feedbackFollowupSms({ name: String(p.name), rating: String(p.rating), comment: String(p.comment ?? ""), jobId: String(p.job_id) }, appUrl);
    } else if (message.kind === "reward_owed") {
      body = rewardOwedSms({ referrer: String(p.referrer), friend: String(p.friend), rewardCents: Number(p.reward_cents) }, appUrl);
    } else if (message.kind === "reply") {
      await sendReply(sms, message);
      return;
    } else if (message.kind === "request_approved") {
      body = requestApprovedSms({ date: String(p.date), address: String(p.address) }, await dumpsterBrand(message.company_id));
    } else {
      throw new Skip(`unknown sms kind ${message.kind}`);
    }
    await sms.client.send({
      messagingServiceSid: sms.messagingServiceSid,
      to: String(p.to),
      body: withSenderName(sender, body),
      statusCallback: null,
    });
    return;
  }

  const email = emailConfig();
  if (!email) throw new Error("Email not configured");
  if (message.kind === "request_received") {
    const brand = await dumpsterBrand(message.company_id);
    const content = requestReceivedEmail(
      {
        name: String(p.name),
        contact: p.contact ? String(p.contact) : null,
        phone: p.phone ? String(p.phone) : null,
        email: p.email ? String(p.email) : null,
        date: String(p.date),
        address: String(p.address),
        notes: p.notes ? String(p.notes) : null,
        locale: isLocale(p.locale) ? p.locale : "en",
      },
      appUrl,
    );
    // Reply-to is the customer, so answering the alert reaches them.
    await sendEmail({ apiKey: email.apiKey, from: `${brand.name} <${email.from}>`, to: String(p.to), replyTo: p.email ? String(p.email) : null, ...content });
    return;
  }
  if (message.kind === "lead_received") {
    const brand = await roofingBrand(message.company_id);
    const content = leadReceivedEmail(
      {
        leadId: String(p.lead_id),
        name: String(p.name),
        need: String(p.need),
        source: String(p.source ?? ""),
        phone: p.phone ? String(p.phone) : null,
        email: p.email ? String(p.email) : null,
        address: p.address ? String(p.address) : null,
        notes: p.notes ? String(p.notes) : null,
        locale: isLocale(p.locale) ? p.locale : "en",
      },
      appUrl,
    );
    // Reply-to is the homeowner, so answering the alert reaches them.
    await sendEmail({ apiKey: email.apiKey, from: `${brand.name} <${email.from}>`, to: String(p.to), replyTo: p.email ? String(p.email) : null, ...content });
    return;
  }
  if (message.kind === "request_approved") {
    const { data: rental } = await adminClient().from("rentals").select("status").eq("id", String(p.rental_id)).maybeSingle();
    if (rental?.status === "cancelled") throw new Skip("rental was cancelled before the email went out");
    const brand = await dumpsterContact(message.company_id);
    const content = requestApprovedEmail(
      { name: String(p.name ?? ""), date: String(p.date), address: String(p.address), sizeYards: p.size_yards ? Number(p.size_yards) : null },
      brand,
    );
    await sendEmail({ apiKey: email.apiKey, from: `${brand.name} <${email.from}>`, to: String(p.to), replyTo: brand.email, ...content });
    return;
  }
  if (message.kind === "proposal_link" || message.kind === "proposal_signed" || message.kind === "aftercare_warranty") {
    await deliverProposalEmail(message, email, appUrl);
    return;
  }
  if (message.kind === "feedback_request" || message.kind === "referral_invite" || message.kind === "referral_earned" || message.kind === "referral_paid") {
    await deliverAftercareEmail(message, email, appUrl);
    return;
  }
  if (message.kind === "sub_invoice_issued") {
    const invoice = await loadSubInvoice(adminClient(), String(p.invoice_id));
    if (!invoice) throw new Skip("invoice not found");
    // Reopened (and so voided) during the 15-minute hold: the corrected one goes out instead.
    if (invoice.status === "void") throw new Skip("invoice was voided before it went out");
    const brand = await roofingBrand(message.company_id);
    const content = subInvoiceEmail(invoice);
    await sendEmail({
      apiKey: email.apiKey,
      from: `${invoice.brand.name} <${email.from}>`,
      to: String(p.to),
      replyTo: brand.email,
      subject: content.subject,
      text: content.text,
      attachments: [{ filename: `invoice-${invoice.number}.pdf`, content: await renderSubInvoicePdf(invoice) }],
    });
    await adminClient().from("sub_invoices").update({ sent_at: new Date().toISOString() }).eq("id", invoice.id);
    return;
  }
  if (message.kind === "quick_invoice_issued") {
    const invoice = await loadQuickInvoice(adminClient(), String(p.invoice_id));
    if (!invoice) throw new Skip("invoice not found");
    // Voided during the 15-minute hold: nothing goes out.
    if (invoice.status !== "open" && invoice.status !== "paid") throw new Skip(`invoice is ${invoice.status}`);
    const content = quickInvoiceEmail(invoice);
    await sendEmail({
      apiKey: email.apiKey,
      from: `${invoice.brand.name} <${email.from}>`,
      to: String(p.to),
      replyTo: invoice.brand.email,
      subject: content.subject,
      text: content.text,
      attachments: [{ filename: `invoice-${invoice.number}.pdf`, content: await renderQuickInvoicePdf(invoice, companyToday()) }],
    });
    await adminClient().from("quick_invoices").update({ sent_at: new Date().toISOString(), sent_to: String(p.to) }).eq("id", invoice.id);
    return;
  }
  if (message.kind === "sub_statement_issued") {
    const statement = await loadSubStatement(adminClient(), String(p.statement_id));
    if (!statement) throw new Skip("statement not found");
    // Voided before it went out: its jobs go on the corrected statement instead.
    if (statement.status === "void") throw new Skip("statement was voided before it went out");
    const brand = await roofingBrand(message.company_id);
    const content = subStatementEmail(statement);
    await sendEmail({
      apiKey: email.apiKey,
      from: `${statement.brand.name} <${email.from}>`,
      to: String(p.to),
      replyTo: brand.email,
      subject: content.subject,
      text: content.text,
      attachments: [{ filename: `statement-${statement.number}.pdf`, content: await renderSubStatementPdf(statement) }],
    });
    await adminClient().from("sub_statements").update({ sent_at: new Date().toISOString() }).eq("id", statement.id);
    return;
  }
  const statement = await loadStatement(adminClient(), String(p.statement_id));
  if (!statement) throw new Skip("statement not found");
  if (message.kind === "statement_reminder" && statement.status !== "open") throw new Skip("statement no longer open");

  const content =
    message.kind === "statement_issued"
      ? statementEmail(statement)
      : message.kind === "statement_reminder"
        ? reminderEmail(statement, Number(p.days_overdue))
        : null;
  if (!content) throw new Skip(`unknown email kind ${message.kind}`);

  const brand = await dumpsterBrand(message.company_id);
  await sendEmail({
    apiKey: email.apiKey,
    from: `${statement.brand.name} <${email.from}>`,
    to: String(p.to),
    replyTo: brand.email,
    subject: content.subject,
    text: content.text,
    attachments: [{ filename: `statement-${statement.number}.pdf`, content: await renderStatementPdf(statement) }],
  });
  if (message.kind === "statement_issued") {
    await adminClient().from("statements").update({ sent_at: new Date().toISOString() }).eq("id", statement.id);
  }
}

/**
 * Delivers due outbox messages. Channels without credentials are not claimed,
 * so their messages wait instead of failing.
 */
export async function drainOutbox(batchSize = 20) {
  const channels = [
    canSendSms(process.env) && "sms",
    emailConfig() && "email",
    googleCalendarReady() && "calendar",
  ].filter(Boolean) as string[];
  if (channels.length === 0) return { claimed: 0, sent: 0, failed: 0, skipped: 0, channels };

  const db = adminClient();
  const { data, error } = await db.rpc("claim_outbox", { batch_size: batchSize, channels });
  if (error) throw new Error(`claim_outbox failed: ${error.message}`);
  const messages = (data ?? []) as OutboxMessage[];

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const message of messages) {
    try {
      await deliver(message);
      await db.rpc("finish_outbox", { p_id: message.id, p_error: null });
      sent++;
    } catch (err) {
      if (err instanceof Skip) {
        // Nothing to send (paid before the reminder went out, etc.): close it.
        await db.from("outbox_messages").update({ status: "sent", last_error: `skipped: ${err.message}`, locked_at: null }).eq("id", message.id);
        skipped++;
      } else {
        const reason = (err as Error).message.slice(0, 500);
        await db.rpc("finish_outbox", { p_id: message.id, p_error: reason });
        // Last try for an inbox reply: show it as failed in the thread instead of "sending".
        if (message.kind === "reply" && message.attempts >= message.max_attempts) {
          await db.rpc("mark_text_sent", { p_message_id: message.payload.message_id, p_twilio_sid: null, p_error: reason });
        }
        failed++;
      }
    }
  }
  return { claimed: messages.length, sent, failed, skipped, channels };
}
