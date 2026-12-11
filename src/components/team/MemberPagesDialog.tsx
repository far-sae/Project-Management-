// The screen on the Team page where the owner chooses what one person sees
// and can use: a member or an admin (only the owner is never limited). It fills
// the whole window: every page is a card with its switch (and how much of it,
// where a page has admin things), and under it a switch for each part of the
// page (each tab or window), so one part can be closed while the rest of the
// page is open. The project page, Settings and the risky actions are cards of
// their own. Nothing is kept until Save is pressed.
//
// For a viewer (who only looks) the window shows only Messages and the AI:
// a viewer messages only people in their projects and has no AI until the
// owner gives it (lib/memberAccess.ts, VIEWER_PARTS).
//
// The AI (the AI page and one switch per agent) is off for a member and a
// viewer until given, and on for an admin until closed. So are buyer groups
// and lookalikes (CRM). Payroll tax (HR) is off for everybody but the owner
// until given, an admin too. An admin may open this window for a member or a
// viewer too, but changes only these switches, and only those the admin has
// themselves; everything else is read-only for them (the database says the
// same: 262_ai_access_by_admins.sql and 275_buyer_groups.sql).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import {
  ACCESS_PAGES, ACCESS_PARTS, ADMIN_GIVABLE_KEYS, OPT_IN_PARTS, PART_SECTIONS, VIEWER_OPT_IN_PARTS, VIEWER_PARTS, bookingOpenFor, closedParts, hasOwnPages, isOptIn, pagesFor, partsOf,
  type AccessArea, type AccessLevel, type AccessPage, type AccessPart, type AccessRole, type MemberAccess, type PartHome,
} from '@/lib/memberAccess';
import { hasLiveBookingPage } from '@/services/supabase/crmHub/booking';
import { clearMemberPages, saveAdminPages, saveGivenParts, saveMemberPages } from '@/services/supabase/memberAccess';

/** Shown on every switch an admin cannot change. */
export const OWNER_ONLY_NOTE = 'Only the owner can change this.';
/**
 * Shown under the switch of Booking while it is being closed for somebody whose
 * booking page is on: the server stops their public link with it, and keeps
 * the meetings people already booked (api/_booking/router.ts).
 */
export const BOOKING_LINK_STOPS_NOTE = 'Their booking link stops working. Meetings already booked stay.';

interface Props {
  /** The person whose pages are chosen. Null: the screen is closed. An admin has every page until one is closed. */
  member: { userId: string; name: string; admin?: boolean; viewer?: boolean } | null;
  organizationId: string;
  /** What was chosen for this person before, if anything. */
  access: MemberAccess | undefined;
  /** The person who is choosing. */
  grantedBy?: string;
  /** A page whose plan feature the organisation does not have is left out. */
  hasFeature: (feature: NonNullable<AccessPage['feature']>) => boolean;
  onOpenChange: (open: boolean) => void;
  /** The new rows of this person; undefined when they are a standard member again. */
  onSaved: (access: MemberAccess | undefined) => void;
  /** Who is choosing: the owner (everything), or an admin (only the switches that are given, for a member or a viewer). */
  editor?: 'owner' | 'admin';
  /** For an admin: the switches they may change (the AI, buyer groups and payroll tax they have themselves). */
  mayGive?: readonly string[];
}

type Group = AccessPage['group'] | 'Settings' | 'Actions';
const GROUPS: Group[] = ['Work', 'Sales and marketing', 'People', 'Settings', 'Actions'];

/** The parts of a card, under their own small headings where they have one (the tabs first). */
const bySub = (parts: AccessPart[]): Array<{ sub: string | null; parts: AccessPart[] }> => {
  const out: Array<{ sub: string | null; parts: AccessPart[] }> = [];
  for (const part of parts) {
    const sub = part.sub ?? null;
    const at = out.find((g) => g.sub === sub);
    if (at) at.parts.push(part); else out.push({ sub, parts: [part] });
  }
  return out;
};

