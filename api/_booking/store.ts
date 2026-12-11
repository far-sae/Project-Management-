import type { SupabaseClient } from "@supabase/supabase-js";
import { StoreError } from "../_signroom/errors.js";
import { supabaseStore as leadFormStore, type NewLead } from "../_leadForm/store.js";
import { OLD_BOOKING_PART } from "./shared/access.js";
import { cleanForm } from "./shared/form.js";
import { REMINDER_KINDS, REMINDER_TOS, type ReminderKind, type ReminderRow, type ReminderTo } from "./shared/reminders.js";
import { cleanDailyMax, cleanDaysOff, cleanExtraDays, cleanHours, isTimeZone, type Busy } from "./shared/slots.js";
import {
  isJoinLink, isMeetingLink, locationKindOf, MEETING_LENGTHS, SLOT_STEPS,
  type Answer, type BookingForm, type DaysOff, type ExtraDay, type LocationKind, type WeekHours,
} from "./shared/types.js";

export type { Answer } from "./shared/types.js";

/**
 * What the booking server reads and writes: the page, the bookings, what is
 * busy for a person, and the lead, follow-up and notice a booking makes.
 * Service role only. Nothing here is ever handed to a visitor as it is: the
 * router chooses the few words a visitor may read.
 */

export type StoredPage = {
  id: string;
  organizationId: string;
  workspaceId: string;
  userId: string;
  slug: string;
  enabled: boolean;
  title: string;
  intro: string;
  durationMinutes: number;
  timeZone: string;
  hours: WeekHours;
  bufferMinutes: number;
  noticeMinutes: number;
  maxDays: number;
  /** Start times every 15, 30 or 60 minutes; null: the meeting's own step. */
  stepMinutes: number | null;
  /** The most bookings in a day; null: no limit. */
  dailyMax: number | null;
  daysOff: DaysOff[];
  extraDays: ExtraDay[];
  /** The fields a booker fills in, besides the name and the email. */
  form: BookingForm;
  locationKind: LocationKind;
  locationDetail: string;
  confirmEmail: boolean;
  notifyEmail: boolean;
  /** The person's yes to reminders before the meeting (migration 284). On unless they switched it off. */
  sendReminders: boolean;
};

export type StoredBooking = {
  id: string;
  pageId: string | null;
  organizationId: string;
  workspaceId: string;
  userId: string;
  contactId: string | null;
  taskId: string | null;
  title: string;
  startsAt: string;
  endsAt: string;
  name: string;
  email: string;
  phone: string | null;
  answers: Answer[];
  timeZone: string;
  locationKind: LocationKind;
  locationDetail: string;
  /** A video call in TaskCalendar: the meeting written down for it (crm_meetings), its room, and the link the booker joins with. */
  meetingId: string | null;
  roomName: string | null;
  joinUrl: string | null;
  status: "booked" | "cancelled";
  sequence: number;
};

export type NewBooking = Omit<StoredBooking, "id" | "contactId" | "taskId" | "status" | "sequence" | "meetingId" | "roomName" | "joinUrl"> & { tokenHash: string };

export type BookingPatch = Partial<{
  startsAt: string;
  endsAt: string;
  timeZone: string;
  sequence: number;
  status: "booked" | "cancelled";
  cancelledAt: string | null;
  cancelledBy: "booker" | "host" | null;
  contactId: string | null;
  taskId: string | null;
  meetingId: string | null;
  roomName: string | null;
  joinUrl: string | null;
  /** When the meeting was moved to its present time (migration 284): a reminder is planned from it. */
  movedAt: string;
}>;

/** What happened, for the Activity tab of the Booking page (crm_booking_events, migration 284). */
/** `link_emailed`: the person emailed their link from the Share box (migration 286); it is about no one booking. */
export type BookingEventKind = "booked" | "moved" | "cancelled" | "reminder_sent" | "reminder_failed" | "link_emailed";

/**
 * One line of the booking activity log, written by the server. Who did it is
 * decided here, never taken from a browser: the person who booked, a member
 * of the team (by their account), or the app itself. It holds no words of a
 * stranger: the booker's name is read from the booking when the log is shown.
 */
