/**
 * Which version of an A/B test wins, in plain words.
 *
 * The rule, in the order it is applied:
 *
 *   1. Nothing is said while either version has fewer than 30 delivered
 *      emails (AB_MIN_DELIVERED). Under that, one reply more or less moves
 *      the percentage by several points.
 *   2. The versions are compared on one measure at a time, the one that
 *      matters most first: Interested replies (only when replies have
 *      labels), then replies, then opens. Each is counted out of the emails
 *      that arrived.
 *   3. A measure is used only when each version would expect at least 5 of
 *      it (AB_MIN_EXPECTED): its delivered emails times the rate of both
 *      versions together. This is the usual condition for comparing two
 *      percentages; with fewer, a difference is mostly luck.
 *   4. A version wins on a measure when the difference is bigger than chance
 *      would give about 9 times in 10 (a two-proportion z-test, z at least
 *      1.645). The first measure that names a winner decides.
 *   5. Otherwise: "no clear winner yet" when at least one measure could be
 *      compared, "too few to say yet" when none could.
 *
 * It only says what the numbers show. A person picks the winner.
 *
 * Pure: no database, no network.
 */

/** What one version did. `interested` is null when no reply of the test has a label. */
export interface VersionResult {
  delivered: number;
  opened: number;
  replied: number;
  interested: number | null;
}

export type AbMeasure = 'interested' | 'replied' | 'opened';

export type AbVerdict =
  | { kind: 'too_few'; sentence: string }
  | { kind: 'level'; sentence: string }
  | { kind: 'winner'; winner: 'a' | 'b'; by: AbMeasure; sentence: string };

export const AB_MIN_DELIVERED = 30;
export const AB_MIN_EXPECTED = 5;
/** About 9 in 10 sure that the difference is not chance. */
export const AB_Z = 1.645;

const whole = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/** "15%", and "4.5%" under ten, where a whole number would hide the difference. */
function share(count: number, of: number): string {
  if (of <= 0) return '0%';
  const p = (count / of) * 100;
  return p > 0 && p < 10 && !Number.isInteger(p) ? `${p.toFixed(1)}%` : `${Math.round(p)}%`;
}

const DID: Record<AbMeasure, string> = { interested: 'answered with interest', replied: 'replied', opened: 'opened' };

type Compared = { usable: false } | { usable: true; winner: 'a' | 'b' | null };

function compare(a: number, na: number, b: number, nb: number): Compared {
  const pooled = (a + b) / (na + nb);
  // Each version must expect enough of it, and enough without it (a measure nearly everybody has says nothing either).
  if (Math.min(na, nb) * pooled < AB_MIN_EXPECTED || Math.min(na, nb) * (1 - pooled) < AB_MIN_EXPECTED) return { usable: false };
  const spread = Math.sqrt(pooled * (1 - pooled) * (1 / na + 1 / nb));
  const z = spread > 0 ? (b / nb - a / na) / spread : 0;
  return { usable: true, winner: z >= AB_Z ? 'b' : z <= -AB_Z ? 'a' : null };
}

export function abVerdict(a: VersionResult, b: VersionResult): AbVerdict {
  const na = whole(a.delivered);
  const nb = whole(b.delivered);
  if (na < AB_MIN_DELIVERED || nb < AB_MIN_DELIVERED) {
    return { kind: 'too_few', sentence: `Too few emails to say yet. Each version needs at least ${AB_MIN_DELIVERED} delivered emails: A has ${na}, B has ${nb}.` };
  }

  const count = (v: VersionResult, m: AbMeasure): number => Math.min(whole(m === 'interested' ? (v.interested ?? 0) : v[m]), whole(v.delivered));
  const measures: AbMeasure[] = a.interested !== null && b.interested !== null ? ['interested', 'replied', 'opened'] : ['replied', 'opened'];
  const usable: AbMeasure[] = [];
  for (const m of measures) {
    const ca = count(a, m);
    const cb = count(b, m);
    const result = compare(ca, na, cb, nb);
    if (!result.usable) continue;
    usable.push(m);
    if (!result.winner) continue;
    const [win, lose] = result.winner === 'b' ? [{ name: 'B', c: cb, n: nb }, { name: 'A', c: ca, n: na }] : [{ name: 'A', c: ca, n: na }, { name: 'B', c: cb, n: nb }];
    // Opens alone are a weaker sign: say that replies could not be compared.
    const onOpens = m === 'opened' && !usable.includes('replied');
    return {
      kind: 'winner', winner: result.winner, by: m,
      sentence:
        `Version ${win.name} is winning${onOpens ? ' on opens' : ''}: ${share(win.c, win.n)} ${DID[m]} (${win.c} of ${win.n}), `
        + `against ${share(lose.c, lose.n)} for version ${lose.name} (${lose.c} of ${lose.n}).`
        + (onOpens ? ' There are too few replies to compare yet.' : ''),
    };
  }

  if (usable.length === 0) {
    return { kind: 'too_few', sentence: `Too few opens and replies to say yet. Both versions have gone to at least ${AB_MIN_DELIVERED} people, but there is not enough to compare.` };
  }
  const NAME: Record<AbMeasure, string> = { interested: 'Interested', replied: 'Replied', opened: 'Opened' };
  const shown = measures.filter((m) => m !== 'interested' || usable.includes('interested'));
  return {
    kind: 'level',
    sentence: `No clear winner yet: the two versions are too close to tell apart. ${shown.map((m) => `${NAME[m]}: A ${share(count(a, m), na)}, B ${share(count(b, m), nb)}.`).join(' ')}`,
  };
}

/** Who gets which version, in words. Nothing set (or 50) is half and half. */
export function shareWords(shareB: number | null | undefined): string {
  if (shareB === null || shareB === undefined || shareB === 50) return 'Half the people get version A, half get version B.';
  return `${100 - shareB} in 100 people get version A, ${shareB} in 100 get version B.`;
}

/** The shares a person can choose for version B. */
export const AB_SHARES = [10, 20, 30, 50] as const;
/** What "Let AI write version B" starts with: most people still get the person's own words. */
export const AI_VERSION_B_SHARE = 10;
