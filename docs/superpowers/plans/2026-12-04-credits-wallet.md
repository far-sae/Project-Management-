# Credits wallet (piece 1 of 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A shared credits wallet per paying account, charged on the server at every paid action, shown in the app, with the `subscriptions` row no longer writable from the browser. It goes live counting only: nothing is refused until a switch in the database is turned (piece 2 turns it, when top-ups can be bought).

**Architecture:** The wallet, the ledger, the cost table and every rule live in Postgres (`228_credits.sql`), behind SECURITY DEFINER functions that only the service role may call; one function, `credits_spend`, is the single way credits leave a wallet. The Vercel functions reach it through a small `Credits` object injected into each area's deps (`api/_credits`); the mail worker and the two edge functions call the same function directly. The browser reads its balance through one function, `my_credits()`.

**Tech Stack:** Postgres (Supabase) plpgsql, TypeScript (Vercel Node functions, Railway worker, Deno edge functions), React 18, vitest, `@electric-sql/pglite` (dev only, to test the SQL for real).

**Spec:** `docs/superpowers/specs/2026-12-04-plans-and-credits-design.md`

## Global Constraints

- Branch `redesign`. Commit after each task and push to `redesign`. Never commit `deno.lock` or `shannon`. Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Push to `main` only after the owner's yes. Supabase edge function deploys and production SQL only with the owner's yes; the owner runs SQL (hand over `supabase/crm_setup.sql`, built by `node scripts/build-crm-setup-sql.mjs`).
- Every migration file says "Safe to run more than once", has no top-level `commit`/`rollback`, guards on `to_regclass`, ends with `notify pgrst, 'reload schema';` (see `supabase/migrations/227_crm_note_attachments.sql`; `tests/unit/crmSetupSql.test.ts` enforces it).
- Fail open: when the credits store cannot be reached or `228` has not been run, the action goes ahead and the failure is logged with `console.error("[credits] ...")` (no ids of people, no message bodies).
- Public face: the only sentence a person sees is `OUT_OF_CREDITS_MESSAGE = "Your team is out of credits. Top up to continue."` (HTTP 402). No provider names, no SQL, no set-up detail on screen.
- Never open or print `.env*` files. No real names, emails or numbers in tests (use Sam, Dana, Elena Rossi, Northwind Studio, `+14155550132`).
- Costs and plan amounts are exactly those of the spec's tables. They are seeded with `on conflict do nothing`, so a re-run never overwrites a changed cost.
- Checks before each commit: `npx tsc --noEmit -p .`, `npx tsc --noEmit -p api`, `npx tsc --noEmit -p worker`, eslint on changed `src`/`tests` files, and the tests of the task.

## Review Focus

1. **The same event twice** (a provider webhook delivered twice, the browser's `end` and the provider's `done` for one call): one charge. Pinned in Task 2 (`repeat`) and Task 8.
2. **`228` not run yet in production**: every paid action still works, nothing is charged. Pinned in Task 4 (`creditsOf` with a store that answers "function not found").
3. **The month turns over mid-use**: plan credits are set to the plan's number, top-ups stay, and a refund of a spend from the old month does not give plan credits back. Pinned in Task 2.
4. **Nothing to charge**: a call of 0 seconds, 0 leads returned, an action for a user with no organisation: no ledger row, no error. Pinned in Tasks 2, 7, 8.
5. **A provider call that fails after the charge**: the credits come back, once. Pinned in Task 2 (`credits_refund` twice) and Tasks 5, 6, 9.

---

### Task 1: Check the costs against provider prices

**Files:**
- Create: `docs/superpowers/specs/2026-12-04-credit-cost-check.md`

- [ ] **Step 1:** Look up today's list prices (official pricing pages only): Twilio voice (US, UK landline and mobile, India mobile; browser leg; recording), Anthropic for the model in `api/_automation/ai.ts:56`, OpenAI `whisper-1` and the default model of `supabase/functions/ai-chat`, People Data Labs person search per record, MillionVerifier per check, Runway for the two models named in `api/_social/autopilot/runway.ts`, Post for Me.
- [ ] **Step 2:** Write one table: action key, credits (from the spec), what one unit costs the site in pence at list price (state the assumption, e.g. tokens per call from `max_tokens` in the code), margin. Convert at the day's USD/GBP rate and write the rate down.
- [ ] **Step 3:** If any action's cost to the site is above 60% of its price in credits (1 credit = 1p at plan rate), STOP and ask the owner with the row and a proposed number. Otherwise go on. A changed number is changed in the spec's table and in Task 2's seed, nowhere else.
- [ ] **Step 4:** Commit the document.