export type BookingEvent = {
  organizationId: string;
  workspaceId: string;
  /** The person the meeting is with: the log is theirs to read. */
  userId: string;
  pageId: string | null;
  /** Null for a line that is about no one booking (the link was emailed). */
  bookingId: string | null;
  kind: BookingEventKind;
  actor: { kind: "booker" } | { kind: "member"; id: string } | { kind: "system" };
  detail: Record<string, string | string[] | number>;
};

/** A booked meeting as the reminder run reads it. */
export type ReminderBooking = StoredBooking & {
  /** When the meeting got its present time: when it was booked, or last moved. */
  setAt: string;
  /** The fingerprint of the private link reminders carry, when one was made before. */
  remindTokenHash: string | null;
};

/**
 * What the reminder run reads and writes (crm_booking_reminders, migration
 * 284). One row for each reminder, meeting time and reader; the database lets
 * only one such row exist, so two runs can never both send the same one.
 */
export interface ReminderStore {
  /** The meetings still on that start between two moments, the soonest first. */
  bookingsToRemind(from: string, to: string, limit: number): Promise<ReminderBooking[]>;
  /** What was written down for these meetings. Null when the database cannot keep reminders yet: nothing is sent then. */
  remindersFor(bookingIds: string[]): Promise<ReminderRow[] | null>;
  /** Takes a reminder for this run. Its id, or null when another run has it. */
  claimReminder(r: { bookingId: string; kind: ReminderKind; to: ReminderTo; startsAt: string }, now: string): Promise<string | null>;
  /** Takes a reminder that failed, or whose run died, for another try. False when another run was quicker. */
  reclaimReminder(row: ReminderRow, now: string): Promise<boolean>;
  /** How it went. `problem` is a short word for what went wrong, never an address or a message text. */
  finishReminder(id: string, status: "sent" | "failed" | "skipped", problem?: string): Promise<void>;
  /** Keeps the fingerprint of the private link a reminder carries, so the link opens the booking. */
  setRemindToken(bookingId: string, tokenHash: string): Promise<void>;
}

/** The meeting a video booking is written down as, so the person finds it on the lead and joins the same room. */
export type NewVideoMeeting = {
  organizationId: string;
  workspaceId: string;
  /** The person the meeting is with: it is theirs. */
  userId: string;
  contactId: string | null;
  title: string;
  startsAt: string;
  durationMinutes: number;
  roomName: string;
  /** The long, signed link of the guest. */
  joinUrl: string;
};

/** Something busy; `bookingId` when it is a booking, so a booking being moved does not block itself (it is then also `booking: true`, and counts towards the most a day). */
export type BusyTime = Busy & { bookingId?: string };

