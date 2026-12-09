import { publicMessage } from '@/lib/publicError';
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { supabase } from '@/services/supabase/config';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Coins, Loader2, Mail, User } from 'lucide-react';
import { FcGoogle } from 'react-icons/fc';
import { toast } from 'sonner';
import { CurrencySelect } from '@/components/ui/currency-select';
import { FREE_PLAN_SUMMARY } from '@/types/subscription';
import { PREFERRED_CURRENCY_KEY, chosenCurrency, localeCurrency } from '@/lib/preferredCurrency';
import { checkPassword } from '@/lib/passwordRules';
import { LEAKED_PASSWORD_MESSAGE, passwordLeakCount } from '@/lib/leakedPassword';
import { AUTH_BUTTON, AUTH_INPUT, AuthShell, FormError, OrLine } from './AuthShell';
import { PasswordField, weakPasswordSentence } from './PasswordField';

const TERMS_MESSAGE = 'Please accept the Terms of Service and Privacy Policy to continue';

export const SignupForm: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { signUp, signInGoogle, loading, error, clearError } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  // Starts on the currency of the country the browser is set to (USD when it
  // names none). It becomes the company's currency; it can be changed in Settings.
  const [currency, setCurrency] = useState<string>(() => chosenCurrency(undefined) ?? localeCurrency());
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  /** The one sentence that says why the form did not go on. */
  const [problem, setProblem] = useState<string | null>(null);
  /** The password is being looked up in the list of leaked ones. */
  const [checking, setChecking] = useState(false);

  const redirectParam = new URLSearchParams(location.search).get('redirect');

  const getPostAuthRedirect = () => {
    const pendingInviteToken =
      sessionStorage.getItem('pendingInviteToken') ||
      localStorage.getItem('pendingInviteToken');
    if (redirectParam) return redirectParam;
    if (pendingInviteToken) return `/accept-invite/${pendingInviteToken}`;
    return '/dashboard';
  };

  const loginLink = redirectParam
    ? `/login?redirect=${encodeURIComponent(redirectParam)}`
    : '/login';

  // Show auth context errors
  useEffect(() => {
    if (error) {
      toast.error(error);
      clearError();
    }
  }, [error, clearError]);

  // The rules, checked as the password is typed, against this person's own name and address.
  const check = useMemo(() => checkPassword(password, { email, name: displayName }), [password, email, displayName]);
  const busy = loading || checking;

  /** What is kept in the browser before the account is made: the consent, and the currency for a Google sign-up. */
  const keepChoices = () => {
    try { localStorage.setItem('pm_terms_accepted_at', new Date().toISOString()); } catch { /* ignore */ }
    try { localStorage.setItem(PREFERRED_CURRENCY_KEY, currency); } catch { /* ignore */ }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setProblem(null);

    const trimmedName = displayName.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName || !trimmedEmail || !password || !confirmPassword) return setProblem('Please fill in all fields.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) return setProblem('This does not look like an email address.');
    const weak = weakPasswordSentence(check);
    if (weak) return setProblem(weak);
    if (password !== confirmPassword) return setProblem('The two passwords are not the same.');
    if (!agreedToTerms) return setProblem(`${TERMS_MESSAGE}.`);

    // Was this password in a data leak? Only the start of its hash is asked about; not knowing does not stop the sign-up.
    setChecking(true);
    const leaked = await passwordLeakCount(password);
    setChecking(false);
    if (leaked && leaked > 0) return setProblem(LEAKED_PASSWORD_MESSAGE);

    keepChoices();
    const toastId = toast.loading('Creating your account...');
    try {
      await signUp(trimmedEmail, password, trimmedName, currency);
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        toast.success('Welcome! You are on the free plan.', { id: toastId });
        navigate(getPostAuthRedirect());
      } else {
        toast.success(
          'Account created. Please check your email and confirm your account before signing in.',
          { id: toastId }
        );
        navigate(loginLink);
      }
    } catch (err) {
      toast.dismiss(toastId);
      setProblem(publicMessage(err, 'The account could not be created. Please try again.'));
    }
  };

  const handleGoogleSignIn = async () => {
    clearError();
    setProblem(null);
    if (!agreedToTerms) return setProblem(`${TERMS_MESSAGE}.`);
    keepChoices();
    const toastId = toast.loading('Signing up with Google...');
    try {
      await signInGoogle();
      toast.success('Welcome! You are on the free plan.', { id: toastId });
      navigate(getPostAuthRedirect());
    } catch (err) {
      toast.error(publicMessage(err, 'Google sign-up failed'), { id: toastId });
    }
  };

  const isFormEmpty = !displayName || !email || !password || !confirmPassword;

  return (
    <AuthShell
      title="Create your account"
      subtitle={<>{FREE_PLAN_SUMMARY}. No card needed.</>}
      footer={<>Already have an account? <Link to={loginLink} className="font-medium text-primary hover:underline">Log in</Link></>}
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="displayName">Full name</Label>
          <div className="relative">
            <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id="displayName" type="text" placeholder="Your name" value={displayName}
              onChange={(e) => setDisplayName(e.target.value)} className={AUTH_INPUT} disabled={busy} autoComplete="name" maxLength={120}
            />
          </div>
        </div>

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

        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="new-password" placeholder="At least 10 characters" disabled={busy} check={check} />
        <PasswordField label="Confirm password" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" placeholder="The same password again" disabled={busy} />

        <div className="space-y-2">
          <Label htmlFor="currency">Your currency</Label>
          <div className="relative">
            <Coins className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <CurrencySelect id="currency" value={currency} onValueChange={setCurrency} disabled={busy} className="h-12 rounded-xl pl-10 text-base md:h-11" showLabels />
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Your whole account starts in it: deals, invoices, expenses and pay. You can change it later in Settings.
          </p>
        </div>

        <label className="flex items-start gap-3 text-sm text-muted-foreground" htmlFor="agreedToTerms">
          <input
            id="agreedToTerms" type="checkbox" checked={agreedToTerms} onChange={(e) => setAgreedToTerms(e.target.checked)}
            disabled={busy} className="mt-0.5 h-5 w-5 shrink-0 rounded border-input accent-primary"
          />
          <span>
            I agree to the{' '}
            <Link to="/terms" className="text-primary underline-offset-4 hover:underline" target="_blank" rel="noopener noreferrer">Terms of Service</Link>
            {' '}and{' '}
            <Link to="/privacy" className="text-primary underline-offset-4 hover:underline" target="_blank" rel="noopener noreferrer">Privacy Policy</Link>.
          </span>
        </label>

        {problem && <FormError>{problem}</FormError>}

        <Button type="submit" size="lg" className={AUTH_BUTTON} disabled={busy || isFormEmpty || !agreedToTerms}>
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{checking ? 'Checking the password...' : 'Creating account...'}</> : 'Start free'}
        </Button>

        <OrLine />

        <Button type="button" variant="outline" size="lg" className={AUTH_BUTTON} onClick={handleGoogleSignIn} disabled={busy || !agreedToTerms}>
          <FcGoogle className="h-5 w-5" aria-hidden />
          Continue with Google
        </Button>
        {!agreedToTerms && (
          <p className="text-center text-xs text-muted-foreground">Tick the box above to sign up with Google.</p>
        )}
      </form>
    </AuthShell>
  );
};

export default SignupForm;
