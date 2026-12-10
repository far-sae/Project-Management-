// Reading for the "Messages" button that is on every page: the signed-in
// person's latest 1:1 messages (to make the list of conversations and the
// unread count), the names of people who are not in the organisation's list,
// and a signal when something changes. The list itself is src/lib/chatThreads.ts.
import { supabase } from '@/services/supabase/config';
import type { ChatPerson, DmRow } from '@/lib/chatThreads';
import { liveChannel } from './liveChannel';

type Row = Record<string, unknown>;

/** How many of the newest messages are read to make the list. Older ones are cleared after 30 days anyway. */
export const DM_LIST_LIMIT = 400;

/** The newest messages to or from `me`. Row level security lets a person read only their own. */
export async function fetchMyDmRows(me: string, limit = DM_LIST_LIMIT): Promise<DmRow[]> {
  if (!me) return [];
  const { data, error } = await supabase
    .from('direct_messages')
    .select('sender_id, recipient_id, body, created_at, read_at, attachments')
    .or(`sender_id.eq.${me},recipient_id.eq.${me}`)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as Row[]).map((row) => ({
    senderId: String(row.sender_id ?? ''), recipientId: String(row.recipient_id ?? ''), body: String(row.body ?? ''),
    createdAt: String(row.created_at ?? ''), readAt: row.read_at ? String(row.read_at) : null,
    attachments: Array.isArray(row.attachments) ? row.attachments.length : 0,
  }));
}

/** Names of people by id, for somebody who wrote and is not in the organisation's list. */
export async function fetchChatPeople(userIds: string[]): Promise<ChatPerson[]> {
  if (userIds.length === 0) return [];
  const { data, error } = await supabase.from('user_profiles').select('id, display_name, email').in('id', userIds);
  if (error) return [];
  return ((data ?? []) as Row[]).map((row) => {
    const email = row.email ? String(row.email) : undefined;
    return { userId: String(row.id), displayName: String(row.display_name ?? '').trim() || email || 'Unknown', email };
  });
}

/** Calls `onChange` when a message to `me` arrives or is marked read. Returns the function that stops it. */
export function subscribeToMyDms(me: string, onChange: () => void): () => void {
  if (!me) return () => undefined;
  const channel = liveChannel(`dm-list-${me}-${Math.random().toString(36).slice(2, 9)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages', filter: `recipient_id=eq.${me}` }, () => onChange())
    .subscribe();
  return () => { void supabase.removeChannel(channel); };
}