export interface BookingStore {
  /** The page with this link name, or null (also before the tables exist). */
  pageBySlug(slug: string): Promise<StoredPage | null>;
  pageById(id: string): Promise<StoredPage | null>;
  /** The person's name as people see it, and the address of their account. */
  host(userId: string): Promise<{ name: string; email: string | null }>;
  workspaceName(workspaceId: string): Promise<string>;
  /** Everything that keeps the person busy between two moments: bookings, meetings with leads, meeting follow-ups, meetings on tasks. */
  busy(userId: string, from: string, to: string): Promise<BusyTime[]>;
  /** "taken" when the database refused it because another meeting of this person is there. */
  insertBooking(b: NewBooking): Promise<{ id: string } | "taken">;
  bookingByToken(tokenHash: string): Promise<StoredBooking | null>;
  bookingById(id: string): Promise<StoredBooking | null>;
  changeBooking(id: string, patch: BookingPatch): Promise<"ok" | "taken">;
  leadByEmail(workspaceId: string, email: string): Promise<{ id: string; ownerId: string | null } | null>;
  insertLead(lead: NewLead): Promise<string>;
  /** The workspace's company of this name, made when it does not exist: a new lead who named their company is put under it. */
  companyByName?(organizationId: string, workspaceId: string, name: string, ownerId: string | null): Promise<string>;
  /**
   * Writes a video booking down as a meeting (crm_meetings), the way a meeting planned from a lead's page is.
   * Its id, and its short code when the database made one (migration 240). Null where meetings are not there.
   */
  addMeeting(m: NewVideoMeeting): Promise<{ id: string; shortCode: string | null } | null>;
  /** Another time, and the link signed for it. The short code, which stays the same. */
  moveMeeting(id: string, startsAt: string, joinUrl: string): Promise<{ shortCode: string | null } | null>;
  /** Takes the meeting off the lists; its short link stops working. */
  cancelMeeting(id: string): Promise<void>;
  /** True for somebody who asked to be deleted from this organisation (the do-not-contact list, migration 279). */
  doNotContact?(organizationId: string, email: string, phone: string | null): Promise<boolean>;
  /** One line on the lead's timeline, under Meetings. */
  activity(lead: { id: string; organizationId: string; workspaceId: string }, description: string, bookingId: string): Promise<void>;
  /** A "Meeting" follow-up for the person, due when the meeting starts. Its id, for moving or removing it later. */
  addFollowUp(f: { organizationId: string; workspaceId: string; userId: string; contactId: string | null; title: string; description: string; dueAt: string }): Promise<string | null>;
  moveFollowUp(id: string, dueAt: string): Promise<void>;
  removeFollowUp(id: string): Promise<void>;
  notify(userIds: string[], title: string, message: string, link: string): Promise<void>;
  /** The organisation's owner and admins. */
  admins(organizationId: string): Promise<string[]>;
  /** True when this address asked for no more email, or bounced. */
  suppressed(organizationId: string, email: string): Promise<boolean>;
  /** One line of the activity log. Writes nothing where the log is not there yet (before migration 284). */
  logEvent?(event: BookingEvent): Promise<void>;
  /**
   * Who a page's person is in the organisation, and what the owner chose for
   * them on the Team page: what bookingOpenFor (shared/access.ts) reads to say
   * whether they still have Booking. Throws when it cannot be read: the router
   * then keeps the page working, since an outage must turn no lead away.
   */
  hostAccess?(organizationId: string, userId: string): Promise<HostAccess>;
}

/** A person's place in an organisation and their rows of org_member_access that say something about Booking. */
export type HostAccess = {
  /** "owner", "admin", "member" or "viewer"; null for somebody who is not an active member of it (any more). */
  role: string | null;
  /** By page or part key: 'off', 'use' or 'manage'. */
  rows: Record<string, string>;
};

type Row = Record<string, any>;

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const whole = (v: unknown, fallback: number, min: number, max: number): number => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** A row of crm_booking_pages as the server uses it. Every field is checked again: the browser wrote it. */
export function pageFrom(r: Row): StoredPage {
  const kind: LocationKind = locationKindOf(r.location_kind);
  const detail = text(r.location_detail, 500).trim();
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    workspaceId: String(r.workspace_id),
    userId: String(r.user_id),
    slug: String(r.slug ?? ""),
    enabled: r.enabled === true,
    title: text(r.title, 80).trim() || "Meeting",
    intro: text(r.intro, 600),
    durationMinutes: (MEETING_LENGTHS as readonly number[]).includes(Number(r.duration_minutes)) ? Number(r.duration_minutes) : 30,
    timeZone: isTimeZone(r.time_zone) ? r.time_zone : "UTC",
    hours: cleanHours(r.hours),
    bufferMinutes: whole(r.buffer_minutes, 0, 0, 120),
    noticeMinutes: whole(r.notice_minutes, 240, 0, 20160),
    maxDays: whole(r.max_days, 30, 1, 90),
    stepMinutes: (SLOT_STEPS as readonly number[]).includes(Number(r.slot_step)) ? Number(r.slot_step) : null,
    dailyMax: cleanDailyMax(r.daily_max),
    daysOff: cleanDaysOff(r.days_off),
    extraDays: cleanExtraDays(r.extra_days),
    // A page saved before the form builder (migration 281) has no form, only its plain questions.
    form: cleanForm(r.form, r.questions),
    locationKind: kind,
    // A link that is not a plain https address is never handed on. A video call has a link of its own for each booking, never one of the page.
    locationDetail: kind === "link" ? (isMeetingLink(detail) ? detail : "") : kind === "video" ? "" : detail,
    confirmEmail: r.confirm_email === true,
    notifyEmail: r.notify_email !== false,
    // On for every page until its person switches it off. Before migration 284 nothing is sent anyway: there is nowhere to write a reminder down.
    sendReminders: r.send_reminders !== false,
  };
}

