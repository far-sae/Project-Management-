// What an agent read, written as the data the AI gets: one section per kind
// of thing, one line per thing, each named by a ref (P1, T3, L2…) that the AI
// uses in its plan and that src/lib/aiChat/plan.ts turns back into the thing.
// No ids ever leave the page: the refs stand in for them.
import { AI_DATA_CHARS_MAX, AI_DATA_LINE_MAX, AI_DATA_LINES_MAX, type AiDataSection } from '../../../api/_automation/shared/aiChat';
import { PAY_FILING_SECTION, payFilingLines, speaksOfPay } from '../../../api/_payroll/shared/filing';
import { isPlatform, PLATFORM_NAME } from '../../../api/_social/shared/platforms';
import type { Performance } from '@/lib/socialPerformance';
import { isDoneColumn, leadName, TEAM_ROLE_NAME } from './plan';
import { whenIn } from './read';
import type { AgentId, AiCtx } from './types';

/** The most of each kind of thing one turn sends: the newest first, as the readers sort them. */
export const DATA_LIMITS = { tasks: 300, leads: 300, deals: 200, followUps: 200, invoices: 300, hours: 300, leave: 200, templates: 100, campaigns: 100, companies: 300, documents: 300, agreements: 100 } as const;

const money = (n: number) => n.toFixed(2);
const minor = (n: number) => (n / 100).toFixed(2);
const hm = (seconds: number) => `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
const orNone = (lines: string[], none = 'None.') => (lines.length > 0 ? lines : [none]);
const bits = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' | ');

function you(ctx: AiCtx): AiDataSection {
  const me = ctx.people.find((p) => p.userId === ctx.me.userId);
  const ref = me ? ` (${me.ref})` : '';
  const lines = [
    ctx.rights.owner ? `You are ${ctx.me.name}${ref}, the owner of the team ${ctx.organizationName}.` : `You are ${ctx.me.name}${ref}, in the team ${ctx.organizationName}.`,
  ];
  if (ctx.rights.viewer) lines.push('You can only look at things in this team, not change them.');
  else lines.push(ctx.rights.canDelete ? 'You may delete things.' : 'You may not delete things.');
  return { name: 'you', lines };
}

function workspaces(ctx: AiCtx): AiDataSection {
  return { name: 'workspaces', lines: orNone(ctx.workspaces.map((w) => `${w.ref} ${w.name}${w.id === ctx.workspaceId ? ' (the one you are in now)' : ''}`), 'No workspace yet.') };
}

function projects(ctx: AiCtx): AiDataSection[] {
  const personRef = new Map(ctx.people.map((p) => [p.userId, p]));
  const wsRef = new Map(ctx.workspaces.map((w) => [w.id, w.ref]));
  const projectRef = new Map(ctx.projects.map((p) => [p.id, p.ref]));
  const out: AiDataSection[] = [
    {
      name: 'projects',
      lines: orNone(ctx.projects.map((p) => {
        const columns = p.columns.map((c) => `${c.id} (${c.title}${isDoneColumn(c) ? ', a done column' : ''})`).join(', ');
        const people = p.memberIds.map((id) => personRef.get(id)).filter(Boolean).map((x) => `${x!.ref} ${x!.name || x!.email}`).join(', ');
        return bits(`${p.ref} ${p.name}`, p.workspaceId && wsRef.get(p.workspaceId) ? `workspace ${wsRef.get(p.workspaceId)}` : null, `columns: ${columns}`, `people: ${people || 'nobody'}`, !p.canChange && 'you can only look at it', p.canManage && 'you run it (you may rename or delete it)');
      }), 'No projects yet.'),
    },
    {
      name: 'tasks',
      lines: orNone(ctx.tasks.slice(0, DATA_LIMITS.tasks).map((t) => {
        const people = t.assignees.map((a) => `${personRef.get(a.userId)?.ref ?? '-'} ${a.displayName}`).join(', ');
        return bits(`${t.ref} ${t.title}`, `project ${projectRef.get(t.projectId) ?? '-'}`, `status ${t.status}`, `due ${t.dueDay ?? 'none'}`, `people: ${people || 'nobody'}`, `priority ${t.priority}`);
      }), 'No tasks yet.'),
    },
  ];
  if (ctx.projectLimit && ctx.projectLimit.limit !== null) out.push({ name: 'limits', lines: [`Projects on the plan: ${ctx.projectLimit.used} of ${ctx.projectLimit.limit} used.`] });
  const focus = ctx.focusProjectId ? ctx.projects.find((p) => p.id === ctx.focusProjectId) : undefined;
  if (focus) out.push({ name: 'looking_at', lines: [`The person opened this from the project ${focus.ref} ${focus.name}.`] });
  return out;
}

/**
 * The team and who runs it, for the Projects agent: what this person may do
 * with invitations, roles and pages, and (for somebody who may change roles)
 * each person's role in the whole team. Nothing for somebody who may do none.
 */
function team(ctx: AiCtx): AiDataSection[] {
  const may: string[] = [];
  if (ctx.rights.canInvite) may.push('You may invite people to the projects you run.');
  if (ctx.rights.owner) may.push('You may change the role of anybody in the team but your own: Org admin, member or viewer.');
  else if (ctx.rights.admin) may.push('You may change a person between member and viewer. Only the owner makes or changes an Org admin.');
  if (ctx.rights.owner) may.push('You may open and close pages for one person.');
  const out: AiDataSection[] = [];
  if (may.length > 0) out.push({ name: 'you_may', lines: may });
  if (ctx.rights.admin || ctx.rights.owner) {
    const listed = ctx.people.filter((p) => p.teamRole);
    if (listed.length > 0) out.push({ name: 'team', lines: listed.map((p) => bits(`${p.ref} ${p.name}${p.email ? ` <${p.email}>` : ''}`, TEAM_ROLE_NAME[p.teamRole!])) });
  }
  return out;
}

function people(ctx: AiCtx): AiDataSection {
  return { name: 'people', lines: orNone(ctx.people.map((p) => `${p.ref} ${p.name}${p.email ? ` <${p.email}>` : ''}`)) };
}

function leads(ctx: AiCtx, withEmailOnly = false): AiDataSection {
  const list = ctx.leads.filter((l) => !withEmailOnly || l.email).slice(0, DATA_LIMITS.leads);
  return {
    name: 'leads',
    lines: orNone(list.map((l) => bits(`${l.ref} ${leadName(l)}`, l.company && `company ${l.company}`, l.jobTitle && `job ${l.jobTitle}`, l.email && `email ${l.email}`, l.phone && `phone ${l.phone}`, `status ${l.status}`)), 'No leads yet.'),
  };
}

function crm(ctx: AiCtx): AiDataSection[] {
  const leadRef = new Map(ctx.leads.map((l) => [l.id, l.ref]));
  const stage = new Map(ctx.stages.map((s) => [s.id, s]));
  const company = new Map((ctx.companies ?? []).map((c) => [c.id, c.name]));
  return [
    // What this person may do with a lead, as the buttons on a lead's page have it.
    {
      name: 'you_may',
      lines: [
        ctx.rights.canEmailLeads ? 'You may email leads.' : 'You may not email leads.',
        ctx.rights.canPlanMeetings ? 'You may plan meetings with leads.' : 'You may not plan meetings with leads.',
      ],
    },
    leads(ctx),
    { name: 'lead_statuses', lines: [ctx.leadStatuses.join(', ')] },
    { name: 'stages', lines: orNone(ctx.stages.map((s) => `${s.ref} ${s.name} (${s.status})`), 'No deal stages yet.') },
    {
      name: 'deals',
      lines: orNone(ctx.deals.slice(0, DATA_LIMITS.deals).map((d) => bits(
        `${d.ref} ${d.name}`, `${money(d.value)} ${d.currency ?? ctx.currency}`, stage.get(d.stageId) ? `stage ${stage.get(d.stageId)!.ref} ${stage.get(d.stageId)!.name}` : null,
        d.contactId && leadRef.get(d.contactId) ? `lead ${leadRef.get(d.contactId)}` : null,
        d.companyId && company.get(d.companyId) ? `company ${company.get(d.companyId)}` : null, d.status,
      )), 'No deals yet.'),
    },
    {
      name: 'follow_ups',
      lines: orNone(ctx.followUps.slice(0, DATA_LIMITS.followUps).map((f) => bits(f.ref ? `${f.ref} ${f.title}` : f.title, `due ${f.dueDay ?? 'none'}`, f.contactId && leadRef.get(f.contactId) ? `lead ${leadRef.get(f.contactId)}` : null, f.done ? 'done' : 'open'))),
    },
  ];
}

function email(ctx: AiCtx): AiDataSection[] {
  return [
    { name: 'templates', lines: orNone(ctx.templates.slice(0, DATA_LIMITS.templates).map((t) => bits(t.name, `subject ${t.subject}`)), 'No templates yet.') },
    { name: 'campaigns', lines: orNone(ctx.campaigns.slice(0, DATA_LIMITS.campaigns).map((c) => bits(c.name, c.status, `${c.sent} sent`, c.day)), 'No campaigns yet.') },
  ];
}

function hr(ctx: AiCtx): AiDataSection[] {
  const days = new Map<string, { name: string; day: string; seconds: number; open: boolean }>();
  for (const h of ctx.hours) {
    const key = `${h.userId}|${h.day}`;
    const was = days.get(key) ?? { name: h.name, day: h.day, seconds: 0, open: false };
    days.set(key, { ...was, seconds: was.seconds + Math.max(0, h.seconds), open: was.open || h.open });
  }
  return [
    { name: 'leave', lines: orNone(ctx.leave.slice(0, DATA_LIMITS.leave).map((l) => bits(l.ref ? `${l.ref} ${l.name}` : l.name, l.leaveType, l.startDate === l.endDate ? l.startDate : `${l.startDate} to ${l.endDate}`, `${l.days} ${l.days === 1 ? 'day' : 'days'}`, l.status))) },
    { name: 'hours', lines: orNone([...days.values()].slice(0, DATA_LIMITS.hours).map((d) => bits(d.name, d.day, `${hm(d.seconds)}${d.open ? ' (still clocked in)' : ''}`))) },
  ];
}

/** The agreements, each with the lines of its text that name money (of the ones whose text was read). */
function agreements(ctx: AiCtx): AiDataSection[] {
  if (ctx.agreements === undefined) return [];
  const lines = ctx.agreements.slice(0, DATA_LIMITS.agreements).flatMap((a) => [
    bits(a.ref, a.type, a.title, a.people.length > 0 && `with ${a.people.join(', ')}`, a.status, a.created && `made ${a.created}`),
    ...a.terms.map((term) => `${a.ref} says: ${term}`),
  ]);
  return [{ name: 'agreements', lines: orNone(lines, 'No agreements yet.') }];
}

function invoices(ctx: AiCtx): AiDataSection {
  return {
    name: 'invoices',
    lines: orNone(ctx.invoices.slice(0, DATA_LIMITS.invoices).map((i) => bits(i.number, i.customer, i.status, `${minor(i.totalMinor)} ${i.currency}, ${minor(i.paidMinor)} paid`, `issued ${i.issueDate}`, `due ${i.dueDate}`)), 'No invoices yet.'),
  };
}

const n = (v: number) => Math.round(v).toLocaleString('en-GB');
const pct = (v: number | null) => (v === null ? 'not known' : `${(Math.round(v * 10) / 10).toLocaleString('en-GB')}%`);
const platformName = (p: string) => (isPlatform(p) ? PLATFORM_NAME[p] : p ? p[0].toUpperCase() + p.slice(1) : 'Other');
const snippet = (text: string, max = 200) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const AUTOPILOT_MODE: Record<string, string> = { off: 'Off', ask: 'Ask me first', auto: 'Fully automatic' };
const NOTE_WORDS: Record<string, string> = { study: 'Study of your pages', plan: 'Plan', problem: 'Needs your attention' };

/** How the posts did, from the same figures as Social → Analytics (the last 30 days). */
function socialResults(p: Performance, zone: string): string[] {
  if (!p.known) return ['No numbers have been read from the pages yet.'];
  if (!p.any) return ['No posts went out in the last 30 days.'];
  const t = p.totals;
  const lines = [
    `Last 30 days: ${t.posts} ${t.posts === 1 ? 'post' : 'posts'}, ${n(t.views)} views, ${n(t.reach)} reach, ${n(t.engagement)} likes, comments, shares and saves; engagement rate ${pct(t.rate)}.`,
    `The ${p.before.days} days before: ${p.before.posts} posts, ${n(p.before.views)} views, ${n(p.before.reach)} reach.`,
  ];
  for (const post of p.top.slice(0, 5)) {
    const when = post.postedAt ? `posted ${whenIn(post.postedAt, zone)}` : '';
    lines.push(bits(`Top post: ${platformName(post.platform)}${post.postType ? ` ${post.postType}` : ''}`, `"${snippet(post.caption || 'No caption', 120)}"`, `${n(post.views)} views`, `${n(post.reach)} reach`, when));
  }
  for (const row of p.byPlatform) lines.push(bits(`On ${platformName(row.platform)}`, `${row.posts} posts`, `${n(row.views)} views`, `${n(row.reach)} reach`, `engagement rate ${pct(row.rate)}`));
  const days = p.byWeekday.filter((d) => d.posts > 0).sort((a, b) => b.avgViews - a.avgViews).slice(0, 3);
  if (days.length > 0) lines.push(`Best days: ${days.map((d) => `${d.label} (${n(d.avgViews)} views a post, ${d.posts} posts)`).join(', ')}.`);
  const hours = p.byHour.filter((h) => h.posts > 0).sort((a, b) => b.avgViews - a.avgViews).slice(0, 3);
  if (hours.length > 0) lines.push(`Best hours: ${hours.map((h) => `${String(h.hour).padStart(2, '0')}:00 (${n(h.avgViews)} views a post, ${h.posts} posts)`).join(', ')}.`);
  lines.push(
    p.ads.any
      ? `From ads vs normal: ${n(p.ads.adViews)} views from ads and ${n(p.ads.organicViews)} normal views (${pct(p.ads.share)} from ads), from the ${p.ads.posts} posts whose platform says which is which.`
      : 'From ads vs normal: not known; the platforms did not say which views came from ads.',
  );
  return lines;
}

/** Social media of the workspace the person is in: what they may do, the accounts, the posts, the numbers, the autopilot and the trends. */
function social(ctx: AiCtx): AiDataSection[] {
  const s = ctx.social;
  const may = ctx.rights.canPostSocial
    ? ['You may make posts for social media and put them on the calendar.']
    : ['You may not make posts for social media.'];
  if (!s) return [{ name: 'you_may', lines: may }, { name: 'social', lines: ['Social media could not be read.'] }];
  const account = new Map(s.accounts.map((a) => [a.id, a]));
  const out: AiDataSection[] = [
    { name: 'you_may', lines: may },
    { name: 'social_workspace', lines: [`Everything below is of the workspace ${s.workspaceName || 'you are in'} only.`] },
    { name: 'social_accounts', lines: orNone(s.accounts.map((a) => bits(`${a.ref} ${platformName(a.provider)}`, a.name, a.connected ? 'connected' : 'not connected')), 'No accounts connected yet.') },
    {
      name: 'social_posts',
      lines: orNone(s.posts.map((p) => {
        const on = p.accountId ? account.get(p.accountId) : undefined;
        return bits(
          `${p.ref} ${p.title || 'Post'}`,
          `${p.status.replace(/_/g, ' ')}${p.when ? ` ${p.when}` : ''}`,
          p.media ? (p.media.kind === 'video' ? 'video' : 'picture') : 'no picture or video',
          on && `on ${platformName(on.provider)}`,
          `"${snippet(p.text)}"`,
        );
      }), 'No posts yet.'),
    },
    { name: 'social_results', lines: s.results ? socialResults(s.results, ctx.timeZone) : ['The numbers of the posts could not be read.'] },
  ];
  if (s.autopilot) {
    const a = s.autopilot;
    out.push({
      name: 'social_autopilot',
      lines: [
        bits(`Autopilot: ${AUTOPILOT_MODE[a.mode] ?? a.mode}`, `${a.postsPerWeek} posts a week`, `${a.jobs.waiting} pictures or videos waiting`, `${a.jobs.running} being made`, `${a.jobs.failed} failed`),
        ...a.notes.map((note) => bits(NOTE_WORDS[note.kind] ?? note.kind, note.title, snippet(note.body, 300))),
      ],
    });
  }
  if (s.trends) out.push({ name: 'social_trends', lines: orNone(s.trends.map((t) => `${t.title}: ${t.line}`), 'No trends read yet.') });
  return out;
}

const CLOSED_WORDS: Record<NonNullable<AiCtx['closed']>[number], string> = {
  projects: 'projects and tasks', crm: 'the CRM (leads and deals)', email: 'email', hr: "the team's leave and hours", invoices: 'invoices',
};

/**
 * The data one agent's turn sends. An agent that may speak of pay (HR, Money,
 * Reports) also reads whether the team's payroll is an estimate or filed by a
 * partner; the server writes that part again from the team's country.
 */
export function dataFor(agent: AgentId, ctx: AiCtx): AiDataSection[] {
  const sections = sectionsFor(agent, ctx);
  return speaksOfPay(agent) ? [...sections, { name: PAY_FILING_SECTION, lines: payFilingLines(ctx.payFiling ?? 'estimate') }] : sections;
}

function sectionsFor(agent: AgentId, ctx: AiCtx): AiDataSection[] {
  const closed = new Set(ctx.closed ?? []);
  switch (agent) {
    case 'projects':
      return [you(ctx), ...team(ctx), workspaces(ctx), ...projects(ctx)];
    case 'sales':
      return [
        you(ctx), people(ctx), ...crm(ctx),
        // So a company is not added twice.
        ...(ctx.companies ? [{ name: 'companies', lines: orNone(ctx.companies.slice(0, DATA_LIMITS.companies).map((c) => c.name), 'No companies yet.') }] : []),
      ];
    case 'email':
      return [you(ctx), ...email(ctx)];
    case 'social':
      return [you(ctx), ...social(ctx)];
    case 'hr':
      return [
        you(ctx),
        {
          name: 'you_may',
          lines: [
            ctx.rights.seesTeamTime ? 'You may approve or decline the leave of the team.' : 'You may not decide leave: you see only your own.',
            ctx.rights.canRunPayroll ? 'You may make a pay run (the payslips are made from it).' : 'You may not make a pay run.',
          ],
        },
        // Who a payslip can be for: only for somebody who may make one.
        ...(ctx.rights.canRunPayroll ? [people(ctx)] : []),
        ...hr(ctx),
        // The documents HR keeps, to answer from: only for somebody who sees the people in HR.
        ...(ctx.rights.seesHrPeople && ctx.documents
          ? [{
              name: 'documents',
              lines: orNone(ctx.documents.slice(0, DATA_LIMITS.documents).map((d) => bits(d.name, d.category, d.title, d.expiresOn ? `runs out ${d.expiresOn}` : 'no end date')), 'No documents yet.'),
            }]
          : []),
      ];
    case 'money':
      return [
        you(ctx),
        {
          name: 'you_may',
          lines: [
            ctx.rights.canAddIncome ? 'You may write down money that came in.' : 'You may not write down money that came in.',
            ...(ctx.rights.canRecordPayment ? ['You may record a payment on an invoice.'] : []),
            ...(ctx.rights.admin ? ['You may change the company settings (name, currency, time zone).'] : []),
          ],
        },
        { name: 'currency', lines: [`The team's own currency: ${ctx.currency}.`] },
        // The company as it is set now, for somebody who may change it.
        ...(ctx.rights.admin
          ? [{ name: 'company', lines: [`Name: ${ctx.organizationName}`, `Currency: ${ctx.currency}`, `Time zone: ${ctx.companyTimeZone || 'not chosen (each person’s own)'}`] }]
          : []),
        leads(ctx, true),
        invoices(ctx),
        ...agreements(ctx),
      ];
    case 'reports': {
      const out = [you(ctx)];
      if (!closed.has('projects')) out.push(...projects(ctx));
      if (!closed.has('crm')) out.push(...crm(ctx));
      if (!closed.has('email')) out.push(...email(ctx));
      out.push(...hr(ctx));
      if (!closed.has('invoices')) out.push(invoices(ctx));
      if (closed.size > 0) out.push({ name: 'not_open', lines: [`Not open for you, so not read: ${[...closed].map((c) => CLOSED_WORDS[c]).join(', ')}.`] });
      return out;
    }
  }
}

