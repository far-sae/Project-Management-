// The AI's answer, turned into the plan the person sees. The AI names things
// by refs (P1, T3, L2…, and A1 for the first change of the same plan); here
// each change is matched to the real thing the page read, checked, and given
// the words the screen shows. Whatever does not fit is left out, with a note
// in plain words. Nothing is changed here.
import { agentOf, MEDIA_CLOSED_MESSAGE, MEDIA_PER_PLAN_MAX, mediaAskOf, type RawAction } from '../../../api/_automation/shared/aiChat';
import type { ProjectAiChanges, ProjectAiPerson, ProjectAiPriority } from '../../../api/_automation/shared/projectAi';
import { isPlatform, PLATFORM_NAME, postProblems } from '../../../api/_social/shared/platforms';
import { OUTCOMES, type CallOutcome } from '../../../api/_voice/shared/types';
import { orgRoleChoices } from '@/lib/adminPowers';
import { isValidTimeZone } from '@/lib/companyTime';
import { CURRENCIES } from '@/lib/crmCurrency';
import { loggedDescription } from '@/lib/crmLoggedActivity';
import { countLeaveDays, LEAVE_TYPE_LABEL } from '@/lib/leave';
import { ACCESS_PAGES } from '@/lib/memberAccess';
import { PROJECTS_FULL_MESSAGE } from '@/lib/publicError';
import { optionsFor } from '@/lib/socialCompose';
import type { AgentId, AiCtx, CtxColumn, CtxLead, CtxProject, InvoiceLine, PlanItem, PlanPayload, ResolvedPlan, TeamRole } from './types';

/** The columns a new project starts with (the app's own five). */
export const NEW_PROJECT_COLUMNS: CtxColumn[] = [
  { id: 'undefined', title: 'Undefined task' },
  { id: 'todo', title: 'To-do' },
  { id: 'inprogress', title: 'On-Progress' },
  { id: 'done', title: 'Done' },
  { id: 'needreview', title: 'Need review' },
];

const TITLE_MAX = 200;
/** The kinds of document an agreement can be (the documents server's own list, without "Other agreement"). */
const AGREEMENT_TYPES = ['NDA', 'Quote', 'Statement of work', 'Service agreement', 'Engagement letter', 'Contract', 'Agreement'] as const;
const NAME_MAX = 120;
const TEXT_MAX = 4000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── small helpers ───────────────────────────────────────────────────────────

const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max).trim() : '');
const oneLine = (v: unknown, max: number): string => clip(typeof v === 'string' ? v.replace(/\s+/g, ' ') : v, max);

/** A column that means "finished". */
export const isDoneColumn = (c: CtxColumn): boolean => c.id.toLowerCase() === 'done' || /^(done|complete|completed)$/i.test(c.title.trim());

/** A real day near today (from a year back to five years ahead), or null. */
export function realDay(value: unknown, today: string): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return null;
  const v = value.trim();
  const [y, m, d] = v.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  const year = Number(today.slice(0, 4));
  return y >= year - 1 && y <= year + 5 ? v : null;
}

/** "Fri 11 Dec" for a day (YYYY-MM-DD). */
export function dayText(day: string | null | undefined): string {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return 'no date';
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');
}

const PRIORITY: Record<ProjectAiPriority, string> = { low: 'Low', medium: 'Medium', high: 'High' };
/** A role in one project, and a role in the whole team, as the plan says them. */
const PROJECT_ROLE = { admin: 'Project admin', member: 'Member', viewer: 'Viewer' } as const;
const INVITED_AS = { admin: 'Org admin', member: 'Member', viewer: 'Viewer (only looks)' } as const;
export const TEAM_ROLE_NAME: Record<TeamRole, string> = { owner: 'owner', admin: 'Org admin', member: 'member', viewer: 'viewer' };
const ROLE_AS = { admin: 'an Org admin', member: 'a member', viewer: 'a viewer' } as const;
/** A name written many ways is one name: capitals and spaces do not count. */
const sameName = (a: string, b: string): boolean => a.toLowerCase().replace(/\s+/g, ' ').trim() === b.toLowerCase().replace(/\s+/g, ' ').trim();
export const leadName = (l: Pick<CtxLead, 'firstName' | 'lastName'>): string => `${l.firstName} ${l.lastName}`.trim();
const statusWords = (s: string): string => (s ? s.replace(/_/g, ' ') : 'none');
const money = (n: number): string => n.toFixed(2);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The first column a new task goes in: To-do when there is one, else the first that is not done. */
function firstColumn(columns: CtxColumn[]): CtxColumn {
  return columns.find((c) => c.id === 'todo') ?? columns.find((c) => !isDoneColumn(c)) ?? columns[0] ?? { id: 'todo', title: 'To-do' };
}

// ── the plan ────────────────────────────────────────────────────────────────

type Built = PlanPayload & { head: string; details: string[]; needs: string | null; danger?: boolean };

/**
 * One agent's plan. `firstNumber`: how many changes the agents before it in
 * the same answer planned, so every change of an answer has its own id.
 */
