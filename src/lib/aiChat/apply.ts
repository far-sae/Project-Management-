// "Yes, do it" on the AI page: the ticked changes of a plan are made one by
// one, in the browser, with the person's own sign-in, through the same
// services a click uses. Every database rule, plan limit and notification
// applies exactly as when the person does it by hand. A change that waits for
// another (the tasks of a new project) is skipped when that one was not made;
// any other failure does not stop the rest. Campaigns and invoices are saved
// as drafts. What goes out or cannot be taken back (an email to a lead, an
// invitation, a payment's receipt, the company's own settings) is made only
// when the person ticked that item themselves (it starts unticked, in red).
import { publicMessage } from '@/lib/publicError';
import { applyPlan, localDay } from '@/lib/projectAi/applyPlan';
import type { ProjectAiAction } from '../../../api/_automation/shared/projectAi';
import type { NewSocialPosts } from '@/services/supabase/social';
import { dayText } from './plan';
import type { ItemResult, InvoiceLine, PlanItem } from './types';

/** The services a change goes through. The page uses the real ones; tests hand in their own. */
export type AiServices = {
  createWorkspace(input: { name: string; organizationId: string }): Promise<{ workspaceId: string; name: string }>;
  createProject(ownerId: string, email: string, name: string, photo: string, input: { name: string; description: string; coverColor: string; workspaceId?: string }, organizationId: string): Promise<{ projectId: string; name: string }>;
  updateProject(projectId: string, input: { name?: string; description?: string }, organizationId: string): Promise<unknown>;
  deleteProject(projectId: string, organizationId: string): Promise<unknown>;
  createTask(userId: string, input: never, organizationId: string): Promise<unknown>;
  updateTask(taskId: string, input: never, organizationId?: string): Promise<unknown>;
  addCommentWithGlobalSync(...args: never[]): Promise<unknown>;
  createNotificationsForTaskUpdate(params: never): Promise<unknown>;
  deleteTask(taskId: string, organizationId?: string): Promise<unknown>;
  createContact(input: Record<string, unknown>, ownerId: string | null): Promise<{ id: string }>;
  updateContact(id: string, input: Record<string, unknown>): Promise<unknown>;
  deleteContact(id: string): Promise<unknown>;
  ensureCompaniesByName(organizationId: string, workspaceId: string | null, names: string[], ownerId: string | null): Promise<Map<string, string>>;
  createNote(input: { organizationId: string; workspaceId: string | null; body: string; contactId: string | null }, userId: string | null): Promise<unknown>;
  createFollowUp(input: Record<string, unknown>, ownerId: string | null, options: { actorId: string }): Promise<unknown>;
  createDeal(input: Record<string, unknown>, ownerId: string | null): Promise<{ id: string }>;
  moveDealToStage(id: string, stageId: string, status: 'open' | 'won' | 'lost', stageName: string, extras: { actorId: string }): Promise<unknown>;
  updateDeal(id: string, input: { name?: string; value?: number; expectedCloseDate?: string }): Promise<unknown>;
  /** A video meeting with a lead: the room and its link are made and the meeting is written down. Nothing is emailed. */
  planMeeting(input: { organizationId: string; workspaceId: string; contactId: string; title: string; startsAt: Date; durationMinutes: number }): Promise<{ id: string }>;
  /** Marks one CRM follow-up as done. */
  completeFollowUp(id: string): Promise<unknown>;
  decideLeave(id: string, decision: 'approved' | 'rejected', decidedBy: string, note: string | null): Promise<unknown>;
  createExpense(organizationId: string, userId: string, userName: string, input: { title: string; amount: number; currency: string; category?: string; vendor?: string; incurredOn: Date }): Promise<unknown>;
  createIncome(input: { organizationId: string; workspaceId: string; title: string; payer: string; amount: number; currency: string; receivedOn: string; method: string | null; reference: string | null; notes: string | null }): Promise<unknown>;
  /** A pay run saved as a draft, with the hours of everybody on the payroll. `people`: how many are in it. */
  createPayRun(
    organizationId: string, userId: string, userName: string,
    input: { periodStart: Date; periodEnd: Date; payDate: Date | null; notes: string | null; timeZone: string; currency: string; onlyUserId: string | null },
  ): Promise<{ runId: string; people: number }>;
  /**
   * An agreement saved as a draft for this person. Nothing is sent. With a
   * `brief` the agreement writer writes the text and it is saved in the draft
   * (`written`); when that cannot be done the draft stays, and `problem` says why.
   */
  draftAgreement(
    workspaceId: string, person: { name: string; email: string }, draft: { type: string; title: string; brief: string },
  ): Promise<{ id: string; written?: boolean; problem?: string | null }>;
  /** One email to one lead, from the CRM mailbox. The server reads the lead's address itself. */
  emailLead(workspaceId: string, leadId: string, email: { subject: string; body: string }): Promise<{ sentTo: string; queued?: boolean; when?: string }>;
  saveTemplate(input: { organizationId: string; workspaceId: string | null; createdBy: string | null; name: string; subject: string; bodyHtml: string }): Promise<{ id: string }>;
  createCampaign(input: Record<string, unknown>): Promise<{ id: string }>;
  createLeaveRequest(organizationId: string, createdBy: string, input: Record<string, unknown>): Promise<unknown>;
  /** A draft invoice for one person: made, filled in, never sent. */
  draftInvoice(workspaceId: string, person: { name: string; email: string }, draft: { currency: string | null; notes: string; lines: InvoiceLine[] }): Promise<{ id: string; number: string }>;
  /** An invitation to one project, and its email. `emailed` false: the invitation is there but the email did not go, so `link` is handed over. */
  invitePerson(input: {
    organizationId: string; projectId: string; projectName: string; email: string;
    projectRole: 'admin' | 'member' | 'viewer'; teamRole: 'admin' | 'member' | 'viewer';
    inviter: { userId: string; name: string; email: string };
  }): Promise<{ emailed: boolean; link: string }>;
  /** One person's role in the whole team. */
  setPersonRole(organizationId: string, userId: string, role: 'admin' | 'member' | 'viewer'): Promise<unknown>;
  /** One page opened or closed for one person (the Team page's "Pages"). */
  setPersonPage(organizationId: string, person: { userId: string; role: 'admin' | 'member' }, area: string, open: boolean, grantedBy: string): Promise<unknown>;
  createCompany(input: { organizationId: string; workspaceId: string; name: string; website: string; email: string; phone: string; industry: string }, ownerId: string | null): Promise<{ id: string }>;
  /** A call that already happened, on the lead's timeline. `occurredAt` null: now. */
  logCall(input: { organizationId: string; workspaceId: string | null; contactId: string; description: string; outcome: string | null; occurredAt: Date | null }, userId: string | null): Promise<unknown>;
  /** A quote saved as a draft from a deal, with its price lines. Nothing is sent. `currency`: the team's own, for a deal that names none. */
  draftQuote(workspaceId: string, dealId: string, draft: { title: string; currency: string }): Promise<{ id: string }>;
  /** Money that came in on an invoice. The server makes the receipt. */
  recordPayment(workspaceId: string, invoiceId: string, payment: { revision: number; amount: string; paidOn: string; method: string; reference: string }): Promise<unknown>;
  /** The company's own name, currency and time zone: only what is given changes. */
  updateCompany(organizationId: string, changes: { name?: string; currency?: string; timeZone?: string }): Promise<unknown>;
  /** A post for social media, saved as a draft. Nothing is posted. Answers with the draft's id. */
  draftSocialPost(input: { organizationId: string; workspaceId: string; title: string; body: string; userId: string }): Promise<{ id: string } | void>;
  /** One post for each account, approved by the person, going out at `scheduledAt` (now when left out). The composer's own way. */
  scheduleSocialPosts(input: NewSocialPosts): Promise<string>;
  /** Drafts taken out of the list once they are on the calendar. */
  removeSocialDrafts(ids: string[]): Promise<void>;
  /** Asks the server to send what is due now, instead of at its next run. */
  publishSocialNow(): Promise<void>;
};

