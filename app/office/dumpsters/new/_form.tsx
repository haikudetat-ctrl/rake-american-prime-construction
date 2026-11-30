'use client';
import { useActionState, useState } from 'react';
import { useRouter } from 'next/navigation';
import { bookRental, type BookRentalState } from '../actions';
import { Callout } from '@/app/_ui/callout';
import { Field } from '@/app/_ui/field';
import { Submit } from '@/app/_ui/submit';
import { formatDate } from '@/lib/dates';
import {
  checkBooking, confirmationTo, defaultDriver, defaultDropDate, defaultSize, existingMatch,
  type BookingContext, type DraftBooking,
} from '@/lib/rentals/book-rental';

/**
 * New dumpster job: who it's for (a customer in Rake or a new one), where,
 * the drop day, size and driver, and a note for the driver. Booking puts the
 * drop on the run; the customer is emailed only if the box is ticked.
 */
export function BookRentalForm({ context }: { context: BookingContext }) {
  const router = useRouter();
  const [draft, setDraft] = useState<DraftBooking>(() => ({
    customerId: '', newName: '', newPhone: '', newEmail: '', siteId: 'new', address: '',
    dropDate: defaultDropDate(context.today), sizeYards: defaultSize(context.sizes), driverId: defaultDriver(context.drivers),
    notes: '', confirmEmail: false,
  }));
  const [touched, setTouched] = useState(false);
  const [state, action] = useActionState<BookRentalState, FormData>(async (previous, form) => {
    const answer = await bookRental(previous, form);
    if (answer?.ok) router.push(answer.href);
    return answer;
  }, null);

  const set = (change: Partial<DraftBooking>) => setDraft((d) => ({ ...d, ...change }));
  const pickCustomer = (id: string) => {
    const sites = context.customers.find((c) => c.id === id)?.sites ?? [];
    set({ customerId: id, siteId: sites[0]?.id ?? 'new', confirmEmail: false });
  };

  const isNew = draft.customerId === 'new';
  const customer = context.customers.find((c) => c.id === draft.customerId);
  const sites = customer?.sites ?? [];
  const check = draft.customerId ? checkBooking(draft, context) : null;
  const match = isNew ? existingMatch(draft, context.customers) : null;
  const emailTo = confirmationTo(draft, context.customers);
  const refused = state && !state.ok ? state : null;
  const fieldError = (field: string) => (touched && check && !check.ok && check.field === field ? check.message : refused?.field === field ? refused.error : null);
  const driver = context.drivers.find((d) => d.userId === draft.driverId);

  return (
    <form action={action} onSubmit={(e) => { setTouched(true); if (!check?.ok) e.preventDefault(); }} className="card max-w-2xl space-y-5">
      {/* Empty until the form checks out, so a half-filled job can't be posted. */}
      <input type="hidden" name="booking" value={check?.ok ? JSON.stringify(check.payload) : ''} />
      {refused && !refused.field && <Callout tone="danger" title="Nothing was booked">{refused.error}</Callout>}

      <section className="space-y-3" aria-labelledby="book-who">
        <h2 id="book-who" className="text-sm font-semibold">Customer</h2>
        <Field label="Who it's for" error={fieldError('customerId')}>
          <select required value={draft.customerId} onChange={(e) => pickCustomer(e.target.value)} className="input">
            <option value="" disabled>Pick one</option>
            <option value="new">New customer…</option>
            {context.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        {isNew && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Name" error={fieldError('newName')} className="sm:col-span-3">
              <input required autoComplete="off" value={draft.newName} onChange={(e) => set({ newName: e.target.value })} placeholder="Dana Ruiz or Shore Roofing" className="input" />
            </Field>
            <Field label="Phone" error={fieldError('newPhone')} hint="The driver calls this if they can't find the spot.">
              <input type="tel" inputMode="tel" autoComplete="off" value={draft.newPhone} onChange={(e) => set({ newPhone: e.target.value })} placeholder="(609) 555-0123" className="input" />
            </Field>
            <Field label="Email (optional)" error={fieldError('newEmail')} className="sm:col-span-2">
              <input type="email" autoComplete="off" value={draft.newEmail} onChange={(e) => set({ newEmail: e.target.value })} className="input" />
            </Field>
            {match && (
              <div className="sm:col-span-3">
                <Callout tone="warning">
                  {match.name} is already in Rake with that contact.{' '}
                  <button type="button" className="font-semibold underline" onClick={() => pickCustomer(match.id)}>Use {match.name}</button>
                </Callout>
              </div>
            )}
          </div>
        )}
      </section>

      {draft.customerId && (
        <>
          <section className="space-y-3" aria-labelledby="book-where">
            <h2 id="book-where" className="text-sm font-semibold">Where and when</h2>
            {!isNew && sites.length > 0 && (
              <Field label="Address">
                <select value={draft.siteId} onChange={(e) => set({ siteId: e.target.value })} className="input">
                  {sites.map((s) => <option key={s.id} value={s.id}>{s.address}</option>)}
                  <option value="new">New address…</option>
                </select>
              </Field>
            )}
            {(isNew || draft.siteId === 'new' || sites.length === 0) && (
              <Field label={isNew || sites.length === 0 ? 'Address' : 'New address'} error={fieldError('address')} hint="Street and town. It's matched on the map for the driver's run.">
                <input required autoComplete="off" value={draft.address} onChange={(e) => set({ address: e.target.value })} placeholder="40 Pine St, Haddonfield" className="input" />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Drop day" error={fieldError('dropDate')}>
                <input type="date" required min={context.today} value={draft.dropDate} onChange={(e) => set({ dropDate: e.target.value })} className="input" />
              </Field>
              <Field label="Size" error={fieldError('sizeYards')}>
                <select value={draft.sizeYards} onChange={(e) => set({ sizeYards: e.target.value })} className="input">
                  {context.sizes.map((s) => <option key={s} value={s}>{s}-yard</option>)}
                  <option value="">Not sure yet</option>
                </select>
              </Field>
              <Field label="Driver" className="col-span-2 sm:col-span-1">
                <select value={draft.driverId} onChange={(e) => set({ driverId: e.target.value })} className="input">
                  <option value="">Assign later</option>
                  {context.drivers.map((d) => <option key={d.userId} value={d.userId}>{d.name}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Note for the driver (optional)" error={fieldError('notes')}>
              <input value={draft.notes} maxLength={500} onChange={(e) => set({ notes: e.target.value })} placeholder="Driveway, left side. Gate code is with the office." className="input" />
            </Field>
          </section>

          <section className="space-y-2" aria-labelledby="book-tell">
            <h2 id="book-tell" className="text-sm font-semibold">Tell the customer</h2>
            <label className={`flex min-h-11 items-start gap-3 text-sm ${emailTo ? 'cursor-pointer' : 'text-muted'}`}>
              <input type="checkbox" className="mt-0.5 size-5 shrink-0" disabled={!emailTo} checked={draft.confirmEmail && Boolean(emailTo)}
                onChange={(e) => set({ confirmEmail: e.target.checked })} />
              <span>
                Email a booking confirmation{emailTo ? ` to ${emailTo}` : ''}
                <span className="block text-xs text-muted">
                  {emailTo
                    ? 'The same "your dumpster is booked" email an approved request sends. Off by default, since you may already have told them.'
                    : 'Add an email for the customer to send one. No text goes out either way.'}
                </span>
              </span>
            </label>
            {fieldError('confirmEmail') && <p role="alert" className="text-xs font-medium text-danger">{fieldError('confirmEmail')}</p>}
          </section>

          <div className="space-y-2 border-t border-border/60 pt-4">
            {check?.ok && (
              <p className="text-sm text-muted">
                Goes on the run for {formatDate(draft.dropDate)}{driver ? ` with ${driver.name}` : ', waiting for a driver'}.
                {' '}{draft.confirmEmail && emailTo ? `${emailTo} gets a confirmation email.` : 'The customer is sent nothing.'}
                {' '}Billing starts when the driver drops it, at the price book&apos;s rates.
              </p>
            )}
            {touched && check && !check.ok && <p role="status" className="text-sm text-warn">{check.message}</p>}
            {check?.ok ? (
              <Submit className="btn w-full sm:w-auto" pendingLabel="Booking…">Book the job</Submit>
            ) : (
              <button type="button" className="btn w-full sm:w-auto" onClick={() => setTouched(true)}>Book the job</button>
            )}
          </div>
        </>
      )}
    </form>
  );
}