const bookingFrom = (r: Row): StoredBooking => ({
  id: String(r.id),
  pageId: r.page_id ?? null,
  organizationId: String(r.organization_id),
  workspaceId: String(r.workspace_id),
  userId: String(r.user_id),
  contactId: r.contact_id ?? null,
  taskId: r.task_id ?? null,
  title: String(r.title ?? "Meeting"),
  startsAt: new Date(r.starts_at).toISOString(),
  endsAt: new Date(r.ends_at).toISOString(),
  name: String(r.name ?? ""),
  email: String(r.email ?? ""),
  phone: r.phone ?? null,
  answers: (Array.isArray(r.answers) ? r.answers : [])
    .filter((a: unknown): a is Answer => !!a && typeof a === "object" && typeof (a as Answer).question === "string" && typeof (a as Answer).answer === "string"),
  timeZone: isTimeZone(r.time_zone) ? r.time_zone : "UTC",
  locationKind: locationKindOf(r.location_kind),
  locationDetail: String(r.location_detail ?? ""),
  meetingId: typeof r.meeting_id === "string" && r.meeting_id ? r.meeting_id : null,
  roomName: typeof r.room_name === "string" && r.room_name ? r.room_name : null,
  joinUrl: isJoinLink(r.join_url) ? r.join_url : null,
  status: r.status === "cancelled" ? "cancelled" : "booked",
  sequence: whole(r.sequence, 0, 0, 1_000_000),
});

/** The database has no such table or column yet: the SQL of migration 277 (or an older one) has not been run. */
const notThere = (error: { code?: string; message?: string } | null): boolean =>
  !!error && (error.code === "42P01" || error.code === "PGRST205" || error.code === "42703" || error.code === "PGRST204" || /schema cache/i.test(error.message ?? ""));

/** The database refused a meeting because another one of the same person is there (the unique index, or the overlap trigger). */
export const slotTaken = (error: { code?: string; message?: string } | null): boolean =>
  !!error && (error.code === "23P01" || /booking_slot_taken/.test(error.message ?? "") || (error.code === "23505" && /crm_bookings_one_start/.test(error.message ?? "")));

const HOUR = 3_600_000;
/** A meeting follow-up says when, not how long: it is taken as half an hour. */
const FOLLOW_UP_MINUTES = 30;

