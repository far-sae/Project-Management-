// @vitest-environment node
// What people in a call send each other beside sound and picture: chat
// messages, quick reactions and a raised hand. What comes in is from somebody
// else's browser, so nothing of it is trusted.
import { describe, expect, it } from 'vitest';
import {
  CALL_CHAT_KEPT, CALL_CHAT_MAX, CALL_REACTIONS, addChat, callRecipients, decodeCallData, encodeCallData, withHand,
  type CallChatMessage,
} from '@/services/livekit/callData';

const bytes = (value: unknown): Uint8Array => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
const peer = (userId: string, over: Record<string, unknown> = {}) => ({ userId, isLocal: false, isWaiting: false, role: 'member', ...over });
const message = (id: string, fromId = 'elena', text = 'Hello'): CallChatMessage => ({ id, fromId, fromName: 'Elena Rossi', text, at: 1, mine: false });

describe('what is sent', () => {
  it('comes back as it was sent', () => {
    expect(decodeCallData(encodeCallData({ kind: 'chat', id: 'a1', text: 'Hello\nthere' }))).toEqual({ kind: 'chat', id: 'a1', text: 'Hello\nthere' });
    expect(decodeCallData(encodeCallData({ kind: 'reaction', id: 'a2', emoji: '👍' }))).toEqual({ kind: 'reaction', id: 'a2', emoji: '👍' });
    expect(decodeCallData(encodeCallData({ kind: 'hand', id: 'a3', up: true }))).toEqual({ kind: 'hand', id: 'a3', up: true });
  });

  it('is tidied before it goes: no empty edges, no longer than a chat message may be', () => {
    const sent = decodeCallData(encodeCallData({ kind: 'chat', id: 'a1', text: `  ${'x'.repeat(CALL_CHAT_MAX + 50)}  ` }));
    expect(sent?.kind === 'chat' && sent.text.length).toBe(CALL_CHAT_MAX);
  });
});

describe('what comes in', () => {
  it('is read when it is one of the three things', () => {
    expect(decodeCallData(bytes({ v: 1, kind: 'chat', id: 'm1', text: ' Hi ' }))).toEqual({ kind: 'chat', id: 'm1', text: 'Hi' });
    expect(decodeCallData(bytes({ v: 1, kind: 'hand', id: 'm2', up: false }))).toEqual({ kind: 'hand', id: 'm2', up: false });
  });

  it('is dropped when it is not: other kinds, other versions, no words, wrong types', () => {
    for (const bad of [
      'not json', '[]', 'null', '42',
      { v: 2, kind: 'chat', id: 'm1', text: 'Hi' }, { kind: 'chat', id: 'm1', text: 'Hi' },
      { v: 1, kind: 'shout', id: 'm1', text: 'Hi' }, { v: 1, kind: 'chat', id: 'm1', text: '   ' }, { v: 1, kind: 'chat', id: 'm1', text: 5 },
      { v: 1, kind: 'chat', text: 'Hi' }, { v: 1, kind: 'chat', id: '', text: 'Hi' }, { v: 1, kind: 'chat', id: 'x'.repeat(65), text: 'Hi' },
      { v: 1, kind: 'hand', id: 'm1', up: 'yes' }, { v: 1, kind: 'reaction', id: 'm1', emoji: 5 },
    ]) expect(decodeCallData(bytes(bad)), JSON.stringify(bad)).toBeNull();
  });

  it('takes only the reactions the buttons have: never somebody’s own picture or words', () => {
    for (const emoji of CALL_REACTIONS) expect(decodeCallData(bytes({ v: 1, kind: 'reaction', id: 'r', emoji }))).toEqual({ kind: 'reaction', id: 'r', emoji });
    expect(decodeCallData(bytes({ v: 1, kind: 'reaction', id: 'r', emoji: '<img src=x>' }))).toBeNull();
    expect(decodeCallData(bytes({ v: 1, kind: 'reaction', id: 'r', emoji: 'hello' }))).toBeNull();
  });

  it('cuts a chat message that is too long, and takes out what is not text', () => {
    const got = decodeCallData(bytes({ v: 1, kind: 'chat', id: 'm1', text: `a\u0000b\u0007c\n${'x'.repeat(CALL_CHAT_MAX * 2)}` }));
    expect(got?.kind === 'chat' && got.text.startsWith('abc\nxxx')).toBe(true);
    expect(got?.kind === 'chat' && got.text.length).toBe(CALL_CHAT_MAX);
  });

  it('is dropped unread when it is far bigger than anything the call sends', () => {
    expect(decodeCallData(bytes({ v: 1, kind: 'chat', id: 'm1', text: 'x'.repeat(20_000) }))).toBeNull();
  });
});

describe('who a message goes to', () => {
  it('is everybody in the call but yourself, and never a guest who is still waiting to be let in', () => {
    expect(callRecipients([
      peer('me', { isLocal: true }), peer('elena'), peer('guest:1', { role: 'guest' }), peer('guest:2', { role: 'guest', isWaiting: true }),
    ] as never)).toEqual(['elena', 'guest:1']);
    expect(callRecipients([peer('me', { isLocal: true })] as never)).toEqual([]);
  });
});

describe('the chat of a call', () => {
  it('adds a message at the end', () => {
    expect(addChat([message('1')], message('2')).map((m) => m.id)).toEqual(['1', '2']);
  });

  it('does not add the same message of the same person twice', () => {
    const list = [message('1')];
    expect(addChat(list, message('1'))).toBe(list);
    // The same number from somebody else is another message.
    expect(addChat(list, message('1', 'tom'))).toHaveLength(2);
  });

  it('keeps the newest messages only, so a long call does not grow without end', () => {
    let list: CallChatMessage[] = [];
    for (let i = 0; i < CALL_CHAT_KEPT + 20; i += 1) list = addChat(list, message(String(i)));
    expect(list).toHaveLength(CALL_CHAT_KEPT);
    expect(list[0].id).toBe('20');
  });
});

describe('raised hands', () => {
  it('are raised once and lowered', () => {
    expect(withHand([], 'elena', true)).toEqual(['elena']);
    expect(withHand(['elena'], 'elena', true)).toEqual(['elena']);
    expect(withHand(['elena', 'tom'], 'elena', false)).toEqual(['tom']);
    expect(withHand(['tom'], 'elena', false)).toEqual(['tom']);
  });
});
