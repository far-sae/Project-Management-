# Plans, seats and credits: design

Approved by the owner in chat on 2026-12-04 ("go with all of it in this order").

## Why

TaskCalendar becomes a paid product. Some actions cost the site real money at
an outside provider (AI, calls, finding leads, AI pictures and video). A plan
gives a team a number of seats and a number of credits each month; credits pay
for those actions; more can be bought as top-ups.

## Goals

- Four plans with seat limits and monthly credits.
- One shared credits wallet per paying account, charged on the server.
- Top-ups that never expire.
- Buying phone numbers on the Calls page.
- Email counts (delivered, replied, bounced, failed, spam, not sent; active, paused) and warm-up counts.
- A usage page for the owner.

## Not goals

- Charging for things the site does not pay for per use and that are not in the cost table (notifications, signing emails, meetings).
- Per-person credit limits (maybe later).
- Automatic top-up (maybe later).

## Must never happen

- A person gives themselves a plan, seats or credits from the browser.
- A provider outage or a database part that has not been run yet stops the product: when the credits store cannot be reached, the action goes ahead and the failure is logged.
- A customer is blocked for being out of credits before there is a way to buy more.
- One action is charged twice (a webhook that arrives twice, a retry).

## Plans (GBP, per month; a year costs ten months)

| | Starter | Basic | Advanced | Premium |
|---|---|---|---|---|
| Price | free | £9 | £49 | £129 |
| Seats | 2 | 3 | 10 | 25 |
| Extra seat | – | – | £4.99 | £3.99 |
| Credits each month | 50 | 1,000 | 5,000 | 15,000 |
| Projects | 3 | no limit | no limit | no limit |
| CRM, Calls, Social | – | – | yes | yes |
| Email campaigns | – | yes | yes | yes |
| Mailboxes | – | 1 | 5 | 20 |
| Warm-up | – | 1 mailbox | all | all |
| Phone numbers included | – | – | 1 | 3 |

Trial: 14 days of Advanced with 500 credits, then Starter.

Seats: a full plan takes no new member. People already in the team stay when
the plan becomes smaller; nobody new joins until the team is under the limit.

## Credits

- One credit is about one penny. The wallet belongs to the account that pays (the organisation's owner); everybody in the team spends from it.
- Plan credits are set to the plan's number at the start of each month of the plan. What is left is not carried over.
- Top-up credits never expire and are spent only when the plan credits are gone. Packs: 1,000 for £12, 5,000 for £50, 20,000 for £180.
- Out of credits: the action is refused with "Your team is out of credits. Top up to continue." The owner is told at 80% and at 100% used.
- Amounts have up to two decimals (one email is 0.1). Screens show whole credits, rounded down.

### What an action costs

| Key | Action | Credits |
|---|---|---|
| `ai_short` | AI short writing (email, reply, summary, questions, receipt, find-leads help) | 4 |
| `ai_big` | AI big document (agreement or proposal draft, automation assistant) | 30 |
| `ai_agent_step` | One step of an AI agent (also in a test run) | 6 |
| `meeting_minute` | Meeting notes from a recording, per started minute | 1 |
| `email_sent` | One campaign email accepted by the mail server | 0.1 |
| `email_check` | One address checked by the outside checker | 1 |
| `lead_found` | One lead returned by Find leads | 40 |
| `call_minute_home` | Call minute, the other phone in the US or UK | 5 |
| `call_minute_abroad` | Call minute, the other phone anywhere else | 10 |
| `social_post` | One post published to one network | 1 |
| `social_ai` | AI caption, improvement or brief for Social | 4 |
| `social_research` | AI plan of the week, study of pages, trends or reading a site for Social | 20 |
| `social_picture` | One AI picture | 10 |
| `social_video_second` | One second of AI video | 20 |
| `phone_number_month_us` | One bought US phone number, per month | 300 |
| `phone_number_month_uk` | One bought UK phone number, per month | 500 |

Free: emails that bounce, fail or are not sent; warm-up emails; the site's own
address check; call recordings.

These numbers were checked against provider prices on 2026-12-04
(`2026-12-04-credit-cost-check.md`). Eight were raised or added, with the
owner's yes; the table above is the result.

## What is wrong today (found 2026-12-04) and must be put right

1. The browser may insert and update its own `subscriptions` row (migration 002), so a person can set any plan.
2. No limit is checked on the server: the caps of migration 122 were dropped by 143.
3. The browser's limit checks let the owner and every member through.
4. The Stripe webhook writes a new purchase as "basic" whatever was bought, and trusts a plan name sent by the browser.
5. Buying an extra seat is recorded as a change of plan.
6. The trial is created and ended by the browser only.

## The five pieces, in order

1. **Credits wallet.** The wallet, the ledger, the cost table, charging at every paid action, the balance in the app, and the `subscriptions` row made server-owned (fault 1 and 6). Goes live counting only: nothing is refused until the switch is turned.
2. **Plans, seats and Stripe.** The notices to the owner at 80% and 100% used, new prices, the plan taken from the price paid (faults 4, 5), seat limits on the server (faults 2, 3), extra seats, monthly refill from Stripe, top-ups, then the switch to refusing.
3. **Buy numbers.** Numbers per organisation on the Calls page, 300 credits a month each beyond those in the plan.
4. **Email counts.** The counts above, spam detection, "not sent" for out of credits, a bounce gives the 0.1 back.
5. **Usage page.** Where the credits went, by person and by area.

Each piece has its own build plan in `docs/superpowers/plans/`.

## Decisions made by the builder (not asked)

- The wallet is one per paying account, also when that account owns several organisations.
- An account with lifetime access (no Stripe subscription, a period end after 2090) has a wallet that never runs out; its use is still written down.
- Calls that come in are connected also when the team is out of credits (a lead is not turned away); the minutes are written down as owed.
- Costs and plan amounts live in the database, one place for the server, the worker and the edge functions. A re-run of the set-up file never overwrites a cost that was changed by hand.
- The wallet's rules are tested against a real Postgres in memory (`@electric-sql/pglite`, tests only).
