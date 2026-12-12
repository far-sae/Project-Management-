/**
 * The AI page (/ai): what the page and the server both know.
 *
 * A person chats with agents. Each agent knows one part of the app. The page
 * reads that part with the person's own sign-in (so they only ever see what
 * they may see), sends it to the server as data, and the server asks the AI.
 * The AI answers in words and, when something should change, with a plan:
 * a list of changes from a fixed list. Nothing is changed by the server. The
 * page shows the plan, and only after "Yes, do it" makes the ticked changes
 * itself, with the person's own sign-in.
 */
import { VIDEO_LENGTHS, VIDEO_SECONDS, VOICE_MAX_SECONDS } from "../../_social/shared/autopilot.js";
import { ABOUT_MAX } from "../../_social/shared/compose.js";

export type AgentId = "projects" | "sales" | "email" | "social" | "hr" | "money" | "reports";

/** The page an agent works in, as the owner opens or closes it on the Team page. Null: everybody. */
export type AgentArea = "dashboard" | "crm" | "email" | "social" | null;

/** Every change an agent may plan. */
export const AI_ACTION_KINDS = [
  "create_workspace",
  "create_project",
  "update_project",
  "delete_project",
  "create_task",
  "update_task",
  "add_comment",
  "delete_task",
  "create_lead",
  "update_lead",
  "add_note",
  "add_follow_up",
  "create_deal",
  "move_deal",
  "update_deal",
  "plan_meeting",
  "email_lead",
  "complete_follow_up",
  "delete_lead",
  "draft_template",
  "draft_campaign",
  "leave_request",
  "decide_leave",
  "draft_invoice",
  "add_expense",
  "add_income",
  "create_pay_run",
  "draft_agreement",
  "invite_person",
  "set_person_role",
  "set_person_page",
  "create_company",
  "log_call",
  "draft_quote",
  "record_payment",
  "update_company",
  "draft_social_post",
  "make_media",
  "schedule_social_post",
] as const;
export type AiActionKind = (typeof AI_ACTION_KINDS)[number];

/** Changes that delete something: shown in red, and only for a person the owner left "Delete" open for. */
export const DELETE_KINDS: readonly AiActionKind[] = ["delete_task", "delete_lead", "delete_project"];
/**
 * Changes that cannot be taken back, or that reach further than they look:
 * every delete, an email that goes out (to a lead, or an invitation), a
 * payment (its receipt is kept for good), the company's own settings (the
 * currency and the time zone of everything new), and a social post that goes
 * out (now or at a time on the calendar). In the plan they are in red and
 * start unticked, so none of them happens by pressing "Yes, do it" alone.
 */
export const CAREFUL_KINDS: readonly AiActionKind[] = [...DELETE_KINDS, "email_lead", "invite_person", "record_payment", "update_company", "schedule_social_post"];

export type AgentDef = {
  id: AgentId;
  name: string;
  /** A colour for the agent's avatar and card. */
  color: string;
  /** The name of its icon (the page maps it to a picture). */
  icon: "folder-kanban" | "handshake" | "mail" | "megaphone" | "user-check" | "wallet" | "bar-chart";
  /** What it does, in one short line. */
  line: string;
  /** What the card says while the agent reads. */
  reading: string;
  area: AgentArea;
  /** The changes it may plan. Empty: it only answers. */
  kinds: readonly AiActionKind[];
};

