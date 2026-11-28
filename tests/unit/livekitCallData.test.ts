// Chat, reactions and a raised hand through the call server: who a message is
// sent to, and what is taken from what comes in.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CALL_DATA_TOPIC, decodeCallData, encodeCallData } from '@/services/livekit/callData';

const lk = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => void>(),
  publishData: vi.fn(async (..._args: unknown[]) => {}),
  remotes: new Map<string, Record<string, unknown>>(),
}));

vi.mock('livekit-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('livekit-client')>();
  class FakeRoom {
    localParticipant = {
      identity: 'me', name: 'Me', isMicrophoneEnabled: false, isCameraEnabled: false, isScreenShareEnabled: false, attributes: {}, metadata: '',
      trackPublications: new Map(), getTrackPublication: () => undefined,
      enableCameraAndMicrophone: async () => {}, setMicrophoneEnabled: async () => {}, setCameraEnabled: async () => {},
      publishData: (...args: unknown[]) => lk.publishData(...args),
    };
    remoteParticipants = lk.remotes;
    on(event: string, handler: (...args: unknown[]) => void) {
      lk.handlers.set(event, handler);
      return this;
    }
    async connect() {}
    async disconnect() {}
  }
  return { ...actual, Room: FakeRoom };
});
vi.mock('@/services/livekit/fetchLiveKitToken', () => ({
  fetchLiveKitToken: async () => ({ token: 't', url: 'wss://x', identity: 'me', roomName: 'r' }),
  projectRoomName: (id: string) => `project:${id}`,
}));

import { RoomEvent } from 'livekit-client';
import { LiveKitCallService } from '@/services/livekit/LiveKitCallService';

const remote = (identity: string, name: string, metadata = '') => ({
  identity, name, isMicrophoneEnabled: true, isCameraEnabled: true, isScreenShareEnabled: false, attributes: {}, metadata,
  trackPublications: new Map(), getTrackPublication: () => undefined,
});
const events = () => ({ onParticipantsChange: vi.fn(), onConnectionStateChange: vi.fn(), onDisconnected: vi.fn(), onError: vi.fn(), onData: vi.fn() });
const joined = async () => {
  const ev = events();
  const svc = new LiveKitCallService(ev);
  await svc.connect({ roomName: 'project:p1', participantName: 'Me', mediaType: 'audio', publishOnConnect: false });
  return { svc, ev, receive: lk.handlers.get(RoomEvent.DataReceived) as (payload: Uint8Array, from?: unknown, kind?: unknown, topic?: string) => void };
};

beforeEach(() => {
  lk.handlers.clear();
  lk.publishData.mockReset().mockResolvedValue(undefined);
  lk.remotes.clear();
  lk.remotes.set('elena', remote('elena', 'Elena Rossi'));
  lk.remotes.set('guest:1', remote('guest:1', 'Tom Okafor', JSON.stringify({ role: 'guest', status: 'admitted' })));
  lk.remotes.set('guest:2', remote('guest:2', 'Priya Nair', JSON.stringify({ role: 'guest', status: 'waiting' })));
});

describe('sending in a call', () => {
  it('goes to everybody in the call by name, and never to a guest who is still waiting', async () => {
    const { svc } = await joined();
    expect(await svc.sendData({ kind: 'chat', id: 'a1', text: 'Hello' })).toBe(true);
    expect(lk.publishData).toHaveBeenCalledTimes(1);
    const [payload, options] = lk.publishData.mock.calls[0] as [Uint8Array, { reliable: boolean; topic: string; destinationIdentities: string[] }];
    expect(decodeCallData(payload)).toEqual({ kind: 'chat', id: 'a1', text: 'Hello' });
    expect(options).toEqual({ reliable: true, topic: CALL_DATA_TOPIC, destinationIdentities: ['elena', 'guest:1'] });
  });

  it('sends nothing when nobody else is in the call: never to the whole room', async () => {
    lk.remotes.clear();
    lk.remotes.set('guest:2', remote('guest:2', 'Priya Nair', JSON.stringify({ role: 'guest', status: 'waiting' })));
    const { svc } = await joined();
    expect(await svc.sendData({ kind: 'chat', id: 'a1', text: 'Hello' })).toBe(true);
    expect(lk.publishData).not.toHaveBeenCalled();
  });

  it('says so when it could not be sent', async () => {
    lk.publishData.mockRejectedValue(new Error('data channel closed'));
    const { svc } = await joined();
    expect(await svc.sendData({ kind: 'chat', id: 'a1', text: 'Hello' })).toBe(false);
  });

  it('sends nothing outside a call', async () => {
    const svc = new LiveKitCallService(events());
    expect(await svc.sendData({ kind: 'hand', id: 'a1', up: true })).toBe(false);
    expect(lk.publishData).not.toHaveBeenCalled();
  });
});

describe('what comes in during a call', () => {
  it('is handed on with who it is from, as the call server says and not as the message says', async () => {
    const { ev, receive } = await joined();
    const forged = new TextEncoder().encode(JSON.stringify({ v: 1, kind: 'chat', id: 'm1', text: 'Hi', fromId: 'boss', fromName: 'The Boss' }));
    receive(forged, lk.remotes.get('elena'), undefined, CALL_DATA_TOPIC);
    expect(ev.onData).toHaveBeenCalledWith({ fromId: 'elena', fromName: 'Elena Rossi', data: { kind: 'chat', id: 'm1', text: 'Hi' } });
  });

  it('takes a guest who was let in', async () => {
    const { ev, receive } = await joined();
    receive(encodeCallData({ kind: 'hand', id: 'm2', up: true }), lk.remotes.get('guest:1'), undefined, CALL_DATA_TOPIC);
    expect(ev.onData).toHaveBeenCalledWith({ fromId: 'guest:1', fromName: 'Tom Okafor', data: { kind: 'hand', id: 'm2', up: true } });
  });

  it('takes nothing from a guest who is still waiting, from nobody, under another name, or badly made', async () => {
    const { ev, receive } = await joined();
    const good = encodeCallData({ kind: 'chat', id: 'm1', text: 'Hi' });
    receive(good, lk.remotes.get('guest:2'), undefined, CALL_DATA_TOPIC);
    receive(good, undefined, undefined, CALL_DATA_TOPIC);
    receive(good, lk.remotes.get('elena'), undefined, 'something-else');
    receive(good, lk.remotes.get('elena'), undefined, undefined);
    receive(new TextEncoder().encode('not json'), lk.remotes.get('elena'), undefined, CALL_DATA_TOPIC);
    expect(ev.onData).not.toHaveBeenCalled();
  });
});
