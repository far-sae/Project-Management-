// Chat, quick reactions and raised hands of one call, for whoever is in it:
// a team member (CallProvider) or a guest who joined by link (the guest page).
// The messages travel through the call server (services/livekit/callData.ts)
// and are kept nowhere: `reset` empties everything when the call is over.
import { useCallback, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  CALL_CHAT_MAX, CALL_REACTIONS, addChat, newCallDataId, withHand,
  type CallChatMessage, type CallData, type CallIncoming, type CallReaction,
} from '@/services/livekit/callData';

/** How long a reaction stays on screen. */
export const REACTION_SHOWN_MS = 4000;

/** The part of the call service this needs: sending to everybody in the call. */
interface Sender {
  sendData: (data: CallData) => Promise<boolean>;
}

export interface CallDataState {
  chat: CallChatMessage[];
  /** Who has a hand raised, by identity. */
  hands: string[];
  /** Reactions that are on screen now. */
  reactions: CallReaction[];
  /** Something came in from somebody in the call. */
  take: (incoming: CallIncoming) => void;
  /** Who else is in the call now (never a guest who is still waiting). */
  peersChanged: (remoteIds: string[]) => void;
  sendChat: (text: string) => Promise<boolean>;
  sendReaction: (emoji: string) => Promise<void>;
  setHandRaised: (up: boolean) => Promise<void>;
  /** The call is over: nothing of it is kept. */
  reset: () => void;
}

/**
 * @param service the call service of the call that is on, or null. Read when something is sent.
 * @param me who I am in the call: the identity the call server knows me by, and my name.
 */
export function useCallData(service: () => Sender | null, me: { id: string | null; name: string }): CallDataState {
  const serviceRef = useRef(service);
  serviceRef.current = service;
  const meRef = useRef(me);
  meRef.current = me;

  const [chat, setChat] = useState<CallChatMessage[]>([]);
  const [hands, setHands] = useState<string[]>([]);
  const [reactions, setReactions] = useState<CallReaction[]>([]);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  /** Whether my own hand is up: told again to somebody who joins later. */
  const myHandRef = useRef(false);
  /** Who was in the call at the last look, to notice somebody new. */
  const knownRef = useRef<string[]>([]);

  const showReaction = useCallback((reaction: CallReaction) => {
    const same = (r: CallReaction) => r.id === reaction.id && r.fromId === reaction.fromId;
    setReactions((list) => [...list.filter((r) => !same(r)), reaction].slice(-12));
    const timer = setTimeout(() => {
      setReactions((list) => list.filter((r) => !same(r)));
      timersRef.current = timersRef.current.filter((t) => t !== timer);
    }, REACTION_SHOWN_MS);
    timersRef.current.push(timer);
  }, []);

  const take = useCallback(({ fromId, fromName, data }: CallIncoming) => {
    if (data.kind === 'chat') setChat((list) => addChat(list, { id: data.id, fromId, fromName, text: data.text, at: Date.now(), mine: false }));
    else if (data.kind === 'hand') setHands((list) => withHand(list, fromId, data.up));
    else showReaction({ id: data.id, fromId, fromName, emoji: data.emoji, at: Date.now() });
  }, [showReaction]);

  const peersChanged = useCallback((remoteIds: string[]) => {
    // Somebody who left has no hand up any more.
    const stays = (id: string) => id === meRef.current.id || remoteIds.includes(id);
    setHands((list) => (list.every(stays) ? list : list.filter(stays)));
    // Somebody who just came is told that my hand is up: they were not there when I raised it.
    const before = knownRef.current;
    knownRef.current = remoteIds;
    if (myHandRef.current && remoteIds.some((id) => !before.includes(id))) {
      void serviceRef.current()?.sendData({ kind: 'hand', id: newCallDataId(), up: true });
    }
  }, []);

  const sendChat = useCallback(async (text: string): Promise<boolean> => {
    const words = text.trim().slice(0, CALL_CHAT_MAX);
    const lk = serviceRef.current();
    const { id: myId, name } = meRef.current;
    if (!words || !lk || !myId) return false;
    const id = newCallDataId();
    if (!(await lk.sendData({ kind: 'chat', id, text: words }))) {
      toast.error('The message could not be sent. Please try again.');
      return false;
    }
    // Shown as mine only once it went out.
    setChat((list) => addChat(list, { id, fromId: myId, fromName: name, text: words, at: Date.now(), mine: true }));
    return true;
  }, []);

  const sendReaction = useCallback(async (emoji: string) => {
    const lk = serviceRef.current();
    const { id: myId, name } = meRef.current;
    if (!lk || !myId || !(CALL_REACTIONS as readonly string[]).includes(emoji)) return;
    const id = newCallDataId();
    // Shown to yourself at once: a reaction that comes late is no reaction.
    showReaction({ id, fromId: myId, fromName: name, emoji, at: Date.now() });
    await lk.sendData({ kind: 'reaction', id, emoji });
  }, [showReaction]);

  const setHandRaised = useCallback(async (up: boolean) => {
    const lk = serviceRef.current();
    const myId = meRef.current.id;
    if (!lk || !myId) return;
    myHandRef.current = up;
    setHands((list) => withHand(list, myId, up));
    await lk.sendData({ kind: 'hand', id: newCallDataId(), up });
  }, []);

  const reset = useCallback(() => {
    setChat((list) => (list.length ? [] : list));
    setHands((list) => (list.length ? [] : list));
    setReactions((list) => (list.length ? [] : list));
    timersRef.current.forEach((t) => clearTimeout(t));
    timersRef.current = [];
    myHandRef.current = false;
    knownRef.current = [];
  }, []);

  return useMemo(
    () => ({ chat, hands, reactions, take, peersChanged, sendChat, sendReaction, setHandRaised, reset }),
    [chat, hands, reactions, take, peersChanged, sendChat, sendReaction, setHandRaised, reset],
  );
}
