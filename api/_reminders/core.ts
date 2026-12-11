import type { OrgRole } from "../_signroom/context.js";
import { areaPageOpen, type AccessRows } from "./shared/pageAccess.js";
import { REMINDER_TYPES, type NoticeDetails, type ReminderPrefKey, type ReminderType } from "./shared/types.js";
import { safeTimeZone } from "./times.js";

/**
 * The groundwork every reminder stands on.
 *
 *   claimReminder()  exactly once. One row of reminder_log (migration 285) for
 *                    a kind, the thing it is about, the person and a slot (a
 *                    day, a week, a moment). Only the call that wrote the row
 *                    may send. Deleting the notice in the app changes nothing:
 *                    the log, not the notice, remembers that it went.
 *   notifyPerson()   the one way a server tells a person something. It reads
 *                    the person's own switch first, writes the bell row with
 *                    its page and its workspace (so the bell follows the
 *                    workspace switcher), and the database queues the email
 *                    (trigger notifications_enqueue_email, migration 285).
 *   reach / opens    which workspaces a person opens, by the same rule as the
 *                    database (can_access_workspace): never a notice about a
 *                    workspace somebody cannot open.
 *   usesPage         whether the page a notice is about is open for the person
 *                    (Team page, "Pages"): somebody whose CRM is switched off
 *                    gets no CRM reminders, somebody without HR no HR ones.
 *
 * A reminder never decides anything, never writes to a person outside the
 * team, and uses fixed words (no AI).
 *
 * How to add a reminder (about ten lines), in a file of its own:
 *
 *   export interface ThingReads { thingsDue(until: string, limit: number): Promise<Thing[]> }
 *   export async function remindSomething(ctx: ReminderContext<ReminderBase & ThingReads>): Promise<number> {
 *     let sent = 0;
 *     for (const thing of await ctx.store.thingsDue(ctx.now.toISOString(), 100)) {
 *       if (ctx.outOfTime()) break;
 *       const person = await ctx.person(thing.userId);
 *       if (!isMorningOrLater(ctx.now, person.timeZone)) continue;
 *       if (!(await ctx.canOpen(thing.userId, thing.organizationId, thing.workspaceId))) continue;   // canOpenCrm for leads and deals
 *       if (!(await claimReminder(ctx.store, "thing_due", thing.id, thing.userId, localDate(ctx.now, person.timeZone)))) continue;
 *       if (await notifyPerson(ctx.store, { userId: thing.userId, type: "hr_reminder", title: "…", message: "…", link: "/hr", workspaceId: null, prefKey: "hrReminders" })) sent += 1;
 *     }
 *     return sent;
 *   }
 *
 * then add it to REMINDER_JOBS in run.ts, ThingReads to ReminderStore
 * (store.ts) with its reads in supabaseStore.ts and fakeStore.ts, and a test
 * beside the others (tests/unit/reminders). A type that is not in
 * REMINDER_TYPES yet: add it there, to notification_email_types in a new
 * database file, and to the email function's list (the tests say where).
 */

// ── what is stored ──────────────────────────────────────────────────────

/** A person as a reminder needs them: their own time zone and their switches. */
export type ReminderPerson = {
  userId: string;
  /** A zone the runtime knows; "UTC" when they chose none. */
  timeZone: string;
  /** user_profiles.notification_preferences as stored. A key that is missing counts as on. */
  prefs: Record<string, unknown>;
};

/** A workspace a person opens, and what they are in the organisation it belongs to. */
export type OpenWorkspace = { workspaceId: string; name: string; organizationId: string; role: OrgRole };

/** Everything a person opens. */
export type Reach = {
  workspaces: OpenWorkspace[];
  /**
   * Their organisations. `fenced`: an Org admin who opens some workspaces only (267, 272).
   * `access`: the pages the owner opened or closed for them on the Team page (org_member_access), by page.
   */
  orgs: Array<{ organizationId: string; role: OrgRole; fenced: boolean; ownerId: string | null; access: AccessRows }>;
};

/** The bell row a reminder writes. */
export type NoticeRow = {
  userId: string;
  type: string;
  title: string;
  message: string;
  link: string | null;
  workspaceId: string | null;
  details: NoticeDetails | null;
};

