import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { publicMessage } from '@/lib/publicError';
import { checkPassword } from '@/lib/passwordRules';
import { LEAKED_PASSWORD_MESSAGE, passwordLeakCount } from '@/lib/leakedPassword';
import { supabase } from '@/services/supabase/config';
import { closeRecovery, recoveryIsOpen, setRecoveredPassword } from '@/services/supabase/passwordReset';
import { AUTH_BUTTON, AuthShell, FormError } from './AuthShell';
import { PasswordField, weakPasswordSentence } from './PasswordField';

/**
 * Sets a new password, on the page the emailed link opens. Only a tab the
 * link itself opened may do it (see passwordReset.ts): being logged in is not
 * enough, that is what "Change password" in Settings is for.
 */
export const ResetPasswordForm: React.FC = () => {
  const navigate = useNavigate();
  /** null while it is being found out; '' when there is nobody to set a password for. */
  const [email, setEmail] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void supabase.auth.getSession()
      .then(({ data }) => { if (alive) setEmail(recoveryIsOpen() ? (data.session?.user?.email ?? '') : ''); })
      .catch(() => { if (alive) setEmail(''); });
    return () => { alive = false; };
  }, []);

  const check = useMemo(() => checkPassword(password, { email: email ?? '' }), [password, email]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    const weak = weakPasswordSentence(check);
    if (weak) return setProblem(weak);
    if (password !== confirm) return setProblem('The two passwords are not the same.');
    setBusy(true);
    try {
      const leaked = await passwordLeakCount(password);
      if (leaked && leaked > 0) return setProblem(LEAKED_PASSWORD_MESSAGE);
      await setRecoveredPassword(password);
      closeRecovery();
      toast.success('Your new password is saved. Other devices were logged out.');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setProblem(publicMessage(err, 'The password could not be saved. Ask for a new link and try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (email === null) {
    return (
      <AuthShell title="Set a new password">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />
      </AuthShell>
    );
  }

  if (!email) {
    return (
      <AuthShell
        title="Set a new password"
        subtitle="Open the link in the email we sent you. It brings you here, ready to choose a new password."
        footer={<>No email, or the link is too old? <Link to="/forgot-password" className="font-medium text-primary hover:underline">Ask for a new link</Link></>}
      >
        <Button size="lg" variant="outline" className={AUTH_BUTTON} asChild>
          <Link to="/login">Back to log in</Link>
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Set a new password" subtitle={<>For {email}. Your other devices are logged out when it is saved.</>}>
      <form onSubmit={save} className="space-y-5" noValidate>
        <PasswordField label="New password" value={password} onChange={setPassword} autoComplete="new-password" placeholder="At least 10 characters" disabled={busy} check={check} />
        <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} autoComplete="new-password" placeholder="The same password again" disabled={busy} />
        {problem && <FormError>{problem}</FormError>}
        <Button type="submit" size="lg" className={AUTH_BUTTON} disabled={busy || !password || !confirm}>
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Saving...</> : 'Save new password'}
        </Button>
      </form>
    </AuthShell>
  );
};

export default ResetPasswordForm;
