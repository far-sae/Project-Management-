// What the AI page knows while an agent works: what it read of the app (with
// the person's own sign-in), the plan it made from the AI's answer, and what
// happened when the person said "Yes, do it".
import type { AgentId, AiActionKind } from '../../../api/_automation/shared/aiChat';
import type { FilingState } from '../../../api/_payroll/shared/filing';
import type { ProjectAiBefore, ProjectAiChanges, ProjectAiPerson, ProjectAiPriority } from '../../../api/_automation/shared/projectAi';
import type { PostMedia } from '../../../api/_social/shared/platforms';
import type { Performance } from '@/lib/socialPerformance';

export type { AgentId, AiActionKind };

/** A person's role in the whole team. */
export type TeamRole = 'owner' | 'admin' | 'member' | 'viewer';
/** Somebody things can be given to. `ref` is how the AI names them (U1). `teamRole`: their role in the whole team, when they are in its list. */
export type CtxPerson = ProjectAiPerson & { ref: string; teamRole?: TeamRole };
export type CtxWorkspace = { ref: string; id: string; name: string };
export type CtxColumn = { id: string; title: string };
export type CtxProject = {
  ref: string;
  id: string;
  name: string;
  workspaceId: string | null;
  columns: CtxColumn[];
  /** The people on the project (its owner first). */
  memberIds: string[];
  /** False when the person can only look at it (a viewer of the project). */
  canChange: boolean;
  /** True for the people who run the project (its owner, the team's owner and admins): they may rename and delete it. */
  canManage?: boolean;
  /** True for the people who run the project's people: those above, and an admin of this one project. They may invite to it. */
  canAddPeople?: boolean;
};
export type CtxTask = {
  ref: string;
  id: string;
  projectId: string;
  title: string;
  status: string;
  /** The due day (YYYY-MM-DD) where the person is, or null. */
  dueDay: string | null;
  priority: ProjectAiPriority;
  assignees: Array<{ userId: string; displayName: string }>;
};
export type CtxLead = {
  ref: string;
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  jobTitle: string;
  company: string;
  status: string;
  workspaceId: string | null;
};
export type CtxStage = { ref: string; id: string; name: string; status: 'open' | 'won' | 'lost'; workspaceId: string };
export type CtxDeal = { ref: string; id: string; name: string; value: number; currency: string | null; stageId: string; status: string; contactId: string | null; workspaceId: string | null; companyId?: string | null };
/** A company of the CRM. */
export type CtxCompany = { id: string; name: string };
/** A document kept for somebody in HR. `category` is its kind in plain words (Contract, ID…). */
export type CtxDocument = { userId: string; name: string; category: string; title: string; expiresOn: string | null };
/** `ref` (F1) and `id` are there when the follow-up can be pointed at (to mark it done). */
export type CtxFollowUp = { ref?: string; id?: string; title: string; dueDay: string | null; contactId: string | null; done: boolean };
export type CtxTemplate = { name: string; subject: string };
export type CtxCampaign = { name: string; status: string; sent: number; day: string };
/** `ref` (V1) and `id` are there when the request can be pointed at (to approve or decline it). */
export type CtxLeave = { ref?: string; id?: string; userId: string; name: string; leaveType: string; startDate: string; endDate: string; days: number; status: string };
/** Hours worked by one person on one day. */
export type CtxHours = { userId: string; name: string; day: string; seconds: number; open: boolean };
/** `id` and `revision` are there when a payment can be recorded on the invoice. */
export type CtxInvoice = { id?: string; revision?: number; number: string; customer: string; status: string; currency: string; totalMinor: number; paidMinor: number; issueDate: string; dueDate: string };

/**
 * An agreement as the Money agent reads it: who it is with, its state, and the
 * lines of its text that name money (`terms`, of the few whose text was read).
 */
export type CtxAgreement = { ref: string; id: string; title: string; type: string; status: string; people: string[]; created: string; terms: string[] };

/** A social account of the workspace (SA1). `provider`: instagram, facebook… */
export type CtxSocialAccount = { ref: string; id: string; provider: string; name: string; connected: boolean };
/**
 * A post of Social media (SP1). `when`: when it goes or went out, "YYYY-MM-DD
 * HH:MM" where the person is, or null. `draft`: it can still be put on the
 * calendar (a draft that goes to no account yet).
 */