/** The part of the store every reminder uses. Each reminder adds its own reads (see store.ts). */
export interface ReminderBase {
  /** False while migration 285 has not been run. It throws when that cannot be told. */
  ready(): Promise<boolean>;
  /** Writes the log row. True only for the call that wrote it. */
  claim(kind: string, subjectId: string, userId: string, slot: string): Promise<boolean>;
  /** Of these things, the ones that already have a row of this kind. In any slot, or in the one given; for anybody, or for the person given. */
  claimed(kind: string, subjectIds: string[], slot?: string, userId?: string): Promise<string[]>;
  /** These people's time zones as stored and their switches. Somebody with no profile is simply absent. */
  people(userIds: string[]): Promise<Array<{ userId: string; timeZone: string | null; prefs: Record<string, unknown> }>>;
  /** The workspaces the person opens. */
  reach(userId: string): Promise<Reach>;
  /** Every time zone people have stored, as stored ("" for none). */
  timeZones(): Promise<string[]>;
  /**
   * People whose stored zone is one of these and who have no row of `kind`
   * for themselves in that zone's slot yet. In a steady order, so every
   * person's turn comes.
   */
  peopleToServe(kind: string, zones: Array<{ zone: string; slot: string }>, limit: number): Promise<Array<{ userId: string; timeZone: string }>>;
  insertNotice(row: NoticeRow): Promise<void>;
}

// ── exactly once ────────────────────────────────────────────────────────

/**
 * The kind of the morning pass (morning.ts): one row for a person and their
 * own date says "looked at this morning". A reminder that would only repeat
 * the summary waits for that row.
 */
export const MORNING = "morning";

/** The user id of a log row that only says "looked at, nobody to tell". */
export const NOBODY = "00000000-0000-0000-0000-000000000000";

/**
 * Takes the one chance to send a reminder. True only when this call wrote the
 * row: send then, and only then.
 *
 *   kind       what reminder it is ("crm_follow_up_due")
 *   subjectId  the thing it is about (a follow-up's id; the person's own id for a summary)
 *   userId     the person it is for
 *   slot       when it counts for: a day "2026-12-11", a week "2026-W50", a moment, or "once"
 */
export async function claimReminder(store: Pick<ReminderBase, "claim">, kind: string, subjectId: string, userId: string, slot: string): Promise<boolean> {
  if (!kind || !subjectId || !userId || !slot) return false;
  return store.claim(kind, subjectId, userId, slot);
}

// ── telling a person ────────────────────────────────────────────────────

export type Notice = {
  userId: string;
  /** One of REMINDER_TYPES for a notice that is also emailed; any other type is written to the bell only. */
  type: ReminderType | (string & {});
  title: string;
  message: string;
  /** The page of this app it opens ("/crm/contacts/…"), or null. */
  link: string | null;
  /** The workspace it belongs to, so the bell shows it there only; null for a notice about the whole team or several workspaces. */
  workspaceId: string | null;
  /** The person's switch it obeys; null for a notice no switch stops. */
  prefKey: ReminderPrefKey | null;
  /** What the email lists under the message. */
  details?: NoticeDetails;
};

const TITLE_MAX = 200;
const MESSAGE_MAX = 1000;
const LINK_MAX = 300;