export const AGENTS: readonly AgentDef[] = [
  {
    id: "projects", name: "Projects", color: "#2563eb", icon: "folder-kanban",
    line: "Projects, tasks, dates and people: invites, roles and pages.", reading: "Reading your projects…", area: "dashboard",
    kinds: [
      "create_workspace", "create_project", "update_project", "delete_project", "create_task", "update_task", "add_comment", "delete_task",
      "invite_person", "set_person_role", "set_person_page",
    ],
  },
  {
    id: "sales", name: "Sales", color: "#16a34a", icon: "handshake",
    line: "Leads, deals, companies, calls, quotes, meetings, emails to a lead.", reading: "Checking the CRM…", area: "crm",
    kinds: [
      "create_lead", "update_lead", "add_note", "add_follow_up", "create_deal", "move_deal", "update_deal", "plan_meeting", "email_lead", "complete_follow_up", "delete_lead",
      "create_company", "log_call", "draft_quote",
    ],
  },
  {
    id: "email", name: "Email", color: "#9333ea", icon: "mail",
    line: "Email templates and campaigns as drafts. It never sends.", reading: "Reading your email…", area: "email",
    kinds: ["draft_template", "draft_campaign"],
  },
  {
    // The home of social posts, reels and pictures. It posts nothing by itself: a post goes out only after the person's yes.
    id: "social", name: "Social", color: "#0891b2", icon: "megaphone",
    line: "Writes posts, makes pictures and reels, plans your social calendar and explains how your posts did.", reading: "Reading your social media…", area: "social",
    kinds: ["draft_social_post", "make_media", "schedule_social_post"],
  },
  {
    id: "hr", name: "HR", color: "#ea580c", icon: "user-check",
    line: "Leave, hours, pay runs and documents. It can decide leave.", reading: "Reading leave and hours…", area: null,
    kinds: ["leave_request", "decide_leave", "create_pay_run"],
  },
  {
    id: "money", name: "Money", color: "#0d9488", icon: "wallet",
    line: "Invoices, payments, agreements, expenses, settings. It never sends.", reading: "Reading your invoices…", area: "crm",
    kinds: ["draft_invoice", "draft_agreement", "add_expense", "add_income", "record_payment", "update_company"],
  },
  {
    id: "reports", name: "Reports", color: "#db2777", icon: "bar-chart",
    line: "Answers questions with numbers from your data.", reading: "Counting the numbers…", area: null,
    kinds: [],
  },
];

export const AGENT_IDS: readonly AgentId[] = AGENTS.map((a) => a.id);
export const isAgentId = (v: unknown): v is AgentId => typeof v === "string" && (AGENT_IDS as readonly string[]).includes(v);
export const agentOf = (id: AgentId): AgentDef => AGENTS.find((a) => a.id === id) as AgentDef;

/** The Team page switch for the whole AI page ("AI page (chat with agents)"). */
export const AI_PART = "action_ai";

/**
 * The Team page switch of each agent ("AI · Projects"…). An agent is there for
 * a person only when the AI page is on, its own switch is on, and the person
 * may use its part of the app anyway. For a member and a viewer every switch is
 * off until it is given (a row 'use'); for an admin on until closed ('off').
 * The database knows the same keys: 262_ai_access_by_admins.sql, and
 * 291_ai_social_agent.sql for the Social agent.
 */
export const AGENT_PARTS: Readonly<Record<AgentId, string>> = {
  projects: "ai_projects",
  sales: "ai_sales",
  email: "ai_email",
  social: "ai_social",
  hr: "ai_hr",
  money: "ai_money",
  reports: "ai_reports",
};
export const agentPart = (id: AgentId): string => AGENT_PARTS[id];
/** Every AI switch: the AI page and one for each agent. */
export const AI_KEYS: readonly string[] = [AI_PART, ...AGENT_IDS.map((id) => AGENT_PARTS[id])];
/** The agents a viewer can ever have: they only look, so the ones that read projects and count. */
export const VIEWER_AGENTS: readonly AgentId[] = ["projects", "reports"];

// ── the request ─────────────────────────────────────────────────────────────

/** Longest message a person may write. */
export const AI_CHAT_MESSAGE_MAX = 2000;
/** Most earlier messages sent with a turn, and the longest of each. */
export const AI_CHAT_HISTORY_MAX = 10;
export const AI_CHAT_HISTORY_TEXT_MAX = 2000;
/** The data the page read: at most this many sections, lines in one, characters in one line, and characters in all. */
export const AI_DATA_SECTIONS_MAX = 20;
export const AI_DATA_LINES_MAX = 400;
export const AI_DATA_LINE_MAX = 600;
export const AI_DATA_CHARS_MAX = 150_000;
/** Most changes in one agent's plan. */
export const AI_CHAT_MAX_ACTIONS = 40;

/** One part of what the page read, such as the projects: its name (small letters and _) and one line per thing. */
export type AiDataSection = { name: string; lines: string[] };

/** POST /api/automation/ai/turn: one agent's turn. */
export type AiTurnRequest = {
  organizationId: string;
  /** The workspace the person is in, or null (a new account may have none yet). */
  workspaceId: string | null;
  agent: AgentId;
  message: string;
  /** The conversation so far, oldest first. */
  history: Array<{ role: "user" | "assistant"; text: string }>;
  data: AiDataSection[];
  /** The person's time zone (IANA), so "next Friday" is their Friday. */
  timeZone: string;
};

