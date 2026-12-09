// @vitest-environment node
// The owner's rule: nobody is ever clocked out for them. Not by a timer, not
// when the tab closes, not when they sign out, not when the session runs out.
// Only the person's own press on "Clock out" (or a fix by the owner) ends a shift.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

const sourceFiles = (dir: string): string[] =>
  readdirSync(resolve(root, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(resolve(root, path)).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path.replace(/\\/g, '/')] : [];
  });

describe('the clock never stops by itself', () => {
  it('signing out (or the session running out) does not clock anybody out', () => {
    const auth = read('src/context/AuthContext.tsx');
    expect(auth).not.toMatch(/services\/supabase\/timeEntries/);
    expect(auth).not.toMatch(/clockOut/);
  });

  it('only the clock hooks end a shift, when the person presses Clock out', () => {
    const callers = sourceFiles('src').filter((file) => {
      const imports = [...read(file).matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]@\/services\/supabase\/timeEntries['"]/g)];
      return imports.some((m) => /\bclockOut\b/.test(m[1]));
    });
    expect(callers.sort()).toEqual(['src/hooks/useOwnClock.ts', 'src/hooks/useTimeTracking.ts']);
  });

  it('a shift that was left open is ended only by the person sending "when I stopped, and why"', () => {
    // The one other way a shift gets an end from the app: the person's own request (265), sent from one hook.
    const callers = sourceFiles('src').filter((file) => {
      const imports = [...read(file).matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]@\/services\/supabase\/clockOutRequests['"]/g)];
      return imports.some((m) => /\bsendClockOutRequest\b/.test(m[1]));
    });
    expect(callers).toEqual(['src/hooks/useForgottenClockOut.ts']);
    // And that hook sends only when it is called: no timer, no effect that sends by itself.
    const hook = read('src/hooks/useForgottenClockOut.ts');
    expect(hook).not.toMatch(/setTimeout|setInterval/);
    expect(hook.match(/sendClockOutRequest\(/g)).toHaveLength(1);
  });
});