### Task 2: The wallet in the database

**Files:**
- Create: `supabase/migrations/228_credits.sql`
- Create: `tests/sql/harness.ts`, `tests/sql/credits.test.ts`
- Modify: `package.json` (devDependency `@electric-sql/pglite`), `vitest.config.ts` only if `tests/sql/**` is not already included

**Interfaces:**
- Produces (SQL, all `security definer`, `set search_path = public, pg_temp`):
  - Tables: `credit_settings(id int primary key default 1 check (id = 1), enforce boolean not null default false)`; `credit_costs(action text primary key, credits numeric(10,2) not null)`; `credit_plan_amounts(tier text primary key, credits numeric(14,2) not null)`; `credit_wallets(owner_id uuid primary key, plan_credits numeric(14,2) not null default 0, topup_credits numeric(14,2) not null default 0, plan_tier text, plan_grant numeric(14,2) not null default 0, period_start timestamptz, period_end timestamptz, unlimited boolean not null default false, updated_at timestamptz not null default now())`; `credit_ledger(id uuid primary key default gen_random_uuid(), owner_id uuid not null, organization_id uuid, workspace_id uuid, user_id uuid, kind text not null check (kind in ('spend','refund','grant','expire')), action text, units numeric(14,2), credits numeric(14,2) not null, plan_delta numeric(14,2) not null default 0, topup_delta numeric(14,2) not null default 0, owed numeric(14,2) not null default 0, ref text, note text, created_at timestamptz not null default now())` with `unique (ref) where kind = 'spend'`, `unique (ref) where kind = 'refund'`, index `(owner_id, created_at desc)`.
  - `credit_owner(p_org uuid, p_workspace uuid, p_user uuid) returns uuid`: the organisation's `owner_id`; else the workspace's organisation's owner; else, for the user: the owner of `user_profiles.organization_id`, else of an organisation they own, else of the oldest organisation whose `members` holds them with a status other than `removed`, else the user. Null when all three are null. (Column names: `organizations.organization_id`, `organizations.owner_id`, `organizations.members` jsonb with `userId`; take the workspace and profile column names from `api/_signroom/store.ts:905` and `src/context/OrganizationContext.tsx:97-166`.)
  - `credit_tier(p_owner uuid) returns text`: from `subscriptions` where `user_id::text = p_owner::text`: no row → `'starter'`; `status = 'trial' and trial_ends_at > now()` → `'trial'`; `status = 'active'` and `plan in ('basic','advanced','premium')` → that plan; anything else → `'starter'`.
  - `credits_refresh(p_owner uuid) returns void`: makes the wallet row when missing; sets `unlimited` to (active, `stripe_subscription_id is null`, `current_period_end > '2090-01-01'`); when `plan_tier` differs from `credit_tier`, or `period_end` is null or not after `now()`: writes an `expire` row for what is left of the plan credits (when above 0), sets `plan_credits = plan_grant =` the tier's amount, `plan_tier`, `period_start = now()`, `period_end =` `trial_ends_at` for a trial, otherwise the earlier of `now() + interval '1 month'` and the subscription's `current_period_end` when that is in the future, and writes a `grant` row. Top-up credits are never touched.
  - `credits_spend(p_org uuid, p_workspace uuid, p_user uuid, p_action text, p_units numeric, p_ref text, p_note text, p_mode text) returns jsonb` → `{ "ok": bool, "charged": n, "owed": n, "balance": n, "enforced": bool, "repeat": bool }`. `p_mode` is `'charge' | 'settle' | 'check'`. Rules, in this order: no owner → ok, nothing written. Unknown action → `raise exception 'unknown credit action %'`. Cost = `round(p_units * credits, 2)`; cost ≤ 0 → ok, nothing written. A `spend` row with this `p_ref` exists → ok, `repeat: true`, nothing written. Then `credits_refresh`, then `select ... for update` on the wallet. `unlimited` → a `spend` row with both deltas 0, ok. `check`: ok when not enforced or balance ≥ cost; nothing written. `charge`: enforced and balance < cost → `ok: false`, nothing written; otherwise as `settle`. `settle`: takes `least(cost, balance)`, plan credits first, then top-up; `owed` = the rest; one `spend` row (`credits` negative).
  - `credits_refund(p_ref text) returns jsonb` → `{ "ok": true, "refunded": n }`: no such spend, or a refund for it exists → 0. Gives the top-up part back always; the plan part only when the spend's `created_at >= period_start` of the wallet.
  - `credits_grant_topup(p_owner uuid, p_credits numeric, p_ref text) returns jsonb`: adds to `topup_credits`; a `grant` row with this ref exists → nothing. (Used by piece 2 and by the tests here.)
  - `my_credits() returns jsonb` (the only one `authenticated` may execute): for `auth.uid()` → `{ "plan": n, "topup": n, "balance": n, "planGrant": n, "periodEnd": iso|null, "tier": text, "unlimited": bool, "enforced": bool, "costs": { action: credits, ... } }` after a refresh.
  - Seeds (`on conflict do nothing`): the 16 rows of the spec's cost table; plan amounts `starter 50, basic 1000, advanced 5000, premium 15000, trial 500`; the one settings row with `enforce = false`.
  - Grants: RLS on for all five tables with no policies; `revoke all ... from public, anon, authenticated`; `grant all ... to service_role`; every function revoked from `public, anon, authenticated` and granted to `service_role`, except `my_credits` (granted to `authenticated`). Pattern: `supabase/migrations/187_automation.sql:255-290`.