// ── the answer ──────────────────────────────────────────────────────────────

/**
 * A change as the AI wrote it: refs (P1, T3, L2…) and plain values. The page
 * turns each into a real change with ids (src/lib/aiChat/plan.ts); anything
 * that does not fit is left out with a note. "A1" means the first change of
 * the same plan (a task in a project the plan makes).
 */
export type RawAction =
  | { type: "create_workspace"; name: string }
  | { type: "create_project"; name: string; description: string | null; workspace: string | null }
  | { type: "update_project"; project: string; name: string | null; description: string | null }
  | { type: "delete_project"; project: string }
  | { type: "create_task"; project: string; title: string; description: string | null; status: string | null; due_date: string | null; assignee: string | null; priority: "low" | "medium" | "high" | null }
  | { type: "update_task"; task: string; title: string | null; status: string | null; due_date: string | null; assignee: string | null; priority: "low" | "medium" | "high" | null }
  | { type: "add_comment"; task: string; text: string }
  | { type: "delete_task"; task: string }
  | { type: "create_lead"; first_name: string; last_name: string | null; email: string | null; phone: string | null; job_title: string | null; company: string | null; notes: string | null }
  | { type: "update_lead"; lead: string; status: string | null; job_title: string | null; email: string | null; phone: string | null }
  | { type: "add_note"; lead: string; text: string }
  | { type: "add_follow_up"; lead: string | null; title: string; due_date: string | null }
  | { type: "create_deal"; name: string; lead: string | null; value: number | null; currency: string | null; stage: string | null }
  | { type: "move_deal"; deal: string; stage: string }
  | { type: "update_deal"; deal: string; name: string | null; value: number | null; close_date: string | null }
  | { type: "plan_meeting"; lead: string; title: string; date: string; time: string; minutes: number | null }
  | { type: "email_lead"; lead: string; subject: string; body: string }
  | { type: "complete_follow_up"; follow_up: string }
  | { type: "decide_leave"; leave: string; decision: "approved" | "rejected"; note: string | null }
  | { type: "add_expense"; title: string; amount: number; currency: string | null; date: string | null; category: string | null; vendor: string | null }
  | { type: "add_income"; title: string; payer: string; amount: number; currency: string | null; date: string | null; method: string | null; reference: string | null }
  | { type: "delete_lead"; lead: string }
  | { type: "draft_template"; name: string; subject: string; body: string }
  | { type: "draft_campaign"; name: string; subject: string; body: string }
  | { type: "leave_request"; leave_type: "annual" | "sick" | "unpaid" | "other"; start_date: string; end_date: string; half_day: boolean; reason: string | null }
  | { type: "create_pay_run"; period_start: string; period_end: string; pay_date: string | null; notes: string | null; person?: string | null }
  | { type: "draft_agreement"; customer: string | null; customer_name: string | null; customer_email: string | null; agreement_type: string; title: string | null; brief?: string | null }
  | { type: "invite_person"; email: string; project: string; project_role: "admin" | "member" | "viewer"; team_role: "admin" | "member" | "viewer" | null }
  | { type: "set_person_role"; person: string; role: "admin" | "member" | "viewer" }
  | { type: "set_person_page"; person: string; page: string; open: boolean }
  | { type: "create_company"; name: string; website: string | null; email: string | null; phone: string | null; industry: string | null }
  | { type: "log_call"; lead: string; summary: string; outcome: "connected" | "no_answer" | "voicemail" | "busy" | "wrong_number" | null; date: string | null }
  | { type: "draft_quote"; deal: string; title: string | null }
  | { type: "record_payment"; invoice: string; amount: number | null; date: string | null; method: string | null; reference: string | null }
  | { type: "update_company"; name: string | null; currency: string | null; time_zone: string | null }
  | { type: "draft_social_post"; title: string; text: string }
  /**
   * A draft on the calendar, or posted now. `post`: a draft (SP1) or one this
   * plan writes (A1). `accounts`: account refs with commas (SA1, SA2), or null
   * for every connected account. `date` and `time` null: now.
   */
  | { type: "schedule_social_post"; post: string; accounts: string | null; date: string | null; time: string | null }
  /** A reel (a short video) or a picture made with AI. `seconds`: 8, 15, 20 or 30 for a video, 0 for a picture. */
  | { type: "make_media"; media: "video" | "image"; seconds: number; speaks: boolean; about: string; caption: string }
  | {
      type: "draft_invoice";
      /** A lead (L1), or null with a name and an email for somebody who is not a lead. */
      customer: string | null; customer_name?: string | null; customer_email?: string | null;
      currency: string | null; notes: string | null; lines: Array<{ description: string; quantity: number; price: number }>;
    };

