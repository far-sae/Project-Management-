import { publicMessage } from '@/lib/publicError';
import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Loader2, ShieldCheck, ShieldOff, Smartphone, Trash2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { recordAuditEvent } from '@/services/supabase/auditLog';
import {
  confirmAuthenticator, listAuthenticators, removeAuthenticator, startAuthenticator,
  type Authenticator, type NewAuthenticator,
} from '@/services/supabase/twoFactor';
import { toast } from 'sonner';

const dayOf = (date: Date): string => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Two-factor for the person's own account: an authenticator app is added with
 * a QR code and confirmed with a code. From then on the app asks for a code
 * after the password. A second app (a spare phone) can be added, so losing
 * one phone does not lock the account.
 */
export const MfaSettingsTab: React.FC = () => {
  const { user } = useAuth();
  const { organization } = useOrganization();

  const [apps, setApps] = useState<Authenticator[] | null>(null);
  const [draft, setDraft] = useState<NewAuthenticator | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Authenticator | null>(null);

  const load = useCallback(async () => {
    try {
      setApps(await listAuthenticators());
    } catch {
      setApps([]);
      toast.error('Two-factor could not be loaded. Please try again.');
    }
  }, []);

  useEffect(() => { void load(); }, [load, user?.userId]);

  const note = (action: 'mfa_enabled' | 'mfa_disabled') => {
    if (!user) return;
    void recordAuditEvent(
      organization?.organizationId ?? null,
      { userId: user.userId, displayName: user.displayName },
      { action, targetType: 'user', targetId: user.userId, targetLabel: user.displayName ?? user.email ?? null },
    );
  };

  const start = async () => {
    setBusy(true);
    try {
      // A second app gets its own name, so the two can be told apart in the list.
      setDraft(await startAuthenticator(apps && apps.length > 0 ? `Authenticator app ${apps.length + 1}` : 'Authenticator app'));
      setCode('');
    } catch (err) {
      toast.error(publicMessage(err, 'Two-factor could not be started. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    try {
      await confirmAuthenticator(draft.factorId, code);
      setDraft(null);
      setCode('');
      note('mfa_enabled');
      toast.success('Two-factor is on. From now on you are asked for a code after your password.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The code could not be checked. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const app = removing;
    if (!app) return;
    setBusy(true);
    try {
      await removeAuthenticator(app.id);
      setRemoving(null);
      note('mfa_disabled');
      toast.success(`${app.name} was removed.`);
      await load();
    } catch (err) {
      toast.error(publicMessage(err, 'It could not be removed. Log out, log in again with your code, and try once more.'));
    } finally {
      setBusy(false);
    }
  };

  const copyKey = async () => {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft.secret);
      toast.success('Key copied');
    } catch {
      toast.error('The key could not be copied. Type it by hand.');
    }
  };

  if (apps === null) {
    return <div className="py-10 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading two-factor" /></div>;
  }

  const on = apps.length > 0;

  return (
    <Card>
      <CardContent className="flex flex-col gap-5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${on ? 'bg-success-soft text-success-soft-foreground' : 'bg-secondary text-muted-foreground'}`}>
              {on ? <ShieldCheck className="h-5 w-5" aria-hidden /> : <ShieldOff className="h-5 w-5" aria-hidden />}
            </span>
            <div>
              <h3 className="text-base font-semibold text-foreground">{on ? 'Two-factor is on' : 'Two-factor is off'}</h3>
              <p className="mt-0.5 max-w-xl text-sm text-muted-foreground">
                {on
                  ? 'After your password you are asked for a 6-digit code from your authenticator app.'
                  : 'Add a second step to logging in: a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password, Authy). A stolen password is then not enough.'}
              </p>
            </div>
          </div>
          <Badge variant={on ? 'default' : 'secondary'}>{on ? 'On' : 'Off'}</Badge>
        </div>

        {on && (
          <ul aria-label="Your authenticator apps" className="divide-y divide-border rounded-lg border border-border">
            {apps.map((app) => (
              <li key={app.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="flex min-w-0 items-center gap-3">
                  <Smartphone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-foreground">{app.name}</span>
                    <span className="block text-xs text-muted-foreground">Added {dayOf(app.addedAt)}</span>
                  </span>
                </span>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setRemoving(app)} aria-label={`Remove ${app.name}`}>
                  <Trash2 aria-hidden />Remove
                </Button>
              </li>
            ))}
          </ul>
        )}

        {draft ? (
          <form onSubmit={confirm} className="flex flex-col gap-4 rounded-lg border border-border bg-surface-2 p-4">
            <ol className="flex flex-col gap-4 text-sm text-foreground">
              <li>
                <p className="font-medium">1. Scan this with your authenticator app</p>
                <img src={draft.qrCode} alt="QR code for your authenticator app" className="mt-3 h-44 w-44 rounded-lg border border-border bg-white p-2" />
                <p className="mt-3 text-xs text-muted-foreground">Cannot scan it? Type this key into the app:</p>
                <p className="mt-1 flex flex-wrap items-center gap-2">
                  <code className="break-all rounded bg-secondary px-2 py-1 text-xs tabular-nums">{draft.secret}</code>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void copyKey()}><Copy aria-hidden />Copy</Button>
                </p>
              </li>
              <li>
                <Label htmlFor="mfa-code" className="font-medium">2. Type the code the app shows</Label>
                <Input
                  id="mfa-code" aria-label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123 456"
                  value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
                  className="mt-2 max-w-[12rem] text-base tabular-nums tracking-[0.25em]" disabled={busy}
                />
              </li>
            </ol>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy || code.replace(/\D/g, '').length < 6}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}{on ? 'Add this app' : 'Turn on two-factor'}
              </Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(null); setCode(''); }}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-2">
            <div>
              <Button onClick={() => void start()} disabled={busy} variant={on ? 'outline' : 'default'}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}{on ? 'Add another app' : 'Set up two-factor'}
              </Button>
            </div>
            {on && (
              <p className="max-w-xl text-xs text-muted-foreground">
                A second app on another phone is your spare key: with only one, losing that phone locks you out until we have checked who you are.
              </p>
            )}
          </div>
        )}
      </CardContent>

      <AlertDialog open={removing !== null} onOpenChange={(open) => { if (!open && !busy) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {apps.length <= 1
                ? 'Two-factor will be off: your password alone will log you in.'
                : 'Codes from this app will stop working. Your other app still works.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(event) => { event.preventDefault(); void remove(); }}>Remove it</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default MfaSettingsTab;
