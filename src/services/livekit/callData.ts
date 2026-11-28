// What people in a call send each other beside sound and picture: chat
// messages, quick reactions and a raised hand. They travel as small data
// messages through the call server and are kept nowhere: when the call ends
// they are gone.
//
// What comes in is written by somebody else's browser, so nothing of it is
// trusted: it is read strictly, cut to size, and who sent it is taken from the
// call server (the participant it came from), never from the message itself.
import type { CallPeerSnapshot } from './LiveKitCallService';

/** The name the messages are sent under, so nothing else in the room is taken for one. */
export const CALL_DATA_TOPIC = 'tc-call';
/** The longest chat message, in characters. */
export const CALL_CHAT_MAX = 2000;
/** How many chat messages a call keeps on screen. */
export const CALL_CHAT_KEPT = 200;
/** A message bigger than this is not read at all. */
const MAX_BYTES = 12_000;
const VERSION = 1;

/** The reactions the buttons have. Only these are shown when they come in. */
export const CALL_REACTIONS = ['👍', '👏', '😂', '❤️', '🎉', '😮'] as const;

export type CallData =
  | { kind: 'chat'; id: string; text: string }
  | { kind: 'reaction'; id: string; emoji: string }
  | { kind: 'hand'; id: string; up: boolean };

/** Words as they are kept: nothing that is not text (line breaks stay), no empty edges, not too long. */
const tidy = (text: string): string =>
  // eslint-disable-next-line no-control-regex
  text.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim().slice(0, CALL_CHAT_MAX);

const goodId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64;

export function encodeCallData(data: CallData): Uint8Array {
  const body = data.kind === 'chat' ? { ...data, text: tidy(data.text) } : data;
  return new TextEncoder().encode(JSON.stringify({ v: VERSION, ...body }));
}

/** What a message says, or null when it is not one of ours or is not well made. */
export function decodeCallData(bytes: Uint8Array): CallData | null {
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  if (m.v !== VERSION || !goodId(m.id)) return null;
  if (m.kind === 'chat') {
    if (typeof m.text !== 'string') return null;
    const text = tidy(m.text);
    return text ? { kind: 'chat', id: m.id, text } : null;
  }
  if (m.kind === 'reaction') {
    return typeof m.emoji === 'string' && (CALL_REACTIONS as readonly string[]).includes(m.emoji) ? { kind: 'reaction', id: m.id, emoji: m.emoji } : null;
  }
  if (m.kind === 'hand') {
    return typeof m.up === 'boolean' ? { kind: 'hand', id: m.id, up: m.up } : null;
  }
  return null;
}

/**
 * Who a message is sent to: everybody in the call but yourself. Never a guest
 * who is still waiting to be let in: they are in the room, not in the call.
 */
export function callRecipients(peers: Array<Pick<CallPeerSnapshot, 'userId' | 'isLocal' | 'isWaiting'>>): string[] {
  return peers.filter((p) => !p.isLocal && !p.isWaiting).map((p) => p.userId);
}

/** A message of the call as it came in: who it is from is what the call server says. */
export interface CallIncoming {
  fromId: string;
  fromName: string;
  data: CallData;
}

export interface CallChatMessage {
  id: string;
  fromId: string;
  fromName: string;
  text: string;
  /** When it was sent or came in, on this device's clock. */
  at: number;
  mine: boolean;
}

/** A reaction that is on screen for a few seconds. */
export interface CallReaction {
  id: string;
  fromId: string;
  fromName: string;
  emoji: string;
  at: number;
}

/** The chat with one more message. The same message of the same person is not added twice; only the newest are kept. */
export function addChat(list: CallChatMessage[], message: CallChatMessage): CallChatMessage[] {
  if (list.some((m) => m.id === message.id && m.fromId === message.fromId)) return list;
  const next = [...list, message];
  return next.length > CALL_CHAT_KEPT ? next.slice(next.length - CALL_CHAT_KEPT) : next;
}

/** The raised hands with one person's raised or lowered. */
export function withHand(hands: string[], userId: string, up: boolean): string[] {
  const has = hands.includes(userId);
  if (up) return has ? hands : [...hands, userId];
  return has ? hands.filter((id) => id !== userId) : hands;
}

/** A short id for a message, unique enough within one call. */
export const newCallDataId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
