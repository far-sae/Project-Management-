/**
 * AI drafts, for the page (migration 280): the check for unsupported claims,
 * version B of an A/B test, the translation of a reply, and the lead's
 * language.
 *
 * Everything the AI does goes through the automation server, which checks who
 * is asking and charges the team. The lead's language is the lead's own
 * field: it is written straight to the CRM, where the CRM's rules decide who
 * may change a lead.
 */
import { automationClient } from '@/services/automation/client';
import { supabase } from '@/services/supabase/config';
import {
  isLanguageCode,
  type DraftCheckSettings, type DraftCheckView, type FlaggedClaim, type LanguageCode, type ReplyTranslationView, type VersionBDraft,
} from '../../api/_automation/shared/drafts';
import type { ReplySource } from '../../api/_automation/shared/replyLabels';

export type { DraftCheckSettings, DraftCheckView, FlaggedClaim, LanguageCode, ReplyTranslationView, VersionBDraft };

/** The workspace's switch "Check AI drafts for unsupported claims", and what it wrote about its offer. */
export const getDraftCheckSettings = (workspaceId: string | null): Promise<DraftCheckSettings> =>
  automationClient(workspaceId).call<DraftCheckSettings>('draft-check/settings');

export const saveDraftCheckSettings = (workspaceId: string | null, change: { enabled?: boolean; offer?: string }): Promise<DraftCheckSettings> =>
  automationClient(workspaceId).call<DraftCheckSettings>('draft-check/settings', change);

/** The AI writes version B from the person's own version A. Costs short AI work. Nothing is saved. */
export const writeVersionB = (workspaceId: string | null, a: { subject: string; bodyHtml: string }): Promise<VersionBDraft> =>
  automationClient(workspaceId).call<VersionBDraft>('draft-check/version-b', a);

/** Reads one AI draft against what the business offers. Part of what writing the draft cost: it needs that draft's ticket. */
export const checkDraft = (workspaceId: string | null, draft: { subject: string; body: string; ticket: string }): Promise<DraftCheckView> =>
  automationClient(workspaceId).call<DraftCheckView>('draft-check/check', draft);

/** The reply in the reader's language. Costs short AI work, once for a reply; the original is never changed. */
export const translateReply = (workspaceId: string | null, source: ReplySource, replyId: string): Promise<ReplyTranslationView> =>
  automationClient(workspaceId).call<ReplyTranslationView>('reply-translations/translate', { source, replyId });

/**
 * The language of a lead: the code, null when none is set ("Same as mine"),
 * and undefined when the database does not keep it yet (migration 280 not
 * run) or it cannot be read. The field is then not shown.
 */
export async function getLeadLanguage(contactId: string): Promise<LanguageCode | null | undefined> {
  try {
    const found = await supabase.from('crm_contacts').select('language').eq('id', contactId).maybeSingle();
    if (found.error || !found.data) return undefined;
    const code = (found.data as { language?: unknown }).language;
    return isLanguageCode(code) ? code : null;
  } catch {
    return undefined;
  }
}

/** Sets (or, with null, clears) the language of a lead. Throws when it could not be saved. */
export async function setLeadLanguage(contactId: string, language: LanguageCode | null): Promise<void> {
  const { error } = await supabase.from('crm_contacts').update({ language }).eq('id', contactId);
  if (error) throw error;
}

/** Plain paragraphs as the email editor keeps them: each one a <p>, with nothing in it that could be read as a tag. */
export function textToHtml(text: string): string {
  const safe = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${safe(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}
