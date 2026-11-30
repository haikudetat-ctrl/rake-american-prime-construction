import { addDays } from "@/lib/dates";
import { toE164 } from "@/lib/phone";

/**
 * Booking a dumpster job from the office (New dumpster job): a phone or walk-in
 * order, for a customer already in Rake or a new one. The database does the
 * booking (public.book_rental); this is what the form needs to check and send.
 */

export type BookingCustomer = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  sites: { id: string; address: string }[];
};

export type BookingContext = {
  today: string;
  customers: BookingCustomer[];
  /** Can sizes in the fleet, smallest first. */
  sizes: number[];
  drivers: { userId: string; name: string; role: string }[];
};

export type DraftBooking = {
  /** An existing customer's id, or "new". */
  customerId: string;
  newName: string;
  newPhone: string;
  newEmail: string;
  /** One of the customer's addresses, or "new". */
  siteId: string;
  address: string;
  dropDate: string;
  sizeYards: string;
  driverId: string;
  notes: string;
  confirmEmail: boolean;
};

export type BookingPayload = {
  customer_id?: string;
  new_customer?: { name: string; phone: string | null; email: string | null };
  site_id?: string;
  address?: string;
  drop_date: string;
  size_yards: number | null;
  driver_id: string | null;
  notes: string | null;
  confirm_email: boolean;
};

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * The drop day the form opens on: tomorrow, since a phone order is usually for
 * the next run; today's run is often already out. Staff change it in one tap.
 */
export function defaultDropDate(today: string): string {
  return addDays(today, 1);
}

/** The size the form opens on: 20 yards when the fleet has it (the size the website books), else the smallest. */
export function defaultSize(sizes: number[]): string {
  if (sizes.length === 0) return "";
  return String(sizes.includes(20) ? 20 : sizes[0]);
}

/** The driver the form opens on: the first person whose job is driving, as approving a request does. Else nobody yet. */
export function defaultDriver(drivers: BookingContext["drivers"]): string {
  return drivers.find((d) => d.role === "driver")?.userId ?? "";
}

/** A customer already in Rake with the phone or email typed for a new one, so the office picks them instead. */
export function existingMatch(draft: Pick<DraftBooking, "newPhone" | "newEmail">, customers: BookingCustomer[]): BookingCustomer | null {
  const phone = draft.newPhone.trim() ? toE164(draft.newPhone) : null;
  const email = draft.newEmail.trim().toLowerCase();
  return (
    customers.find((c) => (phone && c.phone === phone) || (email && c.email?.toLowerCase() === email)) ?? null
  );
}

/** Where the confirmation email would go, or null when there's nowhere to send it. */
export function confirmationTo(draft: DraftBooking, customers: BookingCustomer[]): string | null {
  if (draft.customerId === "new") {
    const email = draft.newEmail.trim().toLowerCase();
    return EMAIL.test(email) ? email : null;
  }
  return customers.find((c) => c.id === draft.customerId)?.email ?? null;
}

export type BookingCheck = { ok: true; payload: BookingPayload } | { ok: false; field: string; message: string };

/** Checks the form the way the database will, so a mistake shows at the field, not after a round trip. */
export function checkBooking(draft: DraftBooking, context: BookingContext): BookingCheck {
  const refuse = (field: string, message: string): BookingCheck => ({ ok: false, field, message });
  let customer: Pick<BookingPayload, "customer_id" | "new_customer">;
  if (draft.customerId === "new") {
    const name = draft.newName.trim();
    if (!name) return refuse("newName", "Enter the customer's name.");
    const phoneTyped = draft.newPhone.trim();
    const phone = phoneTyped ? toE164(phoneTyped) : null;
    if (phoneTyped && !phone) return refuse("newPhone", "Enter a 10-digit phone number.");
    const email = draft.newEmail.trim().toLowerCase();
    if (email && !EMAIL.test(email)) return refuse("newEmail", "Check the email address.");
    if (!phone && !email) return refuse("newPhone", "Enter a phone or an email so the driver and office can reach them.");
    const match = existingMatch(draft, context.customers);
    if (match) return refuse("newPhone", `${match.name} is already in Rake with that ${phone && match.phone === phone ? "phone" : "email"}. Pick them from the list.`);
    customer = { new_customer: { name, phone, email: email || null } };
  } else {
    if (!context.customers.some((c) => c.id === draft.customerId)) return refuse("customerId", "Pick the customer.");
    customer = { customer_id: draft.customerId };
  }

  const isNewSite = draft.customerId === "new" || draft.siteId === "new" || !draft.siteId;
  const address = draft.address.trim();
  if (isNewSite && !address) return refuse("address", "Enter the address.");

  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.dropDate)) return refuse("dropDate", "Pick the drop day.");
  if (draft.dropDate < context.today) {
    return refuse("dropDate", "That day has passed. To record a rental that already happened, use Add rentals on Dispatch.");
  }
  const size = draft.sizeYards ? Number(draft.sizeYards) : null;
  if (size !== null && !(Number.isInteger(size) && size > 0)) return refuse("sizeYards", "Pick the size.");
  if (draft.notes.length > 500) return refuse("notes", "Keep the note under 500 characters.");
  if (draft.confirmEmail && !confirmationTo(draft, context.customers)) {
    return refuse("confirmEmail", "This customer has no email in Rake. Add one, or untick the confirmation.");
  }

  return {
    ok: true,
    payload: {
      ...customer,
      ...(isNewSite ? { address } : { site_id: draft.siteId }),
      drop_date: draft.dropDate,
      size_yards: size,
      driver_id: draft.driverId || null,
      notes: draft.notes.trim() || null,
      confirm_email: draft.confirmEmail,
    },
  };
}
