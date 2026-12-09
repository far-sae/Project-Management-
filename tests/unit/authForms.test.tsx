// Signing up, logging in, asking for a new password and setting it: what the
// forms take, what they refuse, and what they hand to the login server.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({
  signUp: vi.fn(), signIn: vi.fn(), signInGoogle: vi.fn(),
  user: null as null | { userId: string },
  leak: vi.fn(async (): Promise<number | null> => 0),
  requestPasswordReset: vi.fn(async () => undefined),
  setRecoveredPassword: vi.fn(async () => undefined),
  session: null as null | { user: { email: string } },
  navigate: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(() => 't1'), dismiss: vi.fn(), info: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
// Passkeys: off unless a test switches them on (the site's own switch, and the browser's own window).
const pk = vi.hoisted(() => ({ on: false, signIn: vi.fn() }));
vi.mock('@/services/supabase/passkeys', () => ({
  PASSKEY_FAILED: 'The passkey did not work. Try again, or log in with your password.',
  passkeysOn: async () => pk.on,
  signInWithPasskey: pk.signIn,
}));
vi.mock('react-router-dom', async (original) => ({ ...(await original<typeof import('react-router-dom')>()), useNavigate: () => h.navigate }));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ signUp: h.signUp, signIn: h.signIn, signInGoogle: h.signInGoogle, loading: false, error: null, clearError: vi.fn(), user: h.user }),
}));
vi.mock('@/context/ThemeContext', () => ({ useOptionalTheme: () => null, useTheme: () => ({ resolvedMode: 'light', setMode: vi.fn() }) }));
vi.mock('@/lib/leakedPassword', async (original) => ({ ...(await original<typeof import('@/lib/leakedPassword')>()), passwordLeakCount: h.leak }));
vi.mock('@/services/supabase/config', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: h.session } }) } },
}));
vi.mock('@/services/supabase/passwordReset', () => ({
  requestPasswordReset: h.requestPasswordReset,
  setRecoveredPassword: h.setRecoveredPassword,
  RECOVERY_KEY: 'pm_password_recovery',
  recoveryIsOpen: () => sessionStorage.getItem('pm_password_recovery') === 'open',
  closeRecovery: () => sessionStorage.removeItem('pm_password_recovery'),
}));

import { SignupForm } from '@/components/auth/SignupForm';
import { LoginForm } from '@/components/auth/LoginForm';
import { ForgotPasswordForm } from '@/components/auth/ForgotPasswordForm';
import { ResetPasswordForm } from '@/components/auth/ResetPasswordForm';
import { FREE_PLAN_SUMMARY } from '@/types/subscription';
import { noteLoginFailure } from '@/lib/loginGuard';

const GOOD = 'harbour-light-42';
const page = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>);
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  for (const fn of [h.signUp, h.signIn, h.signInGoogle, h.requestPasswordReset, h.setRecoveredPassword, h.navigate, h.toast.success, h.toast.error]) fn.mockReset();
  h.leak.mockReset();
  h.leak.mockResolvedValue(0);
  h.signUp.mockResolvedValue(undefined);
  h.signIn.mockResolvedValue(undefined);
  h.user = null;
  h.session = null;
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(cleanup);

describe('signing up', () => {
  const fill = (password = GOOD, confirm = password) => {
    type('Full name', ' Elena Rossi ');
    type('Email', ' elena@northwind.example ');
    type('Password', password);
    type('Confirm password', confirm);
    fireEvent.click(screen.getByRole('checkbox'));
  };
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Start free' }));

  it('says what the free plan is, and promises nothing else', () => {
    page(<SignupForm />);
    expect(document.body.textContent).toContain(FREE_PLAN_SUMMARY);
    expect(screen.getByRole('heading', { level: 1, name: 'Create your account' })).toBeTruthy();
  });

  it('creates the account with the name, the email, the password and the currency', async () => {
    localStorage.setItem('pm_preferred_currency', 'GBP');
    page(<SignupForm />);
    fill();
    submit();
    await waitFor(() => expect(h.signUp).toHaveBeenCalledWith('elena@northwind.example', GOOD, 'Elena Rossi', 'GBP'));
  });

  it('shows what a password still needs while it is typed', () => {
    page(<SignupForm />);
    type('Password', 'short1');
    const rules = screen.getByRole('list', { name: 'What the password needs' });
    expect(rules.textContent).toContain('At least 10 characters');
    expect(rules.querySelector('[data-met="false"]')).not.toBeNull();
    type('Password', GOOD);
    expect(rules.querySelector('[data-met="false"]')).toBeNull();
    expect(screen.getByText('Good')).toBeTruthy();
  });

  it('does not create an account with a weak password', async () => {
    page(<SignupForm />);
    fill('password123');
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe('Choose a stronger password: not a password everybody tries.');
    expect(h.signUp).not.toHaveBeenCalled();
    expect(h.leak).not.toHaveBeenCalled();
  });

  it('does not create an account with a password that was in a data leak', async () => {
    h.leak.mockResolvedValue(120);
    page(<SignupForm />);
    fill();
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe('This password has been in a data leak, so it is not safe to use. Please choose another one.');
    expect(h.signUp).not.toHaveBeenCalled();
  });

  it('goes on when the leak list cannot be asked', async () => {
    h.leak.mockResolvedValue(null);
    page(<SignupForm />);
    fill();
    submit();
    await waitFor(() => expect(h.signUp).toHaveBeenCalledTimes(1));
  });

  it('needs the two passwords to be the same', async () => {
    page(<SignupForm />);
    fill(GOOD, 'harbour-light-43');
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe('The two passwords are not the same.');
    expect(h.signUp).not.toHaveBeenCalled();
  });

  it('shows the password on request', () => {
    page(<SignupForm />);
    const box = screen.getByLabelText('Password') as HTMLInputElement;
    expect(box.type).toBe('password');
    fireEvent.click(screen.getAllByRole('button', { name: 'Show password' })[0]);
    expect(box.type).toBe('text');
  });
});

