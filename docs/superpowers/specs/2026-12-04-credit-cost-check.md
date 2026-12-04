# Credit costs checked against provider prices

Checked 2026-12-04 at the providers' official price pages. 1 USD = 0.7723 GBP
(x-rates.com, 4 Dec 2026). One credit is taken as 1p (the plans sell a credit
for 0.86p to 0.98p, the top-ups for 0.9p to 1.2p).

The rule: an action whose cost to the site is above 60% of its price is raised,
with the owner's yes. The owner said yes to the "New" column on 2026-12-04.

| Action key | Was | Cost to the site for one unit | New |
|---|---|---|---|
| `ai_short` | 2 | about 1.5p (2k tokens in, 600 out at $4/$20 per million); up to 5p at the 3,000-token limit | **4** |
| `ai_big` | 20 | about 10.5p (4k in, 6k out); up to 26p at the 16,000-token limit | **30** |
| `ai_agent_step` | 3 | about 2.2p; 6p to 10p when the step looks things up on the web ($0.01 a search plus what it reads) | **6** |
| `social_ai` (caption, improvement, brief) | 2 | 1.5p to 4p | **4** |
| `social_research` (week plan, study of pages, trends, reading a site) — new key | 2 | 6p to 12p | **20** |
| `lead_found` | 25 | about 21.6p ($0.28 a record: $98 for 350 on the Pro plan; no per-record price is printed) | **40** |
| `social_video_second` | 10 | 11.6p with voice (15 provider credits at $0.01), 7.7p without | **20** |
| `phone_number_month_uk` — new key | 300 | about 270p ($3.50) | **500** |
| `phone_number_month_us` — new key (was `phone_number_month`) | 300 | about 89p ($1.15) | 300 |
| `call_minute_home` | 5 | 1.6p to a US number, 1.7p to a UK landline, 2.9p to a UK mobile (browser leg $0.004 + the call + recording $0.0025) | 5 |
| `call_minute_abroad` | 10 | 4.7p for a call-back sent on to an Indian mobile (incoming $0.0085 + $0.0496 + recording) | 10 |
| `meeting_minute` | 1 | 0.46p ($0.006) | 1 |
| `email_check` | 1 | 0.3p on the smallest pack ($39 for 10,000) | 1 |
| `social_post` | 1 | 0.77p at most (a plan of $10 for 1,000 posts; posting straight to a network costs nothing) | 1 |
| `social_picture` | 10 | 0.77p (1 provider credit) | 10 |
| `email_sent` | 0.1 | nothing per email (the customer's own mailbox) | 0.1 |

## Open risk

`call_minute_abroad` is one price for every country outside the US and UK. A
call-back sent on to a phone in a costly country (some are above $0.20 a
minute; an Indian landline is 5.4p) can cost more than its 10 credits. The
countries that can be called at all are set in the phone provider's own
settings; only the countries in use should be switched on there. A price per
country belongs to piece 3 (buying numbers).

## Where the prices were read

- Calls: twilio.com/en-us/voice/pricing/us, /gb, /in ("current as of October 2026")
- AI: platform.claude.com/docs/en/about-claude/pricing; developers.openai.com/api/docs/pricing
- Leads: peopledatalabs.com/pricing/person
- Address check: millionverifier.com/#pricing
- Pictures and video: docs.dev.runwayml.com/guides/pricing
- Posting: postforme.dev/pricing
