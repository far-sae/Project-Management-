// @vitest-environment node
// The look of the AI page: a modern chat. Its parts are told apart by soft
// surfaces, never by ruled lines; what moves, moves gently and not at all for
// somebody who asked for less motion.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const PARTS = ['src/pages/AiPage.tsx', 'src/components/aiChat/ChatList.tsx', 'src/components/aiChat/AgentCard.tsx', 'src/components/aiChat/AgentPanel.tsx', 'src/components/aiChat/PlanList.tsx', 'src/components/aiChat/AgentPicker.tsx'];

describe('the look of the AI page', () => {
  it('has no ruled lines between its parts or around its cards', () => {
    for (const part of PARTS) {
      // "border-b-0" switches the line under the page header off; "border-0" takes the box's own line away.
      const lines = read(part).match(/\bborder(?:-[trblxy])?(?:-border|-input|-destructive\/\d+|-primary)?(?=[\s'"`])/g) ?? [];
      expect(lines, part).toEqual([]);
    }
    expect(read('src/pages/AiPage.tsx')).toContain('border-b-0');
  });

  it('moves gently: what comes in rises a little and fades, and stays still for reduced motion', () => {
    const css = read('src/index.css');
    expect(css).toMatch(/@keyframes ai-rise/);
    expect(css).toMatch(/\.ai-rise\s*\{[^}]*cubic-bezier\(0\.23, 1, 0\.32, 1\)/);
    expect(css).toMatch(/@keyframes ai-sheen/);
    // Less motion: a plain fade, and the working line stands still.
    const reduced = css.slice(css.indexOf('/* AI page: less motion */'));
    expect(reduced).toMatch(/prefers-reduced-motion: reduce/);
    expect(reduced).toMatch(/\.ai-rise\s*\{[^}]*ai-fade/);
    expect(reduced).toMatch(/\.ai-sheen\s*\{[^}]*animation: none/);
    for (const part of PARTS) expect(read(part), part).not.toMatch(/transition-all/);
  });

  it('never animates from nothing, and answers a press at once', () => {
    const css = read('src/index.css');
    const rise = css.slice(css.indexOf('@keyframes ai-rise'), css.indexOf('@keyframes ai-rise') + 200);
    expect(rise).not.toMatch(/scale\(0\)/);
    expect(read('src/pages/AiPage.tsx')).toMatch(/active:scale-\[0\.9[5-8]\]/);
  });
});
