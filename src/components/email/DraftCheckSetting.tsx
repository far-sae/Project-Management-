import React, { useEffect, useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { SetupHint } from '@/components/common/SetupHint';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import { publicMessage } from '@/lib/publicError';
import { getDraftCheckSettings, saveDraftCheckSettings, type DraftCheckSettings } from '@/services/drafts';

/**
 * "Check AI drafts for unsupported claims", on the Email settings tab, next to
 * "Label replies with AI": the switch of the workspace that is open, and the
 * owner's own words about what the business offers.
 *
 * On from the start, because it costs no extra credits: the check is part of
 * what writing a draft costs. It is worded so that what it does and does not
 * do is clear: it points sentences out, it never changes a draft and never
 * stops a send.
 *
 * Before the database has the tables (migration 280) a customer sees nothing
 * here; the people who run the site see which file to run.
 */
const OWN_NOTES = 'Your notes here';
const OFFER_MAX = 4000;

export const DraftCheckSetting: React.FC<{ workspaceId: string | null; isAdmin: boolean }> = ({ workspaceId, isAdmin }) => {
  const [settings, setSettings] = useState<DraftCheckSettings | null>(null);
  const [offer, setOffer] = useState('');
  const [saving, setSaving] = useState<'switch' | 'offer' | null>(null);
  const internals = useInternalsVisible();

  useEffect(() => {
    let live = true;
    setSettings(null);
    if (!workspaceId) return;
    // A setting that cannot be read shows nothing: the rest of the tab is not held up by it.
    getDraftCheckSettings(workspaceId)
      .then((s) => { if (live) { setSettings(s); setOffer(s.offer); } })
      .catch(() => { if (live) setSettings(null); });
    return () => { live = false; };
  }, [workspaceId]);

  if (!settings) return null;
  if (!settings.ready) {
    if (!internals) return null;
    return (
      <Card className="mt-6">
        <CardContent className="py-4 text-sm text-muted-foreground">
          <SetupHint>The check of AI drafts is not switched on yet: run supabase/migrations/280_ai_drafts.sql in the Supabase SQL editor.</SetupHint>
        </CardContent>
      </Card>
    );
  }

  const change = async (enabled: boolean) => {
    if (saving) return;
    const before = settings;
    setSaving('switch');
    setSettings({ ...settings, enabled });
    try {
      setSettings(await saveDraftCheckSettings(workspaceId, { enabled }));
      toast.success(enabled ? 'AI drafts are checked from now on' : 'AI drafts are no longer checked');
    } catch (err) {
      setSettings(before);
      toast.error(publicMessage(err, 'The setting could not be saved. Please try again.'));
    } finally {
      setSaving(null);
    }
  };

  const saveOffer = async () => {
    if (saving) return;
    setSaving('offer');
    try {
      const saved = await saveDraftCheckSettings(workspaceId, { offer: offer.trim() });
      setSettings(saved);
      setOffer(saved.offer);
      toast.success('Saved. AI drafts are checked against this.');
    } catch (err) {
      toast.error(publicMessage(err, 'Your notes could not be saved. Please try again.'));
    } finally {
      setSaving(null);
    }
  };

  const others = settings.sources.filter((s) => s !== OWN_NOTES);

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>AI drafts</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-start justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="check-drafts">Check AI drafts for unsupported claims</Label>
            <p className="text-pretty text-xs text-muted-foreground">
              When the AI writes a sales email for you (Write with AI on a lead’s page, version B of an A/B test, or an
              agent’s email that waits for your yes), the draft is read once more against what your business really
              offers. A sentence that states a price, a guarantee, a number, a customer or an award that your facts do
              not show is pointed out with the draft.
            </p>
            <p className="text-pretty text-xs text-muted-foreground">
              You decide what to change. The check never changes a draft and never stops you sending. It costs no extra
              credits: it is part of what writing the draft costs.
            </p>
          </div>
          {isAdmin && (
            <Switch id="check-drafts" aria-label="Check AI drafts for unsupported claims" checked={settings.enabled} disabled={saving !== null} onCheckedChange={(v) => void change(v)} />
          )}
        </div>

        {isAdmin ? (
          <div className="space-y-2 rounded-lg border border-border px-3 py-2.5">
            <Label htmlFor="business-offer">What your business offers</Label>
            <Textarea
              id="business-offer" rows={5} maxLength={OFFER_MAX} value={offer} disabled={saving === 'offer'}
              placeholder="For example: Northwind Studio builds websites for dentists in the UK. A website costs from £2,000 and takes four weeks. We have built 40 sites since 2019."
              onChange={(e) => setOffer(e.target.value)}
            />
            <p className="text-pretty text-xs text-muted-foreground">
              Write what you sell, who it is for, your prices if you state them, and any promise, number or award that is
              really yours. Drafts are checked against this.
            </p>
            {others.length > 0 && <p className="text-pretty text-xs text-muted-foreground">Also used: {others.join('; ')}.</p>}
            {settings.sources.length === 0 && (
              <p role="status" className="text-pretty text-xs font-medium text-foreground">
                Nothing is on record yet, so drafts are not checked. Write a few lines here.
              </p>
            )}
            <div className="flex justify-end">
              <Button size="sm" disabled={saving !== null || offer.trim() === settings.offer} onClick={() => void saveOffer()}>
                {saving === 'offer' && <Loader2 className="animate-spin" aria-hidden />}Save
              </Button>
            </div>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Lock className="h-4 w-4" aria-hidden />
            {settings.enabled ? 'It is on for this workspace.' : 'It is off for this workspace.'} Only an owner or admin can change this.
          </p>
        )}
      </CardContent>
    </Card>
  );
};

export default DraftCheckSetting;
