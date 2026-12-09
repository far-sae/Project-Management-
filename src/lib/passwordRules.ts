/**
 * What makes a password good enough for an account here. The same rules are
 * used wherever a password is made: sign-up, an invite, a reset, a change.
 *
 * They are checked in the browser so the person sees at once what is missing.
 * The login server has its own minimum as well (its settings), so the rules
 * cannot be walked around by talking to it directly.
 */

export const PASSWORD_MIN = 10;
/** From this length a password is a phrase: it needs no number or sign. */
export const PHRASE_MIN = 16;

export type PasswordRuleId = 'length' | 'mix' | 'common' | 'personal';
export interface PasswordRule { id: PasswordRuleId; label: string; met: boolean }
export interface PasswordCheck {
  ok: boolean;
  rules: PasswordRule[];
  /** 0 (nothing typed, or far too weak) to 4 (strong): how full the meter is. */
  strength: 0 | 1 | 2 | 3 | 4;
  /** The strength in one word; '' while nothing is typed. */
  word: '' | 'Too weak' | 'Weak' | 'Fair' | 'Good' | 'Strong';
}

// The passwords that are tried first by anybody who guesses. Letters only, in
// small letters: what is typed is compared without its digits, signs and capitals.
const COMMON_WORDS = [
  'password', 'passw0rd', 'letmein', 'welcome', 'iloveyou', 'qwerty', 'qwertyuiop', 'asdfgh', 'asdfghjkl', 'zxcvbnm',
  'admin', 'administrator', 'login', 'master', 'monkey', 'dragon', 'football', 'baseball', 'superman', 'batman',
  'princess', 'sunshine', 'shadow', 'michael', 'jordan', 'charlie', 'trustno', 'starwars', 'whatever', 'freedom',
  'changeme', 'secret', 'abc', 'abcd', 'abcdef', 'abcdefgh', 'test', 'testing', 'guest', 'default', 'taskcalendar',
];
const RUNS = ['01234567890', '09876543210', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm'];

const lettersOf = (text: string): string => text.toLowerCase().replace(/[^a-z]/g, '');

function isCommon(password: string): boolean {
  const lower = password.toLowerCase();
  if (!lower) return false;
  // One character over and over, or two that take turns.
  if (/^(.)\1*$/.test(lower) || /^(..)\1+$/.test(lower)) return true;
  // What is left when the digits and signs are taken away is a word everybody tries.
  const letters = lettersOf(password);
  if (COMMON_WORDS.includes(letters)) return true;
  // One letter over and over with a digit or two on the end is no better.
  if (letters.length >= 4 && new Set(letters).size === 1 && password.length - letters.length <= 3) return true;
  // Nothing but a run along the keyboard or the alphabet, with or without a little added.
  const core = lower.replace(/[^a-z0-9]/g, '');
  for (const run of RUNS) {
    for (let size = Math.min(core.length, run.length); size >= 6; size -= 1) {
      for (let at = 0; at + size <= run.length; at += 1) {
        if (core.includes(run.slice(at, at + size)) && core.length - size <= 2) return true;
      }
    }
  }
  return false;
}

/** The parts of a name or an email address that would be guessed: three letters or more. */
function personalParts(about: { email?: string; name?: string }): string[] {
  const [mailName = '', domain = ''] = (about.email ?? '').toLowerCase().split('@');
  const parts = [
    ...mailName.split(/[^a-z0-9]+/),
    mailName.replace(/[^a-z0-9]/g, ''),
    domain.split('.')[0] ?? '',
    ...(about.name ?? '').toLowerCase().split(/[^a-z0-9]+/),
  ];
  return [...new Set(parts.filter((part) => part.length >= 3))];
}

export function checkPassword(password: string, about: { email?: string; name?: string } = {}): PasswordCheck {
  const hasLetter = /[A-Za-z]/.test(password);
  const hasOther = /[^A-Za-z\s]/.test(password);
  const lower = password.toLowerCase();
  const squeezed = lower.replace(/[^a-z0-9]/g, '');

  const rules: PasswordRule[] = [
    { id: 'length', label: `At least ${PASSWORD_MIN} characters`, met: password.length >= PASSWORD_MIN },
    {
      id: 'mix',
      label: `Letters with a number or a sign (a phrase of ${PHRASE_MIN} or more needs none)`,
      met: hasLetter && (hasOther || password.length >= PHRASE_MIN),
    },
    { id: 'common', label: 'Not a password everybody tries', met: password.length > 0 && !isCommon(password) },
    {
      id: 'personal',
      label: 'Without your name or your email address',
      met: password.length > 0 && !personalParts(about).some((part) => lower.includes(part) || squeezed.includes(part)),
    },
  ];
  const ok = rules.every((rule) => rule.met);

  // How full the meter is: length counts most, then how mixed it is. A password that breaks a rule is never above "Weak".
  let score = 0;
  if (password.length >= PASSWORD_MIN) score += 1;
  if (password.length >= 14) score += 1;
  if (password.length >= 20) score += 1;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((kind) => kind.test(password)).length;
  if (kinds >= 3) score += 1;
  if (kinds === 4 || password.length >= 24) score += 1;
  let strength = Math.min(4, score) as PasswordCheck['strength'];
  if (!ok) strength = Math.min(strength, password.length >= PASSWORD_MIN ? 1 : 0) as PasswordCheck['strength'];
  if (ok && strength < 2) strength = 2;

  const word: PasswordCheck['word'] = password.length === 0 ? '' : (['Too weak', 'Weak', 'Fair', 'Good', 'Strong'] as const)[strength];
  return { ok, rules, strength, word };
}
