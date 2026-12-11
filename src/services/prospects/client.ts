/**
 * The browser's connection to the lead-finding server (/api/voice/prospects):
 * can leads be found here, search People Data Labs, and check emails. No key
 * ever reaches the browser.
 *
 * Every request carries the person's sign-in token; the server checks it, and
 * that the person is an owner or admin, every time.
 */
import { publicMessage } from '@/lib/publicError';
import { creditsChanged } from '@/services/creditsSignal';
import { supabase } from '@/services/supabase/config';
import type { ProspectAssist, ProspectFilters, ProspectPhoneCheck, ProspectRecordCheck, ProspectSearch, ProspectSetup, ProspectVerify } from '../../../api/_prospect/shared/types';
import type { GroupCounts, GroupResults, GroupsDraft, LookalikeDraft, LookalikeFacts, SiteNotes } from '../../../api/_prospect/shared/groups';

const BASE = '/api/voice/prospects/';

export const REQUEST_FAILED_MESSAGE = 'The request could not be completed. Please try again.';
export const SIGNED_OUT_MESSAGE = 'Please sign in again.';

/** A failed request to the server. `message` is the server's own sentence when it sent one. */
export class ProspectError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ProspectError';
  }
}

export const errorSentence = (err: unknown): string =>
  publicMessage(err instanceof ProspectError ? err : null, REQUEST_FAILED_MESSAGE);

async function json<T>(path: string, body?: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ProspectError(SIGNED_OUT_MESSAGE, 401);
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new ProspectError(REQUEST_FAILED_MESSAGE, 0);
  }
  const isJson = response.headers.get('content-type')?.includes('json');
  if (!response.ok) {
    let sentence: string | null = null;
    try {
      const reply = isJson ? await response.json() : null;
      if (typeof reply?.error === 'string' && reply.error.trim()) sentence = reply.error;
    } catch {
      sentence = null;
    }
    throw new ProspectError(sentence || REQUEST_FAILED_MESSAGE, response.status);
  }
  // Finding leads and checking emails use credits: the balance on screen is read again.
  if (body !== undefined) creditsChanged();
  if (!isJson) throw new ProspectError(REQUEST_FAILED_MESSAGE, response.status);
  return (await response.json()) as T;
}

/** What "finding leads is not set up" looks like. */
export const NO_PROSPECTING: ProspectSetup = { configured: false, ready: false, problem: null };

/** Whether leads can be found from this workspace. A failure is thrown, with the server's sentence. */
export const prospectSetup = (workspaceId: string): Promise<ProspectSetup> =>
  json<ProspectSetup>(`setup?workspaceId=${encodeURIComponent(workspaceId)}`);

/**
 * The filters for a description in plain words ("marketing managers at
 * software companies in Germany"), filled in by the AI. It searches nothing
 * and uses no credit: the person looks at the filters and searches.
 */
export const assistProspects = (workspaceId: string, text: string): Promise<ProspectAssist> =>
  json<ProspectAssist>('assist', { workspaceId, text });

/**
 * People Data Labs: people who match, with their details. Each person shown
 * uses one People Data Labs credit, so `perPage` (10, 25, 50 or 100) is the
 * most it can cost. `nextToken` brings the people after an earlier search;
 * `excludeEmails` are leads already there, left out so they are not paid for.
 */
export const searchPdl = (
  workspaceId: string,
  filters: ProspectFilters,
  /** `searchId`: the saved search the filters came from, so the Results view can say what that search has cost. */
  opts: { perPage: number; nextToken: string | null; excludeEmails: string[]; searchId?: string | null },
): Promise<ProspectSearch> => json<ProspectSearch>('search', { workspaceId, filters, ...opts });

// ── buyer groups, lookalikes and the results board (api/_prospect/groupRoutes.ts) ──

const ws = (workspaceId: string): string => `workspaceId=${encodeURIComponent(workspaceId)}`;

/** The website written down for the workspace, to start from. Free. */
export const buyerGroupsStart = (workspaceId: string): Promise<{ website: string }> => json<{ website: string }>(`groups/start?${ws(workspaceId)}`);

/** The AI reads the person's own website. Paid once; nothing when it could not be read. */
export const readOwnSite = (workspaceId: string, website: string): Promise<SiteNotes> => json<SiteNotes>('groups/site', { workspaceId, website });

/** The AI makes three to five buyer groups from the notes on the website. Paid once; nothing when it made none. */
export const draftBuyerGroups = (workspaceId: string, notes: string): Promise<GroupsDraft> => json<GroupsDraft>('groups/draft', { workspaceId, notes });

/** How many people match each group (at most five). Paid for each group that somebody matches: there is no free count. */
export const countBuyerGroups = (workspaceId: string, groups: ProspectFilters[]): Promise<GroupCounts> => json<GroupCounts>('groups/count', { workspaceId, groups });

/** The companies of the Won deals and what they share. Free. */
export const lookalikeFacts = (workspaceId: string): Promise<LookalikeFacts> => json<LookalikeFacts>(`lookalike/facts?${ws(workspaceId)}`);

/** Groups of companies like the ones already won. `enrich`: look up the companies with a missing fact first (paid for each one found). */
export const draftLookalikes = (workspaceId: string, enrich: boolean): Promise<LookalikeDraft> => json<LookalikeDraft>('lookalike/draft', { workspaceId, enrich });

/** What became of the people each saved search found. Free. */
export const groupResults = (workspaceId: string): Promise<GroupResults> => json<GroupResults>(`results?${ws(workspaceId)}`);

/** Whether emails are real (MillionVerifier), at most 100 at a time. Uses one MillionVerifier credit each. */
export const verifyProspectEmails = (workspaceId: string, emails: string[]): Promise<ProspectVerify> =>
  json<ProspectVerify>('verify', { workspaceId, emails });

/**
 * Whether phone numbers are real, and what kind of line each is (mobile,
 * landline, internet). One credit for each number checked; a number checked
 * in this workspace in the last 30 days is not charged again. At most 100 at a time.
 */
export const checkProspectPhones = (workspaceId: string, phones: string[]): Promise<ProspectPhoneCheck> =>
  json<ProspectPhoneCheck>('phone-check', { workspaceId, phones });

/** Checks a lead's own phone number and keeps the result on the lead (1 credit, unless it was checked in the last 30 days). */
export const checkLeadPhone = (workspaceId: string, contactId: string): Promise<ProspectPhoneCheck> =>
  json<ProspectPhoneCheck>('phone-check', { workspaceId, contactId });

/**
 * Checks the email and the phone of leads and companies that are in the CRM
 * already, and keeps what was found on each of them. Our own email check is
 * free and for everybody on the team. With `paid` the owner and admins also
 * get the mailbox itself asked and the phone line looked up (1 credit each);
 * `only` does one of the two. At most 50 at a time.
 */
export const checkRecords = (
  workspaceId: string,
  what: { contactIds?: string[]; companyIds?: string[]; paid?: boolean; only?: 'email' | 'phone' },
): Promise<ProspectRecordCheck> => json<ProspectRecordCheck>('check', { workspaceId, ...what });