- `tests/sql/harness.ts` produces `openDb(...files: string[]): Promise<PGlite>`: a fresh in-memory database with roles `anon`, `authenticated`, `service_role`, schema `auth` with `auth.uid()` reading `current_setting('request.jwt.claim.sub', true)::uuid`, minimal `auth.users`, `organizations`, `workspaces`, `user_profiles`, `subscriptions` (columns as the report in the spec lists), then the named migration files run in order **twice** (so "safe to run more than once" is proven), and `asUser(db, id, fn)` that runs `fn` under `set role authenticated` with that subject.

- [ ] **Step 1: Install pglite and write the harness.** `npm i -D @electric-sql/pglite`. One smoke test: `openDb()` with no files, `select 1`.
- [ ] **Step 2: Write the failing tests** in `tests/sql/credits.test.ts` (each `it` opens a fresh database with `228_credits.sql`; `OWNER`, `MEMBER`, `ORG`, `WS` are fixed uuids; `spend(args)` is a local helper that calls `credits_spend` and returns the json):

```ts
it('gives a Starter account 50 plan credits and takes plan credits first', …)
  // no subscriptions row → spend 'ai_short' ×1 → { ok: true, charged: 4, owed: 0, balance: 46 }
it('charges the owner's wallet whoever in the team spends, found by organisation, workspace or user', …)
  // three spends (p_org / p_workspace / p_user = MEMBER) → one wallet, balance 50 - 12
it('uses top-up credits only when the plan credits are gone', …)
  // grant_topup 100; spend 'lead_found' ×2 (80) → plan 0, topup 70, row plan_delta -50, topup_delta -30
it('charges one event once', …)
  // same ref twice → second { repeat: true, charged: 0 }; one ledger row; balance unchanged
it('counts but never refuses while the switch is off, and writes down what is owed', …)
  // 'ai_big' ×3 (90) on 50 → { ok: true, charged: 50, owed: 40, balance: 0 }
it('refuses a charge the team cannot pay once the switch is on, and takes nothing', …)
  // update credit_settings set enforce = true → charge 'ai_big' ×3 → { ok: false, charged: 0, balance: 50 }; no row
it('settles use that already happened also when the switch is on', …)   // mode 'settle' → ok true, owed 40
it('check takes nothing', …)                                             // mode 'check' → balance 50 before and after, no row
it('writes nothing for nothing', …)                                      // units 0; and all three ids null → ok true, no wallet, no row
it('refuses an action it does not know', …)                              // rejects /unknown credit action/
it('gives the credits back once when an action failed', …)               // refund(ref) twice → refunded 4 then 0; balance 50
it('sets plan credits to the plan's number when the month is over, keeps top-ups, and gives back no plan credits for last month', …)
  // spend 4 (ref a), topup 100, update credit_wallets set period_end = now() - interval '1 day', period_start = now() - interval '32 days'
  // → my balance after any spend/refresh: plan 50, topup 100; ledger has 'expire' 46 and 'grant' 50; refund(a) → refunded 0
it('follows the plan: trial 500 until the trial ends, a paid plan its own number, a changed plan at once', …)
  // subscriptions trial/advanced ends in 5 days → 500, period_end = trial_ends_at; then status active plan basic → 1000
it('never runs out for an account with lifetime access, and still writes the use down', …)
  // active, premium, stripe_subscription_id null, current_period_end 2099 → spend 'lead_found' ×1000 ok, balance unchanged, one row
it('lets a signed-in person read their team's balance and the costs, and nothing else', …)
  // asUser(MEMBER): select my_credits() → balance 50, costs.ai_short = 4, enforced false;
  // asUser(MEMBER): select from credit_wallets → permission denied; select credits_spend(...) → permission denied
it('keeps a cost that was changed by hand when the file is run again', …)
  // update credit_costs set credits = 7 where action = 'ai_short'; run the file again; still 7
```