/** Who makes the changes, in which team. `hr`: they can open the HR page (the link to their leave). */
export type AiActor = { userId: string; displayName: string; email: string; photoURL: string; organizationId: string; hr: boolean };

/** Plain text as the simple HTML an email keeps: paragraphs and line breaks, nothing else. */
export function textToEmailHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/** The real services, loaded on the first "Yes, do it" (pages that never use them never load them). */
export async function realServices(): Promise<AiServices> {
  const [db, ws, contacts, companies, notes, followUps, deals, audience, email, leave, signroom, signroomClients, billing, meetings, guest, automation, expenses, income] = await Promise.all([
    import('@/services/supabase/database'),
    import('@/services/supabase/workspaces'),
    import('@/services/supabase/crmHub/contacts'),
    import('@/services/supabase/crmHub/companies'),
    import('@/services/supabase/crmHub/notes'),
    import('@/services/supabase/crmHub/tasks'),
    import('@/services/supabase/crmHub/deals'),
    import('@/services/supabase/emailAudience'),
    import('@/services/supabase/email'),
    import('@/services/supabase/leave'),
    import('@/services/signroom/client'),
    import('@/services/signroom/clients'),
    import('@/lib/signroom/billing'),
    import('@/services/supabase/crmHub/meetings'),
    import('@/services/livekit/guestApi'),
    import('@/services/automation/client'),
    import('@/services/supabase/expenses'),
    import('@/services/supabase/income'),
  ]);
  const [payroll, employees] = await Promise.all([import('@/services/supabase/payroll'), import('@/services/supabase/employees')]);
  const [invitations, mail, orgs, personPage, activities, social, quoteText, crmQuote, crmCurrency, dealMoney] = await Promise.all([
    import('@/services/supabase/invitations'),
    import('@/services/email/emailService'),
    import('@/services/supabase/organizations'),
    import('@/services/supabase/personPage'),
    import('@/services/supabase/crmHub/activities'),
    import('@/services/supabase/social'),
    import('@/lib/signroom/quoteDocument'),
    import('@/lib/crmQuote'),
    import('@/lib/crmCurrency'),
    import('@/lib/crmDealMoney'),
  ]);
  type Invoice = { id: string; number: string; revision: number; currency: string; issueDate: string; dueDate: string };
  return {
    createWorkspace: (input) => ws.createWorkspace(input),
    createProject: (owner, mail, name, photo, input, org) => db.createProject(owner, mail, name, photo, input, org),
    updateProject: (id, input, org) => db.updateProject(id, input, org),
    deleteProject: (id, org) => db.deleteProject(id, org),
    createTask: db.createTask as AiServices['createTask'],
    updateTask: db.updateTask as AiServices['updateTask'],
    addCommentWithGlobalSync: db.addCommentWithGlobalSync as AiServices['addCommentWithGlobalSync'],
    createNotificationsForTaskUpdate: db.createNotificationsForTaskUpdate as AiServices['createNotificationsForTaskUpdate'],
    deleteTask: (id, org) => db.deleteTask(id, org),
    createContact: (input, owner) => contacts.createContact(input as never, owner),
    updateContact: (id, input) => contacts.updateContact(id, input as never),
    deleteContact: (id) => contacts.deleteContact(id),
    ensureCompaniesByName: (org, wsId, names, owner) => companies.ensureCompaniesByName(org, wsId, names, owner),
    createNote: (input, userId) => notes.createNote(input, userId),
    createFollowUp: (input, owner, options) => followUps.createTask(input as never, owner, options),
    createDeal: (input, owner) => deals.createDeal(input as never, owner),
    moveDealToStage: (id, stageId, status, name, extras) => deals.moveDealToStage(id, stageId, status, name, extras),
    updateDeal: (id, input) => deals.updateDeal(id, input),
    async planMeeting(input) {
      // The same two steps as the planner on the lead's page: the room and its link, then the meeting itself.
      const invite = await guest.createMeetingInvite({ workspaceId: input.workspaceId, startsAt: input.startsAt.toISOString(), label: input.title });
      const meeting = await meetings.createMeeting({ ...input, roomName: invite.roomName, joinUrl: invite.url });
      return { id: meeting.id };
    },
    completeFollowUp: (id) => followUps.updateTask(id, { status: 'completed' }),
    decideLeave: (id, decision, by, note) => leave.decideLeaveRequest(id, decision, by, note),
    createExpense: (org, userId, userName, input) => expenses.createExpense(org, userId, userName, input),
    createIncome: (input) => income.createIncomeEntry(input),
    async createPayRun(organizationId, userId, userName, input) {
      const everybody = await employees.getOrganizationEmployees(organizationId);
      if (everybody.length === 0) throw new PlainError('Nobody is on the payroll yet. Set up the people in HR first, then try again.');
      const { onlyUserId, ...period } = input;
      const people = onlyUserId ? everybody.filter((e) => e.userId === onlyUserId) : everybody;
      if (people.length === 0) throw new PlainError('This person is not on the payroll yet. Set them up in HR first, then try again.');
      const { run, items } = await payroll.createPayrollRun(organizationId, userId, userName, { ...period, employees: people });
      return { runId: run.runId, people: items.length };
    },
    async draftAgreement(workspaceId, person, draft) {
      const client = signroom.signroomClient(workspaceId);
      const customer = await signroomClients.clientForPerson(client, person);
      const agreement = await client.call<{ id: string; revision: number }>('agreements', { clientId: customer.id, type: draft.type, title: draft.title || undefined });
      if (!draft.brief) return { id: agreement.id, written: false, problem: null };
      // The agreement is there now, whatever happens to its text: a failure to write it never loses the draft.
      try {
        const written = await client.call<{ content?: string }>(`agreements/${agreement.id}/ai-draft`, { requirements: draft.brief });
        if (typeof written?.content !== 'string' || !written.content.trim()) return { id: agreement.id, written: false, problem: 'The text came back empty.' };
        await client.call(`agreements/${agreement.id}/save`, { revision: agreement.revision, content: written.content });
        return { id: agreement.id, written: true, problem: null };
      } catch (err) {
        return { id: agreement.id, written: false, problem: publicMessage(err, 'The text could not be written just now.') };
      }
    },
    emailLead: (workspaceId, leadId, mail) =>
      automation.automationClient(workspaceId).call<{ sentTo: string; queued?: boolean; when?: string }>(`leads/${encodeURIComponent(leadId)}/email`, mail),
    saveTemplate: (input) => audience.saveTemplate(input),
    createCampaign: (input) => email.createCampaign(input as never),
    createLeaveRequest: (org, by, input) => leave.createLeaveRequest(org, by, input as never),
    async draftInvoice(workspaceId, person, draft) {
      const client = signroom.signroomClient(workspaceId);
      const customer = await signroomClients.clientForPerson(client, person);
      const invoice = await client.call<Invoice>('billing', { clientId: customer.id });
      const lines = draft.lines.map((l) => ({ ...billing.emptyLine(), description: l.description, quantity: String(l.quantity), rate: l.price.toFixed(2) }));
      const saved = await client.call<Invoice>(`billing/${invoice.id}/save`, {
        revision: invoice.revision,
        lines: billing.linesForServer(lines, 'line'),
        currency: draft.currency ?? invoice.currency,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        taxPercent: '0',
        receiptDraft: null,
        project: '',
        notes: draft.notes,
      });
      return { id: saved.id, number: saved.number };
    },
    async invitePerson(input) {
      // The same steps as the Invite button on the Team page: the plan's seats, the invitation, then its email.
      const seats = await db.checkTeamMemberLimit(input.inviter.userId, [input.email], input.organizationId);
      if (!seats.allowed) throw new PlainError(seats.message || 'There is no seat left on your plan for one more person.');
      const invitation = await invitations.createInvitation(
        input.projectId, input.projectName, input.inviter.userId, input.inviter.name, input.inviter.email, input.organizationId,
        { projectId: input.projectId, inviteeEmail: input.email, role: input.projectRole, orgRole: input.teamRole },
      );
      const link = `${window.location.origin}/accept-invite/${invitation.token}`;
      // The invitation is there now, whatever happens to its email: the link is handed over when the email does not go.
      let emailed = false;
      try {
        const sent = await mail.sendInvitationEmail({
          toEmail: input.email, inviterName: input.inviter.name, projectName: input.projectName, inviteLink: link, role: input.projectRole, teamRole: input.teamRole,
        });
        emailed = sent.ok;
      } catch {
        emailed = false;
      }
      return { emailed, link };
    },
    async setPersonRole(organizationId, userId, role) {
      const team = await orgs.getOrganization(organizationId);
      // Without the team's own list nothing is written: an older database is given the whole list back.
      if (!team) throw new PlainError('The team could not be read just now. Please try again.');
      await orgs.setOrgMemberRole(organizationId, userId, role, team.members ?? []);
    },
    setPersonPage: (organizationId, person, area, open, grantedBy) => personPage.setPersonPage(organizationId, person, area as never, open, grantedBy),
    createCompany: (input, owner) => companies.createCompany({
      organizationId: input.organizationId, workspaceId: input.workspaceId, name: input.name,
      website: input.website || null, email: input.email || null, phone: input.phone || null, industry: input.industry || null,
    }, owner),
    logCall: (input, userId) => activities.logActivity({
      organizationId: input.organizationId, workspaceId: input.workspaceId, type: 'call', description: input.description, contactId: input.contactId,
      ...(input.outcome ? { metadata: { outcome: input.outcome } } : {}),
      // Sent only for a day that has passed, so "today" stays the database's own clock.
      ...(input.occurredAt ? { occurredAt: input.occurredAt } : {}),
    }, userId),
    async draftQuote(workspaceId, dealId, draft) {
      // The same steps as "New agreement" with the kind Quote: who it is for, the deal's price lines written in, a draft.
      const client = signroom.signroomClient(workspaceId);
      const deal = await deals.getDeal(dealId);
      if (!deal) throw new PlainError('The deal could not be found any more.');
      let customer: { id: string; name: string };
      if (deal.companyId) {
        customer = await signroomClients.clientForCompany(client, deal.companyId);
      } else {
        const lead = deal.contactId ? await contacts.getContact(deal.contactId) : null;
        if (!lead || !lead.email) throw new PlainError('The deal has no company, and no lead with an email address, to make the quote for.');
        customer = await signroomClients.clientForPerson(client, { name: `${lead.firstName ?? ''} ${lead.lastName ?? ''}`.trim() || lead.email, email: lead.email });
      }
      const content = quoteText.quoteDocument({
        customer: customer.name,
        dealName: deal.name,
        lines: deal.lineItems ?? [],
        value: deal.value ?? null,
        format: (amount) => crmCurrency.formatCurrency(amount, dealMoney.dealCurrency({ currency: deal.currency ?? null }, draft.currency), { maximumFractionDigits: 2 }),
        number: crmQuote.quoteNumber(deal.id),
        today: new Date(),
      });
      const agreement = await client.call<{ id: string }>('agreements', { clientId: customer.id, type: 'Quote', title: draft.title || undefined, dealId: deal.id, content });
      return { id: agreement.id };
    },
    recordPayment: (workspaceId, invoiceId, payment) => signroom.signroomClient(workspaceId).call(`billing/${encodeURIComponent(invoiceId)}/payment`, payment),
    async updateCompany(organizationId, changes) {
      const team = await orgs.getOrganization(organizationId);
      // The settings are kept as one piece: they are read first, so only what was asked changes.
      if (!team) throw new PlainError('The company settings could not be read just now. Please try again.');
      const settings = {
        ...team.settings,
        ...(changes.currency ? { currency: changes.currency } : {}),
        ...(changes.timeZone ? { companyTimeZone: changes.timeZone } : {}),
      };
      await orgs.updateOrganization(organizationId, {
        ...(changes.name ? { name: changes.name } : {}),
        ...(changes.currency || changes.timeZone ? { settings } : {}),
      });
    },
    draftSocialPost: async (input) => ({ id: await social.createSocialContent(input) }),
    scheduleSocialPosts: (input) => social.createSocialPosts(input),
    removeSocialDrafts: (ids) => social.deleteSocialContent(ids),
    publishSocialNow: () => social.runSocialPublish(),
  };
}

