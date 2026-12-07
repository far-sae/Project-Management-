import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { OnlyYouMark, SetupHint } from '@/components/common/SetupHint';
import { StatusPill } from '@/components/common/StatusPill';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import {
  ConnectorsError, chooseSlackChannel, disconnectSlack, errorSentence, loadSlackChannels, loadSlackStatus, slackConnectAddress,
  type SlackChannel, type SlackStatus,
} from '@/services/connectors';

/**
 * Settings → Connectors: the TaskCalendar app in Slack. The owner or an admin
 * connects a Slack workspace, chooses the channel for task and project
 * notices, and can disconnect. Everybody sees what is connected and the
 * command to type in Slack. How the Slack app itself is set up is shown only
 * to the people who run the site.
 */

const CODE = 'rounded bg-muted px-1 py-0.5 font-mono text-xs';

/** For the people who run the site only: what to set in Slack and in Supabase and Vercel. */
const OwnerSteps: React.FC = () => {
  const functions = `${import.meta.env.VITE_SUPABASE_URL ?? 'https://<project>.supabase.co'}/functions/v1`;
  return (
    <section aria-label="Setting up the Slack app" className="rounded-md border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
      <p className="font-medium text-foreground"><OnlyYouMark />Setting up the Slack app (once, for the whole site)</p>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5">
        <li>At api.slack.com/apps, make an app (from scratch). Under OAuth &amp; Permissions add the Redirect URL <code className={CODE}>{functions}/oauth-callback</code> and these Bot Token Scopes: <code className={CODE}>commands, chat:write, chat:write.public, channels:read, channels:history, groups:read, users:read, users:read.email, app_mentions:read, reactions:read</code>.</li>
        <li>Under Slash Commands, make <code className={CODE}>/taskcalendar</code> with the Request URL <code className={CODE}>{functions}/slack-events</code>.</li>
        <li>Under Manage Distribution, allow it to be installed in other Slack workspaces, so customers can add it.</li>
        <li>In Supabase, Edge Functions secrets: <code className={CODE}>SLACK_CLIENT_ID</code>, <code className={CODE}>SLACK_CLIENT_SECRET</code>, <code className={CODE}>SLACK_SIGNING_SECRET</code>; and, if not there yet, <code className={CODE}>INTEGRATION_REDIRECT_URI</code> ({functions}/oauth-callback), <code className={CODE}>OAUTH_STATE_SECRET</code>, <code className={CODE}>INTEGRATION_TOKEN_KEY</code>, <code className={CODE}>APP_URL</code>. Deploy slack-events, oauth-start and oauth-callback.</li>
        <li>In Vercel: <code className={CODE}>INTEGRATION_TOKEN_KEY</code> (the same value) and <code className={CODE}>CRON_SECRET</code>. Run supabase/crm_setup.sql for the notices.</li>
      </ol>
    </section>
  );
};

