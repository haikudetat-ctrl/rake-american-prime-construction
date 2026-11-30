import Link from "next/link";
import { Unavailable } from "@/app/office/_unavailable";
import { requireStaff } from "@/lib/auth";
import { companyToday } from "@/lib/dates";
import { assignable, loadTeam } from "@/lib/office/team";
import type { BookingContext } from "@/lib/rentals/book-rental";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { BookRentalForm } from "./_form";

/** New dumpster job: a phone or walk-in order booked straight into Rake, like an approved request. */
export default async function NewDumpsterJobPage() {
  await requireStaff();
  const supabase = await createSupabaseServerClient();
  const [{ data: customers, error }, { data: cans, error: cansError }, team] = await Promise.all([
    supabase.from("customers").select("id, name, phone, billing_email, sites(id, address, created_at)").eq("is_active", true).order("name"),
    supabase.from("cans").select("size_yards"),
    loadTeam(supabase),
  ]);
  if (error || cansError || !customers || !cans) return <Unavailable eyebrow="Dumpsters · Dispatch" area="New dumpster job" />;

  const context: BookingContext = {
    today: companyToday(),
    customers: customers.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.billing_email,
      // Newest address first: the likeliest one for the next job.
      sites: [...(c.sites ?? [])].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map((s) => ({ id: s.id, address: s.address })),
    })),
    sizes: [...new Set(cans.map((c) => c.size_yards as number))].sort((a, b) => a - b),
    drivers: assignable(team).map((p) => ({ userId: p.userId, name: p.name, role: p.role })),
  };

  return (
    <>
      <header className="space-y-1">
        <p className="eyebrow"><Link className="hover:underline" href="/office/dumpsters">Dumpsters · Dispatch</Link></p>
        <h1 className="page-title">New dumpster job</h1>
        <p className="text-muted">
          For a phone or walk-in order. It goes on Dispatch, Today and the calendar like an approved request. The customer hears nothing unless you tick the confirmation.
        </p>
      </header>
      <BookRentalForm context={context} />
      <p className="text-xs text-muted">
        Recording a rental that already happened, or a contractor&apos;s list of jobs? Use <Link className="underline" href="/office/dumpsters#add-rentals">Add rentals</Link> on Dispatch.
      </p>
    </>
  );
}
