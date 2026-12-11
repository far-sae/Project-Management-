import type { BillingReads } from "./billing.js";
import type { ReminderBase } from "./core.js";
import type { CrmReads } from "./crm.js";
import type { DealReads } from "./deals.js";
import type { FollowUpReads } from "./followUps.js";
import type { ClockReads, HrDayReads } from "./hr.js";
import type { LeadReads } from "./leads.js";
import type { MeetingReads } from "./meetings.js";
import type { MoneyReads } from "./money.js";
import type { DayReads } from "./morning.js";
import type { SocialReads } from "./social.js";
import type { WaitingReads } from "./waiting.js";

/**
 * Everything the reminders read or write goes through this, so the rules can
 * be tested against the store in memory (fakeStore.ts) and run against
 * Supabase (supabaseStore.ts, service role only).
 *
 * It is made of parts: the groundwork every reminder uses (ReminderBase in
 * core.ts) and the reads of each reminder, kept beside its rules. A new
 * reminder adds its own reads interface here.
 */
export type ReminderStore = ReminderBase & CrmReads & FollowUpReads & DayReads & LeadReads & DealReads & MeetingReads & WaitingReads & MoneyReads & BillingReads & ClockReads & HrDayReads & SocialReads;
