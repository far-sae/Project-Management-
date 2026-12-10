// One message on the AI page: every chosen agent works at once. Each reads
// its part of the app, asks the server, and turns the answer into a plan. The
// page is told after every change, so each agent's card moves as it works
// ("Reading your projects…", "Read 4 projects", "Writing the plan…").
import { agentOf, AI_CHAT_HISTORY_MAX, type AiTurnReply, type AiTurnRequest } from '../../../api/_automation/shared/aiChat';
import { errorSentence } from '@/services/automation/client';
import { dataFor, fitData } from './data';
import { resolvePlan } from './plan';
import { readFor, type ReadEnv, type Readers } from './read';
import type { AgentId, PlanItem } from './types';

export type StepState = 'working' | 'done' | 'failed';
export type RunStep = { text: string; state: StepState };

/** One agent's work on one message: what the card and the side panel show. */
export type AgentRun = {
  agent: AgentId;
  status: 'waiting' | 'reading' | 'thinking' | 'done' | 'failed';
  steps: RunStep[];
  reply: string;
  question: string | null;
  items: PlanItem[];
  notes: string[];
  /** Why it stopped, in plain words. */
  error: string | null;
};

/** Where the conversation stands after an answer, for choosing who takes the next message (routeAgents). */
export function routeBefore(lastRuns: readonly AgentRun[] | undefined): { agents: AgentId[]; asked: AgentId[] } {
  const runs = lastRuns ?? [];
  return { agents: runs.map((r) => r.agent), asked: runs.filter((r) => Boolean(r.question)).map((r) => r.agent) };
}

export type TurnDeps = { readers: Readers; ask: (req: AiTurnRequest) => Promise<AiTurnReply> };
export type TurnInput = { message: string; history: AiTurnRequest['history']; env: ReadEnv };

/** Ids of each agent's changes start here, so two agents' changes never share one. */
const ID_SPAN = 100;

export const newRun = (agent: AgentId): AgentRun => ({ agent, status: 'waiting', steps: [], reply: '', question: null, items: [], notes: [], error: null });

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Runs the agents side by side. `onChange` gets a fresh copy of all the runs
 * after every change. Never throws: an agent that fails says why, the others
 * go on.
 */
export async function runAgents(agents: AgentId[], input: TurnInput, deps: TurnDeps, onChange: (runs: AgentRun[]) => void): Promise<AgentRun[]> {
  const runs = agents.map(newRun);
  const tell = () => onChange(runs.map((r) => ({ ...r, steps: r.steps.map((s) => ({ ...s })) })));
  tell();

  async function work(index: number): Promise<void> {
    const run = runs[index];
    const def = agentOf(run.agent);
    const finish = (state: StepState) => {
      const open = run.steps.find((s) => s.state === 'working');
      if (open) open.state = state;
    };
    try {
      run.status = 'reading';
      run.steps.push({ text: def.reading, state: 'working' });
      tell();
      const ctx = await readFor(run.agent, { ...input.env, ask: input.message }, (text) => {
        run.steps.push({ text, state: text.startsWith('Could not') ? 'failed' : 'done' });
        tell();
      }, deps.readers);
      finish('done');
      run.status = 'thinking';
      run.steps.push({ text: def.kinds.length > 0 ? 'Writing the plan…' : 'Writing the answer…', state: 'working' });
      tell();
      const answer = await deps.ask({
        organizationId: input.env.organizationId,
        workspaceId: input.env.workspaceId,
        agent: run.agent,
        message: input.message,
        history: input.history,
        data: fitData(dataFor(run.agent, ctx)),
        timeZone: input.env.timeZone,
      });
      const plan = resolvePlan(run.agent, answer.actions, ctx, index * ID_SPAN);
      run.reply = answer.reply;
      run.question = answer.question;
      run.items = plan.items;
      run.notes = [
        ...plan.notes,
        ...(answer.dropped > 0 ? [`${plural(answer.dropped, 'change the AI wrote', 'changes the AI wrote')} could not be used and ${answer.dropped === 1 ? 'was' : 'were'} left out.`] : []),
      ];
      finish('done');
      run.steps.push({
        text: answer.question ? 'Asked a question' : plan.items.length > 0 ? `Planned ${plural(plan.items.length, 'change', 'changes')}` : 'Answered',
        state: 'done',
      });
      run.status = 'done';
    } catch (err) {
      finish('failed');
      run.steps.push({ text: 'Could not finish', state: 'failed' });
      run.status = 'failed';
      run.error = errorSentence(err);
    }
    tell();
  }

  await Promise.all(runs.map((_, i) => work(i)));
  return runs;
}

/** The conversation so far, as the server takes it: the last messages, oldest first. */
export function historyOf(messages: Array<{ role: 'user' | 'assistant'; content: string }>): AiTurnRequest['history'] {
  return messages
    .filter((m) => m.content.trim())
    .slice(-AI_CHAT_HISTORY_MAX)
    .map((m) => ({ role: m.role, text: m.content }));
}

/** The words saved for an answer (and sent back as history): each agent's reply or question. */
export function answerText(runs: AgentRun[]): string {
  return runs
    .map((r) => {
      const text = r.question || r.reply || r.error || '';
      return text ? (runs.length > 1 ? `${agentOf(r.agent).name}: ${text}` : text) : '';
    })
    .filter(Boolean)
    .join('\n\n');
}
