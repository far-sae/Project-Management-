import React, { useEffect, useId, useState } from 'react';
import { format } from 'date-fns';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { useCredits } from '@/hooks/useCredits';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { SetupHint } from '@/components/common/SetupHint';
import { publicNote } from '@/lib/publicError';
import { errorSentence, saveSignalSettings, signalSetup } from '@/services/signals/client';
import {
  DAILY_CAP_MAX, MONTHLY_CAP_MAX, SIGNAL_DEFAULTS, TITLES_MAX, cleanTitles, type SignalSettings, type SignalSetup,
} from '../../../../api/_prospect/shared/signals';

/**
 * "Watch for buying signals" for the workspace on screen: the switch (off
 * until somebody switches it on), what it costs, the day's and the month's
 * limit, and what was found so far. The owner changes it, and people the
 * owner gave "Buyer groups and lookalikes (AI)" to; everybody else reads it.
 */

const titlesText = (titles: string[]): string => titles.join(', ');
const titlesOf = (text: string): string[] => cleanTitles(text.split(','));
const number = (text: string, max: number, fallback: number): number => {
  const n = Math.floor(Number(text));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : fallback;
};

export const SignalSettingsCard: React.FC = () => {
  const { selected } = useSelectedWorkspace();
  const workspaceId = selected?.workspaceId ?? '';
  const { credits } = useCredits();
  const internals = useInternalsVisible();
  const [setup, setSetup] = useState<SignalSetup | null>(null);
  const [form, setForm] = useState<SignalSettings>(SIGNAL_DEFAULTS);
  const [titles, setTitles] = useState('');
  const [daily, setDaily] = useState(String(SIGNAL_DEFAULTS.dailyCap));
  const [monthly, setMonthly] = useState(String(SIGNAL_DEFAULTS.monthlyCap));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const id = useId();

  const show = (next: SignalSetup) => {
    setSetup(next);
    setForm(next.settings);
    setTitles(titlesText(next.settings.hiringTitles));
    setDaily(String(next.settings.dailyCap));
    setMonthly(String(next.settings.monthlyCap));
  };

  useEffect(() => {
    let alive = true;
    setSetup(null);
    setProblem('');
    if (!workspaceId) return;
    signalSetup(workspaceId)
      .then((next) => { if (alive) show(next); })
      .catch((err: unknown) => { if (alive) setProblem(errorSentence(err, 'The setting could not be read.')); });
    return () => { alive = false; };
  }, [workspaceId]);

  const save = async (patch: Partial<SignalSettings> = {}) => {
    if (!workspaceId || !setup) return;
    const next: SignalSettings = {
      ...form, ...patch, hiringTitles: titlesOf(titles),
      dailyCap: number(daily, DAILY_CAP_MAX, form.dailyCap), monthlyCap: number(monthly, MONTHLY_CAP_MAX, form.monthlyCap),
    };
    setSaving(true);
    setProblem('');
    try {
      show(await saveSignalSettings(workspaceId, next));
      if (patch.enabled === true) toast.success('Watching for buying signals. The first look is within a day.');
      else if (patch.enabled === false) toast.success('No longer watching for buying signals');
      else toast.success('Saved');
    } catch (err) {
      setProblem(errorSentence(err, 'The setting could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  // Before the database part is there: the people who run the site are told what to do; a customer sees nothing of it.
  if (setup && !setup.setUp) {
    if (!internals) return null;
    return (
      <section className="max-w-3xl rounded-lg border border-border bg-background p-4 text-sm text-muted-foreground">
        <SetupHint>Buying signals are not set up yet: run supabase/crm_setup.sql in the Supabase SQL editor, then reload.</SetupHint>
      </section>
    );
  }

  const price = credits?.costs.lead_found;
  const mayChange = Boolean(setup?.mayChange) && !saving;
  const canSwitchOn = Boolean(setup?.ready);
  const cap = number(monthly, MONTHLY_CAP_MAX, form.monthlyCap);

  return (
    <section className="max-w-3xl overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex min-h-11 flex-col justify-center border-b border-border px-4 py-2.5">
        <h2 className="text-sm font-semibold text-foreground">Buying signals</h2>
      </div>

      <div className="flex items-start justify-between gap-4 p-4">
        <div className="min-w-0">
          <p id={`${id}-label`} className="text-sm font-medium">Watch for buying signals</p>
          <p className="mt-1 text-pretty text-xs text-muted-foreground">
            Once a day we look at the leads and companies you already have here: did a lead change job, is a company hiring.
            Each one becomes a line on the CRM overview, with a tag and a suggested follow-up. Nothing is emailed and no lead is changed.
          </p>
          <p className="mt-2 text-pretty text-xs text-foreground">
            {typeof price === 'number'
              ? <>Cost: {price} {price === 1 ? 'credit' : 'credits'} for each signal found (the price of one lead found). A look that finds nothing costs nothing.</>
              : <>Cost: each signal found costs the same credits as one lead found. A look that finds nothing costs nothing.</>}
            {typeof price === 'number' && <> With your limit that is at most {(cap * price).toLocaleString()} credits a month.</>}
          </p>
          {setup && !setup.ready && (
            <p className="mt-2 text-xs text-muted-foreground">
              <SetupHint other="Buying signals are not available for your team yet.">
                Buying signals use the lead search: set PDL_API_KEY, and either add this organisation to LEADS_ALLOWED_ORGS or switch credits on.
              </SetupHint>
            </p>
          )}
          {setup && !setup.mayChange && (
            <p className="mt-2 text-xs text-muted-foreground">Only the owner, and people the owner gave “Buyer groups and lookalikes (AI)” to, can change this.</p>
          )}
        </div>
        {setup ? (
          <Switch
            aria-labelledby={`${id}-label`}
            checked={form.enabled}
            onCheckedChange={(next) => void save({ enabled: next })}
            disabled={!mayChange || (!form.enabled && !canSwitchOn)}
          />
        ) : !problem && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
      </div>

      {setup && (
        <div className="flex flex-col gap-4 border-t border-border p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>Leads who changed job</span>
              <Switch checked={form.jobChanges} onCheckedChange={(v) => setForm((f) => ({ ...f, jobChanges: v }))} disabled={!mayChange} />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>Companies that are hiring</span>
              <Switch checked={form.hiring} onCheckedChange={(v) => setForm((f) => ({ ...f, hiring: v }))} disabled={!mayChange} />
            </label>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">
            Job changes are seen for leads that came from Find leads. Hiring is seen for companies that have a website.
          </p>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-titles`}>Job titles that matter for hiring</Label>
            <Input
              id={`${id}-titles`}
              value={titles}
              onChange={(e) => setTitles(e.target.value)}
              placeholder="marketing manager, sales, head of growth"
              disabled={!mayChange || !form.hiring}
            />
            <p className="text-xs text-muted-foreground">Up to {TITLES_MAX} words or short titles, with commas between them. Empty: every job.</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-daily`}>Most signals a day</Label>
              <Input id={`${id}-daily`} type="number" inputMode="numeric" min={1} max={DAILY_CAP_MAX} value={daily} onChange={(e) => setDaily(e.target.value)} disabled={!mayChange} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-monthly`}>Most signals a month</Label>
              <Input id={`${id}-monthly`} type="number" inputMode="numeric" min={1} max={MONTHLY_CAP_MAX} value={monthly} onChange={(e) => setMonthly(e.target.value)} disabled={!mayChange} />
            </div>
          </div>

          <label className="flex items-start justify-between gap-4 text-sm">
            <span>
              <span className="block">Make the follow-ups for me</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                Each signal becomes a follow-up for the owner of the lead or company. Off: a person presses “Make a task”. Either way nothing is sent.
              </span>
            </span>
            <Switch checked={form.autoTasks} onCheckedChange={(v) => setForm((f) => ({ ...f, autoTasks: v }))} disabled={!mayChange} />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p className="text-xs tabular-nums text-muted-foreground">
              Found today: {setup.spent.today} · this month: {setup.spent.month}
              {typeof price === 'number' && setup.spent.month > 0 ? ` (${(setup.spent.month * price).toLocaleString()} credits)` : ''}
              {setup.lastRunAt && <> · last look {format(new Date(setup.lastRunAt), 'd MMM, HH:mm')}{setup.lastRunNote ? `: ${publicNote(setup.lastRunNote, 'it could not be finished')}` : ''}</>}
            </p>
            {setup.mayChange && <Button size="sm" onClick={() => void save()} disabled={saving}>{saving && <Loader2 className="animate-spin" aria-hidden />}Save</Button>}
          </div>

          {setup.hiringAccess === false && internals && (
            <p className="text-xs text-muted-foreground">
              <SetupHint>
                Hiring signals are waiting: People Data Labs did not let this account use Job Posting Search (a beta API).
                Ask People Data Labs to switch on Job Posting Search; the daily look then finds hiring by itself.
              </SetupHint>
            </p>
          )}
        </div>
      )}

      {problem && <p role="alert" className="border-t border-border px-4 py-3 text-sm text-destructive">{problem}</p>}
    </section>
  );
};
