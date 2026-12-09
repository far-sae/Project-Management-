import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { requestPasswordReset } from '@/services/supabase/passwordReset';
import { AUTH_BUTTON, AUTH_INPUT, AuthShell, FormError } from './AuthShell';

/**
 * Asks for the link that sets a new password. The answer is the same whether
 * or not the address has an account, so the form cannot be used to find out
 * who is a customer.
 */
export const ForgotPasswordForm: React.FC = () => {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address)) return setProblem('This does not look like an email address.');
    setBusy(true);
    try {
      await requestPasswordReset(address);
    } catch {
      // Said the same either way: an address without an account is not told apart.
    } finally {
      setBusy(false);
      setSentTo(address);
    }
  };

  return (
    <AuthShell
      title="Forgot your password?"
      subtitle="Type the email address of your account. We email you a link to set a new password."
      footer={<>Remembered it? <Link to="/login" className="font-medium text-primary hover:underline">Back to log in</Link></>}
    >
      {sentTo ? (
        <div className="space-y-5">
          <p role="status" className="rounded-xl border border-border bg-surface-2 px-4 py-3 text-sm leading-relaxed text-foreground">
            If there is an account for {sentTo}, an email with a link is on its way. The link works for one hour.
          </p>
          <p className="text-sm text-muted-foreground">
            Nothing after a few minutes? Look in the spam folder, or{' '}
            <button type="button" onClick={() => setSentTo(null)} className="font-medium text-primary hover:underline">try another address</button>.
          </p>
        </div>
      ) : (
        <form onSubmit={send} className="space-y-5" noValidate>
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                id="email" type="email" inputMode="email" placeholder="name@company.com" value={email}
                onChange={(e) => setEmail(e.target.value)} className={AUTH_INPUT} disabled={busy} autoComplete="email" maxLength={254}
              />
            </div>
          </div>
          {problem && <FormError>{problem}</FormError>}
          <Button type="submit" size="lg" className={AUTH_BUTTON} disabled={busy || !email.trim()}>
            {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Sending...</> : 'Email me a link'}
          </Button>
        </form>
      )}
    </AuthShell>
  );
};

export default ForgotPasswordForm;