- [ ] **Step 3: Run** `npx vitest run tests/sql/credits.test.ts`. Expected: FAIL (the file does not exist).
- [ ] **Step 4: Write `228_credits.sql`** to the Interfaces above, in the house style of `227`.
- [ ] **Step 5: Run the tests.** Expected: all pass. Run `node scripts/build-crm-setup-sql.mjs` and `npx vitest run tests/unit/crmSetupSql.test.ts`. Expected: pass.
- [ ] **Step 6: Commit** (`package.json`, lock file, harness, tests, migration, `supabase/crm_setup.sql`).

### Task 3: The subscription row belongs to the server

**Files:**
- Create: `supabase/migrations/229_subscriptions_server_owned.sql`, `tests/sql/subscriptionsOwned.test.ts`
- Modify: `src/context/SubscriptionContext.tsx:125-215`, `src/services/supabase/auth.ts:132-194, 525-560`, `src/components/subscription/PricingTiers.tsx:46-75`, `src/pages/Settings.tsx:414`, and every "28 days" the trial screens print (`grep -rn "28" src/components/subscription src/context/SubscriptionContext.tsx`)
- Test: `tests/unit/subscriptionSync.test.tsx` (new), existing subscription tests

**Interfaces:**
- Produces (SQL, `security definer`, executable by `authenticated`):
  - `subscription_sync() returns jsonb`: for `auth.uid()`. When they are a member of an organisation owned by somebody else: returns that owner's row, writes nothing. Otherwise their own row: missing → inserted as `status 'trial', plan 'advanced', trial_starts_at now(), trial_ends_at now() + interval '14 days'`; a left-over default row (`plan` null or `'trial'`, no `stripe_subscription_id`, no `trial_ends_at`) → made that same trial; `status = 'trial'` with `trial_ends_at <= now()` → `status 'starter', plan 'starter'`. A row with `status = 'active'` is never changed. Returns the row with `to_jsonb`, or null.
  - `subscription_choose_starter() returns jsonb`: own row → `status 'starter', plan 'starter', billing_cycle null, cancel_at_period_end false`; refuses with `raise exception 'active_subscription'` when `stripe_subscription_id` is set and `status = 'active'`.
  - `subscription_set_cancel(p_cancel boolean) returns void`: sets `cancel_at_period_end` on the own row.
  - The file drops the policies `"Users can insert own subscription"` and `"Users can update own subscription"` and runs `revoke insert, update, delete on public.subscriptions from anon, authenticated`. The two select policies stay.
- Consumes: `tests/sql/harness.ts` from Task 2.

- [ ] **Step 1: Write the failing SQL tests:**

```ts
it('no longer lets a person write their own plan', …)
  // asUser(OWNER): insert / update subscriptions set plan = 'premium' → permission denied
it('starts a 14-day Advanced trial for a new owner, once', …)
  // sync twice → one row, status trial, plan advanced, trial_ends_at ≈ now + 14 days
it('moves an ended trial to Starter', …)
it('gives a member their owner's row and starts no trial for them', …)       // no row for MEMBER afterwards
it('never touches a paid or lifetime row', …)                                // active/premium unchanged after sync
it('lets a person choose Starter, but not over a running paid plan', …)      // rejects /active_subscription/
it('sets and clears cancel at period end on the own row only', …)
```

- [ ] **Step 2: Run them. Expected: FAIL.** Write `229`. Run. Expected: PASS (the harness runs the file twice).
- [ ] **Step 3: Write the failing client test** `tests/unit/subscriptionSync.test.tsx`: with `supabase.rpc` mocked, `SubscriptionProvider` (a) calls `rpc('subscription_sync')` and never `from('subscriptions').insert|update|upsert`; (b) shows the tier from the returned row; (c) when the rpc answers an error (the database part is not there yet), reads the row with the same `select` as today and still writes nothing; (d) `PricingTiers` "Starter" calls `rpc('subscription_choose_starter')`; (e) the Settings auto-renew switch calls `rpc('subscription_set_cancel', { p_cancel })`.
- [ ] **Step 4: Change the client.** Replace every browser write to `subscriptions` with the three functions; delete `updateUserSubscription` (unused); the reset at `auth.ts:165-182` goes (the function does it); print 14 where 28 is printed. Keep the realtime subscription and everything the context exposes.
- [ ] **Step 5: Run** the new test, `npx vitest run tests/unit -t subscription`, the type checks, eslint. Expected: pass. Rebuild `crm_setup.sql`.
- [ ] **Step 6: Commit.**

