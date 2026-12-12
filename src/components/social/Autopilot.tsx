// The social media autopilot of one workspace: its switch, what it has
// learned, the posts that wait for a yes, how its posts did, and its settings.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, Loader2, Pencil, Play, RotateCcw, Send, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { SetupHint } from '@/components/common/SetupHint';
import { StatStrip } from '@/components/common/StatStrip';
import { StatusPill, type StatusTone } from '@/components/common/StatusPill';
import { AutopilotEdit } from '@/components/social/AutopilotEdit';
import { AutopilotLive, liveIdeas, stillMaking, type Idea, type Step } from '@/components/social/AutopilotLive';
import { AutopilotLearned, type TrendPicks } from '@/components/social/AutopilotLearned';
import { AutopilotSettingsForm } from '@/components/social/AutopilotSettingsForm';
import { OutOfCreditsHint } from '@/components/credits/OutOfCreditsHint';
import { useCredits } from '@/hooks/useCredits';
import { publicMessage } from '@/lib/publicError';
import { wholeCredits, type CreditsOverview } from '@/services/credits';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import {
  MEDIA_PAUSED_OWNER, MEDIA_PAUSED_SENTENCE, MEDIA_PAUSED_TITLE, MODE_HINT, MODE_NAME, NOTE_NAME, NO_CREDITS_SENTENCE, NO_CREDITS_TITLE, VERDICT_NAME,
  fillFromSite, interactions, settingProblems, siteOf, verdictOf,
  type AutopilotMode, type AutopilotNote, type AutopilotReady, type AutopilotSettings, type Verdict,
} from '../../../api/_social/shared/autopilot';
import { PLATFORM_NAME, isPlatform } from '../../../api/_social/shared/platforms';
import {
  approveAutopilotPosts, autopilotReady, improveAutopilotPost, learnFromWebsite, loadAutopilot, postAutopilotNow, refreshAutopilotTrends, runAutopilot, saveAutopilot, saveTrendPicks, type AutopilotData,
} from '@/services/social/autopilot';
import { runSocialPublish } from '@/services/supabase/social';
import type { SocialAccount, SocialContent } from '@/types/social';

interface Props {
  organizationId: string;
  workspaceId: string;
  accounts: SocialAccount[];
  content: SocialContent[];
  /** The owner and admins change the switch and the brief, and may run it. */
  canEdit: boolean;
  userId?: string;
  /** Posts were approved or deleted: the page reads its lists again. */
  onChanged: () => void;
  onDelete: (items: SocialContent[]) => Promise<void> | void;
}

/** The most steps one press of "Run now" asks for: enough for a new workspace to reach its first plan, with room to spare. */
const RUN_STEPS_AT_MOST = 8;
const CARD = 'rounded-lg border border-border bg-card';
const HEAD = 'border-b border-border px-4 py-3';

const MODE_TONE: Record<AutopilotMode, StatusTone> = { off: 'muted', ask: 'info', auto: 'success' };
const VERDICT_TONE: Record<Verdict, StatusTone> = { better: 'success', usual: 'neutral', weaker: 'warning', early: 'muted' };
const NOTE_TONE: Record<AutopilotNote['kind'], StatusTone> = { study: 'info', trends: 'info', plan: 'success', problem: 'warning' };

