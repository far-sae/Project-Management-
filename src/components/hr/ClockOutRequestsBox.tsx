import React, { useCallback, useEffect, useId, useState } from 'react';
import { Check, Clock, Loader2, PencilLine, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { StatusPill } from '@/components/common/StatusPill';
import { ShiftEndField } from '@/components/hr/leavers/ShiftEndField';
import { instantFromZonedInput, shortDayText, timeInZone, zonedInputValue } from '@/lib/companyTime';
import { REQUEST_MARK } from '@/lib/clockOutRequest';
import { END_BEFORE_START, END_IN_FUTURE, END_NEEDED, MAX_SHIFT_HOURS, SHIFT_TOO_LONG, shortDuration } from '@/lib/hrClock';
import { publicMessage } from '@/lib/publicError';
import { SetupHint } from '@/components/common/SetupHint';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import {
  clockOutRequestsMissing, clockOutRequestsReady, decideClockOutRequest, listOpenClockOutRequests, type ClockOutRequest,
} from '@/services/supabase/clockOutRequests';

interface ClockOutRequestsBoxProps {
  organizationId: string;
  /** The company's time zone: every time is on its clock. */
  timeZone: string;
  currentUserId: string | null | undefined;
  isOwner: boolean;
  /** "Change the time": the owner, and somebody with all of HR (the people who fix a time). */
  canChangeTime: boolean;
  /** Told after a decision, so the lists around the box can load again. */
  onDecided?: () => void;
}

const nameOf = (r: ClockOutRequest) => r.userName?.trim() || 'Someone';

/** Why the time in "Change the time" cannot be saved, or null when it can. */
function endProblem(clockedInAt: Date, end: Date | null, now: Date = new Date()): string | null {
  if (!end || Number.isNaN(end.getTime())) return END_NEEDED;
  if (end.getTime() <= clockedInAt.getTime()) return END_BEFORE_START;
  if (end.getTime() > now.getTime()) return END_IN_FUTURE;
  if (end.getTime() - clockedInAt.getTime() > MAX_SHIFT_HOURS * 3600 * 1000) return SHIFT_TOO_LONG;
  return null;
}

/**
 * The clock-outs people sent for approval: somebody left a shift open and
 * said when they stopped and why. The owner and HR approve it, change the
 * time, or decline it with a note. A declined one stays here (its hours are
 * not paid) until somebody approves it. Shows nothing while there is nothing
 * to decide.
 */
export const ClockOutRequestsBox: React.FC<ClockOutRequestsBoxProps> = ({
  organizationId, timeZone, currentUserId, isOwner, canChangeTime, onDecided,
}) => {
  const [requests, setRequests] = useState<ClockOutRequest[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [changing, setChanging] = useState<ClockOutRequest | null>(null);
  const [declining, setDeclining] = useState<ClockOutRequest | null>(null);
  // The database file (265) has not been run: said to the people who run the site only.
  const [notSetUp, setNotSetUp] = useState(false);
  const internals = useInternalsVisible();

  const load = useCallback(async () => {
    try {
      setRequests(await listOpenClockOutRequests(organizationId));
    } catch {
      // Not this person's to read, or it could not be loaded: the box stays away.
      setRequests([]);
    }
    try {
      const ready = await clockOutRequestsReady(organizationId);
      setNotSetUp(!ready && clockOutRequestsMissing());
    } catch {
      setNotSetUp(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Sends a decision. True when it was kept. */
  const decide = async (request: ClockOutRequest, input: Parameters<typeof decideClockOutRequest>[1]): Promise<boolean> => {
    setBusyId(request.id);
    try {
      const done = await decideClockOutRequest(request.id, input);
      setRequests((prev) => (done.status === 'approved' ? prev.filter((r) => r.id !== request.id) : prev.map((r) => (r.id === request.id ? done : r))));
      toast.success(done.status === 'approved' ? 'Approved' : 'Declined');
      onDecided?.();
      return true;
    } catch (e) {
      toast.error(publicMessage(e, 'Could not save. Please try again.'));
      return false;
    } finally {
      setBusyId(null);
    }
  };

  if (requests.length === 0) {
    if (!notSetUp || !internals) return null;
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-2.5 text-xs text-muted-foreground">
        <SetupHint other={null}>
          Clock-out requests are not set up yet: run supabase/crm_setup.sql in the Supabase SQL editor (file 265). Until then a shift that was
          left open ends with Clock out, as before.
        </SetupHint>
      </p>
    );
  }

  return (
    <section aria-label="Clock-out requests" className="rounded-lg border border-warning/40 bg-warning-soft/40">
      <div className="flex items-center gap-2 border-b border-border/60 px-4 py-2.5">
        <Clock className="h-4 w-4 text-warning-soft-foreground" aria-hidden />
        <h2 className="text-sm font-semibold text-foreground">Clock-out requests</h2>
        <span className="text-xs tabular-nums text-muted-foreground">{requests.length}</span>
      </div>
      <p className="border-b border-border/60 px-4 py-2 text-xs text-muted-foreground">
        These people did not clock out. Each one said when they stopped and why. The hours are not paid until you approve them.
      </p>
      <ul className="divide-y divide-border/60">
        {requests.map((r) => {
          const name = nameOf(r);
          const own = r.userId === currentUserId && !isOwner;
          const busy = busyId === r.id;
          const declined = r.status === 'declined';
          return (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1 basis-64 space-y-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                  <span>{name}</span>
                  <span className="tabular-nums text-muted-foreground">{shortDayText(r.clockedInAt, timeZone)}</span>
                  {declined && <StatusPill tone={REQUEST_MARK.declined.tone}>{REQUEST_MARK.declined.label}</StatusPill>}
                </p>
                <p className="tabular-nums text-muted-foreground">
                  Clocked in {timeInZone(r.clockedInAt, timeZone)}, says they stopped at {timeInZone(r.statedOutAt, timeZone)}
                  {shortDayText(r.statedOutAt, timeZone) !== shortDayText(r.clockedInAt, timeZone) ? ` on ${shortDayText(r.statedOutAt, timeZone)}` : ''}
                  {' '}({shortDuration((r.statedOutAt.getTime() - r.clockedInAt.getTime()) / 1000)}).
                </p>
                <p className="whitespace-pre-wrap break-words text-foreground">{r.reason}</p>
                {declined && r.decisionNote && (
                  <p className="text-muted-foreground">
                    Declined{r.decidedByName ? ` by ${r.decidedByName}` : ''}: {r.decisionNote}
                  </p>
                )}
              </div>
              {own ? (
                <p className="text-xs text-muted-foreground">Somebody else must decide your own request.</p>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void decide(r, { decision: 'approved' })} aria-label={`Approve the clock-out of ${name}`}>
                    {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}
                    Approve
                  </Button>
                  {canChangeTime && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => setChanging(r)} aria-label={`Change the time for ${name}`}>
                      <PencilLine aria-hidden />
                      Change the time
                    </Button>
                  )}
                  {!declined && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => setDeclining(r)} aria-label={`Decline the clock-out of ${name}`}>
                      <X aria-hidden />
                      Decline
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <ChangeTimeDialog
        request={changing}
        timeZone={timeZone}
        onClose={() => setChanging(null)}
        onSave={async (finalOutAt, note) => {
          if (changing && (await decide(changing, { decision: 'approved', finalOutAt, note }))) setChanging(null);
        }}
      />
      <DeclineDialog
        request={declining}
        onClose={() => setDeclining(null)}
        onSave={async (note) => {
          if (declining && (await decide(declining, { decision: 'declined', note }))) setDeclining(null);
        }}
      />
    </section>
  );
};

const ChangeTimeDialog: React.FC<{
  request: ClockOutRequest | null;
  timeZone: string;
  onClose: () => void;
  onSave: (finalOutAt: Date, note: string | null) => Promise<void>;
}> = ({ request, timeZone, onClose, onSave }) => {
  const id = useId();
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!request) return;
    setValue(zonedInputValue(request.statedOutAt, timeZone));
    setNote('');
    setProblem(null);
  }, [request, timeZone]);

  const save = async () => {
    if (!request) return;
    const end = instantFromZonedInput(value, timeZone);
    const found = endProblem(request.clockedInAt, end);
    setProblem(found);
    if (found || !end) return;
    setSaving(true);
    try {
      await onSave(end, note.trim() || null);
    } finally {
      setSaving(false);
    }
  };

  const name = request ? nameOf(request) : '';
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>Change the time</DialogTitle>
            <DialogDescription>
              {request
                ? `${name} clocked in on ${shortDayText(request.clockedInAt, timeZone)} at ${timeInZone(request.clockedInAt, timeZone)} and says they stopped at ${timeInZone(request.statedOutAt, timeZone)}. Set the right time. The clock-out is then approved.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {request && (
            <ShiftEndField
              id={`${id}-end`}
              clockedInAt={request.clockedInAt}
              timeZone={timeZone}
              value={value}
              onChange={(v) => {
                setValue(v);
                setProblem(null);
              }}
              problem={problem}
            />
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-note`}>Note for {name} (optional)</Label>
            <Textarea id={`${id}-note`} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} disabled={saving} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="animate-spin" aria-hidden />}
              Approve with this time
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

const DeclineDialog: React.FC<{
  request: ClockOutRequest | null;
  onClose: () => void;
  onSave: (note: string) => Promise<void>;
}> = ({ request, onClose, onSave }) => {
  const id = useId();
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (request) setNote('');
  }, [request]);

  const save = async () => {
    if (!note.trim()) return;
    setSaving(true);
    try {
      await onSave(note.trim());
    } finally {
      setSaving(false);
    }
  };

  const name = request ? nameOf(request) : '';
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>Decline this clock-out</DialogTitle>
            <DialogDescription>
              {name} reads your note. The hours of this shift are not paid until it is approved. It stays in this list, so you can still approve it later.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-note`}>Why are you declining?</Label>
            <Textarea id={`${id}-note`} rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} disabled={saving} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={saving || !note.trim()}>
              {saving && <Loader2 className="animate-spin" aria-hidden />}
              Decline
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default ClockOutRequestsBox;