### Task 4: `api/_credits`: what the server uses to charge

**Files:**
- Create: `api/_credits/shared/actions.ts`, `api/_credits/credits.ts`
- Test: `tests/unit/credits/credits.test.ts`, `tests/unit/credits/costs.test.ts`

**Interfaces:**
- Produces, `api/_credits/shared/actions.ts` (imported by the page too, like `api/_voice/shared`):
  - `export const CREDIT_ACTIONS = ['ai_short','ai_big','ai_agent_step','meeting_minute','email_sent','email_check','lead_found','call_minute_home','call_minute_abroad','social_post','social_ai','social_research','social_picture','social_video_second','phone_number_month_us','phone_number_month_uk'] as const; export type CreditAction = (typeof CREDIT_ACTIONS)[number];`
  - `export const CREDIT_LABEL: Record<CreditAction, string>` (the "Action" column of the spec's table, in those words).
  - `export const OUT_OF_CREDITS_MESSAGE = 'Your team is out of credits. Top up to continue.';`
  - `export function callAction(otherNumber: string): 'call_minute_home' | 'call_minute_abroad'` (`+1…` or `+44…` → home).
  - `export function startedMinutes(seconds: number): number` (0 for ≤ 0, else `Math.ceil(seconds / 60)`).
  - `export type CreditsOverview = { plan: number; topup: number; balance: number; planGrant: number; periodEnd: string | null; tier: string; unlimited: boolean; enforced: boolean; costs: Partial<Record<CreditAction, number>> };`
- Produces, `api/_credits/credits.ts`:
  - `export type Charge = { organizationId?: string | null; workspaceId?: string | null; userId?: string | null; action: CreditAction; units?: number; ref: string; note?: string };`
  - `export interface Credits { charge(c: Charge): Promise<void>; settle(c: Charge): Promise<void>; check(c: Omit<Charge, 'ref'>): Promise<void>; refund(ref: string): Promise<void>; }` `charge` and `check` throw `new AppError(OUT_OF_CREDITS_MESSAGE, 402)` (`api/_signroom/errors.ts`) when the database answers `ok: false`; `settle` and `refund` never throw.
  - `export const FREE: Credits` (does nothing). `export function creditsOf(sb: SupabaseClient): Credits`. `export const newRef = (what: string): string` → `` `${what}:${randomUUID()}` ``.
  - Any error from the rpc (function missing, network): `console.error('[credits]', action, code)` and the call resolves as if paid.

- [ ] **Step 1: Write the failing tests.** `credits.test.ts` with a fake `sb.rpc`: `charge` sends `credits_spend` with `{ p_org, p_workspace, p_user, p_action, p_units: 1 (default), p_ref, p_note: null, p_mode: 'charge' }`; `ok: false` → rejects with status 402 and the exact message; `settle` sends mode `settle` and resolves also on `ok: false`; `check` sends mode `check` with `p_ref: null`; `refund` sends `credits_refund`; **an rpc error `{ code: 'PGRST202' }` → `charge`, `check`, `settle`, `refund` all resolve and one `[credits]` line is logged**; `FREE` calls nothing. `costs.test.ts`: reads `supabase/migrations/228_credits.sql`, and the actions seeded there are exactly `CREDIT_ACTIONS` with the spec's numbers (`ai_short 4, ai_big 30, ai_agent_step 6, meeting_minute 1, email_sent 0.1, email_check 1, lead_found 40, call_minute_home 5, call_minute_abroad 10, social_post 1, social_ai 4, social_research 20, social_picture 10, social_video_second 20, phone_number_month_us 300, phone_number_month_uk 500`); `callAction('+14155550132')` and `'+447700900123'` → home, `'+919812345678'` → abroad; `startedMinutes(0) = 0, (1) = 1, (60) = 1, (61) = 2`.
- [ ] **Step 2: Run. Expected: FAIL. Step 3: implement. Step 4: run, pass, type checks. Step 5: commit.**

### Task 5: Charge the AI agents (automation)

**Files:**
- Modify: `api/automation.ts:139` (deps), the deps type of `api/_automation`, `api/_automation/step.ts:40-70`, `api/_automation/runner.ts:80-145`, `api/_automation/dryRun.ts:86`, `api/_automation/assistant.ts:71`
- Test: the existing tests of those files under `tests/unit/automation/` (add cases)

**Interfaces:**
- Consumes: `Credits`, `FREE`, `creditsOf`, `newRef` (Task 4). The area's deps gain `credits?: Credits`; code reads `deps.credits ?? FREE`. `api/automation.ts` passes `creditsOf(adminClient())`.

- [ ] **Step 1: Write the failing tests:**
  - a step charges `ai_agent_step` ×1 before the model is asked, with `organizationId` and `workspaceId` of the run and a ref that is the same when the same step of the same run is tried again (`agent:<runId>:<step id or index>`);
  - the model fails → `refund(ref)` is called once and the error is the one thrown today;
  - `charge` rejects with 402 in the scheduled runner → the model is not asked, and the run is left exactly as the budget gate leaves it (`runner.ts:82 overBudget`, line 134), with the note `OUT_OF_CREDITS_MESSAGE`;
  - a test run (`dryRun`) charges `ai_agent_step` per step with `userId`; a 402 reaches the caller as 402 with the message;
  - the assistant charges `ai_big` ×1 (`newRef('assistant')`), refunds on failure, 402 reaches the caller;
  - with no `credits` in deps every existing test still passes unchanged.
- [ ] **Step 2: Run, FAIL. Step 3: implement. Step 4: run the automation tests + type checks. Step 5: commit.**

### Task 6: Charge the Signroom AI

**Files:**
- Modify: `api/signroom.ts` (deps), `api/_signroom/aiDraft.ts:140-150, 245-250`, `api/_signroom/receiptReader.ts:175-180`
- Test: existing Signroom AI tests (add cases)

**Interfaces:** Consumes Task 4. `MailDeps`/the router deps gain `credits?: Credits`.

- [ ] **Step 1: Failing tests:** `draftAgreement` charges `ai_big` ×1 with `{ workspaceId: ctx.workspace.id, userId: user.id }` after its own limits (`peek`/`spend`) passed and before the model is asked; `draftQuestions` and `readReceipt` charge `ai_short`; each refunds once when the model fails; a 402 is answered as `{ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } }` by `_signroom/router.ts:293`; Signroom's legal wording is byte-for-byte unchanged (the existing snapshot tests still pass).
- [ ] **Steps 2-5:** run-fail, implement, run-pass, commit.

### Task 7: Charge Find leads, the address check and its AI help

**Files:**
- Modify: `api/voice.ts:242-275` (deps for prospects), `api/_prospect/router.ts:100-150`, `api/_prospect/verify.ts:75-90`, `api/_prospect/auto.ts:95-150`
- Test: existing tests under `tests/unit/prospect/` (add cases)

**Interfaces:** Consumes Task 4. `ProspectDeps` and the auto-search deps gain `credits?: Credits`.

- [ ] **Step 1: Failing tests:**
  - **AI help:** `ai_short` ×1 with `organizationId`, `userId`; refund on failure.
  - **Search by hand:** before the provider is asked, `check({ action: 'lead_found', units: <page size asked for> })`; a 402 → the provider is not asked. After: `settle({ action: 'lead_found', units: people.length, ref: newRef('leads') })`. **0 people returned → `settle` is called with units 0 or not at all, and nothing fails.**
  - **Saved searches (cron):** `check` ×1 before; a 402 → that search is skipped with a run note of `OUT_OF_CREDITS_MESSAGE` and the other organisations' searches still run; `settle` with units = people returned, `organizationId: search.organizationId`, `userId: search.createdBy`.
  - **Address check:** `charge({ action: 'email_check', units: <addresses that passed the own check and go to the outside checker> })` before the first of them is sent; a 402 → none is sent; when the outside checker is not configured or no address passed → no charge.
- [ ] **Steps 2-5:** run-fail, implement, run-pass, commit.

### Task 8: Charge calls

**Files:**
- Modify: `api/voice.ts:242-245`, `api/_voice/router.ts:274-310, 355-375, 655-680` (`VoiceDeps`, `start`, `end`, `done`), `api/_voice/inbound.ts:144-151, 240-258` (`InboundDeps`, `next`)
- Test: `tests/unit/voice/server.test.ts`, `tests/unit/voice/inbound.test.ts`

**Interfaces:** Consumes Task 4 (`callAction`, `startedMinutes`). `VoiceDeps` and `InboundDeps` gain `credits?: Credits`.

- [ ] **Step 1: Failing tests:**
  - `start`: `check({ organizationId, workspaceId, userId, action: callAction(to), units: 1 })` before the call row is written; a 402 → `{ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } }` and no row.
  - `done` webhook with `DialCallDuration: "184"` for a call to `+14155550132` → `settle({ action: 'call_minute_home', units: 4, ref: 'call:<id>', organizationId, workspaceId, userId })`.
  - the browser's `end` (when the provider's report has not come) settles with the same ref; **`end` then `done` → two `settle` calls with the same ref** (the database charges once; assert the ref is identical).
  - a call of 0 seconds, or not answered → no `settle`.
  - **call-back** answered by Priya (`+919812345678`), `DialCallDuration: "61"` → `settle({ action: 'call_minute_abroad', units: 2, ref: 'call:<id>' })`; answered by Sam (`+447700900123`) → `call_minute_home`; a missed call → nothing; an incoming call is rung also when `check` would refuse (there is no `check` on `incoming`).