export type CtxSocialPost = { ref: string; id: string; title: string; text: string; status: string; when: string | null; accountId: string | null; media: PostMedia | null; draft: boolean };
/** What the autopilot is doing: its switch, how many posts a week, its work, its latest notes. */
export type CtxAutopilot = { mode: string; postsPerWeek: number; jobs: { waiting: number; running: number; done: number; failed: number }; notes: Array<{ kind: string; title: string; body: string }> };
/**
 * Social media of one workspace (the one the person is in), as the Social
 * agent reads it. Nothing of another workspace is in here. `results`: the
 * numbers of the last 30 days as Social → Analytics counts them. Null where a
 * part could not be read.
 */
export type CtxSocial = {
  workspaceId: string;
  workspaceName: string;
  accounts: CtxSocialAccount[];
  posts: CtxSocialPost[];
  results: Performance | null;
  autopilot: CtxAutopilot | null;
  trends: Array<{ title: string; line: string }> | null;
};

/** What the person may do, as the page knows it. */
export type CtxRights = {
  /** Reads only: never a plan. */
  viewer: boolean;
  /** The owner left "Delete" open (part action_delete). */
  canDelete: boolean;
  owner: boolean;
  /** Sees the whole team's leave and hours (HR). */
  seesTeamTime: boolean;
  /** Emails to a lead are open for the person (part crm_lead_email). */
  canEmailLeads?: boolean;
  /** Meetings with a lead are open for the person (part crm_lead_meetings). */
  canPlanMeetings?: boolean;
  /** May write down money that came in (the owner, and somebody with all of HR). */
  canAddIncome?: boolean;
  /** May make a pay run (the owner, and somebody with all of HR). */
  canRunPayroll?: boolean;
  /** The owner or an Org admin: they run the team (roles, the company's own settings). */
  admin?: boolean;
  /** Inviting people is open for the person (part team_invite). */
  canInvite?: boolean;
  /** Recording a payment on an invoice is open for the person (part action_record_payment). */
  canRecordPayment?: boolean;
  /** Has the Social media page to work in. */
  canPostSocial?: boolean;
  /** May have a reel or a picture made with AI: the marketing agent, and Social media with its AI Studio. */
  canMakeMedia?: boolean;
  /** Sees the people of the team in HR (their documents). */
  seesHrPeople?: boolean;
};

/** What an agent read. Each agent fills its own parts; the rest stay empty. */
export type AiCtx = {
  organizationId: string;
  organizationName: string;
  /** The workspace the person is in, or null (All workspaces, or none yet). */
  workspaceId: string | null;
  me: { userId: string; name: string; email: string; photoURL: string };
  today: string;
  timeZone: string;
  rights: CtxRights;
  /** The project the person came from (a link with ?project=). */
  focusProjectId: string | null;
  workspaces: CtxWorkspace[];
  projects: CtxProject[];
  people: CtxPerson[];
  tasks: CtxTask[];
  /** Projects the plan allows and has, when known. */
  projectLimit: { used: number; limit: number | null } | null;
  leads: CtxLead[];
  leadStatuses: string[];
  stages: CtxStage[];
  deals: CtxDeal[];
  followUps: CtxFollowUp[];
  templates: CtxTemplate[];
  campaigns: CtxCampaign[];
  leave: CtxLeave[];
  hours: CtxHours[];
  invoices: CtxInvoice[];
  /** The team's own currency (GBP), for a deal or an invoice that names none. */
  currency: string;
  /** The companies of the CRM, when the agent read them. */
  companies?: CtxCompany[];
  /** The team's HR documents, when the person may see them. */
  documents?: CtxDocument[];
  /** The agreements the person may see, when the agent read them (Money). Left out when they could not be read. */
  agreements?: CtxAgreement[];
  /** The time zone the company saved for itself, or null when it follows each person's own. */
  companyTimeZone?: string | null;
  /** Who owns the team. */
  teamOwnerId?: string | null;
  /** Whether the team's payroll is an estimate or filed by a partner (from the team's country). Not set: an estimate. */
  payFiling?: FilingState;
  /** Parts of the app that were not read because they are not open for the person (Reports says so instead of "none"). */
  closed?: Array<'projects' | 'crm' | 'email' | 'hr' | 'invoices'>;
  /** Social media of the workspace the person is in, when the Social agent read it. */
  social?: CtxSocial;
  /** The moment the agent read (ms), to tell a time that has passed. */
  nowMs?: number;
};

