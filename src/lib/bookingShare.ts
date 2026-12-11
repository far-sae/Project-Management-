// "Email this link" on the Booking page, the parts with no screen: which
// address the emails go out from, the leads that can be picked, and the list
// of people an email goes to. Pure: values in, values out.
import { fromChoices, type CrmEmailView } from '@/lib/crmEmail';
import type { CrmCompany, CrmContact } from '@/types/crmHub';
import { isAddress, type ShareSender } from '../../api/_booking/shared/share';

// ── Who it goes out from ────────────────────────────────────────────────────

/**
 * The sender, as the window names it. Never a guess:
 *   mailbox  the workspace's CRM mailbox (CRM Settings, Email): the one chosen
 *            in From, else the default one. The server is told which one, and
 *            refuses rather than use another.
 *   app      no CRM mailbox is connected: TaskCalendar's own address, in the
 *            team's name. `replyTo` is where an answer goes; null: nowhere the
 *            team reads.
 *   none     nothing can send from here.
 *   unknown  not known yet (still being read, or it could not be read):
 *            nothing is sent while it is not known.
 */
export type ShareFrom =
  | { kind: 'mailbox'; id: string; name: string; address: string }
  | { kind: 'app'; name: string; address: string; replyTo: string | null }
  | { kind: 'none' }
  | { kind: 'unknown' };

export function shareFrom(sender: ShareSender | null, view: CrmEmailView | null, chosen = ''): ShareFrom {
  if (!sender) return { kind: 'unknown' };
  const choices = fromChoices(view);
  const mailbox = choices.find((m) => m.id === chosen) ?? choices[0];
  if (mailbox) return { kind: 'mailbox', id: mailbox.id, name: sender.name, address: mailbox.email };
  // The server can use a workspace's own mailbox, and which ones there are is not known yet.
  if (sender.mailboxes && !view) return { kind: 'unknown' };
  return sender.app ? { kind: 'app', ...sender.app } : { kind: 'none' };
}

/** "Harbour Dental <sam@harbourdental.example>": the sender as a mail program shows it. */
export const fromWords = (from: Extract<ShareFrom, { kind: 'mailbox' | 'app' }>): string => (from.name ? `${from.name} <${from.address}>` : from.address);

/** True when an email can go out and the window can say from which address. */
export const canSendFrom = (from: ShareFrom): from is Extract<ShareFrom, { kind: 'mailbox' | 'app' }> => from.kind === 'mailbox' || from.kind === 'app';

// ── Who it goes to ──────────────────────────────────────────────────────────

/** A lead that can be picked: one with an email address. */
export interface ShareLead {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  company: string;
}

/** The leads of the workspace that have an address, by name. */
export function leadsFrom(contacts: CrmContact[], companies: Pick<CrmCompany, 'id' | 'name'>[] = []): ShareLead[] {
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  return contacts.flatMap((c) => {
    const email = (c.email ?? '').trim().toLowerCase();
    if (!isAddress(email)) return [];
    const firstName = (c.firstName ?? '').trim();
    const lastName = (c.lastName ?? '').trim();
    return [{ id: c.id, firstName, lastName, name: [firstName, lastName].filter(Boolean).join(' ') || email, email, company: (c.companyId && companyName.get(c.companyId)) || '' }];
  });
}

/** The leads that match what was typed, by name, company or address; the first `most` of them. */
export function searchLeads(leads: ShareLead[], term: string, most = 30): ShareLead[] {
  const words = term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length === 0 ? leads : leads.filter((l) => {
    const hay = `${l.name} ${l.company} ${l.email}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  return found.slice(0, most);
}

/** One person an email goes to: a picked lead, or an address typed by hand. */
export interface SharePerson {
  email: string;
  /** The lead, when they were picked or the typed address is one of the leads that were read. */
  lead: ShareLead | null;
}

/**
 * Everybody chosen, each once: the picked leads, then the typed addresses. A
 * typed address that is a lead's address is that lead.
 */
export function sharePeople(picked: ShareLead[], typed: string[], leads: ShareLead[] = []): SharePerson[] {
  const byEmail = new Map(leads.map((l) => [l.email, l]));
  const out = new Map<string, SharePerson>();
  for (const lead of picked) if (!out.has(lead.email)) out.set(lead.email, { email: lead.email, lead });
  for (const email of typed) if (!out.has(email)) out.set(email, { email, lead: byEmail.get(email) ?? null });
  return [...out.values()];
}

/** "12 people" / "1 person". */
export const peopleWords = (n: number): string => `${n} ${n === 1 ? 'person' : 'people'}`;
