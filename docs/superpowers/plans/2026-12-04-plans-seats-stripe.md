# Plans, seats and Stripe (piece 2 of 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (the owner chose "build it yourself") to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People can buy the four plans, extra seats and credit top-ups in four currencies; the plan a team is on is decided by the server from what was paid; seat, project and mailbox limits hold on the server; the owner is told at 80% and 100% of the plan credits; and refusing for credits can be switched on.

**Architecture:** One price list lives in `supabase/functions/_shared/plans.ts` (plain TypeScript, no Deno imports), read by the edge functions that open Stripe Checkout and by the page that shows the prices. Checkout is built from that list with Stripe `price_data`, so no price has to be made in the Stripe dashboard and the browser never names an amount. What the webhook does with an event is worked out by pure functions (`_shared/stripeEvents.ts`) that are tested for real; `index.ts` only carries them out. Limits live in Postgres (`230_plans_and_seats.sql`) as triggers on the tables people are added to, so every path is covered.

**Tech Stack:** Postgres (Supabase) plpgsql, Deno edge functions with Stripe 14, React 18, vitest, pglite for SQL tests.

**Spec:** `docs/superpowers/specs/2026-12-04-plans-and-credits-design.md` (piece 2; faults 2, 3, 4, 5). Owner's decision 2026-12-04: sell in all four currencies, at round converted prices.

## Global Constraints

- Everything in piece 1's Global Constraints (`2026-12-04-credits-wallet.md`): branch `redesign`, commit and push per task, never commit `deno.lock` or `shannon`, migrations safe to run again, public face (no provider names, raw errors or set-up detail on screen), no real names in tests, the three type checks and eslint before each commit, commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Deploying edge functions, pushing to `main` and production SQL need the owner's yes. Order: functions first, then `main`, then the owner runs `supabase/crm_setup.sql`. Refusing for credits is switched on by a separate file the owner runs last, after one test top-up has arrived.
- Prices, in the smallest unit of each currency (month / year; a year is ten months):

| | GBP | USD | EUR | INR |
|---|---|---|---|---|
| Basic | 900 / 9000 | 1200 / 12000 | 1100 / 11000 | 99900 / 999000 |
| Advanced | 4900 / 49000 | 6500 / 65000 | 5900 / 59000 | 549900 / 5499000 |
| Premium | 12900 / 129000 | 16900 / 169000 | 15500 / 155000 | 1449900 / 14499000 |
| Extra seat, Advanced (month) | 499 | 649 | 599 | 54900 |
| Extra seat, Premium (month) | 399 | 499 | 499 | 44900 |
| Top-up 1,000 credits | 1200 | 1600 | 1400 | 129900 |
| Top-up 5,000 credits | 5000 | 6500 | 5900 | 549900 |
| Top-up 20,000 credits | 18000 | 23500 | 21500 | 1999900 |

- Limits (null = no limit): seats starter 2, basic 3, advanced 10, premium 25, trial 10; projects starter 3, others null; mailboxes starter 0, basic 1, advanced 5, premium 20, trial 5. An account with lifetime access has no limits. Extra seats can be bought on Advanced and Premium only.
- Nobody already in a team is ever removed by a limit. A limit only refuses adding.
- Sentences a person sees: `SEATS_FULL_MESSAGE = "Your plan has no free seats. Buy a seat or move to a bigger plan to add more people."`, `PROJECTS_FULL_MESSAGE = "The free plan has 3 projects. Move to a paid plan to add more."`, `MAILBOXES_FULL_MESSAGE = "Your plan has no more mailboxes. Move to a bigger plan to add another."`, `TEAM_FULL_MESSAGE = "This team's plan is full. Ask the owner to add a seat, then open the invitation again."`.
- People on an old paid price keep their subscription as it is; the new limits and credits of their plan's name apply.

## Review Focus

