import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { adminClient } from "@/lib/supabase/admin";
import { BrandBar } from "@/app/_components/brand";

export const metadata: Metadata = { title: "Stop referral emails", robots: { index: false, follow: false } };

/**
 * The unsubscribe link in the referral email. It asks for a tap rather than
 * unsubscribing on open, so a mail scanner that follows links can't do it for
 * them. Messages about a reward they've already earned still go.
 */
export default async function StopReferralEmails({ params, searchParams }: PageProps<"/f/[token]/stop">) {
  const { token } = await params;
  const query = await searchParams;
  if (!/^[0-9a-f]{64}$/.test(token)) notFound();
  const db = adminClient();
  const { data: care } = await db.from("aftercare").select("company_id").eq("token", token).maybeSingle();
  if (!care) notFound();
  const { data: brand } = await db.from("brands").select("display_name").eq("company_id", care.company_id).eq("kind", "roofing").maybeSingle();
  const brandName = brand?.display_name ?? "American Prime Construction";

  async function stop() {
    "use server";
    await adminClient().rpc("unsubscribe_referral_emails", { p_token: token });
    redirect(`/f/${token}/stop?done=1`);
  }

  return (
    <>
      <BrandBar name={brandName} />
      <main className="mx-auto w-full max-w-md flex-1 space-y-4 p-4">
        {query.done ? (
          <section className="card space-y-2">
            <h1 className="page-title">You&apos;re unsubscribed.</h1>
            <p>{brandName} won&apos;t send you referral emails again.</p>
          </section>
        ) : (
          <form action={stop} className="card space-y-4">
            <h1 className="page-title">Stop referral emails?</h1>
            <p>{brandName} will stop emailing you about the referral program. If you&apos;ve already earned a reward, we&apos;ll still let you know when it&apos;s sent.</p>
            <button className="btn w-full py-3">Stop referral emails</button>
          </form>
        )}
      </main>
    </>
  );
}
