// Passkeys: logging in with a fingerprint, a face or a screen lock in place
// of a password, and keeping the list of them in Settings. The sign-in server
// and the browser's own passkey window are pretend ones here.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  auth: {
    signInWithPasskey: vi.fn(), registerPasskey: vi.fn(),
    passkey: { list: vi.fn(), update: vi.fn(), delete: vi.fn() },
  },
  internals: { visible: false },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/services/supabase/config', () => ({ supabase: { auth: h.auth } }));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals.visible }));

import {
  PASSKEY_FAILED, PASSKEY_OFF, addPasskey, forgetPasskeysOn, listPasskeys, passkeysOn, passkeysPossible, removePasskey, renamePasskey, signInWithPasskey,
} from '@/services/supabase/passkeys';
import { PasskeysCard } from '@/components/settings/PasskeysCard';

const serverSays = (settings: unknown, ok = true) => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => settings })));
};
const cancelled = () => Object.assign(new Error('The operation either timed out or was not allowed.'), { name: 'NotAllowedError' });
const LIST = [
  { id: 'pk-1', friendly_name: 'iCloud Keychain', created_at: '2026-12-01T09:00:00Z', last_used_at: '2026-12-09T08:00:00Z' },
  { id: 'pk-2', created_at: '2026-12-05T09:00:00Z' },
];

