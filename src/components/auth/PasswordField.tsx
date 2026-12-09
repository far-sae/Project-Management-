import React, { useId, useState } from 'react';
import { Check, Eye, EyeOff, Lock, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import type { PasswordCheck } from '@/lib/passwordRules';

/** The colour of the strength meter: red while it breaks a rule, then amber, then green. Theme colours only. */
const METER = ['bg-destructive', 'bg-destructive', 'bg-warning', 'bg-success', 'bg-success'] as const;

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'new-password' | 'current-password';
  placeholder?: string;
  disabled?: boolean;
  /** For a password being made: the rules and how strong it is, shown under the box as it is typed. */
  check?: PasswordCheck;
  inputRef?: React.Ref<HTMLInputElement>;
}

/** A password box with "show" in it, and for a new password what it still needs. */
export const PasswordField: React.FC<Props> = ({ label, value, onChange, autoComplete, placeholder, disabled, check, inputRef }) => {
  const id = useId();
  const [shown, setShown] = useState(false);

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          ref={inputRef}
          id={id}
          type={shown ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="h-12 rounded-xl pl-10 pr-12 text-base md:h-11"
          disabled={disabled}
          autoComplete={autoComplete}
          aria-describedby={check ? `${id}-rules` : undefined}
        />
        <button
          type="button"
          onClick={() => setShown((v) => !v)}
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {shown ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
        </button>
      </div>

      {check && value.length > 0 && (
        <div id={`${id}-rules`} className="space-y-2 pt-0.5">
          <div className="flex items-center gap-3">
            <div className="flex flex-1 gap-1" aria-hidden="true">
              {[1, 2, 3, 4].map((step) => (
                <span
                  key={step}
                  className={cn('h-1.5 flex-1 rounded-full transition-colors duration-200', check.strength >= step ? METER[check.strength] : 'bg-foreground/10')}
                />
              ))}
            </div>
            <span className="w-16 shrink-0 text-right text-xs font-medium text-foreground" aria-live="polite">{check.word}</span>
          </div>
          <ul aria-label="What the password needs" className="space-y-1">
            {check.rules.map((rule) => (
              <li key={rule.id} data-met={rule.met} className={cn('flex items-start gap-2 text-xs', rule.met ? 'text-muted-foreground' : 'text-foreground')}>
                <span className={cn('mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full', rule.met ? 'bg-success text-success-foreground' : 'bg-foreground/10 text-muted-foreground')}>
                  {rule.met ? <Check className="h-2.5 w-2.5" aria-hidden /> : <X className="h-2.5 w-2.5" aria-hidden />}
                </span>
                <span>{rule.label}<span className="sr-only">{rule.met ? ': done' : ': still needed'}</span></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

/** "Choose a stronger password: at least 10 characters." for the first rule that is not met; null when all are. */
export function weakPasswordSentence(check: PasswordCheck): string | null {
  const missing = check.rules.find((rule) => !rule.met);
  if (!missing) return null;
  return `Choose a stronger password: ${missing.label.charAt(0).toLowerCase()}${missing.label.slice(1)}.`;
}

export default PasswordField;