const initials = (name: string): string =>
  name.split(/\s+/).map((w) => w.charAt(0)).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';

export const MemberPagesDialog: React.FC<Props> = ({ member, organizationId, access, grantedBy, hasFeature, onOpenChange, onSaved, editor = 'owner', mayGive = [] }) => {
  const admin = Boolean(member?.admin);
  /** An admin is choosing: only the switches they have themselves (the AI, buyer groups, payroll tax) can change; the rest is read-only. */
  const readOnly = editor === 'admin';
  const canChange = (key: string): boolean => !readOnly || (ADMIN_GIVABLE_KEYS.includes(key) && mayGive.includes(key));
  const viewer = !admin && Boolean(member?.viewer);
  const role: AccessRole = viewer ? 'viewer' : admin ? 'admin' : 'member';
  const [pages, setPages] = useState<Record<AccessArea, AccessLevel>>(() => pagesFor(access, { admin }));
  /** The parts that are closed: a part not named here is open. */
  const [closed, setClosed] = useState<Record<string, AccessLevel>>(() => closedParts(access, role));
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null);
  const memberId = member?.userId ?? null;

  // Only when the screen opens for a person: what they have is not put back while the owner is switching.
  const accessNow = useRef(access);
  accessNow.current = access;
  useEffect(() => {
    if (!memberId) return;
    setPages(pagesFor(accessNow.current, { admin }));
    setClosed(closedParts(accessNow.current, role));
    setFind('');
  }, [memberId, admin, role]);

  // A viewer has no pages to choose: only Messages and the AI page.
  const offered = useMemo(() => (viewer ? [] : ACCESS_PAGES.filter((p) => !p.feature || hasFeature(p.feature))), [hasFeature, viewer]);

  // Closing Booking for a person stops their public booking link too. The owner is told under the switch, when
  // the person has a booking page that is on: asked once, when the screen opens for them. Not known yet: nothing
  // is said. Could not be read: it is said anyway, so the owner is never left without the warning.
  const bookingOffered = offered.some((p) => p.area === 'booking');
  const [livePage, setLivePage] = useState<{ of: string; live: boolean | null } | null>(null);
  useEffect(() => {
    if (!memberId || readOnly || !bookingOffered) return;
    let alive = true;
    void hasLiveBookingPage(organizationId, memberId).then((live) => { if (alive) setLivePage({ of: memberId, live }); });
    return () => { alive = false; };
  }, [memberId, organizationId, readOnly, bookingOffered]);
  const livePageKnown = livePage !== null && livePage.of === memberId;
  /** They have Booking today, by the rule the public booking page asks too: only then does closing it stop anything. */
  const hasBookingNow = bookingOpenFor({ role, rows: access ?? {} });
  const bookingLinkStops = !readOnly && bookingOffered && hasBookingNow && pages.booking === 'off' && livePageKnown && livePage.live !== false;
  /** The parts of a card this person can be given. */
  const partsFor = (home: PartHome): AccessPart[] => (viewer ? partsOf(home).filter((p) => VIEWER_PARTS.includes(p.key)) : partsOf(home));
  const sectionsOffered = viewer ? PART_SECTIONS.filter((sec) => sec.id === 'messages' || sec.id === 'ai') : PART_SECTIONS;
  const own = hasOwnPages(access);
  const closedBefore = closedParts(access, role);
  const partsChanged = JSON.stringify(Object.keys(closed).sort()) !== JSON.stringify(Object.keys(closedBefore).sort());
  const changed = JSON.stringify(pages) !== JSON.stringify(pagesFor(access, { admin })) || partsChanged;
  const name = member?.name ?? 'This person';
  const pagesOnCount = offered.filter((p) => pages[p.area] !== 'off').length;
  const partsClosedCount = viewer ? VIEWER_PARTS.filter((k) => closed[k]).length : Object.keys(closed).length;

  const set = (area: AccessArea, level: AccessLevel) => setPages((old) => ({ ...old, [area]: level }));
  const setPart = (key: string, open: boolean) => setClosed((old) => {
    const next = { ...old };
    if (open) delete next[key]; else next[key] = 'off';
    return next;
  });
  const setAllParts = (area: PartHome, open: boolean) => setClosed((old) => {
    const next = { ...old };
    for (const part of partsFor(area)) {
      if (open) delete next[part.key]; else next[part.key] = 'off';
    }
    return next;
  });

  const words = find.trim().toLowerCase();
  const hit = (label: string) => label.toLowerCase().includes(words);
  const matches = (page: AccessPage): boolean => !words || hit(page.label) || partsOf(page.area).some((p) => hit(p.label));
  const sectionMatches = (id: PartHome, label: string): boolean => !words || hit(label) || partsFor(id).some((p) => hit(p.label));

  const save = async () => {
    if (!member) return;
    setBusy('save');
    try {
      if (readOnly) {
        // An admin: only the AI switches, buyer groups and payroll tax. For a member or a viewer they are off until
        // given, so a switch turned on gets a row 'use' and one turned off loses its row.
        const give = ADMIN_GIVABLE_KEYS.filter((k) => !closed[k] && closedBefore[k] && canChange(k));
        const take = ADMIN_GIVABLE_KEYS.filter((k) => closed[k] && !closedBefore[k] && canChange(k));
        await saveGivenParts(organizationId, member.userId, give, take, grantedBy);
        const next: MemberAccess = { ...(access ?? {}) };
        for (const k of give) next[k] = 'use';
        for (const k of take) delete next[k];
        onSaved(Object.keys(next).length ? next : undefined);
      } else if (viewer) {
        // A viewer: Messages is open until closed ('off'); whom they message and the AI page are closed until given ('use').
        // Only what differs from that is kept; the rest of the rows are taken away.
        const optIn = (key: string) => VIEWER_OPT_IN_PARTS.includes(key);
        const shut = VIEWER_PARTS.filter((k) => !optIn(k) && closed[k]);
        const given: Record<string, AccessLevel> = {};
        for (const k of VIEWER_PARTS) if (optIn(k) && !closed[k]) given[k] = 'use';
        const open = VIEWER_PARTS.filter((k) => (optIn(k) ? Boolean(closed[k]) : !closed[k]));
        await saveAdminPages(organizationId, member.userId, shut, open, grantedBy, given);
        const next: MemberAccess = { ...given };
        for (const key of shut) next[key] = 'off';
        onSaved(Object.keys(next).length ? next : undefined);
      } else if (admin) {
        // An admin keeps a row only for what is closed: a page or part without a row is open for them.
        // HR is the other way round: it is the owner's, so an admin has it only with a row that gives it.
        // So is a part that is off for an admin until given (payroll tax): switched on, it is kept as a row 'use'.
        const hrLevel = pages.hr;
        const given: Record<string, AccessLevel> = hrLevel === 'use' || hrLevel === 'manage' ? { hr: hrLevel } : {};
        for (const key of OPT_IN_PARTS.admin) if (!closed[key]) given[key] = 'use';
        // Booking was a part of the CRM: without a row of its own it is read as the CRM is (lib/memberAccess.ts,
        // withBookingCarriedOver). So Booking left on while the CRM is closed is kept as a row that says so.
        if (offered.some((p) => p.area === 'booking') && pages.booking !== 'off' && pages.crm === 'off') given.booking = 'manage';
        const others = offered.filter((p) => p.area !== 'hr');
        const shut = [...others.filter((p) => pages[p.area] === 'off').map((p) => p.area as string), ...Object.keys(closed)];
        const open = [
          ...others.filter((p) => pages[p.area] !== 'off').map((p) => p.area as string),
          ...(given.hr ? [] : ['hr']),
          ...ACCESS_PARTS.map((p) => p.key).filter((k) => !closed[k] && !given[k]),
        ];
        await saveAdminPages(organizationId, member.userId, shut, open, grantedBy, given);
        const next: MemberAccess = { ...given };
        for (const key of shut) next[key] = 'off';
        onSaved(Object.keys(next).length ? next : undefined);
      } else {
        // Parts are written only when one is closed now or was closed before: a page alone is saved as it always was.
        // The AI, buyer groups and payroll tax are the other way round for a member (off until given): only a switch that changed is written.
        const partRows: Record<string, AccessLevel> = {};
        for (const key of Object.keys(closed)) if (!(isOptIn(key, 'member') && closedBefore[key])) partRows[key] = 'off';
        for (const key of Object.keys(closedBefore)) if (!closed[key]) partRows[key] = 'use';
        if (Object.keys(partRows).length) await saveMemberPages(organizationId, member.userId, pages, grantedBy, partRows);
        else await saveMemberPages(organizationId, member.userId, pages, grantedBy);
        // What is off until given and is on now: kept as given, so it is still on when the window is opened again.
        const givenNow: MemberAccess = {};
        for (const key of OPT_IN_PARTS.member) if (!closed[key]) givenNow[key] = 'use';
        onSaved({ ...pages, ...givenNow, ...closed });
      }
      toast.success(`Saved. ${name} sees the new pages the next time they open the app.`);
      onOpenChange(false);
    } catch (error) {
      toast.error(publicMessage(error, 'The pages could not be saved. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const reset = async () => {
    if (!member) return;
    setBusy('reset');
    try {
      await clearMemberPages(organizationId, member.userId);
      onSaved(undefined);
      toast.success(viewer ? `${name} has what a viewer has again.` : admin ? `${name} sees everything again, as an admin.` : `${name} has the standard pages of a member again.`);
      onOpenChange(false);
    } catch (error) {
      toast.error(publicMessage(error, 'The pages could not be changed. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const allOn = () => setPages((old) => {
    const next = { ...old };
    for (const page of offered) if (next[page.area] === 'off') next[page.area] = admin && page.area !== 'hr' ? 'manage' : 'use';
    return next;
  });
  const allOff = () => setPages((old) => {
    const next = { ...old };
    for (const page of offered) next[page.area] = 'off';
    return next;
  });

  /** The switches of the parts of one card, with Open all and Close all. */
  const partsList = (home: PartHome, label: string) => {
    const parts = partsFor(home);
    const openParts = parts.filter((p) => !closed[p.key]).length;
    const anyChangeable = parts.some((p) => canChange(p.key));
    return (
      <div className="border-t border-border px-4 py-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Parts of {label} · {openParts} of {parts.length} open</span>
          {!readOnly && (
            <span className="flex gap-1">
              <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setAllParts(home, true)}>Open all</Button>
              <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setAllParts(home, false)}>Close all</Button>
            </span>
          )}
        </div>
        {bySub(parts).map(({ sub, parts: list }) => (
          <div key={sub ?? 'tabs'} className={cn(sub && 'mt-3')}>
            {sub && <p className="mb-1 px-1 text-xs font-semibold text-foreground">{sub}</p>}
            <ul className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
              {list.map((part) => {
                const partId = `part-${part.key}`;
                const name = part.sub ? `${label} (${part.sub.toLowerCase()}): ${part.label}` : `${label}: ${part.label}`;
                // A part that means nothing while another is off (whom they message, without Messages) cannot be chosen then.
                const blocked = Boolean(part.needs && closed[part.needs]) || !canChange(part.key);
                const hint = admin && part.adminHint ? part.adminHint : part.hint;
                return (
                  <li key={part.key} className={cn('flex items-center justify-between gap-2 rounded-md px-1 py-1 hover:bg-muted/50', part.choice && 'sm:col-span-2')}>
                    <span className="min-w-0">
                      <label htmlFor={partId} className="block truncate text-sm text-foreground">{part.label}</label>
                      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
                    </span>
                    {part.choice ? (
                      <select
                        id={partId} aria-label={name} disabled={blocked}
                        value={closed[part.key] ? 'off' : 'on'} onChange={(e) => setPart(part.key, e.target.value === 'on')}
                        className="h-11 shrink-0 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50 md:h-9"
                      >
                        <option value="on">{part.choice.on}</option>
                        <option value="off">{part.choice.off}</option>
                      </select>
                    ) : (
                      <Switch
                        id={partId} aria-label={name} className="scale-90" disabled={blocked}
                        checked={!closed[part.key]} onCheckedChange={(next) => setPart(part.key, next)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {readOnly && !anyChangeable && <p className="mt-2 px-1 text-xs text-muted-foreground">{OWNER_ONLY_NOTE}</p>}
      </div>
    );
  };

  const nothingFound = offered.every((p) => !matches(p)) && sectionsOffered.every((sec) => !sectionMatches(sec.id, sec.label));

  /** One page's card: its switch, how much (for a member), and its parts once it is on. */
  const pageCard = (page: AccessPage) => {
                      const level = pages[page.area];
                      const on = level !== 'off';
                      const id = `page-${page.area}`;
                      return (
                        <div key={page.area} data-has-parts={partsOf(page.area).length > 0 ? 'true' : 'false'} className={cn('flex flex-col rounded-xl border bg-card transition-colors', on ? 'border-primary/40 shadow-sm' : 'border-border')}>
                          <div className="flex items-start gap-3 p-4">
                            <div className="min-w-0 flex-1">
                              <label htmlFor={id} className="text-sm font-semibold text-foreground">{page.label}</label>
                              <p className="text-xs text-muted-foreground">{page.hint}</p>
                              {readOnly && <p className="text-xs text-muted-foreground">{OWNER_ONLY_NOTE}</p>}
                            </div>
                            <Switch id={id} checked={on} disabled={readOnly} onCheckedChange={(next) => set(page.area, next ? (admin && page.area !== 'hr' ? 'manage' : 'use') : 'off')} />
                          </div>
                          {page.area === 'booking' && bookingLinkStops && (
                            <p role="status" className="mx-4 mb-3 rounded-md bg-warning-soft px-3 py-2 text-xs text-warning-soft-foreground">{BOOKING_LINK_STOPS_NOTE}</p>
                          )}
                          {/* An admin has all of a page that is open: there is no "how much" to choose. HR is given to an admin like to a member. */}
                          {page.manage && on && (!admin || page.area === 'hr') && (
                            <div className="px-4 pb-3">
                              <select
                                aria-label={`How much of ${page.label}`} value={level} disabled={readOnly} onChange={(e) => set(page.area, e.target.value as AccessLevel)}
                                className="h-11 w-full rounded-md border border-input bg-background px-2 text-sm md:h-9"
                              >
                                <option value="use">{page.manage.use}</option>
                                <option value="manage">{page.manage.manage}</option>
                              </select>
                            </div>
                          )}
                          {on && partsOf(page.area).length > 0 && partsList(page.area, page.label)}
                        </div>
                      );
  };

  return (
    <Dialog open={member !== null} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 pb-0 pt-0 sm:h-[calc(100dvh-2rem)] sm:max-h-[calc(100dvh-2rem)] sm:max-w-[calc(100vw-2rem)] sm:rounded-xl sm:p-0 sm:pb-0 sm:pt-0">
        <div className="flex flex-col gap-4 border-b border-border bg-card px-4 py-4 sm:px-8">
          <DialogHeader className="flex-row items-center gap-3 space-y-0 text-left">
            <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{initials(name)}</span>
            <div className="min-w-0">
              <DialogTitle className="text-xl">What {name} can see</DialogTitle>
              <DialogDescription>
                {viewer
                  ? <>{name} is a viewer and only looks at things. Choose here whether {name} has Messages, whom they can message, and the AI page.</>
                  : admin
                    ? <>{name} is an admin and sees everything but the HR of other people. Switch off any page, part or action {name} should not have. Switch HR on to give it.</>
                    : <>Switch a page on and {name} sees it in the menu and can work in it. Inside a page, switch off any part they should not open.</>}
                {!viewer && ' My Tasks, Calendar and their own projects are always on.'}
                {readOnly && ' You can change only the switches you have yourself: the AI, buyer groups and payroll tax. The rest is for the owner.'}
              </DialogDescription>
            </div>
          </DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[14rem] flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input aria-label="Find a page or a part" placeholder="Find a page or a part" value={find} onChange={(e) => setFind(e.target.value)} className="pl-8" />
            </div>
            {!viewer && (
              <>
                {!readOnly && <Button type="button" variant="outline" size="sm" onClick={allOn}>All pages on</Button>}
                {!readOnly && <Button type="button" variant="outline" size="sm" onClick={allOff}>All pages off</Button>}
                <span className="ml-auto text-sm text-muted-foreground" aria-live="polite">
                  <span className="font-medium text-foreground">{pagesOnCount}</span> of {offered.length} pages on
                  {partsClosedCount > 0 && <> · <span className="font-medium text-foreground">{partsClosedCount}</span> {partsClosedCount === 1 ? 'part' : 'parts'} closed</>}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto bg-background px-4 py-5 sm:px-8">
          {!own && (
            <p role="status" className="mb-5 rounded-md border border-border bg-surface-2 px-3 py-2 text-sm text-muted-foreground">
              {viewer
                ? `Nothing was chosen for ${name} yet. A viewer has Messages, only to people in their projects, and no AI.`
                : admin
                  ? `Nothing was closed for ${name} yet. Every switch is on, as for every admin, but HR.`
                  : `Nothing was chosen for ${name} yet. The switches show what a member has in the menu today. Press Save to keep exactly these pages.`}
            </p>
          )}

          <div className="flex flex-col gap-7">
            {/* Every small card (a page with no parts) together at the top, so they fill the rows; then every big card
                (a page with its parts, and the cards of their own) stacked in two columns, left and right, with no holes. */}
            {(() => {
              const rows = GROUPS.flatMap((group) => offered.filter((p) => p.group === group && matches(p)));
              const small = rows.filter((p) => partsOf(p.area).length === 0);
              const big = rows.filter((p) => partsOf(p.area).length > 0);
              const sections = GROUPS.flatMap((group) => sectionsOffered.filter((sec) => sec.group === group && sectionMatches(sec.id, sec.label)));
              return (
                <>
                  {small.length > 0 && (
                    <section aria-label="Pages">
                      <div data-cards="small" className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {small.map(pageCard)}
                      </div>
                    </section>
                  )}
                  {(big.length > 0 || sections.length > 0) && (
                    <div data-cards="big" className="columns-1 gap-4 lg:columns-2">
                      {big.map((page) => <div key={page.area} className="mb-4 break-inside-avoid">{pageCard(page)}</div>)}
                      {sections.map((sec) => (
                        <section key={sec.id} aria-label={sec.label} data-has-parts="true" className="mb-4 flex break-inside-avoid flex-col rounded-xl border border-border bg-card">
                          <div className="p-4">
                            <p className="text-sm font-semibold text-foreground">{sec.label}</p>
                            <p className="text-xs text-muted-foreground">{sec.hint}</p>
                          </div>
                          {partsList(sec.id, sec.label)}
                        </section>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
            {nothingFound && <p className="text-sm text-muted-foreground">No page or part by that name.</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-4 py-3 sm:px-8">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4" aria-hidden />
            {own && !readOnly ? (
              <Button variant="ghost" disabled={busy !== null} onClick={() => void reset()}>
                {busy === 'reset' && <Loader2 className="animate-spin" aria-hidden />}{admin ? 'Open everything' : 'Back to standard'}
              </Button>
            ) : readOnly ? 'You can change only the switches you have yourself.' : 'Saved for this person only. The owner always sees everything.'}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" disabled={busy !== null} onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button disabled={busy !== null || (own && !changed)} onClick={() => void save()}>
              {busy === 'save' && <Loader2 className="animate-spin" aria-hidden />}Save
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default MemberPagesDialog;
