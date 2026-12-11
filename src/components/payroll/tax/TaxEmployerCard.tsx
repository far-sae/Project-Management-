// The tax set-up of one employer in one country: its legal numbers (each with
// a format check and where to find it), the list "What the law needs from
// you", and the filing status. Saved numbers show masked, with a "Show" press.
//
// Motion (see the animate skill): this is a money and legal screen that is
// opened now and then. The fields and the list of a country that was just
// chosen come in one after another (AiReveal: ai-rise-sm, 240ms, a strong
// ease-out) so the form does not jump in; a tick lands with ai-pop (160ms);
// "Saved" appears quietly next to the button. Nothing moves while typing,
// and a card that was already saved does not animate when the page opens.
// For somebody who asked for less motion the classes only fade (index.css).
import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, Eye, EyeOff, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { AiReveal } from '@/components/common/AiMotion';
import { OnlyYouMark } from '@/components/common/SetupHint';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import { countryName } from '@/lib/countries';
import { filingStatusLine, recommendedPartner } from '@/lib/payrollFiling';
import {
  US_STATES, US_STATE_WHERE, checkStateRow, checkTaxNumbers, checklistOf, fieldsOf, maskNumber, taxNumberProblem, type TaxCountry, type UsStateRow,
} from '@/lib/payrollTaxNumbers';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { removeTaxEmployer, saveTaxChecklist, saveTaxEmployer, type StepTick, type TaxEmployer } from '@/services/supabase/payrollTax';

interface Props {
  organizationId: string;
  workspaceId: string;
  country: TaxCountry;
  /** The saved set-up, or null for a country that was just chosen and is not saved yet. */
  employer: TaxEmployer | null;
  /** The name of the person using the app, for the "last changed by" line. */
  byName: string | null;
  /** Today in the company's time zone, "2026-12-11": the day a new tick gets. */
  today: string;
  onSaved: (employer: TaxEmployer) => void;
  onRemoved: (country: TaxCountry) => void;
}

const dayText = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const emptyState = (): UsStateRow => ({ state: '', taxId: '', unemploymentId: '' });

/** The children one after another when `on`, else as they are. Kept outside the card so typing never mounts a field again. */
const Staggered: React.FC<{ on: boolean; children: React.ReactNode }> = ({ on, children }) => (on ? <AiReveal>{children}</AiReveal> : <>{children}</>);

