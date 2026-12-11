import React, { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { SetupHint } from '@/components/common/SetupHint';
import { useCredits } from '@/hooks/useCredits';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import { publicMessage } from '@/lib/publicError';
import { getReplyLabelSettings, saveReplyLabelSettings, type ReplyLabelSettings } from '@/services/replyLabels';

/**
 * "Label replies with AI", on the Email settings tab: the switch of the
 * workspace that is open. Off until an owner or admin turns it on, because
 * every label costs credits, and worded so that the cost and what happens by
 * itself (an address that asks to stop goes on the do-not-email list; nothing
 * else, and never an email) are clear before it is turned on.
 *
 * Before the database has the tables (migration 276) a customer sees nothing
 * here; the people who run the site see which file to run.
 */
export const ReplyLabelsSetting: React.FC<{ workspaceId: string | null; isAdmin: boolean }> = ({ workspaceId, isAdmin }) => {
  const [settings, setSettings] = useState<ReplyLabelSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const { credits } = useCredits();
  const internals = useInternalsVisible();
  const cost = credits?.costs.ai_short;

  useEffect(() => {
    let live = true;
    setSettings(null);
    if (!workspaceId) return;
    // A setting that cannot be read shows nothing: the rest of the tab is not held up by it.
    getReplyLabelSettings(workspaceId).then((s) => { if (live) setSettings(s); }).catch(() => { if (live) setSettings(null); });
    return () => { live = false; };
  }, [workspaceId]);

  if (!settings) return null;
  if (!settings.ready) {
    if (!internals) return null;
    return (
      <Card className="mt-6">
        <CardContent className="py-4 text-sm text-muted-foreground">
          <SetupHint>Reply labels are not switched on yet: run supabase/migrations/276_email_reply_labels.sql in the Supabase SQL editor.</SetupHint>
        </CardContent>
      </Card>
    );
  }

  const change = async (enabled: boolean) => {
    if (saving) return;
    const before = settings;
    setSaving(true);
    setSettings({ ...settings, enabled });
    try {
      setSettings(await saveReplyLabelSettings(workspaceId, enabled));
      toast.success(enabled ? 'New replies get a label from now on' : 'Replies are no longer labelled by themselves');
    } catch (err) {
      setSettings(before);
      toast.error(publicMessage(err, 'The setting could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Replies</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-start justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="label-replies">Label replies with AI</Label>
            <p className="text-pretty text-xs text-muted-foreground">
              The AI reads each new reply in this workspace and gives it one label: Interested, Question, Not now, Not
              interested, Out of office, Unsubscribe, Wrong person or Other. You see the label in the Inbox tab and in the
              CRM inbox, and you can change it by hand.
            </p>
            <p className="text-pretty text-xs text-muted-foreground">
              {cost !== undefined ? `Each reply costs ${cost} credit${cost === 1 ? '' : 's'}.` : 'Each reply uses credits.'}{' '}
              Automatic answers cost nothing. Only replies that come after you turn this on are labelled; for an older
              one, press Label on it. When your team is out of credits, labelling waits.
            </p>
            <p className="text-pretty text-xs text-muted-foreground">
              When a reply clearly asks to stop, the address is put on your do-not-email list. Nothing else is done by
              itself. The AI never sends an email.
            </p>
          </div>
          {isAdmin && (
            <Switch id="label-replies" aria-label="Label replies with AI" checked={settings.enabled} disabled={saving} onCheckedChange={(v) => void change(v)} />
          )}
        </div>
        {!isAdmin && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Lock className="h-4 w-4" aria-hidden />
            {settings.enabled ? 'It is on for this workspace.' : 'It is off for this workspace.'} Only an owner or admin can change this.
          </p>
        )}
      </CardContent>
    </Card>
  );
};

export default ReplyLabelsSetting;
