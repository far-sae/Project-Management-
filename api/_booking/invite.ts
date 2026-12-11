import { createHmac, randomUUID } from "node:crypto";

/**
 * The join link of a video call booked on a booking page.
 *
 * A guest gets into a call through the call server (the Supabase function
 * call-guest, action guest-join): it checks that the invite in the link was
 * signed with CALL_INVITE_SECRET and has not run out, and then lets the guest
 * into the room named in it, where a member of the team admits them.
 *
 * A booking is made by a stranger, with no sign-in, so nobody is there to ask
 * the call server for a link (its create-meeting-invite needs a signed-in
 * member). The booking server therefore signs the same invite itself, with
 * the same secret, which it reads from its own settings by name.
 *
 * This is a copy of signInvite in supabase/functions/_shared/callInvite.ts,
 * not an import of it: that file belongs to the Deno functions and sits
 * outside this folder's own package (CommonJS), so it cannot be loaded here
 * safely. tests/unit/booking/invite.test.ts holds the two to the same output,
 * letter for letter, and checks that the call server lets this one in.
 *
 * The secret is only ever passed in. It is never written to a log, an error
 * or an answer.
 */

export type InvitePayload = {
  room: string;
  /** Unix seconds. */
  exp: number;
  /** What the guest reads on the join page. */
  label: string;
  inviterName: string;
};

/** A link of a meeting works until a day after the meeting starts (INVITE_TTL_SECONDS and meetingInviteExpiry in callInvite.ts). */
export const INVITE_TTL_SECONDS = 24 * 60 * 60;

/** When the link of a meeting stops working, in Unix seconds. The invite has no "not before": it works from the moment it is made. */
export const inviteExpiry = (startsAtMs: number): number => Math.floor(startsAtMs / 1000) + INVITE_TTL_SECONDS;

/** The call server refuses a secret shorter than 32 bytes (isInviteSecretStrong in livekitRoles.ts); so does this. */
export const isInviteSecretStrong = (secret: unknown): secret is string => typeof secret === "string" && Buffer.byteLength(secret, "utf8") >= 32;

/** The room of a meeting with a lead: crm:<workspace id>:<an id of its own> (crmMeetingRoomName in callInvite.ts). */
export const meetingRoom = (workspaceId: string, id: string = randomUUID()): string => `crm:${workspaceId}:${id}`;

/** What the guest reads on the join page: one short line (meetingLabel in callInvite.ts). */
export const inviteLabel = (raw: string): string => raw.replace(/\s+/g, " ").trim().slice(0, 120) || "Meeting";

/** The invite as the call server reads it: the payload, then its HMAC-SHA256, both base64url without padding. */
export function signInvite(p: InvitePayload, secret: string): string {
  // The same four fields in the same order as the call server writes them.
  const body = Buffer.from(JSON.stringify({ room: p.room, exp: p.exp, label: p.label, inviterName: p.inviterName }), "utf8").toString("base64url");
  const signature = createHmac("sha256", Buffer.from(secret, "utf8")).update(body, "utf8").digest("base64url");
  return `${body}.${signature}`;
}

/**
 * Where guests join: the app's one public address, the same the call server
 * writes into its own links (JOIN_URL_BASE in call-guest). It is not taken
 * from this server's settings: the short-link page (/m/<code>) only ever
 * sends a guest on to a join link at exactly this address.
 */
export const JOIN_SITE = "https://taskcalendar.co.uk";

/** The page a guest opens to join. */
export const joinUrl = (invite: string): string => `${JOIN_SITE}/join/${invite}`;

/** The short link of a meeting, like taskcalendar.co.uk/m/abc-defg-hij (migration 240); null for anything that is not a short code. */
export const shortJoinUrl = (code: string | null | undefined): string | null =>
  typeof code === "string" && /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(code) ? `${JOIN_SITE}/m/${code}` : null;

/**
 * Signs the invite of one booking's video call. Made once, with the secret,
 * where the server starts; the rest of the booking code is only handed this.
 */
export type VideoSigner = (payload: InvitePayload) => string;

/** The signer for this secret, or null when the secret is missing or too weak: video calls are then not offered. */
export const videoSigner = (secret: unknown): VideoSigner | null => (isInviteSecretStrong(secret) ? (payload) => signInvite(payload, secret) : null);
