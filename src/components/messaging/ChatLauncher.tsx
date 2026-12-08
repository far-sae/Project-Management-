// The "Messages" button that is on every signed-in page. Chat used to be
// reachable only from a project's Team tab or the Team page: now anybody in
// the organisation is one press away, wherever you are, and the button says
// how much is unread.
//
// Closed, it is a small round button (FloatingBubble) that the person can drag
// anywhere; open, the list lives in the chat dock (bottom right), as the first
// thing in it, so it lines up with the chats that are open. It is put there through a portal
// from the page layout, because the dock sits outside the router and the
// list leads to project pages.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, FolderKanban, MessagesSquare, Search } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { DM_RECEIVED_EVENT } from '@/hooks/useIncomingMessageAlerts';
import { useMessageAccess, useMessagesOn } from '@/hooks/useMessageAccess';
import { useProjects } from '@/hooks/useProjects';
import { chatList, threadsOf, unreadTotal, type ChatLine, type ChatPerson, type DmRow } from '@/lib/chatThreads';
import { cn } from '@/lib/utils';
import { useOrgPresence } from '@/context/OrgPresenceContext';
import { FloatingBubble } from '@/components/common/FloatingBubble';
import { presenceStatus } from '@/lib/presenceStatus';
import { fetchChatPeople, fetchMyDmRows, subscribeToMyDms } from '@/services/supabase/dmThreads';
import { useChatDock } from './ChatDock';
import { OPEN_PROJECT_CHAT_EVENT, PROJECT_CHAT_OPEN_KEY, type OpenProjectChatDetail } from './chatEvents';

const SHADOW = 'shadow-[0_-4px_16px_rgba(0,0,0,0.08)]';
const count = (n: number): string => (n > 99 ? '99+' : String(n));

const Avatar: React.FC<{ person: ChatPerson }> = ({ person }) => (
  person.photoURL ? (
    <img src={person.photoURL} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
  ) : (
    <span aria-hidden className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold uppercase text-foreground">
      {person.displayName.trim().charAt(0) || '?'}
    </span>
  )
);

/** A status dot on the avatar for people who are in the app right now (any page). */
const LiveDot: React.FC<{ userId: string }> = ({ userId }) => {
  const { peers, connected } = useOrgPresence();
  const peer = peers.get(userId);
  if (!peer) return null;
  const status = presenceStatus(peer, null, new Date(), connected);
  return (
    <span
      role="img" aria-label={status.label} title={status.label}
      className={cn('absolute -bottom-px -right-px h-2.5 w-2.5 rounded-full ring-2 ring-card', status.dot)}
    />
  );
};

