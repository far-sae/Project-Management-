// The screen on the Team page where the owner (or an admin) chooses what one
// person sees and can use. It fills the whole window: every page is a card
// with its switch (and how much of it, where a page has admin things), and
// under it a switch for each part of the page (each tab or window), so one
// part can be closed while the rest of the page is open. Nothing is kept until
// Save is pressed.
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
  ACCESS_PAGES, closedParts, hasOwnPages, pagesFor, partsOf, type AccessArea, type AccessLevel, type AccessPage, type MemberAccess,
} from '@/lib/memberAccess';
import { clearMemberPages, saveMemberPages } from '@/services/supabase/memberAccess';

interface Props {
  /** The person whose pages are chosen. Null: the screen is closed. */
  member: { userId: string; name: string } | null;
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
}

const GROUPS: AccessPage['group'][] = ['Work', 'Sales and marketing', 'People'];

const initials = (name: string): string =>
  name.split(/\s+/).map((w) => w.charAt(0)).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';

export const MemberPagesDialog: React.FC<Props> = ({ member, organizationId, access, grantedBy, hasFeature, onOpenChange, onSaved }) => {
  const [pages, setPages] = useState<Record<AccessArea, AccessLevel>>(() => pagesFor(access));
  /** The parts that are closed: a part not named here is open. */
  const [closed, setClosed] = useState<Record<string, AccessLevel>>(() => closedParts(access));
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null);
  const memberId = member?.userId ?? null;

  // Only when the screen opens for a person: what they have is not put back while the owner is switching.
  const accessNow = useRef(access);
  accessNow.current = access;
  useEffect(() => {
    if (!memberId) return;
    setPages(pagesFor(accessNow.current));
    setClosed(closedParts(accessNow.current));
    setFind('');
  }, [memberId]);

  const offered = useMemo(() => ACCESS_PAGES.filter((p) => !p.feature || hasFeature(p.feature)), [hasFeature]);
  const own = hasOwnPages(access);
  const closedBefore = closedParts(access);
  const partsChanged = JSON.stringify(Object.keys(closed).sort()) !== JSON.stringify(Object.keys(closedBefore).sort());
  const changed = JSON.stringify(pages) !== JSON.stringify(pagesFor(access)) || partsChanged;
  const name = member?.name ?? 'This person';
  const pagesOnCount = offered.filter((p) => pages[p.area] !== 'off').length;
  const partsClosedCount = Object.keys(closed).length;

  const set = (area: AccessArea, level: AccessLevel) => setPages((old) => ({ ...old, [area]: level }));
  const setPart = (key: string, open: boolean) => setClosed((old) => {
    const next = { ...old };
    if (open) delete next[key]; else next[key] = 'off';
    return next;
  });
  const setAllParts = (area: AccessArea, open: boolean) => setClosed((old) => {
    const next = { ...old };
    for (const part of partsOf(area)) {
      if (open) delete next[part.key]; else next[part.key] = 'off';
    }
    return next;
  });

  const words = find.trim().toLowerCase();
  const matches = (page: AccessPage): boolean =>
    !words || page.label.toLowerCase().includes(words) || partsOf(page.area).some((p) => p.label.toLowerCase().includes(words));

  const save = async () => {
    if (!member) return;
    setBusy('save');
    try {
      // Parts are written only when one is closed now or was closed before: a page alone is saved as it always was.
      const partRows: Record<string, AccessLevel> = { ...closed };
      for (const key of Object.keys(closedBefore)) if (!closed[key]) partRows[key] = 'use';
      if (Object.keys(partRows).length) await saveMemberPages(organizationId, member.userId, pages, grantedBy, partRows);
      else await saveMemberPages(organizationId, member.userId, pages, grantedBy);
      onSaved({ ...pages, ...closed });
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
      toast.success(`${name} has the standard pages of a member again.`);
      onOpenChange(false);
    } catch (error) {
      toast.error(publicMessage(error, 'The pages could not be changed. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const allOn = () => setPages((old) => {
    const next = { ...old };
    for (const page of offered) if (next[page.area] === 'off') next[page.area] = 'use';
    return next;
  });
  const allOff = () => setPages((old) => {
    const next = { ...old };
    for (const page of offered) next[page.area] = 'off';
    return next;
  });

  return (
    <Dialog open={member !== null} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 pb-0 pt-0 sm:h-[calc(100dvh-2rem)] sm:max-h-[calc(100dvh-2rem)] sm:max-w-[calc(100vw-2rem)] sm:rounded-xl sm:p-0 sm:pb-0 sm:pt-0">
        <div className="flex flex-col gap-4 border-b border-border bg-card px-4 py-4 sm:px-8">
          <DialogHeader className="flex-row items-center gap-3 space-y-0 text-left">
            <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{initials(name)}</span>
            <div className="min-w-0">
              <DialogTitle className="text-xl">What {name} can see</DialogTitle>
              <DialogDescription>
                Switch a page on and {name} sees it in the menu and can work in it. Inside a page, switch off any part they should not open.
                {' '}My Tasks, Calendar, their own projects and their own settings are always on.
              </DialogDescription>
            </div>
          </DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[14rem] flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input aria-label="Find a page or a part" placeholder="Find a page or a part" value={find} onChange={(e) => setFind(e.target.value)} className="pl-8" />
            </div>
            <Button type="button" variant="outline" size="sm" onClick={allOn}>All pages on</Button>
            <Button type="button" variant="outline" size="sm" onClick={allOff}>All pages off</Button>
            <span className="ml-auto text-sm text-muted-foreground" aria-live="polite">
              <span className="font-medium text-foreground">{pagesOnCount}</span> of {offered.length} pages on
              {partsClosedCount > 0 && <> · <span className="font-medium text-foreground">{partsClosedCount}</span> {partsClosedCount === 1 ? 'part' : 'parts'} closed</>}
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto bg-background px-4 py-5 sm:px-8">
          {!own && (
            <p role="status" className="mb-5 rounded-md border border-border bg-surface-2 px-3 py-2 text-sm text-muted-foreground">
              Nothing was chosen for {name} yet. The switches show what a member has in the menu today. Press Save to keep exactly these pages.
            </p>
          )}

          <div className="flex flex-col gap-7">
            {GROUPS.map((group) => {
              const rows = offered.filter((p) => p.group === group && matches(p));
              return rows.length === 0 ? null : (
                <section key={group} aria-label={group}>
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group}</h4>
                  <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {rows.map((page) => {
                      const level = pages[page.area];
                      const on = level !== 'off';
                      const id = `page-${page.area}`;
                      const parts = partsOf(page.area);
                      const openParts = parts.filter((p) => !closed[p.key]).length;
                      return (
                        <div key={page.area} className={cn('flex flex-col rounded-xl border bg-card transition-colors', on ? 'border-primary/40 shadow-sm' : 'border-border')}>
                          <div className="flex items-start gap-3 p-4">
                            <div className="min-w-0 flex-1">
                              <label htmlFor={id} className="text-sm font-semibold text-foreground">{page.label}</label>
                              <p className="text-xs text-muted-foreground">{page.hint}</p>
                            </div>
                            <Switch id={id} checked={on} onCheckedChange={(next) => set(page.area, next ? 'use' : 'off')} />
                          </div>
                          {page.manage && on && (
                            <div className="px-4 pb-3">
                              <select
                                aria-label={`How much of ${page.label}`} value={level} onChange={(e) => set(page.area, e.target.value as AccessLevel)}
                                className="h-11 w-full rounded-md border border-input bg-background px-2 text-sm md:h-9"
                              >
                                <option value="use">{page.manage.use}</option>
                                <option value="manage">{page.manage.manage}</option>
                              </select>
                            </div>
                          )}
                          {on && parts.length > 0 && (
                            <div className="border-t border-border px-4 py-3">
                              <div className="mb-2 flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-muted-foreground">Parts of {page.label} · {openParts} of {parts.length} open</span>
                                <span className="flex gap-1">
                                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setAllParts(page.area, true)}>Open all</Button>
                                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setAllParts(page.area, false)}>Close all</Button>
                                </span>
                              </div>
                              <ul className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                                {parts.map((part) => {
                                  const partId = `part-${part.key}`;
                                  return (
                                    <li key={part.key} className="flex items-center justify-between gap-2 rounded-md px-1 py-1 hover:bg-muted/50">
                                      <label htmlFor={partId} className="min-w-0 truncate text-sm text-foreground">{part.label}</label>
                                      <Switch
                                        id={partId} aria-label={`${page.label}: ${part.label}`} className="scale-90"
                                        checked={!closed[part.key]} onCheckedChange={(next) => setPart(part.key, next)}
                                      />
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
            {offered.every((p) => !matches(p)) && <p className="text-sm text-muted-foreground">No page or part by that name.</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-4 py-3 sm:px-8">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4" aria-hidden />
            {own ? (
              <Button variant="ghost" disabled={busy !== null} onClick={() => void reset()}>
                {busy === 'reset' && <Loader2 className="animate-spin" aria-hidden />}Back to standard
              </Button>
            ) : 'Saved for this person only. Admins and the owner always see everything.'}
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
