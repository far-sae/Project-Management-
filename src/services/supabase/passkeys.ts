// Passkeys: logging in with a fingerprint, a face or a screen lock in place of
// a password (Supabase Auth passkeys, supabase-js 2.105 and later; the feature
// is still marked experimental by Supabase).
//
// They work only once they are switched on for the site in Supabase
// (Authentication, Passkeys). Until then nothing about them is shown to
// anybody but the people who run the site.
//
// Every failure becomes one of our own plain sentences: what the sign-in
// server or the browser said is never passed on.
import { supabase } from './config';

// The sign-in library the app runs on today (supabase-js 2.98) does not have
// passkeys yet; they come with 2.105 and later. A newer one was tried and
// taken back on 2026-12-10: it raises an error where the app listens for live
// changes (the same channel name asked for twice), which broke the CRM. Until
// that is put right everywhere, this file asks for the passkey calls by shape:
// with the older library they are not there, passkeysPossible() says no, and
// nothing about passkeys is shown to anybody.
type Result<T> = { data: T | null; error: { name?: unknown; code?: unknown; message?: unknown } | null };
type PasskeyRow = { id: string; friendly_name?: string; created_at: string; last_used_at?: string };
type PasskeyAuth = {
  signInWithPasskey(): Promise<Result<{ session: unknown; user: unknown }>>;
  registerPasskey(): Promise<Result<PasskeyRow>>;
  passkey: {
    list(): Promise<Result<PasskeyRow[]>>;
    update(params: { passkeyId: string; friendlyName: string }): Promise<Result<PasskeyRow>>;
    delete(params: { passkeyId: string }): Promise<Result<null>>;
  };
};
const auth = (): PasskeyAuth => supabase.auth as unknown as PasskeyAuth;

export const PASSKEY_FAILED = 'The passkey did not work. Try again, or log in with your password.';
export const PASSKEY_OFF = 'Passkeys are not switched on yet. Log in with your password.';
export const PASSKEYS_NOT_LOADED = 'Your passkeys could not be loaded. Please try again.';
export const PASSKEY_NOT_ADDED = 'The passkey could not be added. Please try again.';
export const PASSKEY_EXISTS = 'This device already has a passkey for your account.';
export const PASSKEY_TOO_MANY = 'You have the most passkeys an account can have. Remove one first.';
export const PASSKEY_NOT_SAVED = 'The passkey could not be changed. Please try again.';
export const PASSKEY_NAME_NEEDED = 'Give the passkey a name.';

export type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };

type Problem = { name?: unknown; code?: unknown; message?: unknown } | null | undefined;
const codeOf = (e: Problem): string => String(e?.code ?? '');

/** The person closed the passkey window, or let it time out: nothing went wrong. */
const wasCancelled = (e: Problem): boolean =>
  e?.name === 'NotAllowedError' || e?.name === 'AbortError' || codeOf(e) === 'ERROR_CEREMONY_ABORTED';

/** True when this browser knows passkeys and the sign-in library has them. */
export function passkeysPossible(): boolean {
  return typeof window !== 'undefined'
    && typeof (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential !== 'undefined'
    && typeof (supabase.auth as unknown as { signInWithPasskey?: unknown }).signInWithPasskey === 'function';
}

let on: Promise<boolean> | null = null;

/** For tests: what was learned about the site is forgotten. */
export const forgetPasskeysOn = (): void => { on = null; };

/**
 * Whether passkeys are switched on for the site and can be used in this
 * browser. Asked of the sign-in server once. Any doubt is "no": a button that
 * cannot work is never shown.
 */
export function passkeysOn(): Promise<boolean> {
  if (!passkeysPossible()) return Promise.resolve(false);
  if (!on) {
    on = (async () => {
      try {
        const url = String(import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '');
        const key = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '');
        const response = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
        if (!response.ok) return false;
        const settings = (await response.json()) as Record<string, unknown> | null;
        // The setting has been written both ways.
        return settings?.passkey_enabled === true || settings?.passkeys_enabled === true;
      } catch {
        return false;
      }
    })();
  }
  return on;
}

const passkeyFrom = (p: { id: string; friendly_name?: string; created_at: string; last_used_at?: string }): Passkey => ({
  id: p.id,
  name: (p.friendly_name ?? '').trim() || 'Passkey',
  createdAt: p.created_at,
  lastUsedAt: p.last_used_at ?? null,
});

/**
 * Logs in with a passkey: the browser shows the person their passkeys and they
 * choose one. "cancelled" when they closed that window. Throws one of our own
 * sentences when it did not work.
 */
export async function signInWithPasskey(): Promise<'in' | 'cancelled'> {
  const { data, error } = await auth().signInWithPasskey();
  if (error) {
    if (wasCancelled(error)) return 'cancelled';
    throw new Error(codeOf(error) === 'passkey_disabled' ? PASSKEY_OFF : PASSKEY_FAILED);
  }
  if (!data?.session) throw new Error(PASSKEY_FAILED);
  return 'in';
}

/** The signed-in person's passkeys. */
export async function listPasskeys(): Promise<Passkey[]> {
  const { data, error } = await auth().passkey.list();
  if (error) throw new Error(PASSKEYS_NOT_LOADED);
  return (data ?? []).map(passkeyFrom);
}

/** Adds a passkey for the signed-in person on this device. Null when they closed the passkey window. */
export async function addPasskey(): Promise<Passkey | null> {
  const { data, error } = await auth().registerPasskey();
  if (error) {
    if (wasCancelled(error)) return null;
    const code = codeOf(error);
    throw new Error(code === 'webauthn_credential_exists' ? PASSKEY_EXISTS : code === 'too_many_passkeys' ? PASSKEY_TOO_MANY : code === 'passkey_disabled' ? PASSKEY_OFF : PASSKEY_NOT_ADDED);
  }
  if (!data) throw new Error(PASSKEY_NOT_ADDED);
  return passkeyFrom(data);
}

/** Gives a passkey a name the person will know it by ("Work laptop"). */
export async function renamePasskey(id: string, name: string): Promise<void> {
  const friendlyName = name.trim().slice(0, 120);
  if (!friendlyName) throw new Error(PASSKEY_NAME_NEEDED);
  const { error } = await auth().passkey.update({ passkeyId: id, friendlyName });
  if (error) throw new Error(PASSKEY_NOT_SAVED);
}

/** Removes a passkey: that device can no longer log in with it. */
export async function removePasskey(id: string): Promise<void> {
  const { error } = await auth().passkey.delete({ passkeyId: id });
  if (error) throw new Error(PASSKEY_NOT_SAVED);
}