type Made = { id: string; name: string; workspaceId?: string | null };
type Outcome = { message: string; link: ItemResult['link']; made?: Made };

const MADE = 'Made.';

/** The name of what a change waits for (the project of a new task, the lead of a note), for the sentence. */
function parentName(item: PlanItem): string {
  if (item.kind === 'create_project') return item.workspaceName;
  if (item.kind === 'create_task') return item.projectName;
  if (item.kind === 'add_note' || item.kind === 'add_follow_up' || item.kind === 'create_deal' || item.kind === 'log_call') return item.leadName;
  return 'an earlier change';
}

async function viaTaskPlan(action: ProjectAiAction, actor: AiActor, s: AiServices): Promise<void> {
  const out = await applyPlan([action], actor, s as never);
  if (out.failed) throw new PlainError(out.failed.message);
}

/** An error whose words were already made plain. */
class PlainError extends Error {}

async function applyOne(item: PlanItem, actor: AiActor, s: AiServices, made: Map<string, Made>): Promise<Outcome> {
  const org = actor.organizationId;
  const from = (itemId: string | null): Made | undefined => (itemId ? made.get(itemId) : undefined);
  switch (item.kind) {
    case 'create_workspace': {
      const w = await s.createWorkspace({ name: item.name, organizationId: org });
      return { message: MADE, link: { to: '/dashboard', label: 'Open Project Management' }, made: { id: w.workspaceId, name: item.name } };
    }
    case 'create_project': {
      const workspaceId = item.workspaceId ?? from(item.workspaceItem)?.id;
      const p = await s.createProject(actor.userId, actor.email, actor.displayName, actor.photoURL, {
        name: item.name, description: item.description, coverColor: '#2563eb', ...(workspaceId ? { workspaceId } : {}),
      }, org);
      return { message: MADE, link: { to: `/project/${p.projectId}`, label: 'Open the project' }, made: { id: p.projectId, name: item.name } };
    }
    case 'update_project':
      await s.updateProject(item.projectId, { ...item.changes }, org);
      return { message: 'Changed.', link: { to: `/project/${item.projectId}`, label: 'Open the project' } };
    case 'delete_project':
      await s.deleteProject(item.projectId, org);
      return { message: 'Deleted.', link: null };
    case 'create_task': {
      const projectId = item.projectId ?? from(item.projectItem)?.id ?? '';
      await viaTaskPlan({
        id: item.id, kind: 'create_task', projectId, projectName: item.projectName, title: item.title, description: item.description,
        status: item.status, statusLabel: item.statusLabel, dueDate: item.dueDate, assignee: item.assignee, priority: item.priority,
      }, actor, s);
      return { message: MADE, link: { to: `/project/${projectId}`, label: 'Open the project' } };
    }
    case 'update_task':
      await viaTaskPlan({ id: item.id, kind: 'update_task', projectId: item.projectId, projectName: item.projectName, taskId: item.taskId, taskTitle: item.taskTitle, changes: item.changes, before: item.before }, actor, s);
      return { message: 'Changed.', link: { to: `/project/${item.projectId}`, label: 'Open the project' } };
    case 'add_comment':
      await viaTaskPlan({ id: item.id, kind: 'add_comment', projectId: item.projectId, projectName: item.projectName, taskId: item.taskId, taskTitle: item.taskTitle, text: item.text, visibleTo: item.visibleTo }, actor, s);
      return { message: MADE, link: { to: `/project/${item.projectId}`, label: 'Open the project' } };
    case 'delete_task':
      await s.deleteTask(item.taskId, org);
      return { message: 'Deleted.', link: null };

    case 'create_lead': {
      let companyId: string | null = null;
      if (item.company) {
        const ids = await s.ensureCompaniesByName(org, item.workspaceId, [item.company], actor.userId);
        companyId = [...ids.values()][0] ?? null;
      }
      const lead = await s.createContact({
        organizationId: org, workspaceId: item.workspaceId, firstName: item.firstName, lastName: item.lastName || null, email: item.email || null,
        phone: item.phone || null, jobTitle: item.jobTitle || null, companyId, notes: item.notes || null, source: 'AI agent',
      }, actor.userId);
      return { message: MADE, link: { to: `/crm/contacts/${lead.id}`, label: 'Open the lead' }, made: { id: lead.id, name: `${item.firstName} ${item.lastName}`.trim(), workspaceId: item.workspaceId } };
    }
    case 'update_lead':
      await s.updateContact(item.leadId, { ...item.changes });
      return { message: 'Changed.', link: { to: `/crm/contacts/${item.leadId}`, label: 'Open the lead' } };
    case 'delete_lead':
      await s.deleteContact(item.leadId);
      return { message: 'Deleted.', link: null };
    case 'add_note': {
      const contactId = item.leadId ?? from(item.leadItem)?.id ?? null;
      await s.createNote({ organizationId: org, workspaceId: item.workspaceId, body: item.text, contactId }, actor.userId);
      return { message: MADE, link: contactId ? { to: `/crm/contacts/${contactId}`, label: 'Open the lead' } : null };
    }
    case 'add_follow_up': {
      const contactId = item.leadId ?? from(item.leadItem)?.id ?? null;
      await s.createFollowUp({
        organizationId: org, workspaceId: item.workspaceId, projectId: null, title: item.title, dueDate: item.dueDate, contactId,
      }, actor.userId, { actorId: actor.userId });
      return { message: MADE, link: { to: '/crm/tasks', label: 'Open follow-ups' } };
    }
    case 'create_deal': {
      const contactId = item.leadId ?? from(item.leadItem)?.id ?? null;
      const deal = await s.createDeal({
        organizationId: org, workspaceId: item.workspaceId, name: item.name, stageId: item.stageId, status: item.stageStatus,
        value: item.value, currency: item.currency, contactId, source: 'AI agent',
      }, actor.userId);
      return { message: MADE, link: { to: `/crm/deals/${deal.id}`, label: 'Open the deal' } };
    }
    case 'move_deal':
      await s.moveDealToStage(item.dealId, item.stageId, item.stageStatus, item.stageName, { actorId: actor.userId });
      return { message: 'Moved.', link: { to: `/crm/deals/${item.dealId}`, label: 'Open the deal' } };

    case 'update_deal':
      await s.updateDeal(item.dealId, { ...item.changes });
      return { message: 'Changed.', link: { to: `/crm/deals/${item.dealId}`, label: 'Open the deal' } };
    case 'plan_meeting': {
      const [y, m, d] = item.day.split('-').map(Number);
      const [hh, mm] = item.time.split(':').map(Number);
      // The day and the time are the person's own: their clock, their time zone.
      const startsAt = new Date(y, m - 1, d, hh, mm, 0);
      await s.planMeeting({ organizationId: org, workspaceId: item.workspaceId, contactId: item.leadId, title: item.title, startsAt, durationMinutes: item.minutes });
      return { message: 'Planned. The link was not emailed.', link: { to: `/crm/contacts/${item.leadId}`, label: 'Open the lead' } };
    }
    case 'email_lead': {
      const sent = await s.emailLead(item.workspaceId, item.leadId, { subject: item.subject, body: item.body });
      return {
        message: sent.queued ? `It waits. ${sent.when ?? ''}`.trim() : `Sent to ${sent.sentTo}.`,
        link: { to: `/crm/contacts/${item.leadId}`, label: 'Open the lead' },
      };
    }

    case 'complete_follow_up':
      await s.completeFollowUp(item.followUpId);
      return { message: 'Done.', link: { to: '/crm/tasks', label: 'Open follow-ups' } };
    case 'decide_leave':
      await s.decideLeave(item.leaveId, item.decision, actor.userId, item.note || null);
      return { message: item.decision === 'approved' ? 'Approved.' : 'Declined.', link: actor.hr ? { to: '/hr?tab=leave', label: 'Open leave' } : null };
    case 'add_expense': {
      const [y, m, d] = item.day.split('-').map(Number);
      await s.createExpense(org, actor.userId, actor.displayName, {
        title: item.title, amount: item.amount, currency: item.currency,
        ...(item.category ? { category: item.category } : {}), ...(item.vendor ? { vendor: item.vendor } : {}),
        // Noon of that day where the person is, so the day is the same in every time zone nearby.
        incurredOn: new Date(y, m - 1, d, 12, 0, 0),
      });
      return { message: MADE, link: { to: '/expenses', label: 'Open expenses' } };
    }
    case 'add_income':
      await s.createIncome({
        organizationId: org, workspaceId: item.workspaceId, title: item.title, payer: item.payer, amount: item.amount, currency: item.currency,
        receivedOn: item.day, method: item.method || null, reference: item.reference || null, notes: null,
      });
      return { message: MADE, link: { to: '/income', label: 'Open income' } };

    case 'draft_template':
      await s.saveTemplate({ organizationId: org, workspaceId: item.workspaceId, createdBy: actor.userId, name: item.name, subject: item.subject, bodyHtml: textToEmailHtml(item.body) });
      return { message: 'Saved. It was not sent.', link: { to: '/email?tab=templates', label: 'Open templates' } };
    case 'draft_campaign':
      // A draft: no mailbox is chosen, no time is set and nobody is added. It goes nowhere until the person sends it on the Email page.
      await s.createCampaign({
        organizationId: org, workspaceId: item.workspaceId, createdBy: actor.userId, accountId: null, kind: 'bulk',
        name: item.name, subject: item.subject, bodyHtml: textToEmailHtml(item.body), scheduledAt: null,
      });
      return { message: 'Saved as a draft. It was not sent.', link: { to: '/email?tab=campaigns', label: 'Open campaigns' } };

    case 'leave_request':
      await s.createLeaveRequest(org, actor.userId, {
        userId: actor.userId, leaveType: item.leaveType, startDate: item.startDate, endDate: item.endDate, days: item.days, halfDay: item.halfDay, reason: item.reason || null,
      });
      return { message: 'Asked for.', link: actor.hr ? { to: '/hr?tab=leave', label: 'Open leave' } : null };

    case 'create_pay_run': {
      const made = await s.createPayRun(org, actor.userId, actor.displayName, {
        periodStart: new Date(item.periodStart), periodEnd: new Date(item.periodEnd), payDate: item.payDay ? new Date(item.payDay) : null,
        notes: item.notes || null, timeZone: item.timeZone, currency: item.currency, onlyUserId: item.personId,
      });
      return {
        message: item.personId
          ? `Pay run saved as a draft for ${item.personName}. Check it on the Payroll page, then finish it to make the payslip.`
          : `Pay run saved as a draft for ${made.people} ${made.people === 1 ? 'person' : 'people'}. Check it on the Payroll page, then finish it to make the payslips.`,
        link: { to: '/payroll', label: 'Open payroll' },
      };
    }

    case 'draft_agreement': {
      if (!item.workspaceId) throw new PlainError('Choose a workspace first, then try again.');
      const agreement = await s.draftAgreement(item.workspaceId, { name: item.customerName, email: item.customerEmail }, { type: item.agreementType, title: item.title, brief: item.brief });
      const how = 'Open it to write the text, by hand or with “Draft with AI”.';
      return {
        message: agreement.written
          ? 'Agreement written and saved as a draft. It was not sent. Read it, then send it for signing yourself.'
          : item.brief && agreement.problem
            ? `Agreement saved as a draft, but its text was not written: ${agreement.problem.replace(/\s+$/, '')}${/[.!?]$/.test(agreement.problem.trim()) ? '' : '.'} ${how}`
            : `Agreement saved as a draft. It was not sent. ${how}`,
        link: { to: `/crm/agreements/${agreement.id}/edit`, label: 'Open the agreement' },
      };
    }

    case 'draft_invoice': {
      if (!item.workspaceId) throw new PlainError('Choose a workspace first, then try again.');
      const inv = await s.draftInvoice(item.workspaceId, { name: item.customerName, email: item.customerEmail }, { currency: item.currency, notes: item.notes, lines: item.lines });
      return { message: `${inv.number} saved as a draft. It was not sent.`, link: { to: `/crm/invoices/${inv.id}`, label: 'Open the invoice' } };
    }

    case 'invite_person': {
      const sent = await s.invitePerson({
        organizationId: org, projectId: item.projectId, projectName: item.projectName, email: item.email, projectRole: item.projectRole, teamRole: item.teamRole,
        inviter: { userId: actor.userId, name: actor.displayName, email: actor.email },
      });
      return {
        message: sent.emailed ? `Invited. The email went to ${item.email}.` : `The invitation was made, but the email did not go out. Send them this link yourself: ${sent.link}`,
        link: { to: '/team', label: 'Open the team' },
      };
    }
    case 'set_person_role':
      await s.setPersonRole(org, item.personId, item.role);
      return { message: 'Changed.', link: { to: '/team', label: 'Open the team' } };
    case 'set_person_page':
      await s.setPersonPage(org, { userId: item.personId, role: item.personRole }, item.area, item.open, actor.userId);
      return { message: 'Changed.', link: { to: '/team', label: 'Open the team' } };

    case 'create_company': {
      const company = await s.createCompany({
        organizationId: org, workspaceId: item.workspaceId, name: item.name, website: item.website, email: item.email, phone: item.phone, industry: item.industry,
      }, actor.userId);
      return { message: MADE, link: { to: `/crm/companies/${company.id}`, label: 'Open the company' } };
    }
    case 'log_call': {
      const contactId = item.leadId ?? from(item.leadItem)?.id ?? '';
      let occurredAt: Date | null = null;
      if (item.day) {
        const [y, m, d] = item.day.split('-').map(Number);
        // Noon of that day where the person is: the hour was not said, and noon keeps the day the same nearby.
        occurredAt = new Date(y, m - 1, d, 12, 0, 0);
      }
      await s.logCall({ organizationId: org, workspaceId: item.workspaceId, contactId, description: item.description, outcome: item.outcome, occurredAt }, actor.userId);
      return { message: MADE, link: { to: `/crm/contacts/${contactId}`, label: 'Open the lead' } };
    }
    case 'draft_quote': {
      const quote = await s.draftQuote(item.workspaceId, item.dealId, { title: item.title, currency: item.currency });
      return { message: 'Quote saved as a draft. It was not sent.', link: { to: `/crm/agreements/${quote.id}/edit`, label: 'Open the quote' } };
    }

    case 'record_payment':
      await s.recordPayment(item.workspaceId, item.invoiceId, { revision: item.revision, amount: item.amount, paidOn: item.day, method: item.method, reference: item.reference });
      return { message: 'Payment recorded. A receipt was made.', link: { to: `/crm/invoices/${item.invoiceId}`, label: 'Open the invoice' } };
    case 'update_company':
      await s.updateCompany(org, { ...item.changes });
      return { message: 'Changed.', link: { to: '/settings?tab=organization', label: 'Open the settings' } };

    case 'draft_social_post': {
      const draft = await s.draftSocialPost({ organizationId: org, workspaceId: item.workspaceId, title: item.title, body: item.text, userId: actor.userId });
      const id = draft && typeof draft === 'object' && typeof draft.id === 'string' ? draft.id : '';
      return { message: 'Saved as a draft. It was not posted.', link: { to: '/social', label: 'Open Social media' }, ...(id ? { made: { id, name: item.title, workspaceId: item.workspaceId } } : {}) };
    }

    // Only ever here after the person ticked it (it starts unticked) and pressed "Yes, do it".
    case 'schedule_social_post': {
      const draftId = item.postId ?? from(item.postItem)?.id ?? null;
      const now = item.day === null || item.time === null;
      let scheduledAt: Date | undefined;
      if (!now) {
        const [y, m, d] = (item.day as string).split('-').map(Number);
        const [hh, mm] = (item.time as string).split(':').map(Number);
        // The day and the time are the person's own: their clock, their time zone.
        scheduledAt = new Date(y, m - 1, d, hh, mm, 0);
        if (scheduledAt.getTime() <= Date.now()) throw new PlainError('That time has passed. Ask again with a new time.');
      }
      await s.scheduleSocialPosts({
        organizationId: org, workspaceId: item.workspaceId, userId: actor.userId, title: item.title, body: item.text, media: item.media,
        ...(scheduledAt ? { scheduledAt } : {}),
        posts: item.accounts.map((a) => ({ accountId: a.accountId, options: a.options })),
      });
      // The draft is on the calendar now: it leaves the drafts. When that fails it only stays there too.
      if (draftId) await s.removeSocialDrafts([draftId]).catch(() => undefined);
      if (now) {
        // Not waited for: a video can take minutes, and the Social media page shows each account's result as it comes.
        void s.publishSocialNow().catch(() => undefined);
        return { message: 'Posting now. A video can take a few minutes.', link: { to: '/social', label: 'Open Social media' } };
      }
      return { message: `Scheduled for ${dayText(item.day)} at ${item.time}. You can change or stop it on the Social media page.`, link: { to: '/social', label: 'Open Social media' } };
    }

    // A reel or a picture is not made here: the AI page has the AI Studio make it and shows it in the chat (src/lib/aiChat/media.ts).
    case 'make_media':
      throw new PlainError('A reel or picture is made on the AI page itself.');
  }
}

