import React, { useCallback, useEffect, useState } from 'react';
import { errorSentence, loadClaudeStatus } from '@/services/claudeConnector';
import { AiAppCard, type AiAppState } from './AiAppCard';
import { SlackCard } from './SlackCard';

/**
 * Settings → Connectors: the apps TaskCalendar works with. Claude and ChatGPT
 * (the same connector address, read once for both cards) and Slack.
 */

type Person = { userId: string; displayName?: string; email?: string };

export const ConnectorsTab: React.FC<{ orgId: string | null; userId: string; people: Person[] }> = ({ orgId, userId, people }) => {
  const [state, setState] = useState<AiAppState>({ status: null, loading: true, problem: null });

  const load = useCallback(async () => {
    if (!orgId) return;
    try {
      setState({ status: await loadClaudeStatus(orgId), loading: false, problem: null });
    } catch (err) {
      setState({ status: null, loading: false, problem: errorSentence(err) });
    }
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  if (!orgId) {
    return <p role="status" className="rounded-lg border border-border px-4 py-6 text-sm text-muted-foreground">Connectors belong to an organisation. Join or make one first.</p>;
  }

  return (
    <div className="space-y-6">
      <AiAppCard app="claude" state={state} onChanged={load} userId={userId} people={people} />
      <AiAppCard app="chatgpt" state={state} onChanged={load} userId={userId} people={people} />
      <SlackCard orgId={orgId} />
    </div>
  );
};

export default ConnectorsTab;
