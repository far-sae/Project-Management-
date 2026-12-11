// The Booking page (/booking): its own page in the menu, right after the CRM.
// Each person has their own booking page in each workspace: people open its
// link, pick a free time, and the meeting is in the CRM (a lead, a follow-up,
// a line on the lead's timeline).
//
// Three tabs (?tab=):
//   Set-up           the person's own page. It is saved by the person
//                    themself; nobody else can change it.
//   Booked meetings  the meetings people booked, with search and dates
//                    (components/booking/BookedMeetings).
//   Activity         who created the page and what happened since
//                    (components/booking/BookingActivity).
//
// The page follows the selected workspace. It is outside the CRM's own frame,
// so it picks a workspace itself when none is selected, as the CRM does.
//
// The person who sends the link chooses, like an appointment schedule:
//   - when: weekly hours, dates off, extra dates with their own hours, how
//     far apart the start times are, and the most bookings in a day;
//   - what people fill in: which fields are required, optional or hidden,
//     and up to eight questions of their own (components/booking/FormBuilder);
//   - where: a phone call, their own meeting link, or a video call in
//     TaskCalendar with a join link of its own for every booking. That last
//     one is offered only when the server can sign such links.
//
// What migrations 281 and 284 added (the form builder, the dates, video
// calls; the reminders) is offered only when the database has it; before that
// the page works as it did, and the people who run the site are told.
//
// No motion is added for the tabs and the lists: they are used every day, so
// they are simply there.
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { ExternalLink, Loader2, Plus, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { BookedMeetings } from '@/components/booking/BookedMeetings';
import { BookingActivity } from '@/components/booking/BookingActivity';
import { DateChoices, datesProblem, nextStretch } from '@/components/booking/DateChoices';
import { FormBuilder } from '@/components/booking/FormBuilder';
import { ShareBox } from '@/components/booking/ShareBox';
import { TimePicker } from '@/components/booking/TimePicker';
import { PageHeader } from '@/components/common/PageHeader';
import { SetupHint } from '@/components/common/SetupHint';
import { useCrmMailboxes } from '@/components/crmHub/email/FromMailboxField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import { fromChoices, timeZones } from '@/lib/crmEmail';
import { publicMessage } from '@/lib/publicError';
import {
  BOOKING_NEWER_MESSAGE, BOOKING_NOT_SET_UP_MESSAGE, BOOKING_REMINDERS_SETUP_MESSAGE, VIDEO_SETUP_MESSAGE, bookingOptions, bookingUrl, getMyBookingPage,
  newBookingPage, saveBookingPage,
  type BookingPage, type BookingPageInput,
} from '@/services/supabase/crmHub/booking';
import { cleanForm, formProblem } from '../../../api/_booking/shared/form';
import { cleanDaysOff, cleanExtraDays, cleanHours, freeSlots, slotStep } from '../../../api/_booking/shared/slots';
import {
  INTRO_MAX, LINK_MAX, MEETING_LENGTHS, RANGES_PER_DAY, SLOT_STEPS, SLUG_MESSAGE, SLUG_RULE, TITLE_MAX, bookingPath, isMeetingLink, locationKindOf, slugFrom,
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
/** The choices for the most bookings in a day; no limit is the empty choice. */
const DAILY = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20];

export const LINK_MESSAGE = 'Enter your meeting link, starting with https://';

/** The tabs of the page; the first is the one an address without ?tab= opens. */
export const BOOKING_TABS = [
  { value: 'setup', label: 'Set-up' },
  { value: 'meetings', label: 'Booked meetings' },
  { value: 'activity', label: 'Activity' },
] as const;
export type BookingTab = (typeof BOOKING_TABS)[number]['value'];
const isBookingTab = (value: string | null): value is BookingTab => BOOKING_TABS.some((t) => t.value === value);

/** One box of the page: a titled, bordered section. */
const Section: React.FC<{ title: string; description?: React.ReactNode; children: React.ReactNode }> = ({ title, description, children }) => (
  <section className="overflow-hidden rounded-lg border border-border bg-background">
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
  bufferMinutes: page.bufferMinutes, noticeMinutes: page.noticeMinutes, maxDays: page.maxDays, stepMinutes: page.stepMinutes, dailyMax: page.dailyMax,
  daysOff: page.daysOff, extraDays: page.extraDays, form: page.form, locationKind: page.locationKind,
  locationDetail: page.locationDetail, confirmEmail: page.confirmEmail, notifyEmail: page.notifyEmail,
  // On for a page saved before there were reminders, as the database has it.
  sendReminders: page.sendReminders !== false,
});

