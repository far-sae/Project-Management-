// Saved searches of Find leads: keep the filters under a name, and bring them
// back with one choice. Kept for the workspace, for the owner and admins.
//
// A saved search can also find leads by itself: once a day the server runs it
// and adds the new people it finds (api/_prospect/auto.ts). That spends People
// Data Labs credits with nobody watching, so it is off until somebody switches it on
// here, it says what it will cost first, and it says what the last run did.
import { publicText } from '@/lib/publicError';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { Bookmark, Loader2, Trash2, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { SetupHint } from '@/components/common/SetupHint';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { publicMessage } from '@/lib/publicError';
import {
  AUTO_DAILY_MAX, SEARCH_NAME_MAX, createLeadSearch, deleteLeadSearch, listLeadSearches, updateLeadSearch, type LeadSearch,
} from '@/services/supabase/crmHub/leadSearches';
import type { ProspectFilters } from '../../../../api/_prospect/shared/types';

interface Props {
  organizationId: string;
  workspaceId: string;
  /** The filters on the page now, or null when there is nothing to search by (nothing to save). */
  current: ProspectFilters | null;
  /** Puts a saved search's filters on the page. */
  onLoad: (filters: ProspectFilters) => void;
  /** Phone numbers can be checked (1 credit each): a search may then check its new people's numbers too. */
  phoneCheck?: boolean;
  /** Told which saved search is open (null: none), so what is found from it can be counted for it. */
  onOpen?: (id: string | null) => void;
  /** Goes up when searches were saved elsewhere (buyer groups): the list is read again. */
  refreshKey?: number;
}

export const SavedSearches: React.FC<Props> = ({ organizationId, workspaceId, current, onLoad, phoneCheck = false, onOpen, refreshKey = 0 }) => {
  const [searches, setSearches] = useState<LeadSearch[]>([]);
  const [ready, setReady] = useState(true);
  const [loading, setLoading] = useState(true);
  /** The saved search whose filters are on the page. */
  const [openId, setOpenId] = useState('');
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  /** Asked before the search is switched on to run by itself: it spends credits from then on. */
  const [confirmingAuto, setConfirmingAuto] = useState(false);
  /** The day's number and the category as they are typed, saved when the box is left. */
  const [limitText, setLimitText] = useState('10');
  const [categoryText, setCategoryText] = useState('');

  const load = useCallback(async () => {
    try {
      const got = await listLeadSearches(workspaceId);
      setSearches(got.searches);
      setReady(got.ready);
    } catch {
      // The page works without them: nothing is shown as an error over the search.
      setSearches([]);
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => { setLoading(true); setOpenId(''); void load(); }, [load]);
  // Searches were saved elsewhere: the list is read again, and the one that is open stays open.
  useEffect(() => { if (refreshKey > 0) void load(); }, [refreshKey, load]);

  const open = searches.find((s) => s.id === openId) ?? null;
  const tellOpen = useRef(onOpen);
  tellOpen.current = onOpen;
  useEffect(() => { tellOpen.current?.(open ? open.id : null); }, [open?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id: string) => {
    setOpenId(id);
    setNaming(false);
    setConfirmingAuto(false);
    const found = searches.find((s) => s.id === id);
    // Said also when the same search is chosen again: its filters are back in the form.
    onOpen?.(found ? found.id : null);
    if (found) {
      onLoad(found.filters);
      setLimitText(String(found.autoDailyLimit));
      setCategoryText(found.autoCategory);
    }
  };

  /** The day's number as it will be kept: a whole number from 1 to the most a search may add. */
  const limitNow = Math.min(AUTO_DAILY_MAX, Math.max(1, Math.round(Number(limitText)) || 1));

  const run = async (work: () => Promise<void>, failed: string) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error(publicMessage(err, failed));
    } finally {
      setBusy(false);
    }
  };

  const saveNew = () => run(async () => {
    if (!current || !name.trim()) return;
    const made = await createLeadSearch(organizationId, workspaceId, name, current);
    setSearches((all) => [...all, made].sort((a, b) => a.name.localeCompare(b.name)));
    setOpenId(made.id);
    setNaming(false);
    setName('');
    toast.success(`Saved as “${made.name}”.`);
  }, 'The search could not be saved. Please try again.');

  const saveOver = () => run(async () => {
    if (!current || !open) return;
    const changed = await updateLeadSearch(open.id, { filters: current });
    setSearches((all) => all.map((s) => (s.id === changed.id ? changed : s)));
    toast.success(`“${changed.name}” now holds these filters.`);
  }, 'The search could not be saved. Please try again.');

  const remove = () => run(async () => {
    if (!open) return;
    await deleteLeadSearch(open.id);
    setSearches((all) => all.filter((s) => s.id !== open.id));
    setOpenId('');
    toast.success(`“${open.name}” was deleted.`);
  }, 'The search could not be deleted. Please try again.');

  const saveAuto = (patch: { autoEnabled?: boolean; autoDailyLimit?: number; autoCategory?: string; autoCheckPhones?: boolean }, done?: string) => run(async () => {
    if (!open) return;
    const changed = await updateLeadSearch(open.id, patch);
    setSearches((all) => all.map((s) => (s.id === changed.id ? changed : s)));
    setLimitText(String(changed.autoDailyLimit));
    setCategoryText(changed.autoCategory);
    setConfirmingAuto(false);
    if (done) toast.success(done);
  }, 'That could not be saved. Please try again.');

  if (!ready) {
    return (
      <p className="text-xs text-muted-foreground">
        <SetupHint other="Saving searches is not switched on yet.">
          Saving searches needs its table: run supabase/crm_setup.sql in the Supabase SQL editor, then reload.
        </SetupHint>
      </p>
    );
  }

  return (
    <section aria-label="Saved searches" className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center gap-2">
        <Bookmark className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-semibold text-foreground">Saved searches</h2>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-label="Loading saved searches" />}
      </div>
      <select
        aria-label="Choose a saved search" value={openId} onChange={(e) => pick(e.target.value)} disabled={loading || searches.length === 0}
        className="h-11 w-full rounded-md border border-input bg-background px-2 text-sm md:h-9"
      >
        <option value="">{searches.length === 0 ? 'No saved search yet' : 'Choose a saved search'}</option>
        {searches.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>

      {naming ? (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void saveNew(); }}>
          <Input aria-label="Name of the search" autoFocus maxLength={SEARCH_NAME_MAX} placeholder="For example UK dentists" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" size="sm" disabled={busy || !name.trim() || !current}>Save</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => { setNaming(false); setName(''); }}>Cancel</Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy || !current} onClick={() => setNaming(true)} title={current ? undefined : 'Fill in at least one filter first'}>
            Save this search
          </Button>
          {open && (
            <>
              <Button type="button" size="sm" variant="outline" disabled={busy || !current} onClick={() => void saveOver()}>Save over “{open.name}”</Button>
              <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => void remove()} aria-label={`Delete the saved search ${open.name}`}>
                <Trash2 aria-hidden />Delete
              </Button>
            </>
          )}
        </div>
      )}

      {open && (
        <div role="group" aria-label={`Find leads by itself: ${open.name}`} className="mt-1 flex flex-col gap-2 border-t border-border pt-3">
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input
              type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={open.autoEnabled} disabled={busy}
              onChange={(e) => {
                // Switching it off is free, so it happens at once. Switching it on costs from then on, so it is asked first.
                if (e.target.checked) setConfirmingAuto(true);
                else void saveAuto({ autoEnabled: false }, `“${open.name}” no longer runs by itself.`);
              }}
            />
            <span className="min-w-0">
              <span className="inline-flex items-center gap-1 font-medium"><Zap className="h-3.5 w-3.5 text-primary" aria-hidden />Find new people by itself every day</span>
              <span className="block text-xs text-muted-foreground">Once a day this search is run for you, and the new people it finds are added to your Email prospects.</span>
            </span>
          </label>

          <div className="grid grid-cols-2 items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              New people a day, at most
              <Input
                aria-label="New people a day, at most" type="number" min={1} max={AUTO_DAILY_MAX} inputMode="numeric" value={limitText} disabled={busy}
                onChange={(e) => setLimitText(e.target.value)}
                onBlur={() => { if (limitNow !== open.autoDailyLimit) void saveAuto({ autoDailyLimit: limitNow }); else setLimitText(String(limitNow)); }}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Category for them
              <Input
                aria-label="Category for the new people" maxLength={80} placeholder="For example Dentists" value={categoryText} disabled={busy}
                onChange={(e) => setCategoryText(e.target.value)}
                onBlur={() => { if (categoryText.trim() !== open.autoCategory) void saveAuto({ autoCategory: categoryText }); }}
              />
            </label>
          </div>

          {(phoneCheck || open.autoCheckPhones) && (
            <label className="flex items-start gap-2 text-sm text-foreground">
              <input
                type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={open.autoCheckPhones} disabled={busy}
                onChange={(e) => void saveAuto(
                  { autoCheckPhones: e.target.checked },
                  e.target.checked ? `“${open.name}” now checks the phone numbers of the people it finds.` : `“${open.name}” no longer checks phone numbers.`,
                )}
              />
              <span className="min-w-0">
                <span className="font-medium">Also check their phone numbers (1 credit each)</span>
                <span className="block text-xs text-muted-foreground">A number that is not real is not saved. The person is still added, with their email.</span>
              </span>
            </label>
          )}

          {confirmingAuto && (
            <div role="alertdialog" aria-label="Switch on finding leads by itself" className="flex flex-col gap-2 rounded-md border border-border bg-background p-3 text-sm">
              <p className="text-foreground">
                This finds up to <span className="font-semibold tabular-nums">{limitNow}</span> {limitNow === 1 ? 'person' : 'people'} a day, every day, and pays for each with your credits, without asking again,
                until you switch it off.
              </p>
              <p className="text-xs text-muted-foreground">
                1 credit for each new person found. Each email is checked and only real ones are added. Nobody added already is paid for.
                {open.autoCheckPhones && ' Their phone numbers are checked too, 1 credit each.'}
              </p>
              <div className="flex gap-2">
                <Button type="button" size="sm" disabled={busy} onClick={() => void saveAuto({ autoEnabled: true, autoDailyLimit: limitNow, autoCategory: categoryText }, `“${open.name}” now finds leads by itself, up to ${limitNow} a day.`)}>
                  Switch on
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmingAuto(false)}>Cancel</Button>
              </div>
            </div>
          )}

          <p className="text-xs text-muted-foreground" role="status">
            {open.lastRunAt
              ? <>Last run {format(open.lastRunAt, 'd MMM yyyy, HH:mm')}: {publicText(open.lastRunNote || '', `${open.lastRunAdded} added.`)}{open.totalAdded > 0 && ` ${open.totalAdded} added in all.`}</>
              : open.autoEnabled ? 'It has not run yet. The first run comes within the hour.' : 'It has never run by itself.'}
          </p>
        </div>
      )}
    </section>
  );
};

export default SavedSearches;