const when = (value: Date | string | null): string => {
  if (!value) return '';
  const date = typeof value === 'string' ? new Date(value) : value;
  return date.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

/** How often the list of what is being made is read again, while something is being made. */
export const LIVE_EVERY_MS = 15_000;

function ideasOf(posts: SocialContent[]): Idea[] {
  const groups = new Map<string, SocialContent[]>();
  for (const post of posts) {
    const key = post.postGroupId ?? post.id;
    groups.set(key, [...(groups.get(key) ?? []), post]);
  }
  return [...groups.entries()].map(([id, group]) => ({ id, posts: group, first: group[0] }))
    .sort((a, b) => (a.first.scheduledAt?.getTime() ?? 0) - (b.first.scheduledAt?.getTime() ?? 0));
}

type Costs = CreditsOverview['costs'];
const price = (costs: Costs, action: keyof Costs): number | null => {
  const value = costs[action];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
};

/**
 * The most credits a month of pictures and videos can use with these settings
 * (a video for every post when videos are allowed). Null while the prices are not known.
 */
export function monthlyMediaCeiling(s: AutopilotSettings, costs: Costs): number | null {
  const each = s.formats.includes('video')
    ? (price(costs, 'social_video_second') ?? NaN) * s.custom.videoSeconds
    : price(costs, 'social_picture') ?? NaN;
  return Number.isFinite(each) ? Math.ceil(s.postsPerWeek * each * 4.5) : null;
}

/**
 * The team cannot pay for even the cheapest piece of the autopilot's work, and
 * credits are refused when short: the autopilot waits until a top-up.
 */
export function autopilotOutOfCredits(credits: CreditsOverview | null): boolean {
  if (!credits || !credits.enforced || credits.unlimited) return false;
  const cheapest = Math.min(...(['social_ai', 'social_research', 'social_picture'] as const).map((a) => price(credits.costs, a) ?? Infinity));
  return credits.balance < (Number.isFinite(cheapest) ? cheapest : 1);
}

/** One website address however it is written (with or without https or www), or null when it is not a website. */
const siteKey = (website: string): string | null => siteOf(website)?.url.replace(/^https:\/\/www\./, 'https://') ?? null;

export const Autopilot: React.FC<Props> = ({ organizationId, workspaceId, accounts, content, canEdit, userId, onChanged, onDelete }) => {
  const [data, setData] = useState<AutopilotData | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState<AutopilotReady | null>(null);
  const [form, setForm] = useState<AutopilotSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  /** What "Run now" has done so far, while it is still working; null when it is not running. */
  const [progress, setProgress] = useState<string[] | null>(null);
  const [confirmAuto, setConfirmAuto] = useState(false);
  /** "Run now" was pressed while the autopilot is off: it offers to switch it on first, then runs. */
  const [switchOn, setSwitchOn] = useState(false);
  const [busyIdea, setBusyIdea] = useState<string | null>(null);
  /** The idea open in the "Change this post" window. */
  const [editing, setEditing] = useState<string | null>(null);
  /** The post a second try is being made for. */
  const [improving, setImproving] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  /** What the website said when it was read for the form: saved with the form, so it is not read twice. */
  const [siteNotes, setSiteNotes] = useState<string | null>(null);
  /** The last website address read for the form (as siteOf writes it): the same address is not read again by itself. Null until the settings are in. */
  const lastRead = useRef<string | null>(null);
  /** "Fill all boxes again from my website" waits for a yes. */
  const [confirmRefill, setConfirmRefill] = useState(false);
  /** Goes up when the form is filled again from what is saved, so half-typed boxes start clean. */
  const [formVersion, setFormVersion] = useState(0);
  /** The trends are being looked up because the owner asked. */
  const [refreshing, setRefreshing] = useState(false);
  /** The last save could not keep the newer options. */
  const [customLost, setCustomLost] = useState(false);
  /** A pick of the trends to follow is being saved. */
  const [picking, setPicking] = useState(false);
  /** The team's credits: the autopilot's only limit. */
  const { credits } = useCredits();
  const outOfCredits = autopilotOutOfCredits(credits);

  const load = useCallback(async () => {
    try {
      const next = await loadAutopilot(workspaceId);
      setData(next);
      setProblem(null);
      // What the person is typing is not thrown away by a read in the background.
      setForm((old) => old ?? next.settings);
      // The saved website was read already: leaving its box does not read it again.
      if (lastRead.current === null) lastRead.current = siteKey(next.settings.website) ?? '';
    } catch (error) {
      setProblem(publicMessage(error, 'The autopilot could not be opened. Please try again.'));
    }
  }, [workspaceId]);

  useEffect(() => { lastRead.current = null; setData(null); setForm(null); setSiteNotes(null); setCustomLost(false); setFormVersion((v) => v + 1); void load(); }, [load]);
  useEffect(() => { autopilotReady().then(setReady).catch(() => setReady(null)); }, []);

  const postable = useMemo(() => accounts.filter((a) => isPlatform(a.provider) && a.status === 'connected'), [accounts]);
  const accountName = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const own = useMemo(() => content.filter((c) => c.origin === 'autopilot'), [content]);
  const waiting = useMemo(() => ideasOf(own.filter((c) => c.status === 'in_review')), [own]);
  const upcoming = useMemo(() => ideasOf(own.filter((c) => c.status === 'scheduled')), [own]);
  /** Every idea of the autopilot that is not out yet, whatever its step. */
  const notOut = useMemo(() => ideasOf(own.filter((c) => c.status === 'draft' || c.status === 'in_review' || c.status === 'scheduled')), [own]);
  const liveRows = useMemo(() => liveIdeas(notOut, data?.media ?? []), [notOut, data]);
  /**
   * While a picture or video is being made, the list reads itself again: not
   * while the autopilot is off (nothing moves then), when the maker is not
   * switched on, or while the team cannot pay (the files wait for a top-up).
   */
  const live = Boolean(data) && data?.settings.mode !== 'off' && stillMaking(liveRows) && ready?.media !== false && !outOfCredits;
  const changedRef = useRef(onChanged);
  useEffect(() => { changedRef.current = onChanged; }, [onChanged]);
  useEffect(() => {
    if (!live) return undefined;
    const timer = window.setInterval(() => {
      // Only while somebody is looking at the tab.
      if (document.visibilityState !== 'visible') return;
      void load();
      changedRef.current();
    }, LIVE_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [live, load]);

  const results = useMemo(() => {
    if (!data) return [];
    const byContent = new Map(own.map((c) => [c.id, c]));
    const now = Date.now();
    return data.feed.filter((p) => p.contentId && byContent.has(p.contentId)).slice(0, 12).map((p) => ({
      post: p, made: byContent.get(p.contentId as string) as SocialContent,
      verdict: verdictOf(p, data.feed.filter((o) => o.accountId === p.accountId), now),
    }));
  }, [data, own]);

  const doSave = async () => {
    if (!form) return;
    setSaving(true);
    try {
      const saved = await saveAutopilot(organizationId, workspaceId, form, userId, siteNotes !== null ? { siteNotes } : undefined);
      setCustomLost(!saved.customKept);
      if (saved.customKept) toast.success(form.mode === 'off' ? 'Saved. The autopilot is off.' : 'Saved. The autopilot starts within five minutes.');
      else toast.warning('Saved, but the newer options could not be kept yet. See the note in the settings.');
      setForm(null);
      setSiteNotes(null);
      setFormVersion((v) => v + 1);
      await load();
    } catch (error) {
      toast.error(publicMessage(error, 'The settings could not be saved. Please try again.'));
    } finally {
      setSaving(false);
      setConfirmAuto(false);
    }
  };

  /** Fully automatic posts with nobody checking: that is asked once more before it is saved. */
  const save = () => {
    if (form?.mode === 'auto' && data?.settings.mode !== 'auto') setConfirmAuto(true);
    else void doSave();
  };

  /**
   * One press of "Run now". The server does one step for each request (a step
   * can take minutes, and a request may not), and says whether another step is
   * due. So the page asks again by itself: a new workspace goes from reading
   * its pages to a planned week in one press, and the page says how far it is.
   */
  const run = async () => {
    setRunning(true);
    setProgress([]);
    const done: string[] = [];
    let why = '';
    try {
      for (let step = 0; step < RUN_STEPS_AT_MOST; step += 1) {
        const report = await runAutopilot(workspaceId);
        done.push(...report.did);
        why = report.next;
        setProgress([...done]);
        if (!report.more) break;
      }
      const planned = done.some((line) => line.startsWith('planned '));
      const said = done.length ? `Done: ${done.join(', ')}.` : '';
      const then = why || (planned ? 'The pictures and videos are being made now. The posts appear here when they are ready, in a few minutes.' : '');
      toast.success([said, then].filter(Boolean).join(' ') || 'Nothing was due just now.');
      await load();
      onChanged();
    } catch (error) {
      // What was done before the fault is still done: the page shows it after the reload.
      toast.error(publicMessage(error, 'The autopilot could not run just now. Please try again.'));
      if (done.length) await load().catch(() => undefined);
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  /**
   * "Run now" while the autopilot is off: it is switched on as "Ask me first"
   * (with what is in the settings form), then it runs. Every post it makes
   * still waits for a yes.
   */
  const switchOnThenRun = async () => {
    if (!form) return;
    setSaving(true);
    try {
      const saved = await saveAutopilot(organizationId, workspaceId, { ...form, mode: 'ask' }, userId, siteNotes !== null ? { siteNotes } : undefined);
      setCustomLost(!saved.customKept);
      setForm(null);
      setSiteNotes(null);
      setFormVersion((v) => v + 1);
      await load();
    } catch (error) {
      toast.error(publicMessage(error, 'The autopilot could not be switched on. Please try again.'));
      return;
    } finally {
      setSaving(false);
      setSwitchOn(false);
    }
    await run();
  };

  /** Sends the posts of one idea now: approved if they wait for a yes, then handed to the sender at once. */
  const postNow = async (idea: Idea) => {
    setBusyIdea(idea.id);
    try {
      await postAutopilotNow(idea.posts, userId);
      toast.success('Sending now. It is on your pages in a minute or two.');
      onChanged();
      // The sender reports back when it has finished (a video can take minutes): the lists are read again then.
      void runSocialPublish().then(() => onChanged()).catch(() => undefined);
    } catch (error) {
      toast.error(publicMessage(error, 'The post could not be sent just now. Please try again.'));
    } finally {
      setBusyIdea(null);
    }
  };

  /**
   * Reads the business's website and fills in the form from it: only the empty
   * boxes and those on "Let it choose", or every box when `everything` (after
   * a yes). Nothing is saved until Save is pressed.
   */
  const readWebsite = async (website: string, everything = false) => {
    const key = siteKey(website);
    if (!canEdit || !key || reading) return;
    lastRead.current = key;
    setReading(true);
    try {
      const found = await learnFromWebsite(workspaceId, website);
      // Filled from the form as it is now: what was typed while it read is kept.
      setForm((old) => (old ? fillFromSite(old, found, everything) : old));
      setSiteNotes(found.notes);
      toast.success('Filled in from your website. Check it, then press Save.');
    } catch (error) {
      toast.error(publicMessage(error, 'The website could not be read just now. Please try again.'));
    } finally {
      setReading(false);
    }
  };

  /** A website was added (the box was left, or a link pasted): read once by itself, unless this address was read already. */
  const autoRead = (website: string) => {
    const key = siteKey(website);
    if (!key || lastRead.current === null || key === lastRead.current) return;
    void readWebsite(website);
  };

  const refreshTrends = async () => {
    setRefreshing(true);
    try {
      await refreshAutopilotTrends(workspaceId);
      toast.success('The latest trends are in.');
    } catch (error) {
      toast.error(publicMessage(error, 'The trends could not be looked up just now. Please try again.'));
    } finally {
      await load();
      setRefreshing(false);
    }
  };

  /**
   * Saves the trends picked to follow, on their own: with the saved wishes, so
   * what is being typed in the settings is not saved with them. The form gets
   * the same picks, so a later Save keeps them.
   */
  const savePicks = async (next: TrendPicks) => {
    if (!data) return;
    setPicking(true);
    try {
      await saveTrendPicks(workspaceId, { ...data.settings.custom, ...next }, userId);
      setForm((old) => (old ? { ...old, custom: { ...old.custom, ...next } } : old));
      await load();
    } catch (error) {
      toast.error(publicMessage(error, 'Your pick could not be saved. Please try again.'));
    } finally {
      setPicking(false);
    }
  };

  const secondTry = async (contentId: string) => {
    setImproving(contentId);
    try {
      await improveAutopilotPost(workspaceId, contentId);
      toast.success('A better version is being made. It appears above when it is ready.');
      await load();
      onChanged();
    } catch (error) {
      toast.error(publicMessage(error, 'A second try could not be made just now. Please try again.'));
    } finally {
      setImproving(null);
    }
  };

  const approve = async (idea: Idea) => {
    setBusyIdea(idea.id);
    try {
      await approveAutopilotPosts(idea.posts, userId);
      toast.success('Approved. It goes out at its time.');
      onChanged();
    } catch (error) {
      toast.error(publicMessage(error, 'The post could not be approved. Please try again.'));
    } finally {
      setBusyIdea(null);
    }
  };

  const remove = async (idea: Idea) => {
    setBusyIdea(idea.id);
    try { await onDelete(idea.posts); } finally { setBusyIdea(null); }
  };

  if (problem) return <div role="alert" className={`${CARD} mt-3 p-6 text-sm text-muted-foreground`}>{problem}</div>;
  if (!data || !form) return <div className="py-16 text-center text-muted-foreground"><Loader2 className="mx-auto h-7 w-7 animate-spin" aria-hidden /><p className="mt-2 text-sm">Opening the autopilot…</p></div>;

  const mode = data.settings.mode;
  /** The pictures and videos the maker is working on, or that wait for their turn. */
  const beingMade = data.jobs.running + data.jobs.waiting;
  const problems = settingProblems(form);
  const study = data.notes.find((n) => n.kind === 'study');
  const trends = data.notes.find((n) => n.kind === 'trends');
  // Being out of credits is told from the credits themselves (below the figures), not from an old note that may no longer be true.
  // So is a pause of the picture and video maker: told from the ready answer above, not from a note.
  const alerts = data.notes.filter((n) => n.kind === 'problem' && n.title !== NO_CREDITS_TITLE && n.title !== MEDIA_PAUSED_TITLE).slice(0, 3);
  const mediaCeiling = monthlyMediaCeiling(form, credits?.costs ?? {});
  const changed = JSON.stringify(form) !== JSON.stringify(data.settings) || !data.saved || siteNotes !== null;
  /** What must be filled in before the autopilot can be switched on from "Run now". */
  const switchOnProblems = settingProblems({ ...form, mode: 'ask' });

  const postNowButton = (idea: Idea) => (
    <Button size="sm" variant="outline" disabled={busyIdea !== null} onClick={() => void postNow(idea)} aria-label={`Post now ${idea.first.title}`}>
      {busyIdea === idea.id ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}Post now
    </Button>
  );
  const editButton = (idea: Idea) => (
    <Button size="sm" variant="outline" disabled={busyIdea !== null} onClick={() => setEditing(idea.id)} aria-label={`Change ${idea.first.title}`}>
      <Pencil aria-hidden />Change
    </Button>
  );
  const deleteButton = (idea: Idea) => (
    <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={busyIdea !== null} onClick={() => void remove(idea)} aria-label={`Delete ${idea.first.title}`}>
      <Trash2 aria-hidden />Delete
    </Button>
  );
  const editingPosts = notOut.find((idea) => idea.id === editing)?.posts ?? null;

  /** The buttons of one idea at its step. Being made: none, it is not done yet. */
  const actionsFor = (idea: Idea, step: Step): React.ReactNode => {
    if (step.kind === 'ready') {
      return (
        <>
          {canEdit && editButton(idea)}
          {canEdit && postNowButton(idea)}
          <Button size="sm" disabled={busyIdea !== null} onClick={() => void approve(idea)} aria-label={`Approve ${idea.first.title}`}>
            {busyIdea === idea.id ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}Approve
          </Button>
          {deleteButton(idea)}
        </>
      );
    }
    if (step.kind === 'planned') return <>{canEdit && editButton(idea)}{canEdit && postNowButton(idea)}</>;
    // Failed: change it (have it made again, or put your own file on it), or delete it.
    if (step.kind === 'failed') return <>{canEdit && editButton(idea)}{deleteButton(idea)}</>;
    return null;
  };

  return (
    <div className="flex flex-col gap-4 pt-3">
      <section aria-label="Autopilot" className={`${CARD} flex flex-wrap items-start justify-between gap-3 p-4`}>
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            <Sparkles className="h-4 w-4 text-muted-foreground" aria-hidden />Autopilot
            <StatusPill tone={MODE_TONE[mode]}>{MODE_NAME[mode]}</StatusPill>
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            It reads your pages, learns what works, follows the latest trends, plans each week, makes the pictures and videos, and posts. Then it watches the numbers and changes what it does.
          </p>
          <p className="mt-1 text-sm text-foreground">{MODE_HINT[mode]}</p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-start gap-2">
            <Button variant="outline" onClick={() => { if (mode === 'off') setSwitchOn(true); else void run(); }} disabled={running || saving}>
              {running ? <Loader2 className="animate-spin" aria-hidden /> : <Play aria-hidden />}{running ? 'Working…' : 'Run now'}
            </Button>
          </div>
        )}
        {progress !== null && (
          <p role="status" className="basis-full text-sm text-muted-foreground">
            {progress.length === 0
              ? 'Working. A step can take a few minutes; you can leave this page open.'
              : `Done so far: ${progress.join(', ')}. Still working…`}
          </p>
        )}
      </section>

      {mode !== 'off' && (
        <StatStrip
          items={[
            { label: 'Waiting for your yes', value: waiting.length, tone: waiting.length > 0 ? 'default' : 'muted' },
            { label: 'Planned to go out', value: upcoming.length, tone: upcoming.length > 0 ? 'default' : 'muted' },
            { label: 'Being made', value: beingMade, note: beingMade === 1 ? 'picture or video' : 'pictures and videos', tone: beingMade > 0 ? 'default' : 'muted' },
            ...(credits ? [{ label: 'Credits left', value: credits.unlimited ? 'No limit' : wholeCredits(credits.balance), tone: outOfCredits ? 'danger' as const : 'default' as const }] : []),
          ]}
        />
      )}

      {mode !== 'off' && outOfCredits && (
        <div role="status" aria-label="Out of credits" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning-soft-foreground">
          <p className="font-medium">{NO_CREDITS_SENTENCE}</p>
          <OutOfCreditsHint message={OUT_OF_CREDITS_MESSAGE} />
        </div>
      )}

      {ready && (!ready.writing || !ready.media || !ready.posting) && (
        <div role="status" className="rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning-soft-foreground">
          <p className="font-medium">Some parts are not switched on yet.</p>
          <ul className="mt-1 list-disc pl-5">
            {!ready.writing && <li>Writing and planning. <SetupHint other="">Add ANTHROPIC_API_KEY in the server settings (Vercel), then redeploy.</SetupHint></li>}
            {!ready.media && <li>Making pictures and videos. Posts are planned and wait for their picture. <SetupHint other="">Add RUNWAYML_API_SECRET in the server settings (Vercel), then redeploy.</SetupHint></li>}
            {!ready.posting && <li>Connecting accounts and reading their numbers. <SetupHint other="">Add POST_FOR_ME_API_KEY in the server settings (Vercel), then redeploy.</SetupHint></li>}
          </ul>
        </div>
      )}

      {ready?.media && ready.mediaPaused && (
        <div role="status" aria-label="Pictures and videos paused" className="rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning-soft-foreground">
          <p className="font-medium">{MEDIA_PAUSED_SENTENCE}</p>
          <p className="mt-1"><SetupHint other="">{MEDIA_PAUSED_OWNER}</SetupHint></p>
        </div>
      )}

      {alerts.length > 0 && (
        <section aria-label="Needs your attention" className={CARD}>
          <h3 className={`${HEAD} text-sm font-semibold`}>Needs your attention</h3>
          <ul className="divide-y divide-border">
            {alerts.map((n) => (
              <li key={n.id} className="px-4 py-3 text-sm">
                <p className="font-medium text-foreground">{n.title}</p>
                <p className="text-muted-foreground">{n.body}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{when(n.createdAt)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <AutopilotLive
        ideas={notOut} media={data.media} mode={mode} accounts={accountName}
        actions={actionsFor} when={(d) => when(d)} live={live} now={Date.now()}
      />

      <AutopilotLearned
        study={study} trends={trends} siteNotes={data.siteNotes} playbook={data.playbook}
        canRefresh={canEdit && mode !== 'off' && Boolean(ready?.writing)} refreshing={refreshing} onRefreshTrends={() => void refreshTrends()} when={when}
        picks={{ trendPicks: data.settings.custom.trendPicks, ownTrends: data.settings.custom.ownTrends }}
        canPick={canEdit} pickReady={data.saved && data.customReady !== false && !customLost}
        pickHint={data.saved ? undefined : 'Save the settings below first. Then you can pick the trends to follow.'}
        picking={picking} onPicks={(next) => void savePicks(next)}
      />

      <section aria-label="How its posts did" className={CARD}>
        <h3 className={`${HEAD} text-sm font-semibold`}>How its posts did</h3>
        {results.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">
            {data.feed.length === 0
              ? 'No numbers yet. They are read from your pages every six hours, for every post, also the ones not made here.'
              : `The numbers of ${data.feed.length} ${data.feed.length === 1 ? 'post' : 'posts'} on your pages are on record. The autopilot's own posts appear here a day after they go out.`}
            {' '}A post cannot be changed once it is out. When one does weakly, the autopilot posts a better version instead.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="h-10 border-b border-border bg-surface-2 text-left text-xs text-muted-foreground">
                  <th className="px-4 font-medium">Post</th><th className="px-3 font-medium">It tried</th>
                  <th className="px-3 text-right font-medium">Views</th><th className="px-3 text-right font-medium">Reactions</th><th className="px-3 font-medium">Result</th><th className="px-4 font-medium"><span className="sr-only">Second try</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {results.map(({ post, made, verdict }) => (
                  <tr key={post.id}>
                    <td className="px-4 py-2">
                      <p className="font-medium text-foreground">{made.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {isPlatform(post.platform) ? PLATFORM_NAME[post.platform] : post.platform} · {when(post.postedAt)}
                        {post.url && <a href={post.url} target="_blank" rel="noopener noreferrer" className="ml-1 inline-flex items-center gap-0.5 underline">Open<ExternalLink className="h-3 w-3" aria-hidden /></a>}
                      </p>
                    </td>
                    <td className="max-w-xs px-3 py-2 text-muted-foreground">{made.idea?.experiment ?? ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{(post.views || post.reach).toLocaleString()}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{interactions(post).toLocaleString()}</td>
                    <td className="px-3 py-2"><StatusPill tone={VERDICT_TONE[verdict]}>{VERDICT_NAME[verdict]}</StatusPill></td>
                    <td className="px-4 py-2 text-right">
                      {made.idea?.retried ? <span className="text-xs text-muted-foreground">Second try made</span>
                        : made.idea?.improves ? <span className="text-xs text-muted-foreground">This is a second try</span>
                          : canEdit && mode !== 'off' && (
                            <Button size="sm" variant="outline" disabled={improving !== null} onClick={() => void secondTry(made.id)} aria-label={`Second try for ${made.title}`}>
                              {improving === made.id ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />}Second try
                            </Button>
                          )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-label="Autopilot settings" className={CARD}>
        <h3 className={`${HEAD} text-sm font-semibold`}>Settings</h3>
        {!canEdit ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">Only the owner or an admin can change the autopilot.</p>
        ) : (
          <AutopilotSettingsForm
            key={formVersion}
            form={form} onChange={setForm} postable={postable} problems={problems} changed={changed} saving={saving} onSave={save}
            reading={reading} onReadWebsite={() => void readWebsite(form.website)} onWebsiteTyped={() => setSiteNotes(null)}
            onWebsiteDone={autoRead} onReadAgain={() => setConfirmRefill(true)}
            creditsNote={`${mediaCeiling !== null ? `With these settings, pictures and videos use at most about ${mediaCeiling.toLocaleString('en-GB')} credits a month, plus a few credits for the writing. ` : 'It uses your team’s credits for the writing, the pictures and the videos. '}When your team is out of credits, it waits until a top-up.`}
            customReady={data.customReady !== false && !customLost}
          />
        )}
      </section>

      {data.notes.length > 0 && (
        <section aria-label="What it did" className={CARD}>
          <h3 className={`${HEAD} text-sm font-semibold`}>What it did</h3>
          <ul className="divide-y divide-border">
            {data.notes.slice(0, 12).map((n) => (
              <li key={n.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2 text-sm">
                <StatusPill tone={NOTE_TONE[n.kind]}>{NOTE_NAME[n.kind]}</StatusPill>
                <span className="min-w-0 flex-1 text-foreground">{n.title}</span>
                <span className="text-xs text-muted-foreground">{when(n.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <AutopilotEdit
        posts={editingPosts} workspaceId={workspaceId} accounts={accounts} canRemake={Boolean(ready?.media) && mode !== 'off'}
        onOpenChange={(open) => { if (!open) setEditing(null); }} onChanged={() => { void load(); onChanged(); }}
      />

      <AlertDialog open={switchOn} onOpenChange={(open) => { if (!open && !saving) setSwitchOn(false); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {switchOnProblems.length > 0 ? 'Fill in the settings first' : 'Switch the autopilot on and run it?'}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              {switchOnProblems.length > 0 ? (
                <div>
                  <p>The autopilot is off. Before it can run, fill this in under Settings below:</p>
                  <ul className="mt-2 list-disc pl-5">{switchOnProblems.map((p) => <li key={p}>{p}</li>)}</ul>
                </div>
              ) : (
                <p>
                  It switches to “Ask me first”: it plans the posts and makes the pictures and videos. Each post waits for your yes
                  (or press Post now on it) before it goes out.
                </p>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>{switchOnProblems.length > 0 ? 'Close' : 'Cancel'}</AlertDialogCancel>
            {switchOnProblems.length === 0 && (
              <AlertDialogAction disabled={saving} onClick={(e) => { e.preventDefault(); void switchOnThenRun(); }}>
                {saving && <Loader2 className="animate-spin" aria-hidden />}Switch on and run
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmRefill} onOpenChange={setConfirmRefill}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Fill all boxes again?</AlertDialogTitle>
            <AlertDialogDescription>
              What your website says goes into every box it can fill, over what is there now. Nothing is saved until you press Save.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>No</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmRefill(false); if (form) void readWebsite(form.website, true); }}>Yes, fill them again</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmAuto} onOpenChange={(open) => { if (!open && !saving) setConfirmAuto(false); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Switch to fully automatic?</AlertDialogTitle>
            <AlertDialogDescription>
              The autopilot will post to your real pages by itself, with nobody checking the text, the picture or the video first.
              You can switch back to “Ask me first” at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={saving} onClick={(e) => { e.preventDefault(); void doSave(); }}>
              {saving && <Loader2 className="animate-spin" aria-hidden />}Yes, post by itself
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default Autopilot;
