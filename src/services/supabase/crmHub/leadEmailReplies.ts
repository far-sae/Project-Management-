import { supabase } from '../config';
import type { ReplyRow } from '@/lib/email/replies';

/**
 * The CRM inbox: answers to the emails written on a lead's page
 * (crm_email_replies, migration 236). The Email area's replies to campaigns
 * and sequences are not read here; they stay in Email (emailReplies.ts).
 */

/** Answers looked at for the list: the newest ones. */
export const LEAD_REPLIES_LIMIT = 200;

type Row = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * True when the database does not have the tables for these answers yet
 * (migration 236 not run). The inbox is then simply empty: nothing to show
 * and nothing to complain about.
 */
export const isLeadRepliesMissing = (error: unknown): boolean => {
  const e = error as { code?: string; message?: string } | null;
  const msg = e?.message ?? '';
  if (e?.code === '42P01' || e?.code === 'PGRST205') return true;
  return /crm_email_replies|crm_lead_emails/.test(msg) && /does not exist|could not find|schema cache/i.test(msg);
};

/** The answers of a workspace (of every workspace when none is chosen), newest first, as rows of the replies list. */
export async function listLeadEmailReplies(orgId: string, workspaceId: string | null): Promise<ReplyRow[]> {
  let query = supabase
    .from('crm_email_replies')
    .select('id, lead_email_id, contact_id, account_id, address, received_at, created_at')
    .eq('organization_id', orgId);
  if (workspaceId) query = query.eq('workspace_id', workspaceId);
  const found = await query.order('created_at', { ascending: false }).limit(LEAD_REPLIES_LIMIT);
  if (found.error) {
    if (isLeadRepliesMissing(found.error)) return [];
    throw found.error;
  }
  const replies = (found.data ?? []) as Row[];
  if (replies.length === 0) return [];

  const emailIds = [...new Set(replies.map((r) => text(r.lead_email_id)).filter(Boolean))];
  const leadIds = [...new Set(replies.map((r) => text(r.contact_id)).filter(Boolean))];
  const [emails, leads, boxes] = await Promise.all([
    supabase.from('crm_lead_emails').select('id, subject').in('id', emailIds),
    supabase.from('crm_contacts').select('id, first_name, last_name').in('id', leadIds),
    supabase.from('email_accounts').select('id, label, from_email').eq('organization_id', orgId),
  ]);
  // The subject, the name and the mailbox are niceties: a list without them is better than no list.
  const subjectOf = new Map((emails.error ? [] : ((emails.data ?? []) as Row[])).map((r) => [text(r.id), text(r.subject)]));
  const nameOf = new Map(
    (leads.error ? [] : ((leads.data ?? []) as Row[])).map((r) => [text(r.id), [text(r.first_name), text(r.last_name)].join(' ').trim()]),
  );
  const mailboxOf = new Map(
    (boxes.error ? [] : ((boxes.data ?? []) as Row[])).map((r) => [text(r.id), `${text(r.label)} (${text(r.from_email)})`]),
  );

  return replies.map((r) => {
    const contactId = text(r.contact_id) || null;
    const address = text(r.address);
    return {
      id: text(r.id),
      messageId: text(r.lead_email_id),
      who: (contactId && nameOf.get(contactId)) || address,
      address,
      automatic: false,
      answered: 'your email',
      subject: subjectOf.get(text(r.lead_email_id)) ?? '',
      mailbox: mailboxOf.get(text(r.account_id)) ?? null,
      contactId,
      at: new Date(text(r.received_at) || text(r.created_at)),
    };
  });
}

/** One answer in full, with the lead email it answered (null when that email can no longer be read). */
export interface LeadEmailReply {
  reply: { subject: string; body: string };
  sent: { to: string; subject: string; body: string; sentAt: Date } | null;
}

export async function loadLeadEmailReply(replyId: string, leadEmailId: string): Promise<LeadEmailReply> {
  const [reply, sent] = await Promise.all([
    supabase.from('crm_email_replies').select('subject, body_text').eq('id', replyId).maybeSingle(),
    supabase.from('crm_lead_emails').select('to_email, subject, body_text, sent_at').eq('id', leadEmailId).maybeSingle(),
  ]);
  if (reply.error) throw reply.error;
  const r = (reply.data ?? {}) as Row;
  const s = sent.error ? null : ((sent.data as Row | null) ?? null);
  return {
    reply: { subject: text(r.subject), body: text(r.body_text) },
    sent: s ? { to: text(s.to_email), subject: text(s.subject), body: text(s.body_text), sentAt: new Date(text(s.sent_at)) } : null,
  };
}