export type AiTurnReply = {
  /** The answer to the person, in short plain words. */
  reply: string;
  /** One short question when it is not clear what to do; nothing is planned then. */
  question: string | null;
  actions: RawAction[];
  /** How many changes the AI wrote that were not of the allowed kinds or shape. */
  dropped: number;
};

// ── a reel or a picture ─────────────────────────────────────────────────────

/**
 * "Make a reel for me": the Social agent plans it, the person says yes, and
 * the page has the AI Studio of Social media write the post and make the
 * video or picture. It is for the owner, Org admins, and a member who has the
 * AI page, the Social agent and Social media. Everybody else reads this one
 * sentence, from the server and from the page.
 */
export const MEDIA_CLOSED_MESSAGE = "Making reels is for people with the Social agent and Social media. Ask the owner on the Team page.";
/** Most reels and pictures in one plan: each one costs credits. */
export const MEDIA_PER_PLAN_MAX = 3;
/** The longest caption idea kept. */
export const MEDIA_CAPTION_MAX = 300;

/** What to make, checked: a video of one of the Studio's lengths (a voice only up to eight seconds), or a picture. */
export type MediaAsk = { media: "video" | "image"; seconds: number; speaks: boolean; about: string; caption: string };

/**
 * What the AI wrote about a reel or a picture, checked and cut to size. What a
 * person typed and what the AI wrote are data: only a kind from the list, a
 * length from the list and words of the length the Studio takes go on. Null
 * when there is nothing to make.
 */
export function mediaAskOf(a: { media?: unknown; seconds?: unknown; speaks?: unknown; about?: unknown; caption?: unknown }): MediaAsk | null {
  const line = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max).trim() : "");
  const caption = line(a.caption, MEDIA_CAPTION_MAX);
  const about = line(a.about, ABOUT_MAX) || caption;
  if (!about) return null;
  if (a.media === "image") return { media: "image", seconds: 0, speaks: false, about, caption };
  if (a.media !== "video") return null;
  const asked = typeof a.seconds === "number" && Number.isFinite(a.seconds) && a.seconds > 0 ? a.seconds : VIDEO_SECONDS;
  // The nearest of the Studio's lengths; between two, the shorter one (it costs less).
  const seconds = [...VIDEO_LENGTHS].sort((x, y) => Math.abs(x - asked) - Math.abs(y - asked) || x - y)[0];
  return { media: "video", seconds, speaks: a.speaks === true && seconds <= VOICE_MAX_SECONDS, about, caption };
}

/** "make a reel", "make me a 15 second video for Instagram", "create a picture post": the thing asked for comes right after the verb. */
const MEDIA_ASK = new RegExp(
  "\\b(?:make|create|generate|produce)\\b(?: (?:me|us))?(?: (?:an?|the|one|some|another))?"
  + "(?: (?:new|short|quick|nice|good|cool|ai|promo|social(?: media)?|instagram|tiktok|facebook|youtube|\\d+[- ]?(?:s|secs?|seconds?)))*"
  + " (?:reels?|videos?|clips?|pictures?(?: posts?)?|images?|photos?)\\b(?! (?:calls?|meetings?|chats?|tasks?|projects?)\\b)",
);
/** Before it, these make it a thing to do later ("a task to make a video"), not a reel to make now. */
const MEDIA_LATER = /\b(tasks?|to-?dos?|reminders?|follow[- ]?ups?)\b[^.?!]{0,30}\bto$/;

/** The words of a message that ask for a reel or a picture to be made now, or null. */
function mediaPhrase(text: string): string | null {
  const m = MEDIA_ASK.exec(text);
  if (!m) return null;
  return MEDIA_LATER.test(text.slice(0, m.index).trim()) ? null : m[0];
}

const plainText = (message: string): string => message.toLowerCase().replace(/\s+/g, " ").trim();

/** Whether a message asks for a reel, a video or a picture to be made. */
export const asksForMedia = (message: string): boolean => mediaPhrase(plainText(message)) !== null;

