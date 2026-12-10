// The AI page (/ai): a chat like Claude's. Past chats on the left, the
// conversation in the middle, the message box at the bottom. Agents work on
// each message: the person picks one, or leaves it on Auto. Each agent shows
// what it is doing as it works; pressing it shows every step. Changes come as
// a plan, and nothing changes until the person says "Yes, do it".
import { PageCredits } from '@/components/credits/PageCredits';
import { creditsChanged } from '@/services/creditsSignal';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useReducedMotion } from 'framer-motion';
import { ArrowUp, Menu, Sparkles, X } from 'lucide-react';
import { agentOf, AI_CHAT_MESSAGE_MAX, isAgentId, routeAgents, type AgentId } from '../../api/_automation/shared/aiChat';
import { AppHeader } from '@/components/layout/AppHeader';
import { AgentAvatar } from '@/components/aiChat/AgentAvatar';
import { AgentCard } from '@/components/aiChat/AgentCard';
import { AgentPanel } from '@/components/aiChat/AgentPanel';
import { AgentPicker, type Picked } from '@/components/aiChat/AgentPicker';
import { ChatList } from '@/components/aiChat/ChatList';
import { PlanList } from '@/components/aiChat/PlanList';
import { useAiSetup } from '@/components/aiChat/useAiSetup';
import { OutOfCreditsHint } from '@/components/credits/OutOfCreditsHint';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useProjects } from '@/hooks/useProjects';
import { applyItems } from '@/lib/aiChat/apply';
import { realReaders } from '@/lib/aiChat/read';
import { answerText, historyOf, newRun, routeBefore, runAgents, type AgentRun } from '@/lib/aiChat/run';
import type { ItemResult, PlanItem } from '@/lib/aiChat/types';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import {
  addMessage, askAgent, ChatsUnavailable, createChat, deleteChat, listChats, listMessages, renameChat, updateMessage, type AiChat,
} from '@/services/aiChat';

/** What an answer keeps: who worked on it, what they did, and what became of the plan. */
type AnswerPayload = { picked?: Picked; runs?: AgentRun[]; results?: ItemResult[]; dismissed?: boolean };
/** `key` stays the same for the life of the page (React's key, the side panel); `id` becomes the saved row's id. */
type Shown = { key: string; id: string; role: 'user' | 'assistant'; content: string; payload: AnswerPayload; saved: boolean };

