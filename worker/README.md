# Email sending worker

A persistent Node process that sends the email outbox. It replaces the Vercel
`/api/email/tick` route, which was removed together with its per-minute cron in
migration `156_mailbox_pool_and_worker.sql`.

> **It must be the only sender.** Two processes claiming from the same outbox is
> how a recipient receives the same message twice, and the daily limits, the
> warmup ramp and the send window are all enforced here rather than in the
> database. Run exactly one instance. Do not re-enable the `email_worker_minute`
> cron job, and do not restore `api/email/tick.ts`.

## What a cycle does

1. Reads `email_settings` and `mailbox_status` for every organisation.
2. Skips any organisation outside its send window — the queue simply waits.
3. Orders that organisation's sendable mailboxes least-recently-used first and
   gives each a slice of the cycle's budget, capped by what is left of its own
   effective limit for today (warmup included).
4. For each mailbox: decrypts its SMTP password, opens one connection, calls
   `claim_email_batch(mailbox, slice)`, and for each claimed row checks that the
   recipient's domain can receive mail, builds the message, sends it, settles it
   with a single `record_send_result(...)` call, then pauses a random interval
   before the next one.
5. Closes the connection and moves on to the next mailbox.

A mailbox whose credential cannot be read is skipped *before* anything is
claimed, so its share of the queue stays queued for a mailbox that can send it.

A claimed row that belongs to a sequence step past the first also gets
`In-Reply-To` and `References` naming the steps already sent to that person, so
the follow-up lands in the same conversation. The ids come from the rows
themselves: every Message-ID is derived as `<{email_messages.id}@{sender
domain}>`, so the thread is reconstructable without a header ever being stored.

A sequence email may carry words of its own in `email_message_content`
(migration 255): a manual email a person wrote in the Tasks tab, or a follow-up
replying to the subject of version B of an A/B test. Those words are used in
place of the step's. When a team switches clicks on (`email_settings.track_clicks`),
each web link in bulk and sequence mail is sent through a signed
`/api/email/click` address; the copy filed in the Sent folder keeps the links
as written.

## The other two loops

The same process runs two slower loops beside the sender. They share nothing
with it but the shutdown flag.

- **Inbox, every five minutes.** Reads each mailbox that has an `imap_host`,
  matches incoming senders against what the organisation sent recently, and
  records replies, auto-replies and bounces. An IMAP failure never touches the
  send path: reading a mailbox and sending from it are separate permissions at
  every provider.
- **Sequences, every minute.** Turns enrollments whose next step has fallen due
  into ordinary queued `email_messages` rows (or, for a call, a to-do, a
  LinkedIn reminder or a manual email, into a task for a person), and runs
  `reconcile_stalled_enrollments()` first. It never sends — the send loop above
  picks those rows up with the pool, the caps, the warmup, the window and the
  suppression list all applied as they are to any other message. See
  `docs/superpowers/deployment/email-worker-setup.md` for what a non-zero
  reconcile count means.

## Environment

| Variable | Required | Meaning |
|---|---|---|
| `SUPABASE_URL` | yes | The project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Service role key. The worker has no user session, so it cannot satisfy row level security any other way. Server-side only — never give it a `VITE_` prefix. |
| `INTEGRATION_TOKEN_KEY` | yes | 32-byte base64url AES-256-GCM key that the stored SMTP passwords are encrypted with. The same value the Vercel routes use, or the worker cannot decrypt what they wrote. |
| `EMAIL_UNSUBSCRIBE_SECRET` | yes | HMAC secret for one-click unsubscribe links. Must match `api/email/unsubscribe.ts`, or every link 401s. |
| `PUBLIC_SITE_URL` | yes | Public origin, no trailing slash, e.g. `https://taskcalendar.app`. Unsubscribe links are built from it. |
| `WORKER_INTERVAL_MS` | no | Pause between cycles. Default `15000`. |
| `WORKER_BATCH` | no | Messages per organisation per cycle. Default `50`. |

The worker refuses to start if a required variable is missing, naming it and
never printing its value.

## Running it

```bash
# from the repository root
npm run worker
```

This is the only supported way to run it — `worker/` has no `package.json`
of its own (see `docs/superpowers/deployment/email-worker-setup.md` for why:
it shares the pure email helpers in `src/lib/email` and the packages in the
root `package.json`, so it cannot be built or started as an isolated
folder). Runs `tsx`, so there is no build step. On Railway, use `npm run
worker` as the start command with Root Directory left at the repository
root, set the variables above, and keep the replica count at one.

### Shutdown

A redeploy sends `SIGTERM`. The worker stops at the next message boundary — it
checks between organisations, between mailboxes and between messages — settles
the message in flight, hands the rest of that mailbox's claimed batch back to the
queue, and exits. It takes no pacing pause on the way out, so what a shutdown
costs is the message already on the wire and nothing else: at worst the SMTP
socket timeout, 30 seconds. A batch of 50 with the default jitter runs up to
twenty minutes, which is why it does not wait for the cycle to end.

It is not instant, and it is not a guarantee. Anything that kills the process
outright — `SIGKILL`, an OOM kill, a shutdown grace period that expires while a
message is on the wire, or a **second** `SIGINT`/`SIGTERM`, which exits
immediately by design — leaves the rows that cycle had claimed in `sending`.
They are not lost: `claim_email_batch()` sweeps rows stuck there for more than
ten minutes and either settles them as `sent` (when a `provider_message_id`
proves delivery), retires them at three attempts, or returns them to the queue.
The cost is a delay of up to ten minutes, not a dropped message.

The residual risk runs the other way, and it is a duplicate rather than a loss:
a message SMTP already accepted, killed before `record_send_result()` could
store its `provider_message_id`, looks to the sweep exactly like one that never
went out, so it is requeued and sent again. The same shape reaches the queue
from a mail server that accepts a message and then drops the connection before
saying so.

The pathological ceiling on that is **three deliveries, not two**: the sweep
requeues such a row on each pass until the three-attempt budget is spent, and
each of those passes can be one that was killed the same way. Two is the wrong
number to plan around.

Three is a ceiling only because every one of those passes spends an attempt.
The attempt is restored for exactly one class of row — one this worker knows it
never offered to a server: the remainder of a batch abandoned after a mailbox
failure, a batch whose campaign bodies could not be read, and the rows still
unsent at shutdown. A connection error *after* something has gone out on that
connection is deliberately not in that class, however identical its error code
looks (nodemailer labels a socket that dies mid-DATA the same way it labels one
that never opened). Were it, a recipient whose gateway is merely slow would be
re-claimed with a full budget every cycle for as long as it stayed slow, and
this ceiling would not exist at all.

## Logs

One line per cycle that did something, plus up to five distinct failure reasons,
each naming the mailbox address that produced it. Passwords are never logged and
recipient lists are never logged; an idle worker logs its reason once, when it
changes, rather than on every cycle.
