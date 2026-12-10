// @vitest-environment node
// The website's settings are read one by one, by name: import.meta.env.VITE_X.
// When the code touches import.meta.env as a whole (import.meta.env as …,
// import.meta.env?.X, import.meta.env[x]), the build writes EVERY VITE_ value
// into the public files. That is how secret keys set in Vercel with a VITE_ name
// were readable by anyone (found on 2026-12-10).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', '..', 'src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
  });
}

describe('the website reads its settings one at a time', () => {
  it('never touches import.meta.env as a whole', () => {
    const whole: string[] = [];
    for (const file of files(SRC)) {
      readFileSync(file, 'utf8').split('\n').forEach((line, n) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        // Allowed: import.meta.env.NAME. Anything else after import.meta.env takes the whole object.
        const bad = line.match(/import\.meta\.env(?!\.[A-Za-z_][A-Za-z0-9_]*)/g);
        if (bad) whole.push(`${relative(SRC, file)}:${n + 1}: ${line.trim().slice(0, 100)}`);
      });
    }
    expect(whole).toEqual([]);
  });
});
