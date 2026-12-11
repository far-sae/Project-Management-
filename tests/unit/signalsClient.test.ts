// The browser's side of buying signals and of "delete this person everywhere":
// what is asked of the server and of the database, and what "Make a task" writes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  error: null as null | { code?: string; message?: string },
  calls: [] as Array<{ table: string; op: string; args: unknown[] }>,
  createTask: vi.fn(),
  token: 'token-1' as string | null,
}));

vi.mock('@/services/supabase/config', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: h.token ? { access_token: h.token } : null } }) },
    from: (table: string) => {
      const link: Record<string, unknown> = {};
      for (const op of ['select', 'eq', 'order', 'limit', 'update']) {
        link[op] = (...args: unknown[]) => { h.calls.push({ table, op, args }); return link; };
      }
      link.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: h.rows, error: h.error }).then(ok);
      return link;
    },
  },
}));
vi.mock('@/services/supabase/crmHub/tasks', () => ({ createTask: h.createTask }));

import {
  SignalsError, dismissSignal, doNotContactList, erasePersonEverywhere, erasePreview, followUpDue, listSignals, makeTaskFromSignal, saveSignalSettings, signalSetup,
} from '@/services/signals/client';
import { SIGNAL_DEFAULTS } from '../../api/_prospect/shared/signals';

const ROW = {
  id: 's1', organization_id: 'org', workspace_id: 'ws-1', kind: 'hiring', contact_id: null, company_id: 'co-kestrel',
  summary: 'Kestrel Gym is hiring a Marketing Manager', detail: { title: 'Marketing Manager', url: 'https://jobs.example/kestrel/1' },
  status: 'new', task_id: null, found_at: '2026-12-11T09:00:00Z',
};

const fetchMock = vi.fn();
beforeEach(() => {
  h.rows = [ROW];
  h.error = null;
  h.calls.length = 0;
  h.token = 'token-1';
  h.createTask.mockReset().mockResolvedValue({ id: 't1' });
  fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

const did = (op: string) => h.calls.filter((c) => c.op === op).map((c) => c.args);

describe('reading signals', () => {
  it('reads the workspace on screen only, newest first, with the filters asked for', async () => {
    const out = await listSignals('ws-1', { status: 'new', contactId: 'lead-1', limit: 30 });
    expect(out).toEqual([{
      id: 's1', organizationId: 'org', workspaceId: 'ws-1', kind: 'hiring', contactId: null, companyId: 'co-kestrel',
      summary: 'Kestrel Gym is hiring a Marketing Manager', url: 'https://jobs.example/kestrel/1', status: 'new', taskId: null, foundAt: '2026-12-11T09:00:00Z',
    }]);
    expect(did('eq')).toEqual([['workspace_id', 'ws-1'], ['status', 'new'], ['contact_id', 'lead-1']]);
    expect(did('order')).toEqual([['found_at', { ascending: false }]]);
    expect(did('limit')).toEqual([[30]]);
  });

  it('never hands the page a link that is not https', async () => {
    h.rows = [{ ...ROW, detail: { url: 'javascript:alert(1)' } }];
    expect((await listSignals('ws-1'))[0].url).toBeNull();
  });

  it('is an empty list before the SQL is run, and an error otherwise', async () => {
    h.error = { code: 'PGRST205', message: "Could not find the table 'public.crm_signals' in the schema cache" };
    expect(await listSignals('ws-1')).toEqual([]);
    h.error = { code: '42501', message: 'permission denied' };
    await expect(listSignals('ws-1')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('acting on a signal', () => {
  it('dismisses with who and when', async () => {
    await dismissSignal('s1', 'tom');
    const [patch] = did('update')[0] as [Record<string, unknown>];
    expect(patch).toMatchObject({ status: 'dismissed', acted_by: 'tom' });
    expect(typeof patch.acted_at).toBe('string');
    expect(did('eq')).toEqual([['id', 's1']]);
  });

  it('"Make a task" writes an ordinary follow-up for the person who pressed, then marks the signal', async () => {
    const [signal] = await listSignals('ws-1');
    h.calls.length = 0;
    await makeTaskFromSignal(signal, 'tom');
    expect(h.createTask).toHaveBeenCalledTimes(1);
    const [input, ownerId, options] = h.createTask.mock.calls[0];
    expect(input).toMatchObject({
      organizationId: 'org', workspaceId: 'ws-1', projectId: null, title: 'Kestrel Gym is hiring a Marketing Manager',
      assignedTo: 'tom', contactId: null, companyId: 'co-kestrel', priority: 'medium',
    });
    expect(input.description).toContain('Nothing was sent');
    expect(ownerId).toBe('tom');
    expect(options).toEqual({ actorId: 'tom' });
    expect((did('update')[0] as [Record<string, unknown>])[0]).toMatchObject({ status: 'task', task_id: 't1', acted_by: 'tom' });
  });

  it('is due tomorrow at nine', () => {
    const due = new Date(followUpDue(new Date(2026, 11, 11, 16, 30)));
    expect([due.getFullYear(), due.getMonth(), due.getDate(), due.getHours(), due.getMinutes()]).toEqual([2026, 11, 12, 9, 0]);
  });
});

describe('what goes through the server', () => {
  it('asks with the person’s sign-in, and names the workspace every time', async () => {
    await signalSetup('ws-1');
    await saveSignalSettings('ws-1', { ...SIGNAL_DEFAULTS, enabled: true });
    await erasePreview('ws-1', 'lead-1');
    await erasePersonEverywhere('ws-1', 'lead-1', 'DELETE');
    await doNotContactList('ws-1');
    const asked = fetchMock.mock.calls.map(([url, init]) => [url, (init as RequestInit).method, (init as RequestInit).body ? JSON.parse(String((init as RequestInit).body)) : null]);
    expect(asked).toEqual([
      ['/api/voice/signals/settings?workspaceId=ws-1', 'GET', null],
      ['/api/voice/signals/settings', 'POST', { workspaceId: 'ws-1', ...SIGNAL_DEFAULTS, enabled: true }],
      ['/api/voice/privacy/preview?workspaceId=ws-1&contactId=lead-1', 'GET', null],
      ['/api/voice/privacy/erase', 'POST', { workspaceId: 'ws-1', contactId: 'lead-1', confirm: 'DELETE' }],
      ['/api/voice/privacy/list?workspaceId=ws-1', 'GET', null],
    ]);
    for (const [, init] of fetchMock.mock.calls) expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer token-1' });
  });

  it('passes on the server’s own sentence, and asks nothing when signed out', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "Type the person's name, or DELETE, to confirm." }), { status: 400, headers: { 'content-type': 'application/json' } }));
    await expect(erasePersonEverywhere('ws-1', 'lead-1', '')).rejects.toThrow("Type the person's name, or DELETE, to confirm.");
    h.token = null;
    fetchMock.mockClear();
    await expect(signalSetup('ws-1')).rejects.toBeInstanceOf(SignalsError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
