// The chat of a call, opened from the top bar of the call screen: what was
// written, by whom, and a box to write to everybody. The messages are kept
// nowhere: they are gone when the call ends.
import React, { useEffect, useRef, useState } from 'react';
import { SendHorizontal, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CALL_CHAT_MAX, type CallChatMessage } from '@/services/livekit/callData';
import { CALL_BORDER, CALL_HAIRLINE, CALL_MUTED_TEXT, CALL_SURFACE } from './callTheme';

interface Props {
  messages: CallChatMessage[];
  /** Sends to everybody in the call. True when it went out. */
  onSend: (text: string) => Promise<boolean>;
  onClose: () => void;
  className?: string;
}

const timeOf = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export const CallChatPanel: React.FC<Props> = ({ messages, onSend, onClose, className }) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  // The newest message is the one in sight.
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length]);

  const send = async () => {
    const words = text.trim();
    if (!words || sending) return;
    setSending(true);
    try {
      // Only what went out is taken from the box: a message that could not be sent is still there to send again.
      if (await onSend(words)) setText('');
    } finally {
      setSending(false);
    }
  };

  return (
    <aside aria-label="Chat of the call" className={cn('flex min-h-0 flex-col overflow-hidden rounded-xl border text-white', CALL_BORDER, CALL_SURFACE, className)}>
      <div className={cn('flex h-12 shrink-0 items-center gap-2 border-b pl-4 pr-2', CALL_HAIRLINE)}>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">Chat</h2>
        <button
          type="button" onClick={onClose} aria-label="Close the chat" title="Close"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-white transition-colors hover:bg-[#3a3a3a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div role="log" aria-label="Messages" aria-live="polite" className="min-h-0 flex-1 overflow-y-auto p-3">
        {messages.length === 0 ? (
          <p className={cn('py-6 text-center text-sm', CALL_MUTED_TEXT)}>No messages yet.</p>
        ) : (
          <ul className="space-y-3">
            {messages.map((m) => (
              <li key={`${m.fromId}:${m.id}`} className={cn('flex flex-col', m.mine ? 'items-end' : 'items-start')}>
                <span className={cn('px-1 text-xs', CALL_MUTED_TEXT)}>{m.mine ? 'You' : m.fromName} · {timeOf(m.at)}</span>
                {/* Words only: React writes them as text, so nothing somebody sent is run or drawn. */}
                <span className={cn('mt-0.5 max-w-[92%] whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 text-sm', m.mine ? 'bg-primary text-primary-foreground' : 'bg-[#2a2a2a]')}>
                  {m.text}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div ref={end} />
      </div>

      <div className={cn('shrink-0 space-y-1.5 border-t p-2', CALL_HAIRLINE)}>
        <div className="flex items-end gap-2">
          <textarea
            aria-label="Message to everybody in the call" placeholder="Write to everybody" rows={1} maxLength={CALL_CHAT_MAX}
            value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            className="max-h-28 min-h-[2.5rem] flex-1 resize-none rounded-md border border-[#3a3a3a] bg-[#0a0a0a] px-2.5 py-2 text-sm text-white placeholder:text-[#a3a3a3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          />
          <button
            type="button" onClick={() => void send()} disabled={sending || !text.trim()} aria-label="Send"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:pointer-events-none disabled:opacity-50"
          >
            <SendHorizontal className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <p className={cn('px-1 text-xs', CALL_MUTED_TEXT)}>Everybody in the call sees this. Messages are not kept after the call.</p>
      </div>
    </aside>
  );
};

export default CallChatPanel;
