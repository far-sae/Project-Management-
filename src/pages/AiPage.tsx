// The AI page (/ai): a chat like Claude's. Past chats on the left, the
// conversation in the middle, the message box at the bottom. Agents work on
// each message: the person picks one, or leaves it on Auto. Each agent shows
// what it is doing as it works; pressing it shows every step. Changes come as
// a plan, and nothing changes until the person says "Yes, do it".
import { PageCredits } from '@/components/credits/PageCredits';
import { creditsChanged } from '@/services/creditsSignal';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useReducedMotion } from 'framer-motion';
import { ArrowUp, Menu, PanelLeftOpen, Sparkles, SquarePen, X } from 'lucide-react';
import { agentOf, AI_CHAT_MESSAGE_MAX, asksForMedia, isAgentId, MEDIA_CLOSED_MESSAGE, mediaOnly, routeAgents, type AgentId } from '../../api/_automation/shared/aiChat';
import { AppHeader } from '@/components/layout/AppHeader';
import { AgentAvatar } from '@/components/aiChat/AgentAvatar';
import { AgentCard } from '@/components/aiChat/AgentCard';
import { AgentPanel } from '@/components/aiChat/AgentPanel';
import { AgentPicker, type Picked } from '@/components/aiChat/AgentPicker';
import { ChatList } from '@/components/aiChat/ChatList';
import { MediaCard } from '@/components/aiChat/MediaCard';
import { PlanList } from '@/components/aiChat/PlanList';
import { useAiSetup } from '@/components/aiChat/useAiSetup';
import { OutOfCreditsHint } from '@/components/credits/OutOfCreditsHint';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useProjects } from '@/hooks/useProjects';
import { applyItems } from '@/lib/aiChat/apply';
import { againWork, composerStartOf, holdMedia, isMediaItem, mediaWorkOf, mediaWorksOf, startMedia, type MediaWork } from '@/lib/aiChat/media';
import { realReaders } from '@/lib/aiChat/read';
import { answerText, historyOf, newRun, routeBefore, runAgents, type AgentRun } from '@/lib/aiChat/run';
import type { ItemResult, PlanItem } from '@/lib/aiChat/types';
import { publicMessage } from '@/lib/publicError';
import { handComposerStart } from '@/lib/socialStudio';
import { cn } from '@/lib/utils';
import {
  addMessage, askAgent, ChatsUnavailable, createChat, deleteChat, keepMessageMedia, listChats, listMessages, renameChat, updateMessage, type AiChat,
} from '@/services/aiChat';
import { studioMedia, studioWrite } from '@/services/social/studio';

/**
 * What an answer keeps: who worked on it, what they did, and what became of
 * the plan. `media`: the reels and pictures the person said yes to, by the id
 * of their plan item, each with its job and then its file. `notice`: a
 * sentence the page itself adds under the agents' words.
 */
type AnswerPayload = { picked?: Picked; runs?: AgentRun[]; results?: ItemResult[]; dismissed?: boolean; media?: Record<string, MediaWork>; notice?: string };
/** `key` stays the same for the life of the page (React's key, the side panel); `id` becomes the saved row's id. */
type Shown = { key: string; id: string; role: 'user' | 'assistant'; content: string; payload: AnswerPayload; saved: boolean };

