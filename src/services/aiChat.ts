// The AI page's own storage and server call. Chats and their messages are
// kept in ai_chats / ai_chat_messages (migration 253), private to the person:
// the database lets nobody else read them. One agent's turn goes to the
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

/** The person's chats in this team, the newest first. */
export async function listChats(organizationId: string): Promise<AiChat[]> {
  const rows = must(await supabase.from('ai_chats').select('id, title, updated_at').eq('organization_id', organizationId).order('updated_at', { ascending: false }).limit(200)) as Row[] | null;
  return (rows ?? []).map(chatOf);
}

export async function createChat(organizationId: string, title: string): Promise<AiChat> {
  const row = must(await supabase.from('ai_chats').insert({ organization_id: organizationId, title: titleFrom(title).slice(0, CHAT_TITLE_MAX) }).select('id, title, updated_at').single()) as Row;
  return chatOf(row);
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

/** One agent's turn on the server. */
export function askAgent(req: AiTurnRequest): Promise<AiTurnReply> {
  return automationClient(req.workspaceId).call<AiTurnReply>('ai/turn', req);
}
