// The sweep of 2026-12-04: places where a customer could still read something
// about the inside of the product (a provider's name, a database file, a
// setting, a raw error). Each kind is closed here, at the filter every message
// goes through, and at the screens that went around it.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: h.error, warning: h.warning, success: h.success, info: h.info, message: h.message } }));

import { toast } from 'sonner';
import { GENERIC_MESSAGE, NOT_ON_YET_MESSAGE, publicMessage, publicNote, publicText, setInternalsVisible } from '@/lib/publicError';
import { installPublicToasts } from '@/lib/publicToasts';
import { messageOf } from '@/components/signroom/agreements/files';
import { explainConnectError, explainMediaError } from '@/lib/callTroubleshoot';
import { authReturnSentence } from '@/lib/authReturnError';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

beforeEach(() => {
  for (const fn of Object.values(h)) fn.mockClear();
  setInternalsVisible(false);
});
afterEach(() => setInternalsVisible(false));

describe('what the filter now knows', () => {
  it('the functions client’s own errors are raw errors: nobody reads them', () => {
    for (const raw of [
      'Edge Function returned a non-2xx status code',
      'Failed to send a request to the Edge Function',
      'Relay Error invoking the Edge Function',
    ]) {
      expect(publicText(raw, 'The payment page could not be opened.'), raw).toBe('The payment page could not be opened.');
      setInternalsVisible(true);
      expect(publicText(raw, 'The payment page could not be opened.'), raw).toBe('The payment page could not be opened.');
      setInternalsVisible(false);
    }
  });

  it('a sentence about how the site is built or set up is for the people who run it only', () => {
    for (const internal of [
      'Moving tasks needs a database update (migration 171) that has not been applied yet.',
      'livekit-token Edge Function is not deployed. Run: supabase functions deploy livekit-token',
      'Deploy the ai-chat Edge Function, then reload.',
      'In-app notifications were blocked by database policy — check notifications table and RLS migrations.',
      'Your Twilio account is suspended. Check the account in the Twilio console.',
      'The TwiML app in Twilio must have its Voice Request URL set to this address.',
      'LiveKit request failed',
      'Your People Data Labs credits are used up. Top up, then search again.',
      'Your MillionVerifier credits are used up.',
      'OpenAI did not answer.',
      'Anthropic refused the request.',
      'The Runway task failed.',
      'Post for Me did not accept the post.',
      'The file could not be scanned by Cloudmersive.',
      'Add the key under Edge Functions → Secrets.',
    ]) {
      expect(publicText(internal), internal).toBe(NOT_ON_YET_MESSAGE);
      setInternalsVisible(true);
      expect(publicText(internal), internal).toBe(internal);
      setInternalsVisible(false);
    }
  });

  it('still shows our own plain sentences, also ones that use everyday words the filter looks for', () => {
    for (const ours of [
      'Could not resend the invitation. Please try again.',
      'Your team is out of credits. Top up to continue.',
      'Your plan has no free seats. Buy a seat or move to a bigger plan to add more people.',
      'The post went out on the runway of the fashion show.',
      'Keep this secret safe: it is shown once.',
      'Choose a table to sit at.',
      'We will deploy your campaign on Monday.',
    ]) {
      expect(publicText(ours), ours).toBe(ours);
    }
  });
});

describe('pop-ups, whichever kind', () => {
  it('check the small print under the headline too', () => {
    installPublicToasts();
    toast.error('The invite could not be sent', { description: 'RESEND_API_KEY is missing on Supabase.' });
    expect(h.error).toHaveBeenLastCalledWith('The invite could not be sent', { description: NOT_ON_YET_MESSAGE });
    toast.error('Sign-in did not complete', { description: 'relation "profiles" does not exist', duration: 20000 });
    expect(h.error).toHaveBeenLastCalledWith('Sign-in did not complete', { description: GENERIC_MESSAGE, duration: 20000 });
  });

  it('are checked when they are a notice or a success as well', () => {
    installPublicToasts();
    toast.info('Run supabase/migrations/203_social.sql in the Supabase SQL editor.');
    expect(h.info).toHaveBeenLastCalledWith(NOT_ON_YET_MESSAGE);
    toast.message('Saved', { description: 'Edge Function returned a non-2xx status code' });
    expect(h.message).toHaveBeenLastCalledWith('Saved', { description: GENERIC_MESSAGE });
    toast.success('Saved, but this database cannot keep it until migration 182 has been run.');
    expect(h.success).toHaveBeenLastCalledWith(NOT_ON_YET_MESSAGE);
    // What is fine stays as it is, options and all.
    toast.success('Lead saved', { duration: 3000 });
    expect(h.success).toHaveBeenLastCalledWith('Lead saved', { duration: 3000 });
  });
});

