import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A ticket for the check of one AI draft.
 *
 * The check is a second AI call that the team does not pay for: it is part of
 * what writing the draft cost. So it must run only for a draft the AI really
 * wrote, for the person it wrote it for. The server that writes a draft makes
 * a ticket for exactly those words; the check runs only with a ticket that
 * fits them. Without this the check would be a free AI call for anybody.
 *
 * A ticket holds nothing secret: the time it ends, and a signature over the
 * workspace, the person and the words. It is good for half an hour.
 */

export const TICKET_MINUTES = 30;

type Draft = { workspaceId: string; userId: string; text: string };

/** Line breaks and runs of spaces do not count: the page may show the same words a little differently. */
const flat = (text: string): string => text.replace(/\s+/g, " ").trim();

function signature(secret: string, draft: Draft, ends: number): Buffer {
  // The key is made from the server's secret for this one use, so the secret itself signs nothing.
  const key = createHmac("sha256", secret).update("taskcalendar draft check ticket v1").digest();
  return createHmac("sha256", key).update(JSON.stringify([draft.workspaceId, draft.userId, ends, flat(draft.text)])).digest();
}

/** Null when the server has no secret to sign with: the check then does not run. */
export function makeTicket(secret: string | undefined, draft: Draft, now: Date): string | null {
  if (!secret || !flat(draft.text)) return null;
  const ends = now.getTime() + TICKET_MINUTES * 60_000;
  return `${ends.toString(36)}.${signature(secret, draft, ends).toString("hex")}`;
}

/** True when the ticket was made for these words, this person and this workspace, and has not ended. */
export function ticketFits(secret: string | undefined, ticket: unknown, draft: Draft, now: Date): boolean {
  if (!secret || typeof ticket !== "string" || ticket.length > 200) return false;
  const [endsText, hex, ...rest] = ticket.split(".");
  if (rest.length > 0 || !endsText || !hex || !/^[0-9a-f]{64}$/.test(hex)) return false;
  const ends = parseInt(endsText, 36);
  if (!Number.isFinite(ends) || ends < now.getTime() || ends > now.getTime() + TICKET_MINUTES * 60_000) return false;
  return timingSafeEqual(Buffer.from(hex, "hex"), signature(secret, draft, ends));
}
