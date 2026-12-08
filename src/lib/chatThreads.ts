// The list behind the "Messages" button that is on every page: one line for
// each person, the people somebody has written with first, and how much of it
// is unread. Pure: the messages are read elsewhere (services/supabase/dmThreads).

/** One 1:1 message, as much of it as the list needs. Times are ISO strings. */
export interface DmRow {
  senderId: string;
  recipientId: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  /** How many files came with it. */
  attachments: number;
}

/** The conversation with one other person. */
export interface DmThread {
  userId: string;
  /** What was said last, on one line. */
  last: string;
  lastAt: string;
  lastFromMe: boolean;
  /** Messages sent to me that I have not read. */
  unread: number;
}

/** What a line shows of a message: its words on one line, or what was attached when it has no words. */
export function preview(body: string, attachments: number): string {
  const words = body.replace(/\s+/g, ' ').trim();
  if (words) return words;
  if (attachments > 0) return `${attachments} ${attachments === 1 ? 'file' : 'files'}`;
  return '';
}

/** The conversations of `me`, newest first. A message that is not to or from `me` is left out. */
export function threadsOf(rows: DmRow[], me: string): DmThread[] {
  const byOther = new Map<string, DmThread>();
  for (const row of rows) {
    const fromMe = row.senderId === me;
    if (!fromMe && row.recipientId !== me) continue;
    const other = fromMe ? row.recipientId : row.senderId;
    if (!other || other === me) continue;
    let thread = byOther.get(other);
    if (!thread) {
      thread = { userId: other, last: '', lastAt: '', lastFromMe: false, unread: 0 };
      byOther.set(other, thread);
    }
    if (row.createdAt > thread.lastAt) {
      thread.last = preview(row.body, row.attachments);
      thread.lastAt = row.createdAt;
      thread.lastFromMe = fromMe;
    }
    if (!fromMe && !row.readAt) thread.unread += 1;
  }
  return [...byOther.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0));
}

export const unreadTotal = (threads: DmThread[]): number => threads.reduce((sum, t) => sum + t.unread, 0);

export interface ChatPerson {
  userId: string;
  displayName: string;
  email?: string;
  photoURL?: string;
}

export type ChatLine = ChatPerson & {
  thread?: DmThread;
  /** The person may read this conversation but not write in it any more (Team page, "Who they can message"). */
  readOnly?: boolean;
};

/**
 * Who can be written to, in the order the list shows them: the people `me`
 * has written with (newest first), then everybody else by name. `search`
 * narrows it by name or email.
 */
export function chatList(
  people: ChatPerson[], threads: DmThread[], me: string, search: string,
  /** Whom `me` may write to. Somebody else is listed only when there is a conversation with them, to read. */
  mayWrite?: (userId: string) => boolean,
  /** People left out altogether (their Messages is off). */
  hidden?: (userId: string) => boolean,
): ChatLine[] {
  const known = new Map<string, ChatPerson>();
  for (const person of people) {
    if (person.userId && person.userId !== me && !known.has(person.userId) && !hidden?.(person.userId)) known.set(person.userId, person);
  }

  const lines: ChatLine[] = [];
  for (const thread of threads) {
    if (thread.userId === me) continue;
    // Somebody who is gone (removed from the team, or no longer found) is not listed as "Unknown": the conversation is left out.
    const person = known.get(thread.userId);
    if (!person) continue;
    lines.push(mayWrite && !mayWrite(thread.userId) ? { ...person, thread, readOnly: true } : { ...person, thread });
    known.delete(thread.userId);
  }
  const rest = [...known.values()].filter((p) => !mayWrite || mayWrite(p.userId)).sort((a, b) => a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base' }));
  lines.push(...rest);

  const wanted = search.trim().toLowerCase();
  if (!wanted) return lines;
  return lines.filter((line) => line.displayName.toLowerCase().includes(wanted) || (line.email ?? '').toLowerCase().includes(wanted));
}