/** Words for a notice: one line, no control characters, cut to a length. Never HTML: the bell and the email both show it as text. */
export function plain(value: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const text = String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** A path inside this app, or null (the same rule as the bell's own check, src/lib/notificationLink.ts). */
export function appPath(link: string | null | undefined): string | null {
  if (typeof link !== "string" || link.length < 2 || link.length > LINK_MAX) return null;
  if (!link.startsWith("/") || link.startsWith("//") || link.includes("\\")) return null;
  return /^[!-~]+$/.test(link) ? link : null;
}

/**
 * Tells one person: the bell row, and through the database its email. False
 * when the person switched this kind of notice off (nothing is written), or
 * there is no such person.
 */
export async function notifyPerson(store: Pick<ReminderBase, "people" | "insertNotice">, n: Notice): Promise<boolean> {
  if (!n.userId || n.userId === NOBODY) return false;
  const [person] = await store.people([n.userId]);
  if (!person) return false;
  if (n.prefKey && person.prefs[n.prefKey] === false) return false;
  await store.insertNotice({
    userId: n.userId,
    type: n.type,
    title: plain(n.title, TITLE_MAX),
    message: plain(n.message, MESSAGE_MAX),
    link: appPath(n.link),
    workspaceId: n.workspaceId || null,
    details: n.details && n.details.groups && n.details.groups.length > 0 ? n.details : null,
  });
  return true;
}

/** The switch of a reminder type (REMINDER_TYPES), for callers that only know the type. */
export const prefKeyOf = (type: ReminderType): ReminderPrefKey => REMINDER_TYPES[type];

// ── who opens what ──────────────────────────────────────────────────────

/** True when the person opens this workspace. Without a workspace: only the owner and an Org admin who is not fenced (as can_access_crm_scope). */
export function opens(reach: Reach, organizationId: string | null | undefined, workspaceId: string | null | undefined): boolean {
  if (workspaceId) return reach.workspaces.some((w) => w.workspaceId === workspaceId);
  const org = reach.orgs.find((o) => o.organizationId === organizationId);
  return !!org && (org.role === "owner" || (org.role === "admin" && !org.fenced));
}

/** The person's place in the organisation a thing belongs to (found by its workspace when it has one), or undefined. */
export function orgOf(reach: Reach, organizationId: string | null | undefined, workspaceId: string | null | undefined): Reach["orgs"][number] | undefined {
  const id = (workspaceId ? reach.workspaces.find((w) => w.workspaceId === workspaceId)?.organizationId : undefined) ?? organizationId;
  return reach.orgs.find((o) => o.organizationId === id);
}

/**
 * True when the person opens this workspace and the page is open for them
 * ("crm", "email", "social", "calls", "hr": the pages of the Team page). The
 * one rule the app's menu uses (shared/pageAccess.ts): the owner has every
 * page, an admin until one is closed, a member what was given, a viewer none.
 */
export function usesPage(reach: Reach, organizationId: string | null | undefined, workspaceId: string | null | undefined, page: string): boolean {
  if (!opens(reach, organizationId, workspaceId)) return false;
  const org = orgOf(reach, organizationId, workspaceId);
  return !!org && areaPageOpen(org.role, org.access, page);
}

/** The same, for something of the CRM: a viewer (a client) and somebody whose CRM is switched off are never told about leads and deals. */
export const opensCrm = (reach: Reach, organizationId: string | null | undefined, workspaceId: string | null | undefined): boolean =>
  usesPage(reach, organizationId, workspaceId, "crm");

// ── one scheduled run ───────────────────────────────────────────────────

/** What one run hands to every reminder: the store, the moment, and what was already read in this run. */
export type ReminderContext<S extends ReminderBase = ReminderBase> = {
  store: S;
  now: Date;
  /** True once the run has used its time: a reminder stops at the next thing and goes on in five minutes. */
  outOfTime(): boolean;
  /** The person, read once in a run. Somebody with no profile gets UTC and every switch on. */
  person(userId: string): Promise<ReminderPerson>;
  /** Reads several people in one go, so the calls to person() that follow cost nothing. */
  preload(userIds: string[]): Promise<void>;
  /** What the person opens, read once in a run. */
  reach(userId: string): Promise<Reach>;
  /** True when the person opens this workspace (anybody of the team, a viewer too). */
  canOpen(userId: string, organizationId: string | null | undefined, workspaceId: string | null | undefined): Promise<boolean>;
  /** True when the person opens this workspace's CRM (never a viewer, never somebody whose CRM page is switched off). */
  canOpenCrm(userId: string, organizationId: string | null | undefined, workspaceId: string | null | undefined): Promise<boolean>;
  /** True when the person opens this workspace and this page is open for them ("crm", "email", "social", "calls", "hr"). */
  canUsePage(userId: string, organizationId: string | null | undefined, workspaceId: string | null | undefined, page: string): Promise<boolean>;
};

export function reminderContext<S extends ReminderBase>(store: S, now: Date, outOfTime: () => boolean = () => false): ReminderContext<S> {
  const people = new Map<string, Promise<ReminderPerson>>();
  const reaches = new Map<string, Promise<Reach>>();
  const shaped = (userId: string, p: { timeZone: string | null; prefs: Record<string, unknown> } | undefined): ReminderPerson => ({ userId, timeZone: safeTimeZone(p?.timeZone), prefs: p?.prefs ?? {} });
  const person = (userId: string): Promise<ReminderPerson> => {
    let found = people.get(userId);
    if (!found) {
      found = store.people([userId]).then((rows) => shaped(userId, rows[0]));
      people.set(userId, found);
    }
    return found;
  };
  const preload = async (userIds: string[]): Promise<void> => {
    const missing = [...new Set(userIds)].filter((id) => id && !people.has(id));
    if (missing.length === 0) return;
    const rows = store.people(missing);
    for (const id of missing) people.set(id, rows.then((found) => shaped(id, found.find((r) => r.userId === id))));
    await rows;
  };
  const reach = (userId: string): Promise<Reach> => {
    let found = reaches.get(userId);
    if (!found) {
      found = store.reach(userId);
      reaches.set(userId, found);
    }
    return found;
  };
  return {
    store,
    now,
    outOfTime,
    person,
    preload,
    reach,
    canOpen: async (userId, organizationId, workspaceId) => opens(await reach(userId), organizationId, workspaceId),
    canOpenCrm: async (userId, organizationId, workspaceId) => opensCrm(await reach(userId), organizationId, workspaceId),
    canUsePage: async (userId, organizationId, workspaceId, page) => usesPage(await reach(userId), organizationId, workspaceId, page),
  };
}