// ── the plan ────────────────────────────────────────────────────────────────

export type LeadChanges = { leadStatus?: string; jobTitle?: string; email?: string; phone?: string };
export type InvoiceLine = { description: string; quantity: number; price: number };

/** What one change does, with real ids. `…Item` is the id of an earlier change of the plan that makes the thing. */
export type PlanPayload =
  | { kind: 'create_workspace'; name: string }
  | { kind: 'create_project'; name: string; description: string; workspaceId: string | null; workspaceItem: string | null; workspaceName: string }
  | { kind: 'update_project'; projectId: string; projectName: string; changes: { name?: string; description?: string } }
  | { kind: 'delete_project'; projectId: string; projectName: string }
  | {
      kind: 'create_task'; projectId: string | null; projectItem: string | null; projectName: string; title: string; description: string;
      status: string; statusLabel: string; dueDate: string | null; assignee: ProjectAiPerson | null; priority: ProjectAiPriority;
    }
  | { kind: 'update_task'; taskId: string; projectId: string; projectName: string; taskTitle: string; changes: ProjectAiChanges; before: ProjectAiBefore }
  | { kind: 'add_comment'; taskId: string; projectId: string; projectName: string; taskTitle: string; text: string; visibleTo: string[] }
  | { kind: 'delete_task'; taskId: string; projectId: string; projectName: string; taskTitle: string }
  | { kind: 'create_lead'; workspaceId: string | null; firstName: string; lastName: string; email: string; phone: string; jobTitle: string; company: string; notes: string }
  | { kind: 'update_lead'; leadId: string; leadName: string; changes: LeadChanges }
  | { kind: 'add_note'; leadId: string | null; leadItem: string | null; leadName: string; workspaceId: string | null; text: string }
  | { kind: 'add_follow_up'; leadId: string | null; leadItem: string | null; leadName: string; workspaceId: string | null; title: string; dueDate: string | null }
  | {
      kind: 'create_deal'; name: string; leadId: string | null; leadItem: string | null; leadName: string; value: number; currency: string | null;
      stageId: string; stageName: string; stageStatus: 'open' | 'won' | 'lost'; workspaceId: string | null;
    }
  | { kind: 'move_deal'; dealId: string; dealName: string; contactId: string | null; stageId: string; stageName: string; stageStatus: 'open' | 'won' | 'lost' }
  | { kind: 'update_deal'; dealId: string; dealName: string; changes: { name?: string; value?: number; expectedCloseDate?: string } }
  | { kind: 'plan_meeting'; leadId: string; leadName: string; workspaceId: string; title: string; day: string; time: string; minutes: number }
  | { kind: 'email_lead'; leadId: string; leadName: string; leadEmail: string; workspaceId: string; subject: string; body: string }
  | { kind: 'complete_follow_up'; followUpId: string; title: string }
  | { kind: 'decide_leave'; leaveId: string; personName: string; decision: 'approved' | 'rejected'; note: string }
  | { kind: 'add_expense'; title: string; amount: number; currency: string; day: string; category: string; vendor: string }
  | { kind: 'add_income'; workspaceId: string; title: string; payer: string; amount: number; currency: string; day: string; method: string; reference: string }
  | { kind: 'delete_lead'; leadId: string; leadName: string }
  | { kind: 'draft_template'; workspaceId: string | null; name: string; subject: string; body: string }
  | { kind: 'draft_campaign'; workspaceId: string | null; name: string; subject: string; body: string }
  | { kind: 'leave_request'; leaveType: 'annual' | 'sick' | 'unpaid' | 'other'; startDate: string; endDate: string; days: number; halfDay: boolean; reason: string }
  | { kind: 'draft_invoice'; workspaceId: string | null; customerName: string; customerEmail: string; currency: string | null; notes: string; lines: InvoiceLine[] }
  /** Days as YYYY-MM-DD. The run is a draft: nobody is paid by it. */
  /** `personId`: the one person the run is for (their payslip), or null for everybody on the payroll. */
  /** `filing`: whether its tax is an estimate or filed by a partner, as it was when planned; the plan shows the label. Not set (an older plan): an estimate. */
  | { kind: 'create_pay_run'; periodStart: string; periodEnd: string; payDay: string | null; notes: string; timeZone: string; currency: string; personId: string | null; personName: string; filing?: FilingState }
  /** `brief`: what the text must cover, for the agreement writer. Empty: the person writes the text. */
  | { kind: 'draft_agreement'; workspaceId: string | null; customerName: string; customerEmail: string; agreementType: string; title: string; brief: string }
  /** An invitation to one project, by email. */
  | { kind: 'invite_person'; projectId: string; projectName: string; email: string; projectRole: 'admin' | 'member' | 'viewer'; teamRole: 'admin' | 'member' | 'viewer' }
  | { kind: 'set_person_role'; personId: string; personName: string; role: 'admin' | 'member' | 'viewer'; before: TeamRole }
  /** `area` is the page's key (crm, calls…), `pageLabel` its name on the Team page. */
  | { kind: 'set_person_page'; personId: string; personName: string; personRole: 'admin' | 'member'; area: string; pageLabel: string; open: boolean }
  | { kind: 'create_company'; workspaceId: string; name: string; website: string; email: string; phone: string; industry: string }
  /** `day`: the day it happened (YYYY-MM-DD), or null for now. */
  | { kind: 'log_call'; leadId: string | null; leadItem: string | null; leadName: string; workspaceId: string | null; description: string; outcome: string | null; day: string | null }
  | { kind: 'draft_quote'; workspaceId: string; dealId: string; dealName: string; customerName: string; title: string; currency: string }
  /** `amount` as the server takes it ("500.00"). */
  | { kind: 'record_payment'; workspaceId: string; invoiceId: string; invoiceNumber: string; revision: number; amount: string; currency: string; day: string; method: string; reference: string }
  | { kind: 'update_company'; changes: { name?: string; currency?: string; timeZone?: string } }
  | { kind: 'draft_social_post'; workspaceId: string; title: string; text: string }
  /**
   * A draft put on the calendar (`day` and `time` where the person is), or
   * posted now (both null). `postId`: the listed draft; `postItem`: a draft of
   * the same plan. One post for each of `accounts`, with what its platform
   * needs. It goes out only after the person ticked it and said yes.
   */
  | {
      kind: 'schedule_social_post'; workspaceId: string; postId: string | null; postItem: string | null; title: string; text: string; media: PostMedia | null;
      accounts: Array<{ accountId: string; provider: string; name: string; options: Record<string, unknown> }>; day: string | null; time: string | null;
    }
  /**
   * A reel (a video) or a picture made with AI, for one workspace. `seconds`:
   * 8, 15, 20 or 30 for a video, 0 for a picture. `voice`: a voice speaks a
   * line (a video of 8 seconds only). It is not a change the list makes: the
   * AI page has the AI Studio write the post and make it (src/lib/aiChat/media.ts).
   */
  | { kind: 'make_media'; workspaceId: string; workspaceName: string; media: 'video' | 'image'; seconds: number; voice: boolean; about: string; caption: string };

export type PlanItem = PlanPayload & {
  /** a1, a2…: unique in one chat answer. */
  id: string;
  agent: AgentId;
  /** Deletes something: shown in red. */
  danger: boolean;
  /** The change in one line. */
  head: string;
  /** The details under it. */
  details: string[];
  /** The change that must be made first (the project of a new task). */
  needs: string | null;
};

export type ResolvedPlan = { items: PlanItem[]; notes: string[] };

/** What happened to one change after "Yes, do it". */
export type ItemResult = {
  id: string;
  ok: boolean;
  /** "Made", or why not, in plain words. */
  message: string;
  /** Where to see it. */
  link: { to: string; label: string } | null;
};