const EXAMPLES: Array<{ agent: AgentId; text: string }> = [
  { agent: 'projects', text: 'Create a project for our new website with 5 tasks, due next Friday' },
  { agent: 'reports', text: 'Which tasks are overdue, and who has them?' },
  { agent: 'sales', text: 'Add a lead Priya Nair from Northwind Studio and a follow-up for Friday' },
  { agent: 'email', text: 'Draft an email to welcome new clients' },
  { agent: 'hr', text: 'Book annual leave from 21 to 24 December' },
  { agent: 'money', text: 'How much is unpaid on our invoices?' },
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
  const [listOpen, setListOpen] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  /** The messages as they are now, for work that finishes after a render. */
  const latest = useRef<Shown[]>([]);
  useEffect(() => {
    latest.current = messages;
  }, [messages]);
  const box = useRef<HTMLTextAreaElement>(null);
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
      setMessages(list.map((m) => ({ key: m.id, id: m.id, role: m.role, content: m.content, payload: m.payload as AnswerPayload, saved: true })));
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
    // On Auto the conversation goes on with the agent that is working on it: an answer to its question is its to finish.
    const before = routeBefore([...messages].reverse().find((m) => m.role === 'assistant')?.payload.runs);
    const agents = onlyAgent ? [onlyAgent] : picked === 'auto' ? routeAgents(message, setup.agents, before) : setup.agents.includes(picked) ? [picked] : [];
    if (agents.length === 0) {
      setError('No agent is open for you. Ask the owner of your team.');
      return;
    }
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
    const answer: Shown = { key: answerId, id: answerId, role: 'assistant', content: '', payload: { picked, runs: agents.map(newRun) }, saved: false };
    setMessages((list) => [...list, asked, answer]);
    const askedId = await keep(asked, chatId);
    if (askedId) patchMessage(askedKey, (m) => ({ ...m, id: askedId, saved: true }));

    let runs: AgentRun[] = [];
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
    const done: Shown = { ...answer, content: answerText(runs), payload: { picked, runs } };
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

  const apply = async (messageKey: string, items: PlanItem[], onProgress: (done: number) => void) => {
    if (!setup.actor) return;
    const results = await applyItems(items, setup.actor, undefined, (n) => onProgress(n));
    await change(messageKey, (p) => ({ ...p, results }));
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

  const examples = EXAMPLES.filter((e) => setup.agents.includes(e.agent));
  const canChange = setup.actor !== null && setup.agents.some((a) => agentOf(a).kinds.length > 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <AppHeader
        left={(
          <span className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8 md:hidden" aria-label="Your chats" onClick={() => setListOpen((v) => !v)}>
              <Menu className="h-4 w-4" />
            </Button>
            <Sparkles className="h-4 w-4 text-primary" aria-hidden />
            <span className="text-sm font-semibold">AI</span>
          </span>
        )}
        right={<PageCredits />}
      />
      <div className="flex min-h-0 flex-1">
        <aside className={cn('w-64 shrink-0 border-r border-border bg-background', listOpen ? 'absolute inset-y-0 left-0 z-30 mt-12 md:static md:mt-0' : 'hidden md:block')}>
          <ChatList chats={chats} activeId={activeId} onPick={(id) => void openChat(id)} onNew={newChat} onRename={(id, t) => void rename(id, t)} onDelete={(id) => void remove(id)} saving={saving} />
        </aside>

        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6">
              {messages.length === 0 && (
                <div className="flex flex-col items-center gap-6 pt-6 text-center">
                  <div>
                    <h1 className="text-xl font-semibold text-foreground">What can I do for you?</h1>
                    <p className="mt-1 text-sm text-muted-foreground">Ask a question, or say what should be done. You see the plan first.</p>
                  </div>
                  <ul className="grid w-full grid-cols-1 gap-2 text-left sm:grid-cols-2 lg:grid-cols-3" aria-label="The agents">
                    {setup.agents.map((id) => (
                      <li key={id}>
                        <button type="button" onClick={() => setPicked(id)} className={cn('flex w-full items-start gap-2 rounded-lg border p-3 text-left transition-colors hover:bg-surface-2', picked === id ? 'border-primary' : 'border-border')}>
                          <AgentAvatar agent={id} size="sm" />
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-foreground">{agentOf(id).name}</span>
                            <span className="block text-xs text-muted-foreground">{agentOf(id).line}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {examples.length > 0 && (
                    <div className="flex w-full flex-wrap justify-center gap-2">
                      {examples.slice(0, 4).map((e) => (
                        <button key={e.text} type="button" onClick={() => { setText(e.text); box.current?.focus(); }} className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-surface-2 hover:text-foreground">
                          {e.text}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {messages.map((m) => (m.role === 'user' ? (
                <div key={m.key} className="flex justify-end">
                  <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-primary px-4 py-2 text-sm text-primary-foreground">{m.content}</p>
                </div>
              ) : (
                <AnswerView
                  key={m.key}
                  message={m}
                  canApply={canChange}
                  onOpen={(agent) => setPanel({ messageKey: m.key, agent })}
                  onApply={(items, progress) => apply(m.key, items, progress)}
                  onDismiss={() => void dismiss(m.key)}
                />
              )))}
              <div ref={bottom} />
            </div>
          </div>

          <div className="border-t border-border bg-background px-4 py-3">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <AgentPicker value={onlyAgent ?? picked} agents={setup.agents} onChange={setPicked} disabled={busy} />
                {focusProject && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                    About: {focusProject.name}
                    <button type="button" aria-label="Not about this project" className="rounded-full p-0.5 hover:bg-surface-2" onClick={() => { const next = new URLSearchParams(params); next.delete('project'); setParams(next, { replace: true }); }}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
              </div>
              {error && (
                <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
                  <span>{error}</span>
                  <OutOfCreditsHint message={error} />
                </div>
              )}
              <form
                className="flex items-end gap-2 rounded-xl border border-border bg-card p-2 focus-within:ring-2 focus-within:ring-ring"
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
                  placeholder={(onlyAgent ?? picked) === 'auto' ? 'Ask anything, or say what should be done…' : `Ask the ${agentOf((onlyAgent ?? picked) as AgentId).name} agent…`}
                  className="max-h-40 min-h-[40px] flex-1 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                />
                <Button type="submit" size="icon" className="h-9 w-9 shrink-0 rounded-full" disabled={!text.trim() || busy || !setup.ready} aria-label="Send">
                  <ArrowUp className="h-4 w-4" />
                </Button>
              </form>
              <p className="text-center text-[11px] text-muted-foreground">Agents show the plan first. Nothing changes until you say yes.</p>
            </div>
          </div>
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
}> = ({ message, canApply, onOpen, onApply, onDismiss }) => {
  const runs = message.payload.runs ?? [];
  const busy = runs.some(working);
  const items = runs.flatMap((r) => r.items);
  const leftOut = runs.some((r) => r.notes.length > 0);
  if (runs.length === 0) return <p className="whitespace-pre-wrap text-sm text-foreground">{message.content}</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5" aria-hidden />
        {onItText(runs)}
      </p>
      <div className="flex flex-wrap gap-2">
        {runs.map((r) => <AgentCard key={r.agent} run={r} onOpen={() => onOpen(r.agent)} />)}
      </div>
      {runs.map((r) => (r.reply || r.question || r.error) && (
        <div key={`say-${r.agent}`} className="flex items-start gap-2">
          <AgentAvatar agent={r.agent} size="sm" className="mt-0.5" />
          <div className="min-w-0 flex-1 space-y-1">
            {r.reply && <p className="whitespace-pre-wrap text-sm text-foreground">{r.reply}</p>}
            {r.question && <p className="text-sm font-medium text-foreground">{r.question}</p>}
            {r.error && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-destructive">{r.error}</p>
                <OutOfCreditsHint message={r.error} />
              </div>
            )}
          </div>
        </div>
      ))}
      {!busy && leftOut && <p className="text-xs text-muted-foreground">Some things were left out. Press an agent to see why.</p>}
      {!busy && items.length > 0 && (
        <PlanList
          items={items}
          results={message.payload.results ?? null}
          dismissed={message.payload.dismissed === true}
          canApply={canApply}
          onApply={onApply}
          onDismiss={onDismiss}
        />
      )}
    </div>
  );
};

export default AiPage;
