/**
 * Only the client signs an agreement: their initials at the foot of every page,
 * and their name, signature and date together on the last page. A PDF written
 * here keeps those places (PageInfo.slots); these turn them into the client's
 * fields. Used by the server when the PDF is made and by the editor's button.
 * Nothing here holds a secret or reads a request.
 */
import type { Field, FieldKind, PageInfo, Participant } from "./types.js";

const LABELS: Partial<Record<FieldKind, string>> = {
  initials: "Initials",
  full_name: "Full name",
  signature: "Signature",
  date_signed: "Date signed",
};

/** True when the PDF kept places for the client (a PDF written here, not an uploaded one). */
export const hasClientSlots = (pages: PageInfo[]): boolean => pages.some((p) => (p.slots ?? []).length > 0);

/** A required field for the client in every place the PDF kept, page by page. */
export function clientFields(pages: PageInfo[], participantId: string, makeId: () => string): Field[] {
  const out: Field[] = [];
  pages.forEach((page, index) => {
    for (const slot of page.slots ?? []) {
      out.push({
        id: makeId(),
        participantId,
        kind: slot.kind,
        label: LABELS[slot.kind] ?? slot.kind,
        page: index + 1,
        x: slot.x,
        y: slot.y,
        width: slot.width,
        height: slot.height,
        required: true,
      });
    }
  });
  return out;
}

const email = (value?: string | null): string => (value ?? "").trim().toLowerCase();

/**
 * Who the client's places belong to: the signer with the client's own email
 * address; otherwise the first signer in order who is not the sender (an old
 * "I sign first" draft lists the sender first); the first signer when the
 * sender is the only one. Copy recipients never sign.
 */
export function clientSigner(participants: Participant[], who: { clientEmail?: string | null; senderEmail?: string | null }): Participant | undefined {
  const signers = participants.filter((p) => p.role === "signer").sort((a, b) => a.order - b.order);
  const client = email(who.clientEmail);
  const byClient = client ? signers.find((p) => email(p.email) === client) : undefined;
  if (byClient) return byClient;
  const sender = email(who.senderEmail);
  return signers.find((p) => !sender || email(p.email) !== sender) ?? signers[0];
}