describe('logging in', () => {
  const login = (password = 'whatever-1') => {
    type('Email', ' elena@northwind.example ');
    type('Password', password);
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
  };

  it('offers a passkey only where passkeys are switched on, and logs in with it', async () => {
    pk.on = false;
    page(<LoginForm />);
    await screen.findByRole('button', { name: 'Log in' });
    expect(screen.queryByRole('button', { name: 'Log in with a passkey' })).toBeNull();
    cleanup();

    pk.on = true;
    pk.signIn.mockReset().mockResolvedValue('in');
    page(<LoginForm />);
    fireEvent.click(await screen.findByRole('button', { name: 'Log in with a passkey' }));
    await waitFor(() => expect(h.navigate).toHaveBeenCalled());
    expect(h.toast.success).toHaveBeenCalledWith('Welcome back!');
  });

  it('says nothing when the passkey window is closed, and says plainly when the passkey did not work', async () => {
    pk.on = true;
    pk.signIn.mockReset().mockResolvedValue('cancelled');
    page(<LoginForm />);
    fireEvent.click(await screen.findByRole('button', { name: 'Log in with a passkey' }));
    await waitFor(() => expect(pk.signIn).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
    pk.signIn.mockRejectedValue(new Error('The passkey did not work. Try again, or log in with your password.'));
    fireEvent.click(screen.getByRole('button', { name: 'Log in with a passkey' }));
    expect((await screen.findByRole('alert')).textContent).toContain('The passkey did not work');
    pk.on = false;
  });

  it('logs in with the email, without the spaces around it', async () => {
    page(<LoginForm />);
    login();
    await waitFor(() => expect(h.signIn).toHaveBeenCalledWith('elena@northwind.example', 'whatever-1'));
  });

  it('leads to a new password for somebody who forgot theirs', () => {
    page(<LoginForm />);
    expect(screen.getByRole('link', { name: 'Forgot password?' }).getAttribute('href')).toBe('/forgot-password');
  });

  it('says one thing for a wrong email and for a wrong password', async () => {
    h.signIn.mockRejectedValue(new Error('Invalid login credentials'));
    page(<LoginForm />);
    login();
    expect((await screen.findByRole('alert')).textContent).toBe('The email or the password is not right.');
  });

  it('asks for a wait after too many wrong tries, and tries nothing meanwhile', async () => {
    for (let i = 0; i < 5; i += 1) noteLoginFailure();
    page(<LoginForm />);
    expect(screen.getByRole('alert').textContent).toMatch(/^Too many wrong tries\. Try again in \d+ seconds\.$/);
    const button = screen.getByRole('button', { name: 'Log in' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.submit(button.closest('form') as HTMLFormElement);
    expect(h.signIn).not.toHaveBeenCalled();
  });

  it('counts a wrong try, and forgets them after a right one', async () => {
    h.signIn.mockRejectedValue(new Error('Invalid login credentials'));
    page(<LoginForm />);
    login();
    await screen.findByRole('alert');
    expect(JSON.parse(localStorage.getItem('pm_login_guard') ?? '{}').fails).toBe(1);
    h.signIn.mockResolvedValue(undefined);
    login();
    await waitFor(() => expect(localStorage.getItem('pm_login_guard')).toBeNull());
  });
});

describe('asking for a new password', () => {
  it('sends the link and says the same whether or not there is an account', async () => {
    page(<ForgotPasswordForm />);
    type('Email', ' elena@northwind.example ');
    fireEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    await waitFor(() => expect(h.requestPasswordReset).toHaveBeenCalledWith('elena@northwind.example'));
    expect((await screen.findByRole('status')).textContent).toBe('If there is an account for elena@northwind.example, an email with a link is on its way. The link works for one hour.');
  });

  it('says the same when the server refuses, so nobody learns who has an account', async () => {
    h.requestPasswordReset.mockRejectedValue(new Error('User not found'));
    page(<ForgotPasswordForm />);
    type('Email', 'nobody@northwind.example');
    fireEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect((await screen.findByRole('status')).textContent).toContain('If there is an account for nobody@northwind.example');
  });
});

describe('setting a new password from the emailed link', () => {
  it('asks for the link when the page was opened without it', async () => {
    h.session = { user: { email: 'elena@northwind.example' } };
    page(<ResetPasswordForm />);
    expect(await screen.findByText(/Open the link in the email/)).toBeTruthy();
    expect(screen.queryByLabelText('New password')).toBeNull();
  });

  it('sets a password that meets the rules, and no other', async () => {
    sessionStorage.setItem('pm_password_recovery', 'open');
    h.session = { user: { email: 'elena@northwind.example' } };
    page(<ResetPasswordForm />);
    await screen.findByLabelText('New password');
    type('New password', 'elena12345!');
    type('Confirm password', 'elena12345!');
    fireEvent.click(screen.getByRole('button', { name: 'Save new password' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Choose a stronger password: without your name or your email address.');
    expect(h.setRecoveredPassword).not.toHaveBeenCalled();
    type('New password', GOOD);
    type('Confirm password', GOOD);
    fireEvent.click(screen.getByRole('button', { name: 'Save new password' }));
    await waitFor(() => expect(h.setRecoveredPassword).toHaveBeenCalledWith(GOOD));
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith('/dashboard', { replace: true }));
    expect(sessionStorage.getItem('pm_password_recovery')).toBeNull();
  });
});
