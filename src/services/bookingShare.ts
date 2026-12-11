// "Email this link" on the Booking page, as the app asks the server for it
// (the automation server: an email to a lead is its own; the rules are in
// api/_booking/shareEmail.ts). Nothing here sends by itself: `sendBookingLink`
// is called only from the window's last step, "Yes, send".
import { automationClient } from '@/services/automation/client';
import type { Recipient } from '@/services/supabase/email';
import { campaignBody, type ShareCheck, type ShareResult, type ShareSender } from '../../api/_booking/shared/share';

export type { ShareCheck, ShareResult, ShareSender };

/** Who sends, the person's own link, and what they may do. Null when it cannot be asked: the Share box then only copies. */
export async function bookingShareSender(workspaceId: string): Promise<ShareSender | null> {
  try {
    return await automationClient(workspaceId).call<ShareSender>('booking-link/sender');
  } catch {
    return null;
  }
}

/** Who of these addresses would be left out (they asked not to be emailed, or an email bounced), and when an email to a lead goes. Sends nothing. */
export const checkBookingLink = (workspaceId: string, emails: string[]): Promise<ShareCheck> =>
  automationClient(workspaceId).call<ShareCheck>('booking-link/check', { emails });

export interface BookingLinkEmail {
  subject: string;
  body: string;
  /** Leads of the workspace: the server reads their addresses itself. */
  leadIds: string[];
  /** Addresses typed by hand. */
  emails: string[];
  /** The CRM mailbox shown in From; left out: the app's own sender, when no CRM mailbox is connected. */
  fromMailbox?: string;
}

/** Sends it: one email of their own to each person. */
export const sendBookingLink = (workspaceId: string, email: BookingLinkEmail): Promise<ShareResult> =>
  automationClient(workspaceId).call<ShareResult>('booking-link/send', email);

/**
 * The same email handed to the Email page as the start of a campaign: its
 * words and the people, for the usual review there. Nothing is made or sent
 * by handing it over. It travels in the page's own memory (the router's
 * state), never in an address.
 */
export interface CampaignHandOver {
  name: string;
  subject: string;
  bodyHtml: string;
  recipients: Recipient[];
}

/** The key the hand-over has in the router's state. */
export const CAMPAIGN_HAND_OVER = 'campaignHandOver';

/** What is said for somebody whose first name is not known, where a campaign fills the word in ("Hi there,"). */
export const NO_NAME_WORD = 'there';

export function campaignHandOver(
  email: { subject: string; body: string },
  people: Array<{ email: string; firstName?: string | null; lastName?: string | null; contactId?: string }>,
): CampaignHandOver {
  return {
    name: email.subject.trim(),
    subject: email.subject.trim(),
    bodyHtml: campaignBody(email.body),
    recipients: people.map((p) => {
      const first = (p.firstName ?? '').trim();
      const full = [first, (p.lastName ?? '').trim()].filter(Boolean).join(' ');
      return {
        email: p.email,
        ...(full ? { name: full } : {}),
        ...(p.contactId ? { contactId: p.contactId } : {}),
        // {{booking_link}} is put in by the Email page itself, for the person who approves the campaign there.
        mergeData: { first_name: first || NO_NAME_WORD, full_name: full, email: p.email },
      };
    }),
  };
}

/** The hand-over in a router state, or null: every field is checked, because the state is whatever the page before left there. */
export function readCampaignHandOver(state: unknown): CampaignHandOver | null {
  const raw = state && typeof state === 'object' ? (state as Record<string, unknown>)[CAMPAIGN_HAND_OVER] : null;
  if (!raw || typeof raw !== 'object') return null;
  const h = raw as Partial<CampaignHandOver>;
  if (typeof h.subject !== 'string' || typeof h.bodyHtml !== 'string' || !Array.isArray(h.recipients)) return null;
  const recipients = h.recipients.filter((r): r is Recipient => !!r && typeof r === 'object' && typeof (r as Recipient).email === 'string' && typeof (r as Recipient).mergeData === 'object');
  return recipients.length > 0 ? { name: typeof h.name === 'string' ? h.name : h.subject, subject: h.subject, bodyHtml: h.bodyHtml, recipients } : null;
}
