import React, { useId, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ShiftEndField } from '@/components/hr/leavers/ShiftEndField';
import { instantFromZonedInput, shortDayText, timeInZone } from '@/lib/companyTime';
import { REASON_MAX, WHY_NEEDED, WHY_TOO_LONG, clockOutRequestProblem } from '@/lib/clockOutRequest';
import { publicMessage } from '@/lib/publicError';

export const SENT_FOR_APPROVAL = 'Sent for approval. The owner or HR will look at it.';

interface ForgotClockOutFormProps {
  /** The shift that was left open. */
  entry: { clockedInAt: Date };
  /** The company's time zone: the time is read on its clock. */
  timeZone: string;
  /** Sends the answer. A refusal is thrown and shown under the form. */
  onSend: (stoppedAt: Date, reason: string) => Promise<unknown>;
  className?: string;
}

/**
 * "You did not clock out on Mon 7 Dec.": the person says when they stopped
 * and why, and sends it to the owner and HR for approval. Nothing is filled
 * in for them, and nothing ends the shift until they send it.
 */
export const ForgotClockOutForm: React.FC<ForgotClockOutFormProps> = ({ entry, timeZone, onSend, className }) => {
  const id = useId();
  const [stopped, setStopped] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const aboutReason = problem === WHY_NEEDED || problem === WHY_TOO_LONG;

  const send = async () => {
    const stoppedAt = instantFromZonedInput(stopped, timeZone);
    const found = clockOutRequestProblem({ clockedInAt: entry.clockedInAt, stoppedAt, reason });
    setProblem(found);
    if (found || !stoppedAt) return;
    setSending(true);
    try {
      await onSend(stoppedAt, reason.trim());
      toast.success(SENT_FOR_APPROVAL);
    } catch (e) {
      setProblem(publicMessage(e, 'Could not send it. Please try again.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      noValidate
      className={className ?? 'flex flex-col gap-3'}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
        <div className="min-w-0">
          <p className="font-medium text-foreground">You did not clock out on {shortDayText(entry.clockedInAt, timeZone)}.</p>
          <p className="text-muted-foreground">
            You clocked in at {timeInZone(entry.clockedInAt, timeZone)}. Say when you stopped and why. The owner or HR will approve it.
          </p>
        </div>
      </div>

      <ShiftEndField
        id={`${id}-stopped`}
        label="When did you stop working?"
        clockedInAt={entry.clockedInAt}
        timeZone={timeZone}
        value={stopped}
        onChange={(value) => {
          setStopped(value);
          setProblem(null);
        }}
        problem={problem && !aboutReason ? problem : null}
      />

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-why`}>Why did you not clock out?</Label>
        <Textarea
          id={`${id}-why`}
          rows={3}
          maxLength={REASON_MAX}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setProblem(null);
          }}
          placeholder="For example: my phone was off and I went home at 17:30."
          disabled={sending}
          aria-invalid={aboutReason ? true : undefined}
          aria-describedby={aboutReason ? `${id}-why-problem` : undefined}
        />
        {aboutReason && (
          <p id={`${id}-why-problem`} role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
      </div>

      <Button type="submit" disabled={sending} className="w-full">
        {sending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        Send for approval
      </Button>
    </form>
  );
};

export default ForgotClockOutForm;
