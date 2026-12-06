/**
 * Why an address is on the organisation's "do not email" list (email_suppressions.reason),
 * and the sentence that says so when an email to it is held back. The list lives on the
 * Email page, Suppression tab, where an address can be taken off again.
 */
export type SuppressionReason = "unsubscribed" | "bounced" | "complaint" | "manual";

const WHY: Record<SuppressionReason, string> = {
  unsubscribed: "This person asked not to get emails from you (they unsubscribed)",
  bounced: "An earlier email to this address bounced (the address did not work)",
  complaint: "This person marked one of your emails as spam",
  manual: "This address is on your list of people not to email",
};

/** A reason the list gives, read safely: anything unknown counts as an unsubscribe. */
export const suppressionReason = (value: unknown): SuppressionReason =>
  value === "bounced" || value === "complaint" || value === "manual" ? value : "unsubscribed";

/** "…, so the invite was not emailed. If that is wrong, take the address off the list on the Email page, Suppression tab." */
export function notEmailedSentence(reason: SuppressionReason, what: string): string {
  return `${WHY[reason]}, so ${what}. If that is wrong, take the address off the list on the Email page, Suppression tab.`;
}
