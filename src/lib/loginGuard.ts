/**
 * The wait after too many wrong passwords in this browser: four tries pass,
 * the fifth asks for half a minute, and each one after that for twice as long,
 * up to five minutes. A right password, or a quiet quarter of an hour, starts
 * the count again.
 *
 * This slows down somebody guessing at this screen. The login server has its
 * own limits for everybody else; this is on top of them, not in place of them.
 */

const KEY = 'pm_login_guard';
const FREE_TRIES = 4;
const FIRST_WAIT_S = 30;
const LONGEST_WAIT_S = 300;
const FORGET_AFTER_MS = 15 * 60_000;

interface Guard { fails: number; last: number; until: number }

function read(): Guard {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Guard> | null;
    if (saved && typeof saved.fails === 'number' && typeof saved.last === 'number' && typeof saved.until === 'number') return saved as Guard;
  } catch {
    // Nothing kept, or it cannot be read: no wait.
  }
  return { fails: 0, last: 0, until: 0 };
}

function write(guard: Guard): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(guard));
  } catch {
    // Private mode: the wait is not kept across a reload.
  }
}

/** How many seconds to wait before the next try; 0 when a try may be made now. */
export function loginWaitSeconds(now: number = Date.now()): number {
  const guard = read();
  return guard.until > now ? Math.ceil((guard.until - now) / 1000) : 0;
}

export function noteLoginFailure(now: number = Date.now()): void {
  const guard = read();
  const fails = now - guard.last > FORGET_AFTER_MS ? 1 : guard.fails + 1;
  const over = fails - FREE_TRIES;
  const wait = over > 0 ? Math.min(LONGEST_WAIT_S, FIRST_WAIT_S * 2 ** (over - 1)) : 0;
  write({ fails, last: now, until: wait ? now + wait * 1000 : 0 });
}

export function noteLoginSuccess(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