export function supabaseStore(sb: SupabaseClient): BookingStore & ReminderStore {
  const forms = leadFormStore(sb);
  const must = <T>(reply: { data: T; error: { message?: string; code?: string } | null }): T => {
    if (reply.error) throw new StoreError(`${reply.error.code ?? ""} ${reply.error.message ?? "database error"}`.trim());
    return reply.data;
  };
  /** A source of busy times that is not there, or cannot be read, keeps nobody from booking: it counts as nothing busy. */
  const soft = async (what: string, read: () => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>): Promise<Row[]> => {
    try {
      const got = await read();
      if (got.error) {
        if (!notThere(got.error)) console.error(`[booking] could not read ${what}`, got.error.code ?? "error");
        return [];
      }
      return Array.isArray(got.data) ? (got.data as Row[]) : [];
    } catch (e) {
      console.error(`[booking] could not read ${what}`, e instanceof Error ? e.name : "error");
      return [];
    }
  };

  return {
    async pageBySlug(slug) {
      const got = await sb.from("crm_booking_pages").select("*").eq("slug", slug).maybeSingle();
      if (notThere(got.error)) return null;
      const r = must(got) as Row | null;
      return r ? pageFrom(r) : null;
    },

    async pageById(id) {
      const got = await sb.from("crm_booking_pages").select("*").eq("id", id).maybeSingle();
      if (notThere(got.error)) return null;
      const r = must(got) as Row | null;
      return r ? pageFrom(r) : null;
    },

    async host(userId) {
      let name = "";
      let email: string | null = null;
      const profile = await sb.from("user_profiles").select("display_name, email").eq("id", userId).maybeSingle();
      if (!profile.error && profile.data) {
        name = text((profile.data as Row).display_name, 120).trim();
        email = text((profile.data as Row).email, 254).trim() || null;
      }
      if (!email) {
        try {
          const account = await sb.auth.admin.getUserById(userId);
          email = account.data?.user?.email ?? null;
        } catch {
          email = null;
        }
      }
      return { name, email };
    },

    async workspaceName(workspaceId) {
      const got = await sb.from("workspaces").select("name").eq("workspace_id", workspaceId).maybeSingle();
      return got.error || !got.data ? "" : text((got.data as Row).name, 120).trim();
    },

    async busy(userId, from, to) {
      // A meeting can have started up to eight hours before the window and still run into it.
      const early = new Date(Date.parse(from) - 8 * HOUR).toISOString();
      const read = (columns: string) =>
        sb.from("crm_bookings").select(columns).eq("user_id", userId).eq("status", "booked").lt("starts_at", to).gt("ends_at", from);
      let got = await read("id, starts_at, ends_at, task_id, meeting_id");
      // Before video bookings (migration 281) a booking has no meeting of its own.
      if (notThere(got.error)) got = await read("id, starts_at, ends_at, task_id");
      const bookings = must(got) as Row[] | null;
      const out: BusyTime[] = (bookings ?? []).map((b) => ({ start: Date.parse(b.starts_at), end: Date.parse(b.ends_at), bookingId: String(b.id), booking: true }));
      const own = new Set((bookings ?? []).map((b) => b.task_id).filter(Boolean));
      // The meeting a video booking was written down as is the booking itself: it is counted once.
      const ownMeetings = new Set((bookings ?? []).map((b) => b.meeting_id).filter(Boolean));

      const [meetings, followUps, madeTasks, givenTasks] = await Promise.all([
        // Video meetings planned with a lead (crm_meetings).
        soft("meetings", () => sb.from("crm_meetings").select("id, starts_at, duration_minutes").eq("created_by", userId).is("cancelled_at", null).gte("starts_at", early).lt("starts_at", to)),
        // Follow-ups of the kind "Meeting" that are theirs to do.
        soft("follow-ups", () =>
          sb.from("crm_tasks").select("id, due_date, assigned_to, owner_id").eq("kind", "meeting").neq("status", "completed").or(`assigned_to.eq.${userId},owner_id.eq.${userId}`).gte("due_date", early).lt("due_date", to),
        ),
        // Meetings on project tasks they made or are given.
        soft("task meetings", () => sb.from("tasks").select("task_id, meeting_starts_at, meeting_duration_minutes").eq("created_by", userId).gte("meeting_starts_at", early).lt("meeting_starts_at", to)),
        soft("task meetings", () => sb.from("tasks").select("task_id, meeting_starts_at, meeting_duration_minutes").contains("assignees", [{ userId }]).gte("meeting_starts_at", early).lt("meeting_starts_at", to)),
      ]);
      const add = (startIso: unknown, minutes: unknown): void => {
        const start = Date.parse(String(startIso));
        const length = Number(minutes);
        if (Number.isFinite(start)) out.push({ start, end: start + (length >= 5 && length <= 480 ? length : FOLLOW_UP_MINUTES) * 60_000 });
      };
      for (const m of meetings) if (!ownMeetings.has(m.id)) add(m.starts_at, m.duration_minutes);
      for (const f of followUps) {
        // A follow-up given to somebody else is theirs, and the one a booking made is counted as the booking.
        if (own.has(f.id) || (f.assigned_to && f.assigned_to !== userId)) continue;
        add(f.due_date, FOLLOW_UP_MINUTES);
      }
      const seen = new Set<string>();
      for (const t of [...madeTasks, ...givenTasks]) {
        if (seen.has(String(t.task_id))) continue;
        seen.add(String(t.task_id));
        add(t.meeting_starts_at, t.meeting_duration_minutes ?? FOLLOW_UP_MINUTES);
      }
      return out;
    },

    async insertBooking(b) {
      const got = await sb
        .from("crm_bookings")
        .insert({
          page_id: b.pageId,
          organization_id: b.organizationId,
          workspace_id: b.workspaceId,
          user_id: b.userId,
          title: b.title,
          starts_at: b.startsAt,
          ends_at: b.endsAt,
          name: b.name,
          email: b.email,
          phone: b.phone,
          answers: b.answers,
          time_zone: b.timeZone,
          location_kind: b.locationKind,
          location_detail: b.locationDetail,
          token_hash: b.tokenHash,
        })
        .select("id")
        .single();
      if (slotTaken(got.error)) return "taken";
      return { id: String((must(got) as Row).id) };
    },

    async bookingByToken(tokenHash) {
      const got = await sb.from("crm_bookings").select("*").eq("token_hash", tokenHash).maybeSingle();
      if (notThere(got.error)) return null;
      const r = must(got) as Row | null;
      if (r) return bookingFrom(r);
      // The link a reminder carries is a second one (migration 284). Before that there is none.
      const second = await sb.from("crm_bookings").select("*").eq("remind_token_hash", tokenHash).maybeSingle();
      if (notThere(second.error)) return null;
      const other = must(second) as Row | null;
      return other ? bookingFrom(other) : null;
    },

    async bookingById(id) {
      const got = await sb.from("crm_bookings").select("*").eq("id", id).maybeSingle();
      if (notThere(got.error)) return null;
      const r = must(got) as Row | null;
      return r ? bookingFrom(r) : null;
    },

    async changeBooking(id, patch) {
      const o: Row = { updated_at: new Date().toISOString() };
      if (patch.startsAt !== undefined) o.starts_at = patch.startsAt;
      if (patch.endsAt !== undefined) o.ends_at = patch.endsAt;
      if (patch.timeZone !== undefined) o.time_zone = patch.timeZone;
      if (patch.sequence !== undefined) o.sequence = patch.sequence;
      if (patch.status !== undefined) o.status = patch.status;
      if (patch.cancelledAt !== undefined) o.cancelled_at = patch.cancelledAt;
      if (patch.cancelledBy !== undefined) o.cancelled_by = patch.cancelledBy;
      if (patch.contactId !== undefined) o.contact_id = patch.contactId;
      if (patch.taskId !== undefined) o.task_id = patch.taskId;
      // Only a video booking has these (migration 281): nothing else ever names the columns.
      if (patch.meetingId !== undefined) o.meeting_id = patch.meetingId;
      if (patch.roomName !== undefined) o.room_name = patch.roomName;
      if (patch.joinUrl !== undefined) o.join_url = patch.joinUrl;
      if (patch.movedAt !== undefined) o.moved_at = patch.movedAt;
      let got = await sb.from("crm_bookings").update(o).eq("id", id);
      // Before migration 284 a booking does not keep when it was moved: the move itself is still saved.
      if (o.moved_at !== undefined && notThere(got.error)) {
        delete o.moved_at;
        got = await sb.from("crm_bookings").update(o).eq("id", id);
      }
      if (slotTaken(got.error)) return "taken";
      must(got);
      return "ok";
    },

    leadByEmail: (workspaceId, email) => forms.leadByEmail(workspaceId, email),
    insertLead: (lead) => forms.insertLead(lead),
    doNotContact: async (organizationId, email, phone) => (forms.doNotContact ? forms.doNotContact(organizationId, email, phone) : false),
    companyByName: (organizationId, workspaceId, name, ownerId) => forms.companyByName(organizationId, workspaceId, name, ownerId),

    async addMeeting(m) {
      const got = await sb
        .from("crm_meetings")
        .insert({
          organization_id: m.organizationId,
          workspace_id: m.workspaceId,
          contact_id: m.contactId,
          title: m.title,
          starts_at: m.startsAt,
          duration_minutes: m.durationMinutes,
          room_name: m.roomName,
          join_url: m.joinUrl,
          // The server writes it, so nobody is signed in: the meeting is put down as the person's own.
          created_by: m.userId,
        })
        .select("*")
        .single();
      // Meetings are not in this database (migration 221): the call can still be held, on the long link.
      if (notThere(got.error)) return null;
      const row = must(got) as Row;
      return { id: String(row.id), shortCode: typeof row.short_code === "string" ? row.short_code : null };
    },

    async moveMeeting(id, startsAt, joinUrl) {
      const got = await sb.from("crm_meetings").update({ starts_at: startsAt, join_url: joinUrl, updated_at: new Date().toISOString() }).eq("id", id).select("*").maybeSingle();
      if (notThere(got.error)) return null;
      const row = must(got) as Row | null;
      return row ? { shortCode: typeof row.short_code === "string" ? row.short_code : null } : null;
    },

    async cancelMeeting(id) {
      const now = new Date().toISOString();
      const got = await sb.from("crm_meetings").update({ cancelled_at: now, updated_at: now }).eq("id", id);
      if (!notThere(got.error)) must(got);
    },

    async activity(lead, description, bookingId) {
      must(
        await sb.from("crm_activities").insert({
          organization_id: lead.organizationId,
          workspace_id: lead.workspaceId,
          user_id: null,
          type: "meeting",
          description,
          contact_id: lead.id,
          metadata: { source: "booking", bookingId },
        }),
      );
    },

    async addFollowUp(f) {
      const row: Row = {
        organization_id: f.organizationId,
        workspace_id: f.workspaceId,
        owner_id: f.userId,
        assigned_to: f.userId,
        contact_id: f.contactId,
        title: f.title,
        description: f.description,
        due_date: f.dueAt,
        priority: "medium",
        status: "pending",
        kind: "meeting",
      };
      let got = await sb.from("crm_tasks").insert(row).select("id").single();
      // Before follow-ups had kinds (migration 194): a plain follow-up.
      if (got.error && notThere(got.error) && /kind/.test(got.error.message ?? "")) {
        delete row.kind;
        got = await sb.from("crm_tasks").insert(row).select("id").single();
      }
      return String((must(got) as Row).id);
    },

    async moveFollowUp(id, dueAt) {
      must(await sb.from("crm_tasks").update({ due_date: dueAt }).eq("id", id).neq("status", "completed"));
    },

    async removeFollowUp(id) {
      // One that was already done stays: it is part of what happened.
      must(await sb.from("crm_tasks").delete().eq("id", id).neq("status", "completed"));
    },

    async notify(userIds, title, message, link) {
      if (userIds.length === 0) return;
      const now = new Date().toISOString();
      must(
        await sb.from("notifications").insert(
          userIds.map((userId) => ({ user_id: userId, type: "crm_booking", title, message, task_id: null, project_id: null, actor_user_id: null, actor_display_name: null, read: false, link, created_at: now })),
        ),
      );
    },

    admins: (organizationId) => forms.admins(organizationId),

    async suppressed(organizationId, email) {
      // The suppression list belongs to the Email area. Where its table does not exist, nobody can have unsubscribed.
      const got = await sb.from("email_suppressions").select("email").eq("organization_id", organizationId).eq("email", email.trim().toLowerCase()).limit(1);
      return !got.error && Array.isArray(got.data) && got.data.length > 0;
    },

    async logEvent(e) {
      const got = await sb.from("crm_booking_events").insert({
        organization_id: e.organizationId,
        workspace_id: e.workspaceId,
        user_id: e.userId,
        page_id: e.pageId,
        booking_id: e.bookingId,
        kind: e.kind,
        actor_kind: e.actor.kind,
        actor_id: e.actor.kind === "member" ? e.actor.id : null,
        detail: e.detail,
      });
      // The log is not there yet (migration 284): what happened is simply not written down.
      if (!notThere(got.error)) must(got);
    },

    async hostAccess(organizationId, userId) {
      const [org, chosen] = await Promise.all([
        sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle(),
        // Only the rows that say something about Booking: its own, and the CRM's from when Booking was a part of it.
        // And the Email button of a lead: "Email this link" needs it too (shareEmail.ts).
        sb.from("org_member_access").select("area, level").eq("organization_id", organizationId).eq("user_id", userId).in("area", ["booking", "crm", OLD_BOOKING_PART, "crm_lead_email"]),
      ]);
      const o = must(org) as Row | null;
      let role: string | null = null;
      if (o && o.owner_id === userId) role = "owner";
      else if (o) {
        const member = (Array.isArray(o.members) ? (o.members as Row[]) : []).find((m) => m && m.userId === userId);
        // Active unless it says otherwise, as everywhere else in the app.
        const active = member && (member.status === undefined || member.status === null || member.status === "active");
        if (active) role = typeof member.role === "string" && member.role ? member.role : "member";
      }
      const rows: Record<string, string> = {};
      // Before the owner could choose pages for one person (migration 213) nothing was chosen for anybody.
      const list = notThere(chosen.error) ? [] : ((must(chosen) as Row[] | null) ?? []);
      for (const r of list) if (typeof r.area === "string" && typeof r.level === "string") rows[r.area] = r.level;
      return { role, rows };
    },

    // ── Reminders before the meeting ──────────────────────────────────────

    async bookingsToRemind(from, to, limit) {
      const got = await sb.from("crm_bookings").select("*").eq("status", "booked").gt("starts_at", from).lte("starts_at", to).order("starts_at", { ascending: true }).limit(limit);
      if (notThere(got.error)) return [];
      return ((must(got) as Row[] | null) ?? []).map(reminderBookingFrom);
    },

    async remindersFor(bookingIds) {
      if (bookingIds.length === 0) return [];
      const got = await sb.from("crm_booking_reminders").select("id, booking_id, kind, recipient, starts_at, status, attempts, claimed_at").in("booking_id", bookingIds);
      if (notThere(got.error)) return null;
      return ((must(got) as Row[] | null) ?? []).flatMap((r) => {
        const row = reminderFrom(r);
        return row ? [row] : [];
      });
    },

    async claimReminder(r, now) {
      const got = await sb
        .from("crm_booking_reminders")
        .insert({ booking_id: r.bookingId, kind: r.kind, recipient: r.to, starts_at: r.startsAt, status: "claimed", attempts: 1, claimed_at: now })
        .select("id")
        .maybeSingle();
      // Another run wrote it first (the unique rule): it is theirs.
      if (got.error && got.error.code === "23505") return null;
      const row = must(got) as Row | null;
      return row ? String(row.id) : null;
    },

    async reclaimReminder(row, now) {
      // Only when it is still as it was read: two runs never both take it.
      const got = await sb
        .from("crm_booking_reminders")
        .update({ status: "claimed", attempts: row.attempts + 1, claimed_at: now, updated_at: now })
        .eq("id", row.id).eq("status", row.status).eq("attempts", row.attempts)
        .select("id");
      const rows = must(got) as Row[] | null;
      return Array.isArray(rows) && rows.length === 1;
    },

    async finishReminder(id, status, problem) {
      const now = new Date().toISOString();
      must(
        await sb.from("crm_booking_reminders")
          .update({ status, sent_at: status === "sent" ? now : null, problem: problem ? problem.slice(0, 60) : null, updated_at: now })
          .eq("id", id),
      );
    },

    async setRemindToken(bookingId, tokenHash) {
      must(await sb.from("crm_bookings").update({ remind_token_hash: tokenHash }).eq("id", bookingId));
    },
  };
}

