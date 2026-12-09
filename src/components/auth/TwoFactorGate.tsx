import React, { useEffect, useRef, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/AuthContext';
import { publicMessage } from '@/lib/publicError';
import { supabase } from '@/services/supabase/config';
import { answerCode, codeNeeded, codeNeededKnown, forgetCodeAnswer } from '@/services/supabase/twoFactor';
import { AUTH_BUTTON, AuthShell, FormError } from './AuthShell';

/**
 * Around every page of the app that needs a log-in: an account with two-factor
 * is asked for the code of its authenticator app here, after the password and
 * before anything of the app is shown. An account without it passes straight
 * through.
 */
export const TwoFactorGate: React.FC<{ userId: string; children: React.ReactNode }> = ({ userId, children }) => {
  const { signOut } = useAuth();
  /** null: being found out. What was found out before is used at once, so pages do not flash on the way from one to the next. */
  const [needed, setNeeded] = useState<boolean | null>(() => codeNeededKnown());
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    const ask = () => {
      codeNeeded()
        .then((answer) => { if (alive) setNeeded(answer); })
        // Not known (no connection for a moment): the app is not held back for an account that was through before.
        .catch(() => { if (alive) setNeeded((was) => was ?? false); });
    };
    ask();
    // A new log-in, a log-out, a code given in another tab: found out again.
    let stop = (): void => undefined;
    try {
      const { data } = supabase.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT') forgetCodeAnswer();
        if (event === 'SIGNED_IN' || event === 'MFA_CHALLENGE_VERIFIED' || event === 'USER_UPDATED') ask();
      });
      stop = () => data.subscription.unsubscribe();
    } catch {
      // Nothing to listen to: what was found out when the page opened stands.
    }
    return () => { alive = false; stop(); };
  }, [userId]);

  useEffect(() => { if (needed) box.current?.focus(); }, [needed]);

  if (needed === false) return <>{children}</>;

  if (needed === null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    );
  }

  const give = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    setBusy(true);
    try {
      await answerCode(code);
      setCode('');
      setNeeded(false);
    } catch (err) {
      setProblem(publicMessage(err, 'The code could not be checked. Please try again.'));
      box.current?.select();
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="One more step"
      subtitle="Open your authenticator app and type the 6-digit code it shows for TaskCalendar."
      footer={<>Cannot get a code? <button type="button" onClick={() => { forgetCodeAnswer(); void signOut(); }} className="font-medium text-primary hover:underline">Log out</button> and write to us from the address of your account.</>}
    >
      <form onSubmit={give} className="space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="two-factor-code">6-digit code</Label>
          <div className="relative">
            <ShieldCheck className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              ref={box}
              id="two-factor-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]*"
              maxLength={7}
              placeholder="123 456"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
              className="h-12 rounded-xl pl-10 text-lg tabular-nums tracking-[0.3em] md:h-11"
              disabled={busy}
            />
          </div>
        </div>
        {problem && <FormError>{problem}</FormError>}
        <Button type="submit" size="lg" className={AUTH_BUTTON} disabled={busy || code.replace(/\D/g, '').length < 6}>
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Checking...</> : 'Continue'}
        </Button>
      </form>
    </AuthShell>
  );
};

export default TwoFactorGate;