export const TaxEmployerCard: React.FC<Props> = ({ organizationId, workspaceId, country, employer, byName, today, onSaved, onRemoved }) => {
  const id = useId();
  const name = countryName(country);
  const fields = fieldsOf(country);
  const steps = checklistOf(country);
  const internals = useInternalsVisible();
  const partner = recommendedPartner(country);

  // A country that was just chosen opens ready to type in, and its fields come in one after another.
  const [fresh] = useState(employer === null);
  const [editing, setEditing] = useState(employer === null);
  const [values, setValues] = useState<Record<string, string>>(employer?.numbers ?? {});
  const [states, setStates] = useState<UsStateRow[]>(employer?.states ?? []);
  const [ticks, setTicks] = useState<Record<string, StepTick>>(employer?.checklist ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stateErrors, setStateErrors] = useState<Array<Partial<Record<keyof UsStateRow, string>>>>([]);
  const [shown, setShown] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNow, setSavedNow] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (savedTimer.current) clearTimeout(savedTimer.current); }, []);

  /** "Saved", next to the button, for a few seconds. */
  const confirmSaved = () => {
    setSavedNow(true);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSavedNow(false), 2600);
  };

  const startEdit = () => {
    setValues(employer?.numbers ?? {});
    setStates(employer?.states ?? []);
    setErrors({});
    setStateErrors([]);
    setEditing(true);
  };
  const cancelEdit = () => {
    if (!employer) {
      onRemoved(country); // a country that was never saved simply goes
      return;
    }
    setEditing(false);
    setErrors({});
  };

  const checkOne = (key: string) => {
    const problem = taxNumberProblem(country, key, values[key] ?? '');
    setErrors((now) => {
      const next = { ...now };
      if (problem) next[key] = problem;
      else delete next[key];
      return next;
    });
  };

  const save = async () => {
    const problems = checkTaxNumbers(country, values);
    const rows = country === 'US' ? states : [];
    const rowProblems = rows.map(checkStateRow);
    setErrors(problems);
    setStateErrors(rowProblems);
    if (Object.keys(problems).length > 0 || rowProblems.some((p) => Object.keys(p).length > 0)) return;
    setSaving(true);
    try {
      const saved = await saveTaxEmployer({ organizationId, workspaceId, country, numbers: values, states: rows, checklist: employer ? undefined : ticks, byName });
      setValues(saved.numbers);
      setStates(saved.states);
      setTicks(saved.checklist);
      setEditing(false);
      setShown(false);
      onSaved(saved);
      confirmSaved();
    } catch (error) {
      toast.error(publicMessage(error, 'The numbers could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  /** A tick of the list. On a saved set-up it is kept at once; on a new one it goes with the first Save. */
  const setTick = async (key: string, tick: StepTick) => {
    const before = ticks;
    const next = { ...ticks, [key]: tick };
    setTicks(next);
    if (!employer) return;
    try {
      await saveTaxChecklist(employer, next, byName);
      onSaved({ ...employer, checklist: next, updatedAt: new Date(), updatedByName: byName });
      confirmSaved();
    } catch (error) {
      setTicks(before);
      toast.error(publicMessage(error, 'The tick could not be saved. Please try again.'));
    }
  };

  const remove = async () => {
    if (!employer) return;
    setRemoving(true);
    try {
      await removeTaxEmployer(employer.id);
      setConfirmRemove(false);
      onRemoved(country);
    } catch (error) {
      toast.error(publicMessage(error, 'The set-up could not be removed. Please try again.'));
    } finally {
      setRemoving(false);
    }
  };

  const done = steps.filter((s) => ticks[s.key]?.done).length;

  return (
    <section aria-label={`Tax set-up for ${name}`} className={cn('rounded-lg border border-border', fresh && 'ai-rise-sm')}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{name}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{filingStatusLine(country)}</p>
          {internals && partner && (
            <p className="mt-1 text-xs text-muted-foreground"><OnlyYouMark />The research report recommends: {partner}.</p>
          )}
        </div>
        {employer && !editing && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" aria-pressed={shown} onClick={() => setShown((s) => !s)} aria-label={`${shown ? 'Hide' : 'Show'} the numbers of ${name}`}>
              {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}{shown ? 'Hide' : 'Show'}
            </Button>
            <Button size="sm" variant="outline" onClick={startEdit} aria-label={`Change the numbers of ${name}`}>Change</Button>
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setConfirmRemove(true)} aria-label={`Remove the set-up for ${name}`}>
              <Trash2 aria-hidden />
            </Button>
          </div>
        )}
      </header>

      <div className="flex flex-col gap-5 px-4 py-4">
        {/* The legal numbers */}
        {editing ? (
          <form
            aria-label={`Legal numbers for ${name}`} noValidate className="flex flex-col gap-4"
            onSubmit={(e) => { e.preventDefault(); void save(); }}
          >
            <div className="grid grid-cols-1 gap-x-4 gap-y-4 md:grid-cols-2">
              <Staggered on={fresh}>
                {fields.map((field) => {
                  const error = errors[field.key];
                  return (
                    <div key={field.key} className="flex min-w-0 flex-col gap-1.5">
                      <Label htmlFor={`${id}-${field.key}`}>
                        {field.label}{field.optional && <span className="ml-1 font-normal text-muted-foreground">(optional)</span>}
                      </Label>
                      <Input
                        id={`${id}-${field.key}`} value={values[field.key] ?? ''} placeholder={field.example} autoComplete="off" spellCheck={false}
                        aria-invalid={error ? true : undefined} aria-describedby={`${id}-${field.key}-hint`}
                        onChange={(e) => setValues((now) => ({ ...now, [field.key]: e.target.value }))}
                        onBlur={() => { if ((values[field.key] ?? '').trim()) checkOne(field.key); }}
                      />
                      <p id={`${id}-${field.key}-hint`} className="text-xs text-muted-foreground">
                        {error ? <span role="alert" className="font-medium text-destructive">{error} </span> : null}
                        Where to find it: {field.where}
                      </p>
                    </div>
                  );
                })}
              </Staggered>
            </div>

            {country === 'US' && (
              <fieldset className="flex flex-col gap-3 rounded-md border border-border p-3">
                <legend className="px-1 text-sm font-medium text-foreground">States where you have staff</legend>
                <p className="text-xs text-muted-foreground">
                  For each state: its withholding tax account number and its unemployment insurance account number. Where to find them: {US_STATE_WHERE}
                </p>
                {states.map((row, n) => {
                  const problem = stateErrors[n] ?? {};
                  const change = (patch: Partial<UsStateRow>) => setStates((now) => now.map((r, i) => (i === n ? { ...r, ...patch } : r)));
                  return (
                    <div key={n} className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[8rem_1fr_1fr_auto]">
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor={`${id}-state-${n}`}>State</Label>
                        <select
                          id={`${id}-state-${n}`} value={row.state} onChange={(e) => change({ state: e.target.value })} aria-invalid={problem.state ? true : undefined}
                          className="h-11 w-full rounded-md border border-input bg-background px-2 text-sm md:h-9"
                        >
                          <option value="">Choose</option>
                          {US_STATES.map((code) => <option key={code} value={code}>{code}</option>)}
                        </select>
                        {problem.state && <p role="alert" className="text-xs font-medium text-destructive">{problem.state}</p>}
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor={`${id}-state-tax-${n}`}>State tax ID</Label>
                        <Input id={`${id}-state-tax-${n}`} value={row.taxId} autoComplete="off" spellCheck={false} aria-invalid={problem.taxId ? true : undefined} onChange={(e) => change({ taxId: e.target.value })} />
                        {problem.taxId && <p role="alert" className="text-xs font-medium text-destructive">{problem.taxId}</p>}
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor={`${id}-state-ui-${n}`}>Unemployment ID</Label>
                        <Input id={`${id}-state-ui-${n}`} value={row.unemploymentId} autoComplete="off" spellCheck={false} aria-invalid={problem.unemploymentId ? true : undefined} onChange={(e) => change({ unemploymentId: e.target.value })} />
                        {problem.unemploymentId && <p role="alert" className="text-xs font-medium text-destructive">{problem.unemploymentId}</p>}
                      </div>
                      <Button
                        type="button" size="sm" variant="ghost" className="text-muted-foreground sm:mt-7" aria-label={`Remove state ${row.state || n + 1}`}
                        onClick={() => { setStates((now) => now.filter((_, i) => i !== n)); setStateErrors([]); }}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                  );
                })}
                <div>
                  <Button type="button" size="sm" variant="outline" onClick={() => setStates((now) => [...now, emptyState()])}><Plus aria-hidden />Add a state</Button>
                </div>
              </fieldset>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={saving}>{saving && <Loader2 className="animate-spin" aria-hidden />}Save numbers</Button>
              <Button type="button" variant="outline" onClick={cancelEdit} disabled={saving}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
              {fields.map((field) => {
                const value = employer?.numbers[field.key] ?? '';
                return (
                  <div key={field.key} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{field.label}</dt>
                    <dd className="mt-0.5 break-all text-sm font-medium tabular-nums text-foreground">
                      {value ? (shown ? value : maskNumber(value)) : <span className="font-normal text-muted-foreground">Not given</span>}
                    </dd>
                  </div>
                );
              })}
              {(employer?.states ?? []).map((row) => (
                <div key={row.state} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{row.state}: state tax ID / unemployment ID</dt>
                  <dd className="mt-0.5 break-all text-sm font-medium tabular-nums text-foreground">
                    {row.taxId ? (shown ? row.taxId : maskNumber(row.taxId)) : '—'} / {row.unemploymentId ? (shown ? row.unemploymentId : maskNumber(row.unemploymentId)) : '—'}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              {employer?.updatedAt
                ? `Last changed${employer.updatedByName ? ` by ${employer.updatedByName}` : ''} on ${employer.updatedAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}. `
                : ''}
              Every change is written to the audit log.
            </p>
          </div>
        )}

        {/* What the law needs */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">What the law needs from you</h3>
            {steps.length > 0 && <span className="text-xs tabular-nums text-muted-foreground">{done} of {steps.length} done</span>}
          </div>
          {steps.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Keep the numbers above up to date. No other step is listed for {name} yet.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
              <Staggered on={fresh}>
                {steps.map((step) => {
                  const tick = ticks[step.key] ?? { done: false, date: null };
                  return (
                    <li key={step.key} className="flex flex-wrap items-start gap-x-3 gap-y-2 px-3 py-2.5">
                      <button
                        type="button" role="checkbox" aria-checked={tick.done} aria-label={step.label}
                        onClick={() => void setTick(step.key, tick.done ? { done: false, date: null } : { done: true, date: today })}
                        className={cn(
                          'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors duration-150',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                          tick.done ? 'border-success bg-success text-success-foreground' : 'border-input bg-background',
                        )}
                      >
                        {tick.done && <Check className="ai-pop h-3.5 w-3.5" aria-hidden />}
                      </button>
                      <div className="min-w-0 flex-1 basis-64">
                        <p className="text-sm text-foreground">{step.label}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{step.why}</p>
                      </div>
                      {tick.done && (
                        <div className="flex items-center gap-2">
                          <Label htmlFor={`${id}-${step.key}-date`} className="text-xs font-normal text-muted-foreground">{step.repeats ? 'Last done on' : 'Done on'}</Label>
                          <Input
                            id={`${id}-${step.key}-date`} type="date" className="h-9 w-40" value={tick.date ?? ''} max={today}
                            title={tick.date ? dayText(tick.date) : undefined}
                            onChange={(e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) void setTick(step.key, { done: true, date: e.target.value }); }}
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </Staggered>
            </ul>
          )}
          {!employer && steps.length > 0 && <p className="text-xs text-muted-foreground">Your ticks are kept when you save the numbers.</p>}
        </div>

        {country === 'IN' && (
          <p className="text-sm text-muted-foreground">
            The PF ECR file and the ESI contribution file are made on each pay run: open a pay run and look for <strong className="font-medium text-foreground">India figures</strong>.
          </p>
        )}
        {country === 'GB' && (
          <p className="text-sm text-muted-foreground">
            The Employee YTD file is on each pay run, under <strong className="font-medium text-foreground">UK payroll figures</strong>.
          </p>
        )}

        <p role="status" aria-live="polite" className="min-h-5 text-xs text-muted-foreground">
          {savedNow && (
            <span className="ai-rise-sm inline-flex items-center gap-1.5 font-medium text-success">
              <Check className="ai-pop h-3.5 w-3.5" aria-hidden />Saved
            </span>
          )}
        </p>
      </div>

      <AlertDialog open={confirmRemove} onOpenChange={(open) => { if (!removing) setConfirmRemove(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the set-up for {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The numbers and the ticks for {name} are deleted from this workspace. Pay runs are not changed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={() => void remove()} disabled={removing}>
              {removing && <Loader2 className="animate-spin" aria-hidden />}Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
};

export default TaxEmployerCard;
