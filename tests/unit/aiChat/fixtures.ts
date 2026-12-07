// A made-up team for the AI page's tests: Northwind Studio, with Sam (the
// person asking), Dana, Tom Okafor and Priya Nair.
import type { AiCtx } from '@/lib/aiChat/types';

export const ORG = 'org-north';
export const WS = 'ws-studio';
export const SAM = { userId: 'u-sam', name: 'Sam', email: 'sam@northwind.example', photoURL: '' };
export const DANA = { userId: 'u-dana', name: 'Dana', email: 'dana@northwind.example', photoURL: '' };
export const TOM = { userId: 'u-tom', name: 'Tom Okafor', email: 'tom@northwind.example', photoURL: '' };
export const PRIYA = { userId: 'u-priya', name: 'Priya Nair', email: 'priya@northwind.example', photoURL: '' };

export const COLUMNS = [
  { id: 'undefined', title: 'Undefined task' },
  { id: 'todo', title: 'To-do' },
  { id: 'inprogress', title: 'On-Progress' },
  { id: 'done', title: 'Done' },
];

/** A brand-new account: nothing but the person. */
export function emptyCtx(over: Partial<AiCtx> = {}): AiCtx {
  return {
    organizationId: ORG,
    organizationName: 'Northwind Studio',
    workspaceId: null,
    me: SAM,
    today: '2026-12-07',
    timeZone: 'Europe/London',
    rights: { viewer: false, canDelete: true, owner: true, seesTeamTime: true },
    focusProjectId: null,
    workspaces: [],
    projects: [],
    people: [{ ...SAM, ref: 'U1' }],
    tasks: [],
    projectLimit: null,
    leads: [],
    leadStatuses: ['new', 'open', 'in_progress', 'connected'],
    stages: [],
    deals: [],
    followUps: [],
    templates: [],
    campaigns: [],
    leave: [],
    hours: [],
    invoices: [],
    currency: 'GBP',
    ...over,
  };
}

/** A team that has been working for a while. */
export function teamCtx(over: Partial<AiCtx> = {}): AiCtx {
  return emptyCtx({
    workspaceId: WS,
    workspaces: [{ ref: 'W1', id: WS, name: 'Studio' }],
    projects: [
      { ref: 'P1', id: 'p-web', name: 'Website launch', workspaceId: WS, columns: COLUMNS, memberIds: [SAM.userId, DANA.userId, TOM.userId], canChange: true },
      { ref: 'P2', id: 'p-hire', name: 'Hiring', workspaceId: WS, columns: COLUMNS, memberIds: [PRIYA.userId], canChange: false },
    ],
    people: [
      { ...SAM, ref: 'U1' },
      { ...DANA, ref: 'U2' },
      { ...TOM, ref: 'U3' },
      { ...PRIYA, ref: 'U4' },
    ],
    tasks: [
      { ref: 'T1', id: 't-logo', projectId: 'p-web', title: 'Logo', status: 'inprogress', dueDay: '2026-12-03', priority: 'medium', assignees: [{ userId: TOM.userId, displayName: 'Tom Okafor' }] },
      { ref: 'T2', id: 't-copy', projectId: 'p-web', title: 'Homepage copy', status: 'todo', dueDay: null, priority: 'low', assignees: [] },
      { ref: 'T3', id: 't-post', projectId: 'p-hire', title: 'Post the job', status: 'todo', dueDay: null, priority: 'high', assignees: [] },
    ],
    leads: [
      { ref: 'L1', id: 'c-priya', firstName: 'Priya', lastName: 'Nair', email: 'priya@acme.example', phone: '', jobTitle: 'Founder', company: 'Acme', status: 'new', workspaceId: WS },
      { ref: 'L2', id: 'c-tom', firstName: 'Tom', lastName: 'Okafor', email: '', phone: '+447700900123', jobTitle: '', company: '', status: 'open', workspaceId: WS },
    ],
    stages: [
      { ref: 'S1', id: 'st-new', name: 'New', status: 'open', workspaceId: WS },
      { ref: 'S2', id: 'st-won', name: 'Won', status: 'won', workspaceId: WS },
    ],
    deals: [{ ref: 'D1', id: 'd-site', name: 'Acme website', value: 5000, currency: 'GBP', stageId: 'st-new', status: 'open', contactId: 'c-priya', workspaceId: WS }],
    ...over,
  });
}
