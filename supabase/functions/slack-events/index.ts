// Edge Function: slack-events
// The address the TaskCalendar app in Slack sends to:
//   - the slash command /taskcalendar (Slack app → Slash Commands → Request URL)
//   - Slack's one-time check of an Events address (url_verification), if the
//     app ever has one.
// Every request must carry Slack's signature (SLACK_SIGNING_SECRET). What the
// command does, and the rights it checks, are in command.ts.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { decrypt } from '../_shared/crypto.ts';
import { runCommand, type CmdProject, type CmdRole, type CommandStore } from './command.ts';

const toHex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer)).map((byte) => byte.toString(16).padStart(2, '0')).join('');

export async function verifySlackSignature(
  body: string,
  timestamp: string,
  signature: string,
  secret: string,
): Promise<boolean> {
  if (!body || !timestamp || !signature || !secret) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 60 * 5) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`v0:${timestamp}:${body}`));
  return `v0=${toHex(signed)}` === signature;
}

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const RANK: Record<CmdRole, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };
const PRIORITY_COLOR_MEDIUM = '#FFA500';

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// deno-lint-ignore no-explicit-any
function storeOf(sb: any, tokenKey: string): CommandStore {
  const orgRow = async (organizationId: string): Promise<Row | null> => {
    const { data } = await sb.from('organizations').select('owner_id, members').eq('organization_id', organizationId).maybeSingle();
    return data ?? null;
  };
  const idOf = (m: Row) => String(m?.userId ?? m?.user_id ?? '');
  return {
    async orgForTeam(teamId) {
      const { data } = await sb.from('integrations').select('org_id, access_token_encrypted').eq('provider', 'slack').eq('status', 'active').eq('metadata->>team_id', teamId).not('org_id', 'is', null).order('updated_at', { ascending: false }).limit(1);
      const r = (data as Row[] | null)?.[0];
      if (!r) return null;
      let token: string | null = null;
      try {
        token = await decrypt(String(r.access_token_encrypted), tokenKey);
      } catch {
        token = null;
      }
      return { organizationId: String(r.org_id), token };
    },
    async slackEmail(token, slackUserId) {
      const res = await fetch(`https://slack.com/api/users.info?user=${encodeURIComponent(slackUserId)}`, { headers: { Authorization: `Bearer ${token}` } });
      const json = (await res.json().catch(() => ({}))) as Row;
      return json.ok ? (json.user?.profile?.email ?? null) : null;
    },
    async adminHome(organizationId, userId) {
      const missing = (error: { code?: string } | null) => error?.code === '42P01' || error?.code === 'PGRST205';
      // Where the owner put this Org admin on the Team page. Before that table exists nobody is placed.
      const { data, error } = await sb.from('hr_person_workspaces').select('workspace_id').eq('organization_id', organizationId).eq('user_id', userId).maybeSingle();
      if (error && !missing(error)) throw new Error('the workspace of this person could not be read');
      const home = !error && data?.workspace_id ? String(data.workspace_id) : null;
      // The workspaces they made and the ones the owner gave them (272). A database older than that has
      // no such table: then the one workspace, or no fence for an Org admin who was put nowhere.
      const given = await sb.from('org_admin_workspaces').select('workspace_id').eq('organization_id', organizationId).eq('user_id', userId);
      if (given.error) {
        if (!missing(given.error)) throw new Error('the workspaces of this person could not be read');
        return home ? [home] : null;
      }
      const ids = ((given.data ?? []) as Array<{ workspace_id?: unknown }>).map((r) => String(r.workspace_id ?? '')).filter(Boolean);
      return [...new Set([...(home ? [home] : []), ...ids])];
    },
    async memberByEmail(organizationId, email) {
      const o = await orgRow(organizationId);
      if (!o) return null;
      const hit = (Array.isArray(o.members) ? o.members : []).find((m: Row) => String(m?.email ?? '').trim().toLowerCase() === email && (m.status === undefined || m.status === null || m.status === 'active'));
      if (hit && idOf(hit)) return idOf(hit);
      if (typeof o.owner_id === 'string') {
        const { data } = await sb.auth.admin.getUserById(o.owner_id);
        if (String(data?.user?.email ?? '').trim().toLowerCase() === email) return o.owner_id;
      }
      return null;
    },
    async orgRole(organizationId, userId) {
      const o = await orgRow(organizationId);
      if (!o) return null;
      if (o.owner_id === userId) return 'owner';
      let best: CmdRole | null = null;
      for (const m of Array.isArray(o.members) ? o.members : []) {
        if (idOf(m) !== userId) continue;
        if (m.status !== undefined && m.status !== null && m.status !== 'active') continue;
        if (!(m.role in RANK)) continue;
        if (!best || RANK[m.role as CmdRole] > RANK[best]) best = m.role as CmdRole;
      }
      return best;
    },
    async pageGiven(organizationId, userId, area) {
      const { data, error } = await sb.from('org_member_access').select('level').eq('organization_id', organizationId).eq('user_id', userId).eq('area', area).maybeSingle();
      return error || !data ? null : String(data.level ?? '') || null;
    },
    async projects(organizationId): Promise<CmdProject[]> {
      const { data } = await sb.from('projects').select('project_id, name, owner_id, workspace_id, members, columns, settings, is_locked, lock_pin_hash').eq('organization_id', organizationId).limit(1000);
      return ((data as Row[] | null) ?? []).map((r) => ({
        id: String(r.project_id),
        workspaceId: r.workspace_id ? String(r.workspace_id) : null,
        name: String(r.name ?? ''),
        ownerId: String(r.owner_id ?? ''),
        members: (Array.isArray(r.members) ? r.members : []).map((m: Row) => ({ userId: idOf(m), role: String(m?.role ?? 'member') })),
        archived: r.settings?.isArchived === true,
        locked: r.is_locked === true && String(r.lock_pin_hash ?? '').trim() !== '',
        columns: (Array.isArray(r.columns) ? r.columns : []).filter((c: Row) => c && typeof c.id === 'string').map((c: Row) => ({ id: String(c.id), title: String(c.title ?? c.id) })),
      }));
    },
    async createTask(t) {
      const { data: last } = await sb.from('tasks').select('position').eq('project_id', t.projectId).eq('status', t.status).order('position', { ascending: false }).limit(1);
      const position = last?.[0] ? Number(last[0].position ?? 0) + 1 : 0;
      const now = new Date().toISOString();
      const taskId = crypto.randomUUID();
      const { error } = await sb.from('tasks').insert({
        task_id: taskId, project_id: t.projectId, organization_id: t.organizationId, title: t.title, description: '', status: t.status,
        priority: 'medium', priority_color: PRIORITY_COLOR_MEDIUM, due_date: null, assignees: [], tags: [], subtasks: [], parent_task_id: null,
        urgent: false, is_locked: false, lock_pin_hash: null, position, attachments: [], comments_count: 0, created_by: t.createdBy,
        created_at: now, updated_at: now, completed_at: null,
      });
      if (error) throw new Error(`tasks: ${error.code ?? ''}`);
      return taskId;
    },
    async myTasks(organizationId, userId, projectIds) {
      const { data } = await sb.from('tasks').select('title, project_id, status, due_date').eq('organization_id', organizationId).in('project_id', projectIds.slice(0, 200)).contains('assignees', [{ userId }]).neq('status', 'done').order('due_date', { ascending: true, nullsFirst: false }).limit(10);
      return ((data as Row[] | null) ?? []).map((r) => ({ title: String(r.title ?? ''), projectId: String(r.project_id), status: String(r.status ?? ''), due: r.due_date ? String(r.due_date) : null }));
    },
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const body = await req.text();
  const secret = Deno.env.get('SLACK_SIGNING_SECRET') ?? '';
  const ok = await verifySlackSignature(body, req.headers.get('x-slack-request-timestamp') ?? '', req.headers.get('x-slack-signature') ?? '', secret);
  if (!ok) return reply({ error: 'invalid signature' }, 401);

  if ((req.headers.get('content-type') ?? '').includes('application/json')) {
    const json = (() => { try { return JSON.parse(body); } catch { return {}; } })() as Row;
    if (json.type === 'url_verification') return reply({ challenge: json.challenge });
    return reply({ ok: true });
  }

  const form = new URLSearchParams(body);
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const tokenKey = Deno.env.get('INTEGRATION_TOKEN_KEY');
  const site = (Deno.env.get('APP_URL') ?? '').replace(/\/+$/, '');
  if (!supabaseUrl || !serviceKey || !tokenKey) return reply({ response_type: 'ephemeral', text: 'TaskCalendar cannot answer right now. Please try again later.' });
  try {
    const text = await runCommand(storeOf(createClient(supabaseUrl, serviceKey), tokenKey), { teamId: form.get('team_id') ?? '', slackUserId: form.get('user_id') ?? '', text: form.get('text') ?? '' }, site);
    return reply({ response_type: 'ephemeral', text });
  } catch (e) {
    console.error('slack command failed', e instanceof Error ? e.message : 'unknown');
    return reply({ response_type: 'ephemeral', text: 'Something went wrong in TaskCalendar. Please try again in a minute.' });
  }
});
