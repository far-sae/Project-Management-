// A channel that listens for database changes, under a name of its own.
//
// The sign-in library (supabase-js 2.105 and later, which passkeys need) hands
// back the same channel when one name is asked for twice, and throws when
// database-change listeners are added to a channel that is already running.
// Two parts of a page listening to one list would then crash the page. A
// database-change channel's name is only a label (the listener's filter says
// what it hears), so each one gets a name nobody else uses.
//
// Not for channels other browsers join by name (calls, typing, who is online):
// those must keep the shared name, and use supabase.channel() directly.
import { supabase } from './config';

let count = 0;

/** "crm-companies-o1" → "crm-companies-o1:k3x9a-7": never the same twice. */
export function liveChannelName(name: string): string {
  count += 1;
  return `${name}:${Math.random().toString(36).slice(2, 7)}-${count}`;
}

export function liveChannel(name: string): ReturnType<typeof supabase.channel> {
  return supabase.channel(liveChannelName(name));
}
