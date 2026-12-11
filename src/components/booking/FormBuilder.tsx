// What people fill in when they book: the person who sends the link chooses.
//
//   - The name and the email are always asked and always needed.
//   - Phone, Company and "What is this meeting about?" are each Required,
//     Optional or Hidden.
//   - Up to eight questions of the person's own: a short text, a long text,
//     one choice from a list, or yes / no; each Required or Optional. They
//     can be moved up and down, and removed.
//
// With `plain` (the database does not have the form yet, migration 281) only
// the questions' own words can be set, up to three, as before.
//
// Motion. This is a working tool, so nothing moves for show. Two things do,
// each for a reason:
//   - A question that was just added comes in with the shared short rise
//     (`ai-rise-sm`): the list grew, and the eye is taken to the new row.
//   - A question that is moved is seen going to its new place (200ms, the
//     strong ease-in-out for things that move on screen, transform only), so
//     the reader does not lose which row went where. The pressed button keeps
//     the focus, so it can be pressed again.
// With "reduce motion" neither happens: rows are simply in their new place.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { moveQuestion, newQuestionId } from '../../../api/_booking/shared/form';
import {
  ABOUT_LABEL, COMPANY_LABEL, OLD_QUESTIONS_AT_MOST, OPTION_MAX, OPTIONS_AT_MOST, QUESTION_MAX, QUESTIONS_AT_MOST,
  type BookingForm, type FieldState, type FormQuestion, type LocationKind, type QuestionKind,
} from '../../../api/_booking/shared/types';

const SELECT = 'h-11 md:h-9 rounded-md border border-input bg-background px-2 text-sm';

const STATES: Array<{ value: FieldState; label: string }> = [
  { value: 'required', label: 'Required' }, { value: 'optional', label: 'Optional' }, { value: 'hidden', label: 'Hidden' },
];
const KINDS: Array<{ value: QuestionKind; label: string }> = [
  { value: 'short', label: 'Short text' }, { value: 'long', label: 'Long text' }, { value: 'choice', label: 'One choice' }, { value: 'yesno', label: 'Yes or no' },
];

/** How a row moves to its new place: the strong ease-in-out for movement on screen. */
const MOVE = { duration: 200, easing: 'cubic-bezier(0.77, 0, 0.175, 1)' } as const;

