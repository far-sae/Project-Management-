// A person's booking page (/book/<link name>) and a booking's own private
// page (/booked/<private link>). Both are public and need no sign-in: a lead
// picks a free time, says who they are, and the meeting is in the CRM; with
// the private link they move or cancel it. They talk to
// /api/lead-form?booking=... only, which hands out the page's words and the
// free times and nothing else.
//
// Everything a visitor typed, and everything the page's owner wrote, is shown
// as text. The only link made from data is the meeting link, and only when it
// is a plain https address.
//
// What a visitor fills in is the page owner's choice (BookingFields): the
// name and the email always, then the fields and questions the owner asked
// for. A field that is needed and empty is said at that field before anything
// is sent, and the server checks it all again.
//
// Motion (a visitor sees this once in a while, so a little is welcome): each
// step comes in with a short rise and fade, the free times one after another,
// and the tick lands when the booking is made. Buttons give under the finger.
// Transform and opacity only; with "reduce motion" everything only fades.
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CalendarPlus, Check, Clock, Copy, Loader2, Phone, Video } from 'lucide-react';
import { BookingFields, NO_VALUES, fieldId, type FieldProblem, type FieldValues } from '@/components/booking/BookingFields';
import { TimePicker, PRESS, timeLabel, visitorTimeZone } from '@/components/booking/TimePicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { bookTime, cancelBooking, downloadCalendarFile, moveBooking, readBooking, readBookingPage, whereWords } from '@/lib/bookingSend';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { cleanForm, phoneState, readAnswers } from '../../api/_booking/shared/form';
import { dayWords } from '../../api/_booking/shared/slots';
import {
  BOOKING_FAILED_MESSAGE, BOOKING_GONE_MESSAGE, EMAIL_MAX, NAME_MAX, PAGE_GONE_MESSAGE, SLOT_NOT_FREE_MESSAGE, SLOT_TAKEN_MESSAGE,
  isJoinLink, managePath, type BookingRequest, type BookingView, type LocationKind, type PublicPage,
} from '../../api/_booking/shared/types';

/** The page behind every booking screen: one narrow column, phone first. */
const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <main className="flex min-h-screen items-start justify-center bg-background px-3 py-5 text-foreground sm:px-4 sm:py-10">
    <div className="w-full max-w-md">{children}</div>
  </main>
);

const Card: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <div className={cn('rounded-xl border border-border bg-card p-4 sm:p-6', className)}>{children}</div>
);

const Waiting: React.FC = () => (
  <p className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading…
  </p>
);

const Gone: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p role="alert" className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">{children}</p>
);

/** "Wednesday 16 December 2026, 10:00 – 10:30" in the reader's zone. */
const whenWords = (start: string, minutes: number, timeZone: string): string => {
  const ms = Date.parse(start);
  return `${dayWords(ms, timeZone)}, ${timeLabel(ms, timeZone)} – ${timeLabel(ms + minutes * 60_000, timeZone)}`;
};

/** Who the meeting is with, and what it is: the top of every screen. */
const Heading: React.FC<{ hostName: string; title: string; minutes: number; location: LocationKind; intro?: string }> = ({ hostName, title, minutes, location, intro }) => (
  <header className="flex flex-col gap-2">
    {hostName && <p className="text-sm font-medium text-muted-foreground">{hostName}</p>}
    <h1 className="text-balance text-xl font-semibold tracking-tight">{title}</h1>
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
      <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4" aria-hidden />{minutes} minutes</span>
      <span className="inline-flex items-center gap-1.5">
        {location === 'phone' ? <Phone className="h-4 w-4" aria-hidden /> : <Video className="h-4 w-4" aria-hidden />}
        {location === 'phone' ? 'Phone call' : 'Video call'}
      </span>
    </p>
    {intro && <p className="whitespace-pre-line text-pretty text-sm text-muted-foreground">{intro}</p>}
  </header>
);

/** A booking as its owner reads it: when, where, and the calendar file. */
const BookingSummary: React.FC<{ booking: BookingView; timeZone: string }> = ({ booking, timeZone }) => (
  <dl className="flex flex-col gap-3 rounded-lg border border-border bg-background p-4 text-sm">
    <div>
      <dt className="text-xs font-medium text-muted-foreground">When</dt>
      <dd className="font-medium">{whenWords(booking.start, booking.durationMinutes, timeZone)}</dd>
      <dd className="text-xs text-muted-foreground">{timeZone}</dd>
    </div>
    <div>
      <dt className="text-xs font-medium text-muted-foreground">Where</dt>
      <dd>{whereWords(booking)}</dd>
      {/* A link only when it is a plain https address; anything else is never made clickable. */}
      {booking.link && isJoinLink(booking.link) && (
        <dd><a href={booking.link} target="_blank" rel="noopener noreferrer" className="break-all text-primary underline-offset-4 hover:underline">{booking.link}</a></dd>
      )}
    </div>
  </dl>
);

