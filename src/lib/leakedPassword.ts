/**
 * Has this password been in a data leak? Asked of the Pwned Passwords list in
 * the way that keeps the password private: only the first five characters of
 * its SHA-1 hash leave the browser, the list answers with every hash that
 * starts so, and the comparison is made here. Neither the password nor its
 * whole hash is ever sent.
 *
 * The answer is how often it was seen (0: never), or null when the list could
 * not be asked. Not knowing never stops anybody from signing up.
 */

const RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const WAIT_MS = 4000;

export async function sha1Hex(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export async function passwordLeakCount(password: string, fetcher: typeof fetch = fetch): Promise<number | null> {
  if (!password) return 0;
  const stop = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = stop ? setTimeout(() => stop.abort(), WAIT_MS) : null;
  try {
    const hash = await sha1Hex(password);
    const start = hash.slice(0, 5);
    const rest = hash.slice(5);
    // "Add-Padding" makes every answer the same size, so its size says nothing about the password.
    const answer = await fetcher(`${RANGE_URL}${start}`, { headers: { 'Add-Padding': 'true' }, ...(stop ? { signal: stop.signal } : {}) });
    if (!answer.ok) return null;
    for (const line of (await answer.text()).split(/\r?\n/)) {
      const [suffix, count] = line.trim().split(':');
      if (suffix === rest) return Number.parseInt(count ?? '0', 10) || 0;
    }
    return 0;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const LEAKED_PASSWORD_MESSAGE = 'This password has been in a data leak, so it is not safe to use. Please choose another one.';
