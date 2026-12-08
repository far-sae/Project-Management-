import type { CallCountry } from "./numbers.js";

/** What the page and the calling server say to each other. */

/** How a call went, as the person who made it says. */
export const OUTCOMES = ["connected", "no_answer", "voicemail", "busy", "wrong_number"] as const;
export type CallOutcome = (typeof OUTCOMES)[number];

export const OUTCOME_LABEL: Record<CallOutcome, string> = {
  connected: "Spoke to them",
  no_answer: "No answer",
  voicemail: "Left a voicemail",
  busy: "Line was busy",
  wrong_number: "Wrong number",
};

/** Where a call stands: the provider's own words for it, kept short. */
export type CallStatus = "starting" | "ringing" | "completed" | "no_answer" | "busy" | "failed" | "canceled";

/** How a call that was not a conversation is written on the timeline, by how the line ended. */
export const STATUS_SENTENCE: Partial<Record<CallStatus, string>> = {
  no_answer: "No answer.",
  busy: "The line was busy.",
  failed: "The call did not connect.",
  canceled: "Hung up before it was answered.",
};

/** The outcomes a caller can pick that mean the lead was not spoken to. */
const NOT_SPOKEN_TO: CallOutcome[] = ["no_answer", "voicemail", "busy", "wrong_number"];

/**
 * True for the timeline entry of a call in which the lead was not spoken to
 * (nobody answered, busy, voicemail, wrong number). Such an entry is a record
 * that someone tried; it is not the lead getting in touch.
 *
 * Two kinds of entry are recognised: one the dialler wrote ("Called +44…. No
 * answer."), and one a person logged by hand with an outcome picked, which
 * begins with that outcome ("No answer. …"). Free text a person typed is
 * never judged.
 */
export function isUnansweredCallEntry(description: string): boolean {
  const summary = String(description ?? "").split("\n")[0];
  const outcomes = NOT_SPOKEN_TO.map((o) => `${OUTCOME_LABEL[o]}.`);
  if (outcomes.some((sentence) => summary === sentence || summary.startsWith(`${sentence} `))) return true;
  if (!/^Called \+\d/.test(summary)) return false;
  return [...Object.values(STATUS_SENTENCE), ...outcomes].some((sentence) => summary.includes(` ${sentence}`));
}

/** For the people who run the site, when the provider refused a call and gave no reason we could read (yet). */
export const NO_REASON_DETAIL = "The phone provider gave no reason here. It is in the provider's console, under Monitor, Logs, Errors.";

/** GET /api/voice/calls/<id>/result: why a call ended, as the phone provider reported it. */
export type CallResult = {
  /** False while the provider has not said how the call ended yet. */
  final: boolean;
  status: CallStatus;
  /** One plain sentence for the caller. Null when there is nothing to add. */
  sentence: string | null;
  /** What the provider itself said went wrong. For the people who run the site only. */
  detail: string | null;
};

/** GET /api/voice/setup */
export type VoiceSetup = {
  /** False while no phone provider setting exists at all: the Call button then works as it always did. */
  configured: boolean;
  /** True when a call can be placed. */
  ready: boolean;
  /** What is still missing, as one sentence, when configured but not ready. */
  problem: string | null;
  /**
   * Which countries this team can call from: its own numbers in use (and the site's own numbers
   * only for the site owner's own team). All false when no team was named.
   */
  numbers: Record<CallCountry, boolean>;
  /** Countries where the team's own number is paused until its month is paid. Absent on an older server. */
  paused?: Record<CallCountry, boolean>;
};

/** POST /api/voice/calls */
/**
 * A call is placed to a lead (`contactId`), to a company (`companyId`), or, from
 * the dialer, to any number for a workspace (`workspaceId` alone).
 */
export type StartCallInput = { contactId?: string; companyId?: string; workspaceId?: string; to: string; country?: CallCountry };
/** The pass a signed-in browser waits for call-backs with, and how many seconds it lasts. */
export type LinePass = { token: string; seconds: number };

export type StartedCall = {
  id: string;
  to: string;
  display: string;
  country: CallCountry;
  token: string;
  /** For a dialled number that turned out to be a lead's: the lead the call now belongs to. */
  contact: { id: string; name: string } | null;
};

/** POST /api/voice/calls/<id>/end */
export type EndCallInput = { outcome?: CallOutcome | null; note?: string; seconds?: number; answered?: boolean };

/** What a call leaves on the timeline entry it makes (crm_activities.metadata). */
export type CallActivityMeta = {
  callId: string;
  to: string;
  country: CallCountry;
  status: CallStatus;
  seconds: number;
  outcome: CallOutcome | null;
  recorded: boolean;
};

/** GET /api/voice/calls?workspaceId=<id>[&before=<time>]: the calls of a workspace, newest first. */
export type CallListItem = {
  id: string;
  /** When the call was placed. */
  at: string;
  status: CallStatus;
  seconds: number;
  outcome: CallOutcome | null;
  note: string;
  /** The number rung, in international form and as it is read. */
  to: string;
  display: string;
  country: CallCountry;
  recorded: boolean;
  /** The lead or the company the call was for; null when it has since been deleted. */
  contact: { id: string; name: string } | null;
  company: { id: string; name: string } | null;
  caller: { id: string; name: string };
  /** 'out': a call we placed. 'in': somebody called one of our numbers back. Absent on an older server: 'out'. */
  direction?: "out" | "in";
  /** Who took a call back. Null when nobody did, and for a call we placed. */
  answeredBy?: string | null;
};

