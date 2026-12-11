// {{booking_link}} in a campaign or a sequence: the booking link of the person
// sending it (their own page in the workspace). It is put into each
// recipient's fill-in words when the audience is chosen, the same way a first
// name is. Somebody with no booking page (or a page that is off) has no link:
// the word is then not offered, and where a template still has it, it becomes
// nothing (substitutePlaceholders renders a missing word as nothing).

export const BOOKING_LINK_FIELD = 'booking_link';

/** The same people, each with the sender's booking link among their fill-in words. Unchanged when there is no link. */
export function withBookingLink<T extends { mergeData: Record<string, unknown> }>(recipients: T[], link: string | null | undefined): T[] {
  if (!link) return recipients;
  return recipients.map((r) => ({ ...r, mergeData: { ...r.mergeData, [BOOKING_LINK_FIELD]: link } }));
}

/** The fill-in words offered in an editor, with the booking link last when the sender has one. */
export const withBookingField = (fields: string[], link: string | null | undefined): string[] =>
  link && !fields.includes(BOOKING_LINK_FIELD) ? [...fields, BOOKING_LINK_FIELD] : fields;
