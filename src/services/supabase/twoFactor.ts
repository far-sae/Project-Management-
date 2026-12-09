import { supabase } from './config';

/**
 * Two-factor with an authenticator app, kept by the login server itself
 * (Supabase Auth MFA, the TOTP kind). The secret of the app never touches our
 * own tables: the login server makes it, keeps it and checks the codes.
 *
 * An account with a confirmed authenticator is "at level 2" only after the
 * code was given in this log-in. `codeNeeded` says when it still has to be;
 * the app shows nothing of itself until then (TwoFactorGate).
 *
 * The older home-made version (services/supabase/mfa.ts, table user_mfa) kept
 * the secret in our own table and was never asked for at log-in. It is no
 * longer used.
 */

export interface Authenticator { id: string; name: string; addedAt: Date }
export interface NewAuthenticator { factorId: string; qrCode: string; secret: string }

const ISSUER = 'TaskCalendar';
export const WRONG_CODE_MESSAGE = 'That code is not right. Type the 6 digits your app shows now.';
export const SHORT_CODE_MESSAGE = 'Type the 6 digits your app shows.';

type Factor = { id: string; factor_type?: string; status?: string; friendly_name?: string | null; created_at?: string };

async function allFactors(): Promise<Factor[]> {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  return ((data?.all ?? []) as Factor[]).filter((f) => f.factor_type === 'totp');
}

/** The authenticator apps that were confirmed. One that was started and left is not one of them. */
export async function listAuthenticators(): Promise<Authenticator[]> {
  return (await allFactors())
    .filter((f) => f.status === 'verified')
    .map((f) => ({ id: f.id, name: f.friendly_name || 'Authenticator app', addedAt: new Date(f.created_at ?? Date.now()) }));
}

/** Starts adding an app: the QR code to scan and the key to type. Nothing is on until it is confirmed with a code. */
export async function startAuthenticator(name: string): Promise<NewAuthenticator> {
  // One that was started and never confirmed is cleared away first: it would block a new one of the same name.
  for (const left of (await allFactors()).filter((f) => f.status !== 'verified')) {
    await supabase.auth.mfa.unenroll({ factorId: left.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: name, issuer: ISSUER });
  if (error) throw error;
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

const digits = (code: string): string => code.replace(/\D/g, '');

async function check(factorId: string, code: string): Promise<void> {
  const six = digits(code);
  if (six.length !== 6) throw new Error(SHORT_CODE_MESSAGE);
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: six });
  if (error) throw new Error(WRONG_CODE_MESSAGE);
}

/** Confirms the app that was just scanned, with a code from it. From now on two-factor is on. */
export async function confirmAuthenticator(factorId: string, code: string): Promise<void> {
  await check(factorId, code);
  remember(false);
}

export async function removeAuthenticator(factorId: string): Promise<void> {
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) throw error;
  // The session still says "level 2" until it is made new: do it now, so the change counts at once.
  await supabase.auth.refreshSession();
  forgetCodeAnswer();
}

// ── the code step at log-in ─────────────────────────────────────────────────

/** What was last found out, so going from page to page does not ask again; null: not known yet. */
let known: boolean | null = null;
const remember = (needed: boolean): void => { known = needed; };
/** Forgets what was found out: after a log-out, a log-in, or a change of authenticators. */
export const forgetCodeAnswer = (): void => { known = null; };
/** The last answer of codeNeeded(), without asking again; null when it was not asked yet. */
export const codeNeededKnown = (): boolean | null => known;

/** True when the account has an authenticator and this log-in has not given its code yet. */
export async function codeNeeded(): Promise<boolean> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  const needed = data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2';
  remember(needed);
  return needed;
}

/** Gives the code for this log-in. */
export async function answerCode(code: string): Promise<void> {
  const [first] = await listAuthenticators();
  if (!first) {
    remember(false);
    return;
  }
  await check(first.id, code);
  remember(false);
}
