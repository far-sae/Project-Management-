// What is in sight on the call screen beside the tiles: who has a hand raised,
// and the quick reactions, each there for a few seconds. Shown the same way to
// team members (the call screen) and to guests (the guest page).
import React from 'react';
import { Hand } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CallReaction } from '@/services/livekit/callData';
import type { CallPeerSnapshot } from '@/services/livekit/LiveKitCallService';

interface Props {
  /** Everybody who is in the call, yourself too. */
  people: CallPeerSnapshot[];
  hands: string[];
  reactions: CallReaction[];
  /** Where the line about raised hands sits (top left by default). */
  handsClassName?: string;
}

export const CallSignals: React.FC<Props> = ({ people, hands, reactions, handsClassName = 'left-5 top-3' }) => {
  const myId = people.find((p) => p.isLocal)?.userId ?? null;
  const raised = people.filter((p) => hands.includes(p.userId)).map((p) => (p.isLocal ? 'You' : p.displayName || 'Someone'));
  return (
    <>
      {raised.length > 0 && (
        <p role="status" className={cn('absolute z-10 inline-flex max-w-[60%] items-center gap-1.5 truncate rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-white', handsClassName)}>
          <Hand className="h-3.5 w-3.5 shrink-0 text-[#facc15]" aria-hidden />
          <span className="truncate">{raised.join(', ')} {raised.length === 1 && raised[0] !== 'You' ? 'has' : 'have'} a hand raised</span>
        </p>
      )}
      {reactions.length > 0 && (
        <ul aria-label="Reactions" className="pointer-events-none absolute bottom-4 left-5 z-10 flex flex-col gap-1.5">
          {reactions.map((r) => (
            <li
              key={`${r.fromId}:${r.id}`}
              className="inline-flex items-center gap-1.5 self-start rounded-full bg-black/70 py-1 pl-2 pr-3 text-xs text-white animate-in fade-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none"
            >
              <span className="text-lg leading-none" aria-hidden>{r.emoji}</span>
              <span>{r.fromId === myId ? 'You' : r.fromName} <span className="sr-only">reacted with {r.emoji}</span></span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
};

export default CallSignals;