/** The way into a video call in TaskCalendar: one button, for a booking that has its own join link. */
const JoinCall: React.FC<{ booking: BookingView }> = ({ booking }) =>
  booking.location === 'video' && booking.status === 'booked' && booking.link && isJoinLink(booking.link) ? (
    <div className="flex flex-col gap-1.5">
      <Button asChild size="lg" className={cn('w-full', PRESS)}>
        <a href={booking.link} target="_blank" rel="noopener noreferrer"><Video aria-hidden />Join the video call</a>
      </Button>
      <p className="text-center text-xs text-muted-foreground">Open it when the meeting starts. {booking.hostName || 'The other person'} lets you in.</p>
    </div>
  ) : null;

const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

type Step = 'time' | 'details' | 'done';

export const BookingPage: React.FC = () => {
  const { slug = '' } = useParams();
  const formId = useId();
  const [page, setPage] = useState<PublicPage | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [timeZone, setTimeZone] = useState(visitorTimeZone);
  const [step, setStep] = useState<Step>('time');
  const [start, setStart] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  /** The fields the page's owner chose: the phone, the company, what the meeting is about, their own questions. */
  const [values, setValues] = useState<FieldValues>(NO_VALUES);
  /** A field that is needed and empty (or too long): said at the field. */
  const [fieldProblem, setFieldProblem] = useState<FieldProblem | null>(null);
  /** A field people never see. Whatever fills it in is not a person. */
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<{ booking: BookingView; token: string; emailed: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setPage(await readBookingPage(slug));
    } catch (err) {
      setGone(publicMessage(err, PAGE_GONE_MESSAGE));
    }
  }, [slug]);

  useEffect(() => {
    setPage(null);
    setGone(null);
    void load();
  }, [load]);

  // An answer from a server that does not send the form yet is read as a page with its plain questions.
  const form = useMemo(() => cleanForm(page?.form, (page as { questions?: unknown } | null)?.questions), [page]);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!start || !page) return;
    // The same check the server makes, made here first so the reader is taken to the field.
    const filled = readAnswers(form, page.location, values);
    if (!filled.ok) {
      setFieldProblem({ field: filled.field, message: filled.message });
      setProblem(null);
      document.getElementById(fieldId(formId, filled.field))?.focus();
      return;
    }
    setFieldProblem(null);
    setBusy(true);
    setProblem(null);
    try {
      // Only what the page asks for is sent.
      const request: BookingRequest = {
        start, name, email,
        ...(phoneState(form, page.location) !== 'hidden' ? { phone: values.phone } : {}),
        ...(form.company !== 'hidden' ? { company: values.company } : {}),
        ...(form.about !== 'hidden' ? { about: values.about } : {}),
        answers: Object.fromEntries(form.questions.map((q) => [q.id, values.answers[q.id] ?? ''])),
        timeZone, website,
      };
      const reply = await bookTime(slug, request);
      setDone({ booking: reply.booking, token: reply.token, emailed: reply.emailed });
      setStep('done');
    } catch (err) {
      const sentence = publicMessage(err, BOOKING_FAILED_MESSAGE);
      setProblem(sentence);
      // The time went while they were typing: back to the times, read again, with what they typed kept.
      if (sentence === SLOT_TAKEN_MESSAGE || sentence === SLOT_NOT_FREE_MESSAGE) {
        setStart(null);
        setStep('time');
        void load();
      }
    } finally {
      setBusy(false);
    }
  };

  if (gone) return <Shell><Gone>{gone}</Gone></Shell>;
  if (!page) return <Shell><Waiting /></Shell>;

  const manageUrl = done ? `${window.location.origin}${managePath(done.token)}` : '';

  return (
    <Shell>
      <Card className="flex flex-col gap-5">
        {step !== 'done' && <Heading hostName={page.hostName} title={page.title} minutes={page.durationMinutes} location={page.location} intro={step === 'time' ? page.intro : undefined} />}

        {step === 'time' && (
          <div key="time" className="ai-rise-sm flex flex-col gap-4">
            {problem && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive-soft px-3 py-2 text-sm text-destructive-soft-foreground">{problem}</p>}
            <TimePicker
              slots={page.slots}
              timeZone={timeZone}
              onTimeZone={setTimeZone}
              hostTimeZone={page.timeZone}
              hostName={page.hostName}
              selected={start}
              onSelect={(picked) => { setStart(picked); setProblem(null); }}
            />
            {start && (
              // The rise is on the wrapper: an animation that has ended still holds the transform, and the button needs its own to give when pressed.
              <div className="ai-rise-sm">
                <Button size="lg" className={cn('w-full', PRESS)} onClick={() => setStep('details')}>
                  Next: your details
                </Button>
              </div>
            )}
          </div>
        )}

        {step === 'details' && start && (
          <form key="details" onSubmit={send} className="ai-rise-sm flex flex-col gap-4" noValidate>
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2.5">
              <p className="min-w-0 text-sm">
                <span className="block font-medium">{whenWords(start, page.durationMinutes, timeZone)}</span>
                <span className="block text-xs text-muted-foreground">{timeZone}</span>
              </p>
              <Button type="button" variant="ghost" size="sm" className={PRESS} disabled={busy} onClick={() => { setStep('time'); setProblem(null); }}>Change</Button>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${formId}-name`}>Your name<span className="text-destructive" title="Needed"> *<span className="sr-only"> (needed)</span></span></Label>
              <Input id={`${formId}-name`} className="text-base md:text-sm" autoComplete="name" required aria-required maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${formId}-email`}>Email<span className="text-destructive" title="Needed"> *<span className="sr-only"> (needed)</span></span></Label>
              <Input id={`${formId}-email`} className="text-base md:text-sm" type="email" inputMode="email" autoComplete="email" required aria-required maxLength={EMAIL_MAX} value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} />
            </div>
            <BookingFields
              form={form}
              location={page.location}
              hostName={page.hostName}
              values={values}
              onChange={(next) => { setValues(next); setFieldProblem(null); }}
              problem={fieldProblem}
              disabled={busy}
              idPrefix={formId}
            />
            <p className="text-xs text-muted-foreground"><span className="text-destructive" aria-hidden>*</span> Needed to book.</p>
            {/* Off-screen, out of the tab order and hidden from screen readers: only a robot fills it. */}
            <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
              <label>
                Website
                <input tabIndex={-1} autoComplete="off" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} />
              </label>
            </div>
            {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
            <Button type="submit" size="lg" className={cn('w-full', PRESS)} disabled={busy || !name.trim() || !email.trim() || (page.location === 'phone' && !values.phone.trim())}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}Book meeting
            </Button>
          </form>
        )}

        {step === 'done' && done && (
          <div key="done" role="status" className="ai-rise-sm flex flex-col gap-4">
            <div className="flex flex-col items-center gap-3 text-center">
              <span className="ai-pop grid h-12 w-12 place-items-center rounded-full bg-success text-success-foreground" style={{ animationDelay: '120ms' }}>
                <Check className="h-6 w-6" strokeWidth={3} aria-hidden />
              </span>
              <div>
                <h1 className="text-xl font-semibold tracking-tight">You are booked</h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  {done.booking.title}{done.booking.hostName ? ` with ${done.booking.hostName}` : ''}
                </p>
              </div>
            </div>
            <BookingSummary booking={done.booking} timeZone={timeZone} />
            <JoinCall booking={done.booking} />
            {done.emailed && <p className="text-center text-sm text-muted-foreground">A confirmation is on its way to {email.trim()}.</p>}
            <Button variant="outline" size="lg" className={cn('w-full', PRESS)} onClick={() => downloadCalendarFile(done.booking)}>
              <CalendarPlus aria-hidden />Add to calendar
            </Button>
            <div className="rounded-lg border border-dashed border-border p-3 text-sm">
              <p className="font-medium">Need another time?</p>
              <p className="mt-0.5 text-muted-foreground">Keep this private link. With it you can pick another time or cancel.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button asChild variant="secondary" size="sm" className={PRESS}><Link to={managePath(done.token)}>Change or cancel</Link></Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className={PRESS}
                  onClick={async () => { if (await copyText(manageUrl)) { setCopied(true); window.setTimeout(() => setCopied(false), 2000); } }}
                >
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? 'Copied' : 'Copy link'}
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>
    </Shell>
  );
};

