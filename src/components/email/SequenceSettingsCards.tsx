import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { LEAD_STATUS_WORD } from '@/lib/automation/format';
import {
  scheduleProblem, scheduleSummary, WEEK_DAYS, type SequenceSchedule,
} from '@/lib/email/sequenceView';

const HOURS = Array.from({ length: 25 }, (_, h) => h);

/** The time zones the browser knows, for the list; a short fallback where it cannot say. */
const zones = (): string[] => {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  try {
    const all = intl.supportedValuesOf?.('timeZone');
    if (all && all.length > 0) return all.includes('UTC') ? all : ['UTC', ...all];
  } catch {
    // fall through
  }
  return ['UTC', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Dubai', 'Asia/Karachi', 'Asia/Tokyo', 'Australia/Sydney'];
};

/**
 * When a sequence may send: chosen days and hours, in each person's own time
 * zone when it is known. Off, it sends whenever the team's own sending hours
 * (Settings) allow, as every sequence always has.
 */
export const SequenceScheduleCard: React.FC<{
  value: SequenceSchedule;
  onSave: (value: SequenceSchedule) => Promise<void>;
}> = ({ value, onSave }) => {
  const [form, setForm] = useState<SequenceSchedule>(value);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setForm(value); }, [value]);
  const problem = scheduleProblem(form);
  const zoneList = useMemo(zones, []);
  const changed = JSON.stringify(form) !== JSON.stringify(value);

  const toggleDay = (day: number) => setForm((f) => ({
    ...f,
    sendDays: f.sendDays.includes(day) ? f.sendDays.filter((d) => d !== day) : [...f.sendDays, day].sort((a, b) => a - b),
  }));

  const save = async () => {
    setSaving(true);
    try {
      await onSave(form);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader><CardTitle>Sending days and hours</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{scheduleSummary(form)}</p>
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
          <Label htmlFor="seq-schedule-on">Send only on chosen days and hours</Label>
          <Switch
            id="seq-schedule-on"
            aria-label="Send only on chosen days and hours"
            checked={form.scheduleEnabled}
            onCheckedChange={(on) => setForm((f) => ({ ...f, scheduleEnabled: on }))}
          />
        </div>

        {form.scheduleEnabled && (
          <>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Days</legend>
              <div className="flex flex-wrap gap-3">
                {WEEK_DAYS.map((d) => (
                  <label key={d.value} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" aria-label={d.label} checked={form.sendDays.includes(d.value)} onChange={() => toggleDay(d.value)} />
                    {d.label}
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="seq-start">From</Label>
                <Select value={String(form.sendStartHour)} onValueChange={(v) => setForm((f) => ({ ...f, sendStartHour: Number(v) }))}>
                  <SelectTrigger id="seq-start"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {HOURS.slice(0, 24).map((h) => <SelectItem key={h} value={String(h)}>{h}:00</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="seq-end">Until</Label>
                <Select value={String(form.sendEndHour)} onValueChange={(v) => setForm((f) => ({ ...f, sendEndHour: Number(v) }))}>
                  <SelectTrigger id="seq-end"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {HOURS.slice(1).map((h) => <SelectItem key={h} value={String(h)}>{h}:00</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="seq-zone">Time zone of the sequence</Label>
              <Input
                id="seq-zone"
                list="seq-zone-list"
                value={form.timeZone}
                onChange={(e) => setForm((f) => ({ ...f, timeZone: e.target.value }))}
              />
              <datalist id="seq-zone-list">
                {zoneList.map((z) => <option key={z} value={z} />)}
              </datalist>
            </div>

            <div className="flex items-start justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
              <div>
                <Label htmlFor="seq-person-zone">Use each person&apos;s own time zone when we know it</Label>
                <p className="text-xs text-muted-foreground">
                  From a &ldquo;time zone&rdquo; column in the list you added them from. Otherwise the time zone above is used.
                </p>
              </div>
              <Switch
                id="seq-person-zone"
                checked={form.usePersonTimeZone}
                onCheckedChange={(on) => setForm((f) => ({ ...f, usePersonTimeZone: on }))}
              />
            </div>
          </>
        )}

        {problem && <p className="text-sm text-red-600 dark:text-red-400">{problem}</p>}
        <p className="text-xs text-muted-foreground">
          The team&apos;s own sending hours (Settings) still apply to every email.
        </p>
        <div className="flex justify-end">
          <Button onClick={() => void save()} disabled={saving || problem !== null || !changed}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save sending times
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

export interface StopRules {
  onMeeting: boolean;
  onLeadStatuses: string[];
}

/**
 * When the sequence stops for one person. A reply, a bounce and an
 * unsubscribe always stop it: that protects the team's sending name and the
 * law on unsubscribing. A booked meeting and a CRM step are chosen here.
 */
export const SequenceStopRulesCard: React.FC<{
  value: StopRules;
  onSave: (value: StopRules) => Promise<void>;
}> = ({ value, onSave }) => {
  const [form, setForm] = useState<StopRules>(value);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setForm(value); }, [value]);
  const changed = JSON.stringify(form) !== JSON.stringify(value);

  const always = (label: string) => (
    <div key={label} className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
      <span className="text-sm">{label}</span>
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        Always
        <Switch aria-label={label} checked disabled />
      </span>
    </div>
  );

  const toggleStatus = (status: string) => setForm((f) => ({
    ...f,
    onLeadStatuses: f.onLeadStatuses.includes(status)
      ? f.onLeadStatuses.filter((s) => s !== status)
      : [...f.onLeadStatuses, status],
  }));

  const save = async () => {
    setSaving(true);
    try {
      await onSave(form);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader><CardTitle>Stop the sequence for a person when</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {['They reply', 'The email bounces', 'They unsubscribe'].map(always)}
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
          <Label htmlFor="seq-stop-meeting" className="font-normal">A meeting is booked with them</Label>
          <Switch
            id="seq-stop-meeting"
            aria-label="A meeting is booked with them"
            checked={form.onMeeting}
            onCheckedChange={(on) => setForm((f) => ({ ...f, onMeeting: on }))}
          />
        </div>
        <fieldset className="space-y-2 rounded-lg border border-border px-3 py-2">
          <legend className="px-1 text-sm">They move to one of these steps in the CRM</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {Object.entries(LEAD_STATUS_WORD).map(([status, word]) => (
              <label key={status} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  aria-label={word}
                  checked={form.onLeadStatuses.includes(status)}
                  onChange={() => toggleStatus(status)}
                />
                {word}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex justify-end">
          <Button onClick={() => void save()} disabled={saving || !changed}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save stop rules
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
