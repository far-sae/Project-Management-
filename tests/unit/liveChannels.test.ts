// @vitest-environment node
// Live updates. The sign-in library (supabase-js 2.105 and later, needed for
// passkeys) hands back the SAME channel when a name is asked for twice, and
// throws when database-change listeners are added to one that is already
// running. Two parts of a page listening to the same list (two CRM boxes, a
// list that reloads) then crashed the page. So every channel that listens for
// database changes gets a name of its own (liveChannel). Channels that other
// people's browsers join by name (calls, typing, who is online) keep theirs.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { liveChannelName } from '../../src/services/supabase/liveChannel';

const SRC = join(__dirname, '..', '..', 'src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Each `.channel(` and what is chained on it, up to `.subscribe(`. */
function channelChains(text: string): string[] {
  const out: string[] = [];
  let at = text.indexOf('.channel(');
  while (at !== -1) {
    const end = text.indexOf('.subscribe(', at);
    out.push(text.slice(Math.max(0, at - 40), end === -1 ? at + 400 : end));
    at = text.indexOf('.channel(', at + 1);
  }
  return out;
}

describe('channels that listen for database changes', () => {
  it('each get a name of their own, through liveChannel', () => {
    const shared: string[] = [];
    for (const file of files(SRC)) {
      if (file.endsWith('liveChannel.ts')) continue;
      const text = readFileSync(file, 'utf8');
      for (const chain of channelChains(text)) {
        if (!chain.includes('postgres_changes')) continue;
        shared.push(`${relative(SRC, file)}: ${chain.slice(0, 120).replace(/\s+/g, ' ')}`);
      }
    }
    // Every one of them goes through liveChannel(), which never calls `.channel(` with a fixed name.
    expect(shared).toEqual([]);
  });

  it('two with the same name are two channels, not one', () => {
    const a = liveChannelName('crm-companies-o1');
    const b = liveChannelName('crm-companies-o1');
    expect(a).not.toBe(b);
    expect(a.startsWith('crm-companies-o1:')).toBe(true);
  });

  it('the library throws on a reused name once it is listening, and not on names of their own (the CRM crash)', async () => {
    const client = createClient('https://example.supabase.co', 'public-anon-key');
    const listen = (ch: ReturnType<typeof client.channel>) =>
      ch.on('postgres_changes', { event: '*', schema: 'public', table: 'crm_companies' }, () => {});
    listen(client.channel('crm-companies-o1')).subscribe();
    expect(() => listen(client.channel('crm-companies-o1'))).toThrow(/after `subscribe\(\)`/);
    listen(client.channel(liveChannelName('crm-companies-o1'))).subscribe();
    expect(() => listen(client.channel(liveChannelName('crm-companies-o1')))).not.toThrow();
    await client.removeAllChannels();
  });
});
