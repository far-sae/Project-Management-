// The AI page's own storage and server call. Chats and their messages are
// kept in ai_chats / ai_chat_messages (migration 253), private to the person:
// the database lets nobody else read them. A chat belongs to the workspace it
// was started in (migration 270), so the list follows the workspace switcher;
// where that column is not there yet, chats are listed and made as before.
// One agent's turn goes to the
// server (POST /api/automation/ai/turn), which answers and changes nothing.
import { supabase } from '@/services/supabase/config';
import { automationClient } from '@/services/automation/client';
import type { AiTurnReply, AiTurnRequest } from '../../api/_automation/shared/aiChat';

export type AiChat = { id: string; title: string; updatedAt: Date };
export type AiMessage = { id: string; role: 'user' | 'assistant'; content: string; payload: Record<string, unknown>; createdAt: Date };

/** Longest title a chat may have. */
export const CHAT_TITLE_MAX = 200;
export const NEW_CHAT_TITLE = 'New chat';

type Row = Record<string, unknown>;

/** The chats cannot be kept (the tables are not there yet): the page still works, nothing is saved. */
export class ChatsUnavailable extends Error {
  constructor() {
    super('Chats cannot be saved just now.');
    this.name = 'ChatsUnavailable';
  }
}

const missing = (e: { code?: string; message?: string } | null): boolean =>
  Boolean(e) && (e!.code === '42P01' || e!.code === 'PGRST205' || /could not find the table|does not exist/i.test(e!.message ?? ''));

/** Chats have no workspace yet: the database is older than migration 270. */
const noWorkspaceColumn = (e: { code?: string; message?: string } | null): boolean =>
  Boolean(e) && (e!.code === '42703' || e!.code === 'PGRST204' || /workspace_id/i.test(e!.message ?? ''));

function must<T>(r: { data: T | null; error: { code?: string; message?: string } | null }): T {
  if (r.error) throw missing(r.error) ? new ChatsUnavailable() : r.error;
  return r.data as T;
}

/** A title from the first message: its first words, on one line. */
export function titleFrom(message: string): string {
  const line = message.replace(/\s+/g, ' ').trim();
  if (!line) return NEW_CHAT_TITLE;
  return line.length <= 60 ? line : `${line.slice(0, 57).replace(/\s+\S*$/, '')}…`;
}

const chatOf = (r: Row): AiChat => ({ id: String(r.id), title: String(r.title ?? NEW_CHAT_TITLE), updatedAt: new Date(String(r.updated_at)) });
const messageOf = (r: Row): AiMessage => ({
  id: String(r.id),
  role: r.role === 'assistant' ? 'assistant' : 'user',
  content: String(r.content ?? ''),
  payload: r.payload && typeof r.payload === 'object' ? (r.payload as Record<string, unknown>) : {},
  createdAt: new Date(String(r.created_at)),
});

/**
 * The person's chats in this team, the newest first. With a workspace: the
 * chats of that workspace, and the old ones that belong to none. Without one
 * (All workspaces): every chat.
 */
export async function listChats(organizationId: string, workspaceId: string | null = null): Promise<AiChat[]> {
  const read = (inWorkspace: string | null) => {
    const all = supabase.from('ai_chats').select('id, title, updated_at').eq('organization_id', organizationId);
    const some = inWorkspace ? all.or(`workspace_id.eq.${inWorkspace},workspace_id.is.null`) : all;
    return some.order('updated_at', { ascending: false }).limit(200);
  };
  let answer = await read(workspaceId);
  if (workspaceId && noWorkspaceColumn(answer.error)) answer = await read(null);
  return ((must(answer) as Row[] | null) ?? []).map(chatOf);
}

/** A new chat, in the workspace the person is in. */
export async function createChat(organizationId: string, title: string, workspaceId: string | null = null): Promise<AiChat> {
  const row = { organization_id: organizationId, title: titleFrom(title).slice(0, CHAT_TITLE_MAX) };
  const make = (values: Record<string, unknown>) => supabase.from('ai_chats').insert(values).select('id, title, updated_at').single();
  let answer = await make(workspaceId ? { ...row, workspace_id: workspaceId } : row);
  if (workspaceId && noWorkspaceColumn(answer.error)) answer = await make(row);
  return chatOf(must(answer) as Row);
}

export async function renameChat(id: string, title: string): Promise<void> {
  const clean = title.replace(/\s+/g, ' ').trim().slice(0, CHAT_TITLE_MAX) || NEW_CHAT_TITLE;
  must(await supabase.from('ai_chats').update({ title: clean, updated_at: new Date().toISOString() }).eq('id', id));
}

export async function deleteChat(id: string): Promise<void> {
  must(await supabase.from('ai_chats').delete().eq('id', id));
}

export async function listMessages(chatId: string): Promise<AiMessage[]> {
  const rows = must(await supabase.from('ai_chat_messages').select('id, role, content, payload, created_at').eq('chat_id', chatId).order('created_at', { ascending: true }).limit(500)) as Row[] | null;
  return (rows ?? []).map(messageOf);
}

export async function addMessage(chatId: string, role: 'user' | 'assistant', content: string, payload: Record<string, unknown> = {}): Promise<AiMessage> {
  const row = must(await supabase.from('ai_chat_messages').insert({ chat_id: chatId, role, content: content.slice(0, 30_000), payload }).select('id, role, content, payload, created_at').single()) as Row;
  return messageOf(row);
}

export async function updateMessage(id: string, content: string, payload: Record<string, unknown>): Promise<void> {
  must(await supabase.from('ai_chat_messages').update({ content: content.slice(0, 30_000), payload, updated_at: new Date().toISOString() }).eq('id', id));
}

// One message's writes of a reel wait for each other, so two of them never lose one another's change.
const mediaWrites = new Map<string, Promise<void>>();

/**
 * Keeps how one reel or picture of an answer is doing (its job, then its
 * file) with the saved message, under `payload.media[key]`. The message is
 * read first, so whatever else it holds stays as it is. It works from any
 * page: a reel started on the AI page is still kept when it gets its job after
 * the person went elsewhere.
 */
export function keepMessageMedia(id: string, key: string, work: Record<string, unknown>): Promise<void> {
  const write = async () => {
    const row = must(await supabase.from('ai_chat_messages').select('payload').eq('id', id).maybeSingle()) as Row | null;
    if (!row) return;
    const payload = row.payload && typeof row.payload === 'object' ? (row.payload as Record<string, unknown>) : {};
    const media = payload.media && typeof payload.media === 'object' ? (payload.media as Record<string, unknown>) : {};
    must(await supabase.from('ai_chat_messages').update({ payload: { ...payload, media: { ...media, [key]: work } }, updated_at: new Date().toISOString() }).eq('id', id));
  };
  const next = (mediaWrites.get(id) ?? Promise.resolve()).catch(() => undefined).then(write);
  mediaWrites.set(id, next);
  // The last write of a message takes its place in the line away again.
  void next.catch(() => undefined).then(() => { if (mediaWrites.get(id) === next) mediaWrites.delete(id); });
  return next;
}

/** One agent's turn on the server. */
export function askAgent(req: AiTurnRequest): Promise<AiTurnReply> {
  return automationClient(req.workspaceId).call<AiTurnReply>('ai/turn', req);
}
