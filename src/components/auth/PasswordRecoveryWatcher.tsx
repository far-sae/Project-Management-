import { useEffect } from 'react';
import { watchPasswordRecovery } from '@/services/supabase/passwordReset';

/**
 * Wherever the emailed "new password" link lands in the app, the person is
 * taken to the page that sets the password. Shows nothing.
 */
export function PasswordRecoveryWatcher(): null {
  useEffect(() => watchPasswordRecovery(), []);
  return null;
}

export default PasswordRecoveryWatcher;
