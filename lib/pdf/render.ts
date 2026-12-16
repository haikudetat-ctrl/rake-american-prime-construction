import "server-only";
import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import type { QuickInvoiceView } from "@/lib/billing/quick-invoice";
import type { StatementView } from "@/lib/billing/statement";
import { QuickInvoiceDocument } from "@/lib/pdf/quick-invoice-document";
import { CustomProposalDocument, type CustomProposalPdfProps } from "@/lib/pdf/custom-proposal-document";
import { ProposalDocument, type ProposalPdfProps } from "@/lib/pdf/proposal-document";
import { StatementDocument } from "@/lib/pdf/statement-document";
import { SubInvoiceDocument } from "@/lib/pdf/sub-invoice-document";
import { SubStatementDocument } from "@/lib/pdf/sub-statement-document";
import type { SubInvoiceView } from "@/lib/subcontract/invoice";
import type { SubStatementView } from "@/lib/subcontract/statement";

export function renderStatementPdf(statement: StatementView): Promise<Buffer> {
  return renderToBuffer(React.createElement(StatementDocument, { statement }) as Parameters<typeof renderToBuffer>[0]);
}

export function renderProposalPdf(props: ProposalPdfProps): Promise<Buffer> {
  return renderToBuffer(React.createElement(ProposalDocument, props) as Parameters<typeof renderToBuffer>[0]);
}

export function renderCustomProposalPdf(props: CustomProposalPdfProps): Promise<Buffer> {
  return renderToBuffer(React.createElement(CustomProposalDocument, props) as Parameters<typeof renderToBuffer>[0]);
}

export function renderSubInvoicePdf(invoice: SubInvoiceView): Promise<Buffer> {
  return renderToBuffer(React.createElement(SubInvoiceDocument, { invoice }) as Parameters<typeof renderToBuffer>[0]);
}

export function renderSubStatementPdf(statement: SubStatementView): Promise<Buffer> {
  return renderToBuffer(React.createElement(SubStatementDocument, { statement }) as Parameters<typeof renderToBuffer>[0]);
}

export function renderQuickInvoicePdf(invoice: QuickInvoiceView, today: string): Promise<Buffer> {
  return renderToBuffer(React.createElement(QuickInvoiceDocument, { invoice, today }) as Parameters<typeof renderToBuffer>[0]);
}
