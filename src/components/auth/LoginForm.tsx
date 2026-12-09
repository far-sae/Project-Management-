import { publicMessage } from '@/lib/publicError';
import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Fingerprint, Loader2, Mail } from 'lucide-react';
import { FcGoogle } from 'react-icons/fc';
import { toast } from 'sonner';
import { loginWaitSeconds, noteLoginFailure, noteLoginSuccess } from '@/lib/loginGuard';
import { AUTH_BUTTON, AUTH_INPUT, AuthShell, FormError, OrLine } from './AuthShell';
import { PasswordField } from './PasswordField';
import { PASSKEY_FAILED, passkeysOn, signInWithPasskey } from '@/services/supabase/passkeys';

/** One sentence for a wrong email and for a wrong password: which of the two it was is nobody's business. */
export const WRONG_LOGIN_MESSAGE = 'The email or the password is not right.';

const isWrongLogin = (err: unknown): boolean =>
  /invalid login credentials|invalid.*(email|password)|user not found/i.test(err instanceof Error ? err.message : String(err ?? ''));

export const LoginForm: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn, signInGoogle, loading, error, clearError, user } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** Seconds still to wait after too many wrong tries in this browser; 0: a try may be made. */
  const [wait, setWait] = useState(() => loginWaitSeconds());

  const redirectParam = new URLSearchParams(location.search).get('redirect');

  const getPostAuthRedirect = () => {
    const pendingInviteToken =
      sessionStorage.getItem('pendingInviteToken') ||
      localStorage.getItem('pendingInviteToken');
    if (redirectParam) return redirectParam;
    if (pendingInviteToken) return `/accept-invite/${pendingInviteToken}`;
    return '/dashboard';
  };

  const signupLink = redirectParam
    ? `/signup?redirect=${encodeURIComponent(redirectParam)}`
    : '/signup';

  // Redirect if already logged in
  useEffect(() => {
    if (user) navigate(getPostAuthRedirect(), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, navigate, location.search]);

  // Show auth context errors
  useEffect(() => {
    if (error) clearError();
  }, [error, clearError]);

  // The wait counts down by itself.
  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setInterval(() => setWait(loginWaitSeconds()), 1000);
    return () => window.clearInterval(timer);
  }, [wait]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setProblem(null);
    if (loginWaitSeconds() > 0) return setWait(loginWaitSeconds());

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) return setProblem('Please fill in all fields.');

    try {
      await signIn(trimmedEmail, password);
      noteLoginSuccess();
      toast.success('Welcome back!');
      navigate(getPostAuthRedirect());
    } catch (err) {
      if (isWrongLogin(err)) {
        noteLoginFailure();
        setWait(loginWaitSeconds());
        setProblem(WRONG_LOGIN_MESSAGE);
      } else {
        setProblem(publicMessage(err, 'You could not be logged in. Please try again.'));
      }
    }
  };

  // Logging in with a passkey is offered only where it can work: the browser knows passkeys and the site has them on.
  const [passkeys, setPasskeys] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void passkeysOn().then((yes) => { if (alive) setPasskeys(yes); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const handlePasskey = async () => {
    clearError();
    setProblem(null);
    setPasskeyBusy(true);
    try {
      // Closing the passkey window is not a mistake: nothing is said about it.
      if ((await signInWithPasskey()) === 'in') {
        toast.success('Welcome back!');
        navigate(getPostAuthRedirect());
      }
    } catch (err) {
      setProblem(publicMessage(err, PASSKEY_FAILED));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    const toastId = toast.loading('Signing in with Google...');
    try {
      await signInGoogle();
      toast.dismiss(toastId);
    } catch (err) {
      toast.error(publicMessage(err, 'Google sign-in failed'), { id: toastId });
    }
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Log in to go on where you left off."
      footer={<>New here? <Link to={signupLink} className="font-medium text-primary hover:underline">Create an account</Link></>}
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id="email" type="email" inputMode="email" placeholder="name@company.com" value={email}
              onChange={(e) => setEmail(e.target.value)} className={AUTH_INPUT} disabled={loading} autoComplete="email" maxLength={254}
            />
          </div>
        </div>

        <div className="space-y-2">
          <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" placeholder="Your password" disabled={loading} />
          <p className="text-right text-sm">
            <Link to="/forgot-password" className="font-medium text-primary hover:underline">Forgot password?</Link>
          </p>
        </div>

        {wait > 0
          ? <FormError>Too many wrong tries. Try again in {wait} seconds.</FormError>
          : problem && <FormError>{problem}</FormError>}

        <Button type="submit" size="lg" className={AUTH_BUTTON} disabled={loading || wait > 0}>
          {loading ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Logging in...</> : 'Log in'}
        </Button>

        <OrLine />

        {passkeys && (
          <Button type="button" variant="outline" size="lg" className={AUTH_BUTTON} onClick={() => void handlePasskey()} disabled={loading || passkeyBusy}>
            {passkeyBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Fingerprint className="h-5 w-5" aria-hidden />}
            Log in with a passkey
          </Button>
        )}

        <Button type="button" variant="outline" size="lg" className={AUTH_BUTTON} onClick={handleGoogleSignIn} disabled={loading}>
          <FcGoogle className="h-5 w-5" aria-hidden />
          Continue with Google
        </Button>
      </form>
    </AuthShell>
  );
};

export default LoginForm;
