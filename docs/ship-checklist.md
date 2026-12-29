# Farm Rx — Ship Checklist (first real customers)

Written 2026-07-13. Plain-English go-live sheet for the SHIP GATE in GOAL.md:
**Fields + Grain in front of a handful of real Crop RX customers.**

Release status refreshed 2026-07-18: the browser/bundle/database hardening release is merged,
live, and verified in production. The engineering release is complete; this checklist now tracks
only the human handoff to the first customers.

## What is READY (built, reviewed, proven live)
- All modules live on https://farm-rx.vercel.app against the farm-rx Supabase project:
  Fields, Grain (position/plan/contracts/bins/basis/alerts/offers/carry), Profitability
  (budgets/plans/reports/insurance), Inventory & compliance, Equipment, Tasks, Weather +
  spray windows, Rain gauge/field log, Scouting w/ photos, Harvest, Notifications, Programs.
- Security: public signups DISABLED (2026-07-13); grain/financials private per farm w/
  per-member "View financials"; rep access is two-part (grant + farm's share toggle);
  RLS proven with worker/rep/outsider tests.
- Onboarding: `scripts/provision-customer.mjs` creates the approved owner while signups stay closed,
  sends the narrow first-password link, and has an owner-validated resend path after partial mail
  failure. The older starting-password journey was proven 2026-07-13; the new email-first journey
  still needs the production SMTP and phone proof below.
- Grain email has reached the operator's inbox from Resend's test address on opening Grain.
  The permanent sender and closed-app delivery need a separate live check.

## What MASON must decide/do before or at ship
1. **Pick the customers** (a handful) + collect: email, farm name, cell number.
2. **Grain email.** Complete the [sender and background delivery checks](#grain-email-release)
   before enabling grower email. Keep password and invitation delivery separate.
3. **Custom SMTP — CUSTOMER-ONBOARDING BLOCKER, NOT A DEFAULT-OFF CODE-MERGE BLOCKER:** Supabase's built-in email
   is test-rate-limited, and the July 18 read-only Auth check confirmed SMTP host, user, and sender
   are all unconfigured. Configure and prove custom SMTP before provisioning a real customer, then
   enable `VITE_PASSWORD_EMAIL_DELIVERY_ENABLED=true` for the approved deployment and
   `FARM_RX_AUTH_EMAIL_DELIVERY_READY=true` only in the trusted provisioning terminal.
4. **Phone push** (optional at first): needs the VAPID secrets set + HTTPS context.
   In-app alert bell works everywhere today.
5. **Supabase Pro** (recommended at ship, not required): daily backups and support. Leaked-password
   protection is deferred because the current Free-tier Management API returns 402; it is not an
   action available before this release or a code-merge prerequisite. ~$25/mo.
6. **Real-device pass**: install the PWA on Mason's phone, walk the sunlight/gloves
   two-tap flows once before handing it to a farmer. Mason deferred this pass on 2026-07-18;
   it was intentionally excluded from the completed hardening release, but remains required
   before the first farmer handoff.

## How customer #1 goes live (the runbook)
1. Claude runs `node scripts/provision-customer.mjs` (local, service key in env only) and enters the
   farmer email only at the script prompt. The script confirms the approved owner and requests the
   setup email; it prints no password and the email never appears in shell history.
2. Farmer opens only the newest email, chooses the first password, then signs in at
   farm-rx.vercel.app → "Set up your farm" → done; app guides from there.
3. If account creation succeeded but mail failed, fix SMTP and rerun
   `node scripts/provision-customer.mjs --resend-setup`, then enter the same email at the prompt.
   That mode validates the existing initial-owner flag before sending and never creates another
   account or reveals a secret.
4. Optional: Mason's rep visibility = the farm's own "share with my Crop RX rep" toggle —
   OFF by default, the farmer flips it.

## Cleanup before the first real customer (Claude, one command each, on Mason's OK)
- Decide fate of test data: farmtest's "Test Farm (Claude verification)" and the two
  role-test accounts (farmworker@/farmrep@) are RLS-isolated and invisible to customers —
  safe to keep for ongoing verification. If Mason prefers a pristine DB, delete them.

## Grain email release

- Check the authoritative DNS host before editing records. Verify the sending domain in Resend
  using its DKIM and return-path records. Leave receiving disabled and keep existing root mail
  records intact. Configure `GRAIN_ALERT_FROM` for Farm Rx only after verification. The intended
  sender is `Farm Rx <alerts@croprxsolutions.com>`. Keep the existing provider key private.
- After protected delivery approval, apply the committed migration by the
  [fingerprinted route](database-migrations.md). The old client cannot confirm new recipients.
  Deploy `deliver-grain-alert` first and `scheduled-alert-sweep` second. Keep their existing
  user and scheduler checks. Turn on the permanent sender only with both new handlers in place
  so a legacy function cannot send detailed alerts to an unconfirmed address.
- The owner selected by the farm's notification sweep gets the email. Only addresses saved by
  that current owner under the same access grant get a blind copy. Ask the owner to review and
  save previous lists again under Grain → Alerts. The last authorization check immediately
  precedes dispatch. A change saved after that check cannot recall an email in flight.
- The scheduled workflow requests a run every 15 minutes. Runs can be delayed. Check actual
  completion times and the aggregate grain email counts. A failed batch or more pending work
  returns an error for the workflow to retry. A busy claim can be retried after two minutes
  while the event is still current, within 23 hours of the first attempt. Reuse the same delivery
  ID and original message. [Resend's Send Email contract](https://resend.com/docs/dashboard/emails/idempotency-keys)
  supports `Idempotency-Key` for `POST /emails` for 24 hours. An identical request within that
  window returns the first response without sending again. Farm Rx stops at 23 hours, measured
  from the first attempt. Successful sends clear the saved wording. If the sender or recipients
  differ from the saved fingerprint at a pre-dispatch check, the service sets `review_needed`
  and holds the attempt. Reconcile held or unconfirmed receipts against the provider before
  considering a manual resend.
- For live proof, obtain approval for a single operator-only reminder, confirm no other due
  recipients, leave Grain closed, and observe a scheduled run, one inbox message and its sent
  receipt. Open Grain once to check for duplicates, then remove the approved reminder.
- To stop scheduled email, restore the previous scheduler function first. For a full rollback,
  pause the sender before restoring the older direct function and revert the client by reviewed
  pull request. Preserve the receipt history and keep the owner controls in place.