/** The projects of the person; each leads to that project with its chat open. Its own component, so they are only read when asked for. */
const ProjectChats: React.FC<{ onPick: (projectId: string) => void }> = ({ onPick }) => {
  const { projects, loading } = useProjects();
  if (loading) return <p className="px-3 py-6 text-center text-sm text-muted-foreground">Loading projects…</p>;
  if (projects.length === 0) return <p className="px-3 py-6 text-center text-sm text-muted-foreground">You are not on a project yet.</p>;
  return (
    <ul aria-label="Project chats" className="min-h-0 flex-1 overflow-y-auto p-1">
      {projects.map((project) => (
        <li key={project.projectId}>
          <button
            type="button" onClick={() => onPick(project.projectId)} aria-label={`Open the chat of ${project.name}`}
            className="flex h-11 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <FolderKanban className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{project.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
};

const Launcher: React.FC = () => {
  const { user } = useAuth();
  const { organization } = useOrganization();
  const { openChat } = useChatDock();
  const navigate = useNavigate();
  const access = useMessageAccess();
  const me = user?.userId ?? '';
  const [rows, setRows] = useState<DmRow[]>([]);
  /** People who wrote and are not in the organisation's list. */
  const [others, setOthers] = useState<ChatPerson[]>([]);
  const [open, setOpen] = useState(false);
  const [part, setPart] = useState<'people' | 'projects'>('people');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    if (!me) return;
    try {
      setRows(await fetchMyDmRows(me));
    } catch {
      // The list of people still works without the conversations; nothing is shown as an error on every page.
    }
  }, [me]);

  useEffect(() => {
    if (!me) return undefined;
    void load();
    const stop = subscribeToMyDms(me, () => void load());
    const onDm = () => void load();
    window.addEventListener(DM_RECEIVED_EVENT, onDm);
    return () => {
      stop();
      window.removeEventListener(DM_RECEIVED_EVENT, onDm);
    };
  }, [me, load]);

  // What I sent myself does not come in as a signal: the list is read again when it is opened.
  useEffect(() => { if (open) void load(); }, [open, load]);

  const members = useMemo<ChatPerson[]>(
    () => (organization?.members ?? [])
      .filter((m) => (m.status ?? 'active') === 'active')
      .map((m) => ({ userId: m.userId, displayName: m.displayName?.trim() || m.email || 'Unknown', email: m.email, photoURL: m.photoURL })),
    [organization?.members],
  );
  const threads = useMemo(() => threadsOf(rows, me), [rows, me]);

  const unknown = useMemo(() => {
    const known = new Set([...members, ...others].map((p) => p.userId));
    return threads.map((t) => t.userId).filter((id) => !known.has(id)).sort().join(',');
  }, [threads, members, others]);
  useEffect(() => {
    if (!unknown) return;
    let alive = true;
    void fetchChatPeople(unknown.split(',')).then((found) => {
      if (alive && found.length > 0) setOthers((before) => [...before, ...found.filter((f) => !before.some((b) => b.userId === f.userId))]);
    });
    return () => { alive = false; };
  }, [unknown]);

  // Only the people the owner lets this person write to (Team page, "Who they can message"); an older
  // conversation with anybody else stays in the list, to read.
  const { status } = access;
  const lines = useMemo(
    () => chatList([...members, ...others], threads, me, search, (id) => status(id) === 'yes', (id) => status(id) === 'off'),
    [members, others, threads, me, search, status],
  );
  // Only what can be opened counts: a conversation with somebody who is gone is not in the list, nor in the count.
  const unread = useMemo(() => {
    const listed = new Set([...members, ...others].map((p) => p.userId));
    return unreadTotal(threads.filter((t) => listed.has(t.userId)));
  }, [members, others, threads]);

  const pick = (line: ChatLine) => {
    openChat({ userId: line.userId, displayName: line.displayName, email: line.email, photoURL: line.photoURL, organizationId: organization?.organizationId });
    setOpen(false);
    setSearch('');
  };

  const pickProject = (projectId: string) => {
    try {
      window.localStorage.setItem(PROJECT_CHAT_OPEN_KEY, '1');
    } catch {
      /* the project page then opens with its chat as it was */
    }
    window.dispatchEvent(new CustomEvent<OpenProjectChatDetail>(OPEN_PROJECT_CHAT_EVENT, { detail: { projectId } }));
    navigate(`/project/${projectId}`);
    setOpen(false);
  };

  if (!me) return null;

  if (!open) {
    return (
      <>
        {/* Keeps the open chats clear of the round button in its first place, the corner. */}
        <div aria-hidden className="h-12 w-12 shrink-0" />
        <FloatingBubble
          label={unread > 0 ? `Messages, ${unread} unread` : 'Messages'}
          icon={MessagesSquare}
          unread={unread}
          storageKey={`taskcalendar:bubble:messages:${me}`}
          onActivate={() => setOpen(true)}
          zClassName="z-[45]"
        />
      </>
    );
  }

  const tab = (value: 'people' | 'projects', label: string) => (
    <button
      type="button" onClick={() => setPart(value)} aria-pressed={part === value}
      className={cn(
        'h-9 flex-1 rounded-md text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        part === value ? 'bg-surface-2 font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {label}
    </button>
  );

  return (
    <section
      role="region" aria-label="Messages"
      className={cn(
        'pointer-events-auto flex h-[min(30rem,calc(100vh-5rem))] w-[calc(100vw-1rem)] shrink-0 flex-col overflow-hidden rounded-t-xl border border-b-0 border-border bg-card sm:w-80', SHADOW,
        'animate-in fade-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none',
      )}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border pl-3.5 pr-1.5">
        <MessagesSquare className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">Messages</h2>
        <button
          type="button" onClick={() => setOpen(false)} aria-label="Close the list of messages" title="Close"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronDown className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="flex shrink-0 gap-1 border-b border-border p-1">
        {tab('people', 'People')}
        {tab('projects', 'Project chats')}
      </div>

      {part === 'projects' ? (
        <ProjectChats onPick={pickProject} />
      ) : (
        <>
          <div className="relative shrink-0 border-b border-border p-2">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="search" aria-label="Search people" placeholder="Search people" value={search} onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          {lines.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              {search.trim() ? 'Nobody by that name.' : 'Nobody else is in your organisation yet.'}
            </p>
          ) : (
            <ul aria-label="People" className="min-h-0 flex-1 overflow-y-auto p-1">
              {lines.map((line) => {
                const waiting = line.thread?.unread ?? 0;
                return (
                  <li key={line.userId}>
                    <button
                      type="button" onClick={() => pick(line)} aria-label={`Chat with ${line.displayName}${waiting > 0 ? `, ${waiting} unread` : ''}${line.readOnly ? ' (read only)' : ''}`}
                      className="flex min-h-[3rem] w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="relative shrink-0">
                        <Avatar person={line} />
                        <LiveDot userId={line.userId} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate text-sm text-foreground', waiting > 0 ? 'font-semibold' : 'font-medium')}>{line.displayName}</span>
                        {line.readOnly && <span className="block truncate text-xs text-muted-foreground">Read only</span>}
                        {line.thread?.last && (
                          <span className={cn('block truncate text-xs', waiting > 0 ? 'text-foreground' : 'text-muted-foreground')}>{line.thread.lastFromMe ? 'You: ' : ''}{line.thread.last}</span>
                        )}
                      </span>
                      {waiting > 0 && (
                        <span aria-hidden className="min-w-[18px] shrink-0 rounded-full bg-destructive px-[5px] text-center text-xs font-semibold leading-[18px] text-destructive-foreground tabular-nums">
                          {count(waiting)}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
};

/** A project page has a chat of its own, in the same corner: two chat buttons side by side are one too many. */
export const hasOwnChat = (pathname: string): boolean => /^\/project\/[^/]+/.test(pathname);

/** Put on a page (the signed-in layout) to have the Messages button there. It shows nothing where there is no dock, nothing on a project page, and nothing for a person whose Messages the owner switched off. */
export const ChatLauncher: React.FC = () => {
  const { launcherSlot, setLauncherOn } = useChatDock();
  // The owner can switch Messages off for one person (Team page, "Pages"): then there is no button.
  const messagesOn = useMessagesOn();
  const wanted = !hasOwnChat(useLocation().pathname) && messagesOn;
  useEffect(() => {
    setLauncherOn?.(wanted);
    return () => setLauncherOn?.(false);
  }, [setLauncherOn, wanted]);
  if (!wanted || !launcherSlot) return null;
  return createPortal(<Launcher />, launcherSlot);
};

export default ChatLauncher;
