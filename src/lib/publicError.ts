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
export const PROJECTS_FULL_MESSAGE = 'Your plan has no more projects. Move to a bigger plan to add more.';
export const MAILBOXES_FULL_MESSAGE = 'Your plan has no more mailboxes. Move to a bigger plan to add another.';
/** For somebody who was invited to a team whose plan is full. */
export const TEAM_FULL_MESSAGE = "This team's plan is full. Ask the owner to add a seat, then open the invitation again.";

const PLAN_LIMITS: Array<[RegExp, string]> = [
  [/\bseat_limit\b/, SEATS_FULL_MESSAGE],
  [/\bproject_limit\b/, PROJECTS_FULL_MESSAGE],
  [/\bmailbox_limit\b/, MAILBOXES_FULL_MESSAGE],
];

const NETWORK = /failed to fetch|networkerror|\bload failed|fetch failed|econnrefused|etimedout|getaddrinfo|network request failed/i;
const PERMISSION = /row-level security|permission denied for/i;
const SIGN_IN = /\bjwt\b.*(expired|invalid|malformed)|invalid jwt|refresh token/i;

/**
 * The marks of an error written by a database or by the plumbing between the
 * page and the server. Nobody writes these in the name of a task or a company.
 */
const DATA_MARKS = [
  'row-level security', 'violates \\w[\\w -]* constraint', 'duplicate key value', 'relation "[^"]+"',
  'column "?[\\w.]+"? (of relation|does not exist)', 'schema cache', 'PGRST\\d{3}', 'permission denied for',
  'invalid input syntax', 'null value in column', 'foreign key constraint', 'syntax error at',
  'SQLSTATE', 'record "\\w+" has no field', 'canceling statement', 'statement timeout', 'deadlock detected', 'could not serialize access', 'function [\\w.]+\\(.*\\) does not exist', "could not find the (table|function|'\\w+' column)",
  'status code \\d{3}', '^\\s*[{\\[]\\s*"', 'at [\\w.<>]+ \\(.*:\\d+:\\d+\\)',
  // The functions client's own errors: they say nothing but that a call inside the product failed.
  'edge function returned', 'request to the edge function', 'relay error invoking', 'non-2xx',
];
/**
 * The marks of an error written by a JavaScript engine. In an error these are
 * raw; in a line that carries a person's own words they can be the title of
 * their task ("Fix TypeError in checkout"), so they are looked for in errors only.
 */
const CODE_MARKS = [
  '\\bJWT\\b', 'is not a function', 'cannot read propert', 'cannot access', 'is not defined', 'is not iterable',
  'unexpected token', 'unexpected end of', '\\b(Type|Reference|Syntax|Range)Error\\b',
  // An error by the name of its class ("ConnectionError: …", "NotReadableError"): written by code, for code.
  '\\b[a-z]{3,}Error\\b:?',
];
const DATA_ERROR = new RegExp(DATA_MARKS.join('|'), 'i');
const TECHNICAL = new RegExp([...DATA_MARKS, ...CODE_MARKS].join('|'), 'i');

/**
 * The marks of a message about how the site is set up: where it is hosted,
 * its database files, how it is deployed. Unmistakable wherever they stand.
 */
const SETUP_WORDS = new RegExp(
  [
    'supabase', 'migrations\\/', '\\.sql\\b', 'sql editor', 'vercel', 'environment variable',
    '\\bmigration \\d', 'edge functions?', 'functions deploy', '\\bRLS\\b', 'database policy', 'twiml',
  ].join('|'),
  'i',
);
/**
 * The names of the outside services behind the product, and words about its
 * making that are everyday words too. A customer buys calling, AI and finding
 * leads from us; whose machinery does the work is not theirs to be told. But a
 * lead can work at one of these companies and a task can be called "Data
 * migration": so these are looked for in errors only, never in a line that
 * carries a person's own words.
 */
const PROVIDER_WORDS = new RegExp(
  [
    'railway', '\\bmigrations?\\b', '\\bredeploy', 'postgres',
    'twilio', 'livekit', 'openai', 'anthropic', 'people data labs', 'millionverifier', 'post for me', 'cloudmersive',
  ].join('|'),
  'i',
);
/** A service whose name is also an everyday word: only with its capital letter. */
const PROVIDER_NAMES = /\bRunway\b(?! of\b)/;
/**
 * A setting's name, or a code written for code, the way those are written:
 * TWILIO_AUTH_TOKEN, RATE_LIMIT. Capitals matter here. Not what a camera or
 * a person names a file or an invoice: IMG_2041.jpg, INV_2026_001,
 * REPORT_FINAL_V2.pdf (a part that is only a number, or a file's ending).
 */
const SNAKE_NAME = /\b[A-Z][A-Z0-9]{2,}(?:_[A-Z0-9]+)+\b(?!\.[A-Za-z0-9]{2,5}\b)/g;
const hasSettingName = (text: string): boolean => {
  for (const found of text.matchAll(SNAKE_NAME)) if (!/_\d+(?:_|$)/.test(found[0])) return true;
  return false;
};
/** An email address is a person's, whatever company it ends in. */
const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const withoutAddresses = (text: string): string => text.replace(ADDRESS, ' ');

const isSetup = (text: string): boolean => {
  const rest = withoutAddresses(text);
  return SETUP_WORDS.test(rest) || hasSettingName(rest);
};

export const isTechnical = (text: string): boolean => NETWORK.test(text) || TECHNICAL.test(text);
export const isInternal = (text: string): boolean => {
  const rest = withoutAddresses(text);
  return isSetup(text) || PROVIDER_WORDS.test(rest) || PROVIDER_NAMES.test(rest);
};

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
 * The same for a line that carries a person's own words: the name of a lead,
 * a company, a task, a file. Only what is unmistakably a raw error or a
 * set-up message is taken out; a company called Twilio or a task called "Data
 * migration" is left as it was written. `setup` is what is said in place of a
 * set-up message (the caller's own sentence when it is left out).
 */
function lenient(text: string, fallback: string, setup: string): string {
  const message = text.trim();
  if (!message) return fallback;
  for (const [word, sentence] of PLAN_LIMITS) if (word.test(message)) return sentence;
  if (NETWORK.test(message)) return NETWORK_MESSAGE;
  if (DATA_ERROR.test(message)) return fallback;
  if (isSetup(message)) return internalsVisible ? message : setup;
  return message;
}

/**
 * For what the server stored about a person's own work and a page shows as
 * it is: the lines of an agent's run, why an email came back. A raw error or a
 * set-up message becomes the caller's own sentence.
 */
export function publicNote(text: string, fallback: string = GENERIC_MESSAGE): string {
  return lenient(text, fallback, fallback);
}

/** For a pop-up that is not an error (a success, a notice): it mostly names what the person just did. */
export function publicNotice(text: string): string {
  return lenient(text, GENERIC_MESSAGE, NOT_ON_YET_MESSAGE);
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