export const SlackCard: React.FC<{ orgId: string }> = ({ orgId }) => {
  const internals = useInternalsVisible();
  const [status, setStatus] = useState<SlackStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<'connect' | 'channel' | 'disconnect' | 'list' | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [channels, setChannels] = useState<SlackChannel[] | null>(null);
  const [picked, setPicked] = useState('');

  const load = useCallback(async () => {
    try {
      setStatus(await loadSlackStatus(orgId));
      setProblem(null);
    } catch (err) {
      setProblem(errorSentence(err));
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  const connect = async () => {
    setBusy('connect');
    try {
      window.location.assign(await slackConnectAddress(orgId));
    } catch (err) {
      if (err instanceof ConnectorsError && err.notConfigured) setNotConfigured(true);
      else toast.error(errorSentence(err));
      setBusy(null);
    }
  };

  const openChannels = async () => {
    setBusy('list');
    try {
      const list = await loadSlackChannels(orgId);
      setChannels(list);
      setPicked(status?.channel?.id ?? '');
    } catch (err) {
      toast.error(errorSentence(err));
    } finally {
      setBusy(null);
    }
  };

  const saveChannel = async () => {
    if (!picked) return;
    setBusy('channel');
    try {
      await chooseSlackChannel(orgId, picked);
      toast.success('Notices will go to this channel.');
      setChannels(null);
      await load();
    } catch (err) {
      toast.error(errorSentence(err));
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      await disconnectSlack(orgId);
      toast.success('Slack is disconnected.');
      await load();
    } catch (err) {
      toast.error(errorSentence(err));
    } finally {
      setBusy(null);
    }
  };

  const connected = status?.connected === true;
  const command = status?.command ?? '/taskcalendar';

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Slack</CardTitle>
          {status?.ready && <StatusPill tone={connected ? 'success' : 'neutral'}>{connected ? 'Connected' : 'Not connected'}</StatusPill>}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Add the TaskCalendar app to your Slack. Get a notice in a channel when a task is made, moves or is given to
          somebody, and when a project is made. Add tasks from Slack with one command.
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        {loading ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />Checking the connection…
          </p>
        ) : problem ? (
          <p role="alert" className="text-sm text-destructive">{problem}</p>
        ) : !status?.ready ? (
          <p role="status" className="rounded-md border border-border bg-surface-2 px-3 py-2 text-sm text-muted-foreground">
            <SetupHint other="Connecting Slack is not switched on yet.">Slack is not set up yet: run supabase/crm_setup.sql in the Supabase SQL editor, then open this page again.</SetupHint>
          </p>
        ) : !connected ? (
          <section aria-label="Connect Slack" className="space-y-2">
            {status.mayManage ? (
              <>
                <Button onClick={() => void connect()} disabled={busy !== null}>
                  {busy === 'connect' && <Loader2 className="animate-spin" aria-hidden />}Connect Slack
                </Button>
                <p className="text-xs text-muted-foreground">Slack opens and asks you to allow the TaskCalendar app. Then you come back here and choose a channel.</p>
                {notConfigured && (
                  <p role="status" className="text-sm text-muted-foreground">
                    <SetupHint other="Connecting Slack is not switched on yet.">Connecting Slack is not set up yet: follow the steps below.</SetupHint>
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">The owner or an admin of your organisation can connect Slack.</p>
            )}
          </section>
        ) : (
          <>
            <section aria-label="Slack notices" className="space-y-2 text-sm">
              <p className="text-foreground">
                Connected to <span className="font-medium">{status.team ?? 'Slack'}</span>.{' '}
                {status.channel ? <>Notices go to <span className="font-medium">#{status.channel.name}</span>.</> : 'No channel is chosen yet, so no notices are sent.'}
              </p>
              {status.mayManage && (
                channels === null ? (
                  <Button variant="outline" size="sm" onClick={() => void openChannels()} disabled={busy !== null}>
                    {busy === 'list' && <Loader2 className="animate-spin" aria-hidden />}{status.channel ? 'Change channel' : 'Choose channel'}
                  </Button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <Select value={picked} onValueChange={setPicked}>
                      <SelectTrigger className="w-64" aria-label="Channel for notices"><SelectValue placeholder="Choose a channel" /></SelectTrigger>
                      <SelectContent>
                        {channels.map((c) => <SelectItem key={c.id} value={c.id}>#{c.name}{c.private ? ' (private)' : ''}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Button size="sm" onClick={() => void saveChannel()} disabled={!picked || busy !== null}>
                      {busy === 'channel' && <Loader2 className="animate-spin" aria-hidden />}Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setChannels(null)} disabled={busy !== null}>Cancel</Button>
                    <p className="w-full text-xs text-muted-foreground">For a private channel, first invite the TaskCalendar app to it in Slack.</p>
                  </div>
                )
              )}
            </section>

            <section aria-label="Add tasks from Slack" className="space-y-1 text-sm">
              <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Add tasks from Slack</h4>
              <p className="text-foreground">In any channel, type <code className={CODE}>{command} add &lt;task&gt; in &lt;project&gt;</code></p>
              <p className="text-muted-foreground">For example <code className={CODE}>{command} add Call the printer in Website</code>. See your own tasks with <code className={CODE}>{command} mine</code>.</p>
              <p className="text-xs text-muted-foreground">Your Slack email address must be the same as the one you sign in to TaskCalendar with.</p>
            </section>

            {status.mayManage && (
              <Button variant="outline" size="sm" onClick={() => void disconnect()} disabled={busy !== null}>
                {busy === 'disconnect' && <Loader2 className="animate-spin" aria-hidden />}Disconnect Slack
              </Button>
            )}
          </>
        )}

        {internals && <OwnerSteps />}
      </CardContent>
    </Card>
  );
};

export default SlackCard;