/** Who takes the calls that come in, and how. */
export type CallBackPerson = { name: string; number: string };
export type CallBackSettings = {
  /** False until the database has been given the call-backs table (211). */
  ready: boolean;
  enabled: boolean;
  /** The people rung, in order. */
  people: CallBackPerson[];
  /** How long each phone rings before the next person is tried. */
  ringSeconds: number;
  /** The person who picks up presses a key to take the call, so a phone's voicemail cannot. */
  screen: boolean;
  /** Which of our numbers people can call back. */
  numbers: string[];
  /** After a save: whether the phone provider was told to send incoming calls here. Null when nothing was asked. */
  linked?: boolean | null;
  /** The address to give the phone provider by hand when `linked` is false. */
  address?: string;
};

/** The totals above the list: of the last `days` days, or of the chosen dates and times when `ranged`. */
export type CallSummary = { days: number; total: number; answered: number; seconds: number; ranged?: true };

/**
 * The people to choose from in "Called by" (team members who placed calls) and
 * "Received by" (names of team members who took call-backs). `caller=<id>|lead`
 * and `receiver=<name>|lead` keep the list to them.
 */
export type CallPeople = { callers: Array<{ id: string; name: string }>; receivers: string[] };

/** `count`: every call that fits the filters, on all pages; sent with the first page only. */
export type CallList = { calls: CallListItem[]; more: boolean; summary: CallSummary; people?: CallPeople; count?: number };

/** GET /api/voice/contacts/<id>/calls: the calls made to one lead, for a copy of that person's data. */
export type PersonCall = {
  id: string;
  at: string;
  to: string;
  status: string;
  outcome: string | null;
  seconds: number;
  note: string;
  /** True when a recording is kept. The recording itself is not part of the copy. */
  recorded: boolean;
};
export type PersonCalls = { calls: PersonCall[] };

// ── A team's own phone numbers (GET /api/voice/numbers) ────────────────────

/** One number the team bought. */
export type TeamNumber = {
  id: string;
  /** "+14155550132" */
  number: string;
  /** "+1 (415) 555-0132" */
  display: string;
  country: CallCountry;
  /** "unpaid": the team could not pay its month. It is not called from, and is given back on `keptUntil`. */
  status: "active" | "unpaid";
  /** One of the numbers the plan includes: it costs no credits. */
  included: boolean;
  /** Credits a month; 0 for a number of the plan. */
  cost: number;
  /** The end of the month that is paid for. */
  paidUntil: string;
  /** For an unpaid number: when it is given back if it stays unpaid. */
  keptUntil: string | null;
};

/** The business name and address a United Kingdom number needs. */
export type NumberAddress = { businessName: string; street: string; city: string; region: string; postalCode: string };

export const BUSINESS_TYPES = ["sole_trader", "company", "charity", "other"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/**
 * The business details a number of either country needs, given once per country.
 * `country` is where the business is (two letters, "GB", "US"); for a United Kingdom number it is "GB".
 */
export type NumberDetails = NumberAddress & {
  contactName: string;
  email: string;
  phone: string;
  /** Optional: "" when not given. */
  website: string;
  /** "" when not chosen yet (details given before these were asked for). */
  businessType: BusinessType | "";
  country: string;
  /** What the team will use the number for, in a few words. */
  useCase: string;
};

/** A team's request for a number, as the team sees it. "waiting" also while it is being bought. */
export type NumberRequestView = {
  id: string;
  number: string;
  display: string;
  country: CallCountry;
  /** Where the number is, as the phone company says ("San Francisco, CA"). */
  place: string;
  status: "waiting" | "approved" | "refused";
  /** Why it was refused, in the words of the people who run the site. */
  reason: string | null;
  /** When a similar number was bought in its place: that number. */
  boughtDisplay: string | null;
  askedAt: string;
  decidedAt: string | null;
};

/** One request, as the people who run the site see it (GET /api/voice/numbers/review). */
export type NumberReviewItem = Omit<NumberRequestView, "status"> & {
  status: "waiting" | "buying" | "approved" | "refused";
  organizationName: string;
  details: NumberDetails;
};
export type NumberReviewList = { requests: NumberReviewItem[] };

export type NumbersOverview = {
  numbers: TeamNumber[];
  /** How many numbers the plan includes. */
  included: number;
  /** How many the plan's owner holds, in all their organisations. */
  held: number;
  /** The plan sells numbers (Advanced, Premium). */
  mayBuy: boolean;
  /** The owner: only they give a number back. */
  canRelease: boolean;
  /** Credits a month for a number beyond the plan's own, by country. */
  cost: Record<CallCountry, number>;
  /** The most numbers one owner can hold. */
  max: number;
  /** The business details given for each country, or null. */
  details: Record<CallCountry, NumberDetails | null>;
  /** Whether a number of this country can be asked for now: every detail is there. */
  detailsDone: Record<CallCountry, boolean>;
  /** A number is asked for and checked first, not bought at once. */
  needsApproval: boolean;
  /** The team's requests, newest first. */
  requests: NumberRequestView[];
};

/** POST /api/voice/numbers: the number was bought, or a request for it was sent. */
export type NumberBuyAnswer = NumbersOverview & { outcome: "bought" | "requested" };

/** GET /api/voice/numbers/search */
export type NumberSearch = { numbers: Array<{ number: string; display: string; place: string }> };
