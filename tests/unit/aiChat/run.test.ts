// One message, several agents at once: each reads its part, asks the server,
// and turns the answer into a plan. The page is told every change, so the
// cards move while the agents work.
import { describe, expect, it, vi } from 'vitest';
import { historyOf, runAgents, type AgentRun } from '@/lib/aiChat/run';
import type { Readers } from '@/lib/aiChat/read';
import type { AiTurnReply, AiTurnRequest } from '../../../api/_automation/shared/aiChat';
import { AutomationError } from '@/services/automation/client';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { ORG, SAM, WS } from './fixtures';

const none = async () => [];
const READERS: Readers = {
  workspaces: async () => [{ workspaceId: WS, name: 'Studio' }],
  projects: none, tasks: none, plan: async () => null, leads: none, companies: none, stages: none, deals: none,
  followUps: none, templates: none, campaigns: none, leave: none, hours: none, invoices: none,
};

const ENV = {
  organizationId: ORG, organizationName: 'Northwind Studio', workspaceId: WS, me: SAM, timeZone: 'Europe/London', now: new Date('2026-12-07T10:00:00Z'),
  rights: { viewer: false, canDelete: true, owner: true, seesTeamTime: true }, focusProjectId: null,
  open: { projects: true, crm: true, email: true, invoices: true }, people: [], currency: 'GBP',
};

describe('runAgents', () => {
  it('runs every agent, tells the page each step, and gives each its own plan with ids that never clash', async () => {
    const asked: AiTurnRequest[] = [];
    const ask = vi.fn(async (req: AiTurnRequest): Promise<AiTurnReply> => {
      asked.push(req);
      if (req.agent === 'projects') return { reply: 'A new project.', question: null, actions: [{ type: 'create_project', name: 'Website', description: null, workspace: null }], dropped: 0 };
      return { reply: 'A new lead.', question: null, actions: [{ type: 'create_lead', first_name: 'Dana', last_name: null, email: null, phone: null, job_title: null, company: null, notes: null }], dropped: 1 };
    });
    const seen: AgentRun[][] = [];
    const runs = await runAgents(['projects', 'sales'], { message: 'make a project and a lead', history: [{ role: 'user', text: 'hi' }], env: ENV }, { readers: READERS, ask }, (r) => seen.push(r));
    expect(runs.map((r) => [r.agent, r.status, r.reply])).toEqual([['projects', 'done', 'A new project.'], ['sales', 'done', 'A new lead.']]);
    expect(runs[0].items.map((i) => i.id)).toEqual(['a1']);
    expect(runs[1].items.map((i) => i.id)).toEqual(['a101']);
    expect(runs[1].notes).toEqual(['1 change the AI wrote could not be used and was left out.']);
    expect(runs[0].steps.map((s) => [s.text, s.state])).toEqual([
      ['Reading your projects…', 'done'], ['Read 1 workspace', 'done'], ['No projects yet', 'done'], ['Writing the plan…', 'done'], ['Planned 1 change', 'done'],
    ]);
    // The page saw them waiting, reading and thinking before they were done.
    const statuses = new Set(seen.flatMap((s) => s.map((r) => r.status)));
    for (const st of ['reading', 'thinking', 'done']) expect(statuses.has(st as AgentRun['status'])).toBe(true);
    expect(asked[0]).toMatchObject({ organizationId: ORG, workspaceId: WS, agent: 'projects', message: 'make a project and a lead', history: [{ role: 'user', text: 'hi' }], timeZone: 'Europe/London' });
    expect(asked[0].data.map((d) => d.name)).toContain('projects');
  });

  it('one agent failing does not stop the others; the sentence is plain', async () => {
    const ask = vi.fn(async (req: AiTurnRequest): Promise<AiTurnReply> => {
      if (req.agent === 'sales') throw new AutomationError(OUT_OF_CREDITS_MESSAGE, 402);
      if (req.agent === 'email') throw new Error('TypeError: x is not a function');
      return { reply: 'You have 0 tasks.', question: null, actions: [], dropped: 0 };
    });
    const runs = await runAgents(['reports', 'sales', 'email'], { message: 'x', history: [], env: ENV }, { readers: READERS, ask }, () => undefined);
    expect(runs.map((r) => [r.status, r.error])).toEqual([
      ['done', null],
      ['failed', OUT_OF_CREDITS_MESSAGE],
      ['failed', 'The request could not be completed. Please try again.'],
    ]);
    expect(runs[0].steps.at(-1)?.text).toBe('Answered');
    expect(runs[1].steps.at(-1)).toEqual({ text: 'Could not finish', state: 'failed' });
  });

  it('a question from the agent plans nothing and is kept to be shown', async () => {
    const ask = async (): Promise<AiTurnReply> => ({ reply: '', question: 'Which project?', actions: [], dropped: 0 });
    const [run] = await runAgents(['projects'], { message: 'add a task', history: [], env: ENV }, { readers: READERS, ask }, () => undefined);
    expect(run).toMatchObject({ status: 'done', question: 'Which project?', items: [] });
    expect(run.steps.at(-1)?.text).toBe('Asked a question');
  });
});

describe('historyOf', () => {
  it('the last ten messages, the agents\' answers as one text', () => {
    const msgs = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}`, payload: {} })) as Array<{ role: 'user' | 'assistant'; content: string; payload: unknown }>;
    const h = historyOf(msgs);
    expect(h).toHaveLength(10);
    expect(h[0]).toEqual({ role: 'user', text: 'm2' });
  });
});