- [ ] **Steps 2-5:** run-fail, implement, run-pass, commit.

### Task 9: Charge Social

**Files:**
- Modify: `api/social/publish.ts:70-130` (deps), `api/_social/worker.ts:105-195`, `api/_social/autopilot/engine.ts:225-300, 370-520`, `api/_social/autopilot/router.ts:90-105`
- Test: existing tests under `tests/unit/social/` (add cases)

**Interfaces:** Consumes Task 4. The publish worker's deps and the autopilot's deps gain `credits?: Credits`.

- [ ] **Step 1: Failing tests:**
  - **Publishing:** one `charge({ action: 'social_post', units: 1, ref: 'post:<content id>:<network>', organizationId: row.organization_id, workspaceId: row.workspace_id })` per network, before that network is posted to (both the service path and the direct path); the post fails → `refund` of that ref; a 402 → the post is marked failed with `OUT_OF_CREDITS_MESSAGE` as its public reason and no network is called.
  - **Pictures and video:** before `startMaking`: a picture → `social_picture` ×1; a video → `social_video_second` × `VIDEO_SECONDS` (8); ref `media:<job id>`; the job fails or is refused by the provider → `refund`; a 402 → no job is started and the engine does what it does at `engine.ts:294` when over budget. The workspace's own budget check stays as it is.
  - **AI:** every `brain.ts` call made from `engine.ts` (`improvePost`, `learnSite`, `lookUpTrends`, `studyPages`, `planWeek`) and from the router's `learn` route is charged ×1 (`newRef('social-ai')`) and refunded on failure: `social_ai` for a caption, an improvement or a brief (`improve`, `briefFromSite`); `social_research` for the week's plan, the study of pages, trends and reading a site (`plan`, `study`, `trends`, `readSite`).
