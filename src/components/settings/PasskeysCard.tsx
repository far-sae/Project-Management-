// Settings, Two-factor: the person's passkeys. A passkey logs them in with a
// fingerprint, a face or a screen lock, with no password to type. Shown only
// when passkeys are switched on for the site; until then the people who run
// the site read how to switch them on, and nobody else sees anything.
import React, { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Fingerprint, Loader2, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { publicMessage } from '@/lib/publicError';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SetupHint } from '@/components/common/SetupHint';
import {
  PASSKEYS_NOT_LOADED, PASSKEY_NOT_ADDED, PASSKEY_NOT_SAVED, addPasskey, listPasskeys, passkeysOn, passkeysPossible, removePasskey, renamePasskey, type Passkey,
} from '@/services/supabase/passkeys';

const day = (iso: string | null): string => {
  const when = iso ? new Date(iso) : null;
  return when && Number.isFinite(when.getTime()) ? format(when, 'd MMM yyyy') : '';
};

export const PasskeysCard: React.FC = () => {
  /** null: not known yet. */
  const [available, setAvailable] = useState<boolean | null>(null);
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setPasskeys(await listPasskeys());
      setProblem(null);
    } catch (err) {
      setProblem(publicMessage(err, PASSKEYS_NOT_LOADED));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void passkeysOn().then((yes) => {
      if (!alive) return;
      setAvailable(yes);
      if (yes) void load();
    });
    return () => { alive = false; };
  }, [load]);

  if (available === null) return null;
  if (!available) {
    // A browser without passkeys has nothing to switch on.
    if (!passkeysPossible()) return null;
    return (
      <SetupHint other={null}>
        <p className="text-sm text-muted-foreground">
          Passkeys are switched off for the site. To offer them: in Supabase open Authentication, Passkeys, switch them on, and
          set the Relying Party ID to the site&apos;s domain (taskcalendar.co.uk) and the origin to https://taskcalendar.co.uk.
        </p>
      </SetupHint>
    );
  }

  const add = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const made = await addPasskey();
      if (made) {
        toast.success('Passkey added.');
        await load();
      }
    } catch (err) {
      setProblem(publicMessage(err, PASSKEY_NOT_ADDED));
    } finally {
      setBusy(false);
    }
  };

  const saveName = async () => {
    if (!renaming) return;
    setBusy(true);
    setProblem(null);
    try {
      await renamePasskey(renaming.id, renaming.name);
      setRenaming(null);
      await load();
    } catch (err) {
      setProblem(publicMessage(err, PASSKEY_NOT_SAVED));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    setProblem(null);
    try {
      await removePasskey(id);
      setRemoving(null);
      toast.success('Passkey removed.');
      await load();
    } catch (err) {
      setProblem(publicMessage(err, PASSKEY_NOT_SAVED));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Fingerprint className="h-4 w-4 text-muted-foreground" aria-hidden />Passkeys
            </h3>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              A passkey logs you in with your fingerprint, your face or your screen lock. There is no password to type, and nothing
              that can be guessed or stolen from an email. Add one on each device you use.
            </p>
          </div>
          <Button onClick={() => void add()} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Fingerprint aria-hidden />}
            Add a passkey
          </Button>
        </div>

        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}

        {passkeys === null && !problem ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading your passkeys…</p>
        ) : passkeys && passkeys.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No passkeys yet. Press &quot;Add a passkey&quot; on this device to make the first one.
          </p>
        ) : passkeys && (
          <ul aria-label="Your passkeys" className="divide-y divide-border rounded-lg border border-border">
            {passkeys.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                {renaming?.id === p.id ? (
                  <form className="flex min-w-0 flex-1 flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void saveName(); }}>
                    <Input
                      aria-label="Name of the passkey" value={renaming.name} maxLength={120} autoFocus disabled={busy}
                      onChange={(e) => setRenaming({ id: p.id, name: e.target.value })} className="h-9 min-w-0 flex-1"
                    />
                    <Button type="submit" size="sm" disabled={busy || !renaming.name.trim()}>Save</Button>
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRenaming(null)}>Cancel</Button>
                  </form>
                ) : (
                  <>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{p.name}</p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        Added {day(p.createdAt)} · {p.lastUsedAt ? `Last used ${day(p.lastUsedAt)}` : 'Not used yet'}
                      </p>
                    </div>
                    {removing === p.id ? (
                      <>
                        <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove(p.id)}>Yes, remove</Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(null)}>Keep it</Button>
                      </>
                    ) : (
                      <>
                        <Button size="sm" variant="ghost" disabled={busy} aria-label={`Rename ${p.name}`} onClick={() => setRenaming({ id: p.id, name: p.name })}>
                          <Pencil aria-hidden />Rename
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy} aria-label={`Remove ${p.name}`} className="text-destructive hover:text-destructive" onClick={() => setRemoving(p.id)}>
                          <Trash2 aria-hidden />Remove
                        </Button>
                      </>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
};

export default PasskeysCard;
