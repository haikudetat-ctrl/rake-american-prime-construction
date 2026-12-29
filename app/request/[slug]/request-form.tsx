"use client";

import { AddressField } from "@/app/_components/address-field";
import { PolicyLinks } from "@/app/_components/policy-links";
import { Flash } from "@/app/_components/flash";
import { useIntakeSubmit } from "@/app/_components/use-intake-submit";
import { DUMPSTER_SIZES } from "@/lib/intake/sizes";
import { RENTAL_CALLS_NOTICE, RENTAL_TEXT_CONSENT_BODY } from "@/lib/intake/schema";
import { intakeErrorText, type IntakeFailure } from "@/lib/intake/messages";

export function RequestForm({
  action,
  formToken,
  today,
  tomorrow,
}: {
  action: (form: FormData) => Promise<IntakeFailure | undefined>;
  formToken: string;
  today: string;
  tomorrow: string;
}) {
  const { pending, failure, bad, onSubmit } = useIntakeSubmit(action);
  const fieldClass = (name: string) => `input ${bad.includes(name) ? "border-danger" : ""}`;

  return (
    <>
      {failure && <Flash tone="error">{intakeErrorText(failure)}</Flash>}

      <form onSubmit={onSubmit} method="post" className="card space-y-4">
        <input type="hidden" name="formToken" value={formToken} />
        {/* Honeypot: hidden from people, filled by bots. */}
        <div aria-hidden="true" className="absolute -left-[9999px]">
          <label>
            Website <input name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>

        <AddressField label="Job address" formToken={formToken} bad={bad} />

        <div className="grid grid-cols-2 gap-3">
          <label className="label">
            <span>Drop-off date</span>
            <input name="requestedDate" type="date" required min={today} defaultValue={tomorrow}
              className={fieldClass("requestedDate")} />
          </label>
          {DUMPSTER_SIZES.length === 1 ? (
            // One size in the fleet: show it and send it, nothing to choose.
            <label className="label">
              <span>Size</span>
              <input type="hidden" name="sizeYards" value={DUMPSTER_SIZES[0]} />
              <input className="input" value={`${DUMPSTER_SIZES[0]} yard`} readOnly tabIndex={-1} />
            </label>
          ) : (
            <label className="label">
              <span>Size</span>
              <select name="sizeYards" className="input" defaultValue="">
                <option value="">Not sure</option>
                {DUMPSTER_SIZES.map((s) => (
                  <option key={s} value={s}>{s} yard</option>
                ))}
              </select>
            </label>
          )}
        </div>

        <label className="label">
          <span>Your name</span>
          <input name="contactName" required autoComplete="name" className={fieldClass("contactName")} />
        </label>
        <label className="label">
          <span>Company (if any)</span>
          <input name="companyName" autoComplete="organization" className="input" />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="label">
            <span>Mobile phone</span>
            <input name="phone" type="tel" required autoComplete="tel" className={fieldClass("phone")} />
          </label>
          <label className="label">
            <span>Email for the invoice</span>
            <input name="email" type="email" autoComplete="email" className={fieldClass("email")} />
          </label>
        </div>
        <label className="label">
          <span>Anything we should know?</span>
          <textarea name="notes" rows={3} className="input"
            placeholder="Where to put it, gate codes, tight driveway…" />
        </label>

        <label className="flex items-start gap-2 text-xs text-muted">
          <input type="checkbox" name="consent" className="mt-0.5" />
          {/* Same words as RENTAL_TEXT_CONSENT, which is what gets stored. Starts empty: no tick, no texts. */}
          <span>{RENTAL_TEXT_CONSENT_BODY} <PolicyLinks /></span>
        </label>
        <p className="text-xs text-muted">{RENTAL_CALLS_NOTICE}</p>
        <button disabled={pending} className="btn w-full py-3 text-base">
          {pending ? "Sending…" : "Send request"}
        </button>
      </form>
    </>
  );
}