/** A booking with what a reminder is planned from. `moved_at` is there from migration 284 on. */
const reminderBookingFrom = (r: Row): ReminderBooking => {
  const moment = (v: unknown): number => (v instanceof Date ? v.getTime() : typeof v === "string" ? Date.parse(v) : Number.NaN);
  const moved = moment(r.moved_at);
  const setAt = Number.isFinite(moved) ? moved : moment(r.created_at);
  return {
    ...bookingFrom(r),
    // A booking whose own times cannot be read gets no reminder (reminderDue refuses a moment that is not one).
    setAt: Number.isFinite(setAt) ? new Date(setAt).toISOString() : "",
    remindTokenHash: typeof r.remind_token_hash === "string" && /^[0-9a-f]{64}$/.test(r.remind_token_hash) ? r.remind_token_hash : null,
  };
};

/** A row of crm_booking_reminders, or null when it is not one the run knows. */
const reminderFrom = (r: Row): ReminderRow | null => {
  const kind = r.kind as ReminderKind;
  const to = r.recipient as ReminderTo;
  const status = r.status as ReminderRow["status"];
  if (!REMINDER_KINDS.includes(kind) || !REMINDER_TOS.includes(to) || !["claimed", "sent", "failed", "skipped"].includes(status)) return null;
  return {
    id: String(r.id), bookingId: String(r.booking_id), kind, to, startsAt: new Date(r.starts_at).toISOString(), status,
    attempts: whole(r.attempts, 1, 0, 1000), claimedAt: new Date(r.claimed_at ?? 0).toISOString(),
  };
};