/** Whether the person hid the list of chats, kept for the next visit. */
const CHATS_HIDDEN_KEY = 'pm_ai_chats_hidden';
const chatsHiddenBefore = (): boolean => {
  try {
    return window.localStorage.getItem(CHATS_HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
};

/** The list of chats stands beside the conversation (not over it) from this width on. */
const wideScreen = (): boolean => typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 768px)').matches;

/** `media`: only for somebody who may have a reel made. */
const EXAMPLES: Array<{ agent: AgentId; text: string; media?: boolean }> = [
  { agent: 'projects', text: 'Create a project for our new website with 5 tasks, due next Friday' },
  { agent: 'reports', text: 'Which tasks are overdue, and who has them?' },
  { agent: 'social', text: 'Make a reel about our December offer', media: true },
  { agent: 'sales', text: 'Add a lead Priya Nair from Northwind Studio and a follow-up for Friday' },
  { agent: 'email', text: 'Draft an email to welcome new clients' },
  { agent: 'hr', text: 'Book annual leave from 21 to 24 December' },
  { agent: 'money', text: 'How much is unpaid on our invoices?' },
  { agent: 'social', text: 'How did my posts do this month?' },
];

let localIds = 0;
const localId = () => `local-${++localIds}`;
const working = (r: AgentRun) => r.status === 'waiting' || r.status === 'reading' || r.status === 'thinking';

/** "Projects agent is on it" / "Projects and Sales agents are on it". */
export function onItText(runs: AgentRun[]): string {
  const names = runs.map((r) => agentOf(r.agent).name);
  const list = names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  const busy = runs.some(working);
  if (names.length <= 1) return busy ? `${list} agent is on it` : `${list} agent`;
  return busy ? `${list} agents are on it` : `${list} agents`;
}

export const AiPage: React.FC = () => {
  const setup = useAiSetup();
  const { projects } = useProjects();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const reduce = useReducedMotion();

  const [chats, setChats] = useState<AiChat[]>([]);
  const [saving, setSaving] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Shown[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked>('auto');
  const [panel, setPanel] = useState<{ messageKey: string; agent: AgentId } | null>(null);
  /** On a phone the list of chats opens over the page. */
  const [listOpen, setListOpen] = useState(false);
  /** On a wider screen it stands beside the conversation, and the person can hide it. */
  const [chatsShown, setChatsShown] = useState(() => !chatsHiddenBefore());
  const showChats = (shown: boolean) => {
    setChatsShown(shown);
    try {
      window.localStorage.setItem(CHATS_HIDDEN_KEY, shown ? '0' : '1');
    } catch {
      /* only for this visit then */
    }
  };
  const bottom = useRef<HTMLDivElement>(null);
  /** The messages as they are now, for work that finishes after a render. */
  const latest = useRef<Shown[]>([]);
  useEffect(() => {
    latest.current = messages;
  }, [messages]);
  const box = useRef<HTMLTextAreaElement>(null);
  const hasMessages = messages.length > 0;
  useEffect(() => {
    if (hasMessages) box.current?.focus();
  }, [hasMessages]);
  /** The open chat and whether an answer is being made, as they are now, for the read that finishes later. */
  const activeRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  useEffect(() => {
    activeRef.current = activeId;
    busyRef.current = busy;
  }, [activeId, busy]);

  const focusProjectId = params.get('project');
  const focusProject = focusProjectId ? projects.find((p) => p.projectId === focusProjectId) : undefined;
  const orgId = setup.organizationId;

  // The agent asked for in the address (Ask AI on the Project Management home page opens the Projects agent).
  const askedAgent = params.get('agent');
  useEffect(() => {
    if (!setup.ready) return;
    if (isAgentId(askedAgent) && setup.agents.includes(askedAgent)) setPicked(askedAgent);
    // Only when the page opens or the address changes.
  }, [askedAgent, setup.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  // One agent only: there is nothing for Auto to choose, so that agent is the one. An agent the person
  // no longer has is never kept.
  const onlyAgent = setup.agents.length === 1 ? setup.agents[0] : null;
  useEffect(() => {
    if (onlyAgent) setPicked(onlyAgent);
    else setPicked((old) => (old === 'auto' || setup.agents.includes(old) ? old : 'auto'));
  }, [onlyAgent, setup.agents.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  // The chats follow the workspace switcher: in a workspace, its chats; under "All workspaces", every chat.
  const onlyWorkspaceId = setup.onlyWorkspaceId;
  useEffect(() => {
    if (!orgId) return;
    let alive = true;
    listChats(orgId, onlyWorkspaceId)
      .then((list) => {
        if (!alive) return;
        setChats(list);
        setSaving(true);
        // A chat of another workspace does not stay open after the switch: the page starts a new one.
        const open = activeRef.current;
        if (open && !busyRef.current && !list.some((c) => c.id === open)) {
          setActiveId(null);
          setMessages([]);
          setPanel(null);
          setError(null);
        }
      })
      .catch((err) => { if (alive && err instanceof ChatsUnavailable) setSaving(false); else if (alive) setSaving(false); });
    return () => { alive = false; };
  }, [orgId, onlyWorkspaceId]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'end' });
  }, [messages, reduce]);

  const patchMessage = useCallback((key: string, patch: (m: Shown) => Shown) => {
    setMessages((list) => list.map((m) => (m.key === key ? patch(m) : m)));
  }, []);

  const openChat = async (id: string) => {
    if (busy) return;
    setActiveId(id);
    setPanel(null);
    setError(null);
    setListOpen(false);
    try {
      const list = await listMessages(id);
      setMessages(list.map((m) => {
        // What was saved is data: a reel comes back only in the shape a reel has.
        const payload = m.payload as AnswerPayload;
        return { key: m.id, id: m.id, role: m.role, content: m.content, payload: payload.media ? { ...payload, media: mediaWorksOf(payload.media) } : payload, saved: true };
      }));
    } catch (err) {
      setMessages([]);
      setError(publicMessage(err, 'This chat could not be opened.'));
    }
  };

  const newChat = () => {
    if (busy) return;
    setActiveId(null);
    setMessages([]);
    setPanel(null);
    setError(null);
    setListOpen(false);
    box.current?.focus();
  };

  const rename = async (id: string, title: string) => {
    const clean = title.replace(/\s+/g, ' ').trim() || 'New chat';
    setChats((list) => list.map((c) => (c.id === id ? { ...c, title: clean } : c)));
    try {
      await renameChat(id, clean);
    } catch (err) {
      setError(publicMessage(err, 'The chat could not be renamed.'));
    }
  };

  const remove = async (id: string) => {
    try {
      await deleteChat(id);
      setChats((list) => list.filter((c) => c.id !== id));
      if (id === activeId) newChat();
    } catch (err) {
      setError(publicMessage(err, 'The chat could not be deleted.'));
    }
  };

  /** Keeps an answer as it is now (after it is done, after "Yes, do it"). Never in the way of the page. */
  const keep = async (shown: Shown, chatId: string | null): Promise<string | null> => {
    if (!chatId || !saving) return null;
    try {
      if (shown.saved) {
        await updateMessage(shown.id, shown.content, shown.payload as Record<string, unknown>);
        return shown.id;
      }
      const m = await addMessage(chatId, shown.role, shown.content, shown.payload as Record<string, unknown>);
      return m.id;
    } catch {
      return null;
    }
  };

  const send = async (raw?: string) => {
    const message = (raw ?? text).trim();
    if (!message || busy || !setup.ready) return;
    const env = setup.env(focusProjectId);
    if (!env) return;
    // "Make a reel…" from somebody who may not have one made: they are told so at once, and no agent is asked or paid for.
    const noMedia = !setup.canMakeMedia && asksForMedia(message);
    const declined = noMedia && mediaOnly(message);
    // On Auto the conversation goes on with the agent that is working on it: an answer to its question is its to finish.
    const before = routeBefore([...messages].reverse().find((m) => m.role === 'assistant')?.payload.runs);
    const agents = declined ? [] : onlyAgent ? [onlyAgent] : picked === 'auto' ? routeAgents(message, setup.agents, before) : setup.agents.includes(picked) ? [picked] : [];
    if (agents.length === 0 && !declined) {
      setError('No agent is open for you. Ask the owner of your team.');
      return;
    }
    // Other work in the same message goes to its agents. The Social agent says the sentence itself; without it the page does.
    const notice = noMedia && !declined && !agents.includes('social') ? MEDIA_CLOSED_MESSAGE : undefined;
    setBusy(true);
    setError(null);
    setText('');
    const history = historyOf(messages.map((m) => ({ role: m.role, content: m.content })));

    let chatId = activeId;
    if (!chatId && saving && orgId) {
      try {
        const chat = await createChat(orgId, message, setup.workspaceId);
        chatId = chat.id;
        setActiveId(chat.id);
        setChats((list) => [chat, ...list]);
      } catch {
        setSaving(false);
      }
    }

    const askedKey = localId();
    const asked: Shown = { key: askedKey, id: askedKey, role: 'user', content: message, payload: {}, saved: false };
    const answerId = localId();
    const answer: Shown = declined
      ? { key: answerId, id: answerId, role: 'assistant', content: MEDIA_CLOSED_MESSAGE, payload: {}, saved: false }
      : { key: answerId, id: answerId, role: 'assistant', content: '', payload: { picked, runs: agents.map(newRun) }, saved: false };
    setMessages((list) => [...list, asked, answer]);
    const askedId = await keep(asked, chatId);
    if (askedId) patchMessage(askedKey, (m) => ({ ...m, id: askedId, saved: true }));

    let runs: AgentRun[] = [];
    if (!declined) {
      try {
        const readers = await realReaders();
        runs = await runAgents(agents, { message, history, env }, { readers, ask: askAgent }, (live) => {
          patchMessage(answerId, (m) => ({ ...m, payload: { ...m.payload, runs: live } }));
        });
      } catch (err) {
        setError(publicMessage(err, 'Something went wrong. Please try again.'));
      }
      // Each agent's answer is paid for with credits: the balance at the top is read again.
      creditsChanged();
    }
    const done: Shown = declined
      ? answer
      : { ...answer, content: [answerText(runs), notice].filter(Boolean).join('\n\n'), payload: { picked, runs, ...(notice ? { notice } : {}) } };
    patchMessage(answerId, () => done);
    const savedId = await keep(done, chatId);
    if (savedId) {
      patchMessage(answerId, (m) => ({ ...m, id: savedId, saved: true }));
    }
    if (chatId) setChats((list) => [...list.filter((c) => c.id === chatId).map((c) => ({ ...c, updatedAt: new Date() })), ...list.filter((c) => c.id !== chatId)]);
    setBusy(false);
  };

  /** Changes one answer on screen and, when it was kept, in the chat too. */
  const change = async (messageKey: string, patch: (p: AnswerPayload) => AnswerPayload) => {
    const now = latest.current.find((m) => m.key === messageKey);
    if (!now) return;
    const after: Shown = { ...now, payload: patch(now.payload) };
    patchMessage(messageKey, () => after);
    if (after.saved && saving) {
      try {
        await updateMessage(after.id, after.content, after.payload as Record<string, unknown>);
      } catch {
        /* The change itself is done; only the chat's copy of it was not updated. */
      }
    }
  };

  // ── a reel or a picture ──
  /** The saved message each reel belongs to, for a start that gets its job after the chat was left. */
  const mediaHome = useRef(new Map<string, string>());
  const savingNow = useRef(saving);
  useEffect(() => {
    savingNow.current = saving;
  }, [saving]);

  /**
   * How one reel is doing now: shown in its message when that is on screen, and
   * kept with the saved message wherever the person is. Stable, so a reel that
   * was started before the person looked elsewhere still tells it.
   */
  const keepMedia = useCallback((messageKey: string, itemId: string, work: MediaWork) => {
    const home = mediaHome.current.get(messageKey);
    const mine = (m: Shown) => m.key === messageKey || (Boolean(home) && m.id === home);
    const shown = latest.current.find(mine);
    if (shown?.saved) mediaHome.current.set(messageKey, shown.id);
    const before = shown?.payload.media?.[itemId];
    // An older copy of the same start never takes the place of a newer one.
    if (before && before.runId === work.runId && before.rev >= work.rev) return;
    if (shown) {
      const put = (m: Shown): Shown => (mine(m) ? { ...m, payload: { ...m.payload, media: { ...m.payload.media, [itemId]: work } } } : m);
      latest.current = latest.current.map(put);
      setMessages((list) => list.map(put));
    }
    const savedId = mediaHome.current.get(messageKey);
    if (savedId && savingNow.current) void keepMessageMedia(savedId, itemId, work as unknown as Record<string, unknown>).catch(() => undefined);
  }, []);

  /** Has the AI Studio write the post and start the video or picture. It goes on when the page is left. */
  const runMedia = (messageKey: string, itemId: string, work: MediaWork) => {
    // Where it is kept is remembered now: the person may have opened another chat by the time the maker answers.
    const home = latest.current.find((m) => m.key === messageKey);
    if (home?.saved) mediaHome.current.set(messageKey, home.id);
    void startMedia(work, { write: studioWrite, media: studioMedia }, (next) => keepMedia(messageKey, itemId, next));
  };

  const makeAgain = (messageKey: string, itemId: string) => {
    const now = latest.current.find((m) => m.key === messageKey)?.payload.media?.[itemId];
    if (!now || !setup.canMakeMedia) return;
    const next = againWork(now);
    keepMedia(messageKey, itemId, next);
    runMedia(messageKey, itemId, next);
  };

  /** "Open in New post": the reel is left for the Social media page of its workspace. Nothing is posted here. */
  const openPost = (work: MediaWork) => {
    const start = composerStartOf(work);
    if (!start) return;
    handComposerStart(work.workspaceId, start);
    if (work.workspaceId !== setup.onlyWorkspaceId) setup.selectWorkspace(work.workspaceId);
    navigate('/social');
  };

  const apply = async (messageKey: string, items: PlanItem[], onProgress: (done: number) => void) => {
    if (!setup.actor) return;
    // A reel or a picture is not one of the list's changes: the AI Studio makes it, and the chat shows it being made.
    const reels = setup.canMakeMedia ? items.filter(isMediaItem) : [];
    const rest = items.filter((i) => !isMediaItem(i));
    const results = rest.length > 0 ? await applyItems(rest, setup.actor, undefined, (n) => onProgress(n)) : [];
    const started: Record<string, MediaWork> = Object.fromEntries(reels.map((i) => [i.id, mediaWorkOf(i)]));
    // The message is saved first (so the reel's own writes come after it); meanwhile the reels count as started.
    for (const reel of reels) holdMedia(started[reel.id]);
    await change(messageKey, (p) => ({ ...p, results, ...(reels.length > 0 ? { media: { ...p.media, ...started } } : {}) }));
    for (const reel of reels) runMedia(messageKey, reel.id, started[reel.id]);
    // A change to the team itself (a role, the company's name, currency or time zone): the page reads the team again, so the next question starts from it.
    const made = new Set(results.filter((r) => r.ok).map((r) => r.id));
    if (items.some((i) => made.has(i.id) && (i.kind === 'set_person_role' || i.kind === 'update_company'))) {
      try {
        await setup.refresh();
      } catch {
        /* The change itself is done; the page shows it after a reload. */
      }
    }
  };

  const dismiss = (messageKey: string) => change(messageKey, (p) => ({ ...p, dismissed: true }));

  const panelRun = useMemo(() => {
    if (!panel) return null;
    const m = messages.find((x) => x.key === panel.messageKey);
    return m?.payload.runs?.find((r) => r.agent === panel.agent) ?? null;
  }, [panel, messages]);

  // Closed for this person, or open with no agent switched on (Team page, "Pages"): one plain sentence, no chat box.
  const shut = setup.ready && setup.closed
    ? 'The AI page is not open for you. Ask the owner of your team.'
    : setup.ready && setup.agents.length === 0
      ? 'No AI agents are switched on for you. Ask the owner of your team.'
      : null;
  if (shut) {
    return (
      <div className="flex h-full flex-col">
        <AppHeader left={<span className="text-sm font-semibold">AI</span>} right={null} />
        <div className="flex flex-1 items-center justify-center p-6 text-center">
          <p className="max-w-sm text-sm text-muted-foreground">{shut}</p>
        </div>
      </div>
    );
  }

  const examples = EXAMPLES.filter((e) => setup.agents.includes(e.agent) && (!e.media || setup.canMakeMedia));
  const canChange = setup.actor !== null && setup.agents.some((a) => agentOf(a).kinds.length > 0);
  const chosen = onlyAgent ?? picked;
  const started = messages.length > 0;

  // The message box. The same one in the middle of a new chat and at the bottom of a chat that has begun: a soft
  // surface that floats, with the agent choice inside it. No line around it; it lifts a little when written in.
  const composer = (
    <div data-place={started ? 'chat' : 'start'} className="flex w-full flex-col gap-2">
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 px-2 text-sm text-destructive">
          <span>{error}</span>
          <OutOfCreditsHint message={error} />
        </div>
      )}
      <form
        className="ai-composer flex flex-col gap-1.5 rounded-[26px] px-3 pb-2.5 pt-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Textarea
          ref={box}
          aria-label="Message"
          value={text}
          maxLength={AI_CHAT_MESSAGE_MAX}
          rows={1}
          placeholder={chosen === 'auto' ? 'Ask anything, or say what should be done…' : `Ask the ${agentOf(chosen as AgentId).name} agent…`}
          className="max-h-48 min-h-[44px] flex-1 resize-none border-0 bg-transparent px-2 text-[15px] leading-6 shadow-none focus-visible:ring-0"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <AgentPicker value={chosen} agents={setup.agents} onChange={setPicked} disabled={busy} />
          {focusProject && (
            <span className="inline-flex items-center gap-1 rounded-full bg-foreground/[0.06] py-1 pl-3 pr-1.5 text-xs text-muted-foreground">
              About: {focusProject.name}
              <button type="button" aria-label="Not about this project" className="rounded-full p-0.5 transition-colors duration-150 hover:bg-foreground/10" onClick={() => { const next = new URLSearchParams(params); next.delete('project'); setParams(next, { replace: true }); }}>
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          <Button
            type="submit"
            size="icon"
            className="ml-auto h-9 w-9 shrink-0 rounded-full transition-[transform,background-color,opacity] duration-150 ease-out active:scale-[0.96]"
            disabled={!text.trim() || busy || !setup.ready}
            aria-label="Send"
          >
            <ArrowUp className="h-4 w-4" />
          </Button>
        </div>
      </form>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <AppHeader
        className="border-b-0"
        left={(
          <span className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8 md:hidden" aria-label="Your chats" onClick={() => setListOpen((v) => !v)}>
              <Menu className="h-4 w-4" />
            </Button>
            {/* The list is hidden: a way back to it, and a new chat without it. */}
            {!chatsShown && (
              <>
                <Button type="button" variant="ghost" size="icon" className="hidden h-8 w-8 transition-[background-color,transform] duration-150 ease-out active:scale-[0.96] md:inline-flex" aria-label="Show your chats" title="Show your chats" onClick={() => showChats(true)}>
                  <PanelLeftOpen className="h-4 w-4" />
                </Button>
                <Button type="button" variant="ghost" size="icon" className="hidden h-8 w-8 transition-[background-color,transform] duration-150 ease-out active:scale-[0.96] md:inline-flex" aria-label="Start a new chat" title="New chat" onClick={newChat}>
                  <SquarePen className="h-4 w-4" />
                </Button>
              </>
            )}
            <Sparkles className="h-4 w-4 text-primary" aria-hidden />
            <span className="text-sm font-semibold">AI</span>
          </span>
        )}
        right={<PageCredits />}
      />
      <div className="flex min-h-0 flex-1">
        {/* On a phone the list lies over the page: a press beside it puts it away. */}
        {listOpen && <div aria-hidden className="fixed inset-0 z-20 bg-black/40 md:hidden" onClick={() => setListOpen(false)} />}
        {/* The person's chats: a soft panel beside the conversation, told apart by its surface, not by a line. It
            comes in from the left, where it lives; hiding it is at once. */}
        {(chatsShown || listOpen) && (
          <aside
            className={cn(
              'ai-slide w-[17rem] shrink-0 bg-surface-2 md:mb-2 md:ml-2 md:rounded-2xl',
              listOpen ? 'absolute inset-y-0 left-0 z-30 mt-12 shadow-2xl md:mt-0 md:shadow-none' : 'hidden',
              chatsShown ? 'md:static md:block' : 'md:hidden',
            )}
          >
            <ChatList
              chats={chats} activeId={activeId} onPick={(id) => void openChat(id)} onNew={newChat}
              onRename={(id, t) => void rename(id, t)} onDelete={(id) => void remove(id)} saving={saving}
              // On a phone the list lies over the page: hiding it there only puts it away, and changes nothing for a wider screen.
              onHide={() => { setListOpen(false); if (wideScreen()) showChats(false); }}
            />
          </aside>
        )}

        <section className="flex min-w-0 flex-1 flex-col">
          {started ? (
            <>
              <div className="flex-1 overflow-y-auto">
                <div className="mx-auto flex w-full max-w-3xl flex-col gap-7 px-4 pb-12 pt-6">
                  {messages.map((m) => (m.role === 'user' ? (
                    <div key={m.key} className="ai-rise flex justify-end">
                      <p className="max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-foreground/[0.07] px-4 py-2.5 text-[15px] leading-relaxed text-foreground">{m.content}</p>
                    </div>
                  ) : (
                    <AnswerView
                      key={m.key}
                      message={m}
                      canApply={canChange}
                      onOpen={(agent) => setPanel({ messageKey: m.key, agent })}
                      onApply={(items, progress) => apply(m.key, items, progress)}
                      onDismiss={() => void dismiss(m.key)}
                      canMakeMedia={setup.canMakeMedia === true}
                      onMedia={(itemId, work) => keepMedia(m.key, itemId, work)}
                      onMediaAgain={(itemId) => makeAgain(m.key, itemId)}
                      onOpenPost={openPost}
                    />
                  )))}
                  <div ref={bottom} />
                </div>
              </div>
              {/* The conversation fades out under the message box: there is no line between them. */}
              <div className="relative px-4 pb-3">
                <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-12 h-12 bg-gradient-to-t from-background to-transparent" />
                <div className="ai-rise mx-auto flex w-full max-w-3xl flex-col gap-2">
                  {composer}
                  <p className="text-center text-[11px] text-muted-foreground">Agents show the plan first. Nothing changes until you say yes.</p>
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col overflow-y-auto px-4">
              <div className="mx-auto my-auto flex w-full max-w-3xl flex-col items-center gap-7 py-10">
                <div className="ai-rise flex flex-col items-center text-center">
                  <span className="ai-breathe mb-5 grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary" aria-hidden>
                    <Sparkles className="h-6 w-6" />
                  </span>
                  <h1 className="text-balance text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">What can I do for you?</h1>
                  <p className="mt-2 text-base text-muted-foreground">Ask a question, or say what should be done. You see the plan first.</p>
                </div>

                <div className="ai-rise flex w-full flex-col gap-2 [animation-delay:60ms]">
                  {composer}
                  <p className="text-center text-[11px] text-muted-foreground">Agents show the plan first. Nothing changes until you say yes.</p>
                </div>

                {examples.length > 0 && (
                  <div className="ai-rise flex w-full flex-wrap justify-center gap-2 [animation-delay:120ms]">
                    {examples.slice(0, 4).map((e, n) => (
                      <button
                        key={e.text}
                        type="button"
                        onClick={() => { setText(e.text); box.current?.focus(); }}
                        // On a phone two examples are enough: the agents come right after them.
                        className={cn(n > 1 && 'hidden sm:inline-block', "rounded-full bg-foreground/[0.045] px-3.5 py-1.5 text-[13px] text-muted-foreground transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] [@media(hover:hover)]:hover:bg-foreground/[0.09] [@media(hover:hover)]:hover:text-foreground")}
                      >
                        {e.text}
                      </button>
                    ))}
                  </div>
                )}

                <ul className="ai-rise grid w-full grid-cols-1 gap-2 text-left [animation-delay:180ms] sm:grid-cols-2 lg:grid-cols-3" aria-label="The agents">
                  {setup.agents.map((id) => (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => setPicked(id)}
                        aria-pressed={picked === id}
                        // The agent that is picked wears a soft ring of its own colour.
                        style={picked === id ? { boxShadow: `inset 0 0 0 1.5px ${agentOf(id).color}` } : undefined}
                        className={cn(
                          'flex h-full w-full items-start gap-3 rounded-2xl p-3.5 text-left transition-[background-color,transform] duration-200 ease-out active:scale-[0.98]',
                          picked === id ? 'bg-foreground/[0.08]' : 'bg-foreground/[0.04] [@media(hover:hover)]:hover:bg-foreground/[0.075]',
                        )}
                      >
                        <AgentAvatar agent={id} size="sm" className="mt-0.5" />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-foreground">{agentOf(id).name}</span>
                          <span className="block text-xs leading-relaxed text-muted-foreground">{agentOf(id).line}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>
      </div>

      {panelRun && <AgentPanel run={panelRun} onClose={() => setPanel(null)} />}
    </div>
  );
};

/** One answer: the agents' cards while they work, their words, and the plan. */
const AnswerView: React.FC<{
  message: Shown;
  canApply: boolean;
  onOpen: (agent: AgentId) => void;
  onApply: (items: PlanItem[], onProgress: (done: number) => void) => Promise<void>;
  onDismiss: () => void;
  canMakeMedia: boolean;
  onMedia: (itemId: string, work: MediaWork) => void;
  onMediaAgain: (itemId: string) => void;
  onOpenPost: (work: MediaWork) => void;
}> = ({ message, canApply, onOpen, onApply, onDismiss, canMakeMedia, onMedia, onMediaAgain, onOpenPost }) => {
  const runs = message.payload.runs ?? [];
  const busy = runs.some(working);
  const results = message.payload.results ?? null;
  // Once the person said yes, a reel is no longer a line of the plan: it has its own card, with its steps and then its preview.
  const items = runs.flatMap((r) => r.items).filter((i) => results === null || !isMediaItem(i));
  const reels = Object.entries(message.payload.media ?? {});
  const leftOut = runs.some((r) => r.notes.length > 0);
  if (runs.length === 0) return <p className="ai-rise whitespace-pre-wrap text-[15px] leading-7 text-foreground">{message.content}</p>;
  return (
    <div className="ai-rise flex flex-col gap-3.5">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5" aria-hidden />
        {/* While the agents work, a light runs along the words. */}
        <span className={busy ? 'ai-sheen' : undefined}>{onItText(runs)}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {runs.map((r) => <AgentCard key={r.agent} run={r} onOpen={() => onOpen(r.agent)} />)}
      </div>
      {runs.map((r) => (r.reply || r.question || r.error) && (
        <div key={`say-${r.agent}`} className="ai-rise flex items-start gap-3">
          <AgentAvatar agent={r.agent} size="sm" className="mt-1" />
          <div className="min-w-0 flex-1 space-y-1.5">
            {r.reply && <p className="whitespace-pre-wrap text-[15px] leading-7 text-foreground">{r.reply}</p>}
            {r.question && <p className="text-[15px] font-medium leading-7 text-foreground">{r.question}</p>}
            {r.error && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-destructive">{r.error}</p>
                <OutOfCreditsHint message={r.error} />
              </div>
            )}
          </div>
        </div>
      ))}
      {!busy && message.payload.notice && <p className="text-[15px] leading-7 text-foreground">{message.payload.notice}</p>}
      {!busy && leftOut && <p className="text-xs text-muted-foreground">Some things were left out. Press an agent to see why.</p>}
      {!busy && items.length > 0 && (
        <PlanList
          items={items}
          results={results}
          dismissed={message.payload.dismissed === true}
          canApply={canApply}
          onApply={onApply}
          onDismiss={onDismiss}
        />
      )}
      {/* A new card for each start, so "Make it again" begins its own watch of the maker. */}
      {reels.map(([itemId, work]) => (
        <MediaCard
          key={`${itemId}-${work.runId}`}
          work={work}
          canMake={canMakeMedia}
          onChange={(next) => onMedia(itemId, next)}
          onAgain={() => onMediaAgain(itemId)}
          onOpenPost={onOpenPost}
        />
      ))}
    </div>
  );
};

export default AiPage;