1. **Stripe sends an event twice, or out of order** (a seat's `checkout.session.completed` twice; `subscription.updated` before `checkout.session.completed`): seats are added once, a top-up is granted once, the plan ends up right. Tasks 1, 3.
2. **An extra-seat subscription's own events** (`updated`, `deleted`) never touch the plan row's plan, period or `stripe_subscription_id`; a deleted seat subscription takes its seats away again. Task 3.
3. **A team already over its limit** (old Starter teams, a plan made smaller): nobody is removed, changing a member's role or removing one still works, only adding is refused. Task 1.
4. **Buying a second plan while one is running**: the old subscription is cancelled, never two bills. Task 3, 4.
5. **A browser that names its own price, plan, currency or number of credits**: the amount always comes from the server's list; an unknown plan, pack or currency is refused. Task 2.

---

### Task 1: Limits, seats and notices in the database

**Files:** Create `supabase/migrations/230_plans_and_seats.sql`, `supabase/deploy/credits_switch_on.sql`, `tests/sql/plansAndSeats.test.ts`; modify `tests/sql/harness.ts` (tables `invitations`, `projects`, `email_accounts`, `notifications`).

**Interfaces (SQL, security definer, `set search_path = public, pg_temp`):**
- `plan_limits(tier text primary key, seats integer, projects integer, mailboxes integer)`, seeded with the Global Constraints' numbers, `on conflict do nothing`. RLS on, no browser access.
- `plan_usage(p_owner uuid) returns jsonb` → `{ tier, unlimited, seats: { limit, extra, used, pending, left }, projects: { limit, used }, mailboxes: { limit, used } }`. `used` seats = the owner plus the distinct people in `members` (status not `removed`, not `invited`) of every organisation they own; `pending` = distinct emails of `invitations` with `status = 'pending'` and `expires_at > now()` for those organisations; `limit` = plan seats + `subscriptions.extra_seats` (null when unlimited); `left` = `greatest(limit - used - pending, 0)` (null when unlimited). Service role only.
- `my_plan() returns jsonb` (authenticated): `plan_usage` of the caller's team's owner (`credit_owner(null, null, auth.uid())`).
- `team_is_full(p_organization uuid) returns boolean` (authenticated): true when that organisation's owner has a seat limit and `used >= limit`.
- Triggers, each raising `exception '<name>'` with `errcode = 'P0001'`:
  - `organizations` before insert or update of `members`: when the number of people counted as used goes up and the new total is above the limit → `seat_limit`.
  - `invitations` before insert: when `used + pending + 1 > limit` → `seat_limit`.
  - `projects` before insert: when the plan has a project limit and the organisation's owner's organisations already hold that many → `project_limit`.
  - `email_accounts` before insert: same for mailboxes → `mailbox_limit`.
  - Each trigger is created only when its table exists, and does nothing when the organisation has no owner.
- `subscription_add_seats(p_user uuid, p_count integer) returns integer` and `subscription_remove_seats(p_user uuid, p_count integer) returns integer` (the new `extra_seats`, never below 0; one `update ... set extra_seats = extra_seats + n`). Service role only.
- `billing_events(event_id text primary key, kind text, created_at timestamptz default now())` and `billing_event_once(p_id text, p_kind text) returns boolean` (true the first time, false ever after). Service role only.
- `credits_topup_for_user(p_user uuid, p_credits numeric, p_ref text) returns jsonb`: `credits_grant_topup(credit_owner(null, null, p_user), …)`. Service role only.
- Notices: `credit_wallets` gains `warned_80 boolean not null default false`, `warned_100 boolean not null default false`. A `before update` trigger on `credit_wallets`: when `period_start` changes, both are cleared; when plan credits went down and at least 80% of `plan_grant` is used and `warned_80` is false → it is set and one `notifications` row goes to the owner (`type 'credits'`, title `"80% of this month's credits are used"`, message `"Your team has used most of this month's plan credits. Top up to keep everything running."`, link `/settings?tab=subscription`); when plan and top-up credits are both 0 and `warned_100` is false → title `"Your team is out of credits"`, message `"Top up to continue."`. Never for an unlimited wallet; nothing is written when `notifications` does not exist.
- `supabase/deploy/credits_switch_on.sql` (not part of `crm_setup.sql`): sets every wallet's `period_end` to `now()` (so each team starts with a full month of plan credits) and `credit_settings.enforce = true`. Safe to run again.

- [ ] Write the failing tests (`tests/sql/plansAndSeats.test.ts`): the usage numbers for a team with an owner, two members, a removed member, an invited member and a pending invitation; adding a third person to a Starter team is refused with `seat_limit` and the team is unchanged; a team already over its limit can still remove a member and change a role, and cannot add; an invitation is refused when the pending ones already fill the plan; extra seats raise the limit and never go below zero; lifetime access has no limits; a fourth project on Starter is refused (`project_limit`), a paid plan has none; a second mailbox on Basic is refused (`mailbox_limit`); `my_plan()` and `team_is_full()` work for a member and tell an outsider nothing of another team; the browser can call nothing else; `billing_event_once` is true once; a top-up for a member lands in the owner's wallet once; the 80% and the out-of-credits notices are written once each for a month and again the next month; the switch-on file gives every wallet a full month and turns refusing on; the file runs twice.
- [ ] Run: FAIL. Write `230`. Run: PASS. Rebuild `crm_setup.sql`; `tests/unit/crmSetupSql.test.ts` passes. Commit.

### Task 2: One price list, and what Checkout is asked for

**Files:** Create `supabase/functions/_shared/plans.ts`, `tests/unit/billing/plans.test.ts`.

**Interfaces:**
- `export const CURRENCIES = ["gbp", "usd", "eur", "inr"] as const; export type Currency`; `export const PAID_PLANS = ["basic", "advanced", "premium"] as const; export type PaidPlan`; `export type Cycle = "monthly" | "yearly"`.
- `export const PLAN_PRICES: Record<PaidPlan, Record<Currency, { monthly: number; yearly: number }>>`, `export const SEAT_PRICES: Record<"advanced" | "premium", Record<Currency, number>>`, `export const TOPUP_PACKS: Array<{ id: "pack_1000" | "pack_5000" | "pack_20000"; credits: number; price: Record<Currency, number> }>`, `export const PLAN_SEATS`, `export const PLAN_CREDITS`, `export const PLAN_NAME: Record<PaidPlan | "starter", string>` (`Starter`, `Basic`, `Advanced`, `Premium`).
- `export function currencyOf(v: unknown): Currency | null`, `planOf(v): PaidPlan | null`, `cycleOf(v): Cycle | null`.
- `export type CheckoutParams = { mode: "subscription" | "payment"; line_items: Array<{ quantity: number; price_data: { currency: Currency; unit_amount: number; product_data: { name: string }; recurring?: { interval: "month" | "year" } } }>; metadata: Record<string, string>; subscription_data?: { metadata: Record<string, string> } }`.
- `planCheckout(userId, { plan, cycle, currency }): CheckoutParams | null`: metadata on the session **and** the subscription `{ kind: "plan", userId, plan, cycle, tier: plan, billingCycle: cycle }`; product name `"TaskCalendar <Plan>"`.
- `seatCheckout(userId, { plan, currency, count }): CheckoutParams | null`: `count` a whole number 1 to 50; only `advanced` and `premium`; metadata `{ kind: "seat", userId, seats: String(count), extraSeat: "true" }` on both.
- `topupCheckout(userId, { pack, currency }): CheckoutParams | null`: mode `payment`; metadata `{ kind: "topup", userId, pack, credits: String(credits) }`.
- Each returns null for anything it does not know (an unknown plan, cycle, currency, pack, a count that is not a whole number in range).

- [ ] Failing tests: every price of the Global Constraints' table, by name; a year is ten months in every currency; the three builders' exact output for one case each; null for `plan: "starter"`, `plan: "enterprise"`, `currency: "jpy"`, `cycle: "weekly"`, `pack: "pack_999999"`, `count: 0`, `1.5`, `51`, a seat for `basic`; nothing in the output comes from a field the caller did not pass through these functions (a `price`, `amount` or `credits` key in the input is ignored).
- [ ] FAIL, implement, PASS, commit.

### Task 3: What a Stripe event means

**Files:** Create `supabase/functions/_shared/stripeEvents.ts`, `tests/unit/billing/stripeEvents.test.ts`.

**Interfaces:**
- `export type BillingAction = | { kind: "topup"; userId: string; credits: number; ref: string } | { kind: "seats_added"; userId: string; count: number; ref: string } | { kind: "seats_removed"; userId: string; count: number; ref: string } | { kind: "plan_started"; userId: string; plan: PaidPlan; cycle: Cycle; subscriptionId: string; customerId: string | null } | { kind: "plan_updated"; subscriptionId: string; userId: string | null; plan: PaidPlan | null; cycle: Cycle | null; periodStart: string; periodEnd: string; cancelAtPeriodEnd: boolean; status: "active" | "cancelled" | "expired" } | { kind: "plan_ended"; subscriptionId: string } | { kind: "none" }`.
- `checkoutAction(session, subscription?): BillingAction`: by `session.metadata.kind`: `topup` (credits re-read from `TOPUP_PACKS` by `metadata.pack`, never from `metadata.credits`; only when `payment_status === "paid"`; ref `topup:<session id>`), `seat` (ref `seat:<session id>`), `plan`. A session with no `kind` (a checkout opened by the old page): the plan is read from `subscription.metadata.tier`, an extra seat from `subscription.metadata.extraSeat === "true"`; never "basic" by default: an unreadable plan is `{ kind: "none" }`.
- `subscriptionAction(type: "updated" | "deleted", subscription): BillingAction`: a seat subscription (`metadata.kind === "seat"` or `metadata.extraSeat === "true"`) → `seats_removed` on `deleted` (count from `metadata.seats`, 1 when missing; ref `seat-end:<subscription id>`), `none` on `updated`. Anything else → `plan_updated` / `plan_ended`.
- The user id is `session.client_reference_id`, else `metadata.userId`; a missing one is `none`.

- [ ] Failing tests: one for each action above; the same seat session twice gives the same ref; a top-up whose `metadata.credits` was tampered with still grants the pack's own number; an unpaid top-up is `none`; a legacy plan session with `tier: "advanced"` on the subscription is `plan_started` advanced (the fault of always "basic"); a legacy seat session is `seats_added` 1 and not a plan; a seat subscription's `updated` is `none` (fault: it used to overwrite the plan row); `deleted` of a seat subscription removes its seats; `updated` of a plan with Stripe status `past_due` is `expired`, `canceled` is `cancelled`.
- [ ] FAIL, implement, PASS, commit.

### Task 4: The four edge functions

**Files:** Modify `supabase/functions/create-checkout-session/index.ts`, `create-checkout-extra-seat/index.ts`, `stripe-webhook/index.ts`, `cancel-subscription-now/index.ts`; test `tests/unit/billing/edgeSources.test.ts` (reads the sources: each imports the shared modules and carries no amount, price id or plan default of its own).

- `create-checkout-session`: body `{ kind?: "plan" | "topup", plan | tier, billingCycle, currency, pack, successUrl, cancelUrl }`. `kind` defaults to `plan`; `tier` is read as `plan` (the old page); a missing currency is `gbp`; a `priceId` is ignored. Builds with `planCheckout` / `topupCheckout`; null → 400 `{ error: "That plan is not available." }`. Uses the person's `stripe_customer_id` as `customer` when their row has one, else `customer_email`. A top-up is refused (403 `{ error: "Only the owner or an admin can buy credits." }`) unless `plan_usage` can be read for them as owner or they are an admin of the organisation (role in `members`).
- `create-checkout-extra-seat`: body `{ count?, currency, successUrl, cancelUrl }`; the plan is read from the person's own `subscriptions` row (active, advanced or premium), else 400 `{ error: "Extra seats can be bought on the Advanced and Premium plans." }`; `seatCheckout`.
- `stripe-webhook`: after the signature check, `billing_event_once(event.id, event.type)`; false → 200 at once. The invoice branch stays as it is. Then the action from Task 3:
  - `topup` → `credits_topup_for_user`.
  - `seats_added` / `seats_removed` → the two seat functions.
  - `plan_started` → cancel the row's former `stripe_subscription_id` at Stripe when it is another one (`prorate: true`), then the upsert as today with the plan from the action.
  - `plan_updated` → update by `stripe_subscription_id = subscriptionId` only (never by user id), so a subscription that is not the row's own changes nothing.
  - `plan_ended` → as today (by `stripe_subscription_id`), and `extra_seats` is left alone (seat subscriptions end by their own events).
  - A handler error answers 500 and removes the event from `billing_events`, so Stripe's retry is not thrown away.
- `cancel-subscription-now`: body `{ mode?: "now" | "at_period_end" | "resume" }` (default `now`). `at_period_end` / `resume` set `cancel_at_period_end` at Stripe and in the row. `now` also cancels the person's seat subscriptions (Stripe `subscriptions.list` for the customer, those with `metadata.extraSeat === "true"`) and sets `extra_seats = 0`.

- [ ] Failing source test, implement, `deno check --no-lock` on the four, PASS, commit. Do not deploy.

### Task 5: Prices and plans on the page

**Files:** Modify `src/types/subscription.ts` (the four `CountryPricing` tables are built from `PLAN_PRICES`; price ids go; `maxUsers`, `limits`, `features` follow the Global Constraints), `src/components/subscription/PricingTiers.tsx`, `CheckoutForm.tsx`, `src/pages/subscription/Pricing.tsx`, `src/context/SubscriptionContext.tsx` (`email_campaigns` for `basic` too), `src/services/supabase/auth.ts` or a new `src/services/billing.ts` (`startPlanCheckout`, `startTopupCheckout`, `startSeatCheckout`, `setAutoRenew`); tests `tests/unit/billing/pricingPage.test.tsx`.

- [ ] Failing tests: each plan card shows its price in the visitor's currency for month and year, its seats and its monthly credits (`Advanced` in GBP: `£49`, `10 people`, `5,000 credits every month`; Starter `Free`, `2 people`, `50 credits every month`); Premium has a Subscribe button (no "contact us"); choosing a plan sends `{ kind: "plan", plan, billingCycle, currency }` and no price id; a failed checkout shows `"The payment page could not be opened. Please try again."`; Basic has email campaigns, Starter does not.
- [ ] FAIL, implement, PASS, screenshot the pricing page (1200 light, 520 dark), commit.

### Task 6: Seats on the Team page, and the limits' sentences

**Files:** Create `src/services/plan.ts` (`fetchPlan(): Promise<PlanUsage | null>`, `limitSentence(err): string | null` mapping `seat_limit`, `project_limit`, `mailbox_limit` to the Global Constraints' sentences), `src/components/team/SeatsCard.tsx`; modify `src/pages/Team.tsx` (the card; the invite check uses `fetchPlan`; "Buy a seat"), `src/services/supabase/invitations.ts` (accept: on `internal_error`, `team_is_full` → `TEAM_FULL_MESSAGE`), `src/services/supabase/database.ts` (`createProject` and the old limit checks: the server's refusal is shown with its sentence; `getUserLimits`' wrong price table goes), the mailbox form's save; tests `tests/unit/billing/seats.test.tsx`, update `tests/unit/teamPlanLimits.test.ts`.

- [ ] Failing tests: the card says `7 of 10 seats used` and `1 invitation waiting`; with no seat left the Invite button is off and the sentence and "Buy a seat" (Advanced, Premium) or "See plans" (others) are shown; "No limit" for lifetime access; nothing at all when the plan cannot be read (`230` not run); inviting three people with two seats left is refused before anything is sent; a refused insert from the server (`seat_limit`) shows the sentence; a refused project and mailbox show theirs; an invitation to a full team says `TEAM_FULL_MESSAGE`.
- [ ] FAIL, implement, PASS, screenshot the card, commit.

### Task 7: Top-ups and the auto-renew switch

**Files:** Modify `src/components/credits/CreditsCard.tsx` (three packs with their price in the visitor's currency and "Buy"; for people who can manage the plan only), `src/pages/Settings.tsx` (the auto-renew switch calls `setAutoRenew`, which calls `cancel-subscription-now` with `at_period_end` / `resume`; "End subscription now" unchanged); tests in `tests/unit/credits/creditsUi.test.tsx`, `tests/unit/billing/autoRenew.test.tsx`.

- [ ] Failing tests: the three packs with `1,000 credits` `£12` etc.; Buy sends `{ kind: "topup", pack, currency }` and goes to the address that comes back; not shown to a member; coming back with `?topup=done` says `"Thank you. Your credits are added within a minute."` and reads the balance again; the auto-renew switch calls the function with the mode and shows the server's failure plainly.
- [ ] FAIL, implement, PASS, screenshot, commit.

### Task 8: Nothing internal on screen (the owner's request of 2026-12-04)

The owner asked, while this plan was being written, that nothing a customer should not see is left anywhere in the product: set-up checks and hints, raw errors, the names of the providers the product is built on, debug output.

**Files:** whatever the sweep names (a read-only search of `src/`, `api/`, `supabase/functions/`, `worker/` is run beside Tasks 1 to 7); test `tests/unit/publicFace.test.ts`.

- [ ] Take the sweep's list. For each leak a customer can see: a raw error goes through `publicMessage(err, '<plain sentence>')`; a set-up or deployment sentence goes into `SetupHint`'s branch for the people who run the site, with a plain sentence for everybody else; a provider's name is replaced by what it does ("the phone provider", "the AI"); a notice written to the database is reworded; debug `console.log` lines in `src/` are deleted (errors stay as `console.error` with a name or code, never a whole object).
- [ ] A test that keeps it so: no string a customer can be shown, in the files the sweep named, holds a provider's name, the name of a setting, "Edge Function", "migration" or "deploy"; `src/` has no `console.log(`.
- [ ] FAIL, fix, PASS, the full suite, commit.

### Task 9: Wrap up

- [ ] Rebuild `crm_setup.sql`; full suite; three type checks; eslint. Push `redesign`.
- [ ] Final whole-branch review by a fresh reviewer; one fix pass.
- [ ] Ask the owner: deploy the four functions; push to `main`; run `crm_setup.sql`. Then, after one test top-up has arrived: run `supabase/deploy/credits_switch_on.sql`.
- [ ] Update the memory file.
