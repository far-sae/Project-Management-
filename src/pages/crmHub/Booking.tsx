// The set-up of a person's booking page (/crm/booking). Each person has their
// own page in each workspace: people open its link, pick a free time, and the
// meeting is in the CRM (a lead, a follow-up, a line on the lead's timeline).
//
// The page follows the selected workspace. It is saved by the person
// themself; nobody else can change it. The meetings booked on it are listed
// at the bottom and can be cancelled from there.
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, Plus, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { TimePicker } from '@/components/booking/TimePicker';
import { PageHeader } from '@/components/common/PageHeader';
import { SetupHint } from '@/components/common/SetupHint';
import { useCrmMailboxes } from '@/components/crmHub/email/FromMailboxField';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { fromChoices, timeZones } from '@/lib/crmEmail';
import { publicMessage } from '@/lib/publicError';
import {
  BOOKING_NOT_SET_UP_MESSAGE, bookingUrl, cancelBookingFromCrm, getMyBookingPage, listUpcomingBookings, newBookingPage, saveBookingPage,
  type Booking, type BookingPage, type BookingPageInput,
} from '@/services/supabase/crmHub/booking';
import { cleanHours, clockOf, freeSlots, minutesOf, rangeWords } from '../../../api/_booking/shared/slots';
import {
  INTRO_MAX, LINK_MAX, MEETING_LENGTHS, QUESTION_MAX, QUESTIONS_AT_MOST, RANGES_PER_DAY, SLUG_MESSAGE, SLUG_RULE, TITLE_MAX, bookingPath, isMeetingLink, slugFrom,
  type DayRange, type MeetingLength,
} from '../../../api/_booking/shared/types';

const FIELD = 'flex flex-col gap-1.5';
const SELECT = 'h-11 md:h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

/** Monday first on the screen; the number is the day as the page keeps it (0 is Sunday). */
const DAYS: Array<{ day: number; name: string }> = [
  { day: 1, name: 'Monday' }, { day: 2, name: 'Tuesday' }, { day: 3, name: 'Wednesday' }, { day: 4, name: 'Thursday' },
  { day: 5, name: 'Friday' }, { day: 6, name: 'Saturday' }, { day: 0, name: 'Sunday' },
];
const BUFFERS = [0, 5, 10, 15, 30, 45, 60];
const NOTICES: Array<{ minutes: number; label: string }> = [
  { minutes: 0, label: 'No notice' }, { minutes: 60, label: '1 hour' }, { minutes: 120, label: '2 hours' }, { minutes: 240, label: '4 hours' },
  { minutes: 480, label: '8 hours' }, { minutes: 1440, label: '1 day' }, { minutes: 2880, label: '2 days' }, { minutes: 4320, label: '3 days' },
];
const AHEAD = [7, 14, 30, 60, 90];

export const LINK_MESSAGE = 'Enter your meeting link, starting with https://';

/** One box of the page: a titled, bordered section. */
const Section: React.FC<{ title: string; description?: React.ReactNode; children: React.ReactNode }> = ({ title, description, children }) => (
  <section className="max-w-3xl overflow-hidden rounded-lg border border-border bg-background">
    <div className="flex min-h-11 flex-col justify-center border-b border-border px-4 py-2.5">
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      {description && <p className="mt-1 text-pretty text-xs text-muted-foreground">{description}</p>}
    </div>
    {children}
  </section>
);

/** A saved page as the form holds it: every field in the form's own order, without the id. */
const inputOf = (page: BookingPage): BookingPageInput => ({
  slug: page.slug, enabled: page.enabled, title: page.title, intro: page.intro, durationMinutes: page.durationMinutes, timeZone: page.timeZone, hours: page.hours,
  bufferMinutes: page.bufferMinutes, noticeMinutes: page.noticeMinutes, maxDays: page.maxDays, questions: page.questions, locationKind: page.locationKind,
  locationDetail: page.locationDetail, confirmEmail: page.confirmEmail, notifyEmail: page.notifyEmail,
});

