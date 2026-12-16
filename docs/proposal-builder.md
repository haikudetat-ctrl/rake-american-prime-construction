# Proposal builder (Dec 16)

Andrey's ask, from the Dec 16 call: the roofing estimate is right for a roof
(squares in, price out) but can't write a proposal for windows, capping,
siding, a repair or power washing. He kept paying for Roofr only for its blank
proposal builder. This mirrors that flow inside Rake so the subscription can go.

## The flow

1. **+ Proposal** (Proposals page, or **New proposal** on a lead)
   - *Select a job*: search leads by name or address, or create a new job.
   - *Measurements*: **Create without measurements** opens the builder;
     **Use measurements** hands over to the existing roofing estimate.
   - *Choose a template*: start from a saved template or a blank page.
2. **Builder** (`/office/proposals/[id]/edit`): outline on the left (Cover,
   Estimate options, Summary, Attachments), the proposal's sheets in the middle.
   Titles, summaries and warranty text are edited on the sheet. **Edit option**
   opens the line table: pick a saved item or type a new one, write the
   description (paste from ChatGPT or Word keeps bullets, numbering and bold,
   2,000 characters), quantity, unit, price. Changes save themselves.
3. **Preview**, then **Send** by email or text. Sending is the same step every
   proposal goes through: placeholder terms and missing NJ contract facts still
   block it, and the terms and three-day notice are frozen into what is signed.
4. The homeowner reads the sheets, opens any attached PDFs, signs. With a
   co-signer both people sign on that page. Signing wins the lead and creates
   the job, exactly as a roofing proposal does.

## What a custom proposal is

`proposals.kind = 'custom'`. Its `options` are the estimate's sections, each
`{systemId, name, summary, warranty, priceCents, items[]}`; `doc` holds
`{choose, showLinePrices, cosigner, attachments[]}`. No catalog version, no
measurement.

- **Totals are worked out on the server** (`priceSections`), never taken from
  the browser, and the signed total is added up again in `sign_custom_proposal`.
- **`choose`**: `all` means every section is part of the job (the total is
  their sum); `one` means the homeowner picks a section when signing.
- **Descriptions are light markup, not HTML**: `- ` bullets, `1. ` steps,
  `**bold**`. Nothing typed or pasted is ever rendered as HTML.
- **Attachments** are PDFs in the private `proposal-files` bucket, uploaded
  straight from the browser through a one-time signed URL, then read back,
  checked and fingerprinted on the server. Their fingerprints are part of the
  proposal's content hash, and their pages are appended to the PDF.
- **Price lists**: the line table also offers the lists the quick invoice
  picks from, each contractor's rates (`sub_price_items`) and the dumpster
  list. Picking one fills the name, unit and that list's rate; the rate is
  what a contractor is billed, so it is a starting point to edit, not the
  homeowner's price. Nothing links back: the line is a copy.
- **Saved items** (`proposal_items`) and **templates** (`proposal_templates`)
  are copied onto a proposal when used; editing them later changes nothing
  already written.

## Left out on purpose

- Roofr's COGS, waste and margin columns. Andrey doesn't use them, and the
  roofing estimate already keeps cost build-ups owner-only.
- "Upgrades". The roofing proposal's add-ons cover that case; add them here
  only if he asks.
- A co-signer signing later from their own link. Both sign in one sitting.
