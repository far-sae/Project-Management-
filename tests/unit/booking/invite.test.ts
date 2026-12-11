// @vitest-environment node
import { describe, expect, it } from "vitest";
import { inviteExpiry, isInviteSecretStrong, joinUrl, meetingRoom, shortJoinUrl, signInvite } from "../../../api/_booking/invite";
import {
  crmMeetingRoomName, isValidRoomName, meetingInviteExpiry, signInvite as edgeSignInvite, verifyInvite,
} from "@/supabase-functions/_shared/callInvite.ts";
import { isInviteSecretStrong as edgeSecretStrong } from "@/supabase-functions/_shared/livekitRoles.ts";

/**
 * The join link of a video call booked on a booking page. The call server
 * (the Supabase function call-guest) is the one that lets a guest in: it
 * checks the signature with CALL_INVITE_SECRET. The booking server signs the
 * same invite itself, so the two must agree to the letter. These tests pin
 * the copy in api/_booking/invite.ts to the call server's own helper.
 */

const SECRET = "test-secret-that-is-at-least-32-bytes-long!!";
const WS = "0a000000-0000-4000-8000-000000000001";
const MEETING = "0e000000-0000-4000-8000-000000000001";
const START = Date.parse("2026-12-14T09:00:00Z");

describe("the invite the booking server signs", () => {
  const payload = { room: `crm:${WS}:${MEETING}`, exp: 1_797_325_200, label: "Intro call", inviterName: "Sam Carter" };

  it("is, letter for letter, the invite the call server signs for the same meeting", async () => {
    expect(signInvite(payload, SECRET)).toBe(await edgeSignInvite(payload, SECRET));
    // Also with letters that take more than one byte.
    const other = { ...payload, label: "Erstgespräch – “Zähne” 🦷", inviterName: "Élena Rossi" };
    expect(signInvite(other, SECRET)).toBe(await edgeSignInvite(other, SECRET));
  });

  it("gives the same letters every time for one fixed invite", () => {
    expect(signInvite(payload, SECRET)).toBe(
      "eyJyb29tIjoiY3JtOjBhMDAwMDAwLTAwMDAtNDAwMC04MDAwLTAwMDAwMDAwMDAwMTowZTAwMDAwMC0wMDAwLTQwMDAtODAwMC0wMDAwMDAwMDAwMDEiLCJleHAiOjE3OTczMjUyMDAsImxhYmVsIjoiSW50cm8gY2FsbCIsImludml0ZXJOYW1lIjoiU2FtIENhcnRlciJ9"
      + ".xEKrWJfSzLoiyW0nd7yJx7pfRX7Iyvcl082JYGtvQfM",
    );
  });

  it("is let in by the call server until it runs out, and never with another secret", async () => {
    const token = signInvite(payload, SECRET);
    expect(await verifyInvite(token, SECRET, payload.exp - 1)).toEqual(payload);
    expect(await verifyInvite(token, SECRET, payload.exp)).toBeNull();
    expect(await verifyInvite(token, "another-secret-that-is-also-32-bytes-long!!", payload.exp - 1)).toBeNull();
  });

  it("names the room the way the call server names a meeting's room", () => {
    expect(meetingRoom(WS, MEETING)).toBe(crmMeetingRoomName(WS, MEETING));
    expect(isValidRoomName(meetingRoom(WS, MEETING))).toBe(true);
    // A room of its own for each booking when no id is given.
    expect(meetingRoom(WS)).not.toBe(meetingRoom(WS));
    expect(isValidRoomName(meetingRoom(WS))).toBe(true);
  });

  it("runs out when the call server's own meeting links do: a day after the meeting starts", () => {
    expect(inviteExpiry(START)).toBe(meetingInviteExpiry(START, START - 60_000));
    expect(inviteExpiry(START)).toBe(START / 1000 + 24 * 60 * 60);
  });

  it("asks for a secret as strong as the call server asks for", () => {
    for (const secret of ["", "short", "x".repeat(31), "x".repeat(32), SECRET, "é".repeat(16), undefined]) {
      expect(isInviteSecretStrong(secret)).toBe(edgeSecretStrong(secret as string | undefined));
    }
  });

  it("puts the invite on the app's one join page, the only address the short-link page sends a guest on to", () => {
    const link = joinUrl(signInvite(payload, SECRET));
    expect(link.startsWith("https://taskcalendar.co.uk/join/")).toBe(true);
    // The rule of src/pages/MeetingShortLink.tsx.
    expect(link).toMatch(/^https:\/\/taskcalendar\.co\.uk(\/join\/[A-Za-z0-9_.-]{20,4096})$/);
    expect(shortJoinUrl("abc-defg-hij")).toBe("https://taskcalendar.co.uk/m/abc-defg-hij");
    for (const bad of [null, undefined, "", "ABC-defg-hij", "abc-defg-hij/../x", "javascript:alert(1)"]) expect(shortJoinUrl(bad)).toBeNull();
  });
});