/** The stretch "More hours" adds after the last one: an hour later, two hours long, so the two do not run into one. */
export function nextStretch(last: DayRange): DayRange {
  const from = Math.min((minutesOf(last.to) ?? 17 * 60) + 60, 21 * 60);
  return { from: clockOf(from), to: clockOf(Math.min(from + 120, 23 * 60 + 45)) };
}

const browserTimeZone = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
};

export const CrmBookingPage: React.FC = () => {
  const id = useId();
  const { user } = useAuth();
  const { organization } = useOrganization();
  const { selected } = useSelectedWorkspace();
  const workspaceId = selected?.workspaceId ?? null;
  const organizationId = organization?.organizationId ?? null;
  const userId = user?.userId ?? null;

  const [ready, setReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<BookingPage | null>(null);
  const [form, setForm] = useState<BookingPageInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [cancelling, setCancelling] = useState<Booking | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const mailboxes = useCrmMailboxes(workspaceId);

  const firstSlug = useMemo(() => slugFrom(user?.displayName || (user?.email ?? '').split('@')[0] || ''), [user?.displayName, user?.email]);

  const load = useCallback(async () => {
    if (!workspaceId || !userId) return;
    setLoading(true);
    setProblem(null);
    try {
      const [got, booked] = await Promise.all([getMyBookingPage(workspaceId, userId), listUpcomingBookings(workspaceId)]);
      setReady(got.ready);
      setSaved(got.page);
      if (got.page) {
        setForm(inputOf(got.page));
      } else {
        setForm(newBookingPage(firstSlug, browserTimeZone()));
      }
      setBookings(booked);
    } catch (error) {
      setProblem(publicMessage(error, 'Your booking page could not be loaded. Please try again.'));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, userId, firstSlug]);

  // Another workspace: its own page.
  useEffect(() => { void load(); }, [load]);

  const set = <K extends keyof BookingPageInput>(key: K, value: BookingPageInput[K]) => setForm((old) => (old ? { ...old, [key]: value } : old));

  const setRange = (day: number, index: number, patch: Partial<DayRange>) =>
    setForm((old) => {
      if (!old) return old;
      const hours = old.hours.map((ranges) => ranges.map((r) => ({ ...r })));
      hours[day][index] = { ...hours[day][index], ...patch };
      return { ...old, hours };
    });
  const setDayRanges = (day: number, ranges: DayRange[]) =>
    setForm((old) => (old ? { ...old, hours: old.hours.map((r, d) => (d === day ? ranges : r)) } : old));

  const slug = form?.slug.trim().toLowerCase() ?? '';
  const slugOk = SLUG_RULE.test(slug);
  const linkOk = !form || form.locationKind !== 'link' || isMeetingLink(form.locationDetail.trim());
  const dirty = useMemo(() => {
    if (!form) return false;
    if (!saved) return true;
    return JSON.stringify(inputOf(saved)) !== JSON.stringify(form);
  }, [form, saved]);

  const save = async () => {
    if (!form || !workspaceId || !organizationId || !userId) return;
    if (!slugOk) { setProblem(SLUG_MESSAGE); return; }
    if (!linkOk) { setProblem(LINK_MESSAGE); return; }
    setSaving(true);
    setProblem(null);
    try {
      const page = await saveBookingPage({ organizationId, workspaceId, userId }, saved?.id ?? null, { ...form, hours: cleanHours(form.hours) });
      setSaved(page);
      setForm(inputOf(page));
      toast.success(page.enabled ? 'Saved. Your booking page is on.' : 'Saved. Switch the page on when you are ready.');
    } catch (error) {
      setProblem(publicMessage(error, 'Your booking page could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const link = saved ? bookingUrl(saved.slug) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // The clipboard is blocked here: hand the link over so it can be copied by hand.
      toast.message('Your booking link', { description: link, duration: 60_000 });
    }
  };

  const cancel = async () => {
    if (!cancelling) return;
    setCancelBusy(true);
    try {
      const out = await cancelBookingFromCrm(cancelling.id);
      toast.success(out.emailed ? `Cancelled. ${cancelling.name} was told by email.` : `Cancelled. No email went to ${cancelling.name}: please tell them yourself.`);
      setCancelling(null);
      setBookings((old) => old.filter((b) => b.id !== cancelling.id));
    } catch (error) {
      toast.error(publicMessage(error, 'The booking could not be cancelled. Please try again.'));
    } finally {
      setCancelBusy(false);
    }
  };

  // What a visitor would be offered with these settings, before anything busy is taken out.
  const preview = useMemo(() => {
    if (!form) return [];
    const rules = { timeZone: form.timeZone, hours: form.hours, durationMinutes: form.durationMinutes, bufferMinutes: form.bufferMinutes, noticeMinutes: form.noticeMinutes, maxDays: form.maxDays };
    return freeSlots(rules, [], new Date()).map((ms) => new Date(ms).toISOString());
  }, [form]);
  const [previewZone, setPreviewZone] = useState(browserTimeZone);
  const [previewPick, setPreviewPick] = useState<string | null>(null);

  const sender = fromChoices(mailboxes)[0]?.email ?? null;
  /** Whose meeting it is, for the owner and admins, who see everybody's. */
  const hostOf = (id: string): string => organization?.members?.find((m) => m.userId === id)?.displayName ?? '';

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-background">
      <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
        <PageHeader
          title="Booking page"
          description={
            <>
              People open your link, pick a free time, and the meeting is in your CRM. This is your own page for{' '}
              <span className="font-medium text-foreground">{selected?.name ?? 'this workspace'}</span>.
            </>
          }
          actions={saved && (
            <>
              <Button variant="outline" onClick={() => void copy()}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? 'Copied' : 'Copy link'}
              </Button>
              {saved.enabled && (
                <Button asChild variant="outline">
                  <a href={bookingPath(saved.slug)} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden />Open page</a>
                </Button>
              )}
            </>
          )}
        />

        {!ready ? (
          <p role="status" className="max-w-3xl rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
            <SetupHint>{BOOKING_NOT_SET_UP_MESSAGE}</SetupHint>
          </p>
        ) : loading || !form ? (
          <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading…
          </div>
        ) : (
          <form className="flex flex-col gap-6" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
            <Section title="Your link" description="Send it in an email, or copy it from a lead's page. Nobody can book while the page is off.">
              <div className="flex flex-col gap-4 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <Label htmlFor={`${id}-on`} className="text-sm font-medium">Booking page is on</Label>
                    <p className="text-xs text-muted-foreground">{form.enabled ? 'People with the link can book a time.' : 'Off: the link shows that the page is not available.'}</p>
                  </div>
                  <Switch id={`${id}-on`} checked={form.enabled} onCheckedChange={(on) => set('enabled', on)} />
                </div>
                <div className={FIELD}>
                  <Label htmlFor={`${id}-slug`}>Link name</Label>
                  <div className="flex max-w-xl items-stretch overflow-hidden rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-ring">
                    <span className="hidden shrink-0 items-center border-r border-input bg-muted px-2 text-xs text-muted-foreground sm:flex">{bookingUrl('')}</span>
                    <input
                      id={`${id}-slug`}
                      className="h-11 min-w-0 flex-1 bg-transparent px-2 text-sm outline-none md:h-9"
                      value={form.slug}
                      maxLength={40}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      aria-invalid={!slugOk}
                      aria-describedby={`${id}-slug-help`}
                      onChange={(e) => set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
                    />
                  </div>
                  <p id={`${id}-slug-help`} className={slugOk ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}>
                    {slugOk ? 'Small letters, numbers and dashes. If you change it, the old link stops working.' : SLUG_MESSAGE}
                  </p>
                </div>
              </div>
            </Section>

            <Section title="What people see">
              <div className="flex flex-col gap-4 p-4">
                <div className={FIELD}>
                  <Label htmlFor={`${id}-title`}>Title</Label>
                  <Input id={`${id}-title`} className="max-w-xl" maxLength={TITLE_MAX} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Intro call" />
                </div>
                <div className={FIELD}>
                  <Label htmlFor={`${id}-intro`}>Short text <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Textarea id={`${id}-intro`} className="max-w-xl" rows={3} maxLength={INTRO_MAX} value={form.intro} onChange={(e) => set('intro', e.target.value)} placeholder="What the meeting is for, in a line or two." />
                </div>
              </div>
            </Section>

            <Section title="The meeting">
              <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                <div className={FIELD}>
                  <Label htmlFor={`${id}-length`}>Length</Label>
                  <select id={`${id}-length`} className={SELECT} value={form.durationMinutes} onChange={(e) => set('durationMinutes', Number(e.target.value) as MeetingLength)}>
                    {MEETING_LENGTHS.map((m) => <option key={m} value={m}>{m} minutes</option>)}
                  </select>
                </div>
                <div className={FIELD}>
                  <Label htmlFor={`${id}-where`}>Where it happens</Label>
                  <select id={`${id}-where`} className={SELECT} value={form.locationKind} onChange={(e) => set('locationKind', e.target.value === 'link' ? 'link' : 'phone')}>
                    <option value="phone">A phone call: I ring them</option>
                    <option value="link">My own meeting link</option>
                  </select>
                </div>
                {form.locationKind === 'link' && (
                  <div className={`${FIELD} sm:col-span-2`}>
                    <Label htmlFor={`${id}-link`}>Meeting link</Label>
                    <Input id={`${id}-link`} type="url" inputMode="url" maxLength={LINK_MAX} aria-invalid={!linkOk} value={form.locationDetail} onChange={(e) => set('locationDetail', e.target.value)} placeholder="https://" />
                    <p className={linkOk ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}>
                      {linkOk ? 'The link of your own meeting room (Google Meet, Zoom, Teams). People get it after they book, never before.' : LINK_MESSAGE}
                    </p>
                  </div>
                )}
                <div className={FIELD}>
                  <Label htmlFor={`${id}-buffer`}>Time between meetings</Label>
                  <select id={`${id}-buffer`} className={SELECT} value={form.bufferMinutes} onChange={(e) => set('bufferMinutes', Number(e.target.value))}>
                    {BUFFERS.map((m) => <option key={m} value={m}>{m === 0 ? 'None' : `${m} minutes`}</option>)}
                  </select>
                </div>
                <div className={FIELD}>
                  <Label htmlFor={`${id}-notice`}>Earliest notice</Label>
                  <select id={`${id}-notice`} className={SELECT} value={form.noticeMinutes} onChange={(e) => set('noticeMinutes', Number(e.target.value))}>
                    {(NOTICES.some((n) => n.minutes === form.noticeMinutes) ? NOTICES : [...NOTICES, { minutes: form.noticeMinutes, label: `${form.noticeMinutes} minutes` }]).map((n) => (
                      <option key={n.minutes} value={n.minutes}>{n.label}</option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">Nobody can book a time sooner than this.</p>
                </div>
                <div className={FIELD}>
                  <Label htmlFor={`${id}-ahead`}>How far ahead</Label>
                  <select id={`${id}-ahead`} className={SELECT} value={form.maxDays} onChange={(e) => set('maxDays', Number(e.target.value))}>
                    {(AHEAD.includes(form.maxDays) ? AHEAD : [...AHEAD, form.maxDays].sort((a, b) => a - b)).map((d) => <option key={d} value={d}>{d} days</option>)}
                  </select>
                </div>
              </div>
            </Section>

            <Section title="Your hours" description="The times people can book, each week. Meetings and bookings you already have are taken out.">
              <div className="flex flex-col gap-3 p-4">
                <div className={`${FIELD} max-w-xs`}>
                  <Label htmlFor={`${id}-zone`}>Time zone</Label>
                  <select id={`${id}-zone`} className={SELECT} value={form.timeZone} onChange={(e) => set('timeZone', e.target.value)}>
                    {timeZones(form.timeZone).map((z) => <option key={z} value={z}>{z}</option>)}
                  </select>
                </div>
                <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
                  {DAYS.map(({ day, name }) => {
                    const ranges = form.hours[day] ?? [];
                    const on = ranges.length > 0;
                    return (
                      <li key={day} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start sm:gap-4">
                        <label className="flex w-32 shrink-0 items-center gap-2 pt-1.5 text-sm font-medium">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-primary"
                            checked={on}
                            onChange={(e) => setDayRanges(day, e.target.checked ? [{ from: '09:00', to: '17:00' }] : [])}
                          />
                          {name}
                        </label>
                        {!on ? <p className="pt-1.5 text-sm text-muted-foreground">Day off</p> : (
                          <div className="flex min-w-0 flex-1 flex-col gap-2">
                            {ranges.map((range, i) => (
                              <div key={i} className="flex flex-wrap items-center gap-2">
                                <Input type="time" step={900} aria-label={`${name} from`} className="w-[7.5rem]" value={range.from} onChange={(e) => setRange(day, i, { from: e.target.value })} />
                                <span className="text-sm text-muted-foreground">to</span>
                                <Input type="time" step={900} aria-label={`${name} until`} className="w-[7.5rem]" value={range.to === '24:00' ? '23:59' : range.to} onChange={(e) => setRange(day, i, { to: e.target.value })} />
                                {ranges.length > 1 && (
                                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove these ${name} hours`} onClick={() => setDayRanges(day, ranges.filter((_, k) => k !== i))}>
                                    <X aria-hidden />
                                  </Button>
                                )}
                                {i === ranges.length - 1 && ranges.length < RANGES_PER_DAY && (
                                  <Button type="button" variant="ghost" size="sm" onClick={() => setDayRanges(day, [...ranges, nextStretch(range)])}>
                                    <Plus aria-hidden />More hours
                                  </Button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </Section>

            <Section title="Your questions" description="Up to three things to ask before the meeting. Name, email and phone are always asked.">
              <div className="flex flex-col gap-2 p-4">
                {form.questions.map((question, i) => (
                  <div key={i} className="flex max-w-xl items-center gap-2">
                    <Input aria-label={`Question ${i + 1}`} maxLength={QUESTION_MAX} value={question} onChange={(e) => set('questions', form.questions.map((q, k) => (k === i ? e.target.value : q)))} placeholder="What would you like to talk about?" />
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove question ${i + 1}`} onClick={() => set('questions', form.questions.filter((_, k) => k !== i))}>
                      <X aria-hidden />
                    </Button>
                  </div>
                ))}
                {form.questions.length < QUESTIONS_AT_MOST && (
                  <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => set('questions', [...form.questions, ''])}>
                    <Plus aria-hidden />Add a question
                  </Button>
                )}
              </div>
            </Section>

            <Section title="Emails" description="Nothing is emailed to people who book unless you switch it on here.">
              <div className="flex flex-col divide-y divide-border">
                <div className="flex items-start justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <Label htmlFor={`${id}-confirm`} className="text-sm font-medium">Send a confirmation email to people who book</Label>
                    <p className="mt-1 text-pretty text-xs text-muted-foreground">
                      Each person who books gets one email: the meeting, its time, a calendar file, and a private link to move or cancel it. They get one more if the meeting is moved or cancelled.{' '}
                      {sender
                        ? <>It goes from <span className="font-medium text-foreground">{sender}</span>.</>
                        : <>It goes from TaskCalendar&apos;s own address, in your team&apos;s name. To send from your own address, connect a mailbox in CRM Settings, Email.</>}
                    </p>
                  </div>
                  <Switch id={`${id}-confirm`} checked={form.confirmEmail} onCheckedChange={(on) => set('confirmEmail', on)} />
                </div>
                <div className="flex items-start justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <Label htmlFor={`${id}-notify`} className="text-sm font-medium">Email me when somebody books</Label>
                    <p className="mt-1 text-xs text-muted-foreground">
                      A short note{user?.email ? <> to <span className="font-medium text-foreground">{user.email}</span></> : null}. You are always told in the app.
                    </p>
                  </div>
                  <Switch id={`${id}-notify`} checked={form.notifyEmail} onCheckedChange={(on) => set('notifyEmail', on)} />
                </div>
              </div>
            </Section>

            <div className="flex max-w-3xl flex-wrap items-center gap-3">
              <Button type="submit" disabled={saving || !dirty}>
                {saving && <Loader2 className="animate-spin" aria-hidden />}{saved ? 'Save changes' : 'Save booking page'}
              </Button>
              {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
              {!problem && saved && !dirty && <p className="text-sm text-muted-foreground">All changes are saved.</p>}
            </div>

            <Section title="Preview" description="What people see with these settings. On the real page your meetings and bookings are taken out.">
              <div className="p-4">
                <div className="mx-auto flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-4">
                  <div>
                    {user?.displayName && <p className="text-sm font-medium text-muted-foreground">{user.displayName}</p>}
                    <p className="text-lg font-semibold tracking-tight">{form.title.trim() || 'Meeting'}</p>
                    <p className="text-sm text-muted-foreground">{form.durationMinutes} minutes · {form.locationKind === 'phone' ? 'Phone call' : 'Video call'}</p>
                    {form.intro.trim() && <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{form.intro.trim()}</p>}
                  </div>
                  <TimePicker
                    slots={preview}
                    timeZone={previewZone}
                    onTimeZone={setPreviewZone}
                    hostTimeZone={form.timeZone}
                    hostName={user?.displayName ?? ''}
                    selected={previewPick}
                    onSelect={setPreviewPick}
                  />
                </div>
              </div>
            </Section>

            <Section title="Booked meetings" description="Meetings booked on a booking page that have not happened yet.">
              {bookings.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">Nobody has booked yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {bookings.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {b.name} <span className="font-normal text-muted-foreground">· {b.title}{b.userId !== userId && hostOf(b.userId) ? ` · with ${hostOf(b.userId)}` : ''}</span>
                        </p>
                        <p className="text-xs text-muted-foreground">{rangeWords(b.startsAt.getTime(), Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000), form.timeZone)}</p>
                        <p className="truncate text-xs text-muted-foreground">{b.email}{b.phone ? ` · ${b.phone}` : ''}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {b.contactId && <Button asChild variant="outline" size="sm"><Link to={`/crm/contacts/${b.contactId}`}>Open lead</Link></Button>}
                        <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setCancelling(b)}>Cancel</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </form>
        )}
      </div>

      <AlertDialog open={!!cancelling} onOpenChange={(open) => { if (!open && !cancelBusy) setCancelling(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this meeting?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelling && `${cancelling.name}, ${rangeWords(cancelling.startsAt.getTime(), Math.round((cancelling.endsAt.getTime() - cancelling.startsAt.getTime()) / 60_000), form?.timeZone ?? 'UTC')}. `}
              The time becomes free again. They are told by email only when the page sends confirmation emails.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelBusy}>Keep it</AlertDialogCancel>
            <AlertDialogAction disabled={cancelBusy} onClick={(e) => { e.preventDefault(); void cancel(); }}>
              {cancelBusy && <Loader2 className="animate-spin" aria-hidden />}Cancel meeting
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
};

export default CrmBookingPage;