/**
 * Makes the ticked changes in order. `onProgress(done, total)` is told before
 * the first and after each one. Never throws.
 */
export async function applyItems(items: PlanItem[], actor: AiActor, services?: AiServices, onProgress?: (done: number, total: number) => void): Promise<ItemResult[]> {
  const s = services ?? (await realServices());
  const made = new Map<string, Made>();
  const ticked = new Map(items.map((i) => [i.id, i]));
  const failed = new Set<string>();
  const results: ItemResult[] = [];
  onProgress?.(0, items.length);
  for (const item of items) {
    let result: ItemResult;
    if (item.needs && !made.has(item.needs)) {
      const why = ticked.has(item.needs) || failed.has(item.needs) ? 'which was not made' : 'which was not ticked';
      result = { id: item.id, ok: false, message: `Not made: it needs “${parentName(item)}”, ${why}.`, link: null };
    } else {
      try {
        const out = await applyOne(item, actor, s, made);
        if (out.made) made.set(item.id, out.made);
        result = { id: item.id, ok: true, message: out.message, link: out.link };
      } catch (err) {
        result = { id: item.id, ok: false, message: err instanceof PlainError ? err.message : publicMessage(err, 'It could not be saved.'), link: null };
      }
    }
    if (!result.ok) failed.add(item.id);
    results.push(result);
    onProgress?.(results.length, items.length);
  }
  return results;
}

/** "3 made, 1 not made." */
export function resultWords(results: ItemResult[]): string {
  const ok = results.filter((r) => r.ok).length;
  const bad = results.length - ok;
  if (results.length === 0) return 'Nothing was changed.';
  if (bad === 0) return ok === 1 ? 'Done: 1 change made.' : `Done: ${ok} changes made.`;
  if (ok === 0) return bad === 1 ? 'The change could not be made.' : `None of the ${bad} changes could be made.`;
  return `${ok} made, ${bad} not made.`;
}

export { localDay };