beforeEach(() => {
  for (const f of [h.auth.signInWithPasskey, h.auth.registerPasskey, h.auth.passkey.list, h.auth.passkey.update, h.auth.passkey.delete, h.toast.success, h.toast.error]) f.mockReset();
  h.internals.visible = false;
  forgetPasskeysOn();
  vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
  serverSays({ passkey_enabled: true });
  h.auth.passkey.list.mockResolvedValue({ data: LIST, error: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('whether passkeys can be used here', () => {
  it('needs a browser that knows passkeys', () => {
    expect(passkeysPossible()).toBe(true);
    vi.stubGlobal('PublicKeyCredential', undefined);
    expect(passkeysPossible()).toBe(false);
  });

  it('asks the sign-in server once whether they are switched on, whatever it calls the setting', async () => {
    expect(await passkeysOn()).toBe(true);
    expect(await passkeysOn()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    forgetPasskeysOn();
    serverSays({ passkeys_enabled: false });
    expect(await passkeysOn()).toBe(false);
  });

  it('is off when the server cannot be asked or the browser cannot do it', async () => {
    serverSays({}, false);
    expect(await passkeysOn()).toBe(false);
    forgetPasskeysOn();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await passkeysOn()).toBe(false);
    forgetPasskeysOn();
    serverSays({ passkey_enabled: true });
    vi.stubGlobal('PublicKeyCredential', undefined);
    expect(await passkeysOn()).toBe(false);
  });
});

describe('logging in with a passkey', () => {
  it('logs the person in', async () => {
    h.auth.signInWithPasskey.mockResolvedValue({ data: { session: { access_token: 't' }, user: { id: 'u1' } }, error: null });
    expect(await signInWithPasskey()).toBe('in');
  });

  it('is simply stopped when the person closes the passkey window', async () => {
    h.auth.signInWithPasskey.mockResolvedValue({ data: null, error: cancelled() });
    expect(await signInWithPasskey()).toBe('cancelled');
    h.auth.signInWithPasskey.mockResolvedValue({ data: null, error: Object.assign(new Error('aborted'), { code: 'ERROR_CEREMONY_ABORTED' }) });
    expect(await signInWithPasskey()).toBe('cancelled');
  });

  it('says in plain words that it did not work, never what the server said', async () => {
    h.auth.signInWithPasskey.mockResolvedValue({ data: null, error: Object.assign(new Error('webauthn_verification_failed: signature mismatch'), { code: 'webauthn_verification_failed' }) });
    await expect(signInWithPasskey()).rejects.toThrow(PASSKEY_FAILED);
    h.auth.signInWithPasskey.mockResolvedValue({ data: null, error: Object.assign(new Error('Passkeys are disabled'), { code: 'passkey_disabled' }) });
    await expect(signInWithPasskey()).rejects.toThrow(PASSKEY_OFF);
    h.auth.signInWithPasskey.mockResolvedValue({ data: { session: null, user: null }, error: null });
    await expect(signInWithPasskey()).rejects.toThrow(PASSKEY_FAILED);
  });
});

describe('the list of passkeys', () => {
  it('is read with a name for each, also one the device gave no name', async () => {
    expect(await listPasskeys()).toEqual([
      { id: 'pk-1', name: 'iCloud Keychain', createdAt: '2026-12-01T09:00:00Z', lastUsedAt: '2026-12-09T08:00:00Z' },
      { id: 'pk-2', name: 'Passkey', createdAt: '2026-12-05T09:00:00Z', lastUsedAt: null },
    ]);
  });

  it('adds one, renames one and removes one', async () => {
    h.auth.registerPasskey.mockResolvedValue({ data: { id: 'pk-3', friendly_name: '1Password', created_at: '2026-12-10T09:00:00Z' }, error: null });
    expect(await addPasskey()).toMatchObject({ id: 'pk-3', name: '1Password' });
    h.auth.registerPasskey.mockResolvedValue({ data: null, error: cancelled() });
    expect(await addPasskey()).toBeNull();

    h.auth.passkey.update.mockResolvedValue({ data: {}, error: null });
    await renamePasskey('pk-1', '  Work laptop  ');
    expect(h.auth.passkey.update).toHaveBeenCalledWith({ passkeyId: 'pk-1', friendlyName: 'Work laptop' });
    await expect(renamePasskey('pk-1', '   ')).rejects.toThrow('Give the passkey a name.');

    h.auth.passkey.delete.mockResolvedValue({ data: null, error: null });
    await removePasskey('pk-2');
    expect(h.auth.passkey.delete).toHaveBeenCalledWith({ passkeyId: 'pk-2' });
  });
});

describe('passkeys in Settings', () => {
  it('shows the passkeys with when they were added and last used', async () => {
    render(<PasskeysCard />);
    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('iCloud Keychain');
    expect(rows[0].textContent).toContain('Added 1 Dec 2026');
    expect(rows[0].textContent).toContain('Last used 9 Dec 2026');
    expect(rows[1].textContent).toContain('Passkey');
    expect(rows[1].textContent).toContain('Not used yet');
  });

  it('adds a passkey and shows it', async () => {
    h.auth.registerPasskey.mockResolvedValue({ data: { id: 'pk-3', friendly_name: '1Password', created_at: '2026-12-10T09:00:00Z' }, error: null });
    render(<PasskeysCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a passkey' }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Passkey added.'));
    expect(h.auth.passkey.list).toHaveBeenCalledTimes(2);
  });

  it('removes a passkey only after a second press', async () => {
    h.auth.passkey.delete.mockResolvedValue({ data: null, error: null });
    render(<PasskeysCard />);
    const row = (await screen.findAllByRole('listitem'))[0];
    fireEvent.click(within(row).getByRole('button', { name: 'Remove iCloud Keychain' }));
    expect(h.auth.passkey.delete).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(h.auth.passkey.delete).toHaveBeenCalledWith({ passkeyId: 'pk-1' }));
  });

  it('is not shown at all while passkeys are switched off, except as a hint for the people who run the site', async () => {
    serverSays({ passkey_enabled: false });
    const first = render(<PasskeysCard />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(first.container.textContent).toBe('');
    cleanup();
    forgetPasskeysOn();
    h.internals.visible = true;
    render(<PasskeysCard />);
    expect(await screen.findByText(/Authentication, Passkeys/)).toBeTruthy();
  });

  it('never shows a raw error', async () => {
    h.auth.passkey.list.mockResolvedValue({ data: null, error: new Error('relation "auth.webauthn_credentials" does not exist') });
    render(<PasskeysCard />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Your passkeys could not be loaded. Please try again.');
  });
});
