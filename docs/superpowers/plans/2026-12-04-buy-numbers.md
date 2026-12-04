# Buy phone numbers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A team's owner or admin buys a US or UK phone number on the Calls page; the team calls from it and call-backs to it reach that team; numbers beyond those in the plan cost credits each month.

**Architecture:** Numbers are bought on the site's one phone account and written to `org_phone_numbers` (232). A new module `api/_voice/numbers.ts` holds the rules (list, search, address, buy, release, the monthly settle) with the database, the phone provider and the credits handed in; `api/_voice/numbersProvider.ts` speaks to the provider over plain HTTPS. Both hang off the existing `api/voice.ts` function (no new function slot) under `numbers/…`, like `prospects/…`. A daily cron settles what is due.

**Tech Stack:** Postgres (Supabase) + pglite tests, Vercel Node function, Twilio REST (2010-04-01), React + shadcn dialog.

**Spec:** `docs/superpowers/specs/2026-12-04-plans-and-credits-design.md` (piece 3)

## Global Constraints

- Included in the plan: Advanced 1, Premium 3, others 0 (`plan_limits.numbers`). Beyond: `phone_number_month_us` (300) / `phone_number_month_uk` (500) credits a month, already in `credit_costs`.
- Buying needs a paid Advanced or Premium plan (not the trial): `phone_numbers_plan(org).may_buy`.
- At most 10 numbers for one owner (`NUMBERS_MAX = 10`).
- Buy and manage: owner and admins. Release (cannot be undone): owner only.
- A number is charged once for a month: ref `number:<id>:<yyyy-mm-dd of paid_until>`; the first month `number:<e164>:<yyyy-mm-dd>`.
- A paid number is bought only when the wallet really holds its cost (`phone_number_can_pay`), also while refusing for credits is not switched on yet: the site pays the provider real money for each number.
- Unpaid number: not used to call from; call-backs to it still connect; released at the provider after 7 days unpaid (`UNPAID_DAYS = 7`). The owner is told when it becomes unpaid and when it is released.
- UK numbers need the business's name and UK address once per organisation; it is written at the provider (Address) and its id passed when buying. Optional setting `TWILIO_UK_BUNDLE_SID` is passed too when set.
- Public face: no provider's name, setting or raw error on screen for customers (`publicMessage`). Sentences for people in plain words.
- Fail open for credits as everywhere (`Credits`), fail closed for buying: a number is never bought when the plan cannot be read.
- Official API only. No real number is bought in tests.

## Review Focus

- Buying fails at the provider after the credits were taken: they are given back, and no row is left.
- The row cannot be written after the provider sold the number: the number is released again and the credits given back.
- The same month is settled twice (cron runs twice, or the list and the cron at once): charged once.
- The plan was made smaller or ended: numbers above the new allowance become paid; with no plan that may hold numbers they become unpaid, then released after 7 days.
- A call comes in to a bought number from somebody another team called last: it goes to the number's team, never to the other.

---

### Task 1: Database (232)

**Files:** Create `supabase/migrations/232_phone_numbers.sql`; add to `scripts/build-crm-setup-sql.mjs` list if it is a list; Test `tests/sql/phoneNumbers.test.ts`.

