// Two-factor: an authenticator app is added in Settings, and from then on the
// app asks for its code after the password, before anything is shown.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => {
  const mfa = {
    listFactors: vi.fn(),
    enroll: vi.fn(),
    challengeAndVerify: vi.fn(),
    unenroll: vi.fn(),
    getAuthenticatorAssuranceLevel: vi.fn(),
  };
  return {
    mfa,
    refreshSession: vi.fn(async () => ({ data: {}, error: null })),
    signOut: vi.fn(async () => undefined),
    audit: vi.fn(async () => undefined),
    toast: { success: vi.fn(), error: vi.fn() },
  };
});

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/supabase/config', () => ({
  supabase: {
    auth: {
      mfa: h.mfa,
      refreshSession: h.refreshSession,
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  },
}));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'u-1', email: 'elena@northwind.example', displayName: 'Elena Rossi' }, signOut: h.signOut }),
}));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ organization: { organizationId: 'org-1' } }) }));
vi.mock('@/context/ThemeContext', () => ({ useOptionalTheme: () => null }));
vi.mock('@/services/supabase/auditLog', () => ({ recordAuditEvent: h.audit }));

import {
  answerCode, codeNeeded, confirmAuthenticator, forgetCodeAnswer, listAuthenticators, removeAuthenticator, startAuthenticator,
} from '@/services/supabase/twoFactor';
import { TwoFactorGate } from '@/components/auth/TwoFactorGate';
import { MfaSettingsTab } from '@/components/settings/MfaSettingsTab';

const factor = (over: Record<string, unknown> = {}) => ({
  id: 'f-1', factor_type: 'totp', status: 'verified', friendly_name: 'Authenticator app', created_at: '2026-12-01T10:00:00.000Z', ...over,
});
const factors = (...all: Array<Record<string, unknown>>) => ({ data: { all, totp: all.filter((f) => f.factor_type === 'totp' && f.status === 'verified') }, error: null });
const level = (currentLevel: string, nextLevel: string) => ({ data: { currentLevel, nextLevel }, error: null });

