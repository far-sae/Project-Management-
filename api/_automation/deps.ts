import type { Credits } from "../_credits/credits.js";
import type { MailDeps } from "../_signroom/mail.js";
import type { ShareBooking } from "../_booking/shareEmail.js";
import type { AutoClaude } from "./ai.js";
import type { AiChatStore } from "./aiChatStore.js";
import type { DraftStore } from "./drafts.js";
import type { ReplyLabelStore } from "./replyLabels.js";
import type { AutoStore } from "./store.js";
import type { ReminderStore } from "../_reminders/store.js";

/**
 * Everything the automation server needs from outside, in one object, so a
 * test can hand it a store in memory, a fake Claude and a fixed clock.
 */
export type AutoDeps = {
  store: AutoStore;
  /** The documents server's mail deps: agents' emails go out through its sendMail, with its limits and delivery log. Null when email cannot be sent at all. */
  mail: MailDeps | null;
  /** Null when ANTHROPIC_API_KEY is not set: everything that needs the AI then says so. */
  claude: AutoClaude | null;
  /**
   * The address a lead opens to stop all email from the organisation, or null
   * when one cannot be made (the unsubscribe secret or the site address is not
   * set). An agent's email then asks the lead to reply instead.
   */
  unsubscribeUrl?: (contactId: string) => Promise<string | null>;
  now?: () => Date;
  /** The team's credits: an agent's step and the assistant are charged to them. Nothing is charged when left out. */
  credits?: Credits;
  /** What the AI page's server reads to decide who may use which agent. The AI page is not available when left out. */
  aiChat?: AiChatStore;
  /** Where the labels of replies are kept (migration 276). Replies are not labelled when left out. */
  replyLabels?: ReplyLabelStore;
  /** The switch of the draft check, the business's facts and the kept translations (migration 280). The check does not run when left out. */
  drafts?: DraftStore;
  /**
   * What the reminders read and write (api/_reminders, migration 285): follow-ups, the morning summary, leads that
   * answered or wait, deals going cold. When left out, or before migration 285 is run, the follow-up reminders of
   * before go on as they were (followUps.ts).
   */
  reminders?: ReminderStore;
  /** What the ticket of a draft is signed with (draftTicket.ts). No draft is checked when left out. */
  draftSecret?: string;
  /** The Booking page's own store, for "Email this link" (../_booking/shareEmail.ts). The link cannot be emailed when left out. */
  booking?: ShareBooking;
  /** Keeps the function alive for work that goes on after the reply (Vercel's waitUntil when omitted). */
  keepAlive?: (work: Promise<unknown>) => void;
};

export const nowOf = (deps: Pick<AutoDeps, "now">): Date => (deps.now ? deps.now() : new Date());
