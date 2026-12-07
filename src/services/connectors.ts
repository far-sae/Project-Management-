/**
 * The browser's side of Settings → Connectors (Slack) and Contact us
 * (/api/connectors). Every call carries the person's sign-in token. Connecting
 * Slack itself starts at the oauth-start edge function, as every OAuth
 * connection of the app does.
 */
import { publicMessage } from '@/lib/publicError';
import { supabase } from '@/services/supabase/config';

const BASE = '/api/connectors';

export const REQUEST_FAILED_MESSAGE = 'The request could not be completed. Please try again.';
export const SIGNED_OUT_MESSAGE = 'Please sign in again.';

export class ConnectorsError extends Error {
  constructor(message: string, readonly status: number, readonly notConfigured = false) {
    super(message);
    this.name = 'ConnectorsError';
  }
}

export const errorSentence = (err: unknown): string => publicMessage(err instanceof ConnectorsError ? err : null, REQUEST_FAILED_MESSAGE);

async function token(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new ConnectorsError(SIGNED_OUT_MESSAGE, 401);
  return t;
}

async function call<T>(path: string, method: 'GET' | 'POST', params: Record<string, string> = {}, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${await token()}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const query = new URLSearchParams(params).toString();
  let response: Response;
  try {
    response = await fetch(`${BASE}/${path}${query ? `?${query}` : ''}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new ConnectorsError(REQUEST_FAILED_MESSAGE, 0);
  }
  let reply: unknown = null;
  try {
    if (response.headers.get('content-type')?.includes('json')) reply = await response.json();
  } catch {
    reply = null;
  }
  if (!response.ok) {
    const sentence = (reply as { error?: unknown } | null)?.error;
    throw new ConnectorsError(typeof sentence === 'string' && sentence.trim() ? sentence : REQUEST_FAILED_MESSAGE, response.status);
  }
  return reply as T;
}

// ── Slack ──────────────────────────────────────────────────────────────────

export type SlackStatus = {
  /** False until the database has what Slack needs. */
  ready: boolean;
  connected: boolean;
  team?: string | null;
  channel?: { id: string; name: string } | null;
  connectedBy?: string | null;
  /** The owner and admins connect, choose the channel and disconnect. */
  mayManage: boolean;
  /** The slash command, for example "/taskcalendar". */
  command: string;
};
export type SlackChannel = { id: string; name: string; private: boolean };

export const loadSlackStatus = (organizationId: string): Promise<SlackStatus> => call<SlackStatus>('slack', 'GET', { organizationId });
export const loadSlackChannels = (organizationId: string): Promise<SlackChannel[]> =>
  call<{ channels: SlackChannel[] }>('slack/channels', 'GET', { organizationId }).then((r) => r.channels ?? []);
export const chooseSlackChannel = (organizationId: string, channelId: string): Promise<void> =>
  call('slack/channel', 'POST', {}, { organizationId, channelId }).then(() => undefined);
export const disconnectSlack = (organizationId: string): Promise<void> =>
  call('slack/disconnect', 'POST', {}, { organizationId }).then(() => undefined);

/** Asks the server for Slack's own page to approve the app; the caller sends the person there. */
export async function slackConnectAddress(organizationId: string): Promise<string> {
  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/oauth-start`;
  let response: Response;
  try {
    response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` }, body: JSON.stringify({ provider: 'slack', orgId: organizationId }) });
  } catch {
    throw new ConnectorsError(REQUEST_FAILED_MESSAGE, 0);
  }
  const reply = (await response.json().catch(() => ({}))) as { authUrl?: string; error?: string; notConfigured?: boolean };
  if (response.ok && typeof reply.authUrl === 'string' && reply.authUrl.startsWith('https://slack.com/')) return reply.authUrl;
  if (reply.notConfigured) throw new ConnectorsError('Connecting Slack is not switched on yet.', response.status, true);
  throw new ConnectorsError(response.status === 403 ? 'Only the owner or an admin can connect Slack.' : REQUEST_FAILED_MESSAGE, response.status);
}

// ── Contact us ─────────────────────────────────────────────────────────────

export const loadSupportInfo = (): Promise<{ email: string | null }> => call<{ email: string | null }>('support', 'GET');
export const sendSupportMessage = (m: { subject: string; message: string; page?: string; name?: string; organization?: string }): Promise<{ ok: true; message: string }> =>
  call<{ ok: true; message: string }>('support', 'POST', {}, m);
