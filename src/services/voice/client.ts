/**
 * The browser's connection to the calling server (/api/voice): can calls be
 * placed, start one, say how it went, and fetch a recording.
 *
 * Every call carries the person's sign-in token; the server checks it, and
 * that the person is an owner or admin, on every request.
 */
import { publicMessage } from '@/lib/publicError';
import { creditsChanged } from '@/services/creditsSignal';
import { supabase } from '@/services/supabase/config';
import type {
  CallBackPerson, CallBackSettings, CallList, CallResult, EndCallInput, LinePass, NumberBuyAnswer, NumberDetails, NumberReviewList, NumberSearch, NumbersOverview, PersonCalls,
  StartCallInput, StartedCall, VoiceSetup,
} from '../../../api/_voice/shared/types';

const BASE = '/api/voice/';

export const REQUEST_FAILED_MESSAGE = 'The request could not be completed. Please try again.';
export const SIGNED_OUT_MESSAGE = 'Please sign in again.';

/** A failed call to the server. `message` is the server's own sentence when it sent one. */
export class VoiceError extends Error {
  /** The server said the exact phone number asked for is gone (a number request being approved). */
  gone = false;
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'VoiceError';
  }
}

export const errorSentence = (err: unknown): string =>
  publicMessage(err instanceof VoiceError ? err : null, REQUEST_FAILED_MESSAGE);

async function send(path: string, body?: unknown, method?: 'DELETE'): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new VoiceError(SIGNED_OUT_MESSAGE, 401);
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new VoiceError(REQUEST_FAILED_MESSAGE, 0);
  }
  if (!response.ok) {
    let sentence: string | null = null;
    let gone = false;
    try {
      if (response.headers.get('content-type')?.includes('json')) {
        const reply = await response.json();
        if (typeof reply?.error === 'string' && reply.error.trim()) sentence = reply.error;
        gone = reply?.gone === true;
      }
    } catch {
      sentence = null;
    }
    const error = new VoiceError(sentence || REQUEST_FAILED_MESSAGE, response.status);
    error.gone = gone;
    throw error;
  }
  // A call, a number bought or a lead looked up may have used credits: the balance on screen is read again.
  if (body !== undefined || method) creditsChanged();
  return response;
}

async function json<T>(path: string, body?: unknown): Promise<T> {
  const response = await send(path, body);
  if (!response.headers.get('content-type')?.includes('json')) throw new VoiceError(REQUEST_FAILED_MESSAGE, response.status);
  return (await response.json()) as T;
}

/** What "calling is not set up at all" looks like: the Call button then works as it always did. */
export const NO_CALLING: VoiceSetup = { configured: false, ready: false, problem: null, numbers: { US: false, GB: false }, paused: { US: false, GB: false } };

const setupOnce = new Map<string, Promise<VoiceSetup>>();

/**
 * Whether calls can be placed, and from which countries the person's team can call (its own
 * numbers). Asked once per visit and team; a failure counts as "not set up" and is asked again next time.
 */
export function voiceSetup(organizationId?: string | null): Promise<VoiceSetup> {
  const key = organizationId ?? '';
  let asked = setupOnce.get(key);
  if (!asked) {
    asked = json<VoiceSetup>(key ? `setup?organizationId=${encodeURIComponent(key)}` : 'setup').catch(() => {
      setupOnce.delete(key);
      return NO_CALLING;
    });
    setupOnce.set(key, asked);
  }
  return asked;
}

/** Forget the remembered answers (after a number was bought or given back, and for tests). */
export function forgetVoiceSetup(): void {
  setupOnce.clear();
}

/** Told on the page when the team's numbers changed: whoever shows the call buttons asks again. */
export const VOICE_SETUP_CHANGED = 'voice-setup-changed';

function numbersChanged<T>(value: T): T {
  forgetVoiceSetup();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(VOICE_SETUP_CHANGED));
  return value;
}

export const startCall = (input: StartCallInput): Promise<StartedCall> => json<StartedCall>('calls', input);

/** The pass this browser waits for call-backs with, for the person's own team. Refused for anybody who may not call. */
export const linePass = (organizationId: string): Promise<LinePass> => json<LinePass>(`line?organizationId=${encodeURIComponent(organizationId)}`);

/** Why a call ended, as the phone provider reported it (nobody answered, busy, refused). */
export const callResult = (id: string): Promise<CallResult> => json<CallResult>(`calls/${id}/result`);

export const endCall = (id: string, input: EndCallInput): Promise<void> => json<{ ok: true }>(`calls/${id}/end`, input).then(() => undefined);