- [ ] **Steps 2-5:** run-fail, implement, run-pass, commit.

### Task 10: Charge sent emails in the worker

**Files:**
- Create: `worker/lib/credits.ts`
- Modify: `worker/lib/engine.ts:1080-1090`
- Test: the worker's engine tests (add cases), `tests/unit/credits/costs.test.ts` (one more assertion)

**Interfaces:**
- Produces: `export async function settleSentEmail(db: SupabaseClient, row: { organization_id: string; message_id: string }): Promise<void>` → `db.rpc('credits_spend', { p_org: row.organization_id, p_workspace: null, p_user: null, p_action: 'email_sent', p_units: 1, p_ref: 'email:' + row.message_id, p_note: null, p_mode: 'settle' })`; never throws; an error is logged as `[credits] email_sent <code>`.

- [ ] **Step 1: Failing tests:** an email settled as `sent` → `settleSentEmail` once with that row; outcomes `transient`, `permanent`, `hard_bounce` (also the no-MX path at `engine.ts:834`) → not called; the rpc rejecting → the send is still recorded as sent and the batch goes on; `costs.test.ts`: the string `'email_sent'` in `worker/lib/credits.ts` is one of `CREDIT_ACTIONS`.
- [ ] **Steps 2-5:** run-fail, implement, run-pass (`npx tsc --noEmit -p worker`), commit. Sending is never held back here; holding back when out of credits is piece 4.

### Task 11: Charge the two edge functions