/** Whether it asks for that and for no other part of the app (so one answer is the whole answer). */
export function mediaOnly(message: string): boolean {
  const text = plainText(message);
  const phrase = mediaPhrase(text);
  if (!phrase) return false;
  const rest = text.replace(phrase, " ").replace(CUSTOMER_MENTION, " ");
  return !(["projects", "sales", "email", "hr", "money"] as const).some((id) => WORDS[id].test(rest));
}

// ── which agent ─────────────────────────────────────────────────────────────

const WORDS: Record<Exclude<AgentId, "reports">, RegExp> = {
  // The people of the team are Projects' too: invitations, roles and the pages one person sees.
  projects: /\b(projects?|tasks?|boards?|columns?|deadlines?|milestones?|sprints?|workspaces?|kanban|to-?dos?|assign(ed|ee)?|overdue tasks?|invit(e|es|ed|ing|ations?)|roles?|org admins?|admins?|viewers?|team ?mates?)\b/,
  // A quote is made from a deal, so it is Sales'. A call written down goes on a lead's timeline.
  sales: /\b(leads?|deals?|crm|clients?|customers?|prospects?|follow[- ]?ups?|pipeline|sales|compan(y|ies)|contacts?|call ?backs?|quotes?|quotations?|(a|the|my|our|this|that|phone|sales) calls?|calls? (with|to|from)|phoned|rang)\b/,
  email: /\b(e-?mails?|campaigns?|templates?|newsletters?|sequences?|subject lines?|mail ?outs?)\b/,
  // Social media: posts, reels, the platforms, the calendar of posts, how posts did, the autopilot and trends.
  // A bare "post" is a verb too ("post the job"), so only "posts" and "a/the/my… post" count.
  social: /\b(social( media)?|posts|(a|the|this|that|my|our|new|next|instagram|facebook|linkedin|tiktok|youtube|x|twitter) post|posting|reels?|captions?|hashtags?|instagram|facebook|linkedin|tiktok|youtube|twitter|autopilot|trending|trends|followers?)\b/,
  // Pay is asked for in many words: every one of them is HR's (a pay run, and the payslips made from it).
  hr: /\b(leave|holidays?|vacations?|days? off|time off|sick|hours|timesheets?|clock(ed)? (in|out)|attendance|worked|annual leave|pay ?slips?|payroll|pay ?runs?|pay periods?|salar(y|ies)|wages?|overtime|employees?|staff|documents?|passports?|visas?|certificates?)\b/,
  money: /\b(invoices?|invoiced|inv-?\d+|payments?|paid|unpaid|money|revenue|income|currenc(y|ies)|bills?|billing|receipts?|agreements?|contracts?|ndas?|statements? of work|engagement letters?|expenses?|proposals?|time ?zones?)\b/,
};

/**
 * Words that settle it. A request about a page for one person names the page
 * ("the CRM page", "the Calls page"), and one about the company's own settings
 * says "company": counted as plain words those would send it to Sales, which
 * cannot do it. So these phrases are read first; each gives the request to its
 * agent and is then taken out, so the words inside it are not counted again.
 */
