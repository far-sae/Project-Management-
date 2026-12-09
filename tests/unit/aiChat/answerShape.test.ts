// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import * as z from 'zod/v4';
import { checkedReply, outputSchemaOf, sentShapeOf, systemOf } from '../../../api/_automation/aiChat';
import { AGENTS } from '../../../api/_automation/shared/aiChat';

/**
 * The shape the AI is asked to answer in must stay inside what the API takes:
 * at most 16 fields that are "this or nothing" (a union), and none left out.
 * Above that the API refuses the whole request and the AI page answers
 * nothing. So a text that may be missing is asked for as "" and turned back
 * into null once the reply is here.
 */

type Node = Record<string, unknown>;

/** How many fields are a union, and how many are not required, with every shared part counted where it is used. */
function weigh(schema: unknown) {
  let unions = 0;
  let optional = 0;
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    const node = n as Node;
    if (Array.isArray(node.anyOf) || Array.isArray(node.oneOf) || Array.isArray(node.type)) unions++;
    if (node.properties && typeof node.properties === 'object') {
      const required = Array.isArray(node.required) ? (node.required as string[]) : [];
      optional += Object.keys(node.properties as Node).filter((k) => !required.includes(k)).length;
    }
    Object.values(node).forEach(walk);
  };
  walk(schema);
  return { unions, optional };
}

/** The API's own limit is 16; half of it leaves room for the next kinds. */
const UNIONS_MAX = 8;

describe('the shape the AI is asked to answer in', () => {
  it.each(AGENTS.map((a) => a.id))('%s: few fields that may be nothing, and none left out', (agent) => {
    const whole = weigh(z.toJSONSchema(sentShapeOf(agent)));
    expect(whole.unions).toBeLessThanOrEqual(UNIONS_MAX);
    expect(whole.optional).toBe(0);
    // And as the library really sends it.
    const sent = betaZodOutputFormat(sentShapeOf(agent)).schema;
    expect(weigh(sent).unions).toBeLessThanOrEqual(UNIONS_MAX);
    expect(JSON.stringify(sent)).not.toContain('"oneOf"');
  });

  it('a text or a choice that may be missing is asked for as "", never as null', () => {
    const projects = sentShapeOf('projects');
    const task = { type: 'create_task', project: 'P1', title: 'Call Priya', description: '', status: '', due_date: '', assignee: '', priority: '' };
    expect(projects.safeParse({ reply: 'x', question: null, actions: [task] }).success).toBe(true);
    expect(projects.safeParse({ reply: 'x', question: null, actions: [{ ...task, priority: 'high' }] }).success).toBe(true);
    expect(projects.safeParse({ reply: 'x', question: null, actions: [{ ...task, description: null }] }).success).toBe(false);
    expect(projects.safeParse({ reply: 'x', question: null, actions: [{ ...task, priority: null }] }).success).toBe(false);
    expect(projects.safeParse({ reply: 'x', question: null, actions: [{ ...task, priority: 'urgent' }] }).success).toBe(false);
    // A number that may be missing stays a number or null.
    const sales = sentShapeOf('sales');
    const deal = { type: 'update_deal', deal: 'D1', name: '', value: null, close_date: '' };
    expect(sales.safeParse({ reply: 'x', question: null, actions: [deal] }).success).toBe(true);
    expect(sales.safeParse({ reply: 'x', question: null, actions: [{ ...deal, value: 6500 }] }).success).toBe(true);
    // An agent still does not take another agent's kinds.
    expect(projects.safeParse({ reply: 'x', question: null, actions: [deal] }).success).toBe(false);
  });

  it('the notes on those fields say "" and not null, and the rules tell the AI so', () => {
    for (const a of AGENTS) {
      const walk = (n: unknown) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) return n.forEach(walk);
        const node = n as Node;
        if ((node.type === 'string' || Array.isArray(node.enum)) && typeof node.description === 'string') expect(node.description, a.id).not.toMatch(/\bnull\b/);
        Object.values(node).forEach(walk);
      };
      walk(z.toJSONSchema(sentShapeOf(a.id)));
      expect(systemOf(a.id, false)).toContain('""');
    }
  });

  it('once the reply is here, "" is null again, so the page sees what it always saw', () => {
    const out = checkedReply(
      {
        reply: 'Here is the plan.',
        question: null,
        actions: [
          { type: 'create_task', project: 'P1', title: 'Call Priya', description: '', status: '  ', due_date: '2026-12-14', assignee: '', priority: '' },
          { type: 'update_project', project: 'P1', name: 'New site', description: null },
        ],
      },
      'projects',
      false,
    );
    expect(out.dropped).toBe(0);
    expect(out.actions).toEqual([
      { type: 'create_task', project: 'P1', title: 'Call Priya', description: null, status: null, due_date: '2026-12-14', assignee: null, priority: null },
      { type: 'update_project', project: 'P1', name: 'New site', description: null },
    ]);
    // What comes out is the shape the rest of the app knows.
    expect(outputSchemaOf('projects').safeParse({ reply: out.reply, question: out.question, actions: out.actions }).success).toBe(true);
  });

  it('a text that must be there is not made null', () => {
    const out = checkedReply({ reply: 'x', question: null, actions: [{ type: 'create_workspace', name: '' }] }, 'projects', false);
    expect(out.actions).toEqual([{ type: 'create_workspace', name: '' }]);
  });
});