const lessMotion = (): boolean => {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

interface Props {
  form: BookingForm;
  onChange: (form: BookingForm) => void;
  /** Where the meeting happens: a phone call always needs the phone number. */
  location: LocationKind;
  /** True while the database only knows plain questions: their words, up to three, and nothing else. */
  plain?: boolean;
}

/** One built-in field: its name on the left, Required / Optional / Hidden on the right. */
const BuiltIn: React.FC<{ name: string; hint?: string; children: React.ReactNode }> = ({ name, hint, children }) => (
  <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-2.5">
    <div className="min-w-0">
      <p className="text-sm font-medium">{name}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
    {children}
  </li>
);

const Always: React.FC<{ children: React.ReactNode }> = ({ children }) => <span className="text-sm text-muted-foreground">{children}</span>;

export const FormBuilder: React.FC<Props> = ({ form, onChange, location, plain = false }) => {
  const most = plain ? OLD_QUESTIONS_AT_MOST : QUESTIONS_AT_MOST;
  const questions = form.questions;
  /** The question that was just added: it alone comes in with the rise. */
  const [added, setAdded] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLLIElement>());
  /** Where each row was just before a move, and which button to give the focus back to. */
  const moved = useRef<{ tops: Map<string, number>; id: string; by: -1 | 1 } | null>(null);

  const setQuestion = (id: string, patch: Partial<FormQuestion>) => onChange({ ...form, questions: questions.map((q) => (q.id === id ? { ...q, ...patch } : q)) });

  const add = () => {
    const id = newQuestionId(questions);
    setAdded(id);
    onChange({ ...form, questions: [...questions, { id, label: '', kind: 'short', required: false, options: [] }] });
  };

  const move = (index: number, by: -1 | 1) => {
    // A row that React moves in the page would play its rise again: the rise is over once anything is moved.
    setAdded(null);
    moved.current = { tops: new Map([...rows.current].map(([id, el]) => [id, el.getBoundingClientRect().top])), id: questions[index].id, by };
    onChange({ ...form, questions: moveQuestion(questions, index, by) });
  };

  // After a move: each row that changed place starts where it was and goes to where it is (first, last, invert, play).
  useLayoutEffect(() => {
    const was = moved.current;
    if (!was) return;
    moved.current = null;
    const row = rows.current.get(was.id);
    // The same button again, so the row can be moved on; at the end of the list, the one that still works.
    const again = row?.querySelector<HTMLButtonElement>(`[data-move="${was.by}"]:not(:disabled)`) ?? row?.querySelector<HTMLButtonElement>('[data-move]:not(:disabled)');
    again?.focus({ preventScroll: true });
    if (lessMotion()) return;
    for (const [id, el] of rows.current) {
      const before = was.tops.get(id);
      if (before === undefined || typeof el.animate !== 'function') continue;
      const dy = before - el.getBoundingClientRect().top;
      if (dy) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], MOVE);
    }
  }, [questions]);

  return (
    <div className="flex flex-col gap-4 p-4">
      {!plain && (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label="Fields">
          <BuiltIn name="Name"><Always>Always required</Always></BuiltIn>
          <BuiltIn name="Email"><Always>Always required</Always></BuiltIn>
          <BuiltIn name="Phone" hint={location === 'phone' ? 'You ring them, so the number is always needed.' : undefined}>
            {location === 'phone' ? <Always>Always required for a phone call</Always> : (
              <select aria-label="Phone" className={SELECT} value={form.phone} onChange={(e) => onChange({ ...form, phone: e.target.value as FieldState })}>
                {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            )}
          </BuiltIn>
          <BuiltIn name={COMPANY_LABEL}>
            <select aria-label={COMPANY_LABEL} className={SELECT} value={form.company} onChange={(e) => onChange({ ...form, company: e.target.value as FieldState })}>
              {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </BuiltIn>
          <BuiltIn name={ABOUT_LABEL}>
            <select aria-label={ABOUT_LABEL} className={SELECT} value={form.about} onChange={(e) => onChange({ ...form, about: e.target.value as FieldState })}>
              {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </BuiltIn>
        </ul>
      )}

      <div className="flex flex-col gap-2">
        {!plain && <h3 className="text-sm font-medium">Your own questions <span className="font-normal text-muted-foreground">({questions.length} of {most})</span></h3>}
        {questions.length > 0 && (
          <ol className="flex flex-col gap-2" aria-label="Your own questions">
            {questions.map((question, i) => (
              <li
                key={question.id}
                ref={(el) => { if (el) rows.current.set(question.id, el); else rows.current.delete(question.id); }}
                className={cn('flex flex-col gap-2 rounded-md border border-border bg-background p-2.5', question.id === added && 'ai-rise-sm')}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {!plain && (
                    <div className="flex shrink-0 items-center">
                      <Button type="button" variant="ghost" size="icon" data-move="-1" aria-label={`Move question ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                        <ArrowUp aria-hidden />
                      </Button>
                      <Button type="button" variant="ghost" size="icon" data-move="1" aria-label={`Move question ${i + 1} down`} disabled={i === questions.length - 1} onClick={() => move(i, 1)}>
                        <ArrowDown aria-hidden />
                      </Button>
                    </div>
                  )}
                  <Input
                    aria-label={`Question ${i + 1}`}
                    className="min-w-0 flex-1 basis-56"
                    maxLength={QUESTION_MAX}
                    value={question.label}
                    // The row that was just added is the one being written: the typing starts there.
                    autoFocus={question.id === added}
                    onChange={(e) => setQuestion(question.id, { label: e.target.value })}
                    placeholder="What would you like to talk about?"
                  />
                  {!plain && (
                    <>
                      <select
                        aria-label={`Kind of answer for question ${i + 1}`}
                        className={SELECT}
                        value={question.kind}
                        onChange={(e) => setQuestion(question.id, { kind: e.target.value as QuestionKind })}
                      >
                        {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                      </select>
                      <select
                        aria-label={`Question ${i + 1} is required or optional`}
                        className={SELECT}
                        value={question.required ? 'required' : 'optional'}
                        onChange={(e) => setQuestion(question.id, { required: e.target.value === 'required' })}
                      >
                        <option value="required">Required</option>
                        <option value="optional">Optional</option>
                      </select>
                    </>
                  )}
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove question ${i + 1}`} onClick={() => onChange({ ...form, questions: questions.filter((q) => q.id !== question.id) })}>
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                {!plain && question.kind === 'choice' && (
                  <div className="flex flex-col gap-1.5 md:pl-[5.25rem]">
                    <Textarea
                      aria-label={`Choices for question ${i + 1}`}
                      rows={Math.min(6, Math.max(3, question.options.length + 1))}
                      value={question.options.join('\n')}
                      onChange={(e) => setQuestion(question.id, { options: e.target.value.split('\n').slice(0, OPTIONS_AT_MOST).map((o) => o.slice(0, OPTION_MAX)) })}
                      placeholder={'Website\nOnline shop\nSomething else'}
                    />
                    <p className="text-xs text-muted-foreground">One choice on each line, up to {OPTIONS_AT_MOST}. People pick one.</p>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        {questions.length < most ? (
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={add}>
            <Plus aria-hidden />Add a question
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">That is the most questions a page can ask.</p>
        )}
      </div>
    </div>
  );
};

export default FormBuilder;
