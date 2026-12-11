// Pay runs on the AI page say "Estimate — not filed with the tax office":
// in the data an agent reads, on the plan line of a pay run and on its result
// after "Yes, do it". The label is put there by the page, from the one place
// that knows whether a country's payroll is filed (api/_payroll/shared/filing):
// it does not wait for the AI to say it. People and numbers are made up.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AgentPanel } from '@/components/aiChat/AgentPanel';
import { PlanList } from '@/components/aiChat/PlanList';
import { dataFor } from '@/lib/aiChat/data';
import { resolvePlan } from '@/lib/aiChat/plan';
import { emptyCtx as readCtx, type ReadEnv } from '@/lib/aiChat/read';
import type { AgentRun } from '@/lib/aiChat/run';
import type { PlanItem } from '@/lib/aiChat/types';
import * as page from '@/lib/payrollFiling';
import * as shared from '../../../api/_payroll/shared/filing';
import { DANA, ORG, SAM, teamCtx, WS } from './fixtures';

const RIGHTS = { viewer: false, canDelete: true, owner: true, seesTeamTime: true, canAddIncome: true, canRunPayroll: true };
const ctx = (over: Parameters<typeof teamCtx>[0] = {}) => teamCtx({ rights: RIGHTS, ...over });
const section = (data: ReturnType<typeof dataFor>, name: string) => data.find((s) => s.name === name)?.lines;
const payRun = { type: 'create_pay_run' as const, period_start: '2026-11-01', period_end: '2026-11-30', pay_date: null, notes: null, person: null as string | null };
const LABEL = 'Estimate — not filed with the tax office';

afterEach(cleanup);

describe('one place says whether payroll is filed', () => {
  it('the page and the server read the same list of countries and the same label', () => {
    expect(page.filingStateFor).toBe(shared.filingStateFor);
    expect(page.PARTNER_FILING_COUNTRIES).toBe(shared.PARTNER_FILING_COUNTRIES);
    expect(page.ESTIMATE_LABEL).toBe(shared.ESTIMATE_LABEL);
    expect(page.ESTIMATE_LABEL).toBe(LABEL);
  });
});

describe('the data an agent reads', () => {
  it('carries the filing state for HR, Money and Reports', () => {
    for (const agent of ['hr', 'money', 'reports'] as const) {
      const lines = section(dataFor(agent, ctx()), 'payroll_filing');
      expect(lines?.[0]).toBe('State: estimate');
      expect(lines?.join(' ')).toMatch(/estimates typed in by the team/);
    }
    for (const agent of ['projects', 'sales', 'email'] as const) expect(section(dataFor(agent, ctx()), 'payroll_filing')).toBeUndefined();
  });

  it('follows the state of the team: filed by a partner once one is connected for its country', () => {
    expect(section(dataFor('hr', ctx({ payFiling: 'filed-by-partner' })), 'payroll_filing')?.[0]).toBe('State: filed-by-partner');
  });

  it('is worked out from the team’s country when the agent starts to read', () => {
    const env = {
      organizationId: ORG, organizationName: 'Kestrel Gym', workspaceId: WS, me: SAM, timeZone: 'Europe/London', now: new Date('2026-12-07T10:00:00Z'),
      rights: RIGHTS, focusProjectId: null, open: { projects: true, crm: true, email: true, invoices: true }, people: [], currency: 'INR', country: 'IN',
    } as ReadEnv;
    expect(readCtx(env).payFiling).toBe('estimate');
    expect(readCtx({ ...env, country: undefined }).payFiling).toBe('estimate');
  });
});

describe('the plan line of a pay run', () => {
  const item = (over: Partial<PlanItem> = {}): PlanItem => ({ ...resolvePlan('hr', [payRun], ctx()).items[0], ...over } as PlanItem);
  const show = (items: PlanItem[], results: React.ComponentProps<typeof PlanList>['results'] = null) =>
    render(<MemoryRouter><PlanList items={items} results={results} dismissed={false} canApply onApply={vi.fn()} onDismiss={vi.fn()} /></MemoryRouter>);

  it('keeps the state it was planned in', () => {
    expect(item()).toMatchObject({ kind: 'create_pay_run', filing: 'estimate' });
    expect(resolvePlan('hr', [{ ...payRun, person: 'U2' }], ctx({ payFiling: 'filed-by-partner' })).items[0]).toMatchObject({ personId: DANA.userId, filing: 'filed-by-partner' });
  });

  it('shows the label in the plan, whatever the AI wrote', () => {
    show([item()]);
    const line = screen.getByText(/^New pay run \(draft\)/).closest('li')!;
    expect(within(line).getByRole('note').textContent).toBe(LABEL);
  });

  it('shows it on the result after "Yes, do it" too', () => {
    const one = item();
    show([one], [{ id: one.id, ok: true, message: 'Pay run saved as a draft for 4 people.', link: { to: '/payroll', label: 'Open payroll' } }]);
    const line = screen.getByText(/^New pay run \(draft\)/).closest('li')!;
    expect(within(line).getByRole('note').textContent).toBe(LABEL);
    expect(within(line).getByRole('link', { name: 'Open payroll' })).toBeTruthy();
  });

  it('a plan kept from before the label is an estimate too; only a partner’s country has none', () => {
    const { unmount } = show([item({ filing: undefined } as Partial<PlanItem>)]);
    expect(screen.getByRole('note').textContent).toBe(LABEL);
    unmount();
    show([item({ filing: 'filed-by-partner' } as Partial<PlanItem>)]);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('is not on other changes', () => {
    const leave = resolvePlan('hr', [{ type: 'leave_request', leave_type: 'annual', start_date: '2026-12-21', end_date: '2026-12-22', half_day: false, reason: null }], ctx()).items;
    expect(leave).toHaveLength(1);
    show(leave);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('shows in the panel of what the HR agent did as well', () => {
    const run: AgentRun = { agent: 'hr', status: 'done', steps: [], reply: 'This plan makes a draft pay run for November.', question: null, items: [item()], notes: [], error: null };
    render(<AgentPanel run={run} onClose={vi.fn()} />);
    const panel = screen.getByRole('dialog', { name: 'What the HR agent did' });
    expect(within(panel).getByRole('note').textContent).toBe(LABEL);
  });
});
