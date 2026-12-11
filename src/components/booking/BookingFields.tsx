// The fields of a booking page that its owner chose: the phone number, the
// company, what the meeting is about, and the owner's own questions (a short
// text, a long text, one choice, yes or no). Each is asked, needed or left
// out as the page says; the name and the email are the page's own and are
// not in here.
//
// Everything shown is somebody else's words (the owner's labels and choices):
// it is text, never a page. What a booker types is checked on the page with
// the same rules the server uses (api/_booking/shared/form), and the server
// checks again.
//
// No motion here: this is a form people fill in, and a field that moves while
// they type is in the way. A problem is said at its field, at once.
import React from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { phoneState } from '../../../api/_booking/shared/form';
import {
  ABOUT_LABEL, ANSWER_MAX, COMPANY_LABEL, COMPANY_MAX, PHONE_MAX, SHORT_ANSWER_MAX,
  type BookingForm, type FormQuestion, type LocationKind,
} from '../../../api/_booking/shared/types';

export type FieldValues = { phone: string; company: string; about: string; answers: Record<string, string> };
export const NO_VALUES: FieldValues = { phone: '', company: '', about: '', answers: {} };

/** What is wrong with one field, said at that field. */
export type FieldProblem = { field: string; message: string };

/** The id of a field's own box (or, for a choice, its group), so a problem can take the reader to it. */
export const fieldId = (prefix: string, field: string): string => `${prefix}-f-${field}`;

/** 16px text on a phone: anything smaller makes iOS zoom the page. */
const TEXT = 'text-base md:text-sm';

/** After a label: a star for a field that is needed, "(optional)" for one that is not. */
const Mark: React.FC<{ required: boolean }> = ({ required }) =>
  required
    ? <span className="text-destructive" title="Needed"> *<span className="sr-only"> (needed)</span></span>
    : <span className="font-normal text-muted-foreground"> (optional)</span>;

const Problem: React.FC<{ id: string; problem: FieldProblem | null; field: string }> = ({ id, problem, field }) =>
  problem?.field === field ? <p id={`${id}-problem`} role="alert" className="text-sm text-destructive">{problem.message}</p> : null;

interface Props {
  form: BookingForm;
  location: LocationKind;
  hostName: string;
  values: FieldValues;
  onChange: (values: FieldValues) => void;
  problem: FieldProblem | null;
  disabled?: boolean;
  /** Unique on the page: the fields' ids start with it. */
  idPrefix: string;
}

export const BookingFields: React.FC<Props> = ({ form, location, hostName, values, onChange, problem, disabled, idPrefix }) => {
  const phone = phoneState(form, location);
  const wrong = (field: string) => problem?.field === field;
  const described = (field: string, id: string) => (wrong(field) ? `${id}-problem` : undefined);
  const answer = (question: FormQuestion, value: string) => onChange({ ...values, answers: { ...values.answers, [question.id]: value } });

  return (
    <>
      {phone !== 'hidden' && (() => {
        const id = fieldId(idPrefix, 'phone');
        return (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id}>Phone<Mark required={phone === 'required'} /></Label>
            <Input
              id={id} className={TEXT} type="tel" inputMode="tel" autoComplete="tel" required={phone === 'required'} aria-required={phone === 'required'}
              aria-invalid={wrong('phone') || undefined} aria-describedby={described('phone', id)} maxLength={PHONE_MAX}
              value={values.phone} onChange={(e) => onChange({ ...values, phone: e.target.value })} disabled={disabled}
            />
            {location === 'phone' && <p className="text-xs text-muted-foreground">{hostName || 'We'} will ring you on this number.</p>}
            <Problem id={id} problem={problem} field="phone" />
          </div>
        );
      })()}

      {form.company !== 'hidden' && (() => {
        const id = fieldId(idPrefix, 'company');
        return (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{COMPANY_LABEL}<Mark required={form.company === 'required'} /></Label>
            <Input
              id={id} className={TEXT} autoComplete="organization" aria-required={form.company === 'required'}
              aria-invalid={wrong('company') || undefined} aria-describedby={described('company', id)} maxLength={COMPANY_MAX}
              value={values.company} onChange={(e) => onChange({ ...values, company: e.target.value })} disabled={disabled}
            />
            <Problem id={id} problem={problem} field="company" />
          </div>
        );
      })()}

      {form.about !== 'hidden' && (() => {
        const id = fieldId(idPrefix, 'about');
        return (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{ABOUT_LABEL}<Mark required={form.about === 'required'} /></Label>
            <Textarea
              id={id} className={TEXT} rows={3} aria-required={form.about === 'required'}
              aria-invalid={wrong('about') || undefined} aria-describedby={described('about', id)} maxLength={ANSWER_MAX}
              value={values.about} onChange={(e) => onChange({ ...values, about: e.target.value })} disabled={disabled}
            />
            <Problem id={id} problem={problem} field="about" />
          </div>
        );
      })()}

      {form.questions.map((question) => {
        const id = fieldId(idPrefix, question.id);
        const value = values.answers[question.id] ?? '';
        if (question.kind === 'choice' || question.kind === 'yesno') {
          const options = question.kind === 'yesno' ? ['Yes', 'No'] : question.options;
          return (
            // A group of its own, named by the question: a screen reader says the question before each choice.
            <fieldset key={question.id} id={id} tabIndex={-1} aria-invalid={wrong(question.id) || undefined} aria-describedby={described(question.id, id)} className="flex flex-col gap-2 outline-none" disabled={disabled}>
              <legend className="mb-1.5 text-sm font-medium leading-none">{question.label}<Mark required={question.required} /></legend>
              <div className={cn('flex gap-2', question.kind === 'yesno' ? 'flex-row' : 'flex-col')}>
                {options.map((option) => (
                  <label
                    key={option}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-sm transition-colors md:min-h-9',
                      question.kind === 'yesno' && 'flex-1',
                      value === option ? 'border-primary bg-primary/5' : 'border-border bg-background hover:border-primary/60',
                    )}
                  >
                    <input type="radio" className="h-4 w-4 shrink-0 accent-primary" name={id} value={option} checked={value === option} onChange={() => answer(question, option)} />
                    <span className="min-w-0 break-words">{option}</span>
                  </label>
                ))}
              </div>
              {!question.required && value && (
                <button type="button" className="self-start text-xs text-muted-foreground underline-offset-4 hover:underline" onClick={() => answer(question, '')}>
                  Clear my answer
                </button>
              )}
              <Problem id={id} problem={problem} field={question.id} />
            </fieldset>
          );
        }
        const shared = {
          id, className: TEXT, 'aria-required': question.required, 'aria-invalid': wrong(question.id) || undefined, 'aria-describedby': described(question.id, id), disabled,
        };
        return (
          <div key={question.id} className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{question.label}<Mark required={question.required} /></Label>
            {question.kind === 'long'
              ? <Textarea {...shared} rows={3} maxLength={ANSWER_MAX} value={value} onChange={(e) => answer(question, e.target.value)} />
              : <Input {...shared} maxLength={SHORT_ANSWER_MAX} value={value} onChange={(e) => answer(question, e.target.value)} />}
            <Problem id={id} problem={problem} field={question.id} />
          </div>
        );
      })}
    </>
  );
};

export default BookingFields;