const browserTimeZone = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
};

export const CrmBookingPage: React.FC = () => {
  const id = useId();
  const { user } = useAuth();
  const { organization, canAccessPage } = useOrganization();
  // Booking can be given without the CRM page: the way to a lead's page is then left out.
  const canOpenLead = typeof canAccessPage !== 'function' || canAccessPage('crm');
  const { selected, isAll, isUnassigned, select, DEFAULT_WORKSPACE_ID, workspaces, loading: workspacesLoading } = useSelectedWorkspace();
  const workspaceId = selected?.workspaceId ?? null;
  const organizationId = organization?.organizationId ?? null;
  const userId = user?.userId ?? null;

  const [ready, setReady] = useState(true);
  /** False while the database does not have what migration 281 added: the form builder, the dates and video calls are then not offered. */
  const [extras, setExtras] = useState(true);
  /** False while the database does not have what migration 284 added: the reminder switch is then not offered, and no reminder is sent. */
  const [reminders, setReminders] = useState(true);
  /** True when the server can sign the join link of a video call (it has CALL_INVITE_SECRET). */
  const [videoReady, setVideoReady] = useState(false);
  const internals = useInternalsVisible();
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<BookingPage | null>(null);
  const [form, setForm] = useState<BookingPageInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const mailboxes = useCrmMailboxes(workspaceId);

  // The open tab lives in the address (?tab=meetings), so a notice or an email can lead straight to it.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab: BookingTab = isBookingTab(tabParam) ? tabParam : 'setup';
  const openTab = (next: string) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'setup' || !isBookingTab(next)) params.delete('tab');
    else params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  // A booking page belongs to one workspace. Under "All workspaces" one is picked, as the CRM does
  // (this page was inside the CRM's frame, which did it).
  useEffect(() => {
    if (workspacesLoading || (!isAll && !isUnassigned) || !workspaces || typeof select !== 'function') return;
    const target = workspaces.find((workspace) => workspace.workspaceId === DEFAULT_WORKSPACE_ID) ?? workspaces[0];
    if (target) select(target.workspaceId);
  }, [DEFAULT_WORKSPACE_ID, isAll, isUnassigned, workspacesLoading, select, workspaces]);

  const firstSlug = useMemo(() => slugFrom(user?.displayName || (user?.email ?? '').split('@')[0] || ''), [user?.displayName, user?.email]);

  const load = useCallback(async () => {
    if (!workspaceId || !userId) return;
    setLoading(true);
    setProblem(null);
    try {
      const got = await getMyBookingPage(workspaceId, userId);
      setReady(got.ready);
      setExtras(got.extras !== false);
      setReminders(got.reminders !== false);
      setSaved(got.page);
      if (got.page) {
        setForm(inputOf(got.page));
      } else {
        setForm(newBookingPage(firstSlug, browserTimeZone()));
      }
    } catch (error) {
      setProblem(publicMessage(error, 'Your booking page could not be loaded. Please try again.'));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, userId, firstSlug]);

  // Another workspace: its own page.
  useEffect(() => { void load(); }, [load]);

  // Whether this server can make the join link of a video call. Asked once; it is the same for every workspace.
  useEffect(() => {
    let live = true;
    void bookingOptions().then((options) => { if (live) setVideoReady(options.video); });
    return () => { live = false; };
  }, []);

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
    const wrong = formProblem(form.form) ?? datesProblem(form.daysOff, form.extraDays);
    if (wrong) { setProblem(wrong); return; }
    setSaving(true);
    setProblem(null);
    try {
      // What is saved is what is kept: hours joined, dates in order, questions trimmed, empty choices gone.
      const clean = { ...form, hours: cleanHours(form.hours), daysOff: cleanDaysOff(form.daysOff), extraDays: cleanExtraDays(form.extraDays), form: cleanForm(form.form) };
      // The reminder switch is written only to a database that has it (migration 284).
      const page = await saveBookingPage({ organizationId, workspaceId, userId }, saved?.id ?? null, clean, extras, reminders);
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

  // What a visitor would be offered with these settings, before anything busy is taken out.
  // Worked out again only when one of the settings it depends on changes: typing a title or a question leaves the times alone.
  const { timeZone, hours, durationMinutes, bufferMinutes, noticeMinutes, maxDays, stepMinutes, dailyMax, daysOff, extraDays } = form ?? ({} as Partial<BookingPageInput>);
  const preview = useMemo(() => {
    if (!timeZone || !hours || !durationMinutes) return [];
    const rules = { timeZone, hours, durationMinutes, bufferMinutes: bufferMinutes ?? 0, noticeMinutes: noticeMinutes ?? 0, maxDays: maxDays ?? 30, stepMinutes, dailyMax, daysOff, extraDays };
    return freeSlots(rules, [], new Date()).map((ms) => new Date(ms).toISOString());
  }, [timeZone, hours, durationMinutes, bufferMinutes, noticeMinutes, maxDays, stepMinutes, dailyMax, daysOff, extraDays]);
  const [previewZone, setPreviewZone] = useState(browserTimeZone);
  const [previewPick, setPreviewPick] = useState<string | null>(null);

  const sender = fromChoices(mailboxes)[0]?.email ?? null;
  /** A member of the team by their id: whose meeting it is, and who did what, for the owner and admins, who see everybody's. */
  const members = organization?.members;
  const nameOf = useCallback((memberId: string): string => members?.find((m) => m.userId === memberId)?.displayName ?? '', [members]);
  /** The zone the two lists say their times in: the person's own page's, as it is saved. */
  const listZone = saved?.timeZone ?? browserTimeZone();

  // No workspace to show a page of: one is being picked, or the team has none yet.
  if (!workspaceId) {
    return (
      <main className="min-w-0 flex-1 overflow-y-auto bg-background">
        <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
          <PageHeader title="Booking" clock />
          <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            {workspaces && workspaces.length === 0 && !workspacesLoading
              ? 'Create a workspace to set up a booking page.'
              : <Loader2 className="mx-auto h-5 w-5 animate-spin motion-reduce:animate-none" aria-label="Loading" />}
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-background">
      <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
        <PageHeader
          title="Booking"
          description={
            <>
              People open your link, pick a free time, and the meeting is in your CRM. This is your own page for{' '}
              <span className="font-medium text-foreground">{selected?.name ?? 'this workspace'}</span>.
            </>
          }
          actions={saved?.enabled && (
            <Button asChild variant="outline">
              <a href={bookingPath(saved.slug)} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden />Open page</a>
            </Button>
          )}
          clock
        />

        {!ready ? (
          <p role="status" className="max-w-3xl rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
            <SetupHint>{BOOKING_NOT_SET_UP_MESSAGE}</SetupHint>
          </p>
        ) : (
          <Tabs value={tab} onValueChange={openTab} className="flex min-w-0 flex-col">
            <div className="overflow-x-auto overflow-y-hidden">
              <TabsList className="flex w-max min-w-full">
                {BOOKING_TABS.map((t) => <TabsTrigger key={t.value} value={t.value}>{t.label}</TabsTrigger>)}
              </TabsList>
            </div>

            <TabsContent value="meetings" className="mt-6">
              <BookedMeetings workspaceId={workspaceId} userId={userId} timeZone={listZone} nameOf={nameOf} canOpenLead={canOpenLead} />
            </TabsContent>

            <TabsContent value="activity" className="mt-6">
              <BookingActivity workspaceId={workspaceId} userId={userId} timeZone={listZone} nameOf={nameOf} />
            </TabsContent>

            <TabsContent value="setup" className="mt-6">
        {loading || !form ? (
          <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading…
          </div>
        ) : (
          <form className="flex flex-col gap-6" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
            {!extras && internals && (
              <p role="note" className="max-w-3xl rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
                <SetupHint>{BOOKING_NEWER_MESSAGE}</SetupHint>
              </p>
            )}
            {/* The whole width of the page: the settings on the left, what people will see on the right (it stays in view while the settings are scrolled). */}
            <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(22rem,0.8fr)]">
            <div className="flex min-w-0 flex-col gap-6">
            <Section title="Your link" description="Send it in an email, or copy it from a lead's page. Nobody can book while the page is off.">
              <div className="flex flex-col gap-4 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <Label htmlFor={`${id}-on`} className="text-sm font-medium">{form.enabled ? 'Booking page is on' : 'Booking page is off'}</Label>
                    <p className="text-xs text-muted-foreground">{form.enabled ? 'People with the link can book a time.' : 'Off: the link shows that the page is not available.'}</p>
                  </div>
                  <Switch id={`${id}-on`} aria-label="Booking page is on" checked={form.enabled} onCheckedChange={(on) => set('enabled', on)} />
                </div>
                <div className={FIELD}>
                  <Label htmlFor={`${id}-slug`}>Link name</Label>
                  <div className="flex items-stretch overflow-hidden rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-ring">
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

            {saved && (
              <Section title="Share" description="Send your link to the people you want to meet.">
                <ShareBox
                  link={link} enabled={saved.enabled} title={saved.title} hostName={user?.displayName ?? ''}
                  workspaceId={workspaceId} organizationId={organizationId} mailboxes={mailboxes}
                />
              </Section>
            )}

            <Section title="What people see">
              <div className="flex flex-col gap-4 p-4">
                <div className={FIELD}>
                  <Label htmlFor={`${id}-title`}>Title</Label>
                  <Input id={`${id}-title`} maxLength={TITLE_MAX} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Intro call" />
                </div>
                <div className={FIELD}>
                  <Label htmlFor={`${id}-intro`}>Short text <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Textarea id={`${id}-intro`} rows={3} maxLength={INTRO_MAX} value={form.intro} onChange={(e) => set('intro', e.target.value)} placeholder="What the meeting is for, in a line or two." />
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
                  <select id={`${id}-where`} className={SELECT} value={form.locationKind} onChange={(e) => set('locationKind', locationKindOf(e.target.value))}>
                    <option value="phone">A phone call: I ring them</option>
                    <option value="link">My own meeting link</option>
                    {/* Offered only when the server can make the join links; a page that already uses it keeps showing it. */}
                    {extras && (videoReady || form.locationKind === 'video') && <option value="video">A video call in TaskCalendar</option>}
                  </select>
                  {extras && !videoReady && form.locationKind !== 'video' && internals && (
                    <p className="text-xs text-muted-foreground"><SetupHint>{`To offer "A video call in TaskCalendar" here: ${VIDEO_SETUP_MESSAGE}`}</SetupHint></p>
                  )}
                </div>
                {form.locationKind === 'video' && (
                  <p className="text-pretty text-xs text-muted-foreground sm:col-span-2">
                    {videoReady ? (
                      <>
                        Every booking gets its own video room and its own join link. The person who books gets the link after they book: on the page, in the confirmation
                        email and in the calendar file. You join from your calendar, the lead&apos;s page or the list below, and you let them in. The link works until a
                        day after the meeting starts.
                      </>
                    ) : (
                      <SetupHint other="Video calls are not switched on right now: people who book get no join link. Please contact support, or choose another place.">
                        {VIDEO_SETUP_MESSAGE} Until then people who book get no join link.
                      </SetupHint>
                    )}
                  </p>
                )}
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
                {extras && (
                  <>
                    <div className={FIELD}>
                      <Label htmlFor={`${id}-step`}>Start times every</Label>
                      <select id={`${id}-step`} className={SELECT} value={form.stepMinutes ?? ''} onChange={(e) => set('stepMinutes', e.target.value ? Number(e.target.value) : null)}>
                        <option value="">Automatic ({slotStep(form.durationMinutes)} minutes)</option>
                        {SLOT_STEPS.map((m) => <option key={m} value={m}>{m} minutes</option>)}
                      </select>
                      <p className="text-xs text-muted-foreground">How far apart the times people can pick are: 09:00, 09:15, 09:30…</p>
                    </div>
                    <div className={FIELD}>
                      <Label htmlFor={`${id}-daily`}>Most bookings in a day</Label>
                      <select id={`${id}-daily`} className={SELECT} value={form.dailyMax ?? ''} onChange={(e) => set('dailyMax', e.target.value ? Number(e.target.value) : null)}>
                        <option value="">No limit</option>
                        {(form.dailyMax === null || DAILY.includes(form.dailyMax) ? DAILY : [...DAILY, form.dailyMax].sort((a, b) => a - b)).map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                      <p className="text-xs text-muted-foreground">Once a day has this many, its other times are not shown.</p>
                    </div>
                  </>
                )}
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

            {extras && (
              <Section title="Dates" description="Days you are away, and single dates you open. Your weekly hours stay as they are.">
                <DateChoices
                  daysOff={form.daysOff}
                  extraDays={form.extraDays}
                  onDaysOff={(next) => set('daysOff', next)}
                  onExtraDays={(next) => set('extraDays', next)}
                  timeZone={form.timeZone}
                />
              </Section>
            )}

            <Section
              title="What people fill in"
              description={extras
                ? 'You choose what people must tell you before the meeting, and what they may skip.'
                : 'Up to three things to ask before the meeting. Name, email and phone are always asked.'}
            >
              <FormBuilder form={form.form} onChange={(next) => set('form', next)} location={form.locationKind} plain={!extras} />
            </Section>

            <Section title="Emails and reminders" description="You choose here what is sent to people who book, and to you.">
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
                {/* The person's own yes to reminders, said in full: what goes, when, and to whom. On unless they switch it off. */}
                {reminders ? (
                  <div className="flex items-start justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <Label htmlFor={`${id}-remind`} className="text-sm font-medium">Send reminders before the meeting</Label>
                      <p className="mt-1 text-pretty text-xs text-muted-foreground">
                        Two reminders for every booked meeting: one a day before and one an hour before. The person who booked gets an email each time,
                        with the time in their own time zone, how to join, and their private link to move or cancel. You get a notice in the app, and
                        an email too when &quot;Email me when somebody books&quot; is on.
                      </p>
                      <p className="mt-1 text-pretty text-xs text-muted-foreground">
                        A meeting booked less than a day ahead gets only the reminder an hour before; one booked less than about an hour ahead gets none.
                        These reminders go also when the confirmation email above is off: this switch is their own yes.
                      </p>
                    </div>
                    <Switch id={`${id}-remind`} checked={form.sendReminders !== false} onCheckedChange={(on) => set('sendReminders', on)} />
                  </div>
                ) : internals && (
                  <p role="note" className="p-4 text-xs text-muted-foreground"><SetupHint>{BOOKING_REMINDERS_SETUP_MESSAGE}</SetupHint></p>
                )}
              </div>
            </Section>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={saving || !dirty}>
                {saving && <Loader2 className="animate-spin" aria-hidden />}{saved ? 'Save changes' : 'Save booking page'}
              </Button>
              {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
              {!problem && saved && !dirty && <p className="text-sm text-muted-foreground">All changes are saved.</p>}
            </div>

            </div>
            <div className="min-w-0 xl:sticky xl:top-4">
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

            </div>
            </div>
          </form>
        )}
            </TabsContent>
          </Tabs>
        )}
      </div>
    </main>
  );
};

export default CrmBookingPage;
