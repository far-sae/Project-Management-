import { supabase } from './config';

/**
 * A forgotten password: the link is asked for by email, and the new password
 * is set from the page the link opens.
 *
 * The link signs the person in "for recovery". That moment is noted in this
 * tab (RECOVERY_KEY), and only a tab that has it may set a password without
 * the old one. Somebody who is simply logged in changes their password in
 * Settings, where the current one is asked for.
 */

export const RECOVERY_KEY = 'pm_password_recovery';

export const openRecovery = (): void => {
  try { sessionStorage.setItem(RECOVERY_KEY, 'open'); } catch { /* private mode: the page will ask for the link again */ }
};
export const recoveryIsOpen = (): boolean => {
  try { return sessionStorage.getItem(RECOVERY_KEY) === 'open'; } catch { return false; }
};
export const closeRecovery = (): void => {
  try { sessionStorage.removeItem(RECOVERY_KEY); } catch { /* nothing kept */ }
};

/** Emails the link. Says nothing about whether the address has an account: the caller shows the same words either way. */
export async function requestPasswordReset(email: string): Promise<void> {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${window.location.origin}/reset-password`,
  });
  if (error) throw error;
}

/** Sets the new password for the person the link signed in, and signs their other devices out. */
export async function setRecoveredPassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
  // Whoever had the old password is out. A failure here does not undo the new password.
  await supabase.auth.signOut({ scope: 'others' }).catch(() => undefined);
}

/**
 * Listens for the moment an emailed link signs somebody in for recovery, and
 * takes them to the page that sets the new password, wherever the link landed.
 */
export function watchPasswordRecovery(): () => void {
  const { data } = supabase.auth.onAuthStateChange((event) => {
    if (event !== 'PASSWORD_RECOVERY') return;
    openRecovery();
    if (window.location.pathname !== '/reset-password') window.location.replace('/reset-password');
  });
  return () => data.subscription.unsubscribe();
}
