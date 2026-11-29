// The blanks still to fill in an agreement ({{monthly_fee}} …), as a short
// form: one box for each, named in words. The PDF is not made while one is
// left, so they are shown where the person writes, not only when preparing
// fails.
import React, { useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, PencilLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { blankLabel, blanksOf, fillBlanks } from '../../../../api/_signroom/shared/agreementMarkup';

interface Props {
  content: string;
  /** The whole text with the answered blanks filled in. */
  onFill: (content: string) => void;
  disabled?: boolean;
}

export const BlanksPanel: React.FC<Props> = ({ content, onFill, disabled }) => {
  const blanks = useMemo(() => blanksOf(content), [content]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(true);
  if (blanks.length === 0) return null;
  const answered = blanks.filter((name) => (answers[name] ?? '').trim()).length;

  const fill = () => {
    onFill(fillBlanks(content, answers));
    setAnswers({});
  };

  return (
    <section aria-label="Blanks to fill in" className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
      <div className="flex items-start gap-2">
        <PencilLine className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-foreground">
            {blanks.length === 1 ? '1 blank to fill in' : `${blanks.length} blanks to fill in`}
          </h3>
          <p className="text-xs text-muted-foreground">Fill in what you know. Each answer goes everywhere that blank is used. The PDF is made once none is left.</p>
        </div>
        <Button
          type="button" variant="ghost" size="sm" className="h-7 shrink-0 px-2" aria-expanded={open}
          aria-label={open ? 'Hide the blanks' : 'Show the blanks'} onClick={() => setOpen((v) => !v)}
        >
          {open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}{open ? 'Hide' : 'Show'}
        </Button>
      </div>
      {open && (
      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (answered) fill(); }}>
        {/* Its own height: a long list scrolls here instead of pushing the writing page down. */}
        <div role="group" aria-label="Blanks" className="grid max-h-[min(22rem,45vh)] gap-x-3 gap-y-2 overflow-y-auto pr-1 sm:grid-cols-2">
          {blanks.map((name) => (
            <div key={name} className="flex flex-col gap-1">
              <Label htmlFor={`blank-${name}`} className="text-xs">{blankLabel(name)}</Label>
              <Input
                id={`blank-${name}`} value={answers[name] ?? ''} disabled={disabled} maxLength={300}
                onChange={(e) => setAnswers((old) => ({ ...old, [name]: e.target.value }))}
              />
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <Button type="submit" size="sm" disabled={disabled || answered === 0}>
            <CheckCircle2 aria-hidden /> {answered > 1 ? `Fill in ${answered} blanks` : 'Fill in'}
          </Button>
          <span className="text-xs text-muted-foreground tabular-nums">{answered} of {blanks.length} answered</span>
        </div>
      </form>
      )}
    </section>
  );
};

export default BlanksPanel;