const DECIDES: ReadonlyArray<readonly [RegExp, Exclude<AgentId, "reports">]> = [
  // "give Dana the CRM page", "close the Calls page for Sam", "open the Email page for Priya".
  [/\b(give|open|close|hide|show|take away|switch (on|off)|turn (on|off))\b[^.?!]{0,60}\bpages?\b( (for|to|from) [^.?!]{1,40})?/, "projects"],
  [/\bpage access\b|\baccess to the [^.?!]{1,30} page\b/, "projects"],
  // "make Dana an admin", "change the role of Dana to member".
  [/\b(make|made|set)\b[^.?!]{1,40}\b(an? )?(org |team )?(admin|member|viewer)\b/, "projects"],
  [/\b(change|set)\b[^.?!]{0,20}\broles?\b[^.?!]{0,60}/, "projects"],
  // The company's own settings, not a company in the CRM.
  [/\b(company|organi[sz]ation|business|team)('s)? (currency|name|settings|time ?zone)\b|\b(rename|name of) (the|our|my) (company|organi[sz]ation|business)\b/, "money"],
  [/\b(our|the|my) (currency|time ?zone)\b/, "money"],
];
const REPORT_WORDS = /\b(how many|how much|reports?|totals?|summary|summari[sz]e|numbers|stats|statistics|average|count|compare|trend)\b/;
const ACTION_WORDS = /\b(create|make|add|new|move|assign|change|update|rename|delete|remove|draft|write|set|mark|schedule|book|plan|put|prepare|request|ask for|log|close)\b/;
const QUESTION_START = /^(how|what|which|who|when|where|why|is|are|does|did|can|could|show|list|tell)\b/;

/** A customer named only as who something is for: "for the client", "to my customer", "from the lead". */
const CUSTOMER_MENTION = /\b(for|to|of|with|from|by)\s+(?:(?:the|my|our|a|an|this|that|her|his|their)\s+)?(leads?|clients?|customers?|compan(?:y|ies)|contacts?|prospects?)\b/g;

/** A message that opens like an order ("create…", "please add…"): a new request, not an answer. */
const REQUEST_START = new RegExp(`^(?:(?:please|can you|could you|now|then|also|and)\\s+)*${ACTION_WORDS.source.replace(/^\\b/, "")}`);

/** Where the conversation stands: who worked on the last answer, and who of them asked the person something. */
export type RouteBefore = { agents: readonly AgentId[]; asked: readonly AgentId[] };

/**
 * The agents for a message when the person left it on Auto: the parts of the
 * app it is about. A question that is not about one part goes to Reports;
 * anything that names nothing goes to Projects. At most three, and only of
 * `available` (the person's own); the first available one when none fits.
 *
 * In a conversation (`before`) the agent that is working on it goes on:
 * - an agent asked something ("which Dana?"): the next message is its answer
 *   and goes back to it, whatever words are in it ("this email …" is not for
 *   the Email agent). Only a new request that plainly belongs to another part
 *   leaves the question.
 * - nobody asked, and the message names no part ("do the same for Tom"): the
 *   agents of the last answer take it, not Projects.
 */
export function routeAgents(message: string, available: readonly AgentId[], before?: RouteBefore): AgentId[] {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  const open = (id: AgentId) => available.includes(id);
  // The phrases that settle it are read first and taken out; the plain words are counted in what is left.
  const settled = new Map<AgentId, number>();
  let rest = text;
  // "Make a reel…" is the Social agent's, whatever else the sentence names (Instagram, the offer, who it is for).
  const media = mediaPhrase(rest);
  if (media) {
    settled.set("social", 10);
    rest = rest.replace(media, " ");
  }
  for (const [phrase, id] of DECIDES) {
    if (!phrase.test(rest)) continue;
    settled.set(id, (settled.get(id) ?? 0) + 10);
    rest = rest.replace(phrase, " ");
  }
  // "An invoice for the client Harbour Dental": the customer is only who the paper is for, which is not work for
  // Sales. So where the message is about money, a customer named after "for", "to", "from"… is not counted for Sales.
  const forSales = WORDS.money.test(rest) || media ? rest.replace(CUSTOMER_MENTION, " ") : rest;
  const scored = (Object.keys(WORDS) as Array<keyof typeof WORDS>)
    .map((id) => {
      const read = id === "sales" ? forSales : rest;
      return {
        id,
        hits: (read.match(new RegExp(WORDS[id].source, "g")) ?? []).length + (settled.get(id) ?? 0),
        at: settled.has(id) ? -1 : read.search(WORDS[id]),
      };
    })
    .filter((s) => s.hits > 0 && open(s.id))
    .sort((a, b) => b.hits - a.hits || a.at - b.at)
    .map((s) => s.id as AgentId);

  const askers = (before?.asked ?? []).filter(open);
  if (askers.length > 0) {
    const settledElsewhere = [...settled.keys()].some((id) => !askers.includes(id));
    const orderForElsewhere = REQUEST_START.test(text) && scored.length > 0 && !scored.some((id) => askers.includes(id));
    if (!settledElsewhere && !orderForElsewhere) return [...askers];
  }

  const asks = (QUESTION_START.test(text) || text.endsWith("?") || REPORT_WORDS.test(text)) && !ACTION_WORDS.test(text);
  if (scored.length === 0 && !(asks && REPORT_WORDS.test(text))) {
    const last = (before?.agents ?? []).filter(open);
    if (last.length > 0) return last.slice(0, 3);
  }
  let out: AgentId[];
  if (asks) out = scored.length === 1 ? scored : open("reports") ? ["reports"] : scored.slice(0, 1);
  else out = scored.length > 0 ? scored.slice(0, 3) : open("projects") ? ["projects"] : [];
  if (out.length === 0) out = available.slice(0, 1) as AgentId[];
  return out;
}
