import { describe, expect, it } from 'vitest';
import {
  checkBooking, confirmationTo, defaultDriver, defaultDropDate, defaultSize, existingMatch,
  type BookingContext, type DraftBooking,
} from '@/lib/rentals/book-rental';

// Synthetic records only. The database side is supabase/tests/book_rental.test.sql.
const ctx: BookingContext = {
  today: '2026-11-30',
  customers: [
    { id: '00000000-0000-0000-0000-0000000000c1', name: 'Shore Roofing', phone: '+16095550101', email: 'ap@shore.example', sites: [{ id: '00000000-0000-0000-0000-0000000000a1', address: '12 Ocean Ave' }] },
    { id: '00000000-0000-0000-0000-0000000000c2', name: 'Bay Builders', phone: null, email: null, sites: [] },
  ],
  sizes: [10, 20],
  drivers: [
    { userId: 'owner-1', name: 'Owner', role: 'owner' },
    { userId: 'driver-1', name: 'Driver A', role: 'driver' },
  ],
};
const draft = (over: Partial<DraftBooking> = {}): DraftBooking => ({
  customerId: ctx.customers[0].id, newName: '', newPhone: '', newEmail: '', siteId: ctx.customers[0].sites[0].id, address: '',
  dropDate: '2026-12-01', sizeYards: '20', driverId: 'driver-1', notes: '', confirmEmail: false, ...over,
});
const fresh = (over: Partial<DraftBooking> = {}) => draft({ customerId: 'new', siteId: 'new', newName: 'Dana Ruiz', newPhone: '609 555 0199', address: '40 Pine St, Haddonfield', ...over });

describe('defaults', () => {
  it('opens on tomorrow, 20 yards and the first driver', () => {
    expect(defaultDropDate('2026-11-30')).toBe('2026-12-01');
    expect(defaultSize([10, 20, 30])).toBe('20');
    expect(defaultSize([10, 30])).toBe('10');
    expect(defaultSize([])).toBe('');
    expect(defaultDriver(ctx.drivers)).toBe('driver-1');
    expect(defaultDriver([{ userId: 'o', name: 'Owner', role: 'owner' }])).toBe('');
  });
});

describe('a known customer', () => {
  it('books at one of their addresses', () => {
    expect(checkBooking(draft(), ctx)).toEqual({
      ok: true,
      payload: { customer_id: ctx.customers[0].id, site_id: ctx.customers[0].sites[0].id, drop_date: '2026-12-01', size_yards: 20, driver_id: 'driver-1', notes: null, confirm_email: false },
    });
  });

  it('or at a new one', () => {
    const check = checkBooking(draft({ siteId: 'new', address: ' 9 Elm St ' }), ctx);
    expect(check.ok && check.payload).toMatchObject({ address: '9 Elm St' });
    expect(check.ok && 'site_id' in check.payload).toBe(false);
  });

  it('needs an address when they have none', () => {
    expect(checkBooking(draft({ customerId: ctx.customers[1].id, siteId: 'new' }), ctx)).toMatchObject({ ok: false, field: 'address' });
  });

  it('leaves the driver and size open when asked', () => {
    const check = checkBooking(draft({ driverId: '', sizeYards: '' }), ctx);
    expect(check.ok && check.payload).toMatchObject({ driver_id: null, size_yards: null });
  });
});

describe('a new customer', () => {
  it('sends the name and the phone as E.164', () => {
    const check = checkBooking(fresh(), ctx);
    expect(check.ok && check.payload).toMatchObject({ new_customer: { name: 'Dana Ruiz', phone: '+16095550199', email: null }, address: '40 Pine St, Haddonfield' });
  });

  it('needs a name, and a phone or email that works', () => {
    expect(checkBooking(fresh({ newName: ' ' }), ctx)).toMatchObject({ ok: false, field: 'newName' });
    expect(checkBooking(fresh({ newPhone: '555' }), ctx)).toMatchObject({ ok: false, field: 'newPhone' });
    expect(checkBooking(fresh({ newPhone: '', newEmail: 'dana@' }), ctx)).toMatchObject({ ok: false, field: 'newEmail' });
    expect(checkBooking(fresh({ newPhone: '' }), ctx)).toMatchObject({ ok: false, field: 'newPhone' });
    expect(checkBooking(fresh({ newPhone: '', newEmail: 'Dana@Example.com' }), ctx)).toMatchObject({ ok: true });
  });

  it('points to a customer already in Rake with that phone or email', () => {
    expect(existingMatch({ newPhone: '(609) 555-0101', newEmail: '' }, ctx.customers)?.name).toBe('Shore Roofing');
    expect(existingMatch({ newPhone: '', newEmail: 'AP@shore.example' }, ctx.customers)?.name).toBe('Shore Roofing');
    expect(checkBooking(fresh({ newPhone: '6095550101' }), ctx)).toMatchObject({ ok: false, message: expect.stringContaining('Shore Roofing') });
  });
});

describe('the day and the confirmation', () => {
  it('refuses a day that has passed and points to Add rentals', () => {
    expect(checkBooking(draft({ dropDate: '2026-11-29' }), ctx)).toMatchObject({ ok: false, field: 'dropDate', message: expect.stringContaining('Add rentals') });
    expect(checkBooking(draft({ dropDate: '2026-11-30' }), ctx)).toMatchObject({ ok: true });
  });

  it('emails only when ticked, and only someone with an email', () => {
    expect(confirmationTo(draft(), ctx.customers)).toBe('ap@shore.example');
    expect(confirmationTo(fresh({ newEmail: 'Dana@Example.com' }), ctx.customers)).toBe('dana@example.com');
    expect(confirmationTo(draft({ customerId: ctx.customers[1].id }), ctx.customers)).toBeNull();
    const ticked = checkBooking(draft({ confirmEmail: true }), ctx);
    expect(ticked.ok && ticked.payload.confirm_email).toBe(true);
    expect(checkBooking(fresh({ confirmEmail: true }), ctx)).toMatchObject({ ok: false, field: 'confirmEmail' });
  });
});
