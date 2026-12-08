import React, { useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { readSmartValue } from '@/lib/smartField';

export type ReachKind = 'email' | 'phone';

const WORDS: Record<ReachKind, { title: string; label: string; save: string; instead: string; type: string; why: (name: string) => string }> = {
  email: {
    title: 'Add an email address',
    label: 'Email address',
    save: 'Save and write email',
    instead: 'Log an email instead',
    type: 'email',
    why: (name) => `${name} has no email address yet. Add it once and you can write to them from here.`,
  },
  phone: {
    title: 'Add a phone number',
    label: 'Phone number',
    save: 'Save and call',
    instead: 'Log a call instead',
    type: 'tel',
    why: (name) => `${name} has no phone number yet. Add it once and you can ring them from here.`,
  },
};

/** What was typed, when it can be used: an email address, or a number with enough digits. */
export function reachValue(kind: ReachKind, typed: string): string | null {
  const value = typed.trim();
  if (kind === 'email') return readSmartValue(value)?.kind === 'email' ? value : null;
  const digits = value.replace(/\D/g, '');
  return /^\+?[\d\s().-]+$/.test(value) && digits.length >= 7 && digits.length <= 15 ? value : null;
}

/**
 * Asked when Email or Call is pressed on a lead that has no address or no
 * number: the missing one is added here, kept on the lead, and then the email
 * or the call goes on. A thing that happened elsewhere can still be written
 * down instead.
 */
export const LeadReachDialog: React.FC<{
  kind: ReachKind | null;
  name: string;
  onClose: () => void;
  /** Keeps the value on the lead and goes on. Rejects when it could not be kept. */
  onSave: (kind: ReachKind, value: string) => Promise<void>;
  onLogInstead: (kind: ReachKind) => void;
}> = ({ kind, name, onClose, onSave, onLogInstead }) => {
  const id = useId();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  // The words of the last kind stay while the window closes, so they do not jump.
  const [shown, setShown] = useState<ReachKind>('email');

  useEffect(() => {
    if (!kind) return;
    setShown(kind);
    setTyped('');
    setBusy(false);
  }, [kind]);

  const words = WORDS[kind ?? shown];
  const value = reachValue(kind ?? shown, typed);

  const save = async () => {
    if (!kind || !value || busy) return;
    setBusy(true);
    try {
      await onSave(kind, value);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={kind !== null} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{words.title}</DialogTitle>
          <DialogDescription>{words.why(name)}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(e) => { e.preventDefault(); void save(); }}
        >
          <Label htmlFor={`${id}-reach`}>{words.label}</Label>
          <Input
            id={`${id}-reach`}
            type={words.type}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoFocus
            disabled={busy}
          />
        </form>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button type="button" variant="ghost" disabled={busy} onClick={() => { if (kind) onLogInstead(kind); }}>
            {words.instead}
          </Button>
          <Button type="button" disabled={!value || busy} onClick={() => void save()}>
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            {words.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LeadReachDialog;
