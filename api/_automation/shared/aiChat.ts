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

export type AgentId = "projects" | "sales" | "email" | "hr" | "money" | "reports";

/** The page an agent works in, as the owner opens or closes it on the Team page. Null: everybody. */
export type AgentArea = "dashboard" | "crm" | "email" | null;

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
] as const;
export type AiActionKind = (typeof AI_ACTION_KINDS)[number];

/** Changes that delete something: shown in red, and only for a person the owner left "Delete" open for. */
export const DELETE_KINDS: readonly AiActionKind[] = ["delete_task", "delete_lead", "delete_project"];
/**
 * Changes that cannot be taken back: every delete, and an email that goes out.
 * In the plan they are in red and start unticked, so none of them happens by
 * pressing "Yes, do it" alone.
 */
export const CAREFUL_KINDS: readonly AiActionKind[] = [...DELETE_KINDS, "email_lead"];

export type AgentDef = {
  id: AgentId;
  name: string;
  /** A colour for the agent's avatar and card. */
  color: string;
  /** The name of its icon (the page maps it to a picture). */
  icon: "folder-kanban" | "handshake" | "mail" | "user-check" | "wallet" | "bar-chart";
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
    line: "Projects, tasks, dates and people.", reading: "Reading your projects…", area: "dashboard",
    kinds: ["create_workspace", "create_project", "update_project", "delete_project", "create_task", "update_task", "add_comment", "delete_task"],
  },
  {
    id: "sales", name: "Sales", color: "#16a34a", icon: "handshake",
    line: "Leads, deals, follow-ups, notes, meetings and emails to a lead.", reading: "Checking the CRM…", area: "crm",
    kinds: ["create_lead", "update_lead", "add_note", "add_follow_up", "create_deal", "move_deal", "update_deal", "plan_meeting", "email_lead", "complete_follow_up", "delete_lead"],
  },
  {
    id: "email", name: "Email", color: "#9333ea", icon: "mail",
    line: "Email templates and campaign drafts. It never sends.", reading: "Reading your email…", area: "email",
    kinds: ["draft_template", "draft_campaign"],
  },
  {
    id: "hr", name: "HR", color: "#ea580c", icon: "user-check",
    line: "Leave, hours and pay runs. It can decide the team's leave.", reading: "Reading leave and hours…", area: null,
    kinds: ["leave_request", "decide_leave", "create_pay_run"],
  },
  {
    id: "money", name: "Money", color: "#0d9488", icon: "wallet",
    line: "Invoices, agreements, expenses, money in. It never sends.", reading: "Reading your invoices…", area: "crm",
    kinds: ["draft_invoice", "draft_agreement", "add_expense", "add_income"],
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
 * The database knows the same keys: 262_ai_access_by_admins.sql.
 */
export const AGENT_PARTS: Readonly<Record<AgentId, string>> = {
  projects: "ai_projects",
  sales: "ai_sales",
  email: "ai_email",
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

// ── which agent ─────────────────────────────────────────────────────────────

const WORDS: Record<Exclude<AgentId, "reports">, RegExp> = {
  projects: /\b(projects?|tasks?|boards?|columns?|deadlines?|milestones?|sprints?|workspaces?|kanban|to-?dos?|assign(ed|ee)?|overdue tasks?)\b/,
  sales: /\b(leads?|deals?|crm|clients?|customers?|prospects?|follow[- ]?ups?|pipeline|sales|compan(y|ies)|contacts?|call ?backs?)\b/,
  email: /\b(e-?mails?|campaigns?|templates?|newsletters?|sequences?|subject lines?|mail ?outs?)\b/,
  // Pay is asked for in many words: every one of them is HR's (a pay run, and the payslips made from it).
  hr: /\b(leave|holidays?|vacations?|days? off|time off|sick|hours|timesheets?|clock(ed)? (in|out)|attendance|worked|annual leave|pay ?slips?|payroll|pay ?runs?|pay periods?|salar(y|ies)|wages?|overtime|employees?|staff)\b/,
  money: /\b(invoices?|invoiced|quotes?|payments?|paid|unpaid|money|revenue|income|currenc(y|ies)|bills?|billing|receipts?|agreements?|contracts?|ndas?|statements? of work|engagement letters?|expenses?|proposals?)\b/,
};
const REPORT_WORDS = /\b(how many|how much|reports?|totals?|summary|summari[sz]e|numbers|stats|statistics|average|count|compare|trend)\b/;
const ACTION_WORDS = /\b(create|make|add|new|move|assign|change|update|rename|delete|remove|draft|write|set|mark|schedule|book|plan|put|prepare|request|ask for|log|close)\b/;
const QUESTION_START = /^(how|what|which|who|when|where|why|is|are|does|did|can|could|show|list|tell)\b/;

/**
 * The agents for a message when the person left it on Auto: the parts of the
 * app it is about. A question that is not about one part goes to Reports;
 * anything that names nothing goes to Projects. At most three, and only of
 * `available` (the person's own); the first available one when none fits.
 */
export function routeAgents(message: string, available: readonly AgentId[]): AgentId[] {
  const text = message.toLowerCase().replace(/\s+/g, " ").trim();
  const open = (id: AgentId) => available.includes(id);
  const scored = (Object.keys(WORDS) as Array<keyof typeof WORDS>)
    .map((id) => ({ id, hits: (text.match(new RegExp(WORDS[id].source, "g")) ?? []).length, at: text.search(WORDS[id]) }))
    .filter((s) => s.hits > 0 && open(s.id))
    .sort((a, b) => b.hits - a.hits || a.at - b.at)
    .map((s) => s.id as AgentId);
  const asks = (QUESTION_START.test(text) || text.endsWith("?") || REPORT_WORDS.test(text)) && !ACTION_WORDS.test(text);
  let out: AgentId[];
  if (asks) out = scored.length === 1 ? scored : open("reports") ? ["reports"] : scored.slice(0, 1);
  else out = scored.length > 0 ? scored.slice(0, 3) : open("projects") ? ["projects"] : [];
  if (out.length === 0) out = available.slice(0, 1) as AgentId[];
  return out;
}