export function resolvePlan(agent: AgentId, raw: RawAction[], ctx: AiCtx, firstNumber = 0): ResolvedPlan {
  const notes = new Set<string>();
  const items: PlanItem[] = [];
  if (raw.length === 0) return { items, notes: [] };
  if (ctx.rights.viewer) return { items, notes: ['You can only look at things in this team, so nothing can be changed.'] };

  const kinds = agentOf(agent).kinds as readonly string[];
  /** The item each change of the AI's list became (A1 is the first). */
  const made = new Map<number, PlanItem>();
  let newProjects = 0;
  let autoWorkspace: PlanItem | null = null;

  const push = (b: Built): PlanItem => {
    const item = { ...b, id: `a${firstNumber + items.length + 1}`, agent, danger: b.danger ?? false } as PlanItem;
    items.push(item);
    return item;
  };
  /** A1, A2…: an earlier change of this plan, of the kind wanted. */
  const earlier = <K extends PlanItem['kind']>(ref: string | null, kind: K): Extract<PlanItem, { kind: K }> | null => {
    const m = /^A(\d+)$/i.exec((ref ?? '').trim());
    const item = m ? made.get(Number(m[1])) : undefined;
    return item && item.kind === kind ? (item as Extract<PlanItem, { kind: K }>) : null;
  };
  const byRef = <T extends { ref: string }>(list: T[], ref: string | null): T | undefined => {
    const r = (ref ?? '').trim().toUpperCase();
    return r ? list.find((x) => x.ref.toUpperCase() === r) : undefined;
  };
  const person = (userId: string): ProjectAiPerson | null => {
    const p = ctx.people.find((x) => x.userId === userId);
    return p ? { userId: p.userId, name: p.name, email: p.email, photoURL: p.photoURL } : null;
  };
  /**
   * Who a document is for: a lead that was pointed at (L1), or somebody who is
   * not a lead yet, by a name and an email that looks like one. Null when
   * there is nobody to make it for. A lead without an email comes back with
   * an empty email, so the plan can say whose email is missing.
   */
  const customerOf = (leadRef: string | null | undefined, name: string | null | undefined, email: string | null | undefined): { name: string; email: string } | null => {
    if (typeof leadRef === 'string' && leadRef.trim()) {
      const lead = byRef(ctx.leads, leadRef);
      return lead ? { name: leadName(lead), email: lead.email ?? '' } : null;
    }
    const typedName = oneLine(name, 120);
    const typedEmail = oneLine(email, 254).toLowerCase();
    if (!typedName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typedEmail)) return null;
    return { name: typedName, email: typedEmail };
  };
  const dayOf = (value: string | null): string | null | undefined => {
    if (value === null || value.trim() === '') return undefined;
    const d = realDay(value, ctx.today);
    if (!d) notes.add('A date that is not a real day was left out.');
    return d;
  };
  const viewOnly = (p: CtxProject): boolean => {
    if (p.canChange) return false;
    notes.add(`You can only look at the project ${p.name}, so its changes were left out.`);
    return true;
  };
  const mayDelete = (what: string): boolean => {
    if (ctx.rights.canDelete) return true;
    notes.add(`You may not delete things, so “${what}” was left out.`);
    return false;
  };
  const defaultWorkspace = (): { id: string | null; item: PlanItem | null; name: string } => {
    const id = ctx.workspaceId ?? ctx.workspaces[0]?.id ?? null;
    if (id) return { id, item: null, name: ctx.workspaces.find((w) => w.id === id)?.name ?? '' };
    // No workspace at all: the project gets one, named after the team. It is in the plan like any change, so the person sees it.
    if (!autoWorkspace) {
      const name = oneLine(ctx.organizationName, NAME_MAX) || 'My work';
      autoWorkspace = push({ kind: 'create_workspace', name, head: `New workspace: “${name}”`, details: ['Your projects are kept in workspaces.'], needs: null });
    }
    return { id: null, item: autoWorkspace, name: (autoWorkspace as Extract<PlanItem, { kind: 'create_workspace' }>).name };
  };
  const crmWorkspace = (lead?: { workspaceId: string | null } | null): string | null => lead?.workspaceId ?? ctx.workspaceId ?? ctx.workspaces[0]?.id ?? null;
  /** A lead of the data (L1) or one this plan makes (A1). */
  const leadOf = (ref: string | null): { id: string | null; item: PlanItem | null; name: string; workspaceId: string | null; email: string } | null => {
    const listed = byRef(ctx.leads, ref);
    if (listed) return { id: listed.id, item: null, name: leadName(listed), workspaceId: listed.workspaceId, email: listed.email };
    const fresh = earlier(ref, 'create_lead');
    if (fresh) return { id: null, item: fresh, name: leadName(fresh), workspaceId: fresh.workspaceId, email: fresh.email };
    return null;
  };

  raw.forEach((a, index) => {
    const number = index + 1;
    if (!kinds.includes(a.type)) {
      notes.add('A change this agent cannot make was left out.');
      return;
    }
    const out = one(a);
    if (out) made.set(number, out);
  });

  function one(a: RawAction): PlanItem | null {
    switch (a.type) {
      case 'create_workspace': {
        const name = oneLine(a.name, NAME_MAX);
        if (!name) {
          notes.add('A new workspace without a name was left out.');
          return null;
        }
        return push({ kind: 'create_workspace', name, head: `New workspace: “${name}”`, details: ['Your projects are kept in workspaces.'], needs: null });
      }

      case 'create_project': {
        const name = oneLine(a.name, NAME_MAX);
        if (!name) {
          notes.add('A new project without a name was left out.');
          return null;
        }
        let ws: { id: string | null; item: PlanItem | null; name: string };
        const listed = byRef(ctx.workspaces, a.workspace);
        const fresh = earlier(a.workspace, 'create_workspace');
        if (listed) ws = { id: listed.id, item: null, name: listed.name };
        else if (fresh) ws = { id: null, item: fresh, name: fresh.name };
        else ws = defaultWorkspace();
        newProjects += 1;
        const limit = ctx.projectLimit;
        if (limit && limit.limit !== null && limit.used + newProjects > limit.limit) notes.add(PROJECTS_FULL_MESSAGE);
        const description = clip(a.description, TEXT_MAX);
        return push({
          kind: 'create_project', name, description, workspaceId: ws.id, workspaceItem: ws.item?.id ?? null, workspaceName: ws.name,
          head: `New project: “${name}”`,
          details: [ws.name ? `In ${ws.name}` : '', description].filter(Boolean),
          needs: ws.item?.id ?? null,
        });
      }

      case 'update_project':
      case 'delete_project': {
        const project = byRef(ctx.projects, a.project);
        if (!project) {
          notes.add('A change was left out: its project could not be found.');
          return null;
        }
        if (!project.canManage) {
          notes.add(`Only the people who run the project ${project.name} can change or delete it, so that was left out.`);
          return null;
        }
        if (a.type === 'delete_project') {
          if (!mayDelete(project.name)) return null;
          const tasks = ctx.tasks.filter((t) => t.projectId === project.id).length;
          return push({
            kind: 'delete_project', projectId: project.id, projectName: project.name,
            head: `Delete project “${project.name}”`,
            details: [`With its ${plural(tasks, 'task', 'tasks')} and their comments. It cannot be brought back.`],
            needs: null, danger: true,
          });
        }
        const changes: Extract<PlanPayload, { kind: 'update_project' }>['changes'] = {};
        const details: string[] = [];
        const name = oneLine(a.name, NAME_MAX);
        if (name && name !== project.name) {
          changes.name = name;
          details.push(`Name: ${project.name} → ${name}`);
        }
        const description = clip(a.description, 2000);
        if (description) {
          changes.description = description;
          details.push(`Description: ${description.length > 160 ? `${description.slice(0, 160)}…` : description}`);
        }
        if (Object.keys(changes).length === 0) return null;
        return push({ kind: 'update_project', projectId: project.id, projectName: project.name, changes, head: `Change project “${project.name}”`, details, needs: null });
      }

      case 'create_task': {
        const listed = byRef(ctx.projects, a.project);
        const fresh = earlier(a.project, 'create_project');
        if (!listed && !fresh) {
          notes.add('A new task was left out: its project could not be found.');
          return null;
        }
        if (listed && viewOnly(listed)) return null;
        const projectName = listed?.name ?? fresh!.name;
        const columns = listed?.columns.length ? listed.columns : NEW_PROJECT_COLUMNS;
        const memberIds = listed ? listed.memberIds : [ctx.me.userId];
        const title = oneLine(a.title, TITLE_MAX);
        if (!title) {
          notes.add('A new task without a name was left out.');
          return null;
        }
        let column = firstColumn(columns);
        if (a.status && a.status.trim()) {
          const c = columns.find((x) => x.id === a.status!.trim());
          if (c) column = c;
          else notes.add(`“${oneLine(a.status, 40)}” is not a column of ${projectName}, so it was left out.`);
        }
        let assignee: ProjectAiPerson | null = null;
        if (a.assignee && a.assignee.trim()) {
          const p = byRef(ctx.people, a.assignee);
          if (p && memberIds.includes(p.userId)) assignee = person(p.userId);
          else notes.add(p ? `${p.name || p.email} is not on the project ${projectName}, so “${title}” was not given to them.` : `A person was left out of “${title}”: they are not on the project.`);
        }
        const dueDate = dayOf(a.due_date) ?? null;
        const description = clip(a.description, TEXT_MAX);
        const priority: ProjectAiPriority = a.priority ?? 'medium';
        return push({
          kind: 'create_task', projectId: listed?.id ?? null, projectItem: fresh?.id ?? null, projectName, title, description,
          status: column.id, statusLabel: column.title, dueDate, assignee, priority,
          head: `New task: “${title}”`,
          details: [projectName, column.title, dueDate ? `due ${dayText(dueDate)}` : '', assignee ? `for ${assignee.name || assignee.email}` : 'nobody on it', `${PRIORITY[priority]} priority`, description].filter(Boolean),
          needs: fresh?.id ?? null,
        });
      }

      case 'update_task':
      case 'add_comment':
      case 'delete_task': {
        const task = byRef(ctx.tasks, a.task);
        const project = task ? ctx.projects.find((p) => p.id === task.projectId) : undefined;
        if (!task || !project) {
          notes.add('A change was left out: its task could not be found.');
          return null;
        }
        if (viewOnly(project)) return null;
        if (a.type === 'add_comment') {
          const text = clip(a.text, TEXT_MAX);
          if (!text) return null;
          return push({
            kind: 'add_comment', taskId: task.id, projectId: project.id, projectName: project.name, taskTitle: task.title, text, visibleTo: project.memberIds,
            head: `Comment on “${task.title}”`, details: [project.name, `“${text}”`], needs: null,
          });
        }
        if (a.type === 'delete_task') {
          if (!mayDelete(task.title)) return null;
          return push({
            kind: 'delete_task', taskId: task.id, projectId: project.id, projectName: project.name, taskTitle: task.title,
            head: `Delete task “${task.title}”`, details: [project.name, 'It cannot be brought back.'], needs: null, danger: true,
          });
        }
        const beforeColumn = project.columns.find((c) => c.id === task.status);
        const was = {
          title: task.title, status: task.status, statusLabel: beforeColumn?.title ?? task.status, dueDate: task.dueDay,
          assignees: task.assignees, priority: task.priority,
        };
        const changes: ProjectAiChanges = {};
        const details = [project.name];
        const title = oneLine(a.title, TITLE_MAX);
        if (title && title !== task.title) {
          changes.title = title;
          details.push(`Name: ${task.title} → ${title}`);
        }
        if (a.status && a.status.trim()) {
          const c = project.columns.find((x) => x.id === a.status!.trim());
          if (!c) notes.add(`“${oneLine(a.status, 40)}” is not a column of ${project.name}, so it was left out.`);
          else if (c.id !== task.status) {
            changes.status = c.id;
            changes.statusLabel = c.title;
            details.push(`Status: ${was.statusLabel} → ${c.title}`);
          }
        }
        const due = dayOf(a.due_date);
        if (due && due !== task.dueDay) {
          changes.dueDate = due;
          details.push(`Due: ${task.dueDay ? dayText(task.dueDay) : 'no date'} → ${dayText(due)}`);
        }
        if (a.assignee && a.assignee.trim()) {
          const p = byRef(ctx.people, a.assignee);
          if (!p || !project.memberIds.includes(p.userId)) {
            notes.add(p ? `${p.name || p.email} is not on the project ${project.name}, so “${task.title}” was not given to them.` : `A person was left out of “${task.title}”: they are not on the project.`);
          } else if (!(task.assignees.length === 1 && task.assignees[0].userId === p.userId)) {
            changes.assignee = person(p.userId) ?? undefined;
            details.push(`Person: ${task.assignees.map((x) => x.displayName).join(', ') || 'none'} → ${p.name || p.email}`);
          }
        }
        if (a.priority && a.priority !== task.priority) {
          changes.priority = a.priority;
          details.push(`Priority: ${PRIORITY[task.priority]} → ${PRIORITY[a.priority]}`);
        }
        if (Object.keys(changes).length === 0) return null;
        return push({
          kind: 'update_task', taskId: task.id, projectId: project.id, projectName: project.name, taskTitle: task.title, changes, before: was,
          head: `Change “${task.title}”`, details, needs: null,
        });
      }

      case 'create_lead': {
        const firstName = oneLine(a.first_name, 100);
        if (!firstName) {
          notes.add('A new lead without a name was left out.');
          return null;
        }
        let email = oneLine(a.email, 200).toLowerCase();
        if (email && !EMAIL.test(email)) {
          notes.add(`“${email}” is not an email address, so it was left out.`);
          email = '';
        }
        const lead = {
          firstName, lastName: oneLine(a.last_name, 100), email, phone: oneLine(a.phone, 40), jobTitle: oneLine(a.job_title, 120),
          company: oneLine(a.company, 120), notes: clip(a.notes, TEXT_MAX),
        };
        const name = leadName(lead);
        return push({
          kind: 'create_lead', workspaceId: crmWorkspace(), ...lead,
          head: `New lead: “${name}”`,
          details: [lead.company, lead.jobTitle, lead.email, lead.phone].filter(Boolean),
          needs: null,
        });
      }

      case 'update_lead':
      case 'delete_lead': {
        const lead = byRef(ctx.leads, a.lead);
        if (!lead) {
          notes.add('A change was left out: its lead could not be found.');
          return null;
        }
        const name = leadName(lead);
        if (a.type === 'delete_lead') {
          if (!mayDelete(name)) return null;
          return push({ kind: 'delete_lead', leadId: lead.id, leadName: name, head: `Delete lead “${name}”`, details: ['With their notes and follow-ups. It cannot be brought back.'], needs: null, danger: true });
        }
        const changes: Extract<PlanPayload, { kind: 'update_lead' }>['changes'] = {};
        const details: string[] = [];
        if (a.status && a.status.trim()) {
          const s = a.status.trim();
          if (!ctx.leadStatuses.includes(s)) notes.add(`“${oneLine(s, 40)}” is not a lead status, so it was left out.`);
          else if (s !== lead.status) {
            changes.leadStatus = s;
            details.push(`Status: ${statusWords(lead.status)} → ${statusWords(s)}`);
          }
        }
        const job = oneLine(a.job_title, 120);
        if (job && job !== lead.jobTitle) {
          changes.jobTitle = job;
          details.push(`Job: ${lead.jobTitle || 'none'} → ${job}`);
        }
        const email = oneLine(a.email, 200).toLowerCase();
        if (email && email !== lead.email) {
          if (EMAIL.test(email)) {
            changes.email = email;
            details.push(`Email: ${lead.email || 'none'} → ${email}`);
          } else notes.add(`“${email}” is not an email address, so it was left out.`);
        }
        const phone = oneLine(a.phone, 40);
        if (phone && phone !== lead.phone) {
          changes.phone = phone;
          details.push(`Phone: ${lead.phone || 'none'} → ${phone}`);
        }
        if (Object.keys(changes).length === 0) return null;
        return push({ kind: 'update_lead', leadId: lead.id, leadName: name, changes, head: `Change lead “${name}”`, details, needs: null });
      }

      case 'add_note': {
        const lead = leadOf(a.lead);
        const text = clip(a.text, TEXT_MAX);
        if (!lead) {
          notes.add('A note was left out: its lead could not be found.');
          return null;
        }
        if (!text) return null;
        return push({
          kind: 'add_note', leadId: lead.id, leadItem: lead.item?.id ?? null, leadName: lead.name, workspaceId: crmWorkspace(lead), text,
          head: `Note on “${lead.name}”`, details: [`“${text}”`], needs: lead.item?.id ?? null,
        });
      }

      case 'add_follow_up': {
        const lead = a.lead && a.lead.trim() ? leadOf(a.lead) : null;
        if (a.lead && a.lead.trim() && !lead) notes.add('A follow-up was left out: its lead could not be found.');
        if (a.lead && a.lead.trim() && !lead) return null;
        const title = oneLine(a.title, TITLE_MAX);
        if (!title) return null;
        const workspaceId = crmWorkspace(lead);
        if (!workspaceId) {
          notes.add(`“${title}” was left out: a follow-up needs a workspace, and there is none yet.`);
          return null;
        }
        const dueDate = dayOf(a.due_date) ?? null;
        return push({
          kind: 'add_follow_up', leadId: lead?.id ?? null, leadItem: lead?.item?.id ?? null, leadName: lead?.name ?? '', workspaceId, title, dueDate,
          head: `Follow-up: “${title}”`,
          details: [lead ? `For ${lead.name}` : '', dueDate ? `due ${dayText(dueDate)}` : 'no date'].filter(Boolean),
          needs: lead?.item?.id ?? null,
        });
      }

      case 'create_deal': {
        const name = oneLine(a.name, NAME_MAX);
        if (!name) {
          notes.add('A new deal without a name was left out.');
          return null;
        }
        const lead = a.lead && a.lead.trim() ? leadOf(a.lead) : null;
        if (a.lead && a.lead.trim() && !lead) notes.add(`“${name}” is not linked to a lead: its lead could not be found.`);
        const workspaceId = crmWorkspace(lead);
        const stages = ctx.stages.filter((s) => !workspaceId || s.workspaceId === workspaceId);
        const named = byRef(stages, a.stage);
        if (a.stage && a.stage.trim() && !named) notes.add(`The stage of “${name}” could not be found, so it goes in the first stage.`);
        const stage = named ?? stages.find((s) => s.status === 'open') ?? stages[0];
        if (!stage) {
          notes.add(`“${name}” was left out: the CRM has no deal stages in this workspace yet. Open CRM → Deals once to make them.`);
          return null;
        }
        const value = typeof a.value === 'number' && Number.isFinite(a.value) && a.value >= 0 ? Math.round(a.value * 100) / 100 : 0;
        const currency = typeof a.currency === 'string' && /^[a-z]{3}$/i.test(a.currency.trim()) ? a.currency.trim().toUpperCase() : null;
        return push({
          kind: 'create_deal', name, leadId: lead?.id ?? null, leadItem: lead?.item?.id ?? null, leadName: lead?.name ?? '', value, currency,
          stageId: stage.id, stageName: stage.name, stageStatus: stage.status, workspaceId,
          head: `New deal: “${name}”`,
          details: [lead ? `For ${lead.name}` : '', `${money(value)} ${currency ?? ctx.currency}`, `Stage: ${stage.name}`].filter(Boolean),
          needs: lead?.item?.id ?? null,
        });
      }

      case 'move_deal': {
        const deal = byRef(ctx.deals, a.deal);
        const stage = deal ? byRef(ctx.stages.filter((s) => !deal.workspaceId || s.workspaceId === deal.workspaceId), a.stage) : undefined;
        if (!deal || !stage) {
          notes.add('A change was left out: its deal or stage could not be found.');
          return null;
        }
        if (stage.id === deal.stageId) return null;
        const from = ctx.stages.find((s) => s.id === deal.stageId)?.name ?? '';
        return push({
          kind: 'move_deal', dealId: deal.id, dealName: deal.name, contactId: deal.contactId, stageId: stage.id, stageName: stage.name, stageStatus: stage.status,
          head: `Move deal “${deal.name}”`, details: [`Stage: ${from || 'none'} → ${stage.name}`], needs: null,
        });
      }

      case 'update_deal': {
        const deal = byRef(ctx.deals, a.deal);
        if (!deal) {
          notes.add('A change was left out: its deal could not be found.');
          return null;
        }
        const changes: Extract<PlanPayload, { kind: 'update_deal' }>['changes'] = {};
        const details: string[] = [];
        const name = oneLine(a.name, NAME_MAX);
        if (name && name !== deal.name) {
          changes.name = name;
          details.push(`Name: ${deal.name} → ${name}`);
        }
        if (typeof a.value === 'number' && Number.isFinite(a.value) && a.value >= 0) {
          const value = Math.round(a.value * 100) / 100;
          if (value !== deal.value) {
            changes.value = value;
            details.push(`Value: ${money(deal.value)} → ${money(value)} ${deal.currency ?? ctx.currency}`);
          }
        }
        const closes = dayOf(a.close_date);
        if (closes) {
          changes.expectedCloseDate = closes;
          details.push(`Closes: ${dayText(closes)}`);
        }
        if (Object.keys(changes).length === 0) return null;
        return push({ kind: 'update_deal', dealId: deal.id, dealName: deal.name, changes, head: `Change deal “${deal.name}”`, details, needs: null });
      }

      case 'plan_meeting': {
        const title = oneLine(a.title, 150) || 'Meeting';
        const lead = byRef(ctx.leads, a.lead);
        if (!lead) {
          notes.add(`“${title}” was left out: its lead could not be found.`);
          return null;
        }
        if (!ctx.rights.canPlanMeetings) {
          notes.add(`Meetings with leads are not open for you, so “${title}” was left out.`);
          return null;
        }
        const day = realDay(a.date, ctx.today);
        if (!day) {
          notes.add(`“${title}” was left out: its day could not be read.`);
          return null;
        }
        if (day < ctx.today) {
          notes.add(`“${title}” was left out: its day has passed.`);
          return null;
        }
        const clock = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec((a.time ?? '').trim());
        if (!clock) {
          notes.add(`“${title}” was left out: its time could not be read.`);
          return null;
        }
        const time = `${clock[1].padStart(2, '0')}:${clock[2]}`;
        const workspaceId = crmWorkspace(lead);
        if (!workspaceId) {
          notes.add(`“${title}” was left out: a meeting needs a workspace, and there is none yet.`);
          return null;
        }
        const minutes = typeof a.minutes === 'number' && Number.isFinite(a.minutes) ? Math.min(240, Math.max(15, Math.round(a.minutes / 15) * 15)) : 30;
        const name = leadName(lead);
        return push({
          kind: 'plan_meeting', leadId: lead.id, leadName: name, workspaceId, title, day, time, minutes,
          head: `Meeting with ${name}: “${title}”`,
          details: [`${dayText(day)} at ${time}, ${minutes} minutes`, 'A video meeting with a link. The link is not emailed: send it from the lead’s page.'],
          needs: null,
        });
      }

      case 'email_lead': {
        const lead = byRef(ctx.leads, a.lead);
        if (!lead) {
          notes.add('An email was left out: its lead could not be found.');
          return null;
        }
        const name = leadName(lead);
        if (!ctx.rights.canEmailLeads) {
          notes.add(`Emails to leads are not open for you, so the email to ${name} was left out.`);
          return null;
        }
        if (!lead.email) {
          notes.add(`The email to ${name} was left out: this lead has no email address.`);
          return null;
        }
        const subject = oneLine(a.subject, 200);
        const body = clip(a.body, 20_000);
        if (!subject || !body) {
          notes.add(`The email to ${name} was left out: it needs a subject and a message.`);
          return null;
        }
        // Words still to be filled in ({{first_name}}, [your name]) must never go out.
        if (/\{\{[^}]*\}\}|\[[^\]\n]*[A-Za-z][^\]\n]*\]/.test(`${subject}\n${body}`)) {
          notes.add(`The email to ${name} was left out: it still has blanks to fill in.`);
          return null;
        }
        const workspaceId = crmWorkspace(lead);
        if (!workspaceId) {
          notes.add(`The email to ${name} was left out: it needs a workspace, and there is none yet.`);
          return null;
        }
        return push({
          kind: 'email_lead', leadId: lead.id, leadName: name, leadEmail: lead.email, workspaceId, subject, body,
          head: `Send an email to ${name}`,
          details: [
            `To ${lead.email}, from your CRM mailbox. It is sent when you tick it and say yes, and cannot be taken back.`,
            `Subject: ${subject}`,
            `“${body}”`,
          ],
          needs: null, danger: true,
        });
      }

      case 'complete_follow_up': {
        const followUp = byRef(ctx.followUps.filter((f): f is typeof f & { ref: string; id: string } => Boolean(f.ref && f.id)), a.follow_up);
        if (!followUp) {
          notes.add('A change was left out: its follow-up could not be found.');
          return null;
        }
        if (followUp.done) return null;
        return push({ kind: 'complete_follow_up', followUpId: followUp.id, title: followUp.title, head: `Follow-up done: “${followUp.title}”`, details: [], needs: null });
      }

      case 'decide_leave': {
        const request = byRef(ctx.leave.filter((l): l is typeof l & { ref: string; id: string } => Boolean(l.ref && l.id)), a.leave);
        if (!request) {
          notes.add('A change was left out: its leave request could not be found.');
          return null;
        }
        if (!ctx.rights.seesTeamTime) {
          notes.add('Only the people who look after leave can approve or decline it, so that was left out.');
          return null;
        }
        if (request.userId === ctx.me.userId && !ctx.rights.owner) {
          notes.add('You cannot decide your own leave, so that was left out.');
          return null;
        }
        if (request.status !== 'pending') {
          notes.add(`The leave of ${request.name} is ${statusWords(request.status)} already, so that was left out.`);
          return null;
        }
        const decision = a.decision === 'rejected' ? 'rejected' : 'approved';
        const note = oneLine(a.note, 300);
        const type = LEAVE_TYPE_LABEL[request.leaveType as keyof typeof LEAVE_TYPE_LABEL] ?? 'Leave';
        const days = request.startDate === request.endDate ? dayText(request.startDate) : `${dayText(request.startDate)} to ${dayText(request.endDate)}`;
        return push({
          kind: 'decide_leave', leaveId: request.id, personName: request.name, decision, note,
          head: `${decision === 'approved' ? 'Approve' : 'Decline'} leave: ${request.name}`,
          details: [`${type}, ${days} (${plural(request.days, 'day', 'days')})`, note ? `Note: ${note}` : ''].filter(Boolean),
          needs: null,
        });
      }

      case 'add_expense':
      case 'add_income': {
        const title = oneLine(a.title, TITLE_MAX);
        if (!title) return null;
        if (typeof a.amount !== 'number' || !Number.isFinite(a.amount) || a.amount <= 0) {
          notes.add(`“${title}” was left out: it needs an amount above nothing.`);
          return null;
        }
        const amount = Math.round(a.amount * 100) / 100;
        const currency = typeof a.currency === 'string' && /^[a-z]{3}$/i.test(a.currency.trim()) ? a.currency.trim().toUpperCase() : ctx.currency;
        const day = dayOf(a.date) ?? ctx.today;
        if (a.type === 'add_expense') {
          const category = oneLine(a.category, 60);
          const vendor = oneLine(a.vendor, 120);
          return push({
            kind: 'add_expense', title, amount, currency, day, category, vendor,
            head: `New expense: “${title}”`,
            details: [`${money(amount)} ${currency}`, dayText(day), category, vendor].filter(Boolean),
            needs: null,
          });
        }
        if (!ctx.rights.canAddIncome) {
          notes.add(`Income is not open for you, so “${title}” was left out.`);
          return null;
        }
        const workspaceId = ctx.workspaceId ?? ctx.workspaces[0]?.id ?? null;
        if (!workspaceId) {
          notes.add(`“${title}” was left out: money that came in is kept in a workspace, and there is none yet.`);
          return null;
        }
        const payer = oneLine(a.payer, 120);
        const method = oneLine(a.method, 60);
        const reference = oneLine(a.reference, 120);
        return push({
          kind: 'add_income', workspaceId, title, payer, amount, currency, day, method, reference,
          head: `Money in: “${title}”`,
          details: [`${money(amount)} ${currency}`, payer ? `From ${payer}` : '', dayText(day), method].filter(Boolean),
          needs: null,
        });
      }

      case 'draft_template':
      case 'draft_campaign': {
        const name = oneLine(a.name, NAME_MAX);
        const subject = oneLine(a.subject, 300);
        const body = clip(a.body, 20_000);
        if (!name || !subject || !body) {
          notes.add('An email without a name, a subject or any text was left out.');
          return null;
        }
        const template = a.type === 'draft_template';
        return push({
          kind: a.type, workspaceId: ctx.workspaceId ?? ctx.workspaces[0]?.id ?? null, name, subject, body,
          head: template ? `New email template: “${name}”` : `New campaign draft: “${name}” (not sent)`,
          details: [`Subject: ${subject}`, body.length > 160 ? `${body.slice(0, 160)}…` : body],
          needs: null,
        });
      }

      case 'leave_request': {
        const start = realDay(a.start_date, ctx.today);
        const end = realDay(a.end_date, ctx.today);
        if (!start || !end) {
          notes.add('A leave request without real days was left out.');
          return null;
        }
        if (end < start) {
          notes.add('A leave request that ends before it starts was left out.');
          return null;
        }
        const halfDay = a.half_day === true && start === end;
        const days = countLeaveDays(start, end, [], halfDay);
        if (days <= 0) {
          notes.add('A leave request with no working days was left out.');
          return null;
        }
        const label = LEAVE_TYPE_LABEL[a.leave_type] ?? 'Leave';
        const when = start === end ? dayText(start) : `${dayText(start)} to ${dayText(end)}`;
        const length = halfDay ? 'half a day' : plural(days, 'day', 'days');
        const reason = clip(a.reason, 500);
        return push({
          kind: 'leave_request', leaveType: a.leave_type, startDate: start, endDate: end, days, halfDay, reason,
          head: `${label}: ${when} (${length})`,
          details: ['For you, waiting to be agreed', reason].filter(Boolean),
          needs: null,
        });
      }

      case 'invite_person': {
        const email = oneLine(a.email, 254).toLowerCase();
        if (!ctx.rights.canInvite) {
          notes.add(`Inviting people is not open for you, so the invitation to ${email || 'them'} was left out.`);
          return null;
        }
        if (!EMAIL.test(email)) {
          notes.add(`An invitation was left out: “${oneLine(a.email, 80)}” is not an email address.`);
          return null;
        }
        const project = byRef(ctx.projects, a.project);
        if (!project) {
          notes.add('An invitation was left out: its project could not be found.');
          return null;
        }
        if (!project.canAddPeople) {
          notes.add(`Only the people who run the project ${project.name} can invite to it, so that was left out.`);
          return null;
        }
        if (email === ctx.me.email.trim().toLowerCase()) {
          notes.add('You cannot invite yourself.');
          return null;
        }
        const emailOf = (userId: string) => (ctx.people.find((x) => x.userId === userId)?.email ?? '').trim().toLowerCase();
        if (project.memberIds.some((id) => emailOf(id) === email)) {
          notes.add(`${email} is already on the project ${project.name}, so that was left out.`);
          return null;
        }
        const projectRole = a.project_role === 'admin' || a.project_role === 'viewer' ? a.project_role : 'member';
        let teamRole: 'admin' | 'member' | 'viewer' =
          a.team_role === 'admin' || a.team_role === 'member' || a.team_role === 'viewer' ? a.team_role : projectRole === 'viewer' ? 'viewer' : 'member';
        // An admin of the whole team is the owner's to give (the database refuses it from anybody else).
        if (teamRole === 'admin' && !ctx.rights.owner) {
          teamRole = 'member';
          notes.add(`Only the owner can invite an Org admin, so ${email} is invited as a member of the team.`);
        }
        return push({
          kind: 'invite_person', projectId: project.id, projectName: project.name, email, projectRole, teamRole,
          head: `Invite ${email} to “${project.name}”`,
          details: [
            `In the project: ${PROJECT_ROLE[projectRole]}. In the team: ${INVITED_AS[teamRole]}.`,
            'An email with a link goes to them when you tick this and say yes. It cannot be taken back.',
          ],
          needs: null, danger: true,
        });
      }

      case 'set_person_role': {
        const who = byRef(ctx.people, a.person);
        if (!who || !who.teamRole) {
          notes.add('A change of role was left out: its person could not be found.');
          return null;
        }
        const name = who.name || who.email;
        if (!ctx.rights.admin) {
          notes.add('Only the owner and Org admins can change roles, so that was left out.');
          return null;
        }
        if (who.teamRole === 'owner' || who.userId === ctx.teamOwnerId) {
          notes.add(`${name} is the owner of the team: their role cannot be changed.`);
          return null;
        }
        if (who.userId === ctx.me.userId) {
          notes.add('You cannot change your own role.');
          return null;
        }
        // The same rule as the Team page: the owner gives any role; an Org admin only member or viewer, and never to an Org admin.
        const choices = orgRoleChoices({ userId: ctx.me.userId, isOwner: ctx.rights.owner, isAdmin: true }, { userId: who.userId, role: who.teamRole }, ctx.teamOwnerId);
        if (!choices) {
          notes.add(`Only the owner can change the role of an Org admin, so ${name} was left out.`);
          return null;
        }
        const role = a.role === 'admin' || a.role === 'viewer' ? a.role : 'member';
        if (!choices.includes(role)) {
          notes.add('Only the owner can make somebody an Org admin, so that was left out.');
          return null;
        }
        if (role === who.teamRole) {
          notes.add(`${name} is ${ROLE_AS[role]} already, so nothing was changed.`);
          return null;
        }
        return push({
          kind: 'set_person_role', personId: who.userId, personName: name, role, before: who.teamRole,
          head: `Make ${name} ${ROLE_AS[role]}`,
          details: [
            `Role in the team: ${TEAM_ROLE_NAME[who.teamRole]} → ${TEAM_ROLE_NAME[role]}`,
            role === 'admin' ? 'An Org admin runs the team: its projects, people and settings.' : role === 'viewer' ? 'A viewer only looks: they cannot change anything.' : '',
          ].filter(Boolean),
          needs: null,
        });
      }

      case 'set_person_page': {
        if (!ctx.rights.owner) {
          notes.add('Only the owner can choose what a person sees, so that was left out.');
          return null;
        }
        const who = byRef(ctx.people, a.person);
        if (!who || !who.teamRole) {
          notes.add('A page change was left out: its person could not be found.');
          return null;
        }
        const name = who.name || who.email;
        if (who.teamRole === 'owner' || who.userId === ctx.me.userId) {
          notes.add(`${name} is the owner and always sees every page.`);
          return null;
        }
        if (who.teamRole === 'viewer') {
          notes.add(`${name} is a viewer: their pages are chosen on the Team page.`);
          return null;
        }
        const asked = oneLine(a.page, 60);
        const found = ACCESS_PAGES.find((x) => x.area === asked.toLowerCase().replace(/\s+/g, '_') || sameName(x.label, asked));
        if (!found) {
          notes.add(`A page change was left out: “${asked}” is not one of the pages.`);
          return null;
        }
        const open = a.open === true;
        return push({
          kind: 'set_person_page', personId: who.userId, personName: name, personRole: who.teamRole, area: found.area, pageLabel: found.label, open,
          head: `${open ? 'Open' : 'Close'} ${found.label} for ${name}`,
          details: [open ? `${name} will see the ${found.label} page.` : `${name} will no longer see the ${found.label} page.`],
          needs: null,
        });
      }

      case 'create_company': {
        const name = oneLine(a.name, NAME_MAX);
        if (!name) {
          notes.add('A new company without a name was left out.');
          return null;
        }
        if ((ctx.companies ?? []).some((c) => sameName(c.name, name))) {
          notes.add(`The company “${name}” is in the CRM already, so it was left out.`);
          return null;
        }
        const workspaceId = crmWorkspace();
        if (!workspaceId) {
          notes.add(`“${name}” was left out: companies are kept in a workspace, and there is none yet.`);
          return null;
        }
        const website = oneLine(a.website, 200);
        const typedEmail = oneLine(a.email, 254).toLowerCase();
        const email = EMAIL.test(typedEmail) ? typedEmail : '';
        const phone = oneLine(a.phone, 40);
        const industry = oneLine(a.industry, 80);
        return push({
          kind: 'create_company', workspaceId, name, website, email, phone, industry,
          head: `New company: “${name}”`,
          details: [website, email, phone, industry].filter(Boolean),
          needs: null,
        });
      }

      case 'log_call': {
        const lead = leadOf(a.lead);
        if (!lead) {
          notes.add('A call was left out: its lead could not be found.');
          return null;
        }
        const outcome: CallOutcome | null = (OUTCOMES as readonly string[]).includes(a.outcome ?? '') ? (a.outcome as CallOutcome) : null;
        // The same words as a call logged by hand on the lead's page: how it went first, then what was said.
        const description = loggedDescription('call', outcome, clip(a.summary, 2000));
        if (!description) {
          notes.add(`The call with ${lead.name} was left out: it needs how it went, or a few words about it.`);
          return null;
        }
        let day: string | null = null;
        if (typeof a.date === 'string' && a.date.trim() !== '') {
          const said = realDay(a.date, ctx.today);
          if (!said) {
            notes.add('A date that is not a real day was left out.');
            return null;
          }
          if (said > ctx.today) {
            notes.add('A call cannot be written down for a day that has not come yet, so it was left out.');
            return null;
          }
          day = said === ctx.today ? null : said;
        }
        return push({
          kind: 'log_call', leadId: lead.id, leadItem: lead.item?.id ?? null, leadName: lead.name, workspaceId: crmWorkspace(lead), description, outcome, day,
          head: `Log a call with ${lead.name}`,
          details: [day ? dayText(day) : 'Today', description],
          needs: lead.item?.id ?? null,
        });
      }

      case 'draft_quote': {
        const deal = byRef(ctx.deals, a.deal);
        if (!deal) {
          notes.add('A quote was left out: its deal could not be found.');
          return null;
        }
        // Who it is for: the deal's company, or the deal's lead when it has no company.
        let customerName: string;
        if (deal.companyId) {
          customerName = ctx.companies?.find((c) => c.id === deal.companyId)?.name ?? 'the deal’s company';
        } else {
          const lead = deal.contactId ? ctx.leads.find((l) => l.id === deal.contactId) : undefined;
          if (!lead) {
            notes.add(`The quote for “${deal.name}” was left out: the deal has no company and no lead to make it for.`);
            return null;
          }
          if (!lead.email) {
            notes.add(`The quote for “${deal.name}” was left out: ${leadName(lead)} has no email address.`);
            return null;
          }
          customerName = leadName(lead);
        }
        const workspaceId = deal.workspaceId ?? crmWorkspace();
        if (!workspaceId) {
          notes.add(`The quote for “${deal.name}” was left out: it needs a workspace, and there is none yet.`);
          return null;
        }
        const title = oneLine(a.title, TITLE_MAX);
        return push({
          kind: 'draft_quote', workspaceId, dealId: deal.id, dealName: deal.name, customerName, title, currency: ctx.currency,
          head: `New quote draft for “${customerName}” (not sent)`,
          details: [
            `From the deal “${deal.name}”: ${money(deal.value)} ${deal.currency ?? ctx.currency}`,
            'Saved as a draft with the deal’s price lines. You check it and send it yourself.',
          ],
          needs: null,
        });
      }

      case 'record_payment': {
        if (!ctx.rights.canRecordPayment) {
          notes.add('Recording payments is not open for you, so that was left out.');
          return null;
        }
        const asked = oneLine(a.invoice, 60);
        const invoice = ctx.invoices.find((i) => i.number.trim().toLowerCase() === asked.toLowerCase());
        if (!invoice || !invoice.id || typeof invoice.revision !== 'number') {
          notes.add(`A payment was left out: the invoice “${asked}” could not be found.`);
          return null;
        }
        const number = invoice.number;
        if (invoice.status === 'Draft') {
          notes.add(`${number} is still a draft: it has to be sent before a payment can be recorded on it.`);
          return null;
        }
        if (invoice.status === 'Voided') {
          notes.add(`${number} was voided, so no payment can be recorded on it.`);
          return null;
        }
        const owed = invoice.totalMinor - invoice.paidMinor;
        if (invoice.status === 'Paid' || owed <= 0) {
          notes.add(`${number} is paid in full already, so no payment was recorded.`);
          return null;
        }
        const minor = a.amount === null || a.amount === undefined ? owed : typeof a.amount === 'number' && Number.isFinite(a.amount) ? Math.round(a.amount * 100) : 0;
        if (minor <= 0) {
          notes.add(`The payment on ${number} was left out: it needs an amount above nothing.`);
          return null;
        }
        if (minor > owed) {
          notes.add(`The payment on ${number} was left out: ${money(minor / 100)} ${invoice.currency} is more than the ${money(owed / 100)} ${invoice.currency} still owed.`);
          return null;
        }
        let day = ctx.today;
        if (typeof a.date === 'string' && a.date.trim() !== '') {
          const said = realDay(a.date, ctx.today);
          if (!said) {
            notes.add('A date that is not a real day was left out.');
            return null;
          }
          if (said > ctx.today) {
            notes.add('A payment cannot be dated on a day that has not come yet, so it was left out.');
            return null;
          }
          day = said;
        }
        // The invoices were read from this workspace: the payment goes to the same one.
        const workspaceId = ctx.workspaceId ?? ctx.workspaces[0]?.id ?? null;
        if (!workspaceId) {
          notes.add(`The payment on ${number} was left out: it needs a workspace, and there is none yet.`);
          return null;
        }
        const method = oneLine(a.method, 100) || 'Bank transfer';
        const reference = oneLine(a.reference, 200);
        const amount = money(minor / 100);
        const rest = owed - minor;
        return push({
          kind: 'record_payment', workspaceId, invoiceId: invoice.id, invoiceNumber: number, revision: invoice.revision, amount, currency: invoice.currency, day, method, reference,
          head: `Record a payment on ${number}`,
          details: [
            `${amount} ${invoice.currency}${invoice.customer ? ` from ${invoice.customer}` : ''}, on ${dayText(day)}`,
            reference ? `${method}, reference ${reference}` : method,
            `${rest === 0 ? 'This pays the invoice in full.' : `${money(rest / 100)} ${invoice.currency} will still be owed.`} A receipt is made, and it cannot be taken back.`,
          ],
          needs: null, danger: true,
        });
      }

      case 'update_company': {
        if (!ctx.rights.admin) {
          notes.add('Only the owner and Org admins can change the company settings, so that was left out.');
          return null;
        }
        const changes: Extract<PlanPayload, { kind: 'update_company' }>['changes'] = {};
        const details: string[] = [];
        let asked = 0;
        let unreal = false;
        const name = oneLine(a.name, NAME_MAX);
        if (name) {
          asked += 1;
          if (name !== ctx.organizationName) {
            changes.name = name;
            details.push(`Name: ${ctx.organizationName || 'none'} → ${name}`);
          }
        }
        const currency = oneLine(a.currency, 10).toUpperCase();
        if (currency) {
          asked += 1;
          if (!CURRENCIES.some((c) => c.code === currency)) {
            notes.add(`“${currency}” is not a currency the app knows, so it was left out.`);
            unreal = true;
          } else if (currency !== ctx.currency.toUpperCase()) {
            changes.currency = currency;
            details.push(`Currency: ${ctx.currency} → ${currency}. New deals, invoices, expenses and pay start in it. What is written already keeps its own currency.`);
          }
        }
        const zone = oneLine(a.time_zone, 64);
        if (zone) {
          asked += 1;
          if (!isValidTimeZone(zone)) {
            notes.add(`“${zone}” is not a time zone the app knows (it needs a name such as Europe/London), so it was left out.`);
            unreal = true;
          } else if (zone !== (ctx.companyTimeZone ?? '')) {
            changes.timeZone = zone;
            details.push(`Time zone: ${ctx.companyTimeZone || 'each person’s own'} → ${zone}. The days and hours of the team are counted in it.`);
          }
        }
        if (Object.keys(changes).length === 0) {
          if (asked > 0 && !unreal) notes.add('The company settings are like that already, so nothing was changed.');
          return null;
        }
        return push({ kind: 'update_company', changes, head: 'Change the company settings', details, needs: null, danger: true });
      }

      case 'draft_social_post': {
        if (!ctx.rights.canPostSocial) {
          notes.add('Social media is not open for you, so the post was left out.');
          return null;
        }
        const text = clip(a.text, 5000);
        if (!text) {
          notes.add('A social post without words was left out.');
          return null;
        }
        // Kept in the workspace whose Social media the agent read: the one the person is in.
        const workspaceId = ctx.social?.workspaceId ?? ctx.workspaceId ?? ctx.workspaces[0]?.id ?? null;
        if (!workspaceId) {
          notes.add('The social post was left out: posts are kept in a workspace, and there is none yet.');
          return null;
        }
        const title = oneLine(a.title, 150) || oneLine(text, 80);
        return push({
          kind: 'draft_social_post', workspaceId, title, text,
          head: `New social post draft: “${title}” (not posted)`,
          details: [
            `“${text.length > 300 ? `${text.slice(0, 300)}…` : text}”`,
            'Saved as a draft on the Social media page. You add the picture or video, choose where it goes and post it yourself.',
          ],
          needs: null,
        });
      }

      case 'schedule_social_post': {
        if (!ctx.rights.canPostSocial) {
          notes.add('Social media is not open for you, so the post was left out.');
          return null;
        }
        const social = ctx.social;
        if (!social) {
          notes.add('The post was not put on the calendar: Social media could not be read.');
          return null;
        }
        // The post: a draft of the list (SP1), or one this plan writes (A1).
        const listed = byRef(social.posts, a.post);
        const fresh = listed ? null : earlier(a.post, 'draft_social_post');
        if (!listed && !fresh) {
          notes.add('A post to put on the calendar was left out: it could not be found.');
          return null;
        }
        if (listed && !listed.draft) {
          notes.add(`“${listed.title}” is not a draft, so it was not put on the calendar again.`);
          return null;
        }
        const title = listed ? listed.title : (fresh as Extract<PlanItem, { kind: 'draft_social_post' }>).title;
        const text = listed ? listed.text : (fresh as Extract<PlanItem, { kind: 'draft_social_post' }>).text;
        const media = listed?.media ?? null;
        // The accounts: the ones named, or every connected one. Each must be able to take this post as it is.
        const asked = (a.accounts ?? '').split(/[\s,;]+/).map((r) => r.trim()).filter(Boolean);
        const chosen = asked.length > 0 ? asked.map((r) => byRef(social.accounts, r)) : social.accounts.filter((x) => x.connected);
        if (chosen.some((x) => !x)) notes.add('An account that could not be found was left out.');
        const shared = { title, text, tags: [] as string[] };
        const going: Extract<PlanPayload, { kind: 'schedule_social_post' }>['accounts'] = [];
        for (const account of chosen) {
          if (!account) continue;
          if (!isPlatform(account.provider)) continue;
          const name = PLATFORM_NAME[account.provider];
          if (!account.connected) {
            notes.add(`${name} is not connected, so it was left out. Connect it on the Social media page, Accounts tab.`);
            continue;
          }
          const options = optionsFor(account.provider, shared, undefined) as unknown as Record<string, unknown>;
          const problems = postProblems(account.provider, optionsFor(account.provider, shared, undefined), media);
          if (problems.length > 0) {
            notes.add(`${name}: ${problems[0]} So it was left out.`);
            continue;
          }
          going.push({ accountId: account.id, provider: account.provider, name, options });
        }
        if (going.length === 0) {
          notes.add(chosen.length === 0 ? 'No account is connected yet, so the post was not put on the calendar.' : 'No connected account can take this post as it is, so it was not put on the calendar.');
          return null;
        }
        // When: a day and a time where the person is, or now.
        const dayAsked = oneLine(a.date, 10);
        const timeAsked = oneLine(a.time, 5);
        let day: string | null = null;
        let time: string | null = null;
        if (dayAsked || timeAsked) {
          day = realDay(dayAsked, ctx.today);
          time = /^([01]\d|2[0-3]):[0-5]\d$/.test(timeAsked) ? timeAsked : null;
          if (!day || !time) {
            notes.add('The post was not put on the calendar: it needs a real day and a time (such as 09:00).');
            return null;
          }
          const [y, m, d] = day.split('-').map(Number);
          const [hh, mm] = time.split(':').map(Number);
          if (new Date(y, m - 1, d, hh, mm).getTime() <= (ctx.nowMs ?? Date.now())) {
            notes.add('That time has passed, so the post was not put on the calendar.');
            return null;
          }
        }
        const names = going.map((g) => g.name);
        const where = names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
        const now = day === null;
        return push({
          kind: 'schedule_social_post', workspaceId: social.workspaceId, postId: listed?.id ?? null, postItem: fresh?.id ?? null, title, text, media,
          accounts: going, day, time,
          head: now ? `Post now on ${where}: “${title}”` : `Schedule “${title}” for ${dayText(day)} at ${time} on ${where}`,
          details: [
            `“${text.length > 300 ? `${text.slice(0, 300)}…` : text}”`,
            now
              ? 'It goes out only if you tick it and press “Yes, do it”. Then it is posted straight away.'
              : 'It goes out only if you tick it and press “Yes, do it”. You can still change or stop it on the Social media page before then.',
          ],
          needs: fresh?.id ?? null,
          danger: true,
        });
      }

      case 'make_media': {
        if (!ctx.rights.canMakeMedia) {
          notes.add(MEDIA_CLOSED_MESSAGE);
          return null;
        }
        // Checked again here as on the server: a kind and a length from the list, words cut to size.
        const ask = mediaAskOf(a);
        if (!ask) {
          notes.add('A reel or picture was left out: it did not say what it is about.');
          return null;
        }
        // It is made for the workspace the chat is in.
        const workspace = ctx.workspaces.find((w) => w.id === ctx.workspaceId) ?? (ctx.workspaceId ? null : ctx.workspaces[0]) ?? null;
        const workspaceId = ctx.workspaceId ?? workspace?.id ?? null;
        if (!workspaceId) {
          notes.add('The reel was left out: it is made for a workspace, and there is none yet.');
          return null;
        }
        if (items.filter((i) => i.kind === 'make_media').length >= MEDIA_PER_PLAN_MAX) {
          notes.add(`At most ${MEDIA_PER_PLAN_MAX} reels or pictures in one plan. The rest was left out.`);
          return null;
        }
        const video = ask.media === 'video';
        return push({
          kind: 'make_media', workspaceId, workspaceName: workspace?.name ?? '', media: ask.media, seconds: ask.seconds, voice: ask.speaks, about: ask.about, caption: ask.caption,
          head: video ? `Make a reel: ${ask.seconds} seconds${ask.speaks ? ', a voice speaks a line' : ''}, made with AI` : 'Make a picture, made with AI',
          details: [
            `About: “${ask.about.length > 200 ? `${ask.about.slice(0, 200)}…` : ask.about}”`,
            ...(ask.caption && ask.caption !== ask.about ? [`Caption idea: “${ask.caption}”`] : []),
            `${workspace?.name ? `For the workspace “${workspace.name}”. ` : ''}It takes about ${video ? '2–4 minutes' : 'a minute'}.`,
            'Nothing is posted. When it is ready you open it in New post and post it yourself.',
          ],
          needs: null,
        });
      }

      case 'create_pay_run': {
        if (!ctx.rights.canRunPayroll) {
          notes.add('Only the people who run the payroll can make a pay run, so that was left out.');
          return null;
        }
        const start = realDay(a.period_start, ctx.today);
        const end = realDay(a.period_end, ctx.today);
        if (!start || !end) {
          notes.add('A pay run was left out: its period needs a first and a last day.');
          return null;
        }
        const length = Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86_400_000) + 1;
        if (length < 1) {
          notes.add('A pay run was left out: its period must end on or after the day it starts.');
          return null;
        }
        if (length > 62) {
          notes.add('A pay run was left out: a pay period can be 62 days at most.');
          return null;
        }
        const payDay = dayOf(a.pay_date) ?? null;
        const note = oneLine(a.notes, 300);
        // One person's payslip: a pay run with only that person in it.
        const one = typeof a.person === 'string' && a.person.trim() ? byRef(ctx.people, a.person) : null;
        if (typeof a.person === 'string' && a.person.trim() && !one) {
          notes.add('A pay run was left out: the person it is for could not be found.');
          return null;
        }
        const oneName = one ? one.name || one.email : '';
        return push({
          kind: 'create_pay_run', periodStart: start, periodEnd: end, payDay, notes: note, timeZone: ctx.timeZone, currency: ctx.currency,
          personId: one?.userId ?? null, personName: oneName, filing: ctx.payFiling ?? 'estimate',
          head: one ? `New pay run (draft) for ${oneName}: ${dayText(start)} to ${dayText(end)}` : `New pay run (draft): ${dayText(start)} to ${dayText(end)}`,
          details: [
            payDay ? `Pay day: ${dayText(payDay)}` : '',
            one
              ? `Only ${oneName} is in it. Their hours are added up. Nobody is paid until you check it and finish it on the Payroll page: the payslip is made then.`
              : 'The hours of everybody on the payroll are added up. Nobody is paid until you check it and finish it on the Payroll page.',
            note ? `Note: ${note}` : '',
          ].filter(Boolean),
          needs: null,
        });
      }

      case 'draft_agreement': {
        const who = customerOf(a.customer, a.customer_name, a.customer_email);
        if (!who) {
          notes.add('An agreement was left out: its customer could not be found.');
          return null;
        }
        if (!who.email) {
          notes.add(`${who.name} has no email, so no agreement was drafted for them.`);
          return null;
        }
        const asked = oneLine(a.agreement_type, 60).toLowerCase();
        const agreementType = AGREEMENT_TYPES.find((t) => t.toLowerCase() === asked) ?? 'Agreement';
        const title = oneLine(a.title, TITLE_MAX);
        // The agreement writer needs a real sentence to write from (it refuses less than 20 letters).
        const askedFor = clip(a.brief, 4000);
        const brief = askedFor.length >= 20 ? askedFor : '';
        return push({
          kind: 'draft_agreement', workspaceId: ctx.workspaceId ?? ctx.workspaces[0]?.id ?? null, customerName: who.name, customerEmail: who.email,
          agreementType, title, brief,
          head: `New agreement draft for “${who.name}” (not sent)`,
          details: [
            title ? `${agreementType}: ${title}` : agreementType,
            ...(brief
              ? [
                `The text is written by AI from what you asked for: “${brief.length > 300 ? `${brief.slice(0, 300)}…` : brief}”`,
                'Writing it uses credits (one AI document). It is saved as a draft: read it before you send it for signing yourself.',
              ]
              : ['Saved as a draft. You write or check the text, then send it for signing yourself.']),
          ],
          needs: null,
        });
      }

      case 'draft_invoice': {
        const who = customerOf(a.customer, a.customer_name, a.customer_email);
        if (!who) {
          notes.add('An invoice was left out: its customer could not be found.');
          return null;
        }
        const name = who.name;
        if (!who.email) {
          notes.add(`${name} has no email, so no invoice was drafted for them.`);
          return null;
        }
        const lead = { email: who.email };
        const lines: InvoiceLine[] = (Array.isArray(a.lines) ? a.lines : [])
          .map((l) => ({ description: oneLine(l?.description, 300), quantity: Number(l?.quantity), price: Number(l?.price) }))
          .filter((l) => l.description && Number.isFinite(l.quantity) && l.quantity > 0 && l.quantity <= 100_000 && Number.isFinite(l.price) && l.price >= 0 && l.price <= 10_000_000)
          .slice(0, 50);
        if (lines.length === 0) {
          notes.add('An invoice without lines was left out.');
          return null;
        }
        const currency = typeof a.currency === 'string' && /^[a-z]{3}$/i.test(a.currency.trim()) ? a.currency.trim().toUpperCase() : null;
        const shown = currency ?? ctx.currency;
        const total = lines.reduce((n, l) => n + l.quantity * l.price, 0);
        return push({
          kind: 'draft_invoice', workspaceId: ctx.workspaceId ?? ctx.workspaces[0]?.id ?? null, customerName: name, customerEmail: lead.email,
          currency, notes: clip(a.notes, 2000), lines,
          head: `New invoice draft for “${name}” (not sent)`,
          details: [...lines.map((l) => `${l.quantity} × ${l.description} at ${money(l.price)} ${shown}`), `Total before tax: ${money(total)} ${shown}`],
          needs: null,
        });
      }
    }
    return null;
  }

  return { items, notes: [...notes] };
}