const charsOf = (sections: AiDataSection[]) => sections.reduce((n, s) => n + s.lines.reduce((m, l) => m + l.length, 0), 0);

/**
 * The data cut to what the server takes: lines and sections no longer than
 * allowed, and in all no more than the limit. The biggest section loses its
 * last (oldest) lines first, and says how many it left out.
 */
export function fitData(sections: AiDataSection[]): AiDataSection[] {
  const more = (n: number) => `…and ${n} more, not shown.`;
  const out = sections.map((s) => {
    const lines = s.lines.map((l) => (l.length > AI_DATA_LINE_MAX ? `${l.slice(0, AI_DATA_LINE_MAX - 1)}…` : l));
    if (lines.length <= AI_DATA_LINES_MAX) return { name: s.name, lines };
    const keep = lines.slice(0, AI_DATA_LINES_MAX - 1);
    return { name: s.name, lines: [...keep, more(lines.length - keep.length)], hidden: lines.length - keep.length };
  }) as Array<AiDataSection & { hidden?: number }>;
  while (charsOf(out) > AI_DATA_CHARS_MAX) {
    const biggest = out.reduce((a, b) => (charsOf([b]) > charsOf([a]) ? b : a));
    const real = biggest.lines.filter((l) => !l.startsWith('…and '));
    if (real.length <= 1) break;
    const keep = real.slice(0, Math.max(1, Math.floor(real.length * 0.8)));
    const hidden = (biggest.hidden ?? 0) + (real.length - keep.length);
    biggest.lines = [...keep, more(hidden)];
    biggest.hidden = hidden;
  }
  return out.map(({ name, lines }) => ({ name, lines }));
}