type Doing = 'look' | 'move' | 'cancel';

/** One booking, for the person who made it: /booked/<private link>. */
export const BookedPage: React.FC = () => {
  const { token = '' } = useParams();
  const [booking, setBooking] = useState<BookingView | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [timeZone, setTimeZone] = useState(visitorTimeZone);
  const [doing, setDoing] = useState<Doing>('look');
  const [page, setPage] = useState<PublicPage | null>(null);
  const [start, setStart] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** What just happened, said once: "moved" or "cancelled". */
  const [news, setNews] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setBooking(null);
    setGone(null);
    readBooking(token)
      .then((found) => { if (live) setBooking(found); })
      .catch((err) => { if (live) setGone(publicMessage(err, BOOKING_GONE_MESSAGE)); });
    return () => { live = false; };
  }, [token]);

  const openTimes = async () => {
    if (!booking?.slug) return;
    setProblem(null);
    setStart(null);
    setDoing('move');
    setPage(null);
    try {
      setPage(await readBookingPage(booking.slug, token));
    } catch (err) {
      setProblem(publicMessage(err, PAGE_GONE_MESSAGE));
      setDoing('look');
    }
  };

  const move = async () => {
    if (!start) return;
    setBusy(true);
    setProblem(null);
    try {
      const reply = await moveBooking(token, start, timeZone);
      setBooking(reply.booking);
      setNews(reply.emailed ? 'Your meeting has a new time. A new confirmation is on its way.' : 'Your meeting has a new time.');
      setDoing('look');
    } catch (err) {
      const sentence = publicMessage(err, BOOKING_FAILED_MESSAGE);
      setProblem(sentence);
      if (sentence === SLOT_TAKEN_MESSAGE || sentence === SLOT_NOT_FREE_MESSAGE) void openTimes().then(() => setProblem(sentence));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const reply = await cancelBooking(token);
      setBooking(reply.booking);
      setNews(null);
      setDoing('look');
    } catch (err) {
      setProblem(publicMessage(err, BOOKING_FAILED_MESSAGE));
    } finally {
      setBusy(false);
    }
  };

  if (gone) return <Shell><Gone>{gone}</Gone></Shell>;
  if (!booking) return <Shell><Waiting /></Shell>;

  const cancelled = booking.status === 'cancelled';

  return (
    <Shell>
      <Card className="flex flex-col gap-5">
        <Heading hostName={booking.hostName} title={booking.title} minutes={booking.durationMinutes} location={booking.location} />

        {doing === 'look' && (
          <div key="look" className="ai-rise-sm flex flex-col gap-4">
            {news && <p role="status" className="rounded-md border border-success/30 bg-success-soft px-3 py-2 text-sm text-success-soft-foreground">{news}</p>}
            {cancelled ? (
              <p role="status" className="rounded-lg border border-border bg-muted/40 p-4 text-center text-sm">
                <span className="block font-medium">This meeting was cancelled.</span>
                <span className="mt-1 block text-muted-foreground">It was planned for {whenWords(booking.start, booking.durationMinutes, timeZone)}.</span>
              </p>
            ) : (
              <BookingSummary booking={booking} timeZone={timeZone} />
            )}
            <JoinCall booking={booking} />
            {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
            {!cancelled && (
              <Button variant="outline" size="lg" className={cn('w-full', PRESS)} onClick={() => downloadCalendarFile(booking)}>
                <CalendarPlus aria-hidden />Add to calendar
              </Button>
            )}
            {booking.canChange && (
              <div className="flex flex-col gap-2 sm:flex-row">
                {booking.slug && <Button size="lg" className={cn('flex-1', PRESS)} onClick={() => void openTimes()}>Pick another time</Button>}
                <Button variant="ghost" size="lg" className={cn('flex-1 text-destructive hover:text-destructive', PRESS)} onClick={() => { setProblem(null); setDoing('cancel'); }}>Cancel meeting</Button>
              </div>
            )}
            {cancelled && booking.slug && (
              <Button asChild size="lg" className={cn('w-full', PRESS)}><Link to={`/book/${booking.slug}`}>Book a new time</Link></Button>
            )}
          </div>
        )}

        {doing === 'cancel' && (
          <div key="cancel" className="ai-rise-sm flex flex-col gap-4">
            <p className="text-sm">
              <span className="block font-medium">Cancel this meeting?</span>
              <span className="mt-1 block text-muted-foreground">{whenWords(booking.start, booking.durationMinutes, timeZone)}. {booking.hostName || 'The other person'} will be told.</span>
            </p>
            {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <Button variant="destructive" size="lg" className={cn('flex-1', PRESS)} disabled={busy} onClick={() => void cancel()}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}Yes, cancel it
              </Button>
              <Button variant="outline" size="lg" className={cn('flex-1', PRESS)} disabled={busy} onClick={() => setDoing('look')}>Keep it</Button>
            </div>
          </div>
        )}

        {doing === 'move' && (
          <div key="move" className="ai-rise-sm flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">Now: {whenWords(booking.start, booking.durationMinutes, timeZone)}</p>
            {problem && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive-soft px-3 py-2 text-sm text-destructive-soft-foreground">{problem}</p>}
            {!page ? <Waiting /> : (
              <TimePicker
                slots={page.slots.filter((slot) => slot !== booking.start)}
                timeZone={timeZone}
                onTimeZone={setTimeZone}
                hostTimeZone={page.timeZone}
                hostName={page.hostName}
                selected={start}
                onSelect={(picked) => { setStart(picked); setProblem(null); }}
              />
            )}
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <Button size="lg" className={cn('flex-1', PRESS)} disabled={busy || !start} onClick={() => void move()}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}Move to this time
              </Button>
              <Button variant="outline" size="lg" className={cn('flex-1', PRESS)} disabled={busy} onClick={() => setDoing('look')}>Back</Button>
            </div>
          </div>
        )}
      </Card>
    </Shell>
  );
};

export default BookingPage;