**Files:**
- Modify: `supabase/functions/ai-chat/index.ts:60-125`, `supabase/functions/transcribe-audio/index.ts:20-75`
- Test: `tests/unit/credits/edgeFunctions.test.ts` (reads the two sources, as `tests/unit/crmSetupSql.test.ts` reads SQL)

- [ ] **Step 1: Failing tests (on the source text):** each file calls `rpc("credits_spend"` with a service-role client and `p_user` set to the signed-in user's id; `ai-chat` uses `p_action: "ai_short"`, `p_mode: "charge"`, answers HTTP 402 with `{ error: "Your team is out of credits. Top up to continue." }` when `ok === false`, and calls `rpc("credits_refund"` when the model call fails; `transcribe-audio` asks for `response_format: "verbose_json"`, runs `p_mode: "check"` with `"meeting_minute"` before the upload and `p_mode: "settle"` after with `p_units: Math.ceil(duration / 60)`; both go ahead when the rpc returns an error.
- [ ] **Step 2: Implement.** The JSON each function returns to the page keeps its shape (`transcribe-audio` still returns the text as today).
- [ ] **Step 3: Run the test; `deno check` both files if `deno` is installed. Commit.**
- [ ] **Step 4: Do NOT deploy.** Deploying these two functions needs the owner's yes; ask at the end of the plan, with the two commands.

### Task 12: Credits in the app

**Files:**
- Create: `src/services/credits.ts`, `src/hooks/useCredits.ts`, `src/components/credits/CreditsChip.tsx`, `src/components/credits/CreditsCard.tsx`
- Modify: `src/components/sidebar/Sidebar.tsx` (the chip, above the account row), `src/pages/Settings.tsx` (the card, in the plan/billing section)
- Test: `tests/unit/credits/creditsUi.test.tsx`

**Interfaces:**
- Consumes: `CreditsOverview`, `CREDIT_ACTIONS`, `CREDIT_LABEL` (Task 4); `my_credits()` (Task 2).
- Produces: `fetchCredits(): Promise<CreditsOverview | null>` (null on any error, so nothing is shown before `228` is run); `useCredits(): { credits: CreditsOverview | null; refresh(): void }` (fetches on mount, on window focus, and every 60 s while visible).

- [ ] **Step 1: Failing tests:**
  - chip: `balance 1234.6` → the text `1,234 credits`, a link to the Settings plan section, `aria-label="1,234 credits left"`; `unlimited` → `No limit`; `fetchCredits` null → nothing is rendered;
  - card: heading `Credits`; `Plan credits` `4,998 of 5,000`; `Top-up credits` `100`; `Fills up again on 4 Jan 2027` from `periodEnd`; a table "What things cost" with one row per action that has a cost, label from `CREDIT_LABEL`, the number, `0.1` printed as `1 per 10 emails`; when `enforced` is false nothing about refusing is said; when `balance` is 0 and `enforced` → the sentence `Your team is out of credits. Top up to continue.` in a `role="status"`;
  - no raw error, table name or provider name anywhere in either.
- [ ] **Step 2: Run, FAIL. Step 3: implement** (tokens and components of the redesign; light and dark). **Step 4:** run, pass; screenshot the chip and the card with the repo's shot flow (desktop 1200 and phone 520, light and dark) and look at them.
- [ ] **Step 5:** Check one refused action end to end in a test: a page action whose request answers 402 with the message shows exactly that message (pick the Find leads search; its error path uses `publicMessage`). Fix the path if the message is swallowed.
- [ ] **Step 6: Commit.**

### Task 13: Wrap up

- [ ] **Step 1:** `node scripts/build-crm-setup-sql.mjs`; add 228 and 229 to `SETUP_PARTS` in `src/lib/crmSetup.ts` only if entries after 204 exist there by then (today they do not; leave it).
- [ ] **Step 2:** Full suite `npx vitest run --testTimeout=60000`; the three type checks; eslint on everything changed. Report any failure by name (two date-dependent Deals board tests in `tests/unit/crmFlowPages.test.tsx` failed before this plan; say whether they still do).
- [ ] **Step 3:** Push `redesign`. Ask the owner, in one question each: push to `main`; run `supabase/crm_setup.sql` (put it in the clipboard, link it, say it is safe to run again); deploy `ai-chat` and `transcribe-audio`.
- [ ] **Step 4:** After the SQL is run: sign in as a test account, open Settings, see the Credits card; make one AI draft and see the balance go down by the cost.
- [ ] **Step 5:** Update the memory file `project_plans_credits.md`: piece 1 done, what is pending (the switch stays off until piece 2).