/**
 * The calls of a workspace, newest first. `before` (the time of the last one shown) asks for the
 * older ones; `from` and `to` keep to chosen dates and times (`from` is in, `to` is not);
 * `caller` (a team member's id, or "lead") and `receiver` (a name, or "lead") keep to who called and who took it.
 */
export const listCalls = (
  workspaceId: string,
  opts: { before?: string; from?: string; to?: string; caller?: string; receiver?: string } = {},
): Promise<CallList> => {
  const q = new URLSearchParams({ workspaceId });
  for (const key of ['before', 'from', 'to', 'caller', 'receiver'] as const) if (opts[key]) q.set(key, opts[key] as string);
  return json<CallList>(`calls?${q.toString()}`);
};

/** Who takes the calls that come in when a lead calls back. Owner and admins. */
export const callBacks = (workspaceId: string): Promise<CallBackSettings> =>
  json<CallBackSettings>(`callbacks?workspaceId=${encodeURIComponent(workspaceId)}`);

/** Saves who takes call-backs. Switching it on also tells the phone provider to send incoming calls here. */
export const saveCallBacks = (workspaceId: string, input: { enabled: boolean; people: CallBackPerson[]; ringSeconds: number; screen: boolean }): Promise<CallBackSettings> =>
  json<CallBackSettings>('callbacks', { workspaceId, ...input });

/** Removes a call for good, with its recording and its timeline entry. The owner only. */
export const deleteCall = (id: string): Promise<void> => send(`calls/${id}`, undefined, 'DELETE').then(() => undefined);

// ── The team's own phone numbers (the owner and admins) ────────────────────

const ws = (workspaceId: string): string => `workspaceId=${encodeURIComponent(workspaceId)}`;

/** The team's numbers, what the plan includes and what one more costs. */
export const teamNumbers = (workspaceId: string): Promise<NumbersOverview> => json<NumbersOverview>(`numbers?${ws(workspaceId)}`);

/** Numbers that can be bought now. `digits`: a US area code, or the first digits of a UK number. */
export const searchTeamNumbers = (workspaceId: string, country: 'US' | 'GB', digits: string): Promise<NumberSearch> =>
  json<NumberSearch>(`numbers/search?${ws(workspaceId)}&country=${country}${digits ? `&digits=${encodeURIComponent(digits)}` : ''}`);

/** Buys the number, or (most teams) sends a request for it: `outcome` says which. */
export const buyTeamNumber = (workspaceId: string, number: string, country: 'US' | 'GB'): Promise<NumberBuyAnswer> =>
  json<NumberBuyAnswer>('numbers', { workspaceId, number, country }).then(numbersChanged);

/** The business details a number of this country needs, given once. */
export const saveNumberDetails = (workspaceId: string, numberCountry: 'US' | 'GB', details: NumberDetails): Promise<NumbersOverview> =>
  json<NumbersOverview>('numbers/address', { workspaceId, numberCountry, ...details });

// ── Number requests (the people who run the site only; the server checks) ──

export const numberRequests = (): Promise<NumberReviewList> => json<NumberReviewList>('numbers/review');

/** Approve: the number is bought for the team. `similar`: buy another free number in the same area instead. */
export const approveNumberRequest = (id: string, similar = false): Promise<NumberReviewList> =>
  json<NumberReviewList>(`numbers/review/${encodeURIComponent(id)}/approve`, similar ? { similar: true } : {});

/** Refuse, with a short reason the team sees. */
export const refuseNumberRequest = (id: string, reason: string): Promise<NumberReviewList> =>
  json<NumberReviewList>(`numbers/review/${encodeURIComponent(id)}/refuse`, { reason });

/** Gives a number back for good (the owner only). */
export const releaseTeamNumber = async (workspaceId: string, id: string): Promise<NumbersOverview> => {
  const response = await send(`numbers/${encodeURIComponent(id)}?${ws(workspaceId)}`, undefined, 'DELETE');
  return numbersChanged((await response.json()) as NumbersOverview);
};

/** The calls made to one lead, for a copy of that person's data. The owner and admins. */
export const personCalls = (contactId: string): Promise<PersonCalls> => json<PersonCalls>(`contacts/${contactId}/calls`);

/** Removes every call made to one lead, with the recordings. The owner only. Returns how many were removed. */
export const deletePersonCalls = (contactId: string): Promise<number> =>
  send(`contacts/${contactId}/calls`, undefined, 'DELETE')
    .then((response) => response.json())
    .then((reply: { deleted?: unknown }) => Number(reply?.deleted) || 0);

/** The recording of a call, as audio the page can play. */
export async function fetchRecording(id: string): Promise<Blob> {
  const response = await send(`calls/${id}/recording`);
  return response.blob();
}