describe('what people wrote themselves is left alone', () => {
  // Names of leads, companies, tasks, files and views are the customer's own words. A company
  // can be called Twilio, a task "Data migration", a photo IMG_2041.jpg.
  const THEIRS = [
    'Done: Data migration',
    'Email sent to jo@openai.com.',
    'Twilio deleted',
    'IMG_2041.jpg was removed',
    'Invoice INV_2026_001 was sent.',
    'View "Railway leads" saved',
    'Moved Sam from Design to Runway',
    'Task "Fix TypeError in checkout" completed',
    'Done: Fix JWT expired bug',
    'Anthropic moved to Won',
  ];

  it('in a success, a notice or a message pop-up', () => {
    installPublicToasts();
    for (const text of THEIRS) {
      toast.success(text);
      expect(h.success, text).toHaveBeenLastCalledWith(text);
      toast.info(text);
      expect(h.info, text).toHaveBeenLastCalledWith(text);
      toast.message('Saved', { description: text });
      expect(h.message, text).toHaveBeenLastCalledWith('Saved', { description: text });
    }
  });

  it('in an error too, when it is an address, a file or a number of theirs', () => {
    installPublicToasts();
    for (const text of [
      'Could not send the email to jo@openai.com.',
      'Upload failed: report.pdf',
      'Could not attach IMG_2041.jpg',
      'Invoice INV_2026_001 could not be sent.',
    ]) {
      toast.error(text);
      expect(h.error, text).toHaveBeenLastCalledWith(text);
    }
    // A real network failure is still said in our words.
    toast.error('Load failed');
    expect(h.error).toHaveBeenLastCalledWith('Could not reach the server. Check your connection and try again.');
  });

  it('in what the server stored about their own work: the lines of an agent run, why an email came back', () => {
    const fallback = 'This step could not be completed.';
    for (const line of [
      'Wrote the first email to Sam at Twilio.',
      'Researched openai.com and found 3 people.',
      '550 5.1.1 The email account jo@anthropic.com does not exist.',
      'Moved the deal "Railway migration" to Won.',
    ]) {
      expect(publicNote(line, fallback), line).toBe(line);
    }
    // What is truly about the inside of the product becomes the caller's own sentence, never "not switched on".
    for (const raw of [
      'relation "crm_runs" does not exist',
      'ANTHROPIC_API_KEY is missing in Vercel\'s environment variables.',
      'Run supabase/migrations/187_crm_automation.sql in the SQL editor.',
      'Edge Function returned a non-2xx status code',
    ]) {
      expect(publicNote(raw, fallback), raw).toBe(fallback);
    }
    setInternalsVisible(true);
    expect(publicNote('ANTHROPIC_API_KEY is missing in Vercel\'s environment variables.', fallback)).toBe('ANTHROPIC_API_KEY is missing in Vercel\'s environment variables.');
    setInternalsVisible(false);
    for (const file of ['src/pages/automation/RunDetail.tsx', 'src/components/email/CampaignResults.tsx', 'src/components/email/MailboxCard.tsx']) {
      expect(read(file), file).toMatch(/publicNote\(/);
    }
  });

  it('a setting is told by what it is called, not by capitals and an underscore', () => {
    for (const name of ['RESEND_API_KEY', 'TWILIO_AUTH_TOKEN', 'LIVEKIT_URL', 'ALLOWED_ORIGINS', 'SIGNROOM_EVIDENCE_KEY_V1', 'VITE_APP_OWNER_USER_IDS', 'STRIPE_WEBHOOK_SECRET', 'TWILIO_ACCOUNT_SID']) {
      expect(publicText(`${name} is missing.`), name).toBe(NOT_ON_YET_MESSAGE);
    }
    for (const theirs of ['IMG_2041.jpg', 'INV_2026_001', 'DSC_0042', 'REPORT_FINAL_V2.pdf', 'Q3_PLAN']) {
      expect(publicText(`${theirs} could not be opened.`), theirs).toBe(`${theirs} could not be opened.`);
    }
  });
});

describe('screens that went around the filter', () => {
  it('Documents (and the public signing page): the server’s set-up sentences are not passed on', () => {
    expect(messageOf(new Error('Run supabase/migrations/184_signroom.sql in the Supabase SQL editor.'))).toBe(NOT_ON_YET_MESSAGE);
    expect(messageOf(new Error('Draft with AI is not set up yet: ANTHROPIC_API_KEY is missing in Vercel\'s environment variables.'))).toBe(NOT_ON_YET_MESSAGE);
    expect(messageOf(new TypeError('Failed to fetch'))).toBe('Could not reach the server. Check your connection and try again.');
    expect(messageOf(new Error('This agreement has already been signed.'))).toBe('This agreement has already been signed.');
    expect(messageOf(null, 'The file could not be opened.')).toBe('The file could not be opened.');
  });

  it('calls: what went wrong is said in our own words, never the browser’s or the server’s', () => {
    for (const raw of [
      'livekit-token Edge Function is not deployed. Run: supabase functions deploy livekit-token',
      'LiveKit secrets are not configured on Supabase. Set LIVEKIT_API_KEY, LIVEKIT_API_SECRET and LIVEKIT_URL.',
      'Edge Function returned a non-2xx status code',
      'Malformed livekit-token response: missing token',
      'ConnectionError: could not establish',
    ]) {
      const said = explainConnectError(new Error(raw));
      expect(said, raw).not.toMatch(/livekit|supabase|edge function|deploy|2xx|malformed|_KEY|ConnectionError/i);
      expect(said.length).toBeGreaterThan(10);
    }
    expect(explainConnectError(new Error('The call is full.'))).toBe('The call is full.');
    const device = explainMediaError(Object.assign(new Error('NotReadableError: internal device failure 0x80070005'), { name: 'SomeOddError' }), 'camera');
    expect(device).toBe("Couldn't use your camera.");
  });

  it('a sign-in that did not complete: one of our own sentences, never the words in the address', () => {
    expect(authReturnSentence('Email link is invalid or has expired')).toBe('That sign-in link is no longer valid. Ask for a new one and try again.');
    expect(authReturnSentence('access_denied: The user denied the request')).toBe('Sign-in was cancelled. Please try again.');
    expect(authReturnSentence('Your account is locked!! Call 0900-123 to unlock <b>now</b>')).toBe('Please try again. If it keeps happening, contact support.');
    expect(authReturnSentence('Database error saving new user')).toBe('Please try again. If it keeps happening, contact support.');
  });

  it('show what the server stored through the filter: warm-up, email lists, results, mailboxes, agent runs', () => {
    for (const [file, raw] of [
      ['src/components/email/WarmupServiceCard.tsx', '{problem ?? status?.problem}</p>'],
      ['src/components/email/WarmupPanel.tsx', '>{status.problem}</p>'],
      ['src/components/email/LoadFailure.tsx', '>{message}</p>'],
      ['src/components/email/CampaignResults.tsx', '{message.lastError}'],
      ['src/components/email/MailboxCard.tsx', '{mailbox.pausedReason}'],
      ['src/pages/automation/RunDetail.tsx', '>{line}<'],
    ] as const) {
      const src = read(file);
      expect(src, file).not.toContain(raw);
      expect(src, file).toMatch(/publicText\(|publicNote\(/);
    }
  });

  it('take the filter’s word over the raw error (AI tools)', () => {
    for (const file of ['src/components/mindmap/AIMindMap.tsx', 'src/components/calling/MeetingNotesReviewModal.tsx']) {
      expect(read(file), file).not.toMatch(/\(err as AIError\)\?\.message\s*\|\|/);
    }
  });
});

describe('words that were written into the pages', () => {
  const pages: Array<[string, RegExp]> = [
    ['src/pages/Settings.tsx', /Resend|RESEND_API_KEY/],
    ['src/pages/crmHub/FindLeads.tsx', /People Data Labs|MillionVerifier/],
    ['src/components/crmHub/findLeads/FilterPanel.tsx', /People Data Labs|MillionVerifier/],
    ['src/components/crmHub/findLeads/SavedSearches.tsx', /People Data Labs|MillionVerifier/],
    ['src/components/crmHub/findLeads/PdlLeads.tsx', /People Data Labs|MillionVerifier/],
    ['src/components/crmHub/findLeads/LeadsChrome.tsx', /People Data Labs|MillionVerifier|Apollo/],
    ['src/components/landing/FaqSection.tsx', /Postgres|RLS/],
    ['src/components/landing/ControlSection.tsx', /Postgres|RLS/],
    ['src/pages/crmHub/Deals.tsx', /migration \d+/],
    ['src/pages/crmHub/DealDetail.tsx', /migration \d+/],
    ['src/components/crmHub/ConvertLeadDialog.tsx', /migration \d+/],
    ['src/components/kanban/NotifyModal.tsx', /RLS|notifications table|database policy/],
    ['src/services/supabase/taskMove.ts', /migration \d+/],
    ['src/services/supabase/projectMove.ts', /migration \d+/],
    ['src/components/views/SavedViewsMenu.tsx', /table may be missing/],
  ];

  it('name no provider, database file or setting in what a customer reads', () => {
    for (const [file, banned] of pages) {
      // Comments are for the people who build the app; what is checked is what can be rendered.
      const shown = read(file).split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line)).join('\n');
      expect(shown, file).not.toMatch(banned);
    }
  });

  it('the notes a saved search leaves name no provider either', () => {
    const src = read('api/_prospect/auto.ts').split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
    const sentences = [...src.matchAll(/["`]([A-Z][^"`]{12,})["`]/g)].map((m) => m[1]);
    expect(sentences.length).toBeGreaterThan(5);
    for (const s of sentences) expect(s, s).not.toMatch(/People Data Labs|MillionVerifier/);
  });
});

describe('debug lines', () => {
  it('are gone from the app’s own code: nothing is printed for the fun of it', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = `${dir}/${name}`;
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && path !== 'src/lib/logger.ts') files.push(path);
      }
    };
    walk('src');
    const noisy = files.filter((file) => /^\s*console\.(log|debug|info)\(/m.test(read(file)));
    expect(noisy).toEqual([]);
  });
});

describe('errors of any shape', () => {
  it('are still read the same way', () => {
    expect(publicMessage({ message: 'Edge Function returned a non-2xx status code' }, 'Checkout could not be started.')).toBe('Checkout could not be started.');
  });
});
