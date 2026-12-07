import React, { useId, useMemo, useState } from 'react';
import { CalendarOff, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { StatStrip } from '@/components/common/StatStrip';
import { StatusPill } from '@/components/common/StatusPill';
import { cn } from '@/lib/utils';
import { publicMessage } from '@/lib/publicError';
import { SELF_RECORDED_LABEL } from '@/lib/hrSelf';
import {
  LEAVE_STATUS_LABEL, LEAVE_TYPE_LABEL, leaveBalance, todayYmd, type LeaveType,
} from '@/lib/leave';
import type { UseLeave } from '@/hooks/useLeave';
import type { LeaveRequest } from '@/services/supabase/leave';
import { cancelMyLeaveRequest } from '@/services/supabase/myHr';
import {
  blankLeaveForm, checkLeaveForm, toCreateLeaveInput, updateLeaveForm, type LeaveFormValues,
} from '@/components/hr/leave/leaveForm';
import {
  formatDayCount, formatDays, formatLeaveDates, formatYmd, LEAVE_STATUS_TONE, sortLeaveRequests,
  TABLE_BOX, TABLE_HEAD_ROW, TABLE_ROW,
} from '@/components/hr/leave/leaveView';
import { EmptyBox, ErrorBox, LoadingBox } from './MyHrBits';

const LEAVE_TYPES = Object.keys(LEAVE_TYPE_LABEL) as LeaveType[];
const TAG = 'inline-flex h-5 shrink-0 items-center rounded border border-border px-1.5 text-xs text-muted-foreground';

interface MyLeaveTabProps {
  userId: string;
  leave: UseLeave;
}

/** The person's own leave: what is left this year, their requests, and asking for more. */
export const MyLeaveTab: React.FC<MyLeaveTabProps> = ({ userId, leave }) => {
  const today = todayYmd();
  const year = Number(today.slice(0, 4));
  const [asking, setAsking] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Only one's own, whatever else the list holds (the owner and HR load everybody's).
  const mine = useMemo(() => leave.requests.filter((r) => r.userId === userId), [leave.requests, userId]);
  const rows = useMemo(() => sortLeaveRequests(mine, true), [mine]);
  const allowance = leave.allowanceFor(userId);
  const annual = leaveBalance(mine, userId, 'annual', year, allowance.annualDays);
  const sick = leaveBalance(mine, userId, 'sick', year, allowance.sickDays);
  const nextHoliday = leave.holidays.filter((h) => h.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];

  if (leave.setupMissing) {
    return <EmptyBox icon={CalendarOff} title="Leave is not switched on yet." note="Ask the owner of your organisation." />;
  }
  if (leave.loading) return <LoadingBox label="Loading your leave" />;
  if (leave.error) return <ErrorBox message={leave.error} onRetry={() => void leave.refresh()} />;

  const cancel = async (r: LeaveRequest) => {
    setBusyId(r.id);
    try {
      const done = await cancelMyLeaveRequest(r.id);
      if (done) toast.success('Request cancelled');
      else toast.error('This request was already decided.');
      await leave.refresh();
    } catch (e) {
      toast.error(publicMessage(e, 'Could not cancel the request.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Weekends and public holidays are not counted as leave.</p>
        <Button onClick={() => setAsking(true)}>
          <Plus aria-hidden />
          Ask for leave
        </Button>
      </div>

      <StatStrip
        items={[
          {
            label: 'Annual leave left',
            value: formatDays(annual.remaining),
            note: annual.pending > 0 ? `${formatDayCount(annual.pending)} waiting` : `of ${formatDays(annual.entitled)} this year`,
            tone: annual.remaining < 0 ? 'danger' : 'default',
          },
          { label: 'Sick leave left', value: formatDays(sick.remaining), note: `of ${formatDays(sick.entitled)} this year` },
          { label: 'Waiting for a decision', value: mine.filter((r) => r.status === 'pending').length },
          {
            label: 'Next public holiday',
            value: nextHoliday ? formatYmd(nextHoliday.date, 'd MMM') : '—',
            note: nextHoliday?.name,
          },
        ]}
      />

      <div className={TABLE_BOX}>
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
            <CalendarOff className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">No leave yet.</p>
            <p className="text-xs text-muted-foreground">Use Ask for leave to ask for time off.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className={TABLE_HEAD_ROW}>
                  <th scope="col" className="px-4 font-medium">Type</th>
                  <th scope="col" className="px-4 font-medium">Dates</th>
                  <th scope="col" className="px-4 text-right font-medium">Days</th>
                  <th scope="col" className="px-4 font-medium">Status</th>
                  <th scope="col" className="px-4 font-medium">Note</th>
                  <th scope="col" className="px-4 text-right font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={TABLE_ROW}>
                    <td className="whitespace-nowrap px-4">{LEAVE_TYPE_LABEL[r.leaveType]}</td>
                    <td className="whitespace-nowrap px-4 tabular-nums">
                      {formatLeaveDates(r.startDate, r.endDate)}
                      {r.halfDay && <span className={cn(TAG, 'ml-2')}>Half day</span>}
                    </td>
                    <td className="px-4 text-right tabular-nums">{formatDays(r.days)}</td>
                    <td className="whitespace-nowrap px-4">
                      <StatusPill tone={LEAVE_STATUS_TONE[r.status]}>{LEAVE_STATUS_LABEL[r.status]}</StatusPill>
                      {r.selfRecorded && <span className={cn(TAG, 'ml-2')}>{SELF_RECORDED_LABEL}</span>}
                    </td>
                    <td className="max-w-[16rem] px-4 py-2">
                      {r.decisionNote || r.reason ? (
                        <p className="truncate" title={r.decisionNote || r.reason || ''}>{r.decisionNote || r.reason}</p>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 text-right">
                      {r.status === 'pending' && (
                        <Button size="sm" variant="ghost" disabled={busyId === r.id} onClick={() => void cancel(r)}>
                          {busyId === r.id && <Loader2 className="animate-spin" aria-hidden />}
                          Cancel request
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <AskLeaveForm userId={userId} mine={mine} leave={leave} onDone={() => setAsking(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
};

/** Mounted with the dialog, so it starts blank every time it opens. */
const AskLeaveForm: React.FC<{
  userId: string;
  mine: LeaveRequest[];
  leave: UseLeave;
  onDone: () => void;
}> = ({ userId, mine, leave, onDone }) => {
  const id = useId();
  const [form, setForm] = useState<LeaveFormValues>(() => ({ ...blankLeaveForm(todayYmd(), userId), approveNow: false }));
  const [saving, setSaving] = useState(false);
  const change = (patch: Partial<LeaveFormValues>) => setForm((f) => updateLeaveForm(f, patch));
  const check = useMemo(
    () => checkLeaveForm(form, { requests: mine, holidayDates: leave.holidayDates, allowance: leave.allowanceFor(userId) }),
    [form, mine, leave, userId],
  );
  const singleDay = Boolean(form.startDate) && form.startDate === form.endDate;

  const send = async () => {
    if (check.problem !== null || saving) return;
    setSaving(true);
    try {
      // Always a request: somebody else decides it.
      await leave.create(toCreateLeaveInput({ ...form, userId, approveNow: false }, check.days));
      toast.success('Leave request sent');
      onDone();
    } catch (e) {
      toast.error(publicMessage(e, 'Could not send the request.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="grid gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <DialogHeader>
        <DialogTitle>Ask for leave</DialogTitle>
        <DialogDescription>The owner or HR will approve it. Weekends and public holidays are not counted.</DialogDescription>
      </DialogHeader>

      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-type`}>Type</Label>
          <Select value={form.leaveType} onValueChange={(v) => change({ leaveType: v as LeaveType })} disabled={saving}>
            <SelectTrigger id={`${id}-type`}><SelectValue /></SelectTrigger>
            <SelectContent>
              {LEAVE_TYPES.map((t) => (
                <SelectItem key={t} value={t}>{LEAVE_TYPE_LABEL[t]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={`${id}-start`}>Start date</Label>
            <Input id={`${id}-start`} type="date" value={form.startDate} onChange={(e) => change({ startDate: e.target.value })} disabled={saving} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={`${id}-end`}>End date</Label>
            <Input
              id={`${id}-end`}
              type="date"
              value={form.endDate}
              min={form.startDate || undefined}
              onChange={(e) => change({ endDate: e.target.value })}
              disabled={saving}
            />
          </div>
        </div>
        <label className={cn('flex w-fit items-center gap-2 text-sm', !singleDay && 'text-muted-foreground')}>
          <input
            type="checkbox"
            checked={form.halfDay}
            onChange={(e) => change({ halfDay: e.target.checked })}
            disabled={!singleDay || saving}
            className="h-4 w-4 accent-primary"
          />
          <span>Half day</span>
        </label>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-reason`}>Reason</Label>
          <Textarea id={`${id}-reason`} rows={3} value={form.reason} onChange={(e) => change({ reason: e.target.value })} placeholder="Optional" disabled={saving} />
        </div>

        {check.problem !== 'incomplete' && (
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-md bg-surface-2 px-3 py-2 text-sm">
            <span className="font-medium tabular-nums text-foreground">{formatDayCount(check.days, 'working day')}</span>
            {check.remainingAfter !== null && (
              <span className={cn('tabular-nums', check.remainingAfter < 0 ? 'text-destructive' : 'text-muted-foreground')}>
                Left after this: {formatDayCount(check.remainingAfter)}
              </span>
            )}
          </div>
        )}
        {check.problem === 'clash' && check.clash && (
          <p role="alert" className="text-sm text-destructive">
            You already have leave on these dates ({formatLeaveDates(check.clash.startDate, check.clash.endDate)}).
          </p>
        )}
        {check.problem === 'no-working-days' && (
          <p role="alert" className="text-sm text-destructive">These dates fall on a weekend or public holiday.</p>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={saving}>Cancel</Button>
        <Button type="submit" disabled={check.problem !== null || saving}>
          {saving && <Loader2 className="animate-spin" aria-hidden />}
          Send request
        </Button>
      </DialogFooter>
    </form>
  );
};

export default MyLeaveTab;
