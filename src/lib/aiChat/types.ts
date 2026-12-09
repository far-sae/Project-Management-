// What the AI page knows while an agent works: what it read of the app (with
// the person's own sign-in), the plan it made from the AI's answer, and what
// happened when the person said "Yes, do it".
import type { AgentId, AiActionKind } from '../../../api/_automation/shared/aiChat';
import type { ProjectAiBefore, ProjectAiChanges, ProjectAiPerson, ProjectAiPriority } from '../../../api/_automation/shared/projectAi';

export type { AgentId, AiActionKind };

/** Somebody things can be given to. `ref` is how the AI names them (U1). */
export type CtxPerson = ProjectAiPerson & { ref: string };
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
export type CtxDeal = { ref: string; id: string; name: string; value: number; currency: string | null; stageId: string; status: string; contactId: string | null; workspaceId: string | null };
/** `ref` (F1) and `id` are there when the follow-up can be pointed at (to mark it done). */
export type CtxFollowUp = { ref?: string; id?: string; title: string; dueDay: string | null; contactId: string | null; done: boolean };
export type CtxTemplate = { name: string; subject: string };
export type CtxCampaign = { name: string; status: string; sent: number; day: string };
/** `ref` (V1) and `id` are there when the request can be pointed at (to approve or decline it). */
export type CtxLeave = { ref?: string; id?: string; userId: string; name: string; leaveType: string; startDate: string; endDate: string; days: number; status: string };
/** Hours worked by one person on one day. */
export type CtxHours = { userId: string; name: string; day: string; seconds: number; open: boolean };
export type CtxInvoice = { number: string; customer: string; status: string; currency: string; totalMinor: number; paidMinor: number; issueDate: string; dueDate: string };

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
  /** Parts of the app that were not read because they are not open for the person (Reports says so instead of "none"). */
  closed?: Array<'projects' | 'crm' | 'email' | 'hr' | 'invoices'>;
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
  | { kind: 'create_pay_run'; periodStart: string; periodEnd: string; payDay: string | null; notes: string; timeZone: string; currency: string; personId: string | null; personName: string }
  /** `brief`: what the text must cover, for the agreement writer. Empty: the person writes the text. */
  | { kind: 'draft_agreement'; workspaceId: string | null; customerName: string; customerEmail: string; agreementType: string; title: string; brief: string };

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