**Produces:**
- `org_phone_numbers(id uuid, organization_id uuid, number text, country text 'US'|'GB', provider_sid text, status 'active'|'unpaid'|'released', bought_by uuid, bought_at, paid_until timestamptz, unpaid_since, released_at)`; one live row per number. `org_phone_addresses(organization_id pk, business_name, street, city, region, postal_code, provider_sid, updated_by, updated_at)`. No browser access to either.
- `plan_limits.numbers integer` (advanced 1, premium 3, trial 0, others 0; a value changed by hand is kept).
- `phone_numbers_plan(p_org uuid) returns jsonb` `{ owner, tier, included, held, may_buy }` (`held`: the owner's numbers that are not released, across their organisations; `may_buy`: tier advanced/premium and not trial).
- `phone_number_can_pay(p_org uuid, p_country text) returns boolean` (wallet after refresh holds the cost; true for an unlimited wallet).
- `phone_number_included(p_id uuid) returns boolean` (its place by `bought_at` among the owner's live numbers is within `included`).
- All service_role only.

- [ ] Tests first (pglite, files 228–230 + 232): allowance per plan; `may_buy` false on starter, basic, trial, expired; `held` counts across two organisations of one owner and not released ones; `can_pay` false with 100 credits for a UK number and true with 500, whatever `credit_settings.enforce`; `included` true for the first on Advanced and false for the second; a second live row with the same number is refused, a released one does not block; the browser can call and read nothing; safe to run twice and before 228.
- [ ] Write 232, run, commit.

### Task 2: The provider (`api/_voice/numbersProvider.ts`)

**Produces:**
```ts
export type ProviderAccount = { fetch: typeof fetch; accountSid: string; authToken: string };
export type Offered = { number: string; display: string; place: string };
export class ProviderRefusal extends Error { code: number | null; status: number }
export function searchNumbers(a: ProviderAccount, q: { country: CallCountry; digits?: string }): Promise<Offered[]>;
export function buyNumber(a: ProviderAccount, n: { number: string; voiceUrl: string; label: string; addressSid?: string; bundleSid?: string }): Promise<{ sid: string; number: string }>;
export function releaseNumber(a: ProviderAccount, sid: string): Promise<void>;       // 404 is fine
export function saveAddress(a: ProviderAccount, x: { name: string; street: string; city: string; region: string; postalCode: string }): Promise<string>; // AD…
```
- Search: `GET …/AvailablePhoneNumbers/{US|GB}/Local.json?VoiceEnabled=true&PageSize=20`, US adds `ExcludeAllAddressRequired=true` and `AreaCode=<3 digits>`; GB adds `Contains=+44<digits>` when digits are given. Only numbers `dialable()` accepts for that country are offered.
- Buy: `POST …/IncomingPhoneNumbers.json` with `PhoneNumber, VoiceUrl, VoiceMethod=POST, FriendlyName, AddressSid?, BundleSid?`.
- Release: `DELETE …/IncomingPhoneNumbers/{sid}.json`. Address: `POST …/Addresses.json` (`CustomerName, Street, City, Region, PostalCode, IsoCountry=GB`).

- [ ] Tests first with a fake `fetch`: exact URLs, methods and form fields; numbers of another country or a premium range are dropped; a refusal carries the provider's code and nothing of its text; release of a number that is gone is fine; ids of the wrong shape are refused.
- [ ] Implement, commit.

### Task 3: The rules (`api/_voice/numbers.ts`)

**Consumes:** Task 1 functions through `NumbersStore`; Task 2; `Credits`.

**Produces:** `numbersRoute(d: NumbersDeps, r: RouteRequest): Promise<RouteResult>` for
`GET numbers?workspaceId`, `GET numbers/search?workspaceId&country&digits`, `POST numbers/address`, `POST numbers` (buy), `DELETE numbers/:id?workspaceId`; `settleNumbers(d): Promise<{ charged: number; unpaid: number; released: number }>`; `supabaseNumbersStore(sb)`; shared type `NumbersOverview` in `api/_voice/shared/types.ts`; sentences as exported constants.

- [ ] Tests first (fake store, fake provider, `fakeCredits`): every line of Global Constraints and Review Focus as a test; a member is refused; an outsider learns nothing; UK without an address is refused with a sentence that asks for it; the 11th number is refused.
- [ ] Implement, commit.

### Task 4: Calls use the numbers

**Files:** `api/_voice/router.ts` (`start`: the team's own active number of that country first, else the site's; `setup`: with `workspaceId`, a country counts when the team has a number for it), `api/_voice/inbound.ts` (`incoming`: a bought number's team takes the call; the last call's lead is used only when it is of that team), `api/_voice/store.ts` (`orgNumber(org, country)`, `numberTeam(number)`), `api/_voice/config.ts` (`ukBundleSid`), `api/voice.ts` (`numbers/…` routes, `numbers/ops/run` cron), `vercel.json` (cron once a day).

- [ ] Tests first in the existing voice test files; implement; commit.

### Task 5: The Calls page

**Files:** `src/services/voice/client.ts` (five calls), `src/components/crmHub/PhoneNumbersDialog.tsx`, `src/pages/crmHub/Calls.tsx` (a "Numbers" button beside call-backs for owner and admins), pricing features ("1 phone number included", "3 phone numbers included").

- [ ] Tests first (list with included / monthly cost / unpaid; search and buy with the cost said before the press; UK asks for the address first; release asks to confirm and is the owner's only; errors through `publicMessage`); implement; screenshot light + dark; commit.

### Task 6: Wrap-up

- [ ] `node scripts/build-crm-setup-sql.mjs`; tsc ×3; eslint; full suite; final whole-branch review by a fresh agent; one fix pass; push `redesign`; ask the owner about `main` and the SQL.
