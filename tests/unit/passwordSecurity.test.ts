// What makes a password good enough for an account here, the check against
// passwords that were in a data leak, and the wait after too many wrong tries.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PASSWORD_MIN, checkPassword } from '@/lib/passwordRules';
import { passwordLeakCount, sha1Hex } from '@/lib/leakedPassword';
import { loginWaitSeconds, noteLoginFailure, noteLoginSuccess } from '@/lib/loginGuard';

describe('the rules for a password', () => {
  const met = (password: string, about = {}) => Object.fromEntries(checkPassword(password, about).rules.map((r) => [r.id, r.met]));

  it('asks for ten characters', () => {
    expect(PASSWORD_MIN).toBe(10);
    expect(met('Abc12345!').length).toBe(false);
    expect(met('Abc123456!').length).toBe(true);
  });

  it('asks for a number or a sign with the letters, but takes a long phrase as it is', () => {
    expect(met('harbourlight').mix).toBe(false);
    expect(met('harbourlight7').mix).toBe(true);
    expect(met('harbour-light').mix).toBe(true);
    expect(met('1234567890123').mix).toBe(false); // no letters
    expect(met('correct horse battery').mix).toBe(true); // 16 or more: a phrase
  });

  it('turns down the passwords everybody tries first', () => {
    for (const common of ['password123', 'Password1234', 'qwertyuiop1', '1234567890a', 'aaaaaaaaaaa1', 'letmein12345', 'iloveyou1234']) {
      expect(met(common).common, common).toBe(false);
    }
    expect(met('harbour-light-42').common).toBe(true);
  });

  it('turns down a password made of the name or the email address', () => {
    const about = { email: 'elena.rossi@northwind.example', name: 'Elena Rossi' };
    expect(met('elena.rossi2026!', about).personal).toBe(false);
    expect(met('Rossi-is-great-1', about).personal).toBe(false);
    expect(met('northwind-2026!', about).personal).toBe(false);
    expect(met('harbour-light-42', about).personal).toBe(true);
    // Very short names say nothing.
    expect(met('harbour-light-42', { name: 'Al Bo', email: 'al@x.example' }).personal).toBe(true);
  });

  it('is good only when every rule is met', () => {
    expect(checkPassword('harbour-light-42', { email: 'sam@northwind.example', name: 'Sam Carter' }).ok).toBe(true);
    expect(checkPassword('short1!').ok).toBe(false);
    expect(checkPassword('password123').ok).toBe(false);
    expect(checkPassword('').ok).toBe(false);
  });

  it('says how strong it is, in one word', () => {
    expect(checkPassword('').word).toBe('');
    expect(checkPassword('abc').word).toBe('Too weak');
    expect(checkPassword('harbourlight7').word).toMatch(/Fair|Good/);
    expect(checkPassword('harbour-Light-42-kestrel').word).toBe('Strong');
    const weak = checkPassword('abcdefghij');
    const strong = checkPassword('harbour-Light-42-kestrel');
    expect(strong.strength).toBeGreaterThan(weak.strength);
    expect(strong.strength).toBeLessThanOrEqual(4);
  });
});

describe('the check against leaked passwords', () => {
  // SHA-1 of "password" is 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8.
  const reply = (body: string) => vi.fn(async () => ({ ok: true, text: async () => body }));

  it('hashes with SHA-1, in capitals', async () => {
    expect(await sha1Hex('password')).toBe('5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8');
  });

  it('sends only the first five characters of the hash, never the password', async () => {
    const fetcher = reply('1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493\r\n0018A45C4D1DEF81644B54AB7F969B88D65:1');
    const count = await passwordLeakCount('password', fetcher as unknown as typeof fetch);
    expect(count).toBe(3861493);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url] = fetcher.mock.calls[0] as unknown as [string];
    expect(url).toBe('https://api.pwnedpasswords.com/range/5BAA6');
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain('password"');
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain('1E4C9B93F3F0682250B6CF8331B7EE68FD8');
  });

  it('says zero for a password that is not in the list (padding lines count for nothing)', async () => {
    const fetcher = reply('0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:0');
    expect(await passwordLeakCount('password', fetcher as unknown as typeof fetch)).toBe(0);
    expect(await passwordLeakCount('harbour-light-42', reply('ABC:1') as unknown as typeof fetch)).toBe(0);
  });

  it('says it does not know when the list cannot be asked, so nobody is locked out by it', async () => {
    const down = vi.fn(async () => { throw new Error('offline'); });
    expect(await passwordLeakCount('password', down as unknown as typeof fetch)).toBeNull();
    const refused = vi.fn(async () => ({ ok: false, text: async () => '' }));
    expect(await passwordLeakCount('password', refused as unknown as typeof fetch)).toBeNull();
  });
});

describe('the wait after wrong passwords', () => {
  const T0 = 1_800_000_000_000;
  beforeEach(() => localStorage.clear());

  it('lets four wrong tries pass, and asks for a wait from the fifth', () => {
    for (let i = 0; i < 4; i += 1) noteLoginFailure(T0 + i * 1000);
    expect(loginWaitSeconds(T0 + 4000)).toBe(0);
    noteLoginFailure(T0 + 4000);
    expect(loginWaitSeconds(T0 + 4000)).toBe(30);
    expect(loginWaitSeconds(T0 + 14_000)).toBe(20);
    expect(loginWaitSeconds(T0 + 34_000)).toBe(0);
  });

  it('asks for a longer wait each time, up to five minutes', () => {
    for (let i = 0; i < 5; i += 1) noteLoginFailure(T0);
    noteLoginFailure(T0 + 31_000);
    expect(loginWaitSeconds(T0 + 31_000)).toBe(60);
    noteLoginFailure(T0 + 100_000);
    expect(loginWaitSeconds(T0 + 100_000)).toBe(120);
    for (let i = 0; i < 6; i += 1) noteLoginFailure(T0 + 400_000 + i);
    expect(loginWaitSeconds(T0 + 400_010)).toBeLessThanOrEqual(300);
    expect(loginWaitSeconds(T0 + 400_010)).toBeGreaterThan(120);
  });

  it('forgets the wrong tries after a right one, and after a quiet quarter of an hour', () => {
    for (let i = 0; i < 5; i += 1) noteLoginFailure(T0);
    noteLoginSuccess();
    expect(loginWaitSeconds(T0)).toBe(0);
    for (let i = 0; i < 4; i += 1) noteLoginFailure(T0);
    noteLoginFailure(T0 + 16 * 60_000);
    // The four old ones are forgotten: this is the first of a new count.
    expect(loginWaitSeconds(T0 + 16 * 60_000)).toBe(0);
  });
});
