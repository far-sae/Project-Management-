/**
 * The labels of replies, for the page (migration 276).
 *
 * Reading goes straight to the database: a person reads the labels of the
 * replies and leads they can see, and nothing else. Changing goes through the
 * automation server, which checks who is asking, charges the AI's label to the
 * team and puts an address on the do-not-email list when a reply asks to stop.
 */
import { automationClient } from '@/services/automation/client';
import { supabase } from '@/services/supabase/config';
import {
  isReplyLabel, type ReplyLabel, type ReplyLabelSettings, type ReplyLabelView, type ReplySource,
} from '../../api/_automation/shared/replyLabels';

export type { ReplyLabel, ReplyLabelSettings, ReplyLabelView, ReplySource };

type Row = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const orNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

const COLUMNS = 'source, event_id, crm_reply_id, contact_id, label, set_by, quote, reply_at, suppressed_at, labelled_at';
/** How many replies one read asks about: a longer list of ids does not fit in an address. */
const CHUNK = 80;

function viewOf(r: Row): ReplyLabelView | null {
  if (!isReplyLabel(r.label)) return null;
  const source: ReplySource = r.source === 'crm' ? 'crm' : 'campaign';
  const replyId = text(source === 'crm' ? r.crm_reply_id : r.event_id);
  if (!replyId) return null;
  return {
    source, replyId, label: r.label, setBy: r.set_by === 'person' ? 'person' : 'ai', quote: orNull(r.quote),
    suppressedAt: orNull(r.suppressed_at), labelledAt: text(r.labelled_at), replyAt: orNull(r.reply_at), contactId: orNull(r.contact_id),
  };
}

/**
 * The labels of these replies, by reply id. Never throws: a database without
 * the labels yet, or a read that failed, is "no labels", and the list of
 * replies is shown as it always was.
 */
export async function listReplyLabels(source: ReplySource, replyIds: string[]): Promise<Map<string, ReplyLabelView>> {
  const out = new Map<string, ReplyLabelView>();
  const column = source === 'crm' ? 'crm_reply_id' : 'event_id';
  try {
    for (let i = 0; i < replyIds.length; i += CHUNK) {
      const found = await supabase.from('email_reply_labels').select(COLUMNS).in(column, replyIds.slice(i, i + CHUNK));
      if (found.error) return out;
      for (const row of (found.data ?? []) as Row[]) {
        const view = viewOf(row);
        if (view) out.set(view.replyId, view);
      }
    }
  } catch {
    /* no labels */
  }
  return out;
}

/** Why a lead is hot: the words of their reply that show the interest, and when the reply came. */
export interface HotReason {
  quote: string;
  at: Date;
  source: ReplySource;
  replyId: string;
}

/** The newest "Interested" reply of a lead that has its words. Null when there is none, or it cannot be read. */
export async function hotReasonOfLead(contactId: string): Promise<HotReason | null> {
  try {
    const found = await supabase
      .from('email_reply_labels')
      .select(COLUMNS)
      .eq('contact_id', contactId)
      .eq('label', 'interested')
      .not('quote', 'is', null)
      .order('labelled_at', { ascending: false })
      .limit(1);
    if (found.error) return null;
    const view = ((found.data ?? []) as Row[]).map(viewOf).find((v) => v && v.quote);
    if (!view || !view.quote) return null;
    const at = new Date(view.replyAt || view.labelledAt);
    return { quote: view.quote, at: Number.isNaN(at.getTime()) ? new Date() : at, source: view.source, replyId: view.replyId };
  } catch {
    return null;
  }
}

/** The Label button: the AI reads this one reply. Costs short AI work, once for a reply. */
export const labelReplyWithAi = (workspaceId: string | null, source: ReplySource, replyId: string): Promise<ReplyLabelView> =>
  automationClient(workspaceId).call<ReplyLabelView>('reply-labels/label', { source, replyId });

/** A label chosen by hand. It costs nothing and it wins over the AI's. */
export const setReplyLabel = (workspaceId: string | null, source: ReplySource, replyId: string, label: ReplyLabel): Promise<ReplyLabelView> =>
  automationClient(workspaceId).call<ReplyLabelView>('reply-labels/set', { source, replyId, label });

/** The workspace's switch "Label replies with AI". */
export const getReplyLabelSettings = (workspaceId: string | null): Promise<ReplyLabelSettings> =>
  automationClient(workspaceId).call<ReplyLabelSettings>('reply-labels/settings');

export const saveReplyLabelSettings = (workspaceId: string | null, enabled: boolean): Promise<ReplyLabelSettings> =>
  automationClient(workspaceId).call<ReplyLabelSettings>('reply-labels/settings', { enabled });
