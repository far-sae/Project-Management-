/**
 * Credits: what the page and the server both know.
 *
 * The prices themselves are in the database (credit_costs, 228), one place for
 * the server, the mail worker and the edge functions. Here are only the names
 * of the actions that can be charged, and the words for them.
 */

export const CREDIT_ACTIONS = [
  "ai_short",
  "ai_big",
  "ai_agent_step",
  "ai_agent_web",
  "ai_assistant",
  "ai_chat",
  // No longer charged (meetings are free since migration 259). Kept so old
  // lines in the usage history still have a name.
  "meeting_minute",
  "email_sent",
  "email_check",
  "lead_found",
  "call_minute_home",
  "call_minute_abroad",
  "social_post",
  "social_ai",
  "social_research",
  "social_picture",
  "social_video_second",
  "phone_number_month_us",
  "phone_number_month_uk",
  "phone_check",
] as const;
export type CreditAction = (typeof CREDIT_ACTIONS)[number];

/** What each action is, in the words of the price list. */
export const CREDIT_LABEL: Record<CreditAction, string> = {
  ai_short: "AI short writing (email, reply, summary)",
  ai_big: "AI big document (proposal, agreement)",
  ai_agent_step: "One step of an AI agent",
  ai_agent_web: "An AI agent looking a company up on the web",
  ai_assistant: "AI agent: one answer with a plan of changes",
  ai_chat: "AI agent: one answer to a question",
  meeting_minute: "Meeting notes from a recording (no longer charged)",
  email_sent: "Email sent",
  email_check: "Deep check of one email address",
  lead_found: "One lead found",
  call_minute_home: "Call to the US or UK, per minute",
  call_minute_abroad: "Call to another country, per minute",
  social_post: "Post to one network",
  social_ai: "AI caption or improvement",
  social_research: "AI plan of the week or research",
  social_picture: "AI picture",
  social_video_second: "AI video, per second",
  phone_number_month_us: "US phone number, per month",
  phone_number_month_uk: "UK phone number, per month",
  phone_check: "Check of one phone number",
};

/** Actions that are no longer charged: never shown in the price list. */
export const RETIRED_CREDIT_ACTIONS: readonly CreditAction[] = ["meeting_minute"];

/** The one sentence a person sees when their team cannot pay for an action. */
export const OUT_OF_CREDITS_MESSAGE = "Your team is out of credits. Top up to continue.";

/** A call is priced by where the other phone is: the US and the UK at the home price. */
export function callAction(otherNumber: string): "call_minute_home" | "call_minute_abroad" {
  const n = String(otherNumber ?? "");
  return n.startsWith("+1") || n.startsWith("+44") ? "call_minute_home" : "call_minute_abroad";
}

/** A call is charged by the started minute. */
export function startedMinutes(seconds: number): number {
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 60) : 0;
}

/** my_credits(): the balance of the signed-in person's team, and what things cost. */
export type CreditsOverview = {
  /** Plan credits left this month. */
  plan: number;
  /** Bought credits left. They do not run out. */
  topup: number;
  balance: number;
  /** How many credits the plan gave this month. */
  planGrant: number;
  /** When the plan credits are filled up again. */
  periodEnd: string | null;
  tier: string;
  /** An account that never runs out. */
  unlimited: boolean;
  /** Whether an action is refused when the team cannot pay for it. */
  enforced: boolean;
  costs: Partial<Record<CreditAction, number>>;
};
