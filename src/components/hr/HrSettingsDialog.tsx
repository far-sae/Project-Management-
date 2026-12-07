import React, { useEffect, useId, useState } from 'react';
import { Loader2, Settings } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useOrganization } from '@/context/OrganizationContext';
import { updateOrganization } from '@/services/supabase/organizations';
import { publicMessage } from '@/lib/publicError';
import { browserTimeZone, companyTimeZone, hasSavedTimeZone, timeZoneChoices } from '@/lib/companyTime';
import { DEFAULT_WEEKLY_LIMIT_HOURS } from '@/lib/workHours';

/**
 * HR settings: the company time zone. Attendance, Time tracking, payroll
 * periods and leave count days in it. Until the owner saves one, the
 * browser's own zone is used and offered.
 */
export const HrSettingsButton: React.FC = () => {
  const id = useId();
  const { organization, isOwner, refreshOrganization } = useOrganization();
  const settings = organization?.settings;
  const saved = hasSavedTimeZone(settings);
  const current = companyTimeZone(settings);

  const [open, setOpen] = useState(false);
  const [zone, setZone] = useState(current);
  const [saving, setSaving] = useState(false);

  // Each time the dialog opens it starts from what is in use now.
  useEffect(() => {
    if (open) setZone(current);
  }, [open, current]);

  const save = async () => {
    if (!organization || !isOwner) return;
    setSaving(true);
    try {
      await updateOrganization(organization.organizationId, {
        settings: { ...organization.settings, companyTimeZone: zone },
      });
      await refreshOrganization?.({ silent: true });
      toast.success('HR settings saved');
      setOpen(false);
    } catch (error) {
      toast.error(publicMessage(error, 'The time zone could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Settings aria-hidden /> HR settings
      </Button>
      <Dialog open={open} onOpenChange={(o) => !saving && setOpen(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>HR settings</DialogTitle>
            <DialogDescription>
              Attendance, time tracking, payroll and leave count days in the company time zone. A day starts at
              midnight there.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-zone`}>Company time zone</Label>
            <select
              id={`${id}-zone`}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground disabled:opacity-60"
              value={zone}
              disabled={!isOwner || saving}
              onChange={(e) => setZone(e.target.value)}
            >
              {timeZoneChoices(zone).map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
            {!saved && (
              <p className="text-xs text-muted-foreground">
                Not saved yet. We use the time zone of this computer ({browserTimeZone()}).
                {isOwner ? ' Press Save to keep it for everyone.' : ' The owner can save one.'}
              </p>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Overtime is counted per week (Monday to Sunday): hours above the person&apos;s weekly hours. Set weekly
            hours for each person on the People tab. If none are set, {DEFAULT_WEEKLY_LIMIT_HOURS} hours is used.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              {isOwner ? 'Cancel' : 'Close'}
            </Button>
            {isOwner && (
              <Button onClick={() => void save()} disabled={saving}>
                {saving && <Loader2 className="animate-spin" aria-hidden />}
                Save
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
