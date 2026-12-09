import React from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { zonedInputValue } from '@/lib/companyTime';
import { MAX_SHIFT_HOURS } from '@/lib/hrClock';

interface ShiftEndFieldProps {
  id: string;
  /** When the open shift started. */
  clockedInAt: Date;
  timeZone: string;
  /** A datetime-local value on the company's clock; empty until the owner picks one. */
  value: string;
  onChange: (value: string) => void;
  /** Why the time cannot be saved (the database's own sentence), or null. */
  problem: string | null;
  now?: Date;
  /** The question above the box. "Shift ended at" when left out. */
  label?: string;
}

/**
 * "When did that shift end?": a date and time on the company's clock. It
 * starts empty: the owner always chooses; nothing is filled in for them.
 */
export const ShiftEndField: React.FC<ShiftEndFieldProps> = ({
  id, clockedInAt, timeZone, value, onChange, problem, now = new Date(), label = 'Shift ended at',
}) => {
  const latest = Math.min(now.getTime(), clockedInAt.getTime() + MAX_SHIFT_HOURS * 3600 * 1000);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="datetime-local"
        value={value}
        min={zonedInputValue(clockedInAt, timeZone)}
        max={zonedInputValue(new Date(latest), timeZone)}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
      />
      <p className="text-xs text-muted-foreground">Time in {timeZone}.</p>
      {problem && (
        <p id={`${id}-problem`} role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
};

export default ShiftEndField;
