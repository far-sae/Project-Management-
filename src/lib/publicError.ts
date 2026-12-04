/**
 * What a person may read when something goes wrong.
 *
 * Every message on its way to the screen goes through here. Three kinds:
 *
 *   1. Our own sentences ("Title is required"). Shown as they are.
 *   2. Raw errors from the database, the network or the browser ("relation
 *      crm_calls does not exist", "Failed to fetch", "x is not a function").
 *      Never shown to anybody: they mean nothing to the reader and describe the
 *      inside of the product. A plain sentence takes their place.
 *   3. Set-up messages ("run supabase/migrations/199... in the SQL editor",
 *      "TWILIO_AUTH_TOKEN is missing in Vercel"). Shown only to the people who
 *      run the site (see platform.ts). Everybody else reads that the feature
 *      is not switched on yet.
 */

export const GENERIC_MESSAGE = 'Something went wrong. Please try again.';
export const NETWORK_MESSAGE = 'Could not reach the server. Check your connection and try again.';
export const PERMISSION_MESSAGE = 'You do not have permission to do this.';
export const SIGN_IN_MESSAGE = 'Please sign in again.';
export const NOT_ON_YET_MESSAGE = 'This is not switched on yet. Please contact support.';

// What a person reads when their plan has no room for one more. The database
// refuses with one word (seat_limit, project_limit, mailbox_limit: see 230);
// wherever that word arrives, in whatever wrapping, it is said like this.
export const SEATS_FULL_MESSAGE = 'Your plan has no free seats. Buy a seat or move to a bigger plan to add more people.';
export const PROJECTS_FULL_MESSAGE = 'The free plan has 3 projects. Move to a paid plan to add more.';
export const MAILBOXES_FULL_MESSAGE = 'Your plan has no more mailboxes. Move to a bigger plan to add another.';
/** For somebody who was invited to a team whose plan is full. */
export const TEAM_FULL_MESSAGE = "This team's plan is full. Ask the owner to add a seat, then open the invitation again.";

const PLAN_LIMITS: Array<[RegExp, string]> = [
  [/\bseat_limit\b/, SEATS_FULL_MESSAGE],
  [/\bproject_limit\b/, PROJECTS_FULL_MESSAGE],
  [/\bmailbox_limit\b/, MAILBOXES_FULL_MESSAGE],
];

const NETWORK = /failed to fetch|networkerror|load failed|fetch failed|econnrefused|etimedout|getaddrinfo|network request failed/i;
const PERMISSION = /row-level security|permission denied for/i;
const SIGN_IN = /\bjwt\b.*(expired|invalid|malformed)|invalid jwt|refresh token/i;

/** The marks of an error written by a database, a network stack or a JavaScript engine. */
const TECHNICAL = new RegExp(
  [
    'row-level security', 'violates \\w[\\w -]* constraint', 'duplicate key value', 'relation "[^"]+"',
    'column "?[\\w.]+"? (of relation|does not exist)', 'schema cache', 'PGRST\\d{3}', 'permission denied for',
    '\\bJWT\\b', 'invalid input syntax', 'null value in column', 'foreign key constraint', 'syntax error at',
    'SQLSTATE', 'record "\\w+" has no field', 'canceling statement', 'statement timeout', 'deadlock detected', 'could not serialize access', 'function [\\w.]+\\(.*\\) does not exist', "could not find the (table|function|'\\w+' column)",
    'is not a function', 'cannot read propert', 'cannot access', 'is not defined', 'is not iterable',
    'unexpected token', 'unexpected end of', 'status code \\d{3}', '\\b(Type|Reference|Syntax|Range)Error\\b',
    '^\\s*[{\\[]\\s*"', 'at [\\w.<>]+ \\(.*:\\d+:\\d+\\)',
    // The functions client's own errors: they say nothing but that a call inside the product failed.
    'edge function returned', 'request to the edge function', 'relay error invoking', 'non-2xx',
    // An error by the name of its class ("ConnectionError: …", "NotReadableError"): written by code, for code.
    '\\b[a-z]{3,}Error\\b:?',
  ].join('|'),
  'i',
);

/**
 * The marks of a message about how the site is set up or what it is built on:
 * where it is hosted, its database files, how it is deployed, and the names of
 * the outside services behind it. A customer buys calling, AI and finding
 * leads from us; whose machinery does the work is not theirs to be told.
 */
const INTERNAL_WORDS = new RegExp(
  [
    'supabase', 'migrations\\/', '\\.sql\\b', 'sql editor', 'vercel', 'railway', 'environment variable',
    '\\bmigrations?\\b', 'edge functions?', '\\bredeploy', 'functions deploy', '\\bRLS\\b', 'database policy', 'postgres',
    'twilio', 'twiml', 'livekit', 'openai', 'anthropic', 'people data labs', 'millionverifier', 'post for me', 'cloudmersive',
  ].join('|'),
  'i',
);
/** A service whose name is also an everyday word: only with its capital letter. */
const INTERNAL_NAMES = /\bRunway\b(?! of\b)/;
/** A setting's name, written the way settings are: TWILIO_AUTH_TOKEN. Capitals matter here. */
const SETTING_NAME = /\b[A-Z][A-Z0-9]{2,}(_[A-Z0-9]+)+\b/;

export const isTechnical = (text: string): boolean => NETWORK.test(text) || TECHNICAL.test(text);
export const isInternal = (text: string): boolean => INTERNAL_WORDS.test(text) || INTERNAL_NAMES.test(text) || SETTING_NAME.test(text);

// Hidden until the app learns who is looking. A public page (a web form, a
// document to sign) never learns it, and so never shows a set-up message.
let internalsVisible = false;

const listeners = new Set<() => void>();

/** Called by the app when it knows whether this person runs the site. */
export function setInternalsVisible(visible: boolean): void {
  if (internalsVisible === visible) return;
  internalsVisible = visible;
  for (const tell of listeners) tell();
}

/** For screens that show or hide set-up words: be told when the answer changes. */
export function onInternalsChange(tell: () => void): () => void {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}

export const internalsAreVisible = (): boolean => internalsVisible;

/** A message as this person may read it. `fallback` is what the caller would say itself. */
export function publicText(text: string, fallback: string = GENERIC_MESSAGE): string {
  const message = text.trim();
  if (!message) return fallback;
  for (const [word, sentence] of PLAN_LIMITS) if (word.test(message)) return sentence;
  if (NETWORK.test(message)) return NETWORK_MESSAGE;
  if (PERMISSION.test(message)) return PERMISSION_MESSAGE;
  if (SIGN_IN.test(message)) return SIGN_IN_MESSAGE;
  if (TECHNICAL.test(message)) return fallback;
  if (isInternal(message)) return internalsVisible ? message : NOT_ON_YET_MESSAGE;
  return message;
}

/**
 * The sentence for an error of any shape: an Error, one of the database's
 * plain `{ message }` objects, a string that was thrown, or nothing at all.
 */
export function publicMessage(error: unknown, fallback: string = GENERIC_MESSAGE): string {
  const text =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
        ? ((error as { message: string }).message)
        : '';
  return publicText(text, fallback);
}