beforeEach(() => {
  for (const fn of Object.values(h.mfa)) fn.mockReset();
  for (const fn of [h.refreshSession, h.signOut, h.audit, h.toast.success, h.toast.error]) fn.mockClear();
  h.mfa.listFactors.mockResolvedValue(factors());
  h.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue(level('aal1', 'aal1'));
  h.mfa.unenroll.mockResolvedValue({ data: {}, error: null });
  h.mfa.challengeAndVerify.mockResolvedValue({ data: {}, error: null });
  h.mfa.enroll.mockResolvedValue({ data: { id: 'f-new', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/TaskCalendar' } }, error: null });
  forgetCodeAnswer();
});
afterEach(cleanup);

describe('the authenticator apps of an account', () => {
  it('lists the ones that were confirmed, not one that was started and left', async () => {
    h.mfa.listFactors.mockResolvedValue(factors(factor(), factor({ id: 'f-2', status: 'unverified' })));
    expect(await listAuthenticators()).toEqual([{ id: 'f-1', name: 'Authenticator app', addedAt: new Date('2026-12-01T10:00:00.000Z') }]);
  });

  it('starts a new one after clearing away one that was started and left', async () => {
    h.mfa.listFactors.mockResolvedValue(factors(factor(), factor({ id: 'f-old', status: 'unverified' })));
    const started = await startAuthenticator('My phone');
    expect(h.mfa.unenroll).toHaveBeenCalledWith({ factorId: 'f-old' });
    expect(h.mfa.unenroll).toHaveBeenCalledTimes(1);
    expect(h.mfa.enroll).toHaveBeenCalledWith({ factorType: 'totp', friendlyName: 'My phone', issuer: 'TaskCalendar' });
    expect(started).toEqual({ factorId: 'f-new', qrCode: 'data:image/svg+xml;utf-8,<svg/>', secret: 'JBSWY3DPEHPK3PXP' });
  });

  it('is confirmed with a code from the app, digits only', async () => {
    await confirmAuthenticator('f-new', ' 123 456 ');
    expect(h.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f-new', code: '123456' });
  });

  it('says in plain words when the code is not right', async () => {
    h.mfa.challengeAndVerify.mockResolvedValue({ data: null, error: new Error('Invalid TOTP code entered') });
    await expect(confirmAuthenticator('f-new', '000000')).rejects.toThrow('That code is not right. Type the 6 digits your app shows now.');
    await expect(confirmAuthenticator('f-new', '12')).rejects.toThrow('Type the 6 digits your app shows.');
  });

  it('is removed, and the session is made new so the change counts at once', async () => {
    await removeAuthenticator('f-1');
    expect(h.mfa.unenroll).toHaveBeenCalledWith({ factorId: 'f-1' });
    expect(h.refreshSession).toHaveBeenCalled();
  });
});

describe('whether a code is asked for', () => {
  it('is asked for when the account has an authenticator and this log-in has not given its code yet', async () => {
    h.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue(level('aal1', 'aal2'));
    expect(await codeNeeded()).toBe(true);
  });

  it('is not asked for without an authenticator, or once the code was given', async () => {
    h.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue(level('aal1', 'aal1'));
    expect(await codeNeeded()).toBe(false);
    h.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue(level('aal2', 'aal2'));
    expect(await codeNeeded()).toBe(false);
  });

  it('answers with the confirmed authenticator', async () => {
    h.mfa.listFactors.mockResolvedValue(factors(factor({ id: 'f-9' })));
    await answerCode('654321');
    expect(h.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f-9', code: '654321' });
  });
});

describe('the code step after the password', () => {
  const page = () => render(<MemoryRouter><TwoFactorGate userId="u-1"><p>The dashboard</p></TwoFactorGate></MemoryRouter>);

  it('shows the app straight away to an account without two-factor', async () => {
    page();
    expect(await screen.findByText('The dashboard')).toBeTruthy();
    expect(screen.queryByLabelText('6-digit code')).toBeNull();
  });

  it('asks for the code first, and shows nothing of the app until it is right', async () => {
    h.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue(level('aal1', 'aal2'));
    h.mfa.listFactors.mockResolvedValue(factors(factor()));
    page();
    const box = await screen.findByLabelText('6-digit code');
    expect(screen.queryByText('The dashboard')).toBeNull();

    h.mfa.challengeAndVerify.mockResolvedValueOnce({ data: null, error: new Error('Invalid TOTP code entered') });
    fireEvent.change(box, { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That code is not right. Type the 6 digits your app shows now.');
    expect(screen.queryByText('The dashboard')).toBeNull();

    fireEvent.change(box, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('The dashboard')).toBeTruthy();
  });

  it('lets somebody who cannot give the code log out', async () => {
    h.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue(level('aal1', 'aal2'));
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Log out' }));
    expect(h.signOut).toHaveBeenCalled();
  });
});

describe('two-factor in Settings', () => {
  it('is set up with the QR code and a code from the app, and then listed', async () => {
    render(<MfaSettingsTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up two-factor' }));
    expect((await screen.findByRole('img', { name: 'QR code for your authenticator app' })).getAttribute('src')).toContain('data:image/svg+xml');
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy();

    h.mfa.listFactors.mockResolvedValue(factors(factor({ id: 'f-new' })));
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on two-factor' }));
    await waitFor(() => expect(h.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f-new', code: '123456' }));
    const list = await screen.findByRole('list', { name: 'Your authenticator apps' });
    expect(within(list).getByText('Authenticator app')).toBeTruthy();
    expect(h.audit).toHaveBeenCalledWith('org-1', expect.anything(), expect.objectContaining({ action: 'mfa_enabled' }));
    expect(screen.getByText('Two-factor is on')).toBeTruthy();
  });

  it('is removed only after it is confirmed', async () => {
    h.mfa.listFactors.mockResolvedValue(factors(factor()));
    render(<MfaSettingsTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Authenticator app' }));
    expect(h.mfa.unenroll).not.toHaveBeenCalled();
    h.mfa.listFactors.mockResolvedValue(factors());
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove it' }));
    await waitFor(() => expect(h.mfa.unenroll).toHaveBeenCalledWith({ factorId: 'f-1' }));
    expect(await screen.findByRole('button', { name: 'Set up two-factor' })).toBeTruthy();
    expect(h.audit).toHaveBeenCalledWith('org-1', expect.anything(), expect.objectContaining({ action: 'mfa_disabled' }));
  });
});
