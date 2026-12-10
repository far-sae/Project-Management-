// Where the team's credits went, in Settings under the balance: how much was
// used in the chosen time, by area (with what each area is made of), by
// person, and the last lines. For the owner and admins; the database decides
// who that is, and this shows nothing to anybody else.
import React, { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { publicNote } from '@/lib/publicError';
import { fetchCreditUsage, usageByArea, type CreditUsage, type UsageLine } from '@/services/credits';
import { CREDIT_LABEL, type CreditAction } from '../../../api/_credits/shared/actions';

type Person = { userId: string; displayName?: string | null; email?: string | null };

const PERIODS = [7, 30, 90] as const;
const LINES_SHOWN = 10;

/** A number of credits as it is read: whole when it is whole, else one decimal. */
const credits = (n: number): string => (Math.round(n * 10) / 10).toLocaleString('en-GB', { maximumFractionDigits: 1 });
const labelOf = (action: string | null): string => (action && action in CREDIT_LABEL ? CREDIT_LABEL[action as CreditAction] : 'Other use');
const share = (part: number, of: number): string => (of > 0 ? `${Math.round((part / of) * 100)}%` : '–');

const lineWords = (line: UsageLine): string =>
  line.kind === 'grant' ? 'Top-up' : `${labelOf(line.action)}${line.times > 1 ? ` × ${line.times.toLocaleString('en-GB')}` : ''}`;
/** Plus for what was bought, a true minus for what was used: told by what the line is, never by its number. */
const lineAmount = (line: UsageLine): string => `${line.kind === 'grant' ? '+' : '\u2212'}${credits(line.credits)}`;

export const CreditsUsage: React.FC<{
  /** The people of the team, to put a name to each person's use. */
  people: Person[];
}> = ({ people }) => {
  const [days, setDays] = useState<number>(30);
  const [usage, setUsage] = useState<CreditUsage | null>(null);
  const [allLines, setAllLines] = useState(false);

  useEffect(() => {
    let alive = true;
    // When another time cannot be read, what is on screen stays (it says its own number of days).
    void fetchCreditUsage(days).then((next) => { if (alive && next) setUsage(next); });
    return () => { alive = false; };
  }, [days]);

  const areas = useMemo(() => (usage ? usageByArea(usage.byAction) : []), [usage]);
  const byPerson = useMemo(() => (usage ? [...usage.byPerson].sort((a, b) => b.credits - a.credits) : []), [usage]);
  const nameOf = (userId: string | null): string => {
    if (!userId) return 'Automatic (no person)';
    const person = people.find((p) => p.userId === userId);
    return person ? (person.displayName?.trim() || person.email?.trim() || 'A person of the team') : 'Somebody not in this team';
  };

  // Nothing while it is not known, for somebody who may not see it, and before credits exist.
  if (!usage) return null;
  const lines = allLines ? usage.recent : usage.recent.slice(0, LINES_SHOWN);
  const empty = usage.used <= 0 && usage.recent.length === 0;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="min-w-0 flex-1 basis-64">
          <CardTitle role="heading" aria-level={3}>Where your credits went</CardTitle>
          <CardDescription>What your team used, by area and by person. What was given back (an action that failed, an email that bounced) is not counted.</CardDescription>
        </div>
        <div className="shrink-0">
          <Label htmlFor="usage-days" className="sr-only">Time</Label>
          <select
            id="usage-days"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
            value={days}
            onChange={(e) => { setAllLines(false); setDays(Number(e.target.value) || 30); }}
          >
            {PERIODS.map((d) => <option key={d} value={d}>Last {d} days</option>)}
          </select>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <div>
          <p className="text-lg font-semibold tabular-nums text-foreground">{credits(usage.used)} credits used in the last {usage.days} days</p>
          {(usage.workspaceId || usage.workspaceIds) && (
            <p className="mt-1 text-sm text-muted-foreground">
              These are the credits used in the {(usage.workspaceIds?.length ?? 1) === 1 ? 'workspace' : 'workspaces'} you run. The owner sees the whole team and buys the credits.
            </p>
          )}
          {usage.owed > 0 && (
            <p className="mt-1 text-sm text-destructive tabular-nums">{credits(usage.owed)} of them were not paid for: the team was out of credits.</p>
          )}
          {usage.bought > 0 && <p className="text-sm text-muted-foreground tabular-nums">{credits(usage.bought)} credits bought</p>}
        </div>

        {empty ? (
          <p className="text-sm text-muted-foreground">Nothing was used in this time.</p>
        ) : (
          <>
            {areas.length > 0 && (
              <table aria-label="Use by area" className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th scope="col" className="py-2 font-medium">Area</th>
                    <th scope="col" className="py-2 text-right font-medium">Credits</th>
                    <th scope="col" className="w-16 py-2 text-right font-medium">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {areas.map((area) => (
                    <tr key={area.key} className="border-b border-border align-top last:border-0">
                      <td className="py-2 pr-3">
                        <span className="font-medium text-foreground">{area.label}</span>
                        <ul className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
                          {area.lines.map((line) => (
                            <li key={line.action} className="tabular-nums">{labelOf(line.action)}: {credits(line.credits)}</li>
                          ))}
                        </ul>
                      </td>
                      <td className="py-2 text-right font-medium tabular-nums text-foreground">{credits(area.credits)}</td>
                      <td className="py-2 text-right tabular-nums text-muted-foreground">{share(area.credits, usage.used)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {byPerson.length > 0 && (
              <table aria-label="Use by person" className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th scope="col" className="py-2 font-medium">Person</th>
                    <th scope="col" className="py-2 text-right font-medium">Credits</th>
                  </tr>
                </thead>
                <tbody>
                  {byPerson.map((p) => (
                    <tr key={p.userId ?? 'nobody'} className="border-b border-border last:border-0">
                      <td className="py-2 pr-3 text-foreground">{nameOf(p.userId)}</td>
                      <td className="py-2 text-right font-medium tabular-nums text-foreground">{credits(p.credits)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {usage.recent.length > 0 && (
              <div>
                <h4 className="text-xs font-medium text-muted-foreground">Last lines</h4>
                <ul aria-label="Last lines" className="mt-1 divide-y divide-border">
                  {lines.map((line, index) => {
                    const words = lineWords(line);
                    const note = line.kind === 'spend' && line.note ? publicNote(line.note, '') : '';
                    return (
                      <li key={`${line.at}-${index}`} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
                        <span className="min-w-0">
                          <span className="text-foreground">{words}</span>
                          {note && note !== words && <span className="text-muted-foreground"> · {note}</span>}
                          {line.kind === 'spend' && line.owed > 0 && (
                            <span className="text-destructive"> · {line.owed >= line.credits ? 'not paid for' : `${credits(line.owed)} not paid for`}</span>
                          )}
                          <span className="block text-xs text-muted-foreground">
                            {format(new Date(line.at), 'd MMM yyyy, HH:mm')}{line.userId ? ` · ${nameOf(line.userId)}` : ''}
                          </span>
                        </span>
                        <span className={`shrink-0 font-medium tabular-nums ${line.kind === 'grant' ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground'}`}>{lineAmount(line)}</span>
                      </li>
                    );
                  })}
                </ul>
                {!allLines && usage.recent.length > LINES_SHOWN && (
                  <button type="button" className="mt-2 text-sm text-primary underline-offset-2 hover:underline" onClick={() => setAllLines(true)}>
                    Show {usage.recent.length - LINES_SHOWN} more
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
};
